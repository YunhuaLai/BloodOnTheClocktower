// Which poisonings or drunkennesses a malfunction_source role (effects.js) could have caused, as
// "poison" hypotheses for explain-problem.js. Everything about a role comes from its world effect:
//
// - who holds it: a minion role any minion seat still alive; a demon role the demon, and then no other demon role is
//   in play; a good role a good player who claims it, or else one whose claim is unknown. One nobody at
//   all claims may also be hidden behind another claim (COSTS.concealedSource). A good role that only evil
//   players claim, in a world where every good claim is known, is a bluff and does nothing.
// - occasion: the night it acts, or the death that triggers it. One occasion has one victim, except
//   for scope every_victim, where one hypothesis covers everybody it hits.
// - lasts: which later information the occasion still spoils, as long as the source lives. One that goes on until
//   the source picks somebody else (until_changed) is taken night by night: the same target again is a repeat.
//
// Information without a phase (v2) is judged by the current state, like the rest of the timeline.
import { COSTS } from "./costs.js";
import { isDeadStatus, normalizeDeath } from "./deaths.js";
import { seatMask } from "./holders.js";
import { aliveAt, aliveEntering } from "./timeline.js";
import { hasEvil, initialMinionSeats, sidesOf, viewAt } from "./worlds.js";

// How many nights before the information a chosen night may lie, for effects that wear off.
const nightsBack = { until_dusk: 0, until_next_night: 1, until_changed: 1, until_tomorrow_dusk: 1, three_nights: 2 };
// The next choice, made in the night, ends these: they do not reach into the day after it.
const endsInTheNight = ["until_next_night", "until_changed"];
const night = (number) => ({ type: "night", number });

// Poisoning lasts from night N to day N; information from day N or night N shares night N.
// Unphased (v2) rows have no night: each row of each source is its own slot.
function nightSlot(observation, number = Number(observation.phase?.number)) {
  if (observation.phase && Number.isFinite(number)) {
    return { key: `n${number}`, label: `第${number}夜` };
  }

  return {
    key: `r${observation.sourceSeat}:${observation.rowIndex}`,
    label: `第${observation.rowIndex}条记录时`,
  };
}

// How many players who say they are townsfolk one hypothesis may take for something else: as many as a
// standard game has outsiders.
const MAX_LIARS = 2;

/**
 * The good players who say they are townsfolk around `center`, walking away from it. An effect on the
 * nearest townsfolk, dead or alive, stops at the first of them unless he lies: an outsider may pass for a
 * townsfolk (COSTS.concealedNeighbour). Evil players and outsiders are passed over, and so are travellers,
 * who have no seat in seatInfo. One whose claim is unknown may be a townsfolk or not, so both they and the
 * next one count.
 * Returns { orders, passed, stops }, the first and the last as [clockwise, counterclockwise]:
 *   orders   the seats of those townsfolk, from the centre outwards;
 *   passed   seat -> how many of them come before it, each way round. No entry for the centre and for
 *            outsiders: they are nobody's victims;
 *   stops    how many liars are worth supposing: none, or as many as somebody with information sits behind.
 */
function neighbourhoodOf(center, world, context) {
  const typeOf = (seat) => (hasEvil(world, seat) ? "evil" : context.seatInfo.get(seat)?.role?.type);
  const others = [...context.seatInfo.keys()].filter((seat) => seat !== center).sort((left, right) => left - right);
  const clockwise = [...others.filter((seat) => seat > center), ...others.filter((seat) => seat < center)];
  const passed = new Map();
  const orders = [clockwise, [...clockwise].reverse()].map((seats, side) => {
    const townsfolk = [];
    seats.forEach((seat) => {
      const type = typeOf(seat);
      if (type !== "outsider") {
        passed.set(seat, side ? [passed.get(seat)[0], townsfolk.length] : [townsfolk.length]);
      }
      if (type === "townsfolk") {
        townsfolk.push(seat);
      }
    });
    return townsfolk;
  });
  const sources = context.observations ? context.observations.map((item) => Number(item.sourceSeat)) : [...passed.keys()];
  const stops = [0, 1].map((side) =>
    [...new Set([0, ...sources.map((seat) => passed.get(seat)?.[side] ?? 0)])].filter((count) => count <= MAX_LIARS),
  );
  return { orders, passed, stops };
}

/**
 * The cases in which `seat` is a nearest townsfolk: lists of who must be lying about being one, the empty
 * list when nobody has to. `around`: neighbourhoodOf the centre. For an effect that hits both neighbours
 * (`both`) a case settles the two sides at once, so that it means the same for everybody it hits.
 */
function neighbourCases(seat, { orders, passed, stops }, both) {
  const own = passed.get(seat);
  if (!own) {
    return [];
  }

  if (!both) {
    const side = own[0] <= own[1] ? 0 : 1;
    const liars = orders[side].slice(0, own[side]);
    return liars.length <= MAX_LIARS ? [{ key: liars.map((liar) => `:${liar}`).join(""), liars }] : [];
  }

  const cases = [];
  stops[0].forEach((first) =>
    stops[1].forEach((second) => {
      if (first + second > MAX_LIARS || (first !== own[0] && second !== own[1])) {
        return;
      }

      const liars = [...new Set([...orders[0].slice(0, first), ...orders[1].slice(0, second)])];
      if (!liars.includes(seat)) {
        cases.push({ key: liars.length ? `:${first}-${second}` : "", liars });
      }
    }),
  );
  return cases;
}

// Minions whose death set the source off, in time to spoil the observation: [{ seat, slot, known, once }].
// known: when it happened is recorded, not assumed. once: the death that dated alternatives share, since
// it happened on only one of them.
function minionDeaths(source, observation, world, context) {
  const { phase } = observation;
  return initialMinionSeats(world).flatMap((seat) => {
    const { player } = context.seatInfo.get(seat) || {};
    const death = isDeadStatus(player?.status) ? normalizeDeath(player.death, player.status) : null;
    if (!death) {
      return [];
    }

    if (source.trigger === "minion_killed_at_night") {
      const atNight = death.phaseType !== "day" && ["night", "unknown"].includes(death.cause);
      return atNight && aliveAt(player, phase) !== true ? [{ seat, slot: { key: `@${seat}` }, known: true }] : [];
    }

    if (death.cause !== "execution") {
      return [];
    }

    const day = death.phaseType ? death.phaseNumber : null;
    if (!day || !phase) {
      const slot = { key: `@${seat}:${nightSlot(observation).key}` };
      return [{ seat, slot, known: false, once: phase ? `@${seat}` : null }];
    }
    // The day itself is over by the execution: what it spoils is learnt from the next night on.
    const spoilt = phase.number > day && (!(source.lasts in nightsBack) || phase.number - day <= nightsBack[source.lasts]);
    return spoilt ? [{ seat, slot: { key: `@${seat}` }, day, known: true }] : [];
  });
}

// A minion who died at night may have kept the ability, when the pool has a demon that leaves it to them (亡骨魔).
function keepsAbility(source, holder, context) {
  const { phaseType, cause } = normalizeDeath(holder.death, holder.status) || {};
  return source.role.type === "minion" && phaseType !== "day" && ["night", "unknown"].includes(cause) &&
    (context.effects?.malfunctionSources || []).some(({ trigger }) => trigger === "minion_killed_at_night");
}

// Whether the player is known to have died before `phase`. A status of 「?」 says nothing: they may be alive.
const isGoneBy = (player, phase) => aliveEntering(player, phase) === false;

// Whoever dies loses the ability, and what it did to others ends: whether that was before `phase`. What was learnt in
// the very phase of the death may have come before it.
function isOver(source, holder, phase, context) {
  return Boolean(phase) && source.trigger !== "source_death" && source.lasts !== "rest_of_game" &&
    isGoneBy(holder, phase) && !keepsAbility(source, holder, context);
}

// The occasions on which `holder` (null: an unknown minion) could have spoilt the observation.
function occasionsOf(source, holder, observation, world, context) {
  const { phase } = observation;
  if (phase && phase.number < source.fromNight) {
    return [];
  }

  if (source.trigger === "source_death") {
    return holder?.status !== "alive" && aliveAt(holder, phase) !== true ? [{ slot: { key: "game" } }] : [];
  }

  if (source.lasts === "while_source_alive" && holder && aliveAt(holder, phase) === false) {
    return [];
  }

  if (holder && isOver(source, holder, phase, context)) {
    return [];
  }

  if (source.trigger) {
    return minionDeaths(source, observation, world, context).filter(
      ({ day }) => !holder || !day || aliveAt(holder, { type: "day", number: day }) !== false,
    );
  }

  if (!(source.lasts in nightsBack)) {
    return [{ slot: { key: "game" } }];
  }

  if (!phase) {
    return [{ slot: nightSlot(observation) }];
  }

  const back = endsInTheNight.includes(source.lasts) && phase.type === "day" ? 0 : nightsBack[source.lasts];
  const occasions = [];
  for (let number = phase.number; number >= Math.max(source.fromNight, phase.number - back); number -= 1) {
    if (!holder || !isGoneBy(holder, night(number))) {
      occasions.push({ slot: nightSlot(observation, number), night: number });
    }
  }
  return occasions;
}

// The cases (neighbourCases) in which the source hits whoever learnt the observation; none when it cannot.
function victimCases(source, holder, center, observation, around) {
  const seat = Number(observation.sourceSeat);
  // Someone who makes one player drunk a night may pick themself; the other effects are for others.
  if (holder && Number(holder.seat) === seat && source.scope !== "one_player_per_night") {
    return [];
  }

  if (source.victims === "townsfolk_neighbours") {
    // An unknown minion has no known neighbours.
    return center === undefined ? [] : neighbourCases(seat, around(Number(center)), source.scope === "every_victim");
  }

  const anyone = [{ key: "", liars: [] }];
  if (source.victims === "choosers_of_source") {
    const chose = observation.phase?.type !== "day" && (observation.chosenSeats || []).includes(Number(holder?.seat));
    return chose ? anyone : [];
  }

  return anyone;
}

// Poisoned on night N, dead on night N + 1.
function diedOfIt(source, occasion, player) {
  if (source.victimDies !== "next_night" || !isDeadStatus(player?.status)) {
    return false;
  }

  const death = normalizeDeath(player.death, player.status);
  return death.phaseType === "night" && death.phaseNumber === occasion.night + 1;
}

function priceOf(source, hidden, occasion, player) {
  if (source.scope === "every_victim" && source.role.type === "demon") {
    return COSTS.demonHitsNeighbours;
  }

  if (source.scope === "every_victim" && source.role.type !== "minion" && !hidden && occasion.known !== false) {
    return COSTS.claimedHitsEveryone;
  }

  return diedOfIt(source, occasion, player) ? COSTS.poisonVictimDied : COSTS.poisonFirstNight;
}

// What a hypothesis uses up: the occasion's one victim, the one date of an undated death, or the one truth
// about who really are the neighbours.
function limitOf({ role, scope, victims }, { slot, once, center }) {
  if (scope === "every_victim") {
    return once ? `${role.id}|${once}` : victims === "townsfolk_neighbours" ? `${role.id}|@${center}` : null;
  }
  return `${role.id}|${scope === "one_player_per_game" ? "" : slot.key}`;
}

/**
 * The hypotheses by which `source`, held by `holder`, spoils `observation`. Fields the solver reads:
 *   limit      hypotheses with the same limit exclude each other (limitOf);
 *   liars      the seats it takes for no townsfolk, whatever they claim: the price has a charge for each;
 *   shared     covers several players' information;   wide     may cover several nights;
 *   repeats    poisoning the same target again is cheaper (COSTS.poisonRepeatNight);
 *   minionRole, demonRole, goodRole   what the source takes: a minion seat, the demon's character, a good
 *              player. For a good source: holders, the seats who could have done it if they are good, as
 *              bits; hidden, nobody good claims it, so a holder who claims something lies; outsider.
 */
function malfunctionsOf(source, holder, { hidden, restricted }, observation, world, context, around) {
  const { role, scope } = source;
  const seat = Number(observation.sourceSeat);
  const player = context.seatInfo.get(seat)?.player;
  const shared = scope === "every_victim";
  return occasionsOf(source, holder, observation, world, context)
    .map((occasion) => ({ ...occasion, center: occasion.seat ?? holder?.seat }))
    .flatMap((occasion) =>
      victimCases(source, holder, occasion.center, observation, around).map((item) => ({ occasion, ...item })),
    )
    .map(({ occasion, key, liars }) => {
      const { slot, center } = occasion;
      const place = shared && !source.trigger ? `@${center}` : slot.key;
      return {
        id: `poison:${role.id}:${shared ? "all" : seat}:${place}${key}`,
        kind: "poison",
        seat: shared ? null : seat,
        slot,
        center,
        source: role.id,
        sourceName: role.name,
        effect: source,
        limit: limitOf(source, occasion),
        shared,
        wide: source.lasts !== "until_dusk",
        repeats: scope === "one_player_per_night" && ["until_dusk", "until_changed"].includes(source.lasts),
        price: priceOf(source, hidden, occasion, player) + COSTS.concealedNeighbour * liars.length,
        liars,
        minionRole: role.type === "minion" ? { roleId: role.id, pin: null, restricted } : null,
        demonRole: role.type === "demon" ? role.id : null,
        goodRole: isGoodRole(role) ? role.id : null,
        hidden,
        outsider: role.type === "outsider",
        holders: 0,
      };
    });
}

const isGoodRole = ({ type }) => type === "townsfolk" || type === "outsider";

/** Every hypothesis by which `source` spoils `observation` in this world, whoever holds it. */
function malfunctionsBy(source, observation, world, context) {
  return new Malfunctions(world, context).by(source, observation);
}

/**
 * The poisonings of one world. An analysis asks thousands of worlds about the same sources and
 * observations, and the answer only depends on who the demon is, whether a good player claims the source
 * and, for some, which minions died. So it is kept in the context for all of them, as shared and never
 * changed objects.
 */
class Malfunctions {
  #world;
  #context;
  #evil;
  #minions;
  #found = new Map();
  #neighbourhoods = new Map();

  constructor(world, context) {
    this.#world = world;
    this.#context = context;
    this.#evil = seatMask([...world.evilSeatSet]);
    this.#minions = seatMask(initialMinionSeats(world));
  }

  /** Those of every source in the pool that spoil `observation`. */
  of(observation) {
    if (!this.#found.has(observation)) {
      const sources = this.#context.effects?.malfunctionSources || [];
      this.#found.set(
        observation,
        sources.flatMap((source) => this.by(source, observation)),
      );
    }
    return this.#found.get(observation);
  }

  // neighbourhoodOf, asked again for every piece of information.
  #around = (center) => {
    if (!this.#neighbourhoods.has(center)) {
      this.#neighbourhoods.set(center, neighbourhoodOf(center, this.#world, this.#context));
    }
    return this.#neighbourhoods.get(center);
  };

  by(source, observation) {
    if (isGoodRole(source.role)) {
      return this.#byGood(source, observation);
    }

    const world = this.#world;
    const context = this.#context;
    // One, unless nobody knows whether the information or a succession came first.
    const demonSeats = sidesOf(viewAt(world, observation.phase)).map((side) => side.demonSeat);
    if (source.role.type === "minion") {
      // After a succession the successor is the demon: a minion source acting then is another minion.
      const successor = world.succession?.toSeat;
      const restricted = demonSeats.every((seat) => seat === successor);
      if (!(this.#minions & ~this.#gone(source, observation.phase) & ~(restricted ? 1 << successor : 0))) {
        return [];
      }
      return this.#shared(source, observation, `|${restricted}`, () =>
        malfunctionsOf(source, null, { hidden: false, restricted }, observation, world, context, this.#around),
      );
    }

    const found = demonSeats.map((seat) =>
      this.#shared(source, observation, `${seat}|`, () => {
        const holder = context.seatInfo.get(seat)?.player || { seat, status: "alive" };
        return malfunctionsOf(source, holder, { hidden: false, restricted: false }, observation, world, context, this.#around);
      }),
    );
    // Either demon doing the same thing is one hypothesis.
    return found.length > 1 ? [...new Map(found.flat().map((item) => [item.id, item])).values()] : found[0];
  }

  // The seats that could hold it, good or not, go with the shared answer: this world picks from them.
  #byGood(source, observation) {
    const context = this.#context;
    const good = ~this.#evil;
    const { claimants, unclaimed, others } = this.#seatsOf(source);
    const hidden = !(claimants & good);
    let seats = claimants;
    if (hidden) {
      // A generic "may malfunction" already stands for a source nobody knows of.
      seats = unclaimed | (claimants || context.effects?.genericMalfunction ? 0 : others);
    }
    if (!(seats & good)) {
      return [];
    }

    return this.#shared(source, observation, hidden, () => {
      const found = new Map();
      context.seatInfo.forEach(({ player, seat }) => {
        if (seats & (1 << seat)) {
          malfunctionsOf(source, player, { hidden }, observation, this.#world, context, this.#around).forEach((item) => {
            const holders = (found.get(item.id)?.holders || 0) | (1 << seat);
            found.set(item.id, { ...item, holders });
          });
        }
      });
      return [...found.values()];
    }).filter(({ holders }) => holders & good);
  }

  // compute(), once for all the worlds with the same key and, for a source that minions' deaths set off,
  // the same dead minions.
  #shared(source, observation, key, compute) {
    const context = this.#context;
    if (source.victims === "townsfolk_neighbours") {
      // Who the neighbours are differs from world to world, what each hypothesis says does not.
      return compute().map((item) =>
        remember(context, source, `${item.id}|${item.price}|${item.holders}|${item.liars}|${key}`, () => item),
      );
    }

    const deaths = source.trigger?.startsWith("minion_") ? this.#minions & this.#seatsOf(source).dead : 0;
    const answers = remember(context, observation, source, () => new Map());
    const full = `${key}|${deaths}`;
    if (!answers.has(full)) {
      answers.set(full, compute());
    }
    return answers.get(full);
  }

  // Bits: the seats that could no longer hold a minion source by `phase`, whichever minion it is.
  #gone(source, phase) {
    return remember(this.#context, source, `gone:${phase?.type}${phase?.number}`, () =>
      seatMask([...this.#context.seatInfo.values()]
        .filter(({ player }) => isOver(source, player, phase, this.#context)).map(({ seat }) => seat)));
  }

  // Bits: who claims the source, claims nothing, or claims something else; and who is dead.
  #seatsOf(source) {
    return remember(this.#context, source, "seats", () => {
      const infos = [...this.#context.seatInfo.values()];
      const maskOf = (accepts) => seatMask(infos.filter(accepts).map((info) => info.seat));
      return {
        claimants: maskOf(({ role }) => role?.id === source.role.id),
        unclaimed: maskOf(({ role }) => !role),
        others: maskOf(({ role }) => role && role.id !== source.role.id),
        dead: maskOf(({ player }) => isDeadStatus(player?.status)),
      };
    });
  }
}

// Values computed once per analysis, by an object of it (an observation, a source) and a key.
function remember(context, owner, key, compute) {
  context.malfunctions ||= new WeakMap();
  if (!context.malfunctions.has(owner)) {
    context.malfunctions.set(owner, new Map());
  }

  const values = context.malfunctions.get(owner);
  if (!values.has(key)) {
    values.set(key, compute());
  }
  return values.get(key);
}

export { Malfunctions, malfunctionsBy };

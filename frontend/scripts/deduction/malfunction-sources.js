// Which poisonings or drunkennesses a malfunction_source role (effects.js) could have caused, as
// "poison" hypotheses for explain-problem.js. Everything about a role comes from its world effect:
//
// - who holds it: a minion role any minion seat; a demon role the demon, and then no other demon role is
//   in play; a good role a good player who claims it, or else one whose claim is unknown. A good role that
//   only evil players claim, in a world where every good claim is known, is a bluff and does nothing.
// - occasion: the night it acts, or the death that triggers it. One occasion has one victim, except
//   for scope every_victim, where one hypothesis covers everybody it hits.
// - lasts: which later information the occasion still spoils.
//
// Information without a phase (v2) is judged by the current state, like the rest of the timeline.
import { COSTS } from "./costs.js";
import { isDeadStatus, normalizeDeath } from "./deaths.js";
import { aliveAt, aliveEntering } from "./timeline.js";
import { hasEvil, initialMinionSeats, viewAt } from "./worlds.js";

// How many nights before the information a chosen night may lie, for effects that wear off.
const nightsBack = { until_dusk: 0, until_next_night: 1, until_tomorrow_dusk: 1, three_nights: 2 };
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

/** The good seats that may hold `role`: { players, hidden }. hidden: nobody good claims it. */
function goodHolders(role, world, context) {
  const good = [...context.seatInfo.values()].filter((info) => !hasEvil(world, info.seat));
  const claimants = good.filter((info) => info.role?.id === role.id);
  const holders = claimants.length ? claimants : good.filter((info) => !info.role);
  return { players: holders.map((info) => info.player), hidden: !claimants.length };
}

/**
 * Whether `seat` (a good player) is the nearest townsfolk on either side of `center`, dead or alive,
 * skipping everybody else. A good player's claim is believed; one whose claim is unknown may be a
 * townsfolk or not, so both they and the next one count.
 */
function isTownsfolkNeighbour(seat, center, world, context) {
  const typeOf = (item) => (hasEvil(world, item) ? "evil" : context.seatInfo.get(item)?.role?.type);
  const blocked = [false, false];
  if (seat === center || typeOf(seat) === "outsider") {
    return false;
  }

  // A sure townsfolk between the two blocks that way round.
  const [low, high] = seat < center ? [seat, center] : [center, seat];
  context.seatInfo.forEach((info, item) => {
    if (item !== seat && item !== center && typeOf(item) === "townsfolk") {
      blocked[item > low && item < high ? 0 : 1] = true;
    }
  });
  return !blocked[0] || !blocked[1];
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

  // A night's poison that ends at the next one does not reach into that day.
  const back = source.lasts === "until_next_night" && phase.type === "day" ? 0 : nightsBack[source.lasts];
  const occasions = [];
  for (let number = phase.number; number >= Math.max(source.fromNight, phase.number - back); number -= 1) {
    if (!holder || aliveEntering(holder, night(number)) !== false) {
      occasions.push({ slot: nightSlot(observation, number), night: number });
    }
  }
  return occasions;
}

function isVictim(source, holder, center, observation, world, context) {
  const seat = Number(observation.sourceSeat);
  // Someone who makes one player drunk a night may pick themself; the other effects are for others.
  if (holder && Number(holder.seat) === seat && source.scope !== "one_player_per_night") {
    return false;
  }

  if (source.victims === "townsfolk_neighbours") {
    // An unknown minion has no known neighbours.
    return center !== undefined && isTownsfolkNeighbour(seat, Number(center), world, context);
  }

  if (source.victims === "choosers_of_source") {
    return observation.phase?.type !== "day" && (observation.chosenSeats || []).includes(Number(holder?.seat));
  }

  return true;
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

// What a hypothesis uses up: the occasion's one victim, or the one date of an undated death.
function limitOf({ role, scope }, { slot, once }) {
  if (scope === "every_victim") {
    return once ? `${role.id}|${once}` : null;
  }
  return `${role.id}|${scope === "one_player_per_game" ? "" : slot.key}`;
}

/**
 * The hypotheses by which `source`, held by `holder`, spoils `observation`. Fields the solver reads:
 *   limit      hypotheses with the same limit exclude each other (limitOf);
 *   shared     covers several players' information;   wide     may cover several nights;
 *   repeats    poisoning the same target again is cheaper (COSTS.poisonRepeatNight);
 *   minionRole, demonRole, hiddenRole   what the source takes: a minion seat, the demon's character, a
 *              good player whose claim is unknown.
 */
function malfunctionsOf(source, holder, { hidden, restricted }, observation, world, context) {
  const { role, scope } = source;
  const seat = Number(observation.sourceSeat);
  const player = context.seatInfo.get(seat)?.player;
  const shared = scope === "every_victim";
  return occasionsOf(source, holder, observation, world, context)
    .map((occasion) => ({ ...occasion, center: occasion.seat ?? holder?.seat }))
    .filter(({ center }) => isVictim(source, holder, center, observation, world, context))
    .map((occasion) => {
      const { slot, center } = occasion;
      const place = shared && !source.trigger ? `@${center}` : slot.key;
      return {
        id: `poison:${role.id}:${shared ? "all" : seat}:${place}`,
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
        repeats: scope === "one_player_per_night" && source.lasts === "until_dusk",
        price: priceOf(source, hidden, occasion, player),
        minionRole: role.type === "minion" ? { roleId: role.id, pin: null, restricted } : null,
        demonRole: role.type === "demon" ? role.id : null,
        hiddenRole: hidden ? role.id : null,
      };
    });
}

const seatMask = (seats) => seats.reduce((mask, seat) => mask | (1 << Number(seat)), 0);

/** Every hypothesis by which `source` spoils `observation` in this world, whoever holds it. */
function malfunctionsBy(source, observation, world, context) {
  return new Malfunctions(world, context).by(source, observation);
}

/**
 * The poisonings of one world. An analysis asks thousands of worlds about the same sources and
 * observations, and the answer only depends on who may hold the source (and, for some, on which
 * minions died), so it is kept in the context for all of them, as shared and never changed objects.
 */
class Malfunctions {
  #world;
  #context;
  #evil;
  #minions;
  #found = new Map();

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

  by(source, observation) {
    const world = this.#world;
    const context = this.#context;
    const { type } = source.role;
    const demonSeat = viewAt(world, observation.phase).demonSeat;
    // After a succession the successor is the demon: a minion source acting then is another minion.
    const restricted = type === "minion" && Boolean(world.succession) && demonSeat === world.succession.toSeat;
    const compute = () => this.#compute(source, observation, demonSeat, restricted);
    if (source.victims === "townsfolk_neighbours") {
      // Who the neighbours are differs from world to world, what each hypothesis says does not.
      return compute().map((item) =>
        remember(context, source, `${item.id}|${item.price}|${item.hiddenRole}|${restricted}`, () => item),
      );
    }

    const { holders, dead } = remember(context, source, "seats", () => seatsOf(source, context));
    let key = Number(restricted);
    if (type === "townsfolk" || type === "outsider") {
      key = this.#evil & holders;
    } else if (type === "demon") {
      key = demonSeat;
    }
    if (source.trigger?.startsWith("minion_")) {
      key = `${key}|${this.#minions & dead}`;
    }
    const answers = remember(context, observation, source, () => new Map());
    if (!answers.has(key)) {
      answers.set(key, compute());
    }
    return answers.get(key);
  }

  #compute(source, observation, demonSeat, restricted) {
    const { type } = source.role;
    let holders = [null];
    let hidden = false;
    if (type === "townsfolk" || type === "outsider") {
      ({ players: holders, hidden } = goodHolders(source.role, this.#world, this.#context));
    } else if (type === "demon") {
      holders = [this.#context.seatInfo.get(demonSeat)?.player || { seat: demonSeat, status: "alive" }];
    }

    const found = new Map();
    holders.forEach((holder) => {
      malfunctionsOf(source, holder, { hidden, restricted }, observation, this.#world, this.#context).forEach((item) =>
        found.set(item.id, item),
      );
    });
    return [...found.values()];
  }
}

// The seats on whose alignment a source depends, as bits. holders: who claims a good source, or has no
// known claim. dead: whose death may set a source off.
function seatsOf({ role }, context) {
  const infos = [...context.seatInfo.values()];
  return {
    holders: seatMask(infos.filter((info) => !info.role || info.role.id === role.id).map((info) => info.seat)),
    dead: seatMask(infos.filter((info) => isDeadStatus(info.player?.status)).map((info) => info.seat)),
  };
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

export { Malfunctions, isTownsfolkNeighbour, malfunctionsBy };

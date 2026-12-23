// The seat circle: who sits where, who was at the table when, and what is known of the travellers.
//
// Residents hold seats 1..playerCount all game and are what worlds are made of (worlds.js). Travellers
// sit together after the last resident, so between him and seat 1. They are players: they count as
// neighbours, take up distance and may be evil, but they are never the demon or a minion. Their
// character is public, their team is not: it is open unless the user marked it. Nor is it always known
// whether one had joined or left yet. So most answers about travellers are "yes", "no" or "maybe".
//
// The travellers form one arc of the circle, and nothing about it depends on the world being checked.
// What the checks need of it (arcsAt) is worked out once per phase, for every way the unknowns may be.
import { aliveAtOrNow, deadSeatsAt, getJoinedDay, phaseIndex } from "./timeline.js";

const evilByMark = { good: "no", evil: "yes" };

function isTraveller(player) {
  return Boolean(player?.isTraveller || player?.seatType === "traveller");
}

/**
 * Whether the traveller had joined by `phase`. joinedDay is the first day they take part in
 * (timeline.js getJoinedDay); joinedPhase, when it fits that day, says whether the night before that day
 * already saw them. One saved without a joinedDay was in play from the start.
 */
function joinedBy(player, phase) {
  const day = getJoinedDay(player);
  if (phase.number !== day || phase.type === "day") {
    return day <= phase.number ? "yes" : "no";
  }

  const { phaseType, phaseNumber } = player.joinedPhase || {};
  if (!player.joinedDay || (phaseNumber === day && phaseType === "night")) {
    return "yes";
  }
  // Whoever was added on day 1 may have been there all along, and only been written down then.
  return phaseNumber === day && phaseType === "day" && day > 1 ? "no" : "maybe";
}

// Whether a traveller who left during leftPhase was still there: during that phase itself, maybe.
function stayedUntil(player, phase) {
  const left = phaseIndex(player.leftPhase?.phaseType, player.leftPhase?.phaseNumber);
  const at = phaseIndex(phase.type, phase.number);
  return at === left ? "maybe" : at < left ? "yes" : "no";
}

function presenceOf({ player, traveller, left }, phase) {
  if (!traveller) {
    return "yes";
  }

  // Information without a phase (v2) is judged by the current state.
  if (!phase) {
    return left ? "no" : "yes";
  }

  const joined = joinedBy(player, phase);
  const stayed = left ? stayedUntil(player, phase) : "yes";
  return joined === "no" || stayed === "no" ? "no" : joined === "yes" && stayed === "yes" ? "yes" : "maybe";
}

// The travellers in circle order: those at the table, and among them the ones who left
// (game.departures: `before` says how many of those at the table sit before them). A traveller without a
// seat of their own past the residents is left out. The ones who left have no seat number any more:
// they get a negative one, which seatOf takes from no record.
function travellersOf(game, playerCount, roleOf) {
  const seated = new Map();
  (Array.isArray(game?.players) ? game.players : []).filter(isTraveller).forEach((player) => {
    const seat = Number(player.seat);
    if (Number.isInteger(seat) && seat > playerCount && !seated.has(seat)) {
      seated.set(seat, player);
    }
  });
  const members = [...seated].sort(([left], [right]) => left - right).map(([seat, player]) => ({ seat, player }));
  const gone = (Array.isArray(game?.departures) ? game.departures : [])
    .filter((item) => phaseIndex(item?.leftPhase?.phaseType, item?.leftPhase?.phaseNumber) >= 0)
    .map((item, index) => ({ seat: -1 - index, player: { status: "alive", ...item, isTraveller: true }, left: true }));
  return [...members.keys(), members.length]
    .flatMap((place) => [
      ...gone.filter(({ player }) => Math.min(Math.max(Number(player.before) || 0, 0), members.length) === place),
      ...members.slice(place, place + 1),
    ])
    .map((member) => ({
      ...member,
      traveller: true,
      evil: evilByMark[member.player.alignment] || "maybe",
      role: member.left ? null : roleOf(member.player),
    }));
}

const uniqueBy = (items, keyOf) => [...new Map(items.map((item) => [keyOf(item), item])).values()];

class Seating {
  #playerCount;
  #residents;
  #travellers;
  #bySeat;
  #circle;
  #arcs = new Map();

  constructor(game, roleOf) {
    this.#playerCount = Number(game?.playerCount);
    this.#residents = (Array.isArray(game?.players) ? game.players : []).filter((player) => !isTraveller(player));
    this.#travellers = travellersOf(game, this.#playerCount, roleOf);
    this.#bySeat = new Map(this.#travellers.map((traveller) => [traveller.seat, traveller]));
    const players = new Map(this.#residents.map((player) => [Number(player.seat), player]));
    this.#circle = [
      ...Array.from({ length: this.#playerCount || 0 }, (_, index) => ({ seat: index + 1, player: players.get(index + 1) })),
      ...this.#travellers,
    ];
  }

  get residents() {
    return this.#residents;
  }

  /** The seat a record names, or 0 when nobody sits there. */
  seatOf(value) {
    const seat = Number.parseInt(value, 10);
    return seat >= 1 && (seat <= this.#playerCount || this.#bySeat.has(seat)) ? seat : 0;
  }

  /** The seat a record names when a resident has it, or 0. */
  residentSeatOf(value) {
    const seat = this.seatOf(value);
    return seat <= this.#playerCount ? seat : 0;
  }

  playerAt(seat) {
    return this.#circle.find((member) => member.seat === seat)?.player || null;
  }

  /** { seat, player, evil: "yes" | "no" | "maybe", role } for a traveller's seat. */
  traveller(seat) {
    return this.#bySeat.get(Number(seat));
  }

  /** Whether the player on `seat` was in the game during `phase`: "yes", "no" or "maybe". */
  presence(seat, phase) {
    const traveller = this.traveller(seat);
    return traveller ? presenceOf(traveller, phase) : "yes";
  }

  /**
   * The living neighbours of `seat` during `phase` (the phase the information was learnt in):
   * { options, usesCurrentState }. options: every group of seats they may have been, one unless somebody
   * on the way may or may not have been there (a traveller) or alive (a status of 「?」).
   *
   * The centre seat is where the search starts, so its own life or death never matters (a dead source,
   * e.g. a Ravenkeeper, still has neighbours). A player whose death phase is unknown, or every player
   * when the row has no phase (v2), falls back to the current status; usesCurrentState is set when such
   * a player was passed over or picked on the way to a neighbour.
   */
  aliveNeighbours(seat, phase) {
    const start = this.#circle.findIndex((member) => member.seat === seat);
    if (start < 0) {
      return { options: [], usesCurrentState: false };
    }

    let usesCurrentState = false;
    const size = this.#circle.length;
    // The first living player that way round, and those who may have sat before them. 0: nobody.
    const walk = (step) => {
      const found = [];
      for (let offset = 1; offset < size; offset += 1) {
        const member = this.#circle[(start + step * offset + size * offset) % size];
        const present = presenceOf(member, phase);
        if (present === "no" || !member.player) {
          continue;
        }

        const state = aliveAtOrNow(member.player, phase);
        usesCurrentState = usesCurrentState || state.usesCurrentState;
        if (state.alive !== false) {
          found.push(member.seat);
          if (present === "yes" && state.alive) {
            return found;
          }
        }
      }
      return [...found, 0];
    };

    // Every pair is a possible one: if the two contradict each other (each passed over the other), the
    // same two seats the other way round do not.
    const before = walk(-1);
    const after = walk(1);
    const groups = before.flatMap((left) => after.map((right) => [...new Set([left, right])].filter(Boolean)));
    return { options: uniqueBy(groups, (group) => String([...group].sort((left, right) => left - right))), usesCurrentState };
  }

  /** The seats passed going clockwise from `start` to `end`, with those of travellers who may have been there. */
  clockwiseBetween(start, end, phase) {
    const from = this.#circle.findIndex((member) => member.seat === start);
    const to = this.#circle.findIndex((member) => member.seat === end);
    if (from < 0 || to < 0 || from === to) {
      return [];
    }

    const size = this.#circle.length;
    return Array.from({ length: (to - from + size) % size - 1 }, (_, index) => this.#circle[(from + 1 + index) % size])
      .filter((member) => presenceOf(member, phase) !== "no")
      .map((member) => member.seat);
  }

  /**
   * The travellers dead at the table during `phase`: { seats, maybeSeats, usesCurrentState }, like
   * timeline.js deadSeatsAt. maybeSeats: those who may not have been there, or not dead (「?」).
   */
  deadTravellers(phase) {
    const presence = new Map(this.#travellers.map((member) => [member.seat, presenceOf(member, phase)]));
    const present = this.#travellers.filter(({ seat }) => presence.get(seat) !== "no");
    const dead = deadSeatsAt(present.map(({ seat, player }) => ({ ...player, seat })), phase);
    return {
      ...dead,
      seats: dead.seats.filter((seat) => presence.get(seat) === "yes"),
      maybeSeats: [...dead.maybeSeats, ...dead.seats.filter((seat) => presence.get(seat) === "maybe")],
    };
  }

  /**
   * What the travellers' arc may have looked like during `phase`:
   *   sizes   how many of them were there;
   *   pairs   [{ first, last, pairs, size }]: whether the first and last of them are evil, and how many
   *           evil neighbours they make among themselves;
   *   ends    [{ size, first, last }]: the places (from 1) of the first and last evil one, 0 for none.
   */
  arcsAt(phase) {
    const key = phase ? `${phase.type}${phase.number}` : "";
    if (!this.#arcs.has(key)) {
      this.#arcs.set(key, this.#findArcs(phase));
    }
    return this.#arcs.get(key);
  }

  #findArcs(phase) {
    const keyOf = ({ size, first, last, pairs }) => `${size}|${first}|${last}|${pairs}`;
    let arcs = [{ size: 0, first: 0, last: 0, pairs: 0 }];
    this.#travellers.forEach((member) => {
      const present = presenceOf(member, phase);
      if (present === "no") {
        return;
      }

      arcs = uniqueBy(
        arcs.flatMap((arc) => {
          const size = arc.size + 1;
          const pairs = arc.pairs + (arc.last && arc.last === arc.size ? 1 : 0);
          return [
            ...(present === "maybe" ? [arc] : []),
            ...(member.evil === "yes" ? [] : [{ ...arc, size }]),
            ...(member.evil === "no" ? [] : [{ size, first: arc.first || size, last: size, pairs }]),
          ];
        }),
        keyOf,
      );
    });
    return {
      sizes: [...new Set(arcs.map((arc) => arc.size))],
      pairs: uniqueBy(
        arcs.map(({ size, first, last, pairs }) => ({ size: Math.min(size, 1), first: first === 1, last: size > 0 && last === size, pairs })),
        keyOf,
      ),
      ends: uniqueBy(arcs.map(({ size, first, last }) => ({ size, first, last })), keyOf),
    };
  }
}

/** roleOf: the character a traveller says they are. */
function createSeating(game, roleOf = () => null) {
  return new Seating(game, roleOf);
}

/** The seating of an analysis context (scorer.js); one put together by hand gets it from its players. */
function seatingOf(context) {
  context.seating ||= createSeating({ ...context.game, players: context.players || context.game?.players });
  return context.seating;
}

export { createSeating, isTraveller, seatingOf };

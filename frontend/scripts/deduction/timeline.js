// Game-time queries for the deduction: every "was this player alive then?" check goes through here.
// A phase is { type: "night" | "day", number }. Order: night 1 < day 1 < night 2 < day 2 < ...
import { isDeadStatus, normalizeDeath } from "./deaths.js";
import { phaseOrderIndex } from "./role-info-rows.js";

/** Sort key of a phase; -1 when the type is neither night nor day. */
function phaseIndex(type, number) {
  return phaseOrderIndex(type, number);
}

/** { type, number } for a role-info row, or null for an unphased (v2) row. */
function phaseOfRow(row) {
  if (row?.phaseType !== "night" && row?.phaseType !== "day") {
    return null;
  }

  return { type: row.phaseType, number: Number(row.phaseNumber) || 1 };
}

/**
 * Whether the player was alive during `phase`: true / false, or null when it cannot be told
 * (the player is dead but the death has no recorded phase, `phase` is missing, or the status does
 * not say: 「?」, "unclear"). Null is never "dead": aliveAtOrNow tells the cases apart.
 *
 * Boundaries:
 * - Day N: someone executed (or exiled, as a traveller) on day N still counts as alive during day N
 *   (they nominated and voted before dying); someone who died on day N any other way (e.g. a Slayer
 *   shot) does not. Same as the vote-threshold rule that day-records.js uses.
 * - Night N: someone who died on night N counts as dead for night N. Night information resolves
 *   after the demon's kill in the night order (Empath, Fortune Teller, Oracle... all wake after
 *   the Imp), so an Empath on night N already sees past a neighbour killed that night. Someone who
 *   died on day N - 1 is dead on night N; a death on night N + 1 or later leaves them alive.
 *   First-night information comes before any night death, so a player killed on night 2 is alive
 *   for every night-1 answer (baseline `empath-neighbor-dies-later`).
 * - The information source itself (e.g. a Ravenkeeper woken by their own death) is the caller's
 *   concern: this only answers whether the player was alive.
 */
function aliveAt(player, phase) {
  if (player?.status === "alive") {
    return true;
  }

  if (!isDeadStatus(player?.status)) {
    return null;
  }

  // The death as the notes page stores it (deaths.js): a phase outside 1-99 is no phase, an unknown
  // cause is the status's.
  const at = phaseIndex(phase?.type, phase?.number);
  const death = normalizeDeath(player.death, player.status);
  if (at < 0 || !death.phaseType) {
    return null;
  }

  const diedAt = phaseIndex(death.phaseType, death.phaseNumber);
  if (diedAt !== at) {
    return diedAt > at;
  }

  // Died in this very phase: only an execution or an exile leaves them alive for the rest of that
  // day (both come out of the day's nominations, so the records do not say whether a vote came first;
  // like an execution, the exiled traveller counts as alive for that day's votes).
  return phase.type === "day" && (death.cause === "execution" || death.cause === "exile");
}

/**
 * Whether the player was alive when `phase` began, whatever happened to them during it: true / false,
 * or null when a dead player's death has no recorded phase, or the status does not say (「?」). For
 * abilities that act before the night's deaths (Sailor, Innkeeper, Courtier): someone killed on night N
 * still acted that night.
 */
function aliveEntering(player, phase) {
  if (player?.status === "alive") {
    return true;
  }

  const death = normalizeDeath(player?.death, player?.status);
  return death?.phaseType ? phaseIndex(death.phaseType, death.phaseNumber) >= phaseIndex(phase.type, phase.number) : null;
}

/** A day number 1-99: missing, 0 or not a number is day 1, past 99 is day 99, fractions round down. */
function normalizeDayNumber(value) {
  return Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), 99);
}

/**
 * Whether the player was alive while day `dayNumber`'s votes were cast: aliveAt for that day, with
 * the day number read like a day record's (normalizeDayNumber). true / false, or null when a dead
 * player's death has no recorded phase. The notes page uses this same function (notes-death.js).
 * Unlike aliveAt, a player whose status does not say (「?」) counts as not alive: a vote threshold
 * needs a number, and the user can type the day's alive count where this one is wrong.
 */
function isAliveDuringDay(player, dayNumber) {
  const known = player?.status === "alive" || isDeadStatus(player?.status);
  return known && aliveAt(player, { type: "day", number: normalizeDayNumber(dayNumber) });
}

/**
 * The first day a player takes part in: a traveller's joinedDay (1-99, fractions round down), and day
 * 1 for everyone else. A traveller saved without one (games from before the field existed) was in
 * play from the start: day 1.
 */
function getJoinedDay(player) {
  if (!(player?.isTraveller || player?.seatType === "traveller")) {
    return 1;
  }

  const day = Math.trunc(Number(player?.joinedDay));
  return Number.isFinite(day) && day >= 1 ? Math.min(day, 99) : 1;
}

/**
 * Whether the player was in the game during day `dayNumber` (read like isAliveDuringDay): false for
 * a traveller on the days before they joined, so they count neither as alive nor towards an exile's
 * threshold on those days.
 */
function isPresentOnDay(player, dayNumber) {
  return getJoinedDay(player) <= normalizeDayNumber(dayNumber);
}

/** Fallback used when the timeline cannot answer: the player's current status, null when it does not say (「?」). */
function aliveNow(player) {
  return player?.status === "alive" || (isDeadStatus(player?.status) ? false : null);
}

/**
 * aliveAt with the current-state fallback: { alive, usesCurrentState }.
 * alive: true / false, or null for a player whose status does not say (「?」): they may have been either,
 * so a check must allow both (what is true may not be called false because of them).
 * usesCurrentState is true when the phase is missing or the death phase was not recorded.
 */
function aliveAtOrNow(player, phase) {
  const alive = phase ? aliveAt(player, phase) : null;
  if (alive !== null) {
    return { alive, usesCurrentState: false };
  }

  const now = aliveNow(player);
  return { alive: now, usesCurrentState: !phase || now !== null };
}

/**
 * Seats dead during `phase` (current status where the timeline cannot tell):
 * { seats, maybeSeats, usesCurrentState }. maybeSeats: those who may have been (「?」).
 */
function deadSeatsAt(players, phase) {
  let usesCurrentState = false;
  const seats = [];
  const maybeSeats = [];
  (players || []).forEach((player) => {
    const state = aliveAtOrNow(player, phase);
    usesCurrentState = usesCurrentState || state.usesCurrentState;
    if (!state.alive) {
      (state.alive === null ? maybeSeats : seats).push(Number(player.seat));
    }
  });
  return { seats, maybeSeats, usesCurrentState };
}

/**
 * The demon during `phase`: { seat, usesCurrentState }. A world with a succession
 * { fromSeat, toSeat, fromPlayer } (worlds.js) switches to the successor once the original demon is
 * no longer alive (aliveAt: a demon killed on night N is replaced for night N; one executed on day N
 * is still the demon for day N). When that cannot be told (no phase, or the death phase was not
 * recorded) the current state wins: the successor.
 */
function demonAt(world, phase) {
  const succession = world?.succession;
  if (!succession) {
    return { seat: world?.demonSeat, usesCurrentState: false };
  }

  const alive = phase ? aliveAt(succession.fromPlayer, phase) : null;
  if (alive === null) {
    return { seat: succession.toSeat, usesCurrentState: true };
  }

  return { seat: alive ? succession.fromSeat : succession.toSeat, usesCurrentState: false };
}

export {
  aliveAt,
  aliveEntering,
  aliveAtOrNow,
  deadSeatsAt,
  demonAt,
  getJoinedDay,
  isAliveDuringDay,
  isPresentOnDay,
  normalizeDayNumber,
  phaseIndex,
  phaseOfRow,
};

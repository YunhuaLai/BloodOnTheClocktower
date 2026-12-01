// Game-time queries for the deduction: every "was this player alive then?" check goes through here.
// A phase is { type: "night" | "day", number }. Order: night 1 < day 1 < night 2 < day 2 < ...
const { phaseOrderIndex } = require("./role-info-rows");

const deadStatuses = new Set(["night-dead", "executed"]);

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
 * (the player is dead but the death has no recorded phase, or `phase` is missing).
 *
 * Boundaries:
 * - Day N: someone executed on day N still counts as alive during day N (they nominated and voted
 *   before dying); someone who died on day N any other way (e.g. a Slayer shot) does not. Same as
 *   the vote-threshold rule that day-records.js uses.
 * - Night N: someone who died on night N counts as dead for night N. Night information resolves
 *   after the demon's kill in the night order (Empath, Fortune Teller, Oracle... all wake after
 *   the Imp), so an Empath on night N already sees past a neighbour killed that night. Someone who
 *   died on day N - 1 is dead on night N; a death on night N + 1 or later leaves them alive.
 *   First-night information comes before any night death, so a player killed on night 2 is alive
 *   for every night-1 answer (baseline `empath-neighbor-dies-later`).
 * - The information source itself (e.g. a Ravenkeeper woken by their own death) is the caller's
 *   concern: this only answers whether the player was alive.
 * - Statuses other than alive / night-dead / executed (e.g. "unclear") count as not alive, like the
 *   current-state rule.
 */
function aliveAt(player, phase) {
  if (player?.status === "alive") {
    return true;
  }

  if (!deadStatuses.has(player?.status)) {
    return false;
  }

  const at = phaseIndex(phase?.type, phase?.number);
  const deathNumber = Number.parseInt(player?.death?.phaseNumber, 10);
  const deathType = player?.death?.phaseType;
  if (at < 0 || !Number.isFinite(deathNumber) || (deathType !== "night" && deathType !== "day")) {
    return null;
  }

  const diedAt = phaseIndex(deathType, deathNumber);
  if (diedAt !== at) {
    return diedAt > at;
  }

  // Died in this very phase: only an execution leaves them alive for the rest of that day.
  const cause = player.death.cause || (player.status === "executed" ? "execution" : "night");
  return phase.type === "day" && cause === "execution";
}

/** Fallback used when the timeline cannot answer: the player's current status. */
function aliveNow(player) {
  return player?.status === "alive";
}

/**
 * aliveAt with the current-state fallback: { alive, usesCurrentState }.
 * usesCurrentState is true when the phase is missing or the death phase was not recorded.
 */
function aliveAtOrNow(player, phase) {
  const alive = phase ? aliveAt(player, phase) : null;
  return alive === null ? { alive: aliveNow(player), usesCurrentState: true } : { alive, usesCurrentState: false };
}

/** Seats dead during `phase` (current status where the timeline cannot tell): { seats, usesCurrentState }. */
function deadSeatsAt(players, phase) {
  let usesCurrentState = false;
  const seats = [];
  (players || []).forEach((player) => {
    const state = aliveAtOrNow(player, phase);
    usesCurrentState = usesCurrentState || state.usesCurrentState;
    if (!state.alive) {
      seats.push(Number(player.seat));
    }
  });
  return { seats, usesCurrentState };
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

module.exports = {
  aliveAt,
  aliveAtOrNow,
  deadSeatsAt,
  demonAt,
  phaseIndex,
  phaseOfRow,
};

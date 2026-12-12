import { recordMetadata } from "./record-metadata.js";
// Death records: when a player died (phase) and why (cause). The one normal form, shared by the
// deduction and the notes page (frontend/scripts/notes/notes-death.js re-exports it). Pure: nothing
// here changes its arguments. `player.status` stays the source of alive/dead; `player.death` only
// adds detail and is null for players who are not dead.

// "exile": a traveller exiled by the town (day-records.js resolveDayExiles). Not an execution: it is
// stored with the non-execution dead status, like "day", and nothing that asks about executions
// counts it.
const DEATH_CAUSES = Object.freeze(["execution", "exile", "night", "day", "unknown"]);
const deathCauses = new Set(DEATH_CAUSES);
const deadStatuses = new Set(["night-dead", "executed"]);

function isDeadStatus(status) {
  return deadStatuses.has(status);
}

/** A phase number 1-99, or null (missing, 0, out of range, not a number). */
function normalizePhaseNumber(value) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number >= 1 && number <= 99 ? number : null;
}

function getDefaultCauseForStatus(status) {
  return status === "executed" ? "execution" : "night";
}

/**
 * { phaseType: "night" | "day" | "", phaseNumber: 1-99 | null, cause } for a dead status, else null.
 * A phase number outside 1-99 or an unknown phase type means no recorded phase; an unknown cause
 * falls back to the status's (executed -> execution, night-dead -> night).
 */
function normalizeDeath(death, status) {
  if (!isDeadStatus(status)) {
    return null;
  }

  const phaseNumber = normalizePhaseNumber(death?.phaseNumber);
  const phaseType = phaseNumber && ["night", "day"].includes(death?.phaseType) ? death.phaseType : "";
  const cause = deathCauses.has(death?.cause) ? death.cause : getDefaultCauseForStatus(status);

  return {
    phaseType,
    ...recordMetadata(death),
    phaseNumber: phaseType ? phaseNumber : null,
    cause,
  };
}

export {
  DEATH_CAUSES,
  getDefaultCauseForStatus,
  isDeadStatus,
  normalizeDeath,
  normalizePhaseNumber,
};

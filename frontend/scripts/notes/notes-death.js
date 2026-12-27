// Death records: when a player died (phase) and why (cause), plus whether their
// dead vote is spent. `player.status` stays the source of alive/dead; `player.death`
// only adds detail and is null for living players. The normal form (normalizeDeath) and whether a
// player was alive during a day (isAliveDuringDay) are the deduction's (../deduction/deaths.js and
// ../deduction/timeline.js), so the notes page and the analysis read deaths the same way.
import {
  DEATH_CAUSES,
  getDefaultCauseForStatus,
  isDeadStatus,
  normalizeDeath,
  normalizePhaseNumber,
} from "../deduction/deaths.js";
import { isExileNomination } from "../deduction/day-records.js";
import { isAliveDuringDay } from "../deduction/timeline.js";
import { formatPhaseLabel, isTravellerPlayer } from "./notes-core.js";

export { isAliveDuringDay };

export const deathCauseOptions = [
  { value: "execution", label: "处决", short: "处" },
  { value: "exile", label: "流放（旅行者）", short: "流" },
  { value: "night", label: "夜晚死亡", short: "夜" },
  { value: "day", label: "白天死亡（技能等）", short: "白" },
  { value: "unknown", label: "原因不明", short: "死" },
];

const deathCauses = new Set(DEATH_CAUSES);

// The causes offered for `player`: 流放 only for a traveller (only travellers are exiled). A
// non-traveller whose death already says exile (older or imported data) keeps it listed, so the
// stored cause still shows and can be changed.
export function getDeathCauseOptions(player) {
  if (isTravellerPlayer(player) || player?.death?.cause === "exile") {
    return deathCauseOptions;
  }

  return deathCauseOptions.filter((option) => option.value !== "exile");
}

export { isDeadStatus, normalizeDeath };

export function getStatusForDeathCause(cause) {
  return cause === "execution" ? "executed" : "night-dead";
}

// Phase a death most likely belongs to when it is marked during `game`'s current
// phase: night deaths are learned at the start of the following day, executions
// happen at the end of a day.
export function getDefaultDeathPhase(cause, game) {
  const phaseType = game?.phaseType === "night" ? "night" : "day";
  const phaseNumber = normalizePhaseNumber(game?.phaseNumber) || 1;

  if (cause === "night") {
    return { phaseType: "night", phaseNumber };
  }

  if (cause === "execution" || cause === "exile" || cause === "day") {
    return phaseType === "day"
      ? { phaseType: "day", phaseNumber }
      : { phaseType: "day", phaseNumber: Math.max(phaseNumber - 1, 1) };
  }

  return { phaseType, phaseNumber };
}

// Applies a status change to a player (or draft): fills in a death record when they
// die, keeps an existing record whose cause still fits, clears it when they revive.
export function applyStatusChange(player, status, game) {
  player.status = status;

  if (!isDeadStatus(status)) {
    if (status === "alive") {
      player.death = null;
      player.ghostVoteUsed = false;
      player.ghostVoteSource = "";
    }
    return;
  }

  const current = normalizeDeath(player.death, status);
  const existingCauseFits = player.death && getStatusForDeathCause(current.cause) === status;
  if (existingCauseFits) {
    player.death = current;
    return;
  }

  const cause = getDefaultCauseForStatus(status);
  player.death = { ...getDefaultDeathPhase(cause, game), cause };
}

export function applyDeathCause(player, cause, game) {
  // Only a traveller can be exiled.
  if (!deathCauses.has(cause) || (cause === "exile" && !isTravellerPlayer(player))) {
    return;
  }

  const status = getStatusForDeathCause(cause);
  const current = normalizeDeath(player.death, status) || { phaseType: "", phaseNumber: null };
  player.status = status;
  player.death = { ...current, cause };
  // Night deaths belong to a night, executions, exiles and day deaths to a day.
  const phaseConflicts =
    (cause === "night" && current.phaseType === "day") ||
    (["execution", "exile", "day"].includes(cause) && current.phaseType === "night");
  if (!current.phaseType || phaseConflicts) {
    Object.assign(player.death, getDefaultDeathPhase(cause, game));
  }
}

export function formatDeathPhaseValue(death) {
  return death?.phaseType && death.phaseNumber ? `${death.phaseType}-${death.phaseNumber}` : "";
}

export function parseDeathPhaseValue(value) {
  const match = String(value || "").match(/^(night|day)-(\d+)$/);
  if (!match) {
    return { phaseType: "", phaseNumber: null };
  }

  const phaseNumber = normalizePhaseNumber(match[2]);
  return phaseNumber ? { phaseType: match[1], phaseNumber } : { phaseType: "", phaseNumber: null };
}

export function applyDeathPhase(player, value) {
  if (!isDeadStatus(player.status)) {
    return;
  }

  player.death = {
    ...normalizeDeath(player.death, player.status),
    ...parseDeathPhaseValue(value),
  };
}

export function formatDeathPhaseLabel(phaseType, phaseNumber) {
  return `第 ${phaseNumber} ${phaseType === "night" ? "夜" : "天"}`;
}

/**
 * Seats of the players marked as having died on night `nightNumber`, in seat order. A death nobody is to know of
 * (night-effects.js isHiddenDeath) is not marked, so it is not among them.
 */
export function getNightDeathSeats(game, nightNumber) {
  return (game?.players || [])
    .filter((player) => {
      const death = normalizeDeath(player.death, player.status);
      return death?.phaseType === "night" && death.phaseNumber === Number(nightNumber) && ["night", "unknown"].includes(death.cause);
    })
    .map((player) => Number(player.seat))
    .sort((left, right) => left - right);
}

// Selectable death phases: night 1 up to the game's current phase.
export function getDeathPhaseChoices(game, death = null) {
  const currentNumber = normalizePhaseNumber(game?.phaseNumber) || 1;
  const lastIndex = Math.max(
    (currentNumber - 1) * 2 + (game?.phaseType === "day" ? 1 : 0),
    death?.phaseNumber ? (death.phaseNumber - 1) * 2 + (death.phaseType === "day" ? 1 : 0) : 0,
  );
  const choices = [];
  for (let index = 0; index <= lastIndex; index += 1) {
    const phaseNumber = Math.floor(index / 2) + 1;
    const phaseType = index % 2 === 0 ? "night" : "day";
    choices.push({
      value: `${phaseType}-${phaseNumber}`,
      label: formatDeathPhaseLabel(phaseType, phaseNumber),
    });
  }
  return choices;
}

// Short seat badge such as "夜3" or "处2"; empty for living players.
export function getDeathBadge(player) {
  if (!isDeadStatus(player?.status)) {
    return "";
  }

  const death = normalizeDeath(player.death, player.status);
  const short = deathCauseOptions.find((option) => option.value === death.cause)?.short || "死";
  return `${short}${death.phaseNumber || ""}`;
}

const deathWords = { execution: "处决", exile: "流放" };

/** 「夜晚 2 死亡」, 「白天 2 处决」; 「不知生死」 when that is what was noted; empty for living players. */
export function describeDeath(player) {
  if (player?.status === "unclear") {
    return "不知生死";
  }
  if (!isDeadStatus(player?.status)) {
    return "";
  }

  const { cause, phaseType, phaseNumber } = normalizeDeath(player.death, player.status);
  return [phaseType ? formatPhaseLabel(phaseType, phaseNumber) : "", deathWords[cause] || "死亡"].filter(Boolean).join(" ");
}

// Whether every vote on day `dayNumber` was certainly cast after the death. A night
// death precedes that night's day; a day death only precedes later days, since the
// records do not say whether a vote came before a same-day death.
function isDeadForWholeDay(player, dayNumber) {
  const death = normalizeDeath(player?.death, player?.status);
  if (!death?.phaseType) {
    return false;
  }

  const day = Number(dayNumber);
  return death.phaseType === "night" ? day >= death.phaseNumber : day > death.phaseNumber;
}

// Days on which the player voted after their death (their dead vote). Supporting an exile is no vote.
export function getGhostVoteDays(game, player) {
  const seat = String(player?.seat || "");
  if (!seat || !isDeadStatus(player?.status)) {
    return [];
  }

  return (Array.isArray(game?.dayRecords) ? game.dayRecords : [])
    .filter((record) =>
      isDeadForWholeDay(player, record?.dayNumber) &&
      (record.nominations || []).some((nomination) =>
        (nomination.voterSeats || []).map(String).includes(seat) && !isExileNomination(game, nomination),
      ),
    )
    .map((record) => Number(record.dayNumber));
}

export function isGhostVoteUsed(game, player) {
  return Boolean(player?.ghostVoteUsed) || getGhostVoteDays(game, player).length > 0;
}

// Whether a vote on day `dayNumber` counts as the player's dead vote: they had died by then (an
// execution on that day still leaves them alive for its votes), or they are dead with no recorded
// phase, which is taken as dead.
export function isDeadVoterOnDay(player, dayNumber) {
  if (!isDeadStatus(player?.status)) {
    return false;
  }

  return isAliveDuringDay(player, dayNumber) !== true;
}

// Whether a vote on day `dayNumber` is certainly the player's dead vote: their death has a recorded
// phase before that day's votes. Only these mark the ghost vote used automatically; a death with no
// phase (all deaths in saves from before the phase existed) could have come after the vote.
export function isKnownDeadVoterOnDay(player, dayNumber) {
  return isDeadStatus(player?.status) && isAliveDuringDay(player, dayNumber) === false;
}

// Who set player.ghostVoteUsed: "auto" (syncAutoGhostVotes, from a dead vote in the day records),
// "manual" (the 死人票已用 switch on the player page; also a false set there, which the sync then leaves
// alone) or "" (nobody yet). Saves from before this field have none: a ghost vote already marked
// there was marked by hand.
const ghostVoteSources = new Set(["auto", "manual"]);

export function normalizeGhostVoteSource(player) {
  // Only coming back to life clears the ghost vote (applyStatusChange); an unclear status keeps it.
  if (player?.status === "alive") {
    return "";
  }

  const source = ghostVoteSources.has(player?.ghostVoteSource) ? player.ghostVoteSource : "";
  if (player?.ghostVoteUsed) {
    return source || "manual";
  }

  return source === "manual" ? "manual" : "";
}

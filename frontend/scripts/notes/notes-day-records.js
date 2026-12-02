import {
  createDayExecutionRules,
  normalizeAliveCount,
  normalizeAutoExecutionApplied,
  normalizeSeatValue,
  normalizeVoteSeats,
} from "../deduction/day-records.js";
import { createId } from "../utils.js";
import { getMaxSeatNumber } from "./notes-core.js";
import { isAliveDuringDay, isDeadStatus, isKnownDeadVoterOnDay, normalizeDeath, normalizeGhostVoteSource } from "./notes-death.js";

// The execution rules live in ../deduction/day-records.js, shared with the deduction. The notes page
// runs them over its own day records (getDayRecord below normalizes game.dayRecords in place first)
// and its own alive-during-day rule (notes-death.js).
export { normalizeAliveCount, normalizeAutoExecutionApplied, normalizeSeatValue };

function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeExecutionOverride(value, playerCount) {
  if (value === "none") {
    return "none";
  }

  return normalizeSeatValue(value, playerCount);
}

export function createDayRecord(dayNumber) {
  return {
    id: createId("day"),
    dayNumber: clampNumber(Number(dayNumber) || 1, 1, 99),
    abilityRecords: [],
    nominations: [],
    executionOverride: "",
    // The executed player did not die (Zombuul, Pacifist, Sailor ...).
    executedSurvived: false,
    // Manual alive count for the vote threshold; null derives it from deaths.
    aliveCount: null,
    // Kept for older versions and backups: set while the day has a vote summary to show (see
    // hasDayPublicSummary), empty otherwise. Edits save on their own, so nothing waits for a save.
    publicRecordSavedAt: "",
  };
}

export function createNominationRecord() {
  return {
    id: createId("nomination"),
    nominatorSeat: "",
    nomineeSeat: "",
    voterSeats: [],
    note: "",
    createdAt: new Date().toISOString(),
  };
}

function normalizeNomination(nomination, playerCount) {
  return {
    id: nomination?.id || createId("nomination"),
    nominatorSeat: normalizeSeatValue(nomination?.nominatorSeat, playerCount),
    nomineeSeat: normalizeSeatValue(nomination?.nomineeSeat, playerCount),
    voterSeats: normalizeVoteSeats(nomination?.voterSeats, playerCount),
    note: String(nomination?.note || ""),
    createdAt: nomination?.createdAt || new Date().toISOString(),
  };
}

function normalizePhaseType(value) {
  return value === "night" ? "night" : "day";
}

function normalizeAbilityRecord(record, playerCount) {
  const source = record?.source === "storyteller" ? "storyteller" : "player";

  return {
    id: record?.id || createId("ability"),
    source,
    phaseType: normalizePhaseType(record?.phaseType),
    order: Number.isFinite(Number(record?.order)) ? Number(record.order) : 9999,
    playerId: String(record?.playerId || ""),
    seat: normalizeSeatValue(record?.seat, playerCount),
    playerName: String(record?.playerName || ""),
    roleId: String(record?.roleId || ""),
    acquiredAbilityId: String(record?.acquiredAbilityId || ""),
    roleName: String(record?.roleName || ""),
    rowIndex: Math.max(Number(record?.rowIndex) || 1, 1),
    text: String(record?.text || ""),
    updatedAt: record?.updatedAt || "",
  };
}

export function normalizeDayRecords(records, playerCount) {
  const normalized = [];

  (Array.isArray(records) ? records : []).forEach((record) => {
    const dayNumber = clampNumber(Number(record?.dayNumber) || 1, 1, 99);
    const dayRecord =
      normalized.find((item) => item.dayNumber === dayNumber) || createDayRecord(dayNumber);

    if (!normalized.includes(dayRecord)) {
      dayRecord.id = record?.id || dayRecord.id;
      normalized.push(dayRecord);
    }

    dayRecord.abilityRecords.push(
      ...(Array.isArray(record?.abilityRecords)
        ? record.abilityRecords
            .map((abilityRecord) =>
              normalizeAbilityRecord(abilityRecord, playerCount),
            )
            .filter((abilityRecord) => abilityRecord.seat && abilityRecord.text)
        : []),
    );

    dayRecord.nominations.push(
      ...(Array.isArray(record?.nominations)
        ? record.nominations.map((nomination) =>
            normalizeNomination(nomination, playerCount),
          )
        : []),
    );

    const override = normalizeExecutionOverride(record?.executionOverride, playerCount);
    if (override || record?.executionOverride === "none") {
      dayRecord.executionOverride = override || "none";
    }

    if (record?.executedSurvived) {
      dayRecord.executedSurvived = true;
    }

    const aliveCount = normalizeAliveCount(record?.aliveCount);
    if (aliveCount) {
      dayRecord.aliveCount = aliveCount;
    }

    if (record?.publicRecordSavedAt) {
      dayRecord.publicRecordSavedAt = String(record.publicRecordSavedAt);
    }
  });

  // Older versions only showed a day's summary after 保存到白天末尾. Now it follows the day's content:
  // a day noted but never saved gets a summary, and a stamp left on a day with nothing to show goes.
  normalized.forEach((record) => {
    if (!hasDayPublicSummary(record)) {
      record.publicRecordSavedAt = "";
    } else if (!record.publicRecordSavedAt) {
      record.publicRecordSavedAt = getLatestNominationTime(record);
    }
  });

  return normalized.sort((left, right) => left.dayNumber - right.dayNumber);
}

// A nomination counts once someone is nominated: votes only count toward an execution then, and it
// is what makes a line of the summary. Without a nominee it is still being filled in (待补全).
export function isNominationComplete(nomination) {
  return Boolean(nomination?.nomineeSeat);
}

// Whether the day has a 投票与处决 summary for the timeline: a nomination with a nominee, or an
// execution set by hand. A day with nothing (or only half-filled nominations) shows none.
export function hasDayPublicSummary(record) {
  return Boolean(
    record &&
      ((record.nominations || []).some(isNominationComplete) || record.executionOverride),
  );
}

function getLatestNominationTime(record) {
  const times = (record.nominations || []).map((nomination) => String(nomination.createdAt || "")).filter(Boolean).sort();
  return times[times.length - 1] || new Date().toISOString();
}

// After any edit of a day's public actions: keep publicRecordSavedAt in step with the summary.
export function touchDayPublicRecord(record) {
  if (!record) {
    return;
  }
  record.publicRecordSavedAt = hasDayPublicSummary(record) ? new Date().toISOString() : "";
}

export function ensureDayRecords(game) {
  if (!game) {
    return [];
  }

  const seatCount = getMaxSeatNumber(game) || game.playerCount;
  game.dayRecords = normalizeDayRecords(game.dayRecords, seatCount);
  game.autoExecutionApplied = normalizeAutoExecutionApplied(
    game.autoExecutionApplied,
    seatCount,
  );
  return game.dayRecords;
}

export function getDayRecord(game, dayNumber, createIfMissing = false) {
  const records = ensureDayRecords(game);
  const normalizedDay = clampNumber(Number(dayNumber) || 1, 1, 99);
  let record = records.find((item) => item.dayNumber === normalizedDay) || null;

  if (!record && createIfMissing) {
    record = createDayRecord(normalizedDay);
    records.push(record);
    records.sort((left, right) => left.dayNumber - right.dayNumber);
  }

  return record;
}

export const {
  countAliveForDay,
  getDayAliveCount,
  getDayExecutionThreshold,
  resolveAutomaticDayExecution,
  resolveDayExecution,
  getDayExecutionSeat,
  getDayExecutionDeathSeat,
  getDayVotingSeats,
  getDayNominatorSeats,
  hasDayActionHistory,
} = createDayExecutionRules({
  getDayRecord: (game, dayNumber) => getDayRecord(game, dayNumber),
  isAliveDuringDay,
});

// Where each nomination with a nominee stands against the day's threshold, read off the automatic
// execution so it can never disagree with it. Map of nomination id -> { votes, threshold, status,
// manual, executed }:
//   "below"     fewer votes than the threshold;
//   "leading"   the nominee the automatic execution picks (a second nomination of that same player
//               with the same top count is "leading" too: it is the same player on the block);
//   "tied"      at the top count, level with a different nominee: nobody is executed;
//   "surpassed" reached the threshold, but another nomination has more votes.
// manual: the day's execution is set by hand (executionOverride), so the votes are not what decided
// it. executed: under that manual result, this nomination's nominee is the one executed.
export function getNominationVoteStatuses(game, record) {
  const statuses = new Map();
  if (!game || !record) {
    return statuses;
  }

  const auto = resolveAutomaticDayExecution(game, record);
  const final = resolveDayExecution(game, record);
  const manual = final.mode !== "auto";
  const seatCount = getMaxSeatNumber(game) || game.playerCount;

  (record.nominations || []).forEach((nomination) => {
    const nomineeSeat = normalizeSeatValue(nomination.nomineeSeat, seatCount);
    if (!nomineeSeat) {
      return;
    }

    const votes = normalizeVoteSeats(nomination.voterSeats, seatCount).length;
    let status = "surpassed";
    if (votes < auto.threshold) {
      status = "below";
    } else if (votes === auto.votes) {
      if (auto.tied) {
        status = "tied";
      } else if (nomineeSeat === auto.seat) {
        status = "leading";
      }
    }

    statuses.set(nomination.id, {
      votes,
      threshold: auto.threshold,
      status,
      manual,
      executed: manual && final.seat === nomineeSeat,
    });
  });

  return statuses;
}

function getPlayerBySeat(game, seat) {
  return (game?.players || []).find((player) => Number(player.seat) === Number(seat)) || null;
}

// Older entries carry no changedStatus flag, and older versions added one even for a player who was
// already dead. For those, only a death that looks exactly like the automatic one (executed on that
// day) is treated as the sync's own work; anything else was set by hand and is left alone.
function wasExecutedAutomatically(player, entry) {
  if (typeof entry.changedStatus === "boolean") {
    return entry.changedStatus;
  }
  const death = player?.death;
  return Boolean(
    death &&
      death.cause === "execution" &&
      death.phaseType === "day" &&
      Number(death.phaseNumber) === Number(entry.dayNumber),
  );
}

export function syncAutoExecutionStatuses(game) {
  if (!game) {
    return [];
  }

  const previous = normalizeAutoExecutionApplied(
    game.autoExecutionApplied,
    getMaxSeatNumber(game) || game.playerCount,
  );

  // Undo what the last sync did, then work it out again from the day records: a vote changed back,
  // a nominee changed or a nomination deleted leaves nobody executed by mistake. A ghost vote marked
  // on a player who is executed again is kept; one on a player brought back is cleared below.
  const undone = new Map();
  previous.forEach((entry) => {
    const player = getPlayerBySeat(game, entry.seat);
    if (player?.status !== "executed" || !wasExecutedAutomatically(player, entry)) {
      return;
    }
    undone.set(player, {
      ghostVoteUsed: Boolean(player.ghostVoteUsed),
      ghostVoteSource: normalizeGhostVoteSource(player),
    });
    player.status = "alive";
    player.death = null;
  });

  game.autoExecutionApplied = [];

  const applied = [];
  ensureDayRecords(game).forEach((record) => {
    const result = resolveDayExecution(game, record);
    if (!result.seat || record.executedSurvived) {
      return;
    }

    // Executing an already-dead player keeps their original death.
    const player = getPlayerBySeat(game, result.seat);
    const changedStatus = Boolean(player && !isDeadStatus(player.status));
    if (changedStatus) {
      player.status = "executed";
      player.death = normalizeDeath(
        { phaseType: "day", phaseNumber: record.dayNumber, cause: "execution" },
        "executed",
      );
    }

    if (changedStatus && undone.has(player)) {
      Object.assign(player, undone.get(player));
      undone.delete(player);
    }

    applied.push({
      dayNumber: record.dayNumber,
      seat: result.seat,
      changedStatus,
    });
  });

  undone.forEach((_, player) => {
    player.ghostVoteUsed = false;
    player.ghostVoteSource = "";
  });

  game.autoExecutionApplied = applied;
  // Who is dead on which day may have changed: the dead votes follow.
  syncAutoGhostVotes(game);
  return applied;
}

// Votes the player certainly cast while dead (their death has a phase before the vote), as
// { dayNumber, nominationId }.
export function getDeadVotes(game, player) {
  const seat = String(player?.seat || "");
  if (!seat || !isDeadStatus(player?.status)) {
    return [];
  }

  return (Array.isArray(game?.dayRecords) ? game.dayRecords : []).flatMap((record) =>
    isKnownDeadVoterOnDay(player, record?.dayNumber)
      ? (record.nominations || [])
          .filter((nomination) => (nomination.voterSeats || []).map(String).includes(seat))
          .map((nomination) => ({ dayNumber: Number(record.dayNumber), nominationId: nomination.id }))
      : [],
  );
}

// Keeps player.ghostVoteUsed in step with the votes in the day records, the way
// syncAutoExecutionStatuses does for executions: a dead player who voted gets it marked ("auto"); once
// none of their votes is a dead vote any more (vote removed, nomination deleted, death moved later),
// that automatic mark goes. A mark set by hand on the player page, either way, is left as it is, and
// so is any mark on a player whose status is unclear (?): only a living player has none.
export function syncAutoGhostVotes(game) {
  (game?.players || []).forEach((player) => {
    if (player.status === "alive") {
      player.ghostVoteUsed = false;
      player.ghostVoteSource = "";
      return;
    }

    const source = normalizeGhostVoteSource(player);
    player.ghostVoteSource = source;
    if (source === "manual" || !isDeadStatus(player.status)) {
      return;
    }

    const voted = getDeadVotes(game, player).length > 0;
    player.ghostVoteUsed = voted;
    player.ghostVoteSource = voted ? "auto" : "";
  });
}

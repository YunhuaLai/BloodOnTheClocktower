import { createId } from "../utils.js";
import { getMaxSeatNumber } from "./notes-core.js";
import { isAliveDuringDay, isDeadStatus, isKnownDeadVoterOnDay, normalizeDeath, normalizeGhostVoteSource } from "./notes-death.js";

function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function normalizeSeatValue(value, playerCount) {
  const seat = Number.parseInt(value, 10);
  if (!Number.isFinite(seat) || seat < 1 || seat > playerCount) {
    return "";
  }

  return String(seat);
}

function normalizeVoteSeats(value, playerCount) {
  const seats = Array.isArray(value) ? value : [];
  return [
    ...new Set(
      seats
        .map((seat) => normalizeSeatValue(seat, playerCount))
        .filter(Boolean),
    ),
  ].sort((left, right) => Number(left) - Number(right));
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

export function normalizeAliveCount(value) {
  const count = Number.parseInt(value, 10);
  return Number.isFinite(count) && count >= 1 && count <= 99 ? count : null;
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

// changedStatus: the automatic execution is what marked the player executed. False when they were
// already dead (by hand or otherwise), so undoing the execution leaves their death alone. Null for
// entries saved before the flag existed: syncAutoExecutionStatuses then judges by the player's death.
export function normalizeAutoExecutionApplied(applied, playerCount) {
  return Array.isArray(applied)
    ? applied
        .map((entry) => ({
          dayNumber: clampNumber(Number(entry?.dayNumber) || 1, 1, 99),
          seat: normalizeSeatValue(entry?.seat, playerCount),
          changedStatus: typeof entry?.changedStatus === "boolean" ? entry.changedStatus : null,
        }))
        .filter((entry) => entry.seat)
    : [];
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

// Seats executed on this day or later: they were still alive during this day.
function getLaterExecutionSeats(game, dayNumber) {
  return new Set(
    normalizeAutoExecutionApplied(game?.autoExecutionApplied, getMaxSeatNumber(game) || game?.playerCount || 15)
      .filter((entry) => Number(entry.dayNumber) >= Number(dayNumber))
      .map((entry) => Number(entry.seat)),
  );
}

// Alive count while day `dayNumber`'s votes were cast, from each player's death
// phase. Deaths without a phase fall back to: executed on this day or later
// counts as alive, anything else as dead.
export function countAliveForDay(game, dayNumber) {
  const laterExecutionSeats = getLaterExecutionSeats(game, dayNumber);
  return (game?.players || []).filter((player) => {
    const alive = isAliveDuringDay(player, dayNumber);
    if (alive !== null) {
      return alive;
    }

    return player.status === "executed" && laterExecutionSeats.has(Number(player.seat));
  }).length;
}

export function getDayAliveCount(game, dayNumber, record = null) {
  return normalizeAliveCount(record?.aliveCount) || countAliveForDay(game, dayNumber);
}

export function getDayExecutionThreshold(game, dayNumber, record = null) {
  const aliveCount = getDayAliveCount(game, dayNumber, record);
  return Math.max(1, Math.ceil((aliveCount || game?.playerCount || 1) / 2));
}

export function resolveAutomaticDayExecution(game, record) {
  if (!game || !record) {
    return {
      mode: "auto",
      seat: "",
      votes: 0,
      threshold: 1,
      nominationId: "",
      tied: false,
    };
  }

  const threshold = getDayExecutionThreshold(game, record.dayNumber, record);
  const seatCount = getMaxSeatNumber(game) || game.playerCount;
  const best = {
    mode: "auto",
    seat: "",
    votes: 0,
    threshold,
    nominationId: "",
    tied: false,
  };

  (record.nominations || []).forEach((nomination) => {
    const nomineeSeat = normalizeSeatValue(nomination.nomineeSeat, seatCount);
    const votes = normalizeVoteSeats(nomination.voterSeats, seatCount).length;
    if (!nomineeSeat || votes < threshold) {
      return;
    }

    if (votes > best.votes) {
      Object.assign(best, { seat: nomineeSeat, votes, nominationId: nomination.id, tied: false });
    } else if (votes === best.votes && nomineeSeat !== best.seat) {
      best.tied = true;
    }
  });

  // A tie for the most votes means nobody is about to die.
  if (best.tied) {
    return { ...best, seat: "", nominationId: "" };
  }

  return best;
}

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

export function resolveDayExecution(game, record) {
  if (!game || !record) {
    return resolveAutomaticDayExecution(game, record);
  }

  const threshold = getDayExecutionThreshold(game, record.dayNumber, record);

  if (record.executionOverride === "none") {
    return {
      mode: "manual-none",
      seat: "",
      votes: 0,
      threshold,
      nominationId: "",
    };
  }

  const overrideSeat = normalizeSeatValue(record.executionOverride, getMaxSeatNumber(game) || game.playerCount);
  if (overrideSeat) {
    return {
      mode: "manual-seat",
      seat: overrideSeat,
      votes: 0,
      threshold,
      nominationId: "",
    };
  }

  return resolveAutomaticDayExecution(game, record);
}

export function getDayExecutionSeat(game, dayNumber) {
  const record = getDayRecord(game, dayNumber);
  const result = resolveDayExecution(game, record);
  return result.seat ? Number(result.seat) : 0;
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

// Seat that died by execution on this day (送葬者 and similar): 0 when nobody was
// executed, the executed player survived, or they were already dead.
export function getDayExecutionDeathSeat(game, dayNumber) {
  const record = getDayRecord(game, dayNumber);
  const seat = getDayExecutionSeat(game, dayNumber);
  if (!seat || record?.executedSurvived) {
    return 0;
  }

  return isAliveDuringDay(getPlayerBySeat(game, seat), dayNumber) === false ? 0 : seat;
}

export function getDayVotingSeats(game, dayNumber) {
  const record = getDayRecord(game, dayNumber);
  if (!record) {
    return [];
  }

  return normalizeVoteSeats(
    record.nominations.flatMap((nomination) => nomination.voterSeats || []),
    getMaxSeatNumber(game) || game.playerCount,
  ).map(Number);
}

export function getDayNominatorSeats(game, dayNumber) {
  const record = getDayRecord(game, dayNumber);
  if (!record) {
    return [];
  }

  return [
    ...new Set(
      record.nominations
        .map((nomination) => normalizeSeatValue(nomination.nominatorSeat, getMaxSeatNumber(game) || game.playerCount))
        .filter(Boolean)
        .map(Number),
    ),
  ];
}

export function hasDayActionHistory(game, dayNumber, actionType) {
  const record = getDayRecord(game, dayNumber);
  if (!record || !record.nominations.length) {
    return false;
  }

  if (actionType === "vote") {
    return record.nominations.some(
      (nomination) =>
        nomination.nominatorSeat ||
        nomination.nomineeSeat ||
        (nomination.voterSeats || []).length,
    );
  }

  if (actionType === "nomination") {
    return record.nominations.some(
      (nomination) => nomination.nominatorSeat || nomination.nomineeSeat,
    );
  }

  return true;
}

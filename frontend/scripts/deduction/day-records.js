// Day records and the day execution rules: who is on the block, the vote threshold, who voted and
// nominated. The one implementation for the deduction (browser worker and /api/deduction/analyze)
// and the notes page (frontend/scripts/notes/notes-day-records.js re-exports it). Pure: nothing here
// changes its arguments. The rules read the records through normalizeDayRecords and deaths through
// timeline.js isAliveDuringDay, so a game gives the same answers whether or not the notes page has
// normalized it yet (tests/notes-day-records-parity.test.js).
import { normalizeDeath } from "./deaths.js";
import { isAliveDuringDay, normalizeDayNumber } from "./timeline.js";

const asArray = (value) => (Array.isArray(value) ? value : []);

function normalizeSeatValue(value, playerCount) {
  const seat = Number.parseInt(value, 10);
  if (!Number.isFinite(seat) || seat < 1 || seat > playerCount) {
    return "";
  }

  return String(seat);
}

function normalizeVoteSeats(value, playerCount) {
  return [
    ...new Set(
      asArray(value)
        .map((seat) => normalizeSeatValue(seat, playerCount))
        .filter(Boolean),
    ),
  ].sort((left, right) => Number(left) - Number(right));
}

function normalizeAliveCount(value) {
  const count = Number.parseInt(value, 10);
  return Number.isFinite(count) && count >= 1 && count <= 99 ? count : null;
}

function normalizeExecutionOverride(value, playerCount) {
  if (value === "none") {
    return "none";
  }

  return normalizeSeatValue(value, playerCount);
}

// changedStatus: the automatic execution is what marked the player executed. False when they were
// already dead (by hand or otherwise), so undoing the execution leaves their death alone. Null for
// entries saved before the flag existed: syncAutoExecutionStatuses then judges by the player's death.
function normalizeAutoExecutionApplied(applied, playerCount) {
  return asArray(applied)
    .map((entry) => ({
      dayNumber: normalizeDayNumber(entry?.dayNumber),
      seat: normalizeSeatValue(entry?.seat, playerCount),
      changedStatus: typeof entry?.changedStatus === "boolean" ? entry.changedStatus : null,
    }))
    .filter((entry) => entry.seat);
}

// Same result as notes-core.js getMaxSeatNumber (travellers can push seats past playerCount).
function getMaxSeatNumber(game) {
  const players = asArray(game?.players);
  const maxSeat = players.reduce((max, player) => Math.max(max, Number(player?.seat) || 0), 0);
  return Math.max(Number(game?.playerCount) || 0, maxSeat, players.length);
}

function getSeatCount(game) {
  return getMaxSeatNumber(game) || game?.playerCount;
}

// Ids for entries saved without one: derived from where they sit, so normalizing twice (or on both
// sides) gives the same id, and never one already taken in the records.
function createIdAllocator(records) {
  const used = new Set();
  asArray(records).forEach((record) => {
    [record, ...asArray(record?.nominations), ...asArray(record?.abilityRecords)].forEach((item) => {
      if (item?.id) {
        used.add(String(item.id));
      }
    });
  });

  return (base) => {
    let id = base;
    for (let suffix = 2; used.has(id); suffix += 1) {
      id = `${base}-${suffix}`;
    }
    used.add(id);
    return id;
  };
}

function normalizeNomination(nomination, playerCount) {
  return {
    id: nomination?.id || "",
    nominatorSeat: normalizeSeatValue(nomination?.nominatorSeat, playerCount),
    nomineeSeat: normalizeSeatValue(nomination?.nomineeSeat, playerCount),
    voterSeats: normalizeVoteSeats(nomination?.voterSeats, playerCount),
    note: String(nomination?.note || ""),
    // The notes page stamps nominations saved without a time (notes-day-records.js).
    createdAt: nomination?.createdAt || "",
  };
}

function normalizeAbilityRecord(record, playerCount) {
  return {
    id: record?.id || "",
    source: record?.source === "storyteller" ? "storyteller" : "player",
    phaseType: record?.phaseType === "night" ? "night" : "day",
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

/**
 * The day records in normal form, as new objects sorted by day: one record per day (records for the
 * same day are merged in order), day numbers 1-99 (timeline.js normalizeDayNumber: missing or 0 is
 * day 1, past 99 is day 99), lists that are not arrays read as empty, seats checked against
 * `playerCount`. Normalizing a normalized list gives an equal list.
 */
function normalizeDayRecords(records, playerCount) {
  const nextId = createIdAllocator(records);
  const byDay = new Map();

  asArray(records).forEach((record) => {
    const dayNumber = normalizeDayNumber(record?.dayNumber);
    let dayRecord = byDay.get(dayNumber);
    if (!dayRecord) {
      dayRecord = {
        id: record?.id || nextId(`day-${dayNumber}`),
        dayNumber,
        abilityRecords: [],
        nominations: [],
        executionOverride: "",
        // The executed player did not die (Zombuul, Pacifist, Sailor ...).
        executedSurvived: false,
        // Manual alive count for the vote threshold; null derives it from deaths.
        aliveCount: null,
        // Notes page only (notes-day-records.js hasDayPublicSummary); carried through here.
        publicRecordSavedAt: "",
      };
      byDay.set(dayNumber, dayRecord);
    }

    asArray(record?.abilityRecords).forEach((abilityRecord) => {
      const normalized = normalizeAbilityRecord(abilityRecord, playerCount);
      if (normalized.seat && normalized.text) {
        normalized.id ||= nextId(`ability-d${dayNumber}-${dayRecord.abilityRecords.length}`);
        dayRecord.abilityRecords.push(normalized);
      }
    });

    asArray(record?.nominations).forEach((nomination) => {
      const normalized = normalizeNomination(nomination, playerCount);
      normalized.id ||= nextId(`nomination-d${dayNumber}-${dayRecord.nominations.length}`);
      dayRecord.nominations.push(normalized);
    });

    const override = normalizeExecutionOverride(record?.executionOverride, playerCount);
    if (override) {
      dayRecord.executionOverride = override;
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

  return [...byDay.values()].sort((left, right) => left.dayNumber - right.dayNumber);
}

/**
 * A copy of `game` whose day records, automatic executions and player deaths are in normal form
 * (normalizeDayRecords, normalizeAutoExecutionApplied, deaths.js normalizeDeath), as the notes page
 * keeps them. The deduction runs on this, so /api/deduction/analyze, which gets games the notes page
 * never normalized, reads them the same way. `game` itself is left as it is.
 */
function normalizeGameRecords(game) {
  if (!game || typeof game !== "object") {
    return game;
  }

  const seatCount = getSeatCount(game);
  return {
    ...game,
    players: Array.isArray(game.players)
      ? game.players.map((player) =>
          player && typeof player === "object" ? { ...player, death: normalizeDeath(player.death, player.status) } : player,
        )
      : game.players,
    dayRecords: normalizeDayRecords(game.dayRecords, seatCount),
    autoExecutionApplied: normalizeAutoExecutionApplied(game.autoExecutionApplied, seatCount),
  };
}

// A day's record in normal form, or null. Read-only: the notes page's getDayRecord normalizes
// game.dayRecords in place first and finds an equal record.
function findDayRecord(game, dayNumber) {
  const day = normalizeDayNumber(dayNumber);
  return normalizeDayRecords(game?.dayRecords, getSeatCount(game)).find((record) => record.dayNumber === day) || null;
}

/**
 * The rules, given how to find a day's record: getDayRecord(game, dayNumber) -> the record in normal
 * form, or null. The deduction uses findDayRecord (read-only); the notes page passes its own, which
 * normalizes game.dayRecords in place with the same normalizeDayRecords. Day numbers are read with
 * normalizeDayNumber and alive-during-day with timeline.js isAliveDuringDay on both sides.
 */
function createDayExecutionRules({ getDayRecord }) {
  // Seats executed on this day or later: they were still alive during this day.
  function getLaterExecutionSeats(game, dayNumber) {
    return new Set(
      normalizeAutoExecutionApplied(game?.autoExecutionApplied, getSeatCount(game) || 15)
        .filter((entry) => entry.dayNumber >= dayNumber)
        .map((entry) => Number(entry.seat)),
    );
  }

  // Alive count while day `dayNumber`'s votes were cast, from each player's death
  // phase. Deaths without a phase fall back to: executed on this day or later
  // counts as alive, anything else as dead.
  function countAliveForDay(game, dayNumber) {
    const day = normalizeDayNumber(dayNumber);
    const laterExecutionSeats = getLaterExecutionSeats(game, day);
    return asArray(game?.players).filter((player) => {
      const alive = isAliveDuringDay(player, day);
      if (alive !== null) {
        return alive;
      }

      return player.status === "executed" && laterExecutionSeats.has(Number(player.seat));
    }).length;
  }

  function getDayAliveCount(game, dayNumber, record = null) {
    return normalizeAliveCount(record?.aliveCount) || countAliveForDay(game, dayNumber);
  }

  function getDayExecutionThreshold(game, dayNumber, record = null) {
    const aliveCount = getDayAliveCount(game, dayNumber, record);
    return Math.max(1, Math.ceil((aliveCount || game?.playerCount || 1) / 2));
  }

  function resolveAutomaticDayExecution(game, record) {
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
    const seatCount = getSeatCount(game);
    const best = {
      mode: "auto",
      seat: "",
      votes: 0,
      threshold,
      nominationId: "",
      tied: false,
    };

    asArray(record.nominations).forEach((nomination) => {
      const nomineeSeat = normalizeSeatValue(nomination?.nomineeSeat, seatCount);
      const votes = normalizeVoteSeats(nomination?.voterSeats, seatCount).length;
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

  function resolveDayExecution(game, record) {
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

    const overrideSeat = normalizeSeatValue(record.executionOverride, getSeatCount(game));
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

  function getDayExecutionSeat(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    const result = resolveDayExecution(game, record);
    return result.seat ? Number(result.seat) : 0;
  }

  // Seat that died by execution on this day (送葬者 and similar): 0 when nobody was
  // executed, the executed player survived, or they were already dead.
  function getDayExecutionDeathSeat(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    const seat = getDayExecutionSeat(game, dayNumber);
    if (!seat || record?.executedSurvived) {
      return 0;
    }

    const player = asArray(game?.players).find((item) => Number(item?.seat) === seat) || null;
    return isAliveDuringDay(player, dayNumber) === false ? 0 : seat;
  }

  function getDayVotingSeats(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    if (!record) {
      return [];
    }

    return normalizeVoteSeats(
      asArray(record.nominations).flatMap((nomination) => asArray(nomination?.voterSeats)),
      getSeatCount(game),
    ).map(Number);
  }

  function getDayNominatorSeats(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    if (!record) {
      return [];
    }

    return [
      ...new Set(
        asArray(record.nominations)
          .map((nomination) => normalizeSeatValue(nomination?.nominatorSeat, getSeatCount(game)))
          .filter(Boolean)
          .map(Number),
      ),
    ];
  }

  function hasDayActionHistory(game, dayNumber, actionType) {
    const record = getDayRecord(game, dayNumber);
    const nominations = asArray(record?.nominations);
    if (!nominations.length) {
      return false;
    }

    if (actionType === "vote") {
      return nominations.some(
        (nomination) =>
          nomination?.nominatorSeat ||
          nomination?.nomineeSeat ||
          asArray(nomination?.voterSeats).length,
      );
    }

    if (actionType === "nomination") {
      return nominations.some(
        (nomination) => nomination?.nominatorSeat || nomination?.nomineeSeat,
      );
    }

    return true;
  }

  return {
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
  };
}

const {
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
} = createDayExecutionRules({ getDayRecord: findDayRecord });

export {
  createDayExecutionRules,
  countAliveForDay,
  findDayRecord,
  getDayAliveCount,
  getDayExecutionDeathSeat,
  getDayExecutionSeat,
  getDayExecutionThreshold,
  getDayNominatorSeats,
  getDayVotingSeats,
  hasDayActionHistory,
  normalizeAliveCount,
  normalizeAutoExecutionApplied,
  normalizeDayRecords,
  normalizeExecutionOverride,
  normalizeGameRecords,
  normalizeSeatValue,
  normalizeVoteSeats,
  resolveAutomaticDayExecution,
  resolveDayExecution,
};

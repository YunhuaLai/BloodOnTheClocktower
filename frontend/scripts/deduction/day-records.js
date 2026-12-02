// Day execution rules: who is on the block, the vote threshold, who voted and nominated. The one
// implementation for the deduction (browser worker and /api/deduction/analyze) and the notes page
// (frontend/scripts/notes/notes-day-records.js re-exports it). Pure: nothing here changes the game.
import { aliveAt } from "./timeline.js";

function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeSeatValue(value, playerCount) {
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

function normalizeAliveCount(value) {
  const count = Number.parseInt(value, 10);
  return Number.isFinite(count) && count >= 1 && count <= 99 ? count : null;
}

// changedStatus: the automatic execution is what marked the player executed. False when they were
// already dead (by hand or otherwise), so undoing the execution leaves their death alone. Null for
// entries saved before the flag existed: syncAutoExecutionStatuses then judges by the player's death.
function normalizeAutoExecutionApplied(applied, playerCount) {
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

// Same result as notes-core.js getMaxSeatNumber (travellers can push seats past playerCount).
function getMaxSeatNumber(game) {
  const maxSeat = (game?.players || []).reduce(
    (max, player) => Math.max(max, Number(player.seat) || 0),
    0,
  );
  return Math.max(Number(game?.playerCount) || 0, maxSeat, (game?.players || []).length);
}

// Read-only lookup of a day's record as stored (first match).
function findDayRecord(game, dayNumber) {
  const normalizedDay = clampNumber(Number(dayNumber) || 1, 1, 99);
  return (
    (Array.isArray(game?.dayRecords) ? game.dayRecords : []).find(
      (item) => Number(item?.dayNumber) === normalizedDay,
    ) || null
  );
}

// true / false, or null when a dead player's death has no recorded phase.
// An execution on this day still leaves the player alive during it (see timeline.js).
function isAliveDuringDayByTimeline(player, dayNumber) {
  return aliveAt(player, { type: "day", number: Number(dayNumber) });
}

/**
 * The rules, given how to find a day's record and whether a player was alive during a day:
 * - getDayRecord(game, dayNumber) -> record or null. The deduction reads game.dayRecords as they are;
 *   the notes page normalizes them in place first (ensureDayRecords).
 * - isAliveDuringDay(player, dayNumber) -> true / false / null. The deduction uses timeline.js aliveAt;
 *   the notes page uses notes-death.js, which reads player.death through normalizeDeath. The two agree
 *   on well-formed deaths but not on malformed ones (tests/day-records-parity.test.mjs lists them).
 */
function createDayExecutionRules({ getDayRecord, isAliveDuringDay }) {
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
  function countAliveForDay(game, dayNumber) {
    const laterExecutionSeats = getLaterExecutionSeats(game, dayNumber);
    return (game?.players || []).filter((player) => {
      const alive = isAliveDuringDay(player, dayNumber);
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

    const player = (game?.players || []).find((item) => Number(item.seat) === seat) || null;
    return isAliveDuringDay(player, dayNumber) === false ? 0 : seat;
  }

  function getDayVotingSeats(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    if (!record) {
      return [];
    }

    return normalizeVoteSeats(
      (record.nominations || []).flatMap((nomination) => nomination.voterSeats || []),
      getMaxSeatNumber(game) || game.playerCount,
    ).map(Number);
  }

  function getDayNominatorSeats(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    if (!record) {
      return [];
    }

    return [
      ...new Set(
        (record.nominations || [])
          .map((nomination) => normalizeSeatValue(nomination.nominatorSeat, getMaxSeatNumber(game) || game.playerCount))
          .filter(Boolean)
          .map(Number),
      ),
    ];
  }

  function hasDayActionHistory(game, dayNumber, actionType) {
    const record = getDayRecord(game, dayNumber);
    if (!record || !record.nominations?.length) {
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
} = createDayExecutionRules({ getDayRecord: findDayRecord, isAliveDuringDay: isAliveDuringDayByTimeline });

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
  normalizeSeatValue,
  normalizeVoteSeats,
  resolveAutomaticDayExecution,
  resolveDayExecution,
};

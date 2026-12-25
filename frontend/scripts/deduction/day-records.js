import { recordMetadata } from "./record-metadata.js";
// Day records and the day execution rules: who is on the block, the vote threshold, who voted and
// nominated; and the exiles (a nomination of a traveller), which are not executions. The one implementation for the deduction (browser worker and /api/deduction/analyze)
// and the notes page (frontend/scripts/notes/notes-day-records.js re-exports it). Pure: nothing here
// changes its arguments. The rules read the records through normalizeDayRecords and deaths through
// timeline.js isAliveDuringDay, so a game gives the same answers whether or not the notes page has
// normalized it yet (tests/notes-day-records-parity.test.js).
import { normalizeDeath } from "./deaths.js";
import { isAliveDuringDay, isPresentOnDay, normalizeDayNumber } from "./timeline.js";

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

// Same test as notes-core.js isTravellerPlayer and observations.js.
function isTravellerPlayer(player) {
  return Boolean(player?.isTraveller || player?.seatType === "traveller");
}

/**
 * Whether a nomination is an exile: its nominee is, right now, a traveller. Worked out from the
 * players each time (nothing is stored on the nomination), so a traveller who is removed, or a seat
 * that stops being a traveller's, turns the nomination back into an ordinary one.
 * An exile is not an execution: it never takes part in the day's execution (resolveDayExecution),
 * any player alive or dead may support it without spending a dead vote, and it succeeds on its own
 * when the support reaches getExileThreshold (resolveDayExiles).
 */
function isExileNomination(game, nomination) {
  const seat = normalizeSeatValue(nomination?.nomineeSeat, getSeatCount(game));
  return Boolean(seat) && asArray(game?.players).some((player) => String(player?.seat) === seat && isTravellerPlayer(player));
}

/**
 * How many players were in the game on day `dayNumber`, alive or dead, travellers included: a
 * traveller counts from the day they joined (timeline.js isPresentOnDay; one saved without a
 * joinedDay was there from the start). Without a day: every player, as they are now.
 */
function countPlayersOnDay(game, dayNumber = null) {
  const players = asArray(game?.players);
  if (dayNumber === null || dayNumber === undefined) {
    return players.length;
  }

  return players.filter((player) => isPresentOnDay(player, dayNumber)).length;
}

/**
 * Support an exile on day `dayNumber` needs: half of every player in the game that day, alive or
 * dead, travellers included (countPlayersOnDay), rounded up. Neither the day's alive count nor its
 * manual aliveCount plays a part. A traveller who joins later does not raise the bar for the days
 * before they joined. Without a day: everyone as they are now.
 */
function getExileThreshold(game, dayNumber = null) {
  const total = countPlayersOnDay(game, dayNumber) || Number(game?.playerCount) || 1;
  return Math.max(1, Math.ceil(total / 2));
}

/**
 * Each exile on the record (isExileNomination, with a nominee), in nomination order:
 * { nominationId, seat, votes, threshold, exiled }. Every exile stands alone: exiled when its
 * support reaches the threshold, with no "most votes" between them.
 */
function resolveDayExiles(game, record) {
  if (!game || !record) {
    return [];
  }

  const seatCount = getSeatCount(game);
  const threshold = getExileThreshold(game, record.dayNumber);
  return asArray(record.nominations)
    .filter((nomination) => isExileNomination(game, nomination))
    .map((nomination) => {
      const votes = normalizeVoteSeats(nomination?.voterSeats, seatCount).length;
      return {
        nominationId: nomination.id,
        seat: normalizeSeatValue(nomination.nomineeSeat, seatCount),
        votes,
        threshold,
        exiled: votes >= threshold,
      };
    });
}

// The record's nominations that can lead to an execution: everything but the exiles.
function getExecutionNominations(game, record) {
  return asArray(record?.nominations).filter((nomination) => !isExileNomination(game, nomination));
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
    ...recordMetadata(nomination),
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
    ...recordMetadata(record),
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

// Day-record lists normalizeGameRecords made, with the seat count they were normalized against. They
// are already in normal form, so findDayRecord reads them as they are instead of normalizing every
// list again on each call (the deduction asks for a day's record many times per analysis).
const normalizedRecordLists = new WeakMap();

/**
 * A copy of `game` whose day records, automatic executions and player deaths are in normal form
 * (normalizeDayRecords, normalizeAutoExecutionApplied, deaths.js normalizeDeath), as the notes page
 * keeps them. The deduction runs on this, so /api/deduction/analyze, which gets games the notes page
 * never normalized, reads them the same way. `game` itself is left as it is. The copy is for reading:
 * findDayRecord trusts its day records to stay in normal form.
 */
function normalizeGameRecords(game) {
  if (!game || typeof game !== "object") {
    return game;
  }

  const seatCount = getSeatCount(game);
  const dayRecords = normalizeDayRecords(game.dayRecords, seatCount);
  normalizedRecordLists.set(dayRecords, seatCount);
  return {
    ...game,
    players: Array.isArray(game.players)
      ? game.players.map((player) =>
          player && typeof player === "object" ? { ...player, death: normalizeDeath(player.death, player.status) } : player,
        )
      : game.players,
    dayRecords,
    autoExecutionApplied: normalizeAutoExecutionApplied(game.autoExecutionApplied, seatCount),
  };
}

// A day's record in normal form, or null. Read-only: the notes page's getDayRecord normalizes
// game.dayRecords in place first and finds an equal record. A game from normalizeGameRecords is read
// without normalizing its records again; any other game's records are normalized on each call.
function findDayRecord(game, dayNumber) {
  const day = normalizeDayNumber(dayNumber);
  const seatCount = getSeatCount(game);
  const records = Array.isArray(game?.dayRecords) && normalizedRecordLists.get(game.dayRecords) === seatCount
    ? game.dayRecords
    : normalizeDayRecords(game?.dayRecords, seatCount);
  return records.find((record) => record.dayNumber === day) || null;
}

/**
 * The rules, given how to find a day's record: getDayRecord(game, dayNumber) -> the record in normal
 * form, or null. The deduction uses findDayRecord (read-only); the notes page passes its own, which
 * normalizes game.dayRecords in place with the same normalizeDayRecords. Day numbers are read with
 * normalizeDayNumber and alive-during-day with timeline.js isAliveDuringDay on both sides.
 * wasDeadOnDay(game, player, dayNumber): whether the player was dead on that day though their death no
 * longer says so, because they came back to life since. Only the notes page can tell.
 */
function createDayExecutionRules({ getDayRecord, wasDeadOnDay = () => false }) {
  const isAliveOnDay = (game, player, day) => (wasDeadOnDay(game, player, day) ? false : isAliveDuringDay(player, day));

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
    // A traveller who had not joined yet was not there to be alive (timeline.js isPresentOnDay).
    return asArray(game?.players).filter((player) => {
      if (!isPresentOnDay(player, day)) {
        return false;
      }

      const alive = isAliveOnDay(game, player, day);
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

    // Exiles are not executions: however many support one, it is never on the block.
    getExecutionNominations(game, record).forEach((nomination) => {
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
    return isAliveOnDay(game, player, dayNumber) === false ? 0 : seat;
  }

  // Who voted on the day's nominations (the Flowergirl's "a Demon voted today"). Supporting an exile
  // is not a vote: exiles are left out.
  function getDayVotingSeats(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    if (!record) {
      return [];
    }

    return normalizeVoteSeats(
      getExecutionNominations(game, record).flatMap((nomination) => asArray(nomination?.voterSeats)),
      getSeatCount(game),
    ).map(Number);
  }

  // Who nominated (the Town Crier's "a Minion nominated today"). Calling for an exile is not a
  // nomination: exiles are left out.
  function getDayNominatorSeats(game, dayNumber) {
    const record = getDayRecord(game, dayNumber);
    if (!record) {
      return [];
    }

    return [
      ...new Set(
        getExecutionNominations(game, record)
          .map((nomination) => normalizeSeatValue(nomination?.nominatorSeat, getSeatCount(game)))
          .filter(Boolean)
          .map(Number),
      ),
    ];
  }

  // Whether the day's public actions were noted at all, so that an empty getDayVotingSeats /
  // getDayNominatorSeats means "nobody", not "not written down". An exile counts as noting the day:
  // a day with only an exile had no votes and no nominations.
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

  function getDayExiles(game, dayNumber) {
    return resolveDayExiles(game, getDayRecord(game, dayNumber));
  }

  return {
    countAliveForDay,
    getDayAliveCount,
    getDayExiles,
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
  getDayExiles,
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
  countPlayersOnDay,
  findDayRecord,
  getDayAliveCount,
  getDayExiles,
  getDayExecutionDeathSeat,
  getDayExecutionSeat,
  getDayExecutionThreshold,
  getDayNominatorSeats,
  getDayVotingSeats,
  getExileThreshold,
  hasDayActionHistory,
  isExileNomination,
  isTravellerPlayer,
  normalizeAliveCount,
  normalizeAutoExecutionApplied,
  normalizeDayRecords,
  normalizeExecutionOverride,
  normalizeGameRecords,
  normalizeSeatValue,
  normalizeVoteSeats,
  resolveAutomaticDayExecution,
  resolveDayExecution,
  resolveDayExiles,
};

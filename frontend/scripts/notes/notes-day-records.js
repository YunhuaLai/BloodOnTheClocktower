import {
  createDayExecutionRules,
  countPlayersOnDay,
  getExileThreshold,
  isExileNomination,
  normalizeAliveCount,
  normalizeAutoExecutionApplied,
  normalizeDayRecords as normalizeDayRecordsShared,
  normalizeSeatValue,
  normalizeVoteSeats,
  resolveDayExiles,
} from "../deduction/day-records.js";
import { normalizeDayNumber } from "../deduction/timeline.js";
import { createId } from "../utils.js";
import { getMaxSeatNumber } from "./notes-core.js";
import { isDeadStatus, isKnownDeadVoterOnDay, normalizeDeath, normalizeGhostVoteSource } from "./notes-death.js";
import { actualPhase, phaseIndex } from "./notes-replay.js";

// Day records and the execution rules live in ../deduction/day-records.js, shared with the
// deduction: the same normal form (normalizeDayRecords) and the same rules. The notes page adds what
// only it needs: fresh ids for new records, time stamps, and normalizing game.dayRecords in place.
export { countPlayersOnDay, getExileThreshold, isExileNomination, normalizeAliveCount, normalizeAutoExecutionApplied, normalizeSeatValue, normalizeVoteSeats, resolveDayExiles };

// The exiles the sync marked (syncAutoExecutionStatuses), like game.autoExecutionApplied:
// [{ dayNumber, seat, changedStatus }]. changedStatus: the exile is what killed the traveller (they
// were alive); false when they were already dead, so undoing it leaves their death alone. The field is
// newer than autoExecutionApplied: an entry without the flag is taken as having changed nothing.
export function normalizeAutoExileApplied(applied, playerCount) {
  return normalizeAutoExecutionApplied(applied, playerCount).map((entry) => ({
    ...entry,
    changedStatus: entry.changedStatus === true,
  }));
}

export function createDayRecord(dayNumber) {
  return {
    id: createId("day"),
    dayNumber: normalizeDayNumber(dayNumber),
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

// The shared normal form, plus the notes page's time stamps: a nomination saved without a time gets
// the current one, and publicRecordSavedAt follows whether the day has a summary to show.
export function normalizeDayRecords(records, playerCount) {
  const normalized = normalizeDayRecordsShared(records, playerCount);
  let now = "";
  const stamp = () => (now ||= new Date().toISOString());

  normalized.forEach((record) => {
    record.nominations.forEach((nomination) => {
      nomination.createdAt ||= stamp();
    });

    // Older versions only showed a day's summary after 保存到白天末尾. Now it follows the day's
    // content: a day noted but never saved gets a summary, and a stamp left on a day with nothing to
    // show goes.
    if (!hasDayPublicSummary(record)) {
      record.publicRecordSavedAt = "";
    } else if (!record.publicRecordSavedAt) {
      record.publicRecordSavedAt = getLatestNominationTime(record);
    }
  });

  return normalized;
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
  game.autoExileApplied = normalizeAutoExileApplied(game.autoExileApplied, seatCount);
  return game.dayRecords;
}

export function getDayRecord(game, dayNumber, createIfMissing = false) {
  const records = ensureDayRecords(game);
  const normalizedDay = normalizeDayNumber(dayNumber);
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
  getDayExiles,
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
  wasDeadOnDay,
});

// Where each nomination with a nominee stands against the day's threshold, read off the automatic
// execution so it can never disagree with it. Map of nomination id -> { votes, threshold, status,
// manual, overruled, executed }:
//   "below"        fewer votes than the threshold;
//   "leading"      the nomination the automatic execution picks (its nominationId);
//   "same-nominee" another nomination of that same player with the same top count: the same player
//                  on the block, no tie, but not the nomination that put them there (the first did);
//   "tied"         at the top count, level with a different nominee: nobody is executed;
//   "surpassed"    reached the threshold, but another nomination has more votes.
// manual: the day's execution is set by hand (executionOverride). overruled: the hand-set result
// differs from what the votes gave, on a nomination the votes decided ("leading" or "tied");
// 无人处决 after a tie, or executing the player the votes executed anyway, overrules nothing.
// executed: under a hand-set execution, the nomination of the executed player (their one with the
// most votes, the first of those): one at most, none when the player was not nominated.
// An exile (isExileNomination) is none of these: it gets exile: true and status "exiled" (support
// reached getExileThreshold) or "exile-failed", read off resolveDayExiles; the day's execution and
// its manual override have nothing to do with it (manual, overruled and executed are false).
export function getNominationVoteStatuses(game, record) {
  const statuses = new Map();
  if (!game || !record) {
    return statuses;
  }

  const auto = resolveAutomaticDayExecution(game, record);
  const final = resolveDayExecution(game, record);
  const manual = final.mode !== "auto";
  const changed = manual && final.seat !== auto.seat;
  const seatCount = getMaxSeatNumber(game) || game.playerCount;
  const exiles = new Map(resolveDayExiles(game, record).map((exile) => [exile.nominationId, exile]));
  let executed = null;

  (record.nominations || []).forEach((nomination) => {
    const nomineeSeat = normalizeSeatValue(nomination.nomineeSeat, seatCount);
    if (!nomineeSeat) {
      return;
    }

    const exile = exiles.get(nomination.id);
    if (exile) {
      statuses.set(nomination.id, {
        votes: exile.votes,
        threshold: exile.threshold,
        status: exile.exiled ? "exiled" : "exile-failed",
        exile: true,
        manual: false,
        overruled: false,
        executed: false,
      });
      return;
    }

    const votes = normalizeVoteSeats(nomination.voterSeats, seatCount).length;
    let status = "surpassed";
    if (votes < auto.threshold) {
      status = "below";
    } else if (votes === auto.votes) {
      if (auto.tied) {
        status = "tied";
      } else if (nomination.id === auto.nominationId) {
        status = "leading";
      } else if (nomineeSeat === auto.seat) {
        status = "same-nominee";
      }
    }

    const entry = {
      votes,
      threshold: auto.threshold,
      status,
      exile: false,
      manual,
      overruled: changed && (status === "leading" || status === "tied"),
      executed: false,
    };
    if (final.mode === "manual-seat" && nomineeSeat === final.seat && (!executed || votes > executed.votes)) {
      executed = entry;
    }
    statuses.set(nomination.id, entry);
  });

  if (executed) {
    executed.executed = true;
    executed.overruled = false;
  }

  return statuses;
}

function getPlayerBySeat(game, seat) {
  return (game?.players || []).find((player) => Number(player.seat) === Number(seat)) || null;
}

const dayIndex = (dayNumber) => phaseIndex({ phaseType: "day", phaseNumber: Number(dayNumber) });
const appliedEntries = (game) => [...(game.autoExecutionApplied || []), ...(game.autoExileApplied || [])];
const isEntryOf = (entry, player) => Number(entry.seat) === Number(player?.seat);

// Whether whoever an entry of autoExecutionApplied / autoExileApplied is about has come back to life since.
// Nothing is stored for it: the sync leaves everybody it has an entry for dead, so whoever is alive in a later
// phase was brought back. Such an entry is kept as it is, and neither its day nor an earlier one can kill the
// player again. On the day itself nobody has come back yet: its votes still decide.
// Whoever died again (or is 「?」 now) has to have been seen back in between, or it may only be the date of the same
// death that was changed by hand. An entry from before the changedStatus flag says nothing of the kind: it is
// worked out again as ever, and has the flag from then on.
function isEntryOver(game, entry) {
  const player = getPlayerBySeat(game, entry.seat);
  const day = dayIndex(entry.dayNumber);
  if (!player || typeof entry.changedStatus !== "boolean" || phaseIndex(actualPhase(game)) <= day) {
    return false;
  }
  if (player.status === "alive") {
    return true;
  }
  if (isDeadStatus(player.status) && phaseIndex(player.death) <= day) {
    return false;
  }

  return (
    // The votes of a later day killed them, so they were alive by then.
    appliedEntries(game).some((other) => isEntryOf(other, player) && other.changedStatus === true && dayIndex(other.dayNumber) > day) ||
    wasSeenBack(game, player, entry.dayNumber)
  );
}

// Whether that day or a later phase ended with the player alive although day `dayNumber` had killed them. Alive
// alone does not tell: so are those whose day was only written down later, or whose votes were taken back for a
// while, but then the records of that time do not kill them. (A snapshot has the executions applied; the exiles
// follow from its votes.)
function wasSeenBack(game, player, dayNumber) {
  return Object.entries(game.phaseSnapshots || {}).some(([at, snapshot]) => {
    const then = Number(at) >= dayIndex(dayNumber) && snapshot?.players?.find((item) => item.id === player.id);
    if (then?.status !== "alive") {
      return false;
    }
    const record = snapshot.dayRecords?.find((item) => Number(item.dayNumber) === Number(dayNumber));
    return hasEntry(snapshot.autoExecutionApplied || [], dayNumber, then.seat) ||
      resolveDayExiles({ ...snapshot, playerCount: game.playerCount }, record).some((exile) => exile.exiled && isEntryOf(exile, then));
  });
}

// The seats the votes of a day kill as the records stand now, whoever has come back since: the executed and the
// exiled. A day's threshold may ask for the days before it (wasDeadOnDay), and those again for the ones before
// them: while one question is answered, each day is worked out once.
let killedByDay = null;
function getSeatsKilledOnDay(game, dayNumber) {
  if (killedByDay?.has(dayNumber)) {
    return killedByDay.get(dayNumber);
  }
  const isFirst = !killedByDay;
  killedByDay ||= new Map();
  try {
    const record = (game.dayRecords || []).find((item) => Number(item.dayNumber) === dayNumber);
    const executed = record && !record.executedSurvived ? resolveDayExecution(game, record).seat : "";
    const exiled = record ? resolveDayExiles(game, record).filter((exile) => exile.exiled).map((exile) => exile.seat) : [];
    const seats = [executed, ...exiled].filter(Boolean).map(Number);
    killedByDay.set(dayNumber, seats);
    return seats;
  } finally {
    if (isFirst) {
      killedByDay = null;
    }
  }
}

// Whether a player who has come back since an execution or exile was still dead of it on day `dayNumber`: living
// again has cleared their death, and without this the thresholds of the days they were dead would rise, and
// whoever was executed on one of them come back as well. The snapshot of the day says whether they were dead, the
// records whether that is still so: a death that came later, or votes that have been corrected and no longer kill
// them, do not count.
function wasDeadOnDay(game, player, dayNumber) {
  const day = dayIndex(dayNumber);
  const then = phaseIndex(actualPhase(game)) > day && game.phaseSnapshots?.[day]?.players?.find((item) => item.id === player.id);
  if (!then || !isKnownDeadVoterOnDay(then, dayNumber)) {
    return false;
  }

  return appliedEntries(game).some((entry) =>
    isEntryOf(entry, player) &&
    dayIndex(entry.dayNumber) < day &&
    phaseIndex(then.death) <= dayIndex(entry.dayNumber) &&
    isEntryOver(game, entry) &&
    getSeatsKilledOnDay(game, Number(entry.dayNumber)).includes(Number(player.seat)));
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

// Whether the exile entry's death is still the one the sync wrote: a traveller whose death was since
// changed by hand (another cause) is left alone.
function wasExiledAutomatically(player, entry) {
  return Boolean(entry.changedStatus && isDeadStatus(player?.status) && player?.death?.cause === "exile");
}

// Marks the travellers exiled on each day (resolveDayExiles) dead, cause "exile", on that day, and
// returns what it did, as game.autoExileApplied keeps it. A traveller already dead keeps their death
// (changedStatus false); a traveller exiled twice is marked once, on the first day. isBackSince(player, day):
// they have come back to life since that day, which cannot kill them any more; `kept` are the entries of it.
function applyAutoExiles(game, kept, isBackSince) {
  const applied = [...kept];
  const seen = new Set();
  ensureDayRecords(game).forEach((record) => {
    resolveDayExiles(game, record).forEach((exile) => {
      if (!exile.exiled || seen.has(exile.seat)) {
        return;
      }
      const player = getPlayerBySeat(game, exile.seat);
      const isBack = isBackSince(player, record.dayNumber);
      if (isBack && hasEntry(applied, record.dayNumber, exile.seat)) {
        return;
      }
      if (!isBack) {
        seen.add(exile.seat);
      }
      const changedStatus = Boolean(player && !isBack && !isDeadStatus(player.status));
      if (changedStatus) {
        player.status = "night-dead";
        player.death = normalizeDeath({ phaseType: "day", phaseNumber: record.dayNumber, cause: "exile" }, "night-dead");
      }
      applied.push({ dayNumber: record.dayNumber, seat: exile.seat, changedStatus });
    });
  });
  return applied.sort(byDay);
}

const byDay = (left, right) => left.dayNumber - right.dayNumber;
const hasEntry = (entries, dayNumber, seat) =>
  entries.some((entry) => Number(entry.dayNumber) === Number(dayNumber) && Number(entry.seat) === Number(seat));

// Keeps the players' statuses in step with the day records: the automatic executions (the execution
// rules) and the exiles (a traveller whose exile reached its threshold dies). Whoever has come back to life
// since is left alone (isEntryOver). Returns the executions applied, as game.autoExecutionApplied keeps them;
// the exiles go to game.autoExileApplied.
export function syncAutoExecutionStatuses(game) {
  if (!game) {
    return [];
  }

  const seatCount = getMaxSeatNumber(game) || game.playerCount;
  const previous = normalizeAutoExecutionApplied(game.autoExecutionApplied, seatCount);
  const previousExiles = normalizeAutoExileApplied(game.autoExileApplied, seatCount);

  // Told before anything is undone: that brings players back as well.
  game.autoExecutionApplied = previous;
  game.autoExileApplied = previousExiles;
  const isOver = (entry) => isEntryOver(game, entry);
  const keptExecutions = previous.filter(isOver);
  const keptExiles = previousExiles.filter(isOver);
  const over = [...keptExecutions, ...keptExiles];
  const isBackSince = (player, dayNumber) =>
    over.some((entry) => isEntryOf(entry, player) && entry.dayNumber >= dayNumber) || wasDeadOnDay(game, player, dayNumber);

  // Undo what the last sync did, then work it out again from the day records: a vote changed back,
  // a nominee changed or a nomination deleted leaves nobody executed by mistake. A ghost vote marked
  // on a player who is executed again is kept; one on a player brought back is cleared below.
  const undone = new Map();
  previous.forEach((entry) => {
    const player = getPlayerBySeat(game, entry.seat);
    if (over.includes(entry) || player?.status !== "executed" || !wasExecutedAutomatically(player, entry)) {
      return;
    }
    undone.set(player, {
      ghostVoteUsed: Boolean(player.ghostVoteUsed),
      ghostVoteSource: normalizeGhostVoteSource(player),
    });
    player.status = "alive";
    player.death = null;
  });
  // The exiles the last sync marked are undone the same way.
  previousExiles.forEach((entry) => {
    const player = getPlayerBySeat(game, entry.seat);
    if (over.includes(entry) || !wasExiledAutomatically(player, entry) || undone.has(player)) {
      return;
    }
    undone.set(player, {
      ghostVoteUsed: Boolean(player.ghostVoteUsed),
      ghostVoteSource: normalizeGhostVoteSource(player),
    });
    player.status = "alive";
    player.death = null;
  });

  game.autoExecutionApplied = keptExecutions;
  game.autoExileApplied = keptExiles;

  // Exiles first: they depend on nothing but the votes and the players, while an exile on an earlier
  // day changes how many are alive (the execution threshold) on later days.
  // The entries go into the game as they are made: the threshold of a later day may ask whether somebody came
  // back before it (wasDeadOnDay), and an entry made in this round can be what tells.
  const exiles = applyAutoExiles(game, keptExiles, isBackSince);
  game.autoExileApplied = exiles;
  exiles.forEach((entry) => {
    const player = getPlayerBySeat(game, entry.seat);
    if (isDeadStatus(player?.status) && undone.has(player)) {
      Object.assign(player, undone.get(player));
      undone.delete(player);
    }
  });

  const applied = [...keptExecutions];
  ensureDayRecords(game).forEach((record) => {
    const result = resolveDayExecution(game, record);
    if (!result.seat || record.executedSurvived) {
      return;
    }

    const player = getPlayerBySeat(game, result.seat);
    const isBack = isBackSince(player, record.dayNumber);
    if (isBack && hasEntry(applied, record.dayNumber, result.seat)) {
      return;
    }

    // Executing an already-dead player keeps their original death.
    const changedStatus = Boolean(player && !isBack && !isDeadStatus(player.status));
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
    game.autoExecutionApplied = [...applied];
  });

  undone.forEach((_, player) => {
    player.ghostVoteUsed = false;
    player.ghostVoteSource = "";
  });

  game.autoExecutionApplied = applied.sort(byDay);
  // Who is dead on which day may have changed: the dead votes follow.
  syncAutoGhostVotes(game);
  return applied;
}

// Votes the player certainly cast while dead (their death has a phase before the vote), as
// { dayNumber, nominationId }. Supporting an exile (isExileNomination) is open to the dead and spends
// no dead vote: it is never one of these.
export function getDeadVotes(game, player) {
  const seat = String(player?.seat || "");
  if (!seat || !isDeadStatus(player?.status)) {
    return [];
  }

  return (Array.isArray(game?.dayRecords) ? game.dayRecords : []).flatMap((record) =>
    isKnownDeadVoterOnDay(player, record?.dayNumber)
      ? (record.nominations || [])
          .filter((nomination) => (nomination.voterSeats || []).map(String).includes(seat) && !isExileNomination(game, nomination))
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

// Dead players whose dead votes (getDeadVotes) are recorded in more than one nomination: a dead
// player has a single dead vote, so all but the first are a conflict in the notes (a mistake, or an
// ability that gave them more). Only a hint: vote counts, executions and ghostVoteUsed are untouched,
// and a ghost vote switched off by hand does not excuse it: only the votes count.
// Returns [{ seat, votes: [{ dayNumber, nominationId, nominationIndex, extra }] }], votes in the
// order cast (by day, then nomination order on the day); `extra` is every vote after the first.
export function getDeadVoteConflicts(game) {
  const records = Array.isArray(game?.dayRecords) ? game.dayRecords : [];
  const nominationIndexOf = (dayNumber, nominationId) => {
    const record = records.find((item) => Number(item?.dayNumber) === dayNumber);
    return (record?.nominations || []).findIndex((nomination) => nomination.id === nominationId);
  };

  return (game?.players || []).flatMap((player) => {
    const votes = getDeadVotes(game, player)
      .map((vote) => ({ ...vote, nominationIndex: nominationIndexOf(vote.dayNumber, vote.nominationId) }))
      .sort((left, right) => left.dayNumber - right.dayNumber || left.nominationIndex - right.nominationIndex);
    if (votes.length < 2) {
      return [];
    }
    return [{ seat: String(player.seat), votes: votes.map((vote, index) => ({ ...vote, extra: index > 0 })) }];
  });
}

// The conflicting dead vote of `seat` in this nomination, with the player's first dead vote and all
// of them: { seat, vote, first, votes }, or null when that vote is no conflict.
export function findDeadVoteConflict(conflicts, seat, nominationId) {
  const conflict = (conflicts || []).find((item) => item.seat === String(seat));
  const vote = conflict?.votes.find((item) => item.nominationId === nominationId);
  return vote ? { seat: conflict.seat, vote, first: conflict.votes[0], votes: conflict.votes } : null;
}

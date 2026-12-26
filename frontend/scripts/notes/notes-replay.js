// Of our own modules only the deduction's: the notes page's all import this one.
import { countAliveForDay, createDayExecutionRules, findDayRecord, resolveDayExiles } from "../deduction/day-records.js";
import { isDeadStatus } from "../deduction/deaths.js";
import { isRoleNamed } from "../deduction/role-names.js";
import { isAliveDuringDay } from "../deduction/timeline.js";

const copy = value => structuredClone(value);
const list = value => Array.isArray(value) ? value : [];
const pick = (value, keys) => Object.fromEntries(keys.split(" ").filter(k => value?.[k] !== undefined).map(k => [k, value[k]]));
export function phase(value) {
  const { phaseType, phaseNumber } = value || {};
  return ["night","day"].includes(phaseType) && Number.isInteger(phaseNumber) && phaseNumber > 0 && phaseNumber <= 99
    ? { phaseType, phaseNumber } : null;
}
export function parsePhase(text) {
  const legacy = /^第\s*(\d+)\s*(天|夜)$/.exec(String(text).trim());
  if (legacy) return phase({ phaseType:legacy[2] === "夜" ? "night" : "day", phaseNumber:Number(legacy[1]) });
  const match = /^(夜晚?|白天|日|天)\s*(\d+)$/.exec(String(text).trim());
  return match && phase({ phaseType: match[1].startsWith("夜") ? "night" : "day", phaseNumber: Number(match[2]) });
}
export const actualPhase = game => phase(game.furthestPhase) || phase(game);
export const phaseIndex = p => phase(p) ? p.phaseNumber * 2 + Number(p.phaseType === "day") : -1;
// Whether `at` is still being played: the furthest phase, until the game ends and its ending takes the snapshot of it.
// A game that was continued goes on in that phase, so the snapshot of the ending no longer stands for it.
export const isLivePhase = (game, at) => phaseIndex(at) === phaseIndex(actualPhase(game)) &&
  (!game.endedAt || !game.phaseSnapshots?.[phaseIndex(at)]);
const by = (p, end) => phaseIndex(p) >= 0 && phaseIndex(p) <= phaseIndex(end);
export function visible(record, end, view) {
  if (!by(record.occurredPhase || record, end)) return false;
  if (view === "public") return record.visibility === "public" && by(record.publishedPhase, end);
  if (view === "omniscient") return true;
  return record.visibility !== "storyteller" && by(record.learnedPhase || record.occurredPhase || record, end);
}
const judgement = "alignment tags condition notes extraInfo guessedRole";
function references(game) {
  return copy({
    players: game.players.map(p => pick(p,"id seat name guessedRole isTraveller seatType joinedDay status death roleInfo claimHistory")),
    dayRecords: game.dayRecords, autoExecutionApplied: game.autoExecutionApplied,
  });
}
export function rememberSeats(game, leaving) {
  const at = actualPhase(game);
  (game.seatHistory ||= []).push({ at, ...references(game) });
  if (leaving) {
    (game.departures ||= []).push({
      ...pick(leaving,"id name joinedPhase joinedDay alignment"), leftPhase: at,
      seats: game.seatHistory.flatMap(h => h.players.filter(p => p.id === leaving.id).map(p => ({ at:h.at, seat:p.seat }))),
    });
  }
}
export function savePhase(game, summary = null, correct = false) {
  const end = correct ? phase(game) : actualPhase(game);
  if (!end) return false;
  const key = phaseIndex(end);
  const snapshots = game.phaseSnapshots ||= {};
  const last = snapshots[key];
  if (correct ? !last : !isLivePhase(game,end)) return false;
  // Always a new object: whoever remembers a snapshot (undo, saving, sync) can tell by that whether it changed.
  // One left by an ending is taken again, but its analysis is kept where there is no newer one: it cannot be had
  // back, and the replay says so when the records have changed since.
  const snapshot = correct ? copy(last)
    : { ...references(game), at:end, summary:copy(last?.summary ? { ...last.summary, ...summary } : summary) };
  for (const p of snapshot.players) {
    const current = game.players.find(item => item.id === p.id);
    if (current) Object.assign(p, copy(pick(current, judgement)));
  }
  snapshots[key] = Object.assign(snapshot, copy(pick(game,"suspectedRoles inference")));
  return true;
}
export function advance(game, target, summary) {
  const last = actualPhase(game);
  if (phaseIndex(target) > phaseIndex(last)) {
    savePhase(game, summary);
    game.furthestPhase = phase(target);
  } else game.furthestPhase = last;
  Object.assign(game, phase(target));
}
const dayIndex = dayNumber => phaseIndex({ phaseType:"day", phaseNumber:Number(dayNumber) });
const appliedEntries = game => [...list(game.autoExecutionApplied),...list(game.autoExileApplied)];
const isEntryOf = (entry, player) => Number(entry.seat) === Number(player?.seat);
const sameDay = (left, right) => Number(left) === Number(right);
const { countAliveForDay:countAliveThen, resolveDayExecution } = createDayExecutionRules({ getDayRecord:findDayRecord, wasDeadOnDay });

// Whether whoever an entry of autoExecutionApplied / autoExileApplied is about has come back to life since.
// Nothing is stored for it: syncAutoExecutionStatuses (notes-day-records.js) leaves everybody it has an entry for
// dead, so whoever is alive in a later phase was brought back. Such an entry is kept as it is, and neither its day
// nor an earlier one can kill the player again. On the day itself nobody has come back yet: its votes still decide.
// Whoever died again (or is 「?」 now) has to have been seen back in between, or it may only be the date of the same
// death that was changed by hand. An entry from before the changedStatus flag says nothing of the kind: it is
// worked out again as ever, and has the flag from then on.
export function isEntryOver(game, entry) {
  const player = game.players.find(p => isEntryOf(entry,p));
  const day = dayIndex(entry.dayNumber);
  if (!player || typeof entry.changedStatus !== "boolean" || phaseIndex(actualPhase(game)) <= day) return false;
  if (player.status === "alive") return true;
  if (isDeadStatus(player.status) && phaseIndex(player.death) <= day) return false;
  return (
    // The votes of a later day killed them, so they were alive by then.
    appliedEntries(game).some(other => isEntryOf(other,player) && other.changedStatus === true && dayIndex(other.dayNumber) > day) ||
    wasSeenBack(game,player,entry.dayNumber)
  );
}

// Whether that day or a later phase ended with the player alive although day `dayNumber` had killed them. Alive
// alone does not tell: so are those whose day was only written down later, or whose votes were taken back for a
// while, but then the records of that time do not kill them.
function wasSeenBack(game, player, dayNumber) {
  return Object.keys(game.phaseSnapshots || {}).some(index => {
    if (Number(index) < dayIndex(dayNumber)) return false;
    const snapshot = game.phaseSnapshots[index];
    const then = list(snapshot?.players).find(p => p.id === player.id);
    return then?.status === "alive" && [...list(snapshot.autoExecutionApplied),...exilesIn(game,snapshot)]
      .some(entry => isEntryOf(entry,then) && sameDay(entry.dayNumber,dayNumber));
  });
}

// The entries autoExileApplied had at a snapshot, which does not have them: they follow from its votes, by the seats
// of that time. changedStatus: by the death it has for them, unless the game's own entry says that the exile is not
// what killed them: they were dead already, and it was the user who wrote the exile down. (Once their death is a
// different one, the entry says so of any exile.)
function exilesIn(game, snapshot) {
  const exiles = readExiles(game,snapshot);
  const unmade = list(game.autoExileApplied).filter(entry => entry.changedStatus === false);
  if (!unmade.length) return exiles;
  const isUnmade = exile => {
    const { id } = snapshot.players.find(p => isEntryOf(exile,p)) || {};
    const player = game.players.find(p => p.id === id);
    return unmade.some(entry => isEntryOf(entry,player) && sameDay(entry.dayNumber,exile.dayNumber)) &&
      (!isDeadStatus(player.status) || isExileOf(player.death,exile.dayNumber));
  };
  return exiles.map(exile => exile.changedStatus && isUnmade(exile) ? { ...exile, changedStatus:false } : exile);
}
const isExileOf = (death, dayNumber) => death?.cause === "exile" && phaseIndex(death) === dayIndex(dayNumber);

// Kept for each snapshot, which is never changed in place (savePhase): every question about a day asks for them again.
const snapshotExiles = new WeakMap();
function readExiles(game, snapshot) {
  const known = snapshotExiles.get(snapshot);
  if (known && known.playerCount === game.playerCount) return known.exiles;
  const then = { ...snapshot, playerCount:game.playerCount };
  const exiles = list(snapshot.dayRecords).flatMap(record => resolveDayExiles(then,record).filter(exile => exile.exiled).map(exile => {
    const { death } = then.players.find(p => isEntryOf(exile,p)) || {};
    return { dayNumber:record.dayNumber, seat:exile.seat, changedStatus:isExileOf(death,record.dayNumber) };
  }));
  snapshotExiles.set(snapshot,{ playerCount:game.playerCount, exiles });
  return exiles;
}

// The game as it stood at the end of an earlier phase: its snapshot, and those before it.
function gameAt(game, index) {
  const snapshot = game.phaseSnapshots[index];
  return { ...pick(snapshot,"players dayRecords autoExecutionApplied"), autoExileApplied:exilesIn(game,snapshot), playerCount:game.playerCount,
    furthestPhase:{ phaseType:index % 2 ? "day" : "night", phaseNumber:Math.floor(index / 2) },
    phaseSnapshots:Object.fromEntries(Object.entries(game.phaseSnapshots).filter(([at]) => Number(at) < index)) };
}

// The days whose votes the death of `player` in `game` is the work of: the sync would take it back with them. None
// for a death that was set by hand.
function getKillingDays(game, player) {
  const isExile = player.death?.cause === "exile";
  if (player.status !== "executed" && !isExile) return [];
  const entries = list(isExile ? game.autoExileApplied : game.autoExecutionApplied).filter(entry => isEntryOf(entry,player) && !isEntryOver(game,entry));
  // One without the flag may be about somebody dead already: only a death that looks exactly like it counts. An exile
  // is told by its cause alone, also once its date was changed by hand.
  return entries.some(entry => isExile || (entry.changedStatus ?? phaseIndex(player.death) === dayIndex(entry.dayNumber)))
    ? entries.map(entry => entry.dayNumber) : [];
}

// The deaths `player` has come back from, as last known before that: { at, then }, the last phase that ended with
// them dead and the player as they were then. A date corrected or a death written down later is in it, while
// the snapshot of the day itself may not have it yet.
function getPastDeaths(game, player) {
  const deaths = [];
  let last = null;
  const live = phaseIndex(actualPhase(game));
  const comesBack = (state, entries) => state.status === "alive" ||
    // Killed by the votes of a later day: they were alive by then.
    entries.some(entry => isEntryOf(entry,state) && entry.changedStatus === true && dayIndex(entry.dayNumber) > last.at);
  for (const index of Object.keys(game.phaseSnapshots || {}).map(Number).sort((left,right) => left - right)) {
    const then = index <= live && list(game.phaseSnapshots[index]?.players).find(p => p.id === player.id);
    if (!then) continue;
    if (last && comesBack(then,[...list(game.phaseSnapshots[index].autoExecutionApplied),...exilesIn(game,game.phaseSnapshots[index])])) {
      deaths.push(last);
      last = null;
    }
    if (isDeadStatus(then.status)) last = { at:index, then };
  }
  if (last && comesBack(player,appliedEntries(game))) deaths.push(last);
  return deaths;
}

// The seats the votes of a day kill as the records stand now, whoever has come back since: the executed and the
// exiled. A day's threshold may ask for the days before it (wasDeadOnDay), and those again for the ones before
// them: while one question is answered, each day is worked out once.
let killedByDay = null;
function getSeatsKilledOnDay(game, dayNumber) {
  if (killedByDay?.has(dayNumber)) return killedByDay.get(dayNumber);
  const isFirst = !killedByDay;
  killedByDay ||= new Map();
  try {
    const record = list(game.dayRecords).find(item => sameDay(item.dayNumber,dayNumber));
    const executed = record && !record.executedSurvived ? resolveDayExecution(game,record).seat : "";
    const exiled = record ? resolveDayExiles(game,record).filter(exile => exile.exiled).map(exile => exile.seat) : [];
    const seats = [executed,...exiled].filter(Boolean).map(Number);
    killedByDay.set(dayNumber,seats);
    return seats;
  } finally {
    if (isFirst) killedByDay = null;
  }
}

// Whether a player who has come back since was dead on day `dayNumber`: living again has cleared their death, and
// without this the thresholds of the days they were dead would rise, and whoever was executed on one of them come back
// as well. The snapshots say when they were dead (getPastDeaths). A death by the votes has to be so by the records of
// now as well: votes that have been corrected and no longer kill them do not count. A death set by hand does: one
// marked by mistake cannot be told from one that was undone, so the user sets the alive count of its days.
export function wasDeadOnDay(game, player, dayNumber) {
  const day = dayIndex(dayNumber);
  if (!player || phaseIndex(actualPhase(game)) <= day) return false;
  return (knownDeaths.get(game)?.get(player.id) || getPastDeaths(game,player)).some(({ at, then }) => {
    if (at < day) return false;
    // A death without a phase counts as dead unless it was that day's execution, as in countAliveForDay.
    const alive = isAliveDuringDay(then,dayNumber) ?? (then.status === "executed" &&
      list(game.phaseSnapshots[at].autoExecutionApplied).some(entry => isEntryOf(entry,then) && dayIndex(entry.dayNumber) >= day));
    if (alive) return false;
    const killedOn = getKillingDays(gameAt(game,at),then);
    return !killedOn.length || appliedEntries(game).some(entry => isEntryOf(entry,player) && dayIndex(entry.dayNumber) < day &&
      (phaseIndex(then.death) <= dayIndex(entry.dayNumber) || killedOn.some(killer => sameDay(killer,entry.dayNumber))) &&
      getSeatsKilledOnDay(game,Number(entry.dayNumber)).includes(Number(player.seat)));
  });
}

// While `work` takes the deaths by the votes back and works them out again (syncAutoExecutionStatuses), whoever it is at
// is alive for the moment without having come back: who has is settled before.
const knownDeaths = new WeakMap();
export function withKnownDeaths(game, work) {
  knownDeaths.set(game,new Map(list(game.players).map(p => [p.id,getPastDeaths(game,p)])));
  try {
    return work();
  } finally {
    knownDeaths.delete(game);
  }
}

const structuredTypes = new Set(["seat","player","role","number","boolean","choice","team","character_type","status"]);
function entries(rows, roles, section) {
  const fields = new Set(roles.flatMap(role => list(role.abilityData?.interactionSchema?.[section]?.fields)).filter(f => structuredTypes.has(f.type)).flatMap(f => [f.key,...list(f.aliases)]));
  return list(rows).map(row => Object.fromEntries(Object.entries(row || {}).filter(([k,v]) =>
    fields.has(k) && ["string","boolean","number"].includes(typeof v))));
}
function evidence(info, end, view, live, deduction, roles) {
  if (!info) return undefined;
  if (!Array.isArray(info.records)) return live && view === "player" ?
    { version:2, roleId:info.roleId, targetEntries:entries(info.targetEntries,roles,"target"), resultEntries:entries(info.resultEntries,roles,"result") } : undefined;
  const records = info.records.filter(r => visible(r,end,view) && (!deduction || r.includeInDeduction !== false)).map(r => ({
    ...phase(r), ...(r.claimId ? {claimId:r.claimId} : {}), targetEntries:entries(r.targetEntries,roles,"target"), resultEntries:entries(r.resultEntries,roles,"result"),
    ...deduction ? {} : view === "public" ? { visibility:"public", publishedPhase:phase(r.publishedPhase), learnedPhase:phase(r.publishedPhase) }
      : { learnedPhase:phase(r.learnedPhase) || phase(r), estimated:!r.learnedPhase || r.estimated === true },
  }));
  return records.length ? { version:3, roleId:info.roleId, records } : undefined;
}
function days(source,end,view) {
  return list(source.dayRecords).filter(d => by({phaseType:"day",phaseNumber:d.dayNumber},end)).map(d => ({
    ...pick(d,"dayNumber executionOverride executedSurvived aliveCount"),
    nominations:list(d.nominations).filter(n => (!n.visibility && view !== "public") || visible({...n,occurredPhase:{phaseType:"day",phaseNumber:d.dayNumber}},end,view))
      .map(n => ({ ...pick(n,"id nominatorSeat nomineeSeat voterSeats"),
        ...(view === "public" ? { visibility:"public", publishedPhase:phase(n.publishedPhase) } : {}) })),
  }));
}
export function restorePhase(game, { at = phase(game), view = "player", deduction = false, roles = [] } = {}) {
  const live = isLivePhase(game,at);
  const snapshot = game.phaseSnapshots?.[phaseIndex(at)];
  const source = live ? game : snapshot;
  const result = { ...pick(game,"id title scriptMode scriptId scriptName customRoleIds fabledRoleIds playerCount createdAt updatedAt"),
    ...phase(at), mode:"player", players:[], dayRecords:[] };
  if (!Array.isArray(source?.players)) return { ...result, unavailable:"该阶段没有快照，无法还原当时的座位和判断" };
  const sameSeats = source.players.length === game.players.length && source.players.every(p => game.players.some(q => q.id === p.id && q.seat === p.seat));
  const data = live ? game : source;
  result.dayRecords = days(data,at,view);
  if (view === "player" && !deduction) {
    result.conversations = list(game.conversations).filter(c => visible(c,at,view));
    result.timeline = list(game.timeline).filter(entry => by(entry,at)).map(entry => pick(entry,"id type phaseType phaseNumber phase text createdAt"));
  }
  if (view !== "public") Object.assign(result,pick(source,"suspectedRoles inference"));
  if (view === "player" && source.summary) result.summary = source.summary;
  result.players = source.players.map(p => {
    const current = game.players.find(q => q.id === p.id) || p;
    const player = pick(p,"id seat isTraveller seatType joinedDay status");
    if (view !== "public") Object.assign(player,pick(p,judgement));
    // In a storyteller's game the drunk/poisoned mark is the real state, not a judgement.
    if (game.mode === "storyteller" && view === "player") delete player.condition;
    if (p.death && by(p.death,at)) player.death = pick(p.death,view === "public" ? "phaseType phaseNumber" : "phaseType phaseNumber cause");
    const claims = list(current.claimHistory).filter(c => (visible(c,at,view) ||
      (live && view === "player" && !c.occurredPhase && c.visibility !== "storyteller")) && !by(c.withdrawnPhase,at));
    const primary = claims.filter(c => c.primary !== false && (!deduction || c.includeInDeduction !== false)).sort((a,b) => {
      const rank = c => phaseIndex(by(c.primaryPhase,at) && view !== "public" ? c.primaryPhase :
        view === "public" ? c.publishedPhase : c.learnedPhase || c.occurredPhase);
      return rank(a) - rank(b);
    }).at(-1);
    player.claim = primary?.role || (live && view === "player" && !current.claimHistory ? current.claim || "" : "");
    if (!deduction && claims.length) player.claimHistory = claims.map(c => ({
      ...pick(c,"id playerId role primary visibility occurredPhase"),
      ...(view === "public" ? { learnedPhase:phase(c.publishedPhase), publishedPhase:phase(c.publishedPhase) } :
        { learnedPhase:phase(c.learnedPhase) || phase(c.occurredPhase), estimated:!c.learnedPhase }),
    }));
    const owner = sameSeats ? current : p;
    const own = sameSeats ? primary : list(p.claimHistory).find(c => c.id === primary?.id);
    // Records follow the role (notes-claim-history.js): claimed more than once, those of all its claims are in one place.
    const isClaimed = info => isRoleNamed(roles.find(role => role.id === info?.roleId),player.claim);
    const archived = own?.roleInfo ||
      (!isClaimed(owner.roleInfo) && list(owner.claimHistory).findLast(c => isClaimed(c.roleInfo))?.roleInfo);
    const selected = primary && primary.role !== owner.claim && archived ? archived : owner.roleInfo;
    // Old storyteller records predate visibility flags. Their roleId can itself disclose the true role.
    const safeInfo = game.mode === "storyteller" && view === "player"
      ? { roleId:selected?.roleId, records:list(selected?.records).filter(r => r.visibility) } : selected;
    const recorded = roles.find(role => role.id === selected?.roleId);
    const info = evidence(safeInfo,at,view,live,deduction,
      recorded ? [recorded] : roles.filter(role => isRoleNamed(role,player.claim))); // an id this library does not know
    if (info?.records) info.records = info.records.filter(r => !r.claimId || r.claimId === primary?.id || isClaimed(selected));
    info?.records?.forEach(r => {
      if (deduction) delete r.claimId;
      else if (r.claimId && primary) r.claimId = primary.id; // the other claim may not be for this view
    });
    // The record of another claim than the one shown here, or in a storyteller's game that of the true role: not to be read
    // as this claim's (notes-role-info-owner.js).
    const isOthers = Boolean(selected?.roleId) && !isClaimed(selected) &&
      (game.mode === "storyteller" || (selected === owner.roleInfo && Boolean(primary) && primary.role !== owner.claim));
    if (info && (deduction || !isOthers) && (!info.records || info.records.length)) player.roleInfo = info;
    return player;
  });
  return copy(result);

}
export function publicPhase(game, roles, at = actualPhase(game)) {
  return restorePhase(game,{at,view:"public",roles});
}

// The travellers who left by the phase of `source`, in circle order, for the deduction (seating.js):
// `before` is how many of the travellers at the table sit before them. Later travellers moved up when one
// left, so the seats are put back from the last departure to the first.
const MAX_DEPARTURES = 10; // what deduction/validation.js accepts
function departuresBefore(game, source, view) {
  const residents = source.players.filter(p => !p.isTraveller).length;
  const circle = source.players.filter(p => p.isTraveller).sort((a,b) => a.seat - b.seat);
  const seated = new Set(circle);
  list(game.departures).filter(d => by(d.leftPhase,source) && !source.players.some(p => p.id === d.id)).slice(-MAX_DEPARTURES)
    .reverse().forEach(d => {
      const seat = Number(list(d.seats).at(-1)?.seat);
      if (seat > residents) circle.splice(seat - residents - 1,0,d);
    });
  return circle.filter(d => !seated.has(d)).map(d => {
    // Their state when they left: rememberSeats writes it down with everybody else's.
    const last = list(game.seatHistory).flatMap(h => list(h.players)).filter(p => p.id === d.id).at(-1);
    return { before:circle.slice(0,circle.indexOf(d)).filter(p => seated.has(p)).length,
      ...pick(d,"joinedDay joinedPhase leftPhase"), ...pick(last,"status death"),
      ...(view === "public" ? {} : pick(d,"alignment")) };
  });
}

// The fields buildDeductionInput gained later, by the minor version of the first engine (3.x) that reads them.
const GAINED = [[7,["joinedPhase","departures"]],[8,["condition"]]];
// The input as the notes page built it for an earlier engine: the same records without those fields.
export function inputForEngine(input, engine) {
  const minor = Number(/^3\.(\d+)/.exec(engine)?.[1] ?? 0);
  const later = new Set(GAINED.filter(([since]) => since > minor).flatMap(([,fields]) => fields));
  const known = value => Object.fromEntries(Object.entries(value).filter(([key]) => !later.has(key)));
  return { ...known(input), players:input.players.map(known) };
}

// What the days somebody back since was dead on (wasDeadOnDay) need: the deduction only gets the players as they are
// at `at`, and would take them to have been alive all along. Written into the day's record as if set by hand, which the
// deduction reads already: the alive count, and that an execution of somebody dead killed nobody. A day that is right
// without it stays as it is, so the input of a game with nobody back, and the digest history.js compares, do too.
function withPastDeaths(game, input, at) {
  const live = isLivePhase(game,at);
  if (!input.dayRecords.length || !live && !game.phaseSnapshots?.[phaseIndex(at)]) return input.dayRecords;
  const then = live ? game : gameAt(game,phaseIndex(at));
  return input.dayRecords.map(record => {
    const dead = then.players.filter(p => wasDeadOnDay(then,p,record.dayNumber));
    if (!dead.length) return record;
    const aliveCount = record.aliveCount || countAliveThen(then,record.dayNumber);
    const counted = record.aliveCount || aliveCount === countAliveForDay(input,record.dayNumber) ? record : { ...record, aliveCount };
    const { seat } = resolveDayExecution(then,counted);
    return seat && dead.some(p => Number(p.seat) === Number(seat)) ? { ...counted, executedSurvived:true } : counted;
  });
}

export function buildDeductionInput(game, options = {}) {
  const source = restorePhase(game,{...options,deduction:true});
  const departures = departuresBefore(game,source,options.view);
  // Whether a traveller was there the night before the day they joined. Snapshots do not have it.
  const joined = p => p.isTraveller ? pick([...game.players,...list(game.departures)].find(q => q.id === p.id),"joinedPhase") : {};
  // Left out when the user marked nothing: the input of such a game, and the digest history.js compares, stay the same.
  const marked = p => ["poisoned","drunk","sober"].includes(p.condition) ? pick(p,"condition") : {};
  return { ...pick(source,"scriptMode scriptId customRoleIds playerCount phaseType phaseNumber"),
    dayRecords:withPastDeaths(game,source,options.at || game),
    players:source.players.map(p => ({ ...pick(p,"seat isTraveller seatType joinedDay status death alignment tags claim roleInfo"), ...marked(p), ...joined(p) })),
    ...(departures.length ? { departures } : {}) };
}

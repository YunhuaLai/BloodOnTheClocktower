import { getRoleById } from "../catalog-helpers.js";
import { isDeadStatus } from "../deduction/deaths.js";
import { getPlayerDraft } from "../notes-state.js";
import { typeLabels } from "../state.js";
import { escapeHtml } from "../utils.js";
import {
  actsWhenDead,
  diesByProxy,
  getDeathFields,
  getDefences,
  getMalfunctions,
  getRegistrations,
  getUnknownVictimCells,
  getVictimCells,
  hasUnknownMalfunction,
  hasEnd,
  hasWornOff,
  isPermanent,
  isProtector,
  isSeatField,
  isUsedOnce,
  judgeChoice,
  keepsMinionAbility,
  mayDieOfChoice,
  outlastsAbility,
  outlivesSource,
  swapsCharacters,
} from "./night-effects.js";
import { IMPAIRMENTS, normalizeMarks } from "./night-marks.js";
import { findAcquiredRole, getCurrentAcquiredAbilities } from "./notes-acquired-abilities.js";
import { getTravellerPlayers } from "./notes-core.js";
import { syncAutoGhostVotes } from "./notes-day-records.js";
import { applyStatusChange } from "./notes-death.js";
import { findOverlayRole, getTrueAlignment, isPretendAbility, splitMarkers } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import { getStepKey } from "./notes-storyteller-guide-steps.js";
import { getNightOrderRoles } from "./notes-storyteller-night-order.js";

// 夜间向导的一步选了谁之后，用一次点按把结果落到魔典：「夜里死亡 / 没有死亡」「中毒」「醉酒」。
// 不会自己标人：保护、替死、免死都由说书人判断，这里只列出这一步可能影响到谁。存档的格式见 night-marks.js。
// 只有一件事是自动的：来源死亡、离开或失去能力（自己醉毒、换了角色、标了「失去能力」），他造成的中毒、醉酒立刻结束。
// 「即使你已死亡」的（店小二）和死后才开始的（心上人）不因死亡结束，但同样不能没有能力。
// 来源只是一时没有能力（醉毒、「失去能力」）时，等他恢复，还没到期的自动继续（paused）；死亡或换了角色则不再继续，
// 除非造成它的那次改动在同一阶段里被收回。整局有效、和来源再也无关的（permanent：舞蛇人，中毒后两人就换了角色）除外。
// 轮到来源行动时他已经醉毒的，那次选择是浪费的，不算暂停，以后也不补。这按夜序看，不按点按钮的先后（replayNight）。

const isImpairment = (kind) => IMPAIRMENTS.includes(kind);
const isImpaired = (player) => isImpairment(player?.condition);
const isDead = (player) => isDeadStatus(player?.status);
/** 「没有死亡」「没有中毒」: only said, and it changes nobody. */
const isAnswer = (mark) => ["spared", "well"].includes(mark.kind);
const isInForce = (mark) => isImpairment(mark.kind) && !mark.off;
/** Whether the button of the mark is down: still so when it only waits for its source to recover. */
const isPressed = (mark) => !mark.off || Boolean(mark.paused);
const keyOf = (player, role) => JSON.stringify([player.id, role.id]);

/** Whose step a key stands for, and for which role: { playerId, role }. */
export function readKey(by) {
  try {
    const [playerId, roleId] = JSON.parse(by);
    return { playerId, role: getRoleById(roleId) };
  } catch {
    return {};
  }
}

/** What a role does to others, or to whoever acts: 堇菜 may do both on one night. */
function pickEffect(role, isSelf) {
  const effects = getMalfunctions(role);
  return effects.find(({ victims }) => (victims === "source") === isSelf) || effects[0];
}

function effectOf(mark) {
  const { playerId, role } = readKey(mark.by);
  return pickEffect(role, mark.playerId === playerId);
}

/** Whether nothing but the storyteller ends it. */
const isEndless = (mark) => Boolean(mark.kept) || isPermanent(effectOf(mark)) || outlastsAbility(readKey(mark.by).role);

/** Who the player really is: the role of a 「是X」 marker before 真实身份. */
export function getRealRole(player, game) {
  const resolve = (name) => getRoleByLooseName(name, game);
  return findOverlayRole(player, resolve) || resolve(player?.trueRole);
}

const playerById = (game, id) => game.players.find((player) => player.id === id);
const nameOf = (player, game) => [`${player.seat}号`, getRealRole(player, game)?.name].filter(Boolean).join(" ");

/** Whether the player's death is still the one the guide wrote down: not since corrected to an execution or another night. */
const isMarkedDeath = ({ status, death }, mark) => status === "night-dead" &&
  (!death || (death.cause === "night" && death.phaseType === "night" && Number(death.phaseNumber) === mark.night));

/**
 * The marks that still say what the grimoire shows. A status changed by hand is the storyteller's: its mark is void, and
 * so are those of the same player that are over, or they would come back over what was set by hand.
 */
function getMarks(game) {
  const { marks = [] } = normalizeMarks(game.storyteller?.marks);
  const playerOf = (mark) => playerById(game, mark.playerId);
  const shown = (mark) => marks.some((other) =>
    other.playerId === mark.playerId && !other.off && other.kind === playerOf(mark).condition);
  return marks.filter((mark) => {
    if (!playerOf(mark)) return false;
    if (mark.off) return playerOf(mark).condition === getSettled(marks, mark);
    return mark.kind === "dead" ? isMarkedDeath(playerOf(mark), mark) : !isImpairment(mark.kind) || shown(mark);
  });
}

function storeMarks(game, marks) {
  delete game.storyteller.marks;
  Object.assign(game.storyteller, normalizeMarks(marks));
}

// An edit of the player that was not saved yet would write the old state back.
function changePlayer(game, playerId, change) {
  [playerById(game, playerId), game.isSketch ? null : getPlayerDraft(playerId)].forEach((item) => item && change(item));
}

/** A copy of the game to try a mark or the next phase on, to say beforehand what comes of it. */
const sketch = (game, values = {}) => ({
  ...game, ...values, isSketch: true, players: game.players.map((player) => ({ ...player })), storyteller: { ...game.storyteller },
});

/** The condition that the marks in force leave the player of `mark` with. */
const getSettled = (marks, mark) =>
  marks.filter((item) => item.playerId === mark.playerId && isInForce(item)).pop()?.kind || mark.before;

function settleCondition(game, marks, mark) {
  const condition = getSettled(marks, mark);
  changePlayer(game, mark.playerId, (item) => { item.condition = condition; });
}

/** A minion killed by 亡骨魔 keeps the ability, as long as 亡骨魔 has his: what it does to others goes on until then. */
const keepsAbility = (player, killer, game) => keepsMinionAbility(killer) && getRealRole(player, game)?.type === "minion";
const isKeptDeath = (mark, game) =>
  mark.kind === "dead" && keepsAbility(playerById(game, mark.playerId), readKey(mark.by).role, game);
/** Who lets `playerId` keep the ability after death, as { playerId, role }; {} when nobody does. */
const getKeeper = (playerId, marks, game) =>
  readKey(marks.find((mark) => mark.playerId === playerId && isKeptDeath(mark, game))?.by);

/** The roles whose ability the player really has: by their character, or gained (获得能力). */
export function getHeldRoles(player, game) {
  const resolve = (name) => getRoleByLooseName(name, game);
  const cover = findOverlayRole(player, resolve);
  const gained = getCurrentAcquiredAbilities(player, game, "storyteller").filter(({ status }) => status !== "pending");
  return [cover, isPretendAbility(cover) ? null : resolve(player.trueRole), ...gained.map((item) => findAcquiredRole(item.role, game))]
    .filter(Boolean);
}
const holdsRole = (player, role, game) => getHeldRoles(player, game).some((item) => item.id === role.id);

/**
 * Whether the player may become the demon where the ability asks for somebody of this type (小恶魔: 爪牙): null for no,
 * { by: null } for one of them, { by: role } for somebody the storyteller may take for one by that ability (陌客). It counts
 * though they are drunk or poisoned: say so with describeDoubt.
 */
export function judgeSuccessor(player, type, game) {
  const own = getRealRole(player, game)?.type;
  if (own === type) return { by: null };
  const by = own && own !== "demon" && getHeldRoles(player, game).find((role) => getRegistrations(role).includes(type));
  return by ? { by } : null;
}

const isMarkedWithout = (player, role) => !isUsedOnce(role) &&
  splitMarkers(player.storytellerNotes).some((marker) => /^(?:失去|没有|无)(?:能力|技能)$/.test(marker));

/**
 * What but death keeps the player from the ability of `role`, "" for nothing. Being drunk of their own choice (水手)
 * does not, and neither does what the step `except` has done to them.
 */
function getHindrance(player, role, marks, game, except = "") {
  if (!player) return "已离开";
  if (role && !holdsRole(player, role, game)) return `已不是${role.name}`;
  if (isMarkedWithout(player, role)) return "失去能力";
  const causes = marks.filter((mark) => mark.playerId === player.id && isInForce(mark));
  if (isImpaired(player) && !(causes.length && causes.every(({ by }) => by === except || readKey(by).playerId === player.id))) {
    return `已${LABELS[player.condition]}`;
  }
  return "";
}

/** What makes it doubtful that the player's ability of `role` works now, to follow what it would do; "" for nothing. */
export const describeDoubt = (player, role) => (isImpaired(player)
  ? `，但他已${LABELS[player.condition]}，能力可能无效` : isMarkedWithout(player, role) ? "，但标了失去能力，可能无效" : "");

/**
 * What in the target's own abilities speaks against what `actor` does to them (士兵, 水手, 镇长), as lines to read before
 * they are marked. Nothing is decided here: the ability may not work now, or its condition not be met.
 */
function describeDefences(target, actor, game, isDeath) {
  const roles = [...new Map(getHeldRoles(target, game).map((role) => [role.id, role])).values()];
  // Said of 他, unless the sentence speaks of somebody else by that word: then it is quoted.
  return roles.flatMap((role) => getDefences(role, actor, isDeath).map((sentence) =>
    `${role.name}：${sentence.replaceAll("其他", "").includes("他") ? `「${sentence}」` : sentence.replaceAll("你", "他")}${describeDoubt(target, role)}`));
}

/** Why the player does not have the ability of `role` now, "" when they do. */
function getLoss(player, role, marks, game, except) {
  const hindrance = getHindrance(player, role, marks, game, except);
  if (hindrance || !isDead(player) || actsWhenDead(role)) return hindrance;
  const keeper = getKeeper(player.id, marks, game);
  const killer = playerById(game, keeper.playerId);
  return killer && !isDead(killer) && !getLoss(killer, keeper.role, marks, game) ? "" : "已死亡";
}

/** Whether the player has lost the ability of `role` for good: dead, or somebody else. Not drunk or poisoned, which passes. */
function isGone(player, role, marks, game) {
  if (!player || (role && !holdsRole(player, role, game))) return true;
  if (!isDead(player) || actsWhenDead(role) || outlivesSource(getMalfunctions(role)[0])) return false;
  const keeper = getKeeper(player.id, marks, game);
  const killer = playerById(game, keeper.playerId);
  return !killer || isDead(killer) || isGone(killer, keeper.role, marks, game);
}

/** Why whoever the ability of `role` poisons is not poisoned now, "" when they are. */
function getEffectLoss(player, role, marks, game) {
  if (outlastsAbility(role)) return "";
  return (outlivesSource(getMalfunctions(role)[0]) ? getHindrance : getLoss)(player, role, marks, game);
}

/**
 * 堇菜, poisoned by whom she chose: what else her choice did is over, though the poison itself goes on (忍者). Why whoever
 * `mark` is on is not hit by it, "" when that is not so.
 */
function getOwnLoss(mark, marks) {
  if (effectOf(mark)?.victims === "source") return "";
  const own = marks.find((other) => other.by === mark.by && isInForce(other) && effectOf(other)?.victims === "source");
  return own ? `已${LABELS[own.kind]}` : "";
}

/** Whether the source of `mark` has lost the ability that it comes from. */
function isLost(mark, marks, game) {
  const { playerId, role } = readKey(mark.by);
  return !isEndless(mark) && (getEffectLoss(playerById(game, playerId), role, marks, game) || getOwnLoss(mark, marks)) !== "";
}

/** Whether `mark`, over or not, would go on once its source had the ability again. */
function mayGoOn(mark, marks, game) {
  const { playerId, role } = readKey(mark.by);
  return !isGone(playerById(game, playerId), role, marks, game) && !isAnswered(mark, marks, game) && !isReplaced(mark, marks);
}

const hasRunOut = (mark, game) => !mark.kept &&
  hasWornOff(effectOf(mark), mark.held || mark.night, { type: game.phaseType, number: Number(game.phaseNumber) });

/** Whether `mark` is over before its time: lost, or 普卡's victim has died of it, or been kept alive, or 麻醉师 has changed his. */
const isOver = (mark, marks, game) => !mark.kept &&
  (isLost(mark, marks, game) || isAnswered(mark, marks, game) || isReplaced(mark, marks));
const isReplaced = (mark, marks) => effectOf(mark)?.lasts === "until_changed" && marks.some((other) =>
  other.by === mark.by && other.night > mark.night && isPressed(other) && (isImpairment(other.kind) || other.kind === "well"));
const isAnswered = (mark, marks, game) => Boolean(effectOf(mark)?.victimDies) && marks.some((other) =>
  ["dead", "spared"].includes(other.kind) && other.playerId === mark.playerId && other.by === mark.by &&
  other.night > mark.night && other.night === Number(game.phaseNumber));

/** Whether `mark` has ended in the phase the game is in: what is put right before the next one was a slip. */
const isEndedNow = (mark, game) => mark.off === Number(game.phaseNumber) && (mark.lost || "night") === game.phaseType;

/** Of the marks `due` for a change, the first whose source none of the others gets at, so that it changes only once. */
function pickDue(due, marks, game) {
  if (due.length < 2) return due[0];
  const isLink = (mark) => isInForce(mark) || mark.paused || due.includes(mark) || isKeptDeath(mark, game);
  const links = marks.filter(isLink).map((mark) => [mark.playerId, readKey(mark.by).playerId]);
  const reach = new Map(due.map((mark) => {
    const found = new Set([readKey(mark.by).playerId]);
    for (const id of found) links.forEach(([to, from]) => { if (to === id) found.add(from); });
    return [mark, found];
  }));
  const hangsOn = (mark, other) => reach.get(mark).has(other.playerId);
  return due.find((mark) => due.every((other) => !hangsOn(mark, other) || hangsOn(other, mark))) || due[0];
}

/**
 * Ends what is over, and lets go on what was only waiting for its source to recover. One at a time, whoever comes first in
 * a chain before those he gets at: whoever recovers may be the source of another one, and so may whoever is poisoned
 * again. Two who poison each other come to rest, with the later one in force. Three in a ring never would: each goes on
 * again only once.
 */
function settle(game, marks, wasted = findWasted(game, marks)) {
  const again = new Set();
  // 麻醉师, drunk when he chose somebody else, has not changed his target, nor is 普卡 done with his last victim.
  const counted = marks.filter((mark) => !(isAnswer(mark) && wasted.has(mark)));
  const isDone = (mark) => wasted.has(mark) || isOver(mark, counted, game);
  const isBack = (mark) => mark.off && (mark.paused || isEndedNow(mark, game)) && !again.has(mark) && !isDone(mark) && !hasRunOut(mark, game);
  for (;;) {
    const mark = pickDue([...marks.filter((item) => isInForce(item) && isDone(item)), ...marks.filter(isBack)], marks, game);
    if (!mark) break;
    if (isInForce(mark)) {
      Object.assign(mark, { off: Number(game.phaseNumber), lost: game.phaseType });
      if (!wasted.has(mark) && mayGoOn(mark, counted, game)) mark.paused = true;
      settleCondition(game, marks, mark);
    } else {
      again.add(mark);
      resume(game, marks, mark);
    }
  }
  // The last choice first: while it waits, those before it stay replaced.
  const ended = marks.filter((mark) => isEndedNow(mark, game)).sort((left, right) => right.night - left.night);
  ended.forEach((mark) => { delete mark.paused; });
  ended.forEach((mark) => { if (!wasted.has(mark) && mayGoOn(mark, counted, game)) mark.paused = true; });
}

/** Whether somebody else has got at the player: not by hand, which says nothing of when. */
const isHitByOther = (playerId, marks) => marks.some((mark) =>
  mark.playerId === playerId && isImpairment(mark.kind) && readKey(mark.by).playerId !== playerId);

/** The keys of tonight's steps as they come, [] without a night order: they stand by seat then, which says nothing. */
const getStepOrder = (game) => game.stepOrder ||
  getNightOrderRoles(game).filter((item) => item.fromNightOrder && item.player).map(getStepKey);

/**
 * Tonight once more, in the order of the night and not of the taps: a step may be marked, changed or decided after those
 * that follow it. { losses, wasted }: for the key of each step, why its player had no ability when it came ("" when they
 * had), and the marks of tonight that came to nothing for it. Whoever chooses while drunk or poisoned has wasted it (wiki:
 * Pukka, Goon). What was changed by hand has no place in the night: it is taken as it is now, and wastes nothing.
 */
function replayNight(game, marks) {
  const night = Number(game.phaseNumber);
  const then = sketch(game, { phaseType: "night" });
  const losses = new Map();
  const wasted = new Set();
  const tonight = marks.filter((mark) => mark.night === night);
  const known = marks.filter((mark) => mark.night < night).map((mark) => ({ ...mark }));
  const renew = (mark) => ["off", "lost", "paused"].forEach((key) => delete mark[key]);

  // As it was at dusk.
  known.filter((mark) => isEndedNow(mark, then)).forEach(renew);
  tonight.filter((mark) => mark.kind === "dead").forEach((mark) => changePlayer(then, mark.playerId, (item) => applyStatusChange(item, "alive", then)));
  marks.filter((mark) => isImpairment(mark.kind)).forEach((mark) => settleCondition(then, known, mark));
  settle(then, known, new Set());

  const lossOf = (key) => {
    const { playerId, role } = readKey(key);
    return getEffectLoss(playerById(then, playerId), role, known, then);
  };
  const isWasted = (mark) => !mark.kept && (isImpairment(mark.kind) || isAnswer(mark)) && lossOf(mark.by) !== "" &&
    isHitByOther(readKey(mark.by).playerId, known.filter(isInForce));
  const bring = (list) => {
    if (!list.length) return;
    list.filter(isWasted).forEach((mark) => wasted.add(mark));
    list.filter((mark) => !wasted.has(mark)).forEach((mark) => {
      const copy = { ...mark };
      renew(copy);
      known.push(copy);
      if (isImpairment(copy.kind)) settleCondition(then, known, copy);
      if (copy.kind === "dead") changePlayer(then, copy.playerId, (item) => applyStatusChange(item, "night-dead", then));
    });
    settle(then, known, new Set());
  };
  // 莽夫 gets at whoever chose him before the choice does anything.
  const isOfChooser = (mark) => effectOf(mark)?.victims === "choosers_of_source";
  const seen = new Set();
  const order = getStepOrder(then);
  // Whoever has another character since (舞蛇人, who swapped) has no such step any more: it came where the role has its
  // place, before whoever has it now is asked.
  const isMoved = (mark) => !order.includes(mark.by) && !isOfChooser(mark);
  const movedTo = (roleId) => tonight.filter((mark) => isMoved(mark) && readKey(mark.by).role?.id === roleId);
  const places = new Set();
  order.forEach((key) => {
    const { playerId, role } = readKey(key);
    if (!places.has(role?.id)) bring(movedTo(role?.id));
    places.add(role?.id);
    if (!seen.has(playerId)) bring(tonight.filter((mark) => isOfChooser(mark) && mark.playerId === playerId));
    seen.add(playerId);
    losses.set(key, lossOf(key));
    bring(tonight.filter((mark) => mark.by === key && !isOfChooser(mark)));
  });
  return { losses, wasted };
}

/** The marks of tonight whose source was drunk or poisoned when its step came. */
function findWasted(game, marks) {
  const isSuspect = (mark) => mark.night === Number(game.phaseNumber) && !mark.kept && (isImpairment(mark.kind) || isAnswer(mark)) &&
    isHitByOther(readKey(mark.by).playerId, marks);
  return game.phaseType === "night" && marks.some(isSuspect) ? replayNight(game, marks).wasted : new Set();
}

/** Brings back a mark that was over. Those of whoever has been changed by hand since are no longer among `marks`. */
function resume(game, marks, mark) {
  delete mark.off;
  delete mark.lost;
  delete mark.paused;
  settleCondition(game, marks, mark);
}

/** Presses the button `kind` of a row, or takes it back when it was pressed. The caller saves, so it is one step to undo. */
export function applyMark(game, row, kind) {
  pressMark(game, row, kind);
  syncAutoGhostVotes(game);
}

function pressMark(game, { playerId, by, night }, kind) {
  const player = playerById(game, playerId);
  let marks = getMarks(game);
  const isOwn = (mark) => mark.by === by && mark.night === night && isPressed(mark);
  const isKind = (mark) => (kind === "kept" ? Boolean(mark.kept) : mark.kind === kind);
  const wasOn = marks.some((mark) => isOwn(mark) && mark.playerId === playerId && isKind(mark));
  const remove = (test) => {
    const removed = marks.filter(test);
    marks = marks.filter((mark) => !removed.includes(mark));
    removed.forEach((mark) => {
      if (isImpairment(mark.kind)) settleCondition(game, marks, mark);
      if (mark.kind === "dead") changePlayer(game, playerId, (item) => applyStatusChange(item, "alive", game));
    });
  };

  const add = (values) => marks.push({ kind, playerId, by, night, ...values });
  if (kind === "dead" || kind === "spared") {
    remove((mark) => isOwn(mark) && mark.playerId === playerId && ["dead", "spared"].includes(mark.kind));
    if (!wasOn) {
      if (kind === "dead") changePlayer(game, playerId, (item) => applyStatusChange(item, "night-dead", game));
      add();
    }
  } else if (kind === "kept") {
    remove((mark) => isOwn(mark) && mark.playerId === playerId && mark.kept);
    const { before } = marks.find((mark) => mark.playerId === playerId && isInForce(mark)) || {};
    if (!wasOn) add({ kind: player.condition, before, kept: true });
  } else {
    // One victim a night: the next one picked takes the place of the last.
    const effect = effectOf({ by, playerId });
    const isSingle = effect?.scope !== "every_victim";
    const isReplacing = (mark) => mark.playerId === playerId || (isSingle && effectOf(mark) === effect);
    remove((mark) => isOwn(mark) && isReplacing(mark) && (isImpairment(mark.kind) || mark.kind === "well"));
    if (!wasOn) {
      // Chosen anew after the source had lost the ability and got it back: the choice from before is no longer to come back.
      marks = marks.filter((mark) => !(mark.off && mark.by === by && mark.night === night && isReplacing(mark)));
      const inForce = marks.find((mark) => mark.playerId === playerId && isInForce(mark));
      add(isImpairment(kind) ? { before: inForce?.before ?? player.condition } : {});
      if (isImpairment(kind)) settleCondition(game, marks, marks[marks.length - 1]);
    }
  }
  settle(game, marks);
  storeMarks(game, marks);
}

/**
 * The grimoire was changed outside the guide, by hand or by a vote: what has lost its source is over. Changed back in the
 * same phase (a slip, a name typed letter by letter, a vote corrected), it goes on; whoever was only drunk, poisoned or
 * without the ability has it back at any time. A mark whose player was changed by hand goes for good: kept, it would take
 * the same condition, set by hand for another reason, for its own.
 */
export function settleMarks(game) {
  if (!game?.storyteller?.marks) return;
  const marks = getMarks(game);
  settle(game, marks);
  if (JSON.stringify(marks) !== JSON.stringify(normalizeMarks(game.storyteller.marks).marks)) storeMarks(game, marks);
}

const sourceOf = (mark) => readKey(mark.by).role?.name || "来源";

const isSameMark = (left, right) => ["kind", "playerId", "by", "night"].every((key) => left[key] === right[key]);

/** Whose condition differs between the game now and its sketch `then`: the marks that have ended, and those in force again. */
function compareMarks(game, then) {
  const [now, later] = [game, then].map((item) => getMarks(item).filter(isInForce));
  const conditionIn = (item, mark) => playerById(item, mark.playerId).condition;
  // As the player is shown: somebody drunk and poisoned since shows the poison, and goes on showing it.
  const only = (marks, others, from, to) => marks.filter((mark) => !others.some((other) => isSameMark(mark, other)) &&
    mark.kind === conditionIn(from, mark) && mark.kind !== conditionIn(to, mark));
  return { ended: only(now, later, game, then), begun: only(later, now, then, game) };
}

/**
 * When `mark` goes on, waiting for its source to recover: 「等」 whenever that is, 「到期前」 if it is in time, "" if it will
 * not be, as far as can be told: what 投毒者 did is over at dusk, and so is what 旅店老板 did to him.
 */
function getReturn(mark, game) {
  if (!hasEnd(effectOf(mark))) return "等";
  for (let then = game; ;) {
    then = sketch(then, getNextPhase(then));
    endMarks(then);
    const left = (then.storyteller.marks || []).find((item) => isSameMark(item, mark));
    if (left && !left.off) return "到期前";
    // Over by now. If the source still has not recovered, it may do so earlier: somebody else has to die for it.
    if (!left?.paused) return isLost(mark, getMarks(then), then) ? "到期前" : "";
  }
}

const getNextPhase = ({ phaseType, phaseNumber }) =>
  (phaseType === "night" ? { phaseType: "day" } : { phaseType: "night", phaseNumber: Number(phaseNumber) + 1 });

/** What going on to the next phase will change, to say so beforehand: { ended, begun }, 「3号 中毒（投毒者）」 for each. */
export function describePhaseMarks(game) {
  if (!game.storyteller?.marks) return { ended: "", begun: "" };
  const then = sketch(game, getNextPhase(game));
  endMarks(then);
  const { ended, begun } = compareMarks(game, then);
  const list = (marks) => marks
    .map((mark) => `${playerById(game, mark.playerId).seat}号 ${LABELS[mark.kind]}（${sourceOf(mark)}）`).join("、");
  return { ended: list(ended), begun: list(begun) };
}

/**
 * 普卡, drunk or poisoned when his step came, has killed nobody: his poison waits for the next night he can (wiki: Pukka).
 * One who could act and has not said what came of it is done with his last victim all the same.
 */
function holdOver(game, marks) {
  const now = Number(game.phaseNumber);
  const isDue = (mark) => isImpairment(mark.kind) && isPressed(mark) && effectOf(mark)?.lasts === "until_next_night" &&
    mark.night < now && [now - 1, now].includes(mark.held || mark.night);
  if (game.phaseType !== "day" || !marks.some(isDue)) return;
  const { losses } = replayNight(game, marks);
  marks.filter(isDue).forEach((mark) => {
    const { playerId, role } = readKey(mark.by);
    delete mark.held;
    if (losses.get(mark.by) ?? getEffectLoss(playerById(game, playerId), role, marks, game)) mark.held = now;
  });
}

/** The game has gone on to a later phase: whoever is no longer poisoned recovers, and last night's marks are done with. */
export function endMarks(game) {
  if (!game.storyteller?.marks) return;
  const now = Number(game.phaseNumber);
  const all = getMarks(game);
  // What a drunk 麻醉师 was said to have done to his new target is not to end the last one's either.
  const wasted = findWasted(sketch(game, { phaseType: "night" }), all);
  const marks = all.filter((mark) => !(isAnswer(mark) && wasted.has(mark)));
  holdOver(game, marks);
  const left = marks.filter((mark) => {
    if (!mark.off) return isImpairment(mark.kind) ? !hasRunOut(mark, game) : mark.night === now || isKeptDeath(mark, game);
    // A source that died last night may still turn out not to have.
    return mark.off === now || (mark.paused && !hasRunOut(mark, game) && (game.phaseType === "day" || mayGoOn(mark, marks, game)));
  });
  marks.filter((mark) => isInForce(mark) && !left.includes(mark)).forEach((mark) => settleCondition(game, left, mark));
  settle(game, left);
  storeMarks(game, left);
}

/** The residents have been dealt other characters: only what one traveller does to another goes on. */
export function endDealtMarks(game) {
  if (!game.storyteller?.marks) return;
  const travellers = getTravellerPlayers(game).map(({ id }) => id);
  const marks = getMarks(game).filter((mark) => travellers.includes(mark.playerId));
  const left = marks.filter((mark) => travellers.includes(readKey(mark.by).playerId));
  marks.filter((mark) => isInForce(mark) && !left.includes(mark)).forEach((mark) => settleCondition(game, left, mark));
  settle(game, left);
  storeMarks(game, left);
}

const isTownsfolk = (player, game) => getRealRole(player, game)?.type === "townsfolk";

/** The nearest townsfolk on either side, dead or alive (诺-达鲺). */
function getTownsfolkNeighbours(player, game) {
  const seats = [...game.players].sort((left, right) => left.seat - right.seat);
  const at = seats.indexOf(player);
  const others = [...seats.slice(at + 1), ...seats.slice(0, at)];
  return [...new Set([others, [...others].reverse()].map((side) => side.find((item) => isTownsfolk(item, game))))].filter(Boolean);
}

// A field may hold several seats (「3、5」).
const seatPlayers = (value, game) => (String(value ?? "").match(/\d+/g) || [])
  .map((seat) => game.players.find((player) => player.seat === Number(seat)))
  .filter(Boolean);

/** Whom `effect` of this step can hit tonight, by what is recorded so far. */
function getVictims(effect, { player, role }, cells, game, killed) {
  if (Number(effect.fromNight) > Number(game.phaseNumber)) return [];
  if (effect.trigger === "minion_killed_at_night") {
    return killed.filter((item) => getRealRole(item, game)?.type === "minion").flatMap((item) => getTownsfolkNeighbours(item, game));
  }
  if (effect.trigger ? effect.trigger !== "source_death" || !isDead(player) : effect.victims === "choosers_of_source") return [];
  if (effect.victims === "townsfolk_neighbours") return getTownsfolkNeighbours(player, game);
  if (effect.victims === "source") return [player];

  const found = getVictimCells(role, effect, cells);
  const chosen = found.filter((cell) => isSeatField(cell.field)).flatMap((cell) => seatPlayers(cell.value, game));
  // 水手: he or whoever he chose; 醉酒方 says which once it is decided.
  const side = cells.find((cell) => cell.section === "result" && ["self", "target"].every((option) => (cell.field.options || []).includes(option)));
  if (side && chosen.length) return { self: [player], target: chosen }[side.value] || [...chosen, player];

  const roles = found.filter((cell) => cell.field.type === "role").map((cell) => getRoleByLooseName(cell.value, game));
  return [...chosen, ...game.players.filter((item) => roles.some((role) => role && role.id === getRealRole(item, game)?.id))];
}

// What `when` of an effect asks for, in words: said of those chosen who are it, who are not, and who may be taken for it.
const CHOICES = {
  chosen_demon: { yes: "是恶魔", no: "不是恶魔", maybe: "可能被当作恶魔，那样才标" },
  chosen_evil: { yes: "是邪恶玩家", no: "不是邪恶玩家", maybe: "可能被当作邪恶玩家，那样才标" },
  chosen_not_townsfolk: { yes: "不是镇民", no: "是镇民", maybe: "可能被当作镇民，那样就不标" },
};

/**
 * Whether the choice of a step is one that `effect` does anything for, `when` it asks for something: { sure, note } for
 * `target`, or for whoever was chosen when it is whoever acts that is hit. sure: "yes", "maybe", "no", or "" while nobody
 * has been chosen.
 */
function judgeStep(effect, { role }, cells, target, game) {
  const { when, victims } = effect;
  if (!when) return { sure: "yes", note: "" };
  if (when === "all_in_play") {
    const chosen = getVictimCells(role, effect, cells).filter((cell) => cell.field.type === "role");
    const roles = chosen.map((cell) => getRoleByLooseName(cell.value, game));
    if (!roles.length || !roles.every(Boolean)) return { sure: "", note: "" };
    const missing = roles.filter((item) => !game.players.some((player) => getRealRole(player, game)?.id === item.id));
    return missing.length ? { sure: "no", note: `${missing.map(({ name }) => name).join("、")}不在场` } : { sure: "yes", note: "" };
  }

  const isSelf = victims === "source";
  const chosen = isSelf
    ? cells.filter((cell) => cell.section === "target" && isSeatField(cell.field)).flatMap((cell) => seatPlayers(cell.value, game))
    : [target];
  const resolve = (name) => getRoleByLooseName(name, game);
  const judged = chosen.map((player) => [player, judgeChoice(when, getRealRole(player, game), getTrueAlignment(player, resolve))]);
  const [player, sure = ""] = ["yes", "maybe", "no"].map((value) => judged.find((item) => item[1] === value)).find(Boolean) || [];
  return { sure, note: sure ? `${isSelf || sure === "no" ? nameOf(player, game) : "他"}${CHOICES[when][sure]}` : "" };
}

/**
 * For every step of the night, what can be marked: rows of { playerId, by, night, kinds, on, isOpen, label, note }.
 * isOpen: the ability says it happens, and neither it nor that it did not is marked. `forms` are the steps' record forms.
 */
export function getMarkRows(items, keys, forms, game) {
  const night = Number(game.phaseNumber);
  const marks = getMarks(game);
  const stepOrder = items.filter((item) => item.fromNightOrder && item.player).map(getStepKey);
  const isHit = ({ player }) => player && (isHitByOther(player.id, marks) || marks.some((mark) => mark.kind === "dead" && mark.playerId === player.id));
  const { losses } = items.some(isHit) ? replayNight({ ...game, stepOrder }, marks) : { losses: new Map() };
  const cellsOf = (index) => (forms[index]?.rows || []).flatMap((row) => row.cells);
  const isActing = (item) => item.player && !(item.realRole && isPretendAbility(item.realRole));
  const targetsOf = (index) => cellsOf(index).filter((cell) => cell.section === "target" && isSeatField(cell.field));
  const protectors = (player, own) => items.flatMap((item, index) =>
    index !== own && isActing(item) && isProtector(item.role) &&
      targetsOf(index).some((cell) => seatPlayers(cell.value, game).includes(player))
      ? [`${item.player.seat}号 ${item.role.name}${isImpaired(item.player) ? "（醉毒中）" : ""}今晚也选了他`]
      : []);
  // The seats of a step that chose `target` tonight; 莽夫 asks for it of whoever chose him.
  const isChosenBy = (target, playerId) => items.some((item, index) => isActing(item) && item.player.id === playerId &&
    targetsOf(index).some((cell) => seatPlayers(cell.value, game).includes(target)));
  // What else comes of marking `target` with `kind`: 「他死亡时，1号、6号同时恢复，3号重新中毒」. Not that whoever this step was
  // marked for tonight goes free.
  const describeOutcome = (target, kind, by) => {
    const isSameChoice = (mark) => kind !== "dead" && mark.by === by && effectOf(mark) === effectOf({ by, playerId: target.id });
    const isMoved = (mark) => isSameChoice(mark) && mark.night === night;
    if (!marks.some((mark) => isImpairment(mark.kind) && !isMoved(mark))) return "";
    const then = sketch(game, { stepOrder });
    pressMark(then, { playerId: target.id, by, night }, kind);
    const { ended, begun } = compareMarks(game, then);
    const seatsOf = (list) => [...new Set(list.filter((mark) => mark.playerId !== target.id).map((mark) => `${playerById(game, mark.playerId).seat}号`))].join("、");
    const healed = ended.filter((mark) => !isMoved(mark) && !isImpaired(playerById(then, mark.playerId)));
    // 麻醉师 has picked somebody else.
    const freed = seatsOf(healed.filter(isSameChoice));
    const others = seatsOf(healed.filter((mark) => !isSameChoice(mark)));
    const again = IMPAIRMENTS.map((state) => [seatsOf(begun.filter((mark) => mark.kind === state)), LABELS[state]]).filter(([seats]) => seats);
    const changes = [others ? `${others}同时恢复` : "", ...again.map(([seats, label]) => `${seats}重新${label}`)].filter(Boolean).join("，");
    return [
      freed ? `换了目标，标完后${freed}恢复` : "",
      changes ? `他${kind === "dead" ? "死亡" : LABELS[kind]}时，${changes}` : "",
    ].filter(Boolean).join("；");
  };

  // What is not put right by itself later on, and what else has to be changed by hand (舞蛇人).
  const describeForGood = (effect, role, state) => [
    isPermanent(effect) ? `整局${LABELS[state]}，不会自动恢复` : "",
    swapsCharacters(role) ? "先标好，再到魔典里手动交换两人的角色和阵营" : "",
  ].filter(Boolean).join("；");

  // `role` has lost the ability since the step. For whoever is marked: whether he will be poisoned again.
  const describeWait = (mark, role, loss) => {
    if (!mark.paused) return "";
    const when = getReturn(mark, game);
    // Somebody else has got at him as well.
    const { condition } = playerById(game, mark.playerId);
    if (isImpairment(condition)) return `${role.name}${loss}：这次的${LABELS[mark.kind]}${when ? "暂时" : "已"}结束，但他仍${LABELS[condition]}`;
    return `${role.name}${loss}：${when ? `他暂时恢复，${when}${role.name}好了会重新${LABELS[mark.kind]}` : "他已恢复"}`;
  };
  // And for whoever was forgotten: what marking him now still comes to. It may even be what gives the ability back, when
  // whoever took it had been hit first. isOpen: it comes to something.
  const describeLate = (target, state, by, role, loss) => {
    const then = sketch(game, { stepOrder });
    pressMark(then, { playerId: target.id, by, night }, state);
    const mark = getMarks(then).find((item) => isSameMark(item, { kind: state, playerId: target.id, by, night }));
    const when = mark?.paused ? getReturn(mark, then) : "";
    const isFelt = then.players.some(({ condition }, at) => condition !== game.players[at].condition);
    if (!isFelt && !mark?.paused) return null;
    const note = when ? `：标了以后，${when}${role.name}好了他才会${LABELS[state]}` : isFelt ? "，但行动时还有能力" : `：他现在不会${LABELS[state]}`;
    return { isOpen: Boolean(when || isFelt), note: [`${role.name}${loss}${note}`, describeOutcome(target, state, by)].filter(Boolean).join("；") };
  };

  return items.map((item, index) => {
    if (!isActing(item)) return [];
    const { player, role } = item;
    const by = keys[index];
    // Drunk when the step came, sober since: it came to nothing all the same. The other way round, what was done then will
    // go on once the player has the ability again.
    const now = getEffectLoss(player, role, marks, game);
    const atStep = losses.get(by);
    const loss = atStep || now;
    const isLate = loss !== "" && atStep === "";
    // 心上人 acts once dead: whether the step is still to be done is for dormantReason to say.
    const isAble = !getHindrance(player, role, marks, game) && !item.dormantReason;
    const targets = targetsOf(index);
    const own = marks.filter((mark) => mark.by === by && !mark.off);
    const markOf = (target, kinds, source = by) => marks.find((mark) =>
      mark.by === source && mark.night === night && isPressed(mark) && mark.playerId === target.id && kinds.includes(mark.kind));
    const rowOf = (target, kinds, values) => ({
      playerId: target.id, by, night, kinds, on: markOf(target, kinds, values.by)?.kind || "",
      label: target === player ? `自己 ${nameOf(target, game)}` : nameOf(target, game), ...values,
    });
    const defences = (target, isDeath) => (target === player ? [] : describeDefences(target, role, game, isDeath));
    const rows = [];

    // Who dies: the chosen, whoever chose (赌徒), and those an earlier choice of this step has doomed (普卡).
    const dying = new Map();
    const dies = getDeathFields(role);
    targets.forEach((cell) => dies[cell.field.key] && seatPlayers(cell.value, game).forEach((target) => {
      if (dying.get(target) !== "tonight") dying.set(target, dies[cell.field.key]);
    }));
    if (mayDieOfChoice(role) && targets.some((cell) => seatPlayers(cell.value, game).length) && !dying.has(player)) dying.set(player, "maybe");
    const doomed = own.filter((mark) => effectOf(mark)?.victimDies && !mark.kept &&
      (isImpairment(mark.kind) ? mark.night < night && !atStep : mark.night === night && mark.kind !== "well"))
      .map((mark) => playerById(game, mark.playerId));
    doomed.forEach((target) => dying.set(target, "tonight"));
    dying.forEach((sure, target) => {
      const on = markOf(target, ["dead", "spared"]);
      if (isDead(target) && !on) return;
      const type = typeLabels[getRealRole(target, game)?.type];
      const isProxied = diesByProxy(role, type);
      rows.push(rowOf(target, ["dead", "spared"], {
        isOpen: !on && sure === "tonight" && !isProxied && isAble,
        asks: "死亡",
        note: [isProxied && !on ? `他是${type}：成功时由别人代替他死亡，请按能力手动标` : "", doomed.includes(target) ? "上次中毒，标完就恢复健康" : "", ...(on ? [] : [...defences(target, true), ...protectors(target, index), describeOutcome(target, "dead", by)])].filter(Boolean).join("；"),
      }));
    });

    const killed = own.filter((mark) => mark.kind === "dead" && mark.night === night).map((mark) => playerById(game, mark.playerId));
    const hits = new Set();
    // What there is no button for, said in a line of its own.
    const voided = [];
    let voidedBy = loss;
    const waiting = [];
    const missed = [];
    getMalfunctions(role).forEach((effect) => {
      const state = effect.state || "poisoned";
      const isSingle = effect.scope !== "every_victim";
      const earlier = marks.filter((mark) => mark.by === by && mark.night < night && isImpairment(mark.kind) && isPressed(mark) && effectOf(mark) === effect);
      // One victim a game, and the step comes every night: 面包师, and 史莱姆 with his neighbours. Once he is
      // set sober by hand, his mark is gone and another can be marked. 心上人, who may die twice, is not held to it.
      const isSpent = effect.scope === "one_player_per_game" && earlier.length > 0 &&
        (!effect.trigger || effect.victims === "townsfolk_neighbours");
      const victims = isSpent ? [] : [...new Set(getVictims(effect, item, cellsOf(index), game, killed))];
      const addMissed = (reason) => {
        if (!missed.some((entry) => entry.reason === reason)) missed.push({ reason, state, effect });
      };
      // 地外生命★: neither of the two is in play.
      if (!victims.length && effect.when === "all_in_play") {
        const { sure, note: reason } = judgeStep(effect, item, cellsOf(index), null, game);
        if (sure === "no") addMissed(reason);
      }
      const isSettled = (target) => Boolean(isSingle ? victims.some((other) => markOf(other, [state, "well"])) : markOf(target, [state, "well"]));
      victims.forEach((target) => {
        const { sure, note: reason } = judgeStep(effect, item, cellsOf(index), target, game);
        const isUnfit = sure === "" || sure === "no";
        // Marked, he is no demon any more once the two have swapped: what was chosen has not changed.
        if (isUnfit && (effect.victims === "source" || effect.when === "all_in_play" || !markOf(target, [state, "well"]))) {
          if (sure === "no") addMissed(reason);
          return;
        }
        hits.add(target.id);
        // Poisoned by hand, or for good: another poison of the same kind would change nothing.
        const causes = marks.filter((mark) => mark.playerId === target.id && isInForce(mark));
        const isHeld = target.condition === state && (!causes.length || causes.some((mark) => isEndless(mark) && mark.kind === state));
        const isLasting = earlier.some((mark) => mark.playerId === target.id) && !effect.victimDies;
        const on = markOf(target, [state, "well"]);
        // 麻醉师 picks somebody else: that ends the last one's, even if there is nothing to change for this one.
        const isChange = effect.lasts === "until_changed" && !isLasting && earlier.some((mark) => !mark.kept);
        // Killed by a later step: marked now, it still counts for what he did before that (麻醉师, whose choice was wasted).
        const isReached = !isDead(target) || (marks.some((mark) => mark.kind === "dead" && mark.playerId === target.id &&
          mark.night === night && keys.indexOf(mark.by) > index) && describeOutcome(target, state, by) !== "");
        if (!on && (isLasting || (!isChange && (!isReached || isHeld)))) return;
        const ownLoss = getOwnLoss({ by, playerId: target.id }, marks);
        const late = !on && isLate ? describeLate(target, state, by, role, loss) : null;
        if (!on && ((loss && !late) || ownLoss)) {
          if (!voided.includes(LABELS[state])) voided.push(LABELS[state]);
          voidedBy = loss || ownLoss;
          return;
        }
        rows.push(rowOf(target, victims.length === 1 || !isSingle ? [state, "well"] : [state], {
          isOpen: !isSettled(target) && sure === "yes" && (late ? late.isOpen && !item.dormantReason : isAble), asks: LABELS[state], state,
          note: [
            reason,
            ...(on ? [] : defences(target, false)),
            on?.kind === "well" ? "" : describeForGood(effect, role, state),
            on ? describeWait(on, role, now || ownLoss) : late?.note ?? describeOutcome(target, state, by),
          ].filter(Boolean).join("；"),
        }));
      });
      if (now !== "") waiting.push(...earlier.filter((mark) => mark.paused && getReturn(mark, game)));
    });
    // No button that would do nothing: a line instead that says why.
    if (voided.length || waiting.length) {
      rows.push(rowOf(player, [], {
        label: nameOf(player, game),
        note: [
          voided.length ? `${voidedBy}，这次不会让人${voided.join("、")}` : "",
          waiting.length ? `${voided.length ? "" : `${now}：`}${waiting.map((mark) => `${playerById(game, mark.playerId).seat}号`).join("、")}暂时恢复，${getReturn(waiting[0], game)}他好了会重新${LABELS[waiting[0].kind]}` : "",
        ].filter(Boolean).join("；"),
      }));
    } else if (missed.length && !rows.length) {
      const [{ state, effect }] = missed;
      rows.push(rowOf(player, [], {
        label: nameOf(player, game),
        note: `${missed.map(({ reason }) => reason).join("，")}，${effect.victims === "source" ? "他自己不会" : "这次不会让人"}${LABELS[state]}`,
      }));
    }

    // It may poison somebody who is poisoned already, by a step that will heal them (寡妇 and 投毒者 on the same player):
    // there is nothing left to set by hand in the grimoire, so the storyteller can say here that it stays.
    if (hasUnknownMalfunction(role)) {
      const cells = getUnknownVictimCells(role, cellsOf(index));
      const isNamed = (target) => cells.some(({ field, value }) => (isSeatField(field)
        ? seatPlayers(value, game).includes(target)
        : Boolean(value) && getRoleByLooseName(value, game)?.id === getRealRole(target, game)?.id));
      game.players.filter((target) => !cells || isNamed(target)).forEach((target) => {
        hits.add(target.id);
        const others = marks.filter((mark) => mark.playerId === target.id && isInForce(mark) && mark.by !== by);
        const isKept = own.some((mark) => mark.kept && mark.night === night && mark.playerId === target.id);
        if (!isKept && (loss || isDead(target) || !others.length || others.some(isEndless))) return;
        rows.push(rowOf(target, ["kept"], {
          on: isKept ? "kept" : "", isOpen: false, asks: "",
          note: isKept ? "要恢复时，请在魔典里手动改" : `${LABELS[target.condition]}会随${[...new Set(others.map(sourceOf))].join("、")}恢复`,
        }));
      });
    }

    // 莽夫: whoever is the first to choose him gets drunk, on their own step.
    targets.flatMap((cell) => seatPlayers(cell.value, game)).forEach((target) => {
      const targetRole = getRealRole(target, game);
      const effect = getMalfunctions(targetRole).find((entry) => entry.victims === "choosers_of_source");
      // Poisoned by this very choice: he was chosen first, so it is the chooser who gets drunk.
      if (!effect || target === player || isDead(target) || getLoss(target, targetRole, marks, game, by)) return;
      const source = keyOf(target, targetRole);
      if (marks.some((mark) => mark.by === source && mark.night === night && mark.playerId !== player.id && isChosenBy(target, mark.playerId))) return;
      const state = effect.state || "poisoned";
      const on = markOf(player, [state, "well"], source);
      rows.push(rowOf(player, [state, "well"], {
        by: source, isOpen: !on && !item.dormantReason, asks: LABELS[state], state,
        note: [`选中了 ${nameOf(target, game)}`, on ? "" : describeOutcome(player, state, source)].filter(Boolean).join("；"),
      }));
    });

    // Marked for choosing 莽夫, and then he was not chosen after all.
    const isFirstStep = items.findIndex((other) => other.player === player && isActing(other)) === index;
    marks.filter((mark) => isFirstStep && mark.playerId === player.id && mark.night === night && !mark.off && isImpairment(mark.kind) &&
      effectOf(mark)?.victims === "choosers_of_source").forEach((mark) => {
      const goon = playerById(game, readKey(mark.by).playerId);
      if (goon && isChosenBy(goon, player.id)) return;
      rows.push(rowOf(player, [mark.kind], {
        by: mark.by, isOpen: true, isStale: true, asks: "", state: mark.kind, note: `标了${LABELS[mark.kind]}，但没有选中${goon ? ` ${nameOf(goon, game)}` : "他"}`,
      }));
    });

    // Marked, and then the target was changed. A lasting effect on the neighbours (诺-达鲺) is looked at again every night.
    const isLookedAt = ({ scope, victims } = {}) => scope === "every_victim" && victims === "townsfolk_neighbours";
    marks.filter((mark) => mark.by === by && (mark.night === night ? isPressed(mark) : !mark.off && isLookedAt(effectOf(mark))) &&
      mark.kind !== "spared" && mark.kind !== "well")
      .forEach((mark) => {
        const target = playerById(game, mark.playerId);
        if (mark.kind === "dead" ? dying.has(target) : hits.has(target.id)) return;
        const kind = mark.kept ? "kept" : mark.kind;
        rows.push(rowOf(target, [kind], {
          night: mark.night, on: kind, isOpen: true, isStale: true, asks: "", state: mark.kind,
          note: `标了${mark.kept ? "保留" : LABELS[kind]}，但${effectOf(mark)?.victims === "source" ? "现在选的人不会让他这样" : "不再是这一步的目标"}`,
        }));
      });
    return rows;
  });
}

/**
 * Whether whoever acts in this step was killed by a later one (`orByIt`: or by this very step): having acted before that,
 * they are not to be looked at again.
 */
export function diedAfterwards({ player }, index, keys, game, { orByIt = false } = {}) {
  return getMarks(game).some((mark) => mark.kind === "dead" && mark.playerId === player.id &&
    mark.night === Number(game.phaseNumber) && keys.indexOf(mark.by) >= (orByIt ? index : index + 1));
}

/** Whether the step `by` has killed the player tonight. */
export const isKilledByStep = (playerId, by, game) => getMarks(game).some((mark) =>
  mark.kind === "dead" && mark.playerId === playerId && mark.by === by && mark.night === Number(game.phaseNumber));

/** What the marks of a confirmed step still lack, for 天亮前核对. */
export function describeOpenMarks(rows, game) {
  const open = rows.filter((row) => row.isOpen);
  const seatsOf = (list) => list.map((row) => `${playerById(game, row.playerId).seat}号`).join("、");
  const stale = open.filter((row) => row.isStale);
  const asked = [...new Set(open.map((row) => row.asks))].filter(Boolean);
  return [
    ...asked.map((what) => `${seatsOf(open.filter((row) => row.asks === what))}还没标记${what}`),
    ...(stale.length ? [`${seatsOf(stale)}标记了却不再是目标`] : []),
  ].join("、");
}

const BACK = { dead: "恢复存活", poisoned: "恢复健康", drunk: "恢复清醒", kept: "取消保留" };
const labelOf = (row, kind) => (row.isStale ? BACK[kind] : kind === "well" ? `没有${LABELS[row.state]}` : LABELS[kind]);
const LABELS = { dead: "夜里死亡", spared: "没有死亡", poisoned: "中毒", drunk: "醉酒", kept: "保留，不自动恢复" };

export function renderMarkRows(rows) {
  if (!rows.length) return "";
  return `
    <div class="story-guide-marks">
      ${rows.map((row) => `
        <div class="story-guide-mark" role="group" aria-label="${escapeHtml(row.label)}">
          <p><strong>${escapeHtml(row.label)}</strong>${row.note ? `<span>${escapeHtml(row.note)}</span>` : ""}</p>
          ${row.kinds.map((kind) => `<button type="button" class="secondary-link" data-notes-action="guide-mark" data-mark="${kind}" data-mark-player="${escapeHtml(row.playerId)}" data-mark-by="${escapeHtml(row.by)}" data-mark-night="${row.night}"${row.isStale ? "" : ` aria-pressed="${row.on === kind}"`}>${labelOf(row, kind)}</button>`).join("")}
        </div>`).join("")}
    </div>
  `;
}

/** The row of a pressed button, looked up again: the page may show what is no longer so. */
export function findMarkRow(rows, { dataset }) {
  return rows.find((row) => row.playerId === dataset.markPlayer && row.by === dataset.markBy &&
    row.night === Number(dataset.markNight) && row.kinds.includes(dataset.mark));
}

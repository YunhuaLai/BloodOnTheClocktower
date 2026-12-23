import { getRoleById } from "../catalog-helpers.js";
import { isDeadStatus } from "../deduction/deaths.js";
import { getPlayerDraft } from "../notes-state.js";
import { typeLabels } from "../state.js";
import { escapeHtml } from "../utils.js";
import {
  actsWhenDead,
  diesByProxy,
  getDeathFields,
  getMalfunctions,
  getUnknownVictimCells,
  getVictimCells,
  hasUnknownMalfunction,
  hasWornOff,
  isProtector,
  isSeatField,
  isUsedOnce,
  keepsMinionAbility,
  mayDieOfChoice,
  outlastsAbility,
  outlivesSource,
} from "./night-effects.js";
import { IMPAIRMENTS, normalizeMarks } from "./night-marks.js";
import { findAcquiredRole, getCurrentAcquiredAbilities } from "./notes-acquired-abilities.js";
import { getTravellerPlayers } from "./notes-core.js";
import { syncAutoGhostVotes } from "./notes-day-records.js";
import { applyStatusChange } from "./notes-death.js";
import { findOverlayRole, isPretendAbility, splitMarkers } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";

// 夜间向导的一步选了谁之后，用一次点按把结果落到魔典：「夜里死亡 / 没有死亡」「中毒」「醉酒」。
// 不会自己标人：保护、替死、免死都由说书人判断，这里只列出这一步可能影响到谁。存档的格式见 night-marks.js。
// 只有一件事是自动的：来源死亡、离开或失去能力（自己醉毒、换了角色、标了「失去能力」），他造成的中毒、醉酒立刻结束。
// 「即使你已死亡」的（店小二）和死后才开始的（心上人）不因死亡结束，但同样不能没有能力。
// 来源只是一时没有能力（醉毒、「失去能力」）时，等他恢复，还没到期的自动继续（paused）；死亡或换了角色则不再继续，
// 除非造成它的那次改动被收回。

const isImpairment = (kind) => IMPAIRMENTS.includes(kind);
const isImpaired = (player) => isImpairment(player?.condition);
const isDead = (player) => isDeadStatus(player?.status);
const isInForce = (mark) => isImpairment(mark.kind) && !mark.off;
const keyOf = (player, role) => JSON.stringify([player.id, role.id]);

function readKey(by) {
  try {
    const [playerId, roleId] = JSON.parse(by);
    return { playerId, role: getRoleById(roleId) };
  } catch {
    return {};
  }
}

const effectOf = (mark) => getMalfunctions(readKey(mark.by).role)[0];
/** Whether nothing but the storyteller ends it. */
const isEndless = (mark) => Boolean(mark.kept) || outlastsAbility(readKey(mark.by).role);

/** Who the player really is: the role of a 「是X」 marker before 真实身份. */
function getRealRole(player, game) {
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

/** Whether the player really has the ability of `role`: by their character, or gained (获得能力). */
function holdsRole(player, role, game) {
  const resolve = (name) => getRoleByLooseName(name, game);
  const cover = findOverlayRole(player, resolve);
  const gained = getCurrentAcquiredAbilities(player, game, "storyteller").filter(({ status }) => status !== "pending");
  return [cover, isPretendAbility(cover) ? null : resolve(player.trueRole), ...gained.map((item) => findAcquiredRole(item.role))]
    .some((item) => item?.id === role.id);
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

/** Whether the source of `mark` has lost the ability that it comes from. */
function isLost(mark, marks, game) {
  const { playerId, role } = readKey(mark.by);
  return !mark.kept && getEffectLoss(playerById(game, playerId), role, marks, game) !== "";
}

/** Whether `mark`, over or not, would go on once its source had the ability again. */
function mayGoOn(mark, marks, game) {
  const { playerId, role } = readKey(mark.by);
  return !isGone(playerById(game, playerId), role, marks, game) && !isAnswered(mark, marks, game) && !isReplaced(mark, marks);
}

const hasRunOut = (mark, game) => !mark.kept &&
  hasWornOff(effectOf(mark), mark.night, { type: game.phaseType, number: Number(game.phaseNumber) });

/** Whether `mark` is over before its time: lost, or 普卡's victim has died of it, or been kept alive, or 麻醉师 has changed his. */
const isOver = (mark, marks, game) => isLost(mark, marks, game) || isAnswered(mark, marks, game) || isReplaced(mark, marks);
const isReplaced = (mark, marks) => effectOf(mark)?.lasts === "until_changed" && marks.some((other) =>
  other.by === mark.by && other.night > mark.night && !other.off && (isImpairment(other.kind) || other.kind === "well"));
const isAnswered = (mark, marks, game) => Boolean(effectOf(mark)?.victimDies) && marks.some((other) =>
  ["dead", "spared"].includes(other.kind) && other.playerId === mark.playerId && other.by === mark.by &&
  other.night > mark.night && other.night === Number(game.phaseNumber));

/**
 * Ends what is over, and lets go on what was only waiting for its source to recover. One at a time, the oldest first:
 * whoever recovers may be the source of another one, and so may whoever is poisoned again. Two who poison each other come
 * to rest, with the later one in force. Three in a ring never would: each goes on again only once.
 */
function settle(game, marks, values = {}) {
  const again = new Set();
  const isBack = (mark) => mark.paused && !again.has(mark) && !isOver(mark, marks, game) && !hasRunOut(mark, game);
  for (;;) {
    const over = marks.find((mark) => isInForce(mark) && isOver(mark, marks, game));
    const mark = over || marks.find(isBack);
    if (!mark) return;
    if (over) {
      Object.assign(mark, { off: Number(game.phaseNumber) }, mayGoOn(mark, marks, game) ? { paused: true } : values);
      settleCondition(game, marks, mark);
    } else {
      again.add(mark);
      resume(game, marks, mark);
    }
  }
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
  const isOwn = (mark) => mark.by === by && mark.night === night && !mark.off;
  const isKind = (mark) => (kind === "kept" ? Boolean(mark.kept) : mark.kind === kind);
  const wasOn = marks.some((mark) => isOwn(mark) && mark.playerId === playerId && isKind(mark));
  // What a mark has ended goes on when that mark is taken back.
  const ended = marks.filter((mark) => mark.off === Number(game.phaseNumber) && !mark.lost && isOver(mark, marks, game));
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
    const isSingle = getMalfunctions(readKey(by).role)[0]?.scope !== "every_victim";
    remove((mark) => isOwn(mark) && (isSingle || mark.playerId === playerId) && (isImpairment(mark.kind) || mark.kind === "well"));
    if (!wasOn) {
      // Chosen anew after the source had lost the ability and got it back: the choice from before is no longer to come back.
      marks = marks.filter((mark) => !(mark.off && mark.by === by && mark.night === night && (isSingle || mark.playerId === playerId)));
      const inForce = marks.find((mark) => mark.playerId === playerId && isInForce(mark));
      add(isImpairment(kind) ? { before: inForce?.before ?? player.condition } : {});
      if (isImpairment(kind)) settleCondition(game, marks, marks[marks.length - 1]);
    }
  }
  ended.filter((mark) => !isOver(mark, marks, game)).forEach((mark) => resume(game, marks, mark));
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
  marks.filter((mark) => mark.off === Number(game.phaseNumber) && mark.lost === game.phaseType && !isOver(mark, marks, game))
    .forEach((mark) => resume(game, marks, mark));
  settle(game, marks, { lost: game.phaseType });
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

/** What going on to the next phase will change, to say so beforehand: { ended, begun }, 「3号 中毒（投毒者）」 for each. */
export function describePhaseMarks(game) {
  if (!game.storyteller?.marks) return { ended: "", begun: "" };
  const now = Number(game.phaseNumber);
  const then = sketch(game, game.phaseType === "night" ? { phaseType: "day" } : { phaseType: "night", phaseNumber: now + 1 });
  endMarks(then);
  const { ended, begun } = compareMarks(game, then);
  const list = (marks) => marks
    .map((mark) => `${playerById(game, mark.playerId).seat}号 ${LABELS[mark.kind]}（${sourceOf(mark)}）`).join("、");
  return { ended: list(ended), begun: list(begun) };
}

/** The game has gone on to a later phase: whoever is no longer poisoned recovers, and last night's marks are done with. */
export function endMarks(game) {
  if (!game.storyteller?.marks) return;
  const now = Number(game.phaseNumber);
  const marks = getMarks(game);
  const left = marks.filter((mark) => {
    if (!mark.off) return isImpairment(mark.kind) ? !hasRunOut(mark, game) : mark.night === now || isKeptDeath(mark, game);
    // A source that died last night may still turn out not to have.
    return mark.off === now || (mark.paused && !hasRunOut(mark, game) && (game.phaseType === "day" || mayGoOn(mark, marks, game)));
  });
  marks.filter((mark) => isInForce(mark) && !left.includes(mark)).forEach((mark) => settleCondition(game, left, mark));
  settle(game, left, { lost: game.phaseType });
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

  const found = getVictimCells(role, effect, cells);
  const chosen = found.filter((cell) => isSeatField(cell.field)).flatMap((cell) => seatPlayers(cell.value, game));
  // 水手: he or whoever he chose; 醉酒方 says which once it is decided.
  const side = cells.find((cell) => cell.section === "result" && ["self", "target"].every((option) => (cell.field.options || []).includes(option)));
  if (side && chosen.length) return { self: [player], target: chosen }[side.value] || [...chosen, player];

  const roles = found.filter((cell) => cell.field.type === "role").map((cell) => getRoleByLooseName(cell.value, game));
  return [...chosen, ...game.players.filter((item) => roles.some((role) => role && role.id === getRealRole(item, game)?.id))];
}

/**
 * For every step of the night, what can be marked: rows of { playerId, by, night, kinds, on, isOpen, label, note }.
 * isOpen: the ability says it happens, and neither it nor that it did not is marked. `forms` are the steps' record forms.
 */
export function getMarkRows(items, keys, forms, game) {
  const night = Number(game.phaseNumber);
  const marks = getMarks(game);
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
    const isMoved = (mark) => kind !== "dead" && mark.by === by && mark.night === night;
    if (!marks.some((mark) => isImpairment(mark.kind) && !isMoved(mark))) return "";
    const then = sketch(game);
    pressMark(then, { playerId: target.id, by, night }, kind);
    const { ended, begun } = compareMarks(game, then);
    const seatsOf = (list) => [...new Set(list.filter((mark) => mark.playerId !== target.id).map((mark) => `${playerById(game, mark.playerId).seat}号`))].join("、");
    const healed = ended.filter((mark) => !isMoved(mark) && !isImpaired(playerById(then, mark.playerId)));
    // 麻醉师 has picked somebody else.
    const isChanged = (mark) => kind !== "dead" && mark.by === by;
    const freed = seatsOf(healed.filter(isChanged));
    const others = seatsOf(healed.filter((mark) => !isChanged(mark)));
    const again = IMPAIRMENTS.map((state) => [seatsOf(begun.filter((mark) => mark.kind === state)), LABELS[state]]).filter(([seats]) => seats);
    const changes = [others ? `${others}同时恢复` : "", ...again.map(([seats, label]) => `${seats}重新${label}`)].filter(Boolean).join("，");
    return [
      freed ? `换了目标，标完后${freed}恢复` : "",
      changes ? `他${kind === "dead" ? "死亡" : LABELS[kind]}时，${changes}` : "",
    ].filter(Boolean).join("；");
  };

  return items.map((item, index) => {
    if (!isActing(item)) return [];
    const { player, role } = item;
    const by = keys[index];
    const loss = getEffectLoss(player, role, marks, game);
    // 心上人 acts once dead: whether the step is still to be done is for dormantReason to say.
    const isAble = !getHindrance(player, role, marks, game) && !item.dormantReason;
    const targets = targetsOf(index);
    const own = marks.filter((mark) => mark.by === by && !mark.off);
    const markOf = (target, kinds, source = by) => marks.find((mark) =>
      mark.by === source && mark.night === night && !mark.off && mark.playerId === target.id && kinds.includes(mark.kind));
    const rowOf = (target, kinds, values) => ({
      playerId: target.id, by, night, kinds, on: markOf(target, kinds, values.by)?.kind || "",
      label: target === player ? `自己 ${nameOf(target, game)}` : nameOf(target, game), ...values,
    });
    const rows = [];

    // Who dies: the chosen, whoever chose (赌徒), and those an earlier choice of this step has doomed (普卡).
    const dying = new Map();
    const dies = getDeathFields(role);
    targets.forEach((cell) => dies[cell.field.key] && seatPlayers(cell.value, game).forEach((target) => {
      if (dying.get(target) !== "tonight") dying.set(target, dies[cell.field.key]);
    }));
    if (mayDieOfChoice(role) && targets.some((cell) => seatPlayers(cell.value, game).length) && !dying.has(player)) dying.set(player, "maybe");
    const doomed = own.filter((mark) => effectOf(mark)?.victimDies &&
      (isImpairment(mark.kind) ? mark.night < night : mark.night === night && mark.kind !== "well"))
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
        note: [isProxied && !on ? `他是${type}：成功时由别人代替他死亡，请按能力手动标` : "", doomed.includes(target) ? "上次中毒，标完就恢复健康" : "", ...(on ? [] : [...protectors(target, index), describeOutcome(target, "dead", by)])].filter(Boolean).join("；"),
      }));
    });

    const killed = own.filter((mark) => mark.kind === "dead" && mark.night === night).map((mark) => playerById(game, mark.playerId));
    const hits = new Set();
    getMalfunctions(role).slice(0, 1).forEach((effect) => {
      const state = effect.state || "poisoned";
      const isSingle = effect.scope !== "every_victim";
      const earlier = own.filter((mark) => mark.night < night && isImpairment(mark.kind));
      // One victim a game, and the step comes every night: 面包师, and 史莱姆 with his neighbours. Once he is
      // set sober by hand, his mark is gone and another can be marked. 心上人, who may die twice, is not held to it.
      const isSpent = effect.scope === "one_player_per_game" && earlier.length > 0 &&
        (!effect.trigger || effect.victims === "townsfolk_neighbours");
      const victims = isSpent ? [] : [...new Set(getVictims(effect, item, cellsOf(index), game, killed))];
      let isVoid = false;
      const isSettled = (target) => Boolean(isSingle ? victims.some((other) => markOf(other, [state, "well"])) : markOf(target, [state, "well"]));
      victims.forEach((target) => {
        hits.add(target.id);
        // Poisoned by hand, or for good: another poison of the same kind would change nothing.
        const causes = marks.filter((mark) => mark.playerId === target.id && isInForce(mark));
        const isHeld = target.condition === state && (!causes.length || causes.some((mark) => isEndless(mark) && mark.kind === state));
        const isLasting = earlier.some((mark) => mark.playerId === target.id) && !effect.victimDies;
        const on = markOf(target, [state, "well"]);
        // 麻醉师 picks somebody else: that ends the last one's, even if there is nothing to change for this one.
        const isChange = effect.lasts === "until_changed" && !isLasting && earlier.some(isInForce);
        if (!on && (isLasting || (!isChange && (isDead(target) || isHeld)))) return;
        if (!on && loss) {
          isVoid = true;
          return;
        }
        rows.push(rowOf(target, victims.length === 1 || !isSingle ? [state, "well"] : [state], {
          isOpen: !isSettled(target) && isAble, asks: LABELS[state], state,
          note: on ? "" : describeOutcome(target, state, by),
        }));
      });
      // No button that would do nothing: a line instead that says why.
      if (isVoid) {
        const waiting = marks.filter((mark) => mark.by === by && mark.night === night && mark.paused)
          .map((mark) => `${playerById(game, mark.playerId).seat}号`).join("、");
        rows.push(rowOf(player, [], {
          label: nameOf(player, game),
          note: waiting ? `${loss}：${waiting}暂时恢复，他好了会重新${LABELS[state]}` : `${loss}，这次不会让人${LABELS[state]}`,
        }));
      }
    });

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
    own.filter((mark) => (mark.night === night || isLookedAt(effectOf(mark))) && mark.kind !== "spared" && mark.kind !== "well")
      .forEach((mark) => {
        const target = playerById(game, mark.playerId);
        if (mark.kind === "dead" ? dying.has(target) : hits.has(target.id)) return;
        const kind = mark.kept ? "kept" : mark.kind;
        rows.push(rowOf(target, [kind], {
          night: mark.night, on: kind, isOpen: true, isStale: true, asks: "", state: mark.kind, note: `标了${mark.kept ? "保留" : LABELS[kind]}，但不再是这一步的目标`,
        }));
      });
    return rows;
  });
}

/** Whether whoever acts in this step was killed by a later one: having acted before that, they are not to be looked at again. */
export function diedAfterwards({ player }, index, keys, game) {
  return getMarks(game).some((mark) => mark.kind === "dead" && mark.playerId === player.id &&
    mark.night === Number(game.phaseNumber) && keys.indexOf(mark.by) > index);
}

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

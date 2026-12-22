import { getRoleById } from "../catalog-helpers.js";
import { isDeadStatus } from "../deduction/deaths.js";
import { getPlayerDraft } from "../notes-state.js";
import { escapeHtml } from "../utils.js";
import {
  getDeathFields,
  getMalfunctions,
  endsWithSource,
  hasWornOff,
  isProtector,
  isSeatField,
  keepsMinionAbility,
  mayDieOfChoice,
} from "./night-effects.js";
import { IMPAIRMENTS, normalizeMarks } from "./night-marks.js";
import { syncAutoGhostVotes } from "./notes-day-records.js";
import { applyStatusChange } from "./notes-death.js";
import { findOverlayRole, isPretendAbility } from "./notes-overlay-role.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";

// 夜间向导的一步选了谁之后，用一次点按把结果落到魔典：「夜里死亡 / 没有死亡」「中毒」「醉酒」。
// 不会自己改状态：保护、替死、免死都由说书人判断，这里只列出这一步可能影响到谁。存档的格式见 night-marks.js。

const isImpairment = (kind) => IMPAIRMENTS.includes(kind);
const isImpaired = (player) => isImpairment(player?.condition);
const isDead = (player) => isDeadStatus(player?.status);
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

/** The marks that still say what the grimoire shows. A status changed by hand is the storyteller's: its mark is void. */
function getMarks(game) {
  const { marks = [] } = normalizeMarks(game.storyteller?.marks);
  const playerOf = (mark) => playerById(game, mark.playerId);
  const shown = (mark) => marks.some((other) =>
    other.playerId === mark.playerId && !other.off && other.kind === playerOf(mark).condition);
  return marks.filter((mark) => playerOf(mark) &&
    (mark.off || (mark.kind === "dead" ? isMarkedDeath(playerOf(mark), mark) : !isImpairment(mark.kind) || shown(mark))));
}

function storeMarks(game, marks) {
  delete game.storyteller.marks;
  Object.assign(game.storyteller, normalizeMarks(marks));
}

// An edit of the player that was not saved yet would write the old state back.
function changePlayer(player, change) {
  [player, getPlayerDraft(player.id)].forEach((item) => item && change(item));
}

/** The condition that the marks in force leave the player of `mark` with. */
const getSettled = (marks, mark) =>
  marks.filter((item) => item.playerId === mark.playerId && !item.off && isImpairment(item.kind)).pop()?.kind || mark.before;

function settleCondition(game, marks, mark) {
  const condition = getSettled(marks, mark);
  changePlayer(playerById(game, mark.playerId), (item) => { item.condition = condition; });
}

/** A minion killed by 亡骨魔 keeps the ability, as long as 亡骨魔 lives: what it does to others goes on until then. */
const keepsAbility = (player, killer, game) => keepsMinionAbility(killer) && getRealRole(player, game)?.type === "minion";
const isKeptDeath = (mark, game) =>
  mark.kind === "dead" && keepsAbility(playerById(game, mark.playerId), readKey(mark.by).role, game);
/** The id of the killer who lets `playerId` keep the ability after death, if there is one. */
const getKeeperId = (playerId, marks, game) =>
  readKey(marks.find((mark) => mark.playerId === playerId && isKeptDeath(mark, game))?.by).playerId;
/** Whether what `mark` says goes on only while `playerId` lives: the source, or who lets a dead source keep the ability. */
const isKeptUpBy = (playerId, mark, marks, game) => {
  const { playerId: sourceId, role } = readKey(mark.by);
  return endsWithSource(role, effectOf(mark)) && (sourceId === playerId || getKeeperId(sourceId, marks, game) === playerId);
};

/** Presses the button `kind` of a row, or takes it back when it was pressed. The caller saves, so it is one step to undo. */
export function applyMark(game, { playerId, by, night }, kind) {
  const player = playerById(game, playerId);
  const now = Number(game.phaseNumber);
  let marks = getMarks(game);
  const isOwn = (mark) => mark.by === by && mark.night === night && !mark.off;
  const wasOn = marks.some((mark) => isOwn(mark) && mark.playerId === playerId && mark.kind === kind);

  // What the death ends: the effects of whoever dies, and the poison 普卡's victim dies of. The latter is over, too,
  // when the victim is kept alive.
  const dueTo = (death) => (mark) => {
    return isImpairment(mark.kind) && (
      (death && isKeptUpBy(playerId, mark, marks, game) && !keepsAbility(player, readKey(by).role, game)) ||
      (mark.playerId === playerId && mark.by === by && mark.night < now && Boolean(effectOf(mark)?.victimDies)));
  };
  const end = (test) => marks.filter((mark) => !mark.off && test(mark)).forEach((mark) => {
    mark.off = now;
    settleCondition(game, marks, mark);
  });
  const resume = (test) => marks.filter((mark) => mark.off === now && test(mark)).forEach((mark) => {
    // The storyteller has changed the condition since: it stays as they set it.
    if (playerById(game, mark.playerId).condition !== getSettled(marks, mark)) return;
    delete mark.off;
    settleCondition(game, marks, mark);
  });
  const remove = (test) => {
    const removed = marks.filter(test);
    marks = marks.filter((mark) => !removed.includes(mark));
    removed.forEach((mark) => {
      if (isImpairment(mark.kind)) settleCondition(game, marks, mark);
      if (mark.kind === "dead") changePlayer(player, (item) => applyStatusChange(item, "alive", game));
      if (["dead", "spared"].includes(mark.kind)) resume(dueTo(mark.kind === "dead"));
    });
  };

  const add = (values) => marks.push({ kind, playerId, by, night, ...values });
  if (kind === "dead" || kind === "spared") {
    remove((mark) => isOwn(mark) && mark.playerId === playerId && ["dead", "spared"].includes(mark.kind));
    if (!wasOn) {
      if (kind === "dead") changePlayer(player, (item) => applyStatusChange(item, "night-dead", game));
      add();
      end(dueTo(kind === "dead"));
    }
  } else {
    // One victim a night: the next one picked takes the place of the last.
    const isSingle = getMalfunctions(readKey(by).role)[0]?.scope !== "every_victim";
    remove((mark) => isOwn(mark) && (isSingle || mark.playerId === playerId) && (isImpairment(mark.kind) || mark.kind === "well"));
    if (!wasOn) {
      const inForce = marks.find((mark) => mark.playerId === playerId && !mark.off && isImpairment(mark.kind));
      add(isImpairment(kind) ? { before: inForce?.before ?? player.condition } : {});
      if (isImpairment(kind)) settleCondition(game, marks, marks[marks.length - 1]);
    }
  }
  storeMarks(game, marks);
  syncAutoGhostVotes(game);
}

/** The poisonings that are over once the game has got to `phase`: worn off, or their source has died. */
function getEndingMarks(game, phase, marks = getMarks(game)) {
  return marks.filter((mark) => {
    if (!isImpairment(mark.kind) || mark.off) return false;
    const { playerId, role } = readKey(mark.by);
    const source = playerById(game, playerId);
    const keeper = playerById(game, getKeeperId(playerId, marks, game));
    const isKept = Boolean(keeper) && !isDead(keeper);
    return hasWornOff(effectOf(mark), mark.night, phase) ||
      ((!source || isDead(source)) && !isKept && endsWithSource(role, effectOf(mark)));
  });
}

/** 「3号 中毒（投毒者）」 for each of them, to say beforehand what going on to the next phase will change. */
export function describeEndingMarks(game) {
  const now = Number(game.phaseNumber);
  return getEndingMarks(game, game.phaseType === "night" ? { type: "day", number: now } : { type: "night", number: now + 1 }).map((mark) => {
    return `${playerById(game, mark.playerId).seat}号 ${mark.kind === "drunk" ? "醉酒" : "中毒"}（${readKey(mark.by).role?.name || "来源"}）`;
  }).join("、");
}

/** The game has gone on to a later phase: whoever is no longer poisoned recovers, and last night's marks are done with. */
export function endMarks(game) {
  if (!game.storyteller?.marks) return;
  const now = Number(game.phaseNumber);
  const marks = getMarks(game);
  const ending = getEndingMarks(game, { type: game.phaseType, number: now }, marks);
  const left = marks.filter((mark) => !ending.includes(mark) &&
    (mark.off ? mark.off === now : isImpairment(mark.kind) || mark.night === now || isKeptDeath(mark, game)));
  ending.forEach((mark) => settleCondition(game, left, mark));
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
function getVictims(effect, { player }, cells, game, killed) {
  if (Number(effect.fromNight) > Number(game.phaseNumber)) return [];
  if (effect.trigger === "minion_killed_at_night") {
    return killed.filter((item) => getRealRole(item, game)?.type === "minion").flatMap((item) => getTownsfolkNeighbours(item, game));
  }
  if (effect.trigger ? effect.trigger !== "source_death" || !isDead(player) : effect.victims === "choosers_of_source") return [];
  if (effect.victims === "townsfolk_neighbours") return getTownsfolkNeighbours(player, game);

  const inSection = (section) => cells.filter((cell) => cell.section === section);
  const [seats] = ["target", "result"].map((section) => inSection(section).filter((cell) => isSeatField(cell.field)))
    .filter((found) => found.length);
  const chosen = (seats || []).flatMap((cell) => seatPlayers(cell.value, game));
  // 水手: he or whoever he chose; 醉酒方 says which once it is decided.
  const side = inSection("result").find((cell) => ["self", "target"].every((option) => (cell.field.options || []).includes(option)));
  if (side && chosen.length) return { self: [player], target: chosen }[side.value] || [...chosen, player];

  const roles = inSection("target").filter((cell) => cell.field.type === "role").map((cell) => getRoleByLooseName(cell.value, game));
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
  const endsWith = (player) => {
    const ended = marks.filter((mark) => isImpairment(mark.kind) && !mark.off && isKeptUpBy(player.id, mark, marks, game));
    const seats = ended.map((mark) => `${playerById(game, mark.playerId).seat}号`);
    return seats.length ? [`他死亡时，${seats.join("、")}同时恢复`] : [];
  };

  return items.map((item, index) => {
    if (!isActing(item)) return [];
    const { player, role } = item;
    const by = keys[index];
    const isAble = !isImpaired(player) && !item.dormantReason;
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
    const doomed = marks.filter((mark) => mark.by === by && mark.night < night && (mark.off || night) === night && effectOf(mark)?.victimDies)
      .map((mark) => playerById(game, mark.playerId));
    doomed.forEach((target) => dying.set(target, "tonight"));
    dying.forEach((sure, target) => {
      const on = markOf(target, ["dead", "spared"]);
      if (isDead(target) && !on) return;
      rows.push(rowOf(target, ["dead", "spared"], {
        isOpen: !on && sure === "tonight" && isAble,
        asks: "死亡",
        note: [doomed.includes(target) ? "上次中毒，标完就恢复健康" : "", ...(on ? [] : [...protectors(target, index), ...(keepsAbility(target, role, game) ? [] : endsWith(target))])].filter(Boolean).join("；"),
      }));
    });

    const killed = own.filter((mark) => mark.kind === "dead" && mark.night === night).map((mark) => playerById(game, mark.playerId));
    const hits = new Set();
    getMalfunctions(role).slice(0, 1).forEach((effect) => {
      const state = effect.state || "poisoned";
      const isSingle = effect.scope !== "every_victim";
      const victims = [...new Set(getVictims(effect, item, cellsOf(index), game, killed))];
      const isSettled = (target) => Boolean(isSingle ? victims.some((other) => markOf(other, [state, "well"])) : markOf(target, [state, "well"]));
      victims.forEach((target) => {
        hits.add(target.id);
        const isMarked = marks.some((mark) => mark.playerId === target.id && !mark.off && isImpairment(mark.kind));
        const isLasting = own.some((mark) => mark.playerId === target.id && mark.night < night && isImpairment(mark.kind)) && !effect.victimDies;
        const on = markOf(target, [state, "well"]);
        if (!on && (isDead(target) || isLasting || (target.condition === state && !isMarked))) return;
        rows.push(rowOf(target, victims.length === 1 || !isSingle ? [state, "well"] : [state], {
          isOpen: !isSettled(target) && isAble, asks: state === "drunk" ? "醉酒" : "中毒", state, note: "",
        }));
      });
    });

    // 莽夫: whoever is the first to choose him gets drunk, on their own step.
    targets.flatMap((cell) => seatPlayers(cell.value, game)).forEach((target) => {
      const targetRole = getRealRole(target, game);
      const effect = getMalfunctions(targetRole).find((entry) => entry.victims === "choosers_of_source");
      if (!effect || target === player || isDead(target) || isImpaired(target)) return;
      const source = keyOf(target, targetRole);
      if (marks.some((mark) => mark.by === source && mark.night === night && mark.playerId !== player.id && isChosenBy(target, mark.playerId))) return;
      const state = effect.state || "poisoned";
      const on = markOf(player, [state, "well"], source);
      rows.push(rowOf(player, [state, "well"], {
        by: source, isOpen: !on && !item.dormantReason, asks: state === "drunk" ? "醉酒" : "中毒", state, note: `选中了 ${nameOf(target, game)}`,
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

    // Marked, and then the target was changed. A lasting effect (诺-达鲺) is looked at again every night.
    own.filter((mark) => (mark.night === night || effectOf(mark)?.scope === "every_victim") && mark.kind !== "spared" && mark.kind !== "well")
      .forEach((mark) => {
        const target = playerById(game, mark.playerId);
        if (mark.kind === "dead" ? dying.has(target) : hits.has(target.id)) return;
        rows.push({ ...rowOf(target, [mark.kind], { night: mark.night, isOpen: true, isStale: true, asks: "", state: mark.kind }), on: mark.kind, note: `标了${LABELS[mark.kind]}，但不再是这一步的目标` });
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

const BACK = { dead: "恢复存活", poisoned: "恢复健康", drunk: "恢复清醒" };
const labelOf = (row, kind) => (row.isStale ? BACK[kind] : kind === "well" ? `没有${LABELS[row.state]}` : LABELS[kind]);
const LABELS = { dead: "夜里死亡", spared: "没有死亡", poisoned: "中毒", drunk: "醉酒" };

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

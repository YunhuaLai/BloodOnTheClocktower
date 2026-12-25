import { isDeadStatus, normalizeDeath } from "../deduction/deaths.js";
import { escapeHtml } from "../utils.js";
import { isSeatField } from "./night-effects.js";
import { getResidentPlayers } from "./notes-core.js";
import { asOverlayRole, findOverlayRole, getTrueAlignment, isPretendAbility } from "./notes-overlay-role.js";
import { changeCharacter, copyCharacter, putBackCharacter } from "./notes-player-actions.js";
import { ensureRoleInfoMatchesClaim } from "./notes-role-info.js";
import { findRoleInfoRecord, phaseOrderIndex } from "./notes-role-info-records.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import { describeDoubt, getRealRole, isKilledByStep, judgeSuccessor } from "./notes-storyteller-guide-marks.js";
import { getStepKey } from "./notes-storyteller-guide-steps.js";
import { forgetFirstRole, noteFirstRole } from "./notes-storyteller-identity.js";

// 恶魔死后由谁接任：读角色数据的 demon_succession（../deduction/effects.js），不按角色名判断。
//
//   self_kill_at_night + any_minion   小恶魔夜里选自己并死亡：在他那一步列出存活的爪牙，点一下就把那人的真实身份改过去；
//                                     可能被当作爪牙的人（陌客，数据里的 misregistration）也列出来，但不算非选不可
//   demon_death + self                红唇女郎：恶魔死亡时存活人数够，「没有恶魔存活」的提示里给一个按钮
//
// 「没有恶魔存活」的提示和赛后结算另按能力文字判断恶魔会不会传位（night-effects.js 的 getHandover），也管没有这项数据的
// 方古、海德拉等；两边对同一角色说的要一致，由测试检查。
//
// 只给按钮，点不点由说书人决定。谁接任了从魔典看出来：和恶魔同一个角色、今晚才换上（newRoleNight）。
// 撤回要还原换角色前的真实身份、阵营和技能记录，这份底稿只留在内存里、只在同一阶段有效，不进存档；刷新以后不能撤回，
// 请说书人去魔典里改。

/**
 * What became of whoever a tap here turned into the demon: Map of player id to { gameId, phase, roleId, by, former, isTaken,
 * before, firstKey }. isTaken: he was only taken for a minion.
 */
const successions = new Map();

const getPhaseId = (game) => `${game.phaseType}:${Number(game.phaseNumber)}`;
const byId = (game, id) => game.players.find((player) => player.id === id);
const isLiving = (player) => !isDeadStatus(player.status);

const getSuccession = (role, trigger, successor) => (role?.abilityData?.deduction?.worldEffects || []).find((effect) =>
  effect?.type === "demon_succession" && effect.trigger === trigger && effect.successor === successor);

/** The succession of `player` that can still be taken back: made here, in this phase, and nothing else has come since. */
function getUndo(player, game) {
  const saved = successions.get(player.id);
  return saved && saved.gameId === game.id && saved.phase === getPhaseId(game) && getRealRole(player, game)?.id === saved.roleId ? saved : null;
}

function succeed(game, player, role, by, isTaken = false) {
  const former = getRealRole(player, game);
  const firstKey = noteFirstRole(game, player);
  const before = copyCharacter(player);
  changeCharacter(player.id, role.name);
  successions.set(player.id, { gameId: game.id, phase: getPhaseId(game), roleId: role.id, by, former, isTaken, before, firstKey });
}

function takeBack(game, player, saved) {
  putBackCharacter(player.id, saved.before);
  forgetFirstRole(game, saved.firstKey);
  successions.delete(player.id);
}

const hasDiedTonight = (player, game) => {
  const { phaseType, phaseNumber } = normalizeDeath(player.death, player.status) || {};
  return player.status === "night-dead" && phaseType === "night" && phaseNumber === Number(game.phaseNumber);
};

/** Whether the player has recorded choosing themselves tonight with the ability of `role`. */
function hasChosenSelf(player, role, game) {
  const isOverlay = role === findOverlayRole(player, (name) => getRoleByLooseName(name, game));
  const roleInfo = ensureRoleInfoMatchesClaim(isOverlay ? asOverlayRole(player, role) : { ...player, claim: player.trueRole }, game);
  const fields = (role.abilityData?.interactionSchema?.target?.fields || []).filter(isSeatField);
  const entries = roleInfo.roleId === role.id ? findRoleInfoRecord(roleInfo, "night", Number(game.phaseNumber))?.targetEntries || [] : [];
  return entries.some((entry) => fields.some(({ key }) => (String(entry?.[key] ?? "").match(/\d+/g) || []).includes(String(player.seat))));
}

/** How many residents were alive when `demon` died, as { least, most }: who else died in that phase may have died first. */
function countAlive(game, demon) {
  const at = ({ death, status }) => {
    const { phaseType, phaseNumber } = normalizeDeath(death, status) || {};
    return phaseOrderIndex(phaseType, phaseNumber);
  };
  const others = getResidentPlayers(game).filter((player) => player !== demon);
  const count = (test) => 1 + others.filter((player) => isLiving(player) || test(at(player))).length;
  const then = at(demon);
  return { least: count((when) => then >= 0 && when > then), most: count((when) => then < 0 || when < 0 || when >= then) };
}

/** Those alive who become the demon when he dies (红唇女郎), as { player, note }. */
function getHeirs(game, demon) {
  return getResidentPlayers(game).filter((player) => player !== demon && isLiving(player)).flatMap((player) => {
    const role = getRealRole(player, game);
    const effect = getSuccession(role, "demon_death", "self");
    const { least, most } = effect ? countAlive(game, demon) : {};
    const needed = Number(effect?.minAlive) || 0;
    if (!effect || role.type === "demon" || findOverlayRole(player, (name) => getRoleByLooseName(name, game)) || most < needed) return [];
    const count = least >= needed ? `有 ${least} 名玩家存活` : `可能不到 ${needed} 名玩家存活，请核对`;
    return [{ player, note: `${player.seat}号 ${role.name}：恶魔死亡时${count}，${least >= needed ? "由他接任" : "够了才由他接任"}${describeDoubt(player, role)}` }];
  });
}

/**
 * The succession in the step of a demon who may kill himself (小恶魔), null when there is nothing to say of it:
 * { by, role, successor, undo, minions, taken, covered, heirs, isOpen, isStale }. `successor` has taken over tonight, whoever
 * changed him; `undo` when it was done here. `minions` and `taken` (陌客, who only may be taken for one) can be tapped,
 * `covered` are changed in the grimoire. isOpen: somebody has to take over, and nobody has; not when it is only `taken`,
 * whom the storyteller may pass over. isStale: somebody has, and the demon did not kill himself after all.
 */
function readSelfKill({ player, role, realRole }, game) {
  if (game.phaseType !== "night" || !player || !getSuccession(role, "self_kill_at_night", "any_minion") || isPretendAbility(realRole)) return null;
  const by = getStepKey({ player, role });
  const others = getResidentPlayers(game).filter((item) => item !== player);
  const isDemonNow = (item) => getRealRole(item, game)?.id === role.id;
  const isTriggered = hasDiedTonight(player, game) && hasChosenSelf(player, role, game);
  const successor = others.find((item) => isDemonNow(item) && Number(item.newRoleNight) === Number(game.phaseNumber) &&
    (isTriggered || getUndo(item, game)?.by === by));
  if (!isTriggered && !successor) return null;
  const undo = successor && getUndo(successor, game);
  const able = others.filter(isLiving).map((item) => ({ player: item, judged: judgeSuccessor(item, "minion", game) })).filter(({ judged }) => judged);
  const isCovered = (item) => Boolean(findOverlayRole(item, (name) => getRoleByLooseName(name, game)));
  const open = isTriggered && (!successor || undo) ? able.filter((item) => !isCovered(item.player)) : [];
  const covered = isTriggered && !successor ? able.map((item) => item.player).filter(isCovered) : [];
  return {
    by, role, successor, undo, covered,
    minions: open.filter(({ judged }) => !judged.by).map((item) => item.player),
    taken: open.filter(({ judged }) => judged.by).map((item) => ({ player: item.player, by: item.judged.by })),
    heirs: isTriggered && !successor ? getHeirs(game, player) : [],
    isOpen: isTriggered && !successor && able.some(({ judged }) => !judged.by) && !others.some((item) => isLiving(item) && isDemonNow(item)),
    isStale: !isTriggered,
  };
}

/** Whether tonight's demon has killed himself and nobody has taken his place yet: the guide asks for a successor. */
export const isSuccessionOpen = (game) => game.phaseType === "night" && game.players.some((player) => {
  const role = getRealRole(player, game);
  return role && readSelfKill({ player, role }, game)?.isOpen;
});

/** What 天亮前核对 says of the step, "" for nothing. */
export function describeOpenSuccession(item, game) {
  const { isOpen, isStale, role, successor } = readSelfKill(item, game) || {};
  if (isOpen) return `还没选谁接任${role.name}`;
  return isStale ? `${successor.seat}号接任了，但${role.name}没有自杀` : "";
}

const renderSheetButton = (player, label) =>
  `<button type="button" class="secondary-link" data-notes-action="select-story-player" data-player-id="${escapeHtml(player.id)}">${escapeHtml(label)}</button>`;

/** Somebody who only may be taken for a minion, with the ability it is by when that is not their character's own. */
const describeTaken = ({ player, by }, game) => {
  const own = getRealRole(player, game);
  return `${player.seat}号 ${own.name}${by.id === own.id ? "" : `（有${by.name}的能力）`}：可能被当作爪牙，由你决定${describeDoubt(player, by)}`;
};

/** The row in the step of the demon: who takes his place. `isOpenOnly`: only while there is something to put right. */
export function renderSelfKill(item, game, { isOpenOnly = false } = {}) {
  const self = readSelfKill(item, game);
  if (!self || (isOpenOnly && !self.isOpen && !self.isStale)) return "";
  const { by, role, successor, undo, minions, taken, covered, heirs, isStale } = self;
  const bySeat = (...players) => players.filter(Boolean).sort((left, right) => left.seat - right.seat);
  // The minions first, then those who only may be taken for one.
  const choices = [
    ...bySeat(...minions, undo && !undo.isTaken && successor),
    ...bySeat(...taken.map((item) => item.player), undo?.isTaken && successor),
  ];
  const isOptional = !minions.length && !covered.length && taken.length > 0;
  const title = successor ? `${successor.seat}号 接任${role.name}` : isOptional ? `有人接任${role.name}吗？` : `谁接任${role.name}？`;
  const isGood = successor && getTrueAlignment(successor, (name) => getRoleByLooseName(name, game)) === "good";
  const notes = successor
    ? [
      isStale ? `${role.name}现在不是死于自己：请撤回接任` : "真实身份已改好，今晚不再行动，记得告诉他",
      isGood ? "他的阵营仍是善良，请在魔典核对" : "",
      undo ? "再点一次撤回" : "要撤回时，去魔典改他的真实身份",
    ]
    : [
      minions.length ? "点一名爪牙，他的真实身份就改过去，阵营不变" : covered.length ? "" : "没有存活的爪牙可以接任",
      ...taken.map((entry) => describeTaken(entry, game)),
      isOptional ? "点他就改真实身份，阵营不变" : "",
      ...heirs.map(({ note }) => note),
      covered.length ? `${covered.map((player) => `${player.seat}号 ${getRealRole(player, game).name}`).join("、")}的真实身份要在魔典里改` : "",
    ];
  return `
    <div class="story-guide-marks">
      <div class="story-guide-mark story-guide-succession" role="group" aria-label="${escapeHtml(title)}">
        <p><strong>${escapeHtml(title)}</strong><span>${escapeHtml(notes.filter(Boolean).join("；"))}</span></p>
        ${choices.map((player) => `<button type="button" class="secondary-link" data-notes-action="guide-succeed" data-successor="${escapeHtml(player.id)}" data-succession-by="${escapeHtml(by)}" aria-pressed="${player === successor}">${escapeHtml(`${player.seat}号 ${(player === successor ? undo.former : getRealRole(player, game)).name}`)}</button>`).join("")}
        ${successor && !undo ? renderSheetButton(successor, "去改身份") : covered.map((player) => renderSheetButton(player, `${player.seat}号 去改身份`)).join("")}
      </div>
    </div>
  `;
}

/** A tap on one of those buttons: he takes over, instead of whoever did; the same one again takes it back. */
export function chooseSuccessor(game, items, { dataset }) {
  const item = items.find((entry) => entry.player && getStepKey(entry) === dataset.successionBy);
  const self = item && readSelfKill(item, game);
  const player = byId(game, dataset.successor);
  const isTaken = self?.taken.some((entry) => entry.player === player);
  if (!self || !player || !(player === self.successor ? self.undo : isTaken || self.minions.includes(player))) return false;
  if (self.successor) takeBack(game, self.successor, self.undo);
  if (player !== self.successor) succeed(game, player, self.role, self.by, isTaken);
  return true;
}

/**
 * Who may take over from the demon who died last, when none is alive: { role, heirs }. Nobody when it cannot be told which
 * demon that was. For the hint that the game may be over.
 */
export function getDemonHeirs(game) {
  const residents = getResidentPlayers(game).map((player) => ({ player, role: getRealRole(player, game) }));
  const demons = residents.filter(({ role }) => role?.type === "demon");
  if (demons.some(({ player }) => isLiving(player))) return { role: null, heirs: [] };
  const at = ({ player }) => {
    const { phaseType, phaseNumber } = normalizeDeath(player.death, player.status) || {};
    return phaseOrderIndex(phaseType, phaseNumber);
  };
  const last = demons.filter((item) => at(item) === Math.max(...demons.map(at)));
  if (!last.length || last.some(({ role }) => role.id !== last[0].role.id)) return { role: null, heirs: [] };
  return { role: last[0].role, heirs: getHeirs(game, last[0].player) };
}

/** Whoever took over by a tap on that hint, while it can still be taken back: { player, saved }. */
export function getHeirInPlace(game) {
  const player = game.players.find((item) => getUndo(item, game)?.by === "");
  return player ? { player, role: getRealRole(player, game), former: getUndo(player, game).former } : null;
}

/** A tap on the button of the hint, or on 撤回 in its place. */
export function toggleHeir(game, playerId) {
  const player = byId(game, playerId);
  const undo = player && getUndo(player, game);
  if (undo?.by === "") {
    takeBack(game, player, undo);
    return true;
  }
  const { role, heirs } = getDemonHeirs(game);
  if (!heirs.some((heir) => heir.player === player)) return false;
  succeed(game, player, role, "");
  return true;
}

/**
 * Why a demon does not act tonight though he is alive: he has only just taken the place of one who had already acted
 * (小恶魔 kills himself). One who takes over before that acts in his stead.
 */
export function getSuccessorReason({ player, role }, game) {
  if (game.phaseType !== "night" || role?.type !== "demon" || Number(player?.newRoleNight) !== Number(game.phaseNumber)) return "";
  const hasActed = (other) => {
    const key = getStepKey({ player: other, role });
    return game.storyteller?.nights?.[game.phaseNumber]?.steps?.[key]?.status === "done" || isKilledByStep(other.id, key, game);
  };
  return game.players.some((other) => other.id !== player.id && getRealRole(other, game)?.id === role.id && hasDiedTonight(other, game) && hasActed(other))
    ? "今晚刚接任，下一晚才行动" : "";
}

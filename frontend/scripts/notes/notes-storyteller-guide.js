import { getDraftOrPlayer, clampNumber, onNotesSpaceChange } from "../notes-state.js";
import { typeLabels } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderPhoneLine, usePhone } from "../rooms/status.js";
import { hasUnknownMalfunction, isHiddenDeath, isMarkedByHand } from "./night-effects.js";
import { nightReview } from "./night-review.js";
import { formatPhaseLabel, getMaxSeatNumber } from "./notes-core.js";
import {
  ensureRoleInfoMatchesClaim,
  formatRoleInfoPairText,
  formatRoleInfoRowTexts,
  getChoiceLabel,
  getRoleInfoRows,
  isExclusiveField,
  isExclusiveValueOn,
} from "./notes-role-info.js";
import { getExclusiveDisabledKeys, renderRoleInfoForm } from "./notes-role-info-fields.js";
import { buildRoleInfoForm, getRoleInfoPhaseRowLabel, recordHasData } from "./notes-role-info-form.js";
import { findRoleInfoRecord, getGamePhase } from "./notes-role-info-records.js";
import { asOverlayRole, isPretendAbility } from "./notes-overlay-role.js";
import { getOpenSeatPickerKey, getSeatPickerKey, renderSeatPicker, setOpenSeatPickerKey } from "./notes-role-info-seat-picker.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import {
  confirmInfo,
  describeBluffs,
  describeInfoChange,
  formatInfoRecord,
  getBluffProblems,
  getInfoMessage,
  getInfoProblems,
  reopenInfo,
  settleEvilInfo,
  withEvilInfo,
} from "./notes-storyteller-evil-info.js";
import {
  applyMark,
  describePhaseMarks,
  describeOpenMarks,
  diedAfterwards,
  findMarkRow,
  getMarkRows,
  renderMarkRows,
} from "./notes-storyteller-guide-marks.js";
import { getStepKey } from "./notes-storyteller-guide-steps.js";
import { getNightOrderRoles } from "./notes-storyteller-night-order.js";
import { chooseSuccessor, describeOpenSuccession, renderSelfKill } from "./notes-storyteller-succession.js";
import { renderHideButton } from "./notes-storyteller-phase-bar.js";
import { isScreenSettling, markScreenChange } from "./notes-storyteller-tap-guard.js";
import { isSeatEditorBeside } from "./notes-storyteller-view.js";
import { createTruthRowRenderer } from "./notes-storyteller-truth-render.js";

// 夜间向导: one step per screen. What is filled in goes into the player's ability record, the same record
// the rest of the app reads (timeline, 已告知记录, deduction). game.storyteller.nights[night] keeps only how
// far the night has got: { steps: { [key]: { status, message, target } }, cursor, finished }.
// - message: 实际告知 as rewritten by hand; blank means "as recorded" (see formatToldMessage).
// - target: a target in words, for abilities without fields and in games from before the two were joined.
// The key of a step is [player id, role id]; the fabled roles in play have no player ([null, role id]) and only a status,
// 爪牙信息 and 恶魔信息 on the first night none either, and they keep what has been shown (notes-storyteller-evil-info.js).
// Whom a step killed or poisoned is marked on the players themselves; game.storyteller.marks says which step did it
// (night-marks.js).

const isBlank = (value) => !String(value ?? "").trim();
const isSeatField = (field) => ["seat", "player"].includes(field?.type);

/** The ability record form of a night step (this phase only), for the guide and the 每晚助手 list. */
export function buildNightRecord(item, game) {
  const draft = getDraftOrPlayer(item.player);
  const abilityData = item.role.abilityData || null;
  const subject = item.isReal ? asOverlayRole(draft, item.role) : { ...draft, claim: draft.trueRole };
  const roleInfo = ensureRoleInfoMatchesClaim(subject, game);
  return {
    draft,
    abilityData,
    roleInfo,
    form: buildRoleInfoForm({ abilityData, roleInfo, player: subject, game, scope: "current" }),
  };
}

// The seat fields of a player's two steps (the believed and the real one) open on their own.
const getPickerScope = ({ player, role, isReal }) => (isReal ? `${player.id}:${role.id}` : player.id);

/** Which of a covered player's two steps this is, for the one-line lists. */
export function getStepNote({ realRole, isReal }) {
  return isReal ? "真实行动" : isPretendAbility(realRole) ? "装样子" : "";
}

/** What the storyteller has to keep apart on a covered player's step, "" for anybody else. */
export function getStepHint({ role, realRole, isReal, believedRole }) {
  if (isReal) {
    return believedRole
      ? `真实行动：他以为自己是${believedRole.name}。除非能力写明他会得知，别让他看到「${role.name}」。`
      : "";
  }
  if (!realRole) return "";
  return isPretendAbility(realRole)
    ? `装样子：他其实是${realRole.name}，没有这个能力。照常叫醒他，告知的内容可以是假的。`
    : `他其实是${realRole.name}，但也有这个能力，照常处理。`;
}

/** The role of a step; of a step for several fabled roles, all of them (the first few, if a game has a great many). */
function getStepName({ role, fabled = [] }) {
  const names = fabled.map((item) => item.role.name);
  return names.length > 5 ? `${names.slice(0, 4).join("、")}等 ${names.length} 个` : names.join("、") || role.name;
}

const getStepLabel = (item) => {
  const note = getStepNote(item);
  return `${item.player ? `${item.player.seat}号 ` : ""}${getStepName(item)}${note ? `（${note}）` : ""}`;
};

const getStepReminder = ({ role, useFirstNightAction, firstReminder, otherReminder }) =>
  (useFirstNightAction && firstReminder) || otherReminder || role.ability || "按角色能力处理。";

export function renderNightRecord(item, game, { draft, abilityData, roleInfo, form } = buildNightRecord(item, game)) {
  if (!form.rows.length) {
    return "";
  }

  const renderRowExtra = createTruthRowRenderer({
    abilityData,
    sourceRole: item.role,
    source: draft,
    game,
    resolveRole: (name) => getRoleByLooseName(name, game),
    rows: getRoleInfoRows(roleInfo),
    getEntries: (row) => {
      const record = findRoleInfoRecord(roleInfo, row.phaseType, row.phaseNumber);
      return {
        target: record?.targetEntries?.[row.entryIndex] || {},
        result: record?.resultEntries?.[row.entryIndex] || {},
      };
    },
  });
  return `
    <div class="story-night-record-grid">
      ${renderRoleInfoForm(form, {
        game,
        maxSeat: getGameSeatCount(game),
        hint: "玩家选择 / 给出的信息",
        playerId: item.player.id,
        pickerScope: getPickerScope(item),
        className: "story-night-record-section",
        renderRowExtra,
      })}
    </div>
  `;
}

function getGameSeatCount(game) {
  return clampNumber(getMaxSeatNumber(game) || 15, 1, 25);
}

function formatToldValue(field, value) {
  const text = String(value).trim();
  if (field.type === "team") {
    return { good: "善良", evil: "邪恶" }[text] || text;
  }
  if (field.type === "character_type") {
    return typeLabels[text] || text;
  }
  return ["boolean", "choice", "status"].includes(field.type) ? getChoiceLabel(text) : text;
}

const isFilled = (cell) => !isBlank(cell.value);
const getResultCells = (row) => row.cells.filter((cell) => cell.section === "result");
const getExclusiveOn = (cells) => cells.find((cell) => isExclusiveField(cell.field) && isExclusiveValueOn(cell.value));

/**
 * What the player is told of the recorded result, as it is held up to them: "2号、8号 / 共情者", "1", "是".
 * Only fields the role data marks `told: true`: the storyteller also records what the player never learns
 * (驱魔人: whether the demon was chosen). Nothing until every one of them is filled, because half an answer
 * gives away the other half (one seat with its role). Seats and roles are put in an order of their own, or
 * the first one, usually the true one, would stand out. Seats and roles speak for themselves; any other
 * answer is named once there is more than one of them.
 *
 * A field with `toldAs` (空中飞人: one player of each type) is told together with what it is, on a line of its
 * own: 「镇民：3号」. An empty one that is not required (no outsider may be in play) is left out and does not hold
 * back the others.
 */
export function formatToldMessage(form) {
  const texts = [];
  for (const row of form.rows) {
    const cells = getResultCells(row).filter((cell) => cell.field.told === true);
    const none = getExclusiveOn(cells);
    if (none) {
      texts.push(none.field.label);
      continue;
    }

    const learnt = cells.filter((cell) => !isExclusiveField(cell.field));
    if (!learnt.some(isFilled)) {
      continue;
    }
    // Next to a required answer an optional one can wait (值夜者: who died every night, how he died once per game).
    const required = learnt.filter((cell) => cell.field.required);
    if (!(required.length ? required : learnt.filter((cell) => !cell.field.toldAs)).every(isFilled)) {
      return "";
    }

    const labelled = learnt.filter((cell) => isFilled(cell) && cell.field.toldAs);
    const pick = (test) => learnt.filter((cell) => isFilled(cell) && !cell.field.toldAs && test(cell.field));
    const seats = pick(isSeatField).map((cell) => String(cell.value).trim())
      .sort((left, right) => Number(left) - Number(right)).map((seat) => `${seat}号`).join("、");
    const roles = pick((field) => field.type === "role").map((cell) => String(cell.value).trim())
      .sort((left, right) => left.localeCompare(right, "zh-Hans-CN")).join("、");
    const answers = pick((field) => !isSeatField(field) && field.type !== "role");
    const named = answers.length > 1 || (answers.length && roles);
    texts.push([
      ...labelled.map(({ field, value }) =>
        `${field.toldAs}：${isSeatField(field) ? `${String(value).trim()}号` : formatToldValue(field, value)}`),
      seats,
      roles,
      ...answers.map(({ field, value }) => `${named ? `${field.label}：` : ""}${formatToldValue(field, value)}`),
    ].filter(Boolean).join("\n"));
  }
  return texts.join("\n");
}

/**
 * Whether the ability of a confirmed step may have told nothing tonight: one used once per game, or one that after
 * its first night only acts now and then (conditional, or `variable`: 赏金猎人 when his player died). A target says
 * that it was used, except for a `variable` one, whose target may be a guess that was wrong (画家).
 */
function mayTellNothing({ role, newRoleFirstNight }, game, cells) {
  const { usagePattern, activationMode, phaseTiming, eventTiming } = role.abilityData?.abilityMeta || {};
  const isFirstNight = (Number(game.phaseNumber) <= 1 || newRoleFirstNight) && phaseTiming !== "each_night_star";
  const isVariable = usagePattern === "variable";
  const isOccasional = !isFirstNight && eventTiming !== "on_death" && (isVariable || activationMode === "conditional");
  return (usagePattern === "once_per_game" || isOccasional) &&
    !cells.some((cell) => isFilled(cell) && (cell.section === "result" || !isVariable));
}

/**
 * Whether an ability set off by the player's own death (守鸦人) has nothing to record tonight. A dead player keeps the
 * step, but the ability works once: it was recorded on an earlier night, or the player was executed and only a death
 * at night counts (贤者: 「如果恶魔杀死了你」; not 秉笔, who also learns something after a death by day). Not so for
 * somebody who came back to life and has died again tonight.
 */
function isDeathAbilityOver({ player, role }, game, roleInfo) {
  const { eventTiming, usagePattern } = role.abilityData?.abilityMeta || {};
  if (eventTiming !== "on_death" || usagePattern !== "once") {
    return false;
  }
  const ability = String(role.ability || "");
  const isNightOnly = /你(?:首次)?(?:在夜晚死亡|被恶魔杀死)|恶魔杀死了你/.test(ability) && !/在白天死亡/.test(ability);
  const { phaseType, phaseNumber } = player.death || {};
  if (player.status !== "executed" && phaseType === "night" && Number(phaseNumber) === Number(game.phaseNumber)) return false;
  return (player.status === "executed" && isNightOnly) || (roleInfo?.records || []).some((record) =>
    recordHasData(record) && record.phaseNumber && Number(record.phaseNumber) < Number(game.phaseNumber));
}

/** What the record of a confirmed step still lacks in its result: "none", "part" or "". */
function getResultGap(item, game, form) {
  if (mayTellNothing(item, game, form.rows.flatMap((row) => row.cells))) {
    return "";
  }
  const rows = form.rows.filter((row) => getResultCells(row).length);
  const started = rows.filter((row) => row.cells.some(isFilled));
  const isShort = (row) => {
    const cells = getResultCells(row);
    const others = cells.filter((cell) => !isExclusiveField(cell.field));
    // "Or there is none" stands for the other fields, so they are only optional in the schema. Where one of them
    // is required all the same (巫师学徒: one to four character types), the optional ones can stay empty.
    const either = others.length < cells.length && !others.some((cell) => cell.field.required);
    return !getExclusiveOn(cells) && others.some((cell) => !isFilled(cell) && (cell.field.required || either));
  };
  if (!(started.length ? started : rows.slice(0, 1)).some(isShort)) {
    return "";
  }
  return rows.some((row) => getResultCells(row).some(isFilled)) ? "part" : "none";
}

function getToldMessage(item, game, step) {
  if (item?.info) return getInfoMessage(item, step);
  return item?.player ? formatToldMessage(buildNightRecord(item, game).form) : "";
}

/**
 * Tonight's roles as the steps of the guide: fabled roles that stand together are one step (`fabled`), kept under the
 * first of them. A night that ended before the guide had steps for them, or for 爪牙信息, stays as it was, ended.
 */
function getGuideSteps(game, items) {
  const { finished, steps = {} } = game.storyteller?.nights?.[game.phaseNumber] || {};
  const result = [];
  for (const item of items) {
    const last = result[result.length - 1];
    if (item.fabledGroup === undefined) result.push(item);
    else if (last?.fabledGroup === item.fabledGroup) last.fabled.push(item);
    else result.push({ ...item, fabled: [item] });
  }
  return withEvilInfo(game, result).filter((item) => !(item.fabled || item.info) || !finished || steps[getStepKey(item)]);
}

/**
 * The steps of tonight that ask for nothing, as a Map of step key to the reason: whoever they belong to does not act
 * (dormantReason), or only once and that is over. They stay in the list, but the guide does not stop at them and they do
 * not count as left. One with something recorded on it, or confirmed, is not among them: it is to be looked at again. Nor
 * is that of somebody killed tonight by their own step or a later one, who had yet to act. Worked out anew each time, so
 * it follows the grimoire: 守鸦人 killed tonight has his step again.
 */
function getRestingSteps(items, keys, steps = {}, game) {
  return new Map(items.flatMap((item, index) => {
    const step = steps[keys[index]] || {};
    if (!item.player || step.status === "done" || !isBlank(step.message) || !isBlank(step.target)) return [];
    const { roleInfo } = buildNightRecord(item, game);
    const reason = item.dormantReason || (isDeathAbilityOver(item, game, roleInfo) ? "已死亡" : "");
    if (!reason || recordHasData(findRoleInfoRecord(roleInfo, game.phaseType, Number(game.phaseNumber)))) return [];
    return diedAfterwards(item, index, keys, game, { orByIt: true }) ? [] : [[keys[index], reason]];
  }));
}

// A step that asks for nothing and was opened from the list all the same: it stays open. Not kept with the game: the
// place in the night that older games have on such a step was given to it by the guide.
let openedRest = "";
const getRestId = (game, key) => JSON.stringify([game.id, game.phaseNumber, key]);

/**
 * How far the night has got. `walked`: every step is confirmed or skipped, and none opened again since, so the guide shows
 * the way to the day. `resting`: the steps that ask for nothing (getRestingSteps), `opened` the one of them to show anyway.
 */
export function nightProgress(items, saved = {}, { resting = new Map(), opened = "" } = {}) {
  const keys = items.map(getStepKey);
  const steps = saved.steps || {};
  const active = keys.filter((key) => !resting.has(key));
  const pending = active.filter((key) => steps[key]?.status !== "done");
  const isPlaced = keys.includes(saved.cursor) && (!resting.has(saved.cursor) || saved.cursor === opened);
  const walked = active.every((key) => steps[key]?.status) && Boolean(saved.finished || !isPlaced);
  // Without a place to stand it opens the first step nobody has looked at, before one that was skipped.
  const current = isPlaced ? saved.cursor : getNextStep(keys, steps, -1, resting) || pending[0];
  return { keys, active, pending, current, index: keys.indexOf(current), walked };
}

/** Tonight as the guide goes through it: its steps with what is kept of them, and how far it has got. */
function readNight(game, nightRoles = getNightOrderRoles(game)) {
  const items = getGuideSteps(game, nightRoles);
  const saved = game.storyteller?.nights?.[game.phaseNumber] || {};
  const resting = getRestingSteps(items, items.map(getStepKey), saved.steps, game);
  const opened = [...resting.keys()].find((key) => getRestId(game, key) === openedRest) || "";
  return { items, saved, resting, ...nightProgress(items, saved, { resting, opened }) };
}

/** Whether there is anything for the guide to walk through: roles have been given out. */
const hasGuide = (items) => items.some((item) => item.player || item.fabled || item.info);

export const hasNightGuide = (game) =>
  game.phaseType === "night" && !game.endedAt && hasGuide(getGuideSteps(game, getNightOrderRoles(game)));

// The step after a confirmed or skipped one: the next that still waits, wherever it is.
function getNextStep(keys, steps, index, resting) {
  const waits = (key) => !steps[key]?.status && !resting.has(key);
  return keys.find((key, position) => position > index && waits(key)) || keys.find(waits) || "";
}

// The step whose first empty seat has been opened, so closing the seats by hand keeps them closed.
let openedStep = "";
onNotesSpaceChange(() => { openedStep = openedRest = ""; });

/** Opens the seats of the first empty seat field on the next render (a suggestion has filled some of them). */
export function openNextGuideSeat() {
  openedStep = "";
}

function openFirstEmptySeat(stepId, form, scope) {
  if (openedStep === stepId) {
    return;
  }
  openedStep = stepId;
  for (const row of form.rows) {
    const disabled = getExclusiveDisabledKeys(row.cells);
    // A role that comes in tonight: the reminder is about its first night, so that part goes first.
    const isEntry = row.cells.some(({ field }) => field.nightScope === "first");
    const cell = row.cells.find(({ section, field, value }) =>
      isSeatField(field) && isBlank(value) && !(isEntry && field.nightScope === "later") && !disabled.has(`${section}:${field.key}`));
    if (cell) {
      setOpenSeatPickerKey(getSeatPickerKey(scope, cell.section, row.entryIndex, cell.field.key, row));
      return;
    }
  }
  setOpenSeatPickerKey("");
}

const guideButton = (action, label, { key = "", className = "secondary-link", note = "" } = {}) =>
  `<button type="button" class="${className}" data-notes-action="guide-${action}" data-step="${escapeHtml(key)}">${escapeHtml(label)}${note ? `<small>${escapeHtml(note)}</small>` : ""}</button>`;

// A step's own line: what it is about in large letters, then what tells it from any other night.
const renderStepTitle = (title, badges = [], { name = "" } = {}) => `
  <div class="story-guide-title">
    <h2>${escapeHtml(title)}</h2>
    ${name ? `<span>${escapeHtml(name)}</span>` : ""}
    ${badges.filter(Boolean).map((badge) => `<em class="story-night-dormant">${escapeHtml(badge)}</em>`).join("")}
  </div>
`;
const statusLabels = { done: "已确认", skip: "已跳过" };

// A target in words: abilities without target fields, and what an older game has written there.
function renderWrittenTarget(item, game, target, hasForm) {
  const input = `<input data-target-seat value="${escapeHtml(target)}" placeholder="座位号或名称" autocomplete="off">`;
  if (hasForm) {
    return `<label class="story-guide-field"><span>早先手写的行动目标（没有写进技能记录）</span>${input}</label>`;
  }

  const field = { key: "target", type: "seat", label: "行动目标" };
  const key = getSeatPickerKey(getPickerScope(item), "guide", 0, field.key, getGamePhase(game));
  const isOpen = key === getOpenSeatPickerKey();
  return `
    <div class="story-guide-field">
      <label><span>行动目标（没有就留空）</span>${input}</label>
      <button type="button" class="secondary-link" data-notes-action="toggle-seat-picker" data-seat-picker-key="${escapeHtml(isOpen ? "" : key)}" aria-expanded="${isOpen}">${isOpen ? "收起座位" : "点选座位"}</button>
      ${
        isOpen
          ? renderSeatPicker({
              field,
              currentValue: target,
              sharedData: "data-target-seat",
              key,
              nextKey: key,
              game,
              maxSeat: getGameSeatCount(game),
              ownerSeat: Number(item.player.seat) || 0,
              multiple: true,
            })
          : ""
      }
    </div>
  `;
}

// On a phone a line of the field holds about twelve characters.
const getMessageRows = (text) => Math.min(text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 12)), 0), 4);

/** What 发到他手机 has to know about a step; `text` is what stands in 实际告知. */
const describeForPhone = (item, step, told, text) => ({
  item, text, reminder: item.info ? "" : getStepReminder(item), isRewritten: text !== told,
  isChanged: Boolean(item.info && describeInfoChange(item, step)),
});

function renderMessageBox(game, item, step, told, placeholder, shown = told) {
  const { message } = step;
  const rewritten = !isBlank(message);
  const differs = rewritten && !isBlank(told) && message !== told;
  const text = rewritten ? message : shown;
  return `
    <div class="story-guide-message">
      <label class="story-guide-field">
        <span>实际告知（大字展示这段文字）${differs ? " · 已手改" : ""}</span>
        <textarea rows="${getMessageRows(text)}" placeholder="${placeholder}" data-message-text>${escapeHtml(text)}</textarea>
      </label>
      ${guideButton("show", "大字展示")}
      ${renderPhoneLine(game, describeForPhone(item, step, told, text))}
      ${differs ? guideButton("auto", `改回按记录：${told.replace(/\n/g, " ")}`) : ""}
    </div>
  `;
}

function renderToldMessage(game, item, form, step, told) {
  const results = form.sections.filter((section) => section.key === "result").flatMap((section) => section.fields);
  const body = renderMessageBox(game, item, step, told, results.some((field) => field.told === true) ? "上面填齐后自动带出" : "写下要给玩家看的话");
  // Nothing to tell for an ability that only picks a target, or whose result the player never learns:
  // folded away unless something was written. Undecided fields leave it open, for the storyteller to write.
  return !form.rows.length || results.some((field) => field.told !== false)
    ? body
    : `<details class="story-guide-fold" data-details-key="${escapeHtml(`story-night:message:${item.player.id}:${item.role.id}`)}"${isBlank(step.message) ? "" : " open"}>
        <summary>告知玩家（可选）</summary>
        ${body}
      </details>`;
}

// 爪牙信息, 恶魔信息. The bluffs are the storyteller's own three (恶魔伪装 in the grimoire), to be filled in here as well.
function renderInfoStep(item, game, step) {
  const { role, info } = item;
  const change = describeInfoChange({ info }, step);
  const shown = getInfoMessage({ info }, step);
  const canRedo = change && !info.isGone && (isBlank(step.message) ? shown : step.message) !== info.message;
  const placeholder = info.hasBluffs && !info.isUndecided ? "填齐三个伪装后自动带出" : "写下要给玩家看的话";
  return `
    ${renderStepTitle(role.name, [statusLabels[step.status]])}
    <p class="story-guide-reminder">${escapeHtml(info.reminder)}</p>
    ${change ? `<p class="story-step-hint">${escapeHtml(change)}</p>` : ""}
    ${canRedo ? guideButton("auto", "按现在的魔典重新告知") : ""}
    ${info.notes.map((note) => `<p class="story-step-hint">${escapeHtml(note)}</p>`).join("")}
    ${info.hasBluffs
      ? `<div class="story-guide-field">
          <span>恶魔伪装</span>
          <div class="story-guide-bluffs">
            ${[0, 1, 2].map((slot) => `<input list="roleNameList" data-storyteller-bluff="${slot}" value="${escapeHtml(game.storyteller?.bluffs?.[slot] || "")}" placeholder="伪装 ${slot + 1}" aria-label="恶魔伪装 ${slot + 1}" autocomplete="off">`).join("")}
          </div>
          <p class="story-guide-note" data-bluff-note>${escapeHtml(describeBluffs(game))}</p>
        </div>`
      : ""}
    ${renderMessageBox(game, item, step, change ? "" : info.message, placeholder, shown)}
  `;
}

// Several fabled roles on one screen are mostly either-or, and none of them may apply: 跳过 is an answer too.
function renderFabledStep(item, step) {
  const { fabled } = item;
  const isGroup = fabled.length > 1;
  return `
    ${renderStepTitle(getStepName(item), [statusLabels[step.status]], { name: "传奇角色" })}
    ${isGroup ? `<p class="story-step-hint">只处理今晚用得上的，都用不上就跳过。</p>` : ""}
    ${fabled
      .map((entry) => `<p class="story-guide-reminder story-guide-reminder--fabled">${isGroup ? `<strong>${escapeHtml(entry.role.name)}</strong>` : ""}${escapeHtml(getStepReminder(entry))}</p>`)
      .join("")}
  `;
}

const getNightForms = (items, game) => items.map((item) => (item.player ? buildNightRecord(item, game).form : null));

// What there is no button for. A role that poisons or intoxicates, but whose data does not say whom and how long; and
// a death that nobody is to know of: marked, the public screen would show it.
function renderMarkHint({ role, realRole }) {
  if (realRole && isPretendAbility(realRole)) return "";
  return [
    isMarkedByHand(role) ? "他的能力会让人中毒或醉酒：谁、多久，请在魔典里手动标记，到期也要手动恢复。" : "",
    // 解谜大师: known to be somebody drunk for good, only not who.
    isMarkedByHand(role) && !hasUnknownMalfunction(role) ? "他自己醉酒或中毒时，受影响的玩家暂时恢复，他好了再标回来：这也要手动改。" : "",
    isHiddenDeath(role) ? "死者会被当作存活：不要在魔典标死亡，公共屏幕会显示出来，请自己记下。" : "",
  ].filter(Boolean).map((text) => `<p class="story-guide-note">${text}</p>`).join("");
}

function renderStep(item, game, step, markRows, restingReason) {
  if (item.fabled) {
    openedStep = "";
    return renderFabledStep(item, step);
  }
  if (item.info) {
    openedStep = "";
    return renderInfoStep(item, game, step);
  }
  const record = buildNightRecord(item, game);
  const { form } = record;
  const { player, role } = item;
  const dormantReason = item.dormantReason || restingReason;
  if (step.status || dormantReason) {
    openedStep = "";
  } else {
    openFirstEmptySeat(JSON.stringify([game.id, game.phaseNumber, player.id, role.id]), form, getPickerScope(item));
  }
  // The form's rows are all of this night: only a label that says more (a second entry, a rule) is worth a line.
  const nightLabel = getRoleInfoPhaseRowLabel(game.phaseType, Number(game.phaseNumber), 0, record.abilityData);
  form.rows.forEach((row) => {
    if (row.label === nightLabel) row.label = "";
  });
  const badges = [
    dormantReason,
    { poisoned: "中毒", drunk: "醉酒" }[player.condition],
    getStepNote(item),
    item.newRoleFirstNight ? "新入场" : "",
    statusLabels[step.status],
  ];
  return `
    ${renderStepTitle(`${player.seat} 号${role.name}`, badges, { name: player.name })}
    ${getStepHint(item) ? `<p class="story-step-hint">${escapeHtml(getStepHint(item))}</p>` : ""}
    <p class="story-guide-reminder">${escapeHtml(getStepReminder(item))}</p>
    ${renderNightRecord(item, game, record)}
    ${!form.rows.length || !isBlank(step.target) ? renderWrittenTarget(item, game, step.target || "", form.rows.length > 0) : ""}
    ${renderMarkRows(markRows)}
    ${renderSelfKill(item, game)}
    ${renderMarkHint(item)}
    ${renderToldMessage(game, item, form, step, formatToldMessage(form))}
  `;
}

// What a confirmed step chose and nobody has marked yet can be marked here, without going back to the step.
function renderWalked(saved, game, items, keys, markRows) {
  const open = markRows.flatMap((rows, index) => saved.steps?.[keys[index]]?.status !== "done" ? [] : rows
    .filter((row) => row.isOpen)
    .map((row) => ({ ...row, note: [getStepLabel(items[index]), row.note].filter(Boolean).join("：") })));
  const succession = items.map((item) => (item.player ? renderSelfKill(item, game, { isOpenOnly: true }) : "")).join("");
  const { ended, begun } = describePhaseMarks(game);
  return `
    ${renderStepTitle(saved.finished ? "本夜已结束" : "本夜步骤都处理完了")}
    ${open.length ? `<p class="story-step-hint">这些和魔典对不上：</p>${renderMarkRows(open)}` : ""}
    ${succession}
    ${ended ? `<p class="story-step-hint">天亮时恢复：${escapeHtml(ended)}</p>` : ""}
    ${begun ? `<p class="story-step-hint">天亮时重新生效：${escapeHtml(begun)}</p>` : ""}
    <p class="story-guide-reminder">天亮前核对状态到期和特殊规则，手动更新标记。</p>
  `;
}

function formatStepRecord(item, game, step) {
  if (item.info) return formatInfoRecord(item, step);
  if (!item.player) return "传奇角色";
  const { form, abilityData, roleInfo } = buildNightRecord(item, game);
  const record = findRoleInfoRecord(roleInfo, game.phaseType, Number(game.phaseNumber));
  const texts = form.rows.map((row) => {
    const { targetText, resultText } = formatRoleInfoRowTexts(
      record?.targetEntries?.[row.entryIndex] || {}, record?.resultEntries?.[row.entryIndex] || {}, abilityData);
    return formatRoleInfoPairText(targetText, resultText);
  });
  return texts.filter(Boolean).join("；") || [step.target, step.message].filter((text) => !isBlank(text)).join("→");
}

// 天亮前核对. Confirming a step takes one tap, so one confirmed without the target or the result it asks for
// is pointed out. What was only written in words (in games from before the two were joined) counts too.
function reviewNight(items, keys, steps = {}, game, markRows, resting) {
  const checked = items.map((entry, index) => {
    if (resting.has(keys[index])) return { ...entry, isResting: true };
    const item = entry.player && entry.dormantReason && diedAfterwards(entry, index, keys, game, { orByIt: true }) ? { ...entry, dormantReason: "" } : entry;
    const note = getStepNote(item);
    const step = steps[keys[index]] || {};
    if (item.info) {
      return {
        ...item,
        missingResult: isBlank(formatInfoRecord(item, step)) ? "part" : "",
        problems: [
          ...getInfoProblems(item, step),
          ...(item.info.hasBluffs ? getBluffProblems(game) : []),
        ],
      };
    }
    if (!item.player || item.dormantReason) return { ...item, note, name: getStepName(item) };
    const { form, roleInfo } = buildNightRecord(item, game);
    if (isDeathAbilityOver(item, game, roleInfo)) return { ...item, note };
    const targets = form.rows.flatMap((row) => row.cells).filter((cell) => cell.section === "target" && cell.field.required !== false);
    const gap = getResultGap(item, game, form);
    return {
      ...item,
      note,
      missingTarget: isBlank(step.target) && targets.length > 0 && !targets.some(isFilled),
      missingResult: gap === "none" && !isBlank(step.message) ? "" : gap,
      missingMark: describeOpenMarks(markRows[index], game),
      problems: [describeOpenSuccession(item, game)].filter(Boolean),
    };
  });
  return nightReview(checked, keys, steps);
}

export function renderGuide(game, nightRoles) {
  if (game.phaseType !== "night") return "";
  const { items, saved, resting, keys, active, pending, current, index, walked } = readNight(game, nightRoles);
  if (!hasGuide(items)) return "";
  const item = walked ? null : items[index];
  const affected = game.players
    .filter((player) => ["drunk", "poisoned"].includes(player.condition))
    .map((player) => `${player.seat}号${player.condition === "drunk" ? "醉酒" : "中毒"}`);
  const markRows = getMarkRows(items, keys, getNightForms(items, game), game);
  // Once every step is done, what is not marked is asked above the review, with its buttons.
  const review = reviewNight(items, keys, saved.steps, game, walked ? keys.map(() => []) : markRows, resting);
  const dayLabel = formatPhaseLabel("day", game.phaseNumber);
  const following = walked ? "" : getNextStep(keys, { ...saved.steps, [current]: { status: "done" } }, index, resting);
  const previous = active.filter((key) => walked || keys.indexOf(key) < index).pop();
  const reviewButtons = `
    <div class="story-guide-jumps">
      ${review.map((entry) => guideButton("jump", entry.label, { key: entry.key })).join("") || "<span>未发现待核对项</span>"}
    </div>
  `;
  const steps = `
    <div class="story-guide-steps">
      ${keys
        .map((key, position) => {
          const step = saved.steps?.[key] || {};
          const dormantReason = items[position].dormantReason || resting.get(key);
          const label = { done: "✓", skip: "已跳过" }[step.status] || (resting.has(key) ? "不用处理" : "待办");
          return `<button type="button" class="story-guide-step${dormantReason ? " is-dormant" : ""}${item && key === current ? " is-current" : ""}" data-type="${escapeHtml(items[position].role.type || "")}" data-notes-action="guide-jump" data-step="${escapeHtml(key)}"${item && key === current ? ' aria-current="step"' : ""}>
            <b>${position + 1}</b>
            <strong>${escapeHtml(getStepLabel(items[position]))}</strong>
            <span>${escapeHtml(formatStepRecord(items[position], game, step) || dormantReason)}</span>
            <small>${escapeHtml(label)}</small>
          </button>`;
        })
        .join("")}
    </div>
  `;
  return `<div class="story-night-detail story-guide" data-guide data-step="${escapeHtml(item ? current : "")}" data-player-id="${escapeHtml(item?.player?.id || "")}" data-role-id="${escapeHtml(item?.role.id || "")}">
    <div class="story-guide-head">
      <strong>${walked ? `夜间向导，共 ${keys.length} 步` : `第 ${index + 1} 步，共 ${keys.length} 步`}</strong>
      ${isSeatEditorBeside() ? "" : renderHideButton()}
      <span>已确认 ${active.length - pending.length}/${active.length}${saved.finished && walked ? "，已结束" : ""}；醉毒：${escapeHtml(affected.join("、") || "无")}</span>
    </div>
    <div class="story-guide-body">
      ${item ? renderStep(item, game, saved.steps?.[current] || {}, markRows[index], resting.get(current)) : renderWalked(saved, game, items, keys, markRows)}
      ${walked ? reviewButtons + steps : ""}
    </div>
    <div class="story-guide-actions">
      ${previous ? guideButton("jump", "上一步", { key: previous }) : ""}
      ${
        walked
          ? guideButton("finish", `天亮，进入${dayLabel}`, { className: "primary-link" })
          : `${guideButton("skip", "跳过")}${guideButton("done", "确认继续", { className: "primary-link", note: following ? `下一步 ${getStepLabel(items[keys.indexOf(following)])}` : "" })}`
      }
    </div>
    ${
      walked
        ? ""
        : `<details class="story-fold story-guide-fold" data-details-key="story-night:steps" open>
            <summary><strong>全部步骤</strong><span>共 ${keys.length} 步${resting.size ? `，${resting.size} 步今晚不用处理` : ""}</span></summary>
            ${steps}
          </details>`
    }
    ${
      walked
        ? ""
        : `<details class="story-fold story-guide-fold" data-details-key="story-night:review">
            <summary><strong>天亮前核对</strong><span>${pending.length} 项待复核</span></summary>
            <p>点击返回对应步骤。检查提示仅供裁定，特殊能力和状态到期请手动核实。</p>
            ${reviewButtons}
            ${guideButton("finish", `提前天亮，进入${dayLabel}`)}
          </details>`
    }
  </div>`;
}

// Which of the guide's own two fields this is; the ability fields next to them save as they do elsewhere.
export function getGuideField(target) {
  if (target.matches?.("[data-target-seat]")) return "target";
  return target.matches?.("[data-message-text]") ? "message" : "";
}

// Typing in the guide's two fields is kept at once, without a re-render: tapping anything else on the
// page draws the guide again from what is stored. The step is the one the fields were drawn for.
export function updateNightGuideDraft(game, target) {
  const field = getGuideField(target);
  const key = field && target.closest("[data-guide]")?.dataset.step;
  if (!key || game?.phaseType !== "night" || !game.storyteller) return "";
  const nights = game.storyteller.nights ||= {};
  const saved = nights[game.phaseNumber] ||= { steps: {} };
  (saved.steps[key] ||= {})[field] = target.value;
  saved.cursor = key;
  return key;
}

/** Typing in an ability field redraws nothing, so 实际告知 follows it here (unless rewritten by hand). */
export function refreshToldMessage(game, target) {
  const root = target.closest?.("[data-guide]");
  const field = root?.querySelector?.("[data-message-text]");
  const items = field && game?.phaseType === "night" ? getGuideSteps(game, getNightOrderRoles(game)) : [];
  const item = items[nightProgress(items).keys.indexOf(root?.dataset.step)];
  const bluffNote = root?.querySelector?.("[data-bluff-note]");
  if (bluffNote) bluffNote.textContent = describeBluffs(game);
  const step = game?.storyteller?.nights?.[game.phaseNumber]?.steps?.[root?.dataset.step];
  if (item && isBlank(step?.message)) {
    field.value = getToldMessage(item, game, step);
    field.rows = getMessageRows(field.value);
  }
}

// 大字展示: the message alone on the screen, held up to the player without a word.
function showToldMessage(message) {
  const screen = document.createElement("dialog");
  screen.className = "story-message";
  const text = document.createElement("p");
  text.textContent = message;
  const actions = document.createElement("div");
  const addButton = (label, className, onclick) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    // The second tap of a double tap on 大字展示 must not answer for the player.
    button.onclick = () => { if (!isScreenSettling()) onclick(); };
    actions.append(button);
  };
  // Taken out at once: `close` comes a moment later, when the next step may already show its own screen.
  const leave = () => {
    screen.close();
    screen.remove();
    markScreenChange();
  };
  addButton("返回说书人", "secondary-link", leave);
  addButton("已告知，下一步", "primary-link", () => {
    screen.close();
    screen.remove();
    document.querySelector('[data-guide] [data-notes-action="guide-done"]')?.click();
  });
  screen.append(text, actions);
  screen.onclose = () => screen.remove();
  document.body.append(screen);
  screen.showModal();
  markScreenChange();
}

/**
 * The end of the night, for 天亮 and 提前天亮 of the guide and the + of the header: lists what is left to look at and asks,
 * then marks what was left as skipped. Returns whether the game may go on to the day; the caller takes it there. The guide
 * always asks (`alwaysAsks`), as state that runs out is to be checked by hand; the + only when something is left. Under the
 * shield nothing of the grimoire is said, only how much is left.
 */
export function finishNight(game, { alwaysAsks = false } = {}) {
  if (game?.mode !== "storyteller" || game.phaseType !== "night" || game.endedAt || !game.storyteller) return true;
  const { items, saved, resting, keys, pending } = readNight(game);
  if (!hasGuide(items)) return true;
  const steps = saved.steps || {};
  const review = reviewNight(items, keys, steps, game, getMarkRows(items, keys, getNightForms(items, game), game), resting);
  if (alwaysAsks || review.length) {
    const next = `结束本夜并进入${formatPhaseLabel("day", game.phaseNumber)}？`;
    const question = isStoryShielded(game)
      ? `夜间向导还有 ${review.length} 步没处理或没核对。${next}`
      : [...review.map((entry) => entry.label), `已核对状态到期，${next}`].join("\n");
    if (!window.confirm(question)) return false;
  }
  for (const key of pending) (steps[key] ||= {}).status = "skip";
  saved.steps = steps;
  settleEvilInfo(game, items, saved, -1);
  saved.finished = true;
  saved.cursor = "";
  (game.storyteller.nights ||= {})[game.phaseNumber] = saved;
  return true;
}

/**
 * A button of the guide. Returns "step" when the guide has to be drawn again, "dawn" when the night is over
 * and the game goes on to the day, "" when nothing changed.
 */
export function runNightGuide(game, action, button) {
  const root = button.closest("[data-guide]");
  if (!root || game?.phaseType !== "night" || !game.storyteller || isStoryShielded(game)) return "";
  if (action === "guide-show") {
    const message = root.querySelector("[data-message-text]")?.value || "";
    if (isBlank(message)) window.alert("请先填写实际告知内容。");
    else showToldMessage(message);
    return "";
  }

  if (action.startsWith("guide-phone")) {
    const { items, keys, saved } = readNight(game);
    const item = items[keys.indexOf(root.dataset.step)];
    const step = saved.steps?.[root.dataset.step] || {};
    const message = root.querySelector("[data-message-text]")?.value || "";
    if (!item) return "";
    if (action === "guide-phone" && isBlank(message)) window.alert("请先填写实际告知内容。");
    else usePhone(game, { "guide-phone-recall": "recall", "guide-phone-drop": "drop" }[action] || "send", describeForPhone(item, step, getToldMessage(item, game, step), message));
    return "";
  }

  if (action === "guide-finish") return finishNight(game, { alwaysAsks: true }) ? "dawn" : "";

  const { items, saved, resting, keys } = readNight(game);
  const steps = saved.steps || {};
  // Whatever is done to a step, or opened from the list, stays on the screen; the way on goes past those that rest.
  openedRest = getRestId(game, action === "guide-jump" ? button.dataset.step : root.dataset.step);
  if (action === "guide-mark") {
    const row = findMarkRow(getMarkRows(items, keys, getNightForms(items, game), game).flat(), button);
    if (!row) return "";
    settleEvilInfo(game, items, saved, keys.indexOf(root.dataset.step));
    applyMark(game, row, button.dataset.mark);
    // Someone's death may bring in a step before this one (守鸦人): the guide stays where it is.
    if (root.dataset.step) (game.storyteller.nights ||= {})[game.phaseNumber] = { ...saved, steps, cursor: root.dataset.step };
    return "step";
  }
  if (action === "guide-succeed") {
    settleEvilInfo(game, items, saved, keys.indexOf(root.dataset.step));
    if (!chooseSuccessor(game, items, button)) return "";
    if (root.dataset.step) (game.storyteller.nights ||= {})[game.phaseNumber] = { ...saved, steps, cursor: root.dataset.step };
    return "step";
  }

  // The step the buttons were drawn for; the typed fields have been saved as they were typed.
  const drawn = keys.indexOf(root.dataset.step);
  const status = { "guide-done": "done", "guide-skip": "skip" }[action];
  // 跳过 on a step that asks for nothing says nothing of it: should 守鸦人 die later tonight, it still has to be done.
  if (drawn >= 0 && (status || action === "guide-auto") && !(status === "skip" && resting.has(keys[drawn]))) {
    const step = steps[keys[drawn]] ||= {};
    if (items[drawn].info) {
      if (status === "done") confirmInfo(items[drawn], step);
      else reopenInfo(step, action === "guide-auto");
    } else if (action === "guide-auto" || isBlank(step.message) || step.message === getToldMessage(items[drawn], game)) {
      delete step.message;
    }
    if (status) step.status = status;
  }
  saved.steps = steps;
  settleEvilInfo(game, items, saved, status ? drawn : -1);
  saved.finished = false;
  saved.cursor = status
    ? getNextStep(keys, steps, drawn, resting)
    : action === "guide-jump" ? button.dataset.step : action === "guide-auto" ? root.dataset.step : "";
  (game.storyteller.nights ||= {})[game.phaseNumber] = saved;
  return "step";
}

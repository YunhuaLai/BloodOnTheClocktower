import { renderConversations } from "./notes-conversations.js";
import { renderClaims } from "./notes-claim-history.js";
import { renderFacts } from "./notes-fact-controls.js";
import { renderIconButton } from "./notes-chrome.js";
import { icon } from "../icons.js";
import { getClaimPickerHint, getGameScript, isCustomRoleGame, isFreeRoleGame } from "../notes-claims.js";
import { getDraftOrPlayer } from "../notes-state.js";
import { noteAlignmentOptions, noteTagOptions } from "../state.js";
import { escapeHtml, renderSelectOptions } from "../utils.js";
import { getSeatLabel, isOwnSeat, isTravellerPlayer } from "./notes-core.js";
import { getClaimedRole } from "./notes-role-info.js";
import { renderRoleInfoInputs } from "./notes-role-info-panel.js";
import { renderAcquiredAbilities } from "./notes-acquired-render.js";
import { getShownAlignment } from "./notes-overlay-role.js";
import { getDeathBadge } from "./notes-death.js";
import { getFieldStep } from "./notes-player-steps.js";
import { renderDeathEditor } from "./notes-death-render.js";
import { renderNotesSheet } from "./notes-sheet.js";

// A player's tags in the quick-tag order (not the order they were tapped), so they read the same in every place.
export function getOrderedTagOptions(player) {
  const tags = new Set(player.tags || []);
  return noteTagOptions.filter((tag) => tags.has(tag.value));
}

function renderNoteTagButtons(player) {
  return noteTagOptions
    .map((tag) => {
      const active = player.tags.includes(tag.value);
      return `
        <button
          class="note-tag${active ? " active" : ""}"
          type="button"
          data-notes-action="toggle-tag"
          data-player-id="${escapeHtml(player.id)}"
          data-tag="${escapeHtml(tag.value)}"
          aria-pressed="${active ? "true" : "false"}"
        >${escapeHtml(tag.label)}</button>
      `;
    })
    .join("");
}

function renderStorytellerFields(player, game) {
  if (game.mode !== "storyteller") {
    return "";
  }

  return `
    <section class="notes-detail-section">
      <p class="eyebrow">说书人视角</p>
      <div class="notes-form-grid">
        <label class="note-field">
          <span>真实身份</span>
          <input
            class="notes-player-field"
            data-player-id="${escapeHtml(player.id)}"
            data-field="trueRole"
            list="roleNameList"
            value="${escapeHtml(player.trueRole)}"
            placeholder="仅说书人可见"
          />
        </label>
        <label class="note-field">
          <span>真实阵营</span>
          <select
            class="notes-player-field"
            data-player-id="${escapeHtml(player.id)}"
            data-field="trueAlignment"
          >
            ${renderSelectOptions(noteAlignmentOptions, getShownAlignment(player, getClaimedRole))}
          </select>
        </label>
        <label class="note-field note-field--wide">
          <span>说书人备注</span>
          <textarea
            class="notes-player-field"
            data-player-id="${escapeHtml(player.id)}"
            data-field="storytellerNotes"
            rows="4"
            placeholder="中毒、醉酒、保护、夜晚操作"
          >${escapeHtml(player.storytellerNotes)}</textarea>
        </label>
      </div>
    </section>
  `;
}

function renderSeatNameEditor(player) {
  return `
    <details class="notes-seat-editor" data-details-key="${escapeHtml(`seat-editor:${player.id}`)}">
      <summary class="notes-seat-editor-summary" aria-label="编辑玩家称呼">
        <strong>${escapeHtml(getSeatLabel(player))}</strong>
        <small>${player.name ? escapeHtml(player.name) : "点击号位可填写称呼"}</small>
      </summary>
      <label class="note-field notes-seat-editor-field">
        <span>玩家称呼</span>
        <input
          class="notes-player-field"
          data-player-id="${escapeHtml(player.id)}"
          data-field="name"
          value="${escapeHtml(player.name)}"
          placeholder="可留空，默认按号位显示"
        />
      </label>
    </details>
  `;
}

function getPlayerCycleValueText(field, value) {
  if (field === "status") {
    return {
      alive: "存",
      "night-dead": "夜",
      executed: "处",
      unclear: "?",
    }[value] || "?";
  }

  if (field === "alignment") {
    return {
      unknown: "?",
      good: "好",
      evil: "坏",
      suspect: "疑",
    }[value] || "?";
  }

  if (field === "condition") {
    const normalizedValue = value === "drunk" ? "poisoned" : value;
    return {
      unknown: "?",
      sober: "清",
      poisoned: "醉/毒",
    }[normalizedValue] || "?";
  }

  return String(value || "?");
}

function getPlayerCycleFieldClass(field, value) {
  const normalizedValue =
    field === "condition" && value === "drunk" ? "poisoned" : value;
  return `notes-cycle-button notes-cycle-button--${field} notes-cycle-button--${field}-${escapeHtml(
    normalizedValue || "unknown",
  )}`;
}

/**
 * Goes through its values, one a tap (notes-player-steps.js). `unknownText`: what it says instead of ? while nothing is
 * known. `focusKey`: it keeps the focus when the page is drawn again; in a sheet the sheet sees to that.
 */
export function renderPlayerCycleField(player, field, label, { unknownText = "", focusKey = "" } = {}) {
  const value =
    field === "condition" && player[field] === "drunk" ? "poisoned" : player[field];
  const valueText =
    (field === "status" && getDeathBadge(player)) || (value === "unknown" && unknownText) || getPlayerCycleValueText(field, value);

  return `
    <button
      type="button"
      class="${getPlayerCycleFieldClass(field, value)}"
      data-notes-action="cycle-player-field"
      data-player-id="${escapeHtml(player.id)}"
      data-field="${escapeHtml(field)}"
      ${focusKey ? `data-focus-key="${escapeHtml(focusKey)}"` : ""}
      aria-label="${escapeHtml(`${label}：${valueText}`)}"
    >
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(valueText)}</strong>
    </button>
  `;
}

const fieldChoices = {
  alignment: [["good", "好"], ["unknown", "不确定"], ["suspect", "可疑"], ["evil", "坏"]],
  status: [["alive", "存活"], ["night", "夜里死"], ["executed", "处决"], ["day", "白天死"], ["unclear", "不明"]],
  condition: [["unknown", "不知道"], ["sober", "清醒"], ["poisoned", "醉/毒"]],
};

// `onPage`: not in a sheet, which keeps the focus itself (see renderPlayerCycleField).
const renderChoice = (player, field, [value, text], isOn, { next = value, onPage = false } = {}) =>
  `<button type="button" class="notes-choice" data-notes-action="set-player-field" data-player-id="${escapeHtml(player.id)}" data-field="${field}" data-value="${next}" data-choice="${value}"${onPage ? ` data-focus-key="choice:${field}:${value}"` : ""} aria-pressed="${isOn ? "true" : "false"}">${text}</button>`;

function renderChoices(player, field, label, { more = "", onPage = false } = {}) {
  const current = getFieldStep(player, field);
  return `
    <div class="notes-choices notes-choices--${field}${more ? " has-more" : ""}" role="group" aria-label="${label}">
      ${fieldChoices[field].map((choice) => renderChoice(player, field, choice, choice[0] === current, { onPage })).join("")}${more}
    </div>
  `;
}

/** 判断, 状态 and 醉/毒 with every value in sight, one tap each: what the cycling buttons store after some more taps. */
export function renderPlayerChoices(player) {
  return renderChoices(player, "alignment", "判断") + renderChoices(player, "status", "状态") + renderChoices(player, "condition", "醉/毒");
}

/** 醉/毒 as a single button is only switched on and off. */
function getPoisonSwitch(player) {
  const isOn = getFieldStep(player, "condition") === "poisoned";
  return { isOn, next: isOn ? "unknown" : "poisoned" };
}

/** The same in two lines, for under the ring: 醉/毒 stands next to the status. */
export function renderShortPlayerChoices(player) {
  const { isOn, next } = getPoisonSwitch(player);
  return renderChoices(player, "alignment", "判断", { onPage: true }) +
    renderChoices(player, "status", "状态、醉/毒", { more: renderChoice(player, "condition", ["poisoned", "醉/毒"], isOn, { next, onPage: true }), onPage: true });
}

/** 醉/毒 in a row of the list: a drop, filled in when it is on. */
export function renderPoisonDrop(player, label) {
  const { isOn, next } = getPoisonSwitch(player);
  return `<button type="button" class="notes-seat-drop" data-notes-action="set-player-field" data-player-id="${escapeHtml(player.id)}" data-field="condition" data-value="${next}" data-focus-key="condition:${escapeHtml(player.id)}" aria-pressed="${isOn ? "true" : "false"}" aria-label="${escapeHtml(label)}">${icon("drop")}</button>`;
}

function renderClaimControl(player, game) {
  const script = getGameScript(game);
  const placeholder = script
    ? `输入或搜索《${script.name}》角色`
    : isFreeRoleGame(game)
      ? "输入或搜索全部基础角色"
      : isCustomRoleGame(game)
      ? "输入或搜索自选角色"
      : "先选剧本";

  return `
    <label class="note-field note-field--wide">
      <span>自称身份</span>
      <input
        class="notes-player-field"
        data-player-id="${escapeHtml(player.id)}"
        data-field="claim"
        list="roleNameList"
        value="${escapeHtml(player.claim)}"
        placeholder="${escapeHtml(placeholder)}"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        aria-label="输入自称身份并搜索当前剧本角色"
      />
    </label>
  `;
}

// The one player editor, opened from both the list rows and the roundtable seats as a bottom sheet. Every
// change is saved as it is made, so tapping the backdrop or 完成 only closes it.
export function renderPlayerSheet(player, game) {
  return renderNotesSheet({
    id: "player",
    label: [`${player.seat}号位`, getDraftOrPlayer(player).name].filter(Boolean).join(" "),
    closeAction: "close-player-sheet",
    className: "notes-player-sheet",
    scrollKey: `player-sheet:${player.id}`,
    head: "", // the sticky header of renderPlayerDetail
    body: renderPlayerDetail(player, game),
  });
}

function renderPlayerDetail(player, game) {
  if (!player) {
    return `<div class="empty-state">暂无玩家。</div>`;
  }

  const draft = getDraftOrPlayer(player);

  return `
    <article class="notes-player-detail" data-player-id="${escapeHtml(player.id)}">
      <header class="notes-sheet-head notes-player-head">
        ${renderSeatNameEditor(draft)}
        <div class="notes-player-head-tools">
          ${renderIconButton({ name: "undo", label: "撤销", action: "undo" })}
          ${renderIconButton({ name: "redo", label: "重做", action: "redo" })}
          ${renderIconButton({ name: "hide", label: "遮挡笔记", action: "privacy" })}
          <button
            type="button"
            class="notes-text-button notes-player-sheet-close"
            data-notes-action="close-player-sheet"
            data-player-id="${escapeHtml(player.id)}"
            data-sheet-close
            data-sheet-autofocus
          >完成</button>
        </div>
      </header>
      <p class="notes-player-facts">
        ${isOwnSeat(player, game) ? `<b>自己</b>` : ""}
        ${isTravellerPlayer(player) ? `<b data-type="traveller">旅行者</b>` : ""}
        <span>自动保存</span>
      </p>

      <div class="notes-form-grid">
        ${renderClaimControl(draft, game)}
        ${renderClaims(draft,game)}
      </div>

      ${renderPlayerChoices(draft)}
      ${renderDeathEditor(draft, game)}

      ${renderRoleInfoInputs(draft, game)}
      ${renderFacts(draft, game)}
      ${renderConversations(game,draft)}
      ${renderAcquiredAbilities(draft, game)}

      <section class="notes-detail-section">
        <label class="note-field">
          <span>额外信息</span>
          <input
            class="notes-player-field"
            data-player-id="${escapeHtml(draft.id)}"
            data-field="extraInfo"
            value="${escapeHtml(draft.extraInfo)}"
            placeholder="首夜报 3/8，今天别先出票"
          />
        </label>
      </section>

      <section class="notes-detail-section">
        <p class="eyebrow">快速标签</p>
        <div class="note-tags">
          ${renderNoteTagButtons(draft)}
        </div>
      </section>

      <section class="notes-detail-section">
        <p class="eyebrow">身份候选</p>
        <p class="notes-inline-hint">${escapeHtml(getClaimPickerHint(game))}</p>
      </section>

      ${renderStorytellerFields(draft, game)}
    </article>
  `;
}

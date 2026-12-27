import { clampNumber } from "../notes-state.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderRoleInfoForm } from "./notes-role-info-fields.js";
import { buildRoleInfoForm } from "./notes-role-info-form.js";
import { getOncePhaseChoice } from "./notes-role-info-once-phase.js";
import { getSeatPickerKey } from "./notes-role-info-seat-picker.js";
import { createExecutionHintRenderer } from "./notes-role-info-execution-hint.js";
import { findRoleInfoRecord } from "./notes-role-info-records.js";
import { getMaxSeatNumber } from "./notes-core.js";
import { abilityPageTypeLabels, abilityUsagePatternLabels, ensureRoleInfoMatchesClaim, getAbilityTimingText, getClaimedRole } from "./notes-role-info.js";

// Ability texts longer than about two lines on a phone get a "展开全文" toggle. The clamp and the toggle only
// apply on narrow screens (CSS); the expanded state lives in notes.ui so it survives page re-renders.
const ABILITY_TEXT_COLLAPSE_LENGTH = 44;

/** Player-mode row hints (the storyteller tab has its own "应给" suggestions). */
function getPlayerRowExtra(abilityData, roleInfo, game) {
  if (game?.mode === "storyteller") {
    return null;
  }
  return createExecutionHintRenderer(
    abilityData,
    game,
    (row) => findRoleInfoRecord(roleInfo, row.phaseType, row.phaseNumber)?.resultEntries?.[row.entryIndex] || {},
  );
}

export function renderRoleAbilityText(ability, expanded = false) {
  const text = String(ability || "").trim();
  if (!text) {
    return "";
  }

  if (text.length <= ABILITY_TEXT_COLLAPSE_LENGTH) {
    return `<p class="notes-roleinfo-ability">${escapeHtml(text)}</p>`;
  }

  return `
    <div class="notes-roleinfo-ability notes-roleinfo-ability--long${expanded ? " is-expanded" : ""}">
      <p class="notes-roleinfo-ability-text">${escapeHtml(text)}</p>
      <button
        type="button"
        class="notes-roleinfo-ability-toggle"
        data-notes-action="toggle-ability-text"
        aria-expanded="${expanded ? "true" : "false"}"
      >${expanded ? "收起" : "展开全文"}</button>
    </div>
  `;
}

const isSamePhase = (left, right) => left.phaseType === right.phaseType && Number(left.phaseNumber) === Number(right.phaseNumber);

/** The record form of the role a player claims (notes-role-info-form.js), or null without one. */
function getPlayerForm(player, game) {
  const role = player.claim ? getClaimedRole(player, game) : null;
  if (!role) return null;
  const abilityData = role.abilityData || null;
  const roleInfo = ensureRoleInfoMatchesClaim(player, game);
  const oncePhase = getOncePhaseChoice(player.id, roleInfo.roleId);
  const form = buildRoleInfoForm({ abilityData, roleInfo, player, game, oncePhase, afterDeath: Boolean(role.notesRules?.afterDeath) });
  return { role, abilityData, roleInfo, form, isRecordable: Boolean(abilityData?.abilityMeta?.recordable) };
}

function renderPlayerForm(player, game, { abilityData, roleInfo, form, isRecordable }, hint) {
  const html = isRecordable
    ? renderRoleInfoForm(form, {
        game,
        maxSeat: clampNumber(getMaxSeatNumber(game) || 15, 1, 25),
        playerId: player.id,
        hint,
        renderRowExtra: getPlayerRowExtra(abilityData, roleInfo, game),
      })
    : "";
  return html || `<div class="notes-roleinfo-empty">${escapeHtml(form.sections.length && form.emptyReason ? form.emptyReason : "规则效果，写在额外信息里。")}</div>`;
}

const renderNoForm = (player) => `<p class="notes-inline-hint">${player.claim ? "未匹配角色数据。" : "先选身份。"}</p>`;

/**
 * The phases a player can have a record for, the earliest first. None when there is nothing to choose: one phase only, or a
 * once-per-game ability, whose row asks for the phase itself.
 */
export function getRecordPhases(player, game) {
  const { form, isRecordable } = getPlayerForm(player, game) || {};
  if (!isRecordable || form.rows.some((row) => row.phaseChoices)) return [];
  const phases = form.rows.filter((row) => row.entryIndex === 0);
  return phases.length > 1 ? phases.map(({ phaseType, phaseNumber, label }) => ({ phaseType, phaseNumber, label })) : [];
}

/** The first seat of the form that is still to be filled in, as the key of its grid (notes-role-info-seat-picker.js); "" for none. */
export function getEmptySeatField(player, game, phase = null) {
  const { form, isRecordable } = getPlayerForm(player, game) || {};
  if (!isRecordable) return "";
  for (const row of form.rows.filter((item) => !phase || isSamePhase(item, phase))) {
    const cell = row.cells.find(({ field, value }) => ["seat", "player"].includes(field.type) && !String(value ?? "").trim());
    if (cell) return getSeatPickerKey(player.id, cell.section, row.entryIndex, cell.field.key, row);
  }
  return "";
}

/** Only the fields, without the ability itself: those of `phase`, or of every phase. */
export function renderRoleInfoFields(player, game, phase = null) {
  const data = getPlayerForm(player, game);
  if (!data) return renderNoForm(player);
  if (!phase) return renderPlayerForm(player, game, data, "");
  const { rows, actions } = data.form;
  const form = { ...data.form, rows: rows.filter((row) => isSamePhase(row, phase)), actions: actions && isSamePhase(actions, phase) ? actions : null };
  return renderPlayerForm(player, game, { ...data, form }, "");
}

export function renderRoleInfoInputs(player, game) {
  const data = getPlayerForm(player, game);
  if (!data) {
    return `
      <section class="notes-detail-section notes-roleinfo-panel">
        <p class="eyebrow">技能记录</p>
        ${renderNoForm(player)}
      </section>
    `;
  }

  const { role, abilityData, form } = data;
  const tags = [
    abilityPageTypeLabels[abilityData?.abilityMeta?.pageType] || "技能",
    getAbilityTimingText(abilityData?.abilityMeta),
    abilityUsagePatternLabels[abilityData?.abilityMeta?.usagePattern],
  ].filter(Boolean);
  return `
    <section class="notes-detail-section notes-roleinfo-panel">
      <div class="notes-roleinfo-header">
        <div>
          <p class="eyebrow">技能记录</p>
          <h3>${escapeHtml(role.name)}</h3>
        </div>
        <div class="notes-roleinfo-meta">${tags.map((tag) => `<span class="notes-roleinfo-tag">${escapeHtml(tag)}</span>`).join("")}</div>
      </div>
      ${renderRoleAbilityText(role.ability || "技能说明待补充。", state.notes.ui.abilityTextExpanded)}
      ${renderPlayerForm(player, game, data, form.rows.length > 1 ? "按阶段" : form.rows.length ? "单条" : "")}
    </section>
  `;
}

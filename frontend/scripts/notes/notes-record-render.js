import { getDraftOrPlayer } from "../notes-state.js";
import { newTimelineTypeOptions, state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderBriefLine } from "./field-kit.js";
import { formatPhaseLabel, getClaimAbbreviation } from "./notes-core.js";
import { isDeadStatus } from "./notes-death.js";
import { getClaimedRole } from "./notes-role-info.js";
import { formatPhaseChoiceValue, parsePhaseChoiceValue } from "./notes-role-info-fields.js";
import { getRecordPhases, renderRoleInfoFields } from "./notes-role-info-panel.js";
import { renderClaimInput } from "./notes-seats-render.js";
import { renderNotesSheet } from "./notes-sheet.js";

/**
 * 「记一条信息」: the one way in for whatever is said at the table. At the top the quick line (「3跳厨师」); under it either
 * the seat that said it, with the same claim and record fields as the seat's own sheet, saved by the same code; or, with no
 * seat picked, a free note for the timeline.
 *
 * state.notes.ui: menu "record", recordPlayerId and recordPhase ("night:2"), recordDraft (the quick line being typed), and
 * timelineDraft (the note). The seat is in an edit session, as in its sheet (beginPlayerEdit): one entry on the timeline when it
 * is over. A storyteller keeps the players' records elsewhere: the quick line and the note only.
 */

/** Who the record is about, or null. */
export function getRecordPlayer(game) {
  const { playerEditSession, recordPlayerId } = state.notes.ui;
  if (!recordPlayerId || playerEditSession?.playerId !== recordPlayerId) return null;
  return game.players.find((player) => player.id === recordPlayerId) || null;
}

/** The phase the fields are for: the one picked, else the latest. null when there is none to pick. */
export function getRecordPhase(player, game) {
  const phases = getRecordPhases(player, game);
  const picked = parsePhaseChoiceValue(state.notes.ui.recordPhase);
  return phases.find((phase) => phase.phaseType === picked.phaseType && Number(phase.phaseNumber) === picked.phaseNumber) || phases.at(-1) || null;
}

function renderSeat(player, game, isPicked) {
  const draft = getDraftOrPlayer(player);
  const isDead = isDeadStatus(draft.status);
  const claim = draft.claim ? getClaimAbbreviation(draft.claim) : "";
  const caption = [draft.name || claim, isDead ? "死" : ""].filter(Boolean).join(" ");
  const label = [`${player.seat}号位`, draft.name, draft.claim ? `自称${draft.claim}` : "", isDead ? "已死亡" : ""].filter(Boolean).join("，");
  return `<button type="button" class="notes-seat-option${isPicked ? " is-selected" : ""}${isDead ? " is-dead" : ""}" data-type="${escapeHtml(getClaimedRole(draft, game)?.type || "")}" data-notes-action="record-seat" data-player-id="${escapeHtml(player.id)}" aria-pressed="${isPicked ? "true" : "false"}" aria-label="${escapeHtml(label)}"><b>${player.seat}</b><small>${escapeHtml(caption)}</small></button>`;
}

function renderWho(game, picked) {
  return `
    <section class="notes-record-who">
      <h3 class="notes-record-label">谁说的<small>${picked ? "再点一次取消选择" : "不选就是不针对某个人的文字记录"}</small></h3>
      <div class="notes-seat-picker-grid" role="group" aria-label="谁说的">
        ${game.players.map((player) => renderSeat(player, game, player.id === picked?.id)).join("")}
      </div>
    </section>
  `;
}

function renderPhases(player, game, current) {
  const phases = getRecordPhases(player, game);
  if (!phases.length) return "";
  return `
    <div class="notes-phase-strip" role="group" aria-label="哪个阶段">
      ${phases.map((phase) => {
        const isCurrent = phase.phaseType === current.phaseType && phase.phaseNumber === current.phaseNumber;
        return `<button type="button" class="notes-phase-chip" data-notes-action="record-phase" data-phase="${escapeHtml(formatPhaseChoiceValue(phase))}" aria-pressed="${isCurrent ? "true" : "false"}">${escapeHtml(phase.phaseType ? formatPhaseLabel(phase.phaseType, phase.phaseNumber) : phase.label)}</button>`;
      }).join("")}
    </div>
  `;
}

// The fields sit in the same .notes-player-detail as in the seat's own sheet: that is how their changes find the player.
function renderSeatRecord(player, game) {
  const draft = getDraftOrPlayer(player);
  const phase = getRecordPhase(draft, game);
  return `
    <div class="notes-player-detail notes-record-seat" data-player-id="${escapeHtml(player.id)}">
      <div class="notes-record-claim" data-type="${escapeHtml(getClaimedRole(draft, game)?.type || "")}">
        <span>${player.seat} 号自称</span>
        ${renderClaimInput(draft, game)}
      </div>
      ${renderPhases(draft, game, phase)}
      ${renderRoleInfoFields(draft, game, phase)}
      <label class="note-field">
        <span>额外信息</span>
        <input
          class="notes-player-field"
          data-player-id="${escapeHtml(player.id)}"
          data-field="extraInfo"
          value="${escapeHtml(draft.extraInfo)}"
          placeholder="首夜报 3/8，今天别先出票"
        />
      </label>
    </div>
    <div class="notes-sheet-foot">
      <button type="button" class="primary-link" data-notes-action="close-record">存到 ${player.seat} 号</button>
    </div>
  `;
}

function getTimelineDraft() {
  const draft = state.notes.ui.timelineDraft || {};
  const type = newTimelineTypeOptions.some((option) => option.value === draft.type) ? draft.type : "info";
  return { type, text: String(draft.text || "") };
}

// What is typed lives in ui.timelineDraft, so drawing the page again never loses it.
function renderNote(game) {
  const draft = getTimelineDraft();
  return `
    <section class="notes-record-note">
      <div class="notes-timeline-type-choices" role="radiogroup" aria-label="记录类型">
        ${newTimelineTypeOptions.map((option) => `
          <label class="notes-timeline-type-choice">
            <input type="radio" name="timelineType" value="${option.value}" data-timeline-draft="type"${draft.type === option.value ? " checked" : ""} />
            <span>${escapeHtml(option.label)}</span>
          </label>`).join("")}
      </div>
      <label class="note-field">
        <span>内容</span>
        <textarea id="timelineText" rows="3" data-timeline-draft="text" placeholder="例如：3号说自己是共情者，得到 1">${escapeHtml(draft.text)}</textarea>
      </label>
    </section>
    <div class="notes-sheet-foot">
      <button type="button" class="primary-link" data-notes-action="add-timeline">记入 ${escapeHtml(formatPhaseLabel(game.phaseType, game.phaseNumber))}</button>
    </div>
  `;
}

export function renderRecordSheet(game) {
  const isStoryteller = game.mode === "storyteller";
  const player = isStoryteller ? null : getRecordPlayer(game);
  return renderNotesSheet({
    id: "record",
    label: "记一条信息",
    title: "记一条信息",
    closeAction: "close-record",
    className: "notes-record-sheet",
    scrollKey: "record-sheet",
    body: `
      ${renderBriefLine(game, { ...state.notes.ui.recordDraft, seat: player?.seat, asksSeat: isStoryteller, isFocused: state.notes.ui.recordByLine })}
      ${isStoryteller ? "" : renderWho(game, player)}
      ${player ? renderSeatRecord(player, game) : renderNote(game)}
    `,
  });
}

import { getGameScriptName } from "../game-script.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderIconButton } from "./notes-chrome.js";
import { formatPhaseLabel } from "./notes-core.js";
import { renderNotesSaveAlert } from "./notes-save-alert.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { parseTimelinePhase } from "./notes-timeline-render.js";
import { renderRoomBarButton } from "./notes-storyteller-dock.js";
import { renderTimerStrip } from "./notes-timers.js";

// The line at the top of a game, which stays in sight: the way back, 撤销, the phase, 防窥 and 「更多」 (notes-game-menu.js),
// where everything else is. Under it, only while there is something to say: the save alert and the running timers.

const getEndLabel = (game) => (game.archived ? "已归档" : game.endedAt ? "已结束" : "");

function renderPhaseSwitch(game) {
  const label = formatPhaseLabel(game.phaseType, game.phaseNumber);
  const ended = getEndLabel(game);
  const step = (name, direction, stepLabel, disabled) => renderIconButton({
    name, label: stepLabel, action: "advance-phase", className: "notes-phase-step", "data-step": direction, "data-focus-key": `phase:${direction}`, disabled,
  });
  return `
    <div class="notes-phase-switch">
      ${step("prev", "-1", "上一阶段", game.phaseType === "night" && Number(game.phaseNumber) <= 1)}
      <h1><button
        type="button"
        class="notes-phase-name"
        data-notes-action="open-phase-picker"
        data-sheet-trigger="phase-picker"
        aria-haspopup="dialog"
        aria-label="当前阶段：${escapeHtml(label)}${ended ? `，${ended}` : ""}，点按选择阶段"
      >${escapeHtml(label)}${ended ? `<small>${ended}</small>` : ""}</button></h1>
      ${step("next", "1", "下一阶段")}
    </div>
  `;
}

/** `wide`: a window with room for the name of the game and for the buttons a phone has in 「更多」. */
export function renderGameBar(game, { wide = false } = {}) {
  const back = renderIconButton({ name: "back", label: "返回对局列表", action: "go-home" });
  const undo = renderIconButton({ name: "undo", label: "撤销", text: wide ? "撤销" : "", action: "undo", "data-focus-key": "undo" });
  const hide = renderIconButton({ name: "hide", label: "防窥", text: wide ? "防窥" : "", action: "privacy" });
  const more = renderIconButton({ name: "more", label: "更多工具", action: "open-menu", "data-menu": "more", "data-sheet-trigger": "more", "aria-haspopup": "dialog" });
  const isStoryteller = game.mode === "storyteller";
  const scriptName = getGameScriptName(game, state.scripts);
  const line = scriptName ? `${scriptName}，${game.playerCount} 人` : `${game.playerCount} 人`;

  return `
    <header class="notes-game-bar${wide ? " is-wide" : ""}">
      <div class="notes-game-bar-line">
        ${wide ? `
          <div class="notes-game-bar-start">
            ${back}
            <p class="notes-game-bar-title"><strong>${escapeHtml(game.title)}</strong><span>${escapeHtml(line)}</span></p>
          </div>
          ${renderPhaseSwitch(game)}
          <div class="notes-game-bar-end">
            ${undo}
            ${renderIconButton({ name: "redo", label: "重做", text: "重做", action: "redo", "data-focus-key": "redo" })}
            ${renderIconButton({ name: "timer", label: "计时器和常亮", text: isStoryteller ? "" : "计时器", action: "open-menu", "data-menu": "timers", "data-sheet-trigger": "timers", "aria-haspopup": "dialog" })}
            ${isStoryteller ? renderRoomBarButton(game) : ""}
            ${hide}
            ${more}
          </div>` : `${back}${undo}${renderPhaseSwitch(game)}${hide}${more}`}
      </div>
      ${renderNotesSaveAlert("game")}
      ${renderTimerStrip()}
    </header>
  `;
}

// Rounds listed in the phase picker: a couple past the current one (and past any round already recorded
// in a day record or a timeline entry), at least four, plus whatever 更多轮次 added; never more than the
// 99 a phase number allows.
export function getPhasePickerRounds(game, extraRounds = 0) {
  const current = Math.max(Number(game.phaseNumber) || 1, 1);
  const recorded = Math.max(
    0,
    ...(game.dayRecords || []).map((record) => Number(record.dayNumber) || 0),
    ...(game.timeline || []).map((entry) => parseTimelinePhase(entry.phase)?.phaseNumber || 0),
  );
  return Math.min(Math.max(current + 2, recorded + 1, 4) + Math.max(Number(extraRounds) || 0, 0), 99);
}

// The bar's phase picker: one tap on a phase jumps there (same result as pressing ‹ / › that often).
export function renderPhasePickerSheet(game) {
  if (!state.notes?.ui?.phasePickerOpen) {
    return "";
  }

  const extraRounds = Number(state.notes.ui.phasePickerExtraRounds) || 0;
  const rounds = getPhasePickerRounds(game, extraRounds);
  // After 更多轮次 focus goes to the first round it added; otherwise to the current phase.
  const focusRound = extraRounds ? Math.max(rounds - 5, 1) : 0;
  const isCurrent = (phaseType, round) => game.phaseType === phaseType && Number(game.phaseNumber) === round;
  const renderChoice = (phaseType, round) => {
    const label = formatPhaseLabel(phaseType, round);
    const current = isCurrent(phaseType, round);
    const autofocus = focusRound ? phaseType === "night" && round === focusRound : current;
    return `
      <button
        type="button"
        class="notes-phase-choice notes-phase-choice--${phaseType}${current ? " is-current" : ""}"
        data-notes-action="set-phase"
        data-phase-type="${phaseType}"
        data-phase-number="${round}"
        ${current ? 'aria-current="true"' : ""}${autofocus ? " data-sheet-autofocus" : ""}
      >${escapeHtml(label)}${current ? "<small>当前</small>" : ""}</button>
    `;
  };
  const rows = [];
  for (let round = 1; round <= rounds; round += 1) {
    rows.push(`
      <div class="notes-phase-round">
        <span class="notes-phase-round-label">第 ${round} 轮</span>
        ${renderChoice("night", round)}
        ${renderChoice("day", round)}
      </div>
    `);
  }

  return renderNotesSheet({
    id: "phase-picker",
    label: "选择阶段",
    title: "跳到阶段",
    closeAction: "close-phase-picker",
    className: "notes-phase-sheet",
    body: `
      <p class="notes-menu-hint">点一个阶段直接切换，等同于连续点 ‹ / ›；已记的时间线、提名和死亡都会保留。</p>
      <div class="notes-phase-grid">${rows.join("")}</div>
      ${
        rounds < 99
          ? `<button type="button" class="secondary-link notes-phase-more" data-notes-action="more-phase-rounds">更多轮次</button>`
          : ""
      }
    `,
  });
}

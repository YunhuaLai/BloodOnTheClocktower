import { escapeHtml } from "../utils.js";
import { formatPhaseLabel } from "./notes-core.js";
import { getDayRecord, hasDayPublicSummary, resolveDayExecution } from "./notes-day-records.js";

// One tap from the day into the night (and back, for a night without a guide): the same step as the + in
// the header (advance-phase), placed where the storyteller's thumb is when the phase ends.

function describeDay(game) {
  const record = getDayRecord(game, Number(game.phaseNumber) || 1);
  if (!hasDayPublicSummary(record)) {
    return "今天还没有记提名和处决";
  }
  const { seat, tied } = resolveDayExecution(game, record);
  return seat ? `今天处决 ${seat}号` : tied ? "今天平票，无人处决" : "今天无人处决";
}

/** `ended`, `begun`: who recovers and who is poisoned again at dusk (notes-storyteller-guide-marks.js), for the storyteller's page only. */
export function renderNightfallBar(game, { ended = "", begun = "" } = {}) {
  if (game.mode !== "storyteller" || game.phaseType !== "day") {
    return "";
  }
  const night = formatPhaseLabel("night", Number(game.phaseNumber) + 1);
  return `
    <section class="story-phase-bar" data-story-day>
      <p><strong>${escapeHtml(describeDay(game))}</strong><span>入夜前核对处决、死亡和状态到期。</span>${ended ? `<span>入夜时恢复：${escapeHtml(ended)}</span>` : ""}${begun ? `<span>入夜时重新生效：${escapeHtml(begun)}</span>` : ""}</p>
      <button type="button" class="primary-link" data-notes-action="begin-night">入夜 · 进入${escapeHtml(night)}</button>
    </section>
  `;
}

export function renderDaybreakBar(game) {
  return `
    <section class="story-phase-bar">
      <p><span>天亮前核对死亡和状态到期。</span></p>
      <button type="button" class="primary-link" data-notes-action="begin-day">天亮 · 进入${escapeHtml(formatPhaseLabel("day", game.phaseNumber))}</button>
    </section>
  `;
}

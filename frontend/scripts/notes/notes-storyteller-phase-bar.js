import { getSettlementLabel } from "../replay/settlement-draft.js";
import { escapeHtml } from "../utils.js";
import { formatPhaseLabel } from "./notes-core.js";
import { getDayRecord, hasDayPublicSummary, resolveDayExecution } from "./notes-day-records.js";
import { getNightDeathSeats } from "./notes-death.js";
import { renderVotes } from "../rooms/votes-state.js";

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

/** What the storyteller announces in the morning: who is marked as having died in the night before. */
function describeLastNight(game) {
  const seats = getNightDeathSeats(game, Number(game.phaseNumber) || 1);
  return seats.length ? `昨夜死亡：${seats.map((seat) => `${seat}号`).join("、")}` : "昨夜无人死亡";
}

/**
 * The day in a few lines. For the storyteller's own page (`isOwnPage`) also who died last night, the way to the
 * nominations, and who recovers or is poisoned again at dusk (`ended`, `begun`: notes-storyteller-guide-marks.js); the
 * bar on 时间线 stands under the nominations, and that page is looked at with the players.
 */
export function renderNightfallBar(game, { isOwnPage = false, ended = "", begun = "" } = {}) {
  if (game.mode !== "storyteller" || game.phaseType !== "day" || game.endedAt) {
    return "";
  }
  const night = formatPhaseLabel("night", Number(game.phaseNumber) + 1);
  return `
    <section class="story-phase-bar" data-story-day>
      <p>${isOwnPage ? `<strong>${escapeHtml(describeLastNight(game))}</strong>` : ""}<strong>${escapeHtml(describeDay(game))}</strong><span>入夜前核对处决、死亡和状态到期。</span>${ended ? `<span>入夜时恢复：${escapeHtml(ended)}</span>` : ""}${begun ? `<span>入夜时重新生效：${escapeHtml(begun)}</span>` : ""}</p>
      ${renderVotes(game, "note")}
      <div class="story-phase-actions">
        ${isOwnPage ? '<button type="button" class="secondary-link" data-notes-action="switch-tab" data-tab="timeline" data-show="nominations">去记提名</button>' : ""}
        <button type="button" class="primary-link" data-notes-action="begin-night">入夜 · 进入${escapeHtml(night)}</button>
      </div>
    </section>
  `;
}

/**
 * The game may be over (`ending`: notes-storyteller-ending.js). Nothing is ended by itself, and the bar below stays.
 * `heirs`: who takes the demon's place by an ability of their own, as `role` (notes-storyteller-succession.js).
 */
export function renderEndingHint(ending, { role = null, heirs = [] } = {}) {
  const demon = ending.successorOf;
  const successor = ending.winner !== "good" ? "" : demon
    ? `${demon}死亡时可能传位：有人接任就先在下面把他的真实身份改成${demon}。`
    : heirs.length ? "" : "如果有人接任恶魔，先在下面改他的真实身份。";
  const notes = [ending.note, ...heirs.map(({ note }) => `${note}。`)].filter(Boolean);
  return `
    <section class="story-phase-bar story-ending-hint" data-story-ending>
      <p><strong>${escapeHtml(ending.title)}</strong>${notes.map((note) => `<span>${escapeHtml(note)}</span>`).join("")}<span>${escapeHtml(successor)}有能力会改变胜负时，可以忽略。</span></p>
      <div class="story-phase-actions">
        <button type="button" class="secondary-link" data-notes-action="ignore-ending" data-ending="${escapeHtml(ending.key)}">忽略</button>
        ${heirs.map(({ player }) => `<button type="button" class="secondary-link" data-notes-action="heir-succeed" data-player-id="${escapeHtml(player.id)}">${escapeHtml(`${player.seat}号 接任${role.name}`)}</button>`).join("")}
        <button type="button" class="primary-link" data-notes-action="game-end">结束对局</button>
      </div>
    </section>
  `;
}

/** In the place of that hint, once somebody has taken over by its button: the way back. */
export function renderHeirBar({ player, role, former }) {
  return `
    <section class="story-phase-bar" data-story-heir>
      <p><strong>${escapeHtml(`${player.seat}号 ${former.name}接任${role.name}`)}</strong><span>真实身份已改好，阵营不变，记得告诉他。</span></p>
      <div class="story-phase-actions">
        <button type="button" class="secondary-link" data-notes-action="heir-succeed" data-player-id="${escapeHtml(player.id)}">撤回</button>
      </div>
    </section>
  `;
}

/** What comes next once the game is over, in the place of 入夜 and 天亮. */
export function renderEndedBar(game) {
  return `
    <section class="story-phase-bar" data-story-ended>
      <p><strong>对局已结束</strong><span>在赛后结算里核对胜方和每个人的身份，保存后才计入统计。</span></p>
      <div class="story-phase-actions">
        <button type="button" class="secondary-link" data-notes-action="game-end">继续对局</button>
        <button type="button" class="primary-link" data-notes-action="settlement">${getSettlementLabel(game)}</button>
      </div>
    </section>
  `;
}

/** `isQuiet`: the characters are still being chosen, so the day is not what comes next. */
export function renderDaybreakBar(game, { isQuiet = false } = {}) {
  return `
    <section class="story-phase-bar">
      <p><span>天亮前核对死亡和状态到期。</span></p>
      <button type="button" class="${isQuiet ? "secondary-link" : "primary-link"}" data-notes-action="begin-day">天亮 · 进入${escapeHtml(formatPhaseLabel("day", game.phaseNumber))}</button>
    </section>
  `;
}

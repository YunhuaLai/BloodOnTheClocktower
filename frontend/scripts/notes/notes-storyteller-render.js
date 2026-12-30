import { getGameScriptName } from "../game-script.js";
import { state } from "../state.js";
import { renderMenuRow, renderSegments } from "./notes-chrome.js";
import { formatPhaseLabel } from "./notes-core.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { getDockSeat, renderRoomRow, renderStoryActions } from "./notes-storyteller-dock.js";
import { getLikelyEnding } from "./notes-storyteller-ending.js";
import { hasNightGuide, renderGuide } from "./notes-storyteller-guide.js";
import { describePhaseMarks } from "./notes-storyteller-guide-marks.js";
import { renderNightList, renderOrderEstimate, renderToldRecords } from "./notes-storyteller-night-list.js";
import { getNightOrderRoles } from "./notes-storyteller-night-order.js";
import { renderDaybreakBar, renderDayStrip, renderDayTop, renderEndedBar, renderEndingHint, renderHeirBar, renderHideButton } from "./notes-storyteller-phase-bar.js";
import { isRingView, renderSeatInspector, renderSeatSheet, renderStoryCounts, renderStoryList, renderStoryPanel, renderStoryRing, renderStorySeatsBar } from "./notes-storyteller-seats.js";
import { renderSetupControls, renderSetupFold, renderSetupNotes, renderSetupTop } from "./notes-storyteller-setup-render.js";
import { getDemonHeirs, getHeirInPlace, isSuccessionOpen } from "./notes-storyteller-succession.js";
import { isSettingUp } from "./notes-storyteller-view.js";
import { renderDayRecordPanel, renderTimelineTab } from "./notes-timeline-render.js";

export { nightProgress, runNightGuide, updateNightGuideDraft } from "./notes-storyteller-guide.js";
export { getNightDormantReason } from "./notes-storyteller-night-order.js";

// The storyteller's page: one column on a phone, three in a wide window. First what comes next: giving out the characters,
// then the night's steps while it is night; by day and once the game is over the grimoire. Everything on it is private:
// while 隐藏私密信息 is on there is only renderShield, and nothing else may be drawn.

/** Which of its faces the page shows. */
function getStage(game) {
  if (game.endedAt) return "ended";
  if (isSettingUp(game)) return "setup";
  return game.phaseType === "day" ? "day" : hasNightGuide(game) ? "guide" : "night";
}

function renderShield(game) {
  return `
    <section class="story-privacy-shield">
      <h2>说书人私密内容已隐藏</h2>
      <p>身份、伪装、标记、夜间流程和时间线里的私密记录均已隐藏。点「显示私密信息」后恢复魔典、伪装、开局备注和夜间行动。</p>
      <p>要遮住整页，用右上角的防窥。</p>
      <button type="button" class="primary-link" data-notes-action="toggle-story-privacy" aria-pressed="true">显示私密信息</button>
    </section>
  `;
}

// The game may be over, or somebody has taken over from the demon. While the guide asks who does so after the demon has
// killed himself tonight, 红唇女郎 is among its buttons.
function renderHints(game, stage) {
  if (["ended", "setup"].includes(stage)) return "";
  const ending = getLikelyEnding(game);
  const heirs = ending?.winner === "good" && !isSuccessionOpen(game) ? getDemonHeirs(game) : {};
  const heir = getHeirInPlace(game);
  return `
    ${ending && ending.key !== state.notes.ui.ignoredEnding ? renderEndingHint(ending, heirs) : ""}
    ${heir ? renderHeirBar(heir) : ""}
  `;
}

const renderNightGuide = (game) =>
  `<section class="story-guide-panel">${renderOrderEstimate(game)}${renderGuide(game, getNightOrderRoles(game))}</section>`;

/** The night under the setup: its guide, which begins with the first step that is used, or the list. */
const renderFirstNight = (game) =>
  (hasNightGuide(game) ? renderNightGuide(game) : `${renderNightList(game)}${renderDaybreakBar(game, { isQuiet: true })}`);

const getRingCentre = (game, stage) => (stage === "setup" ? [`${game.playerCount} 人`, getGameScriptName(game, state.scripts) || "未选剧本"] : undefined);

const renderRows = (game, { hasRoom = true } = {}) => `
  <div class="story-rows">
    ${hasRoom ? renderRoomRow(game) : ""}
    ${renderMenuRow({ label: "打开同设备公共屏幕", action: "open-board" })}
  </div>
`;

function renderSetupPage(game) {
  return `
    <section class="story-setup" data-story-setup>
      <div class="story-head"><h2>分配身份</h2>${renderHideButton()}</div>
      ${renderSetupTop(game)}
      ${renderStoryRing(game, getRingCentre(game, "setup"))}
      ${renderStoryPanel(game, { isSetup: true })}
      ${renderSetupControls(game)}
      ${renderRows(game)}
      ${renderSetupNotes(game)}
    </section>
    ${renderFirstNight(game)}
  `;
}

// By day the ring is followed by what the list has above it, so that the seat picked on it has its buttons on the screen.
function renderSeats(game, stage) {
  if (!isRingView()) return `${renderStrip(game, stage)}${renderStoryList(game)}`;
  const seats = renderStoryRing(game) + renderStoryPanel(game);
  return stage === "day"
    ? `${renderDayTop(game)}${seats}${renderStrip(game, stage, { hasLinks: false })}`
    : `${renderStrip(game, stage)}${seats}`;
}

function renderStrip(game, stage, options) {
  if (stage === "ended") return renderEndedBar();
  if (stage === "day") return renderDayStrip(game, { ...describePhaseMarks(game), ...options });
  return stage === "night" ? renderDaybreakBar(game) : "";
}

function renderPage(game, stage) {
  if (stage === "setup") return renderSetupPage(game);
  const rows = renderRows(game, { hasRoom: stage === "guide" || stage === "ended" || Boolean(getDockSeat(game)) });
  return `
    ${renderHints(game, stage)}
    ${stage === "guide" ? renderNightGuide(game) + rows : ""}
    <section class="story-grimoire" aria-label="说书人魔典">
      ${renderStorySeatsBar(game)}
      ${renderSeats(game, stage)}
    </section>
    ${stage === "guide" ? "" : rows}
    ${renderSetupFold(game)}
    ${renderSetupNotes(game)}
    ${stage === "guide" ? "" : renderNightList(game)}
  `;
}

export function renderStorytellerTab(game) {
  if (game.mode !== "storyteller") {
    return `
      <section class="notes-panel">
        <div class="empty-state">说书人模式下显示控制台。</div>
      </section>
    `;
  }
  if (isStoryShielded(game)) return `<div class="story-console">${renderShield(game)}</div>`;
  const stage = getStage(game);
  return `
    <div class="story-console" data-stage="${stage}">
      ${renderPage(game, stage)}
      ${renderToldRecords(game)}
      ${renderSeatSheet(game, { isSetup: stage === "setup" })}
    </div>
  `;
}

// What the third column holds: the part of the page that belongs to the phase, with its buttons at the foot.
function renderStageColumn(game, stage) {
  const day = Number(game.phaseNumber) || 1;
  const body = {
    ended: () => renderEndedBar({ isWide: true }) + renderNightList(game),
    setup: () => `<section class="story-setup" data-story-setup>${renderSetupTop(game)}${renderSetupControls(game)}</section>${renderFirstNight(game)}`,
    day: () => renderDayStrip(game, { ...describePhaseMarks(game), hasLinks: false, hasNote: true }) + renderDayRecordPanel(game, day, { isPast: false, hasDock: false }) + renderNightList(game),
    night: () => renderDaybreakBar(game, { isWide: true }) + renderNightList(game),
    guide: () => renderNightGuide(game),
  }[stage]();
  return `${renderHints(game, stage)}${body}${renderStoryActions(game, { isWide: true })}`;
}

const stageLabels = { ended: "对局已结束", setup: "分配身份", guide: "夜间向导" };

/** The same in the three columns of a wide window: the list, the ring with the fields of a seat, and the phase or 时间线. */
export function renderStorytellerColumns(game) {
  const isTimeline = state.notes.ui.activeTab === "timeline";
  if (isStoryShielded(game)) {
    return `
      <section class="notes-column story-column--shield" data-scroll-key="column-shield">${renderShield(game)}</section>
      <section class="notes-column notes-column--side" data-scroll-key="column-timeline">
        <div class="notes-column-head"><h2>时间线</h2></div>
        ${renderTimelineTab(game, { hasDock: false })}
      </section>
    `;
  }
  const stage = getStage(game);
  const isSetup = stage === "setup";
  const tabs = [
    { value: "storyteller", label: stageLabels[stage] || formatPhaseLabel(game.phaseType, game.phaseNumber) },
    { value: "timeline", label: "时间线" },
  ];
  return `
    <section class="notes-column notes-column--list story-column" data-scroll-key="column-list">
      <div class="notes-column-head"><h2>魔典</h2>${renderStoryCounts(game)}</div>
      ${renderStoryList(game)}
      ${isSetup ? "" : renderSetupFold(game)}
      ${renderSetupNotes(game)}
      ${renderToldRecords(game)}
    </section>
    <section class="notes-column notes-column--ring story-column" data-scroll-key="column-ring">
      <div class="notes-column-head">
        <h2>圆桌</h2>
        <div class="story-column-links">
          ${renderHideButton()}
          <button type="button" class="notes-text-button" data-notes-action="open-board">打开同设备公共屏幕</button>
        </div>
      </div>
      ${renderStoryRing(game, getRingCentre(game, stage))}
      ${renderSeatInspector(game, { isSetup })}
    </section>
    <section class="notes-column notes-column--side story-column" data-scroll-key="column-${isTimeline ? "timeline" : `stage-${stage}`}">
      <div class="notes-column-head">
        ${renderSegments({ label: "右侧栏内容", action: "switch-tab", attribute: "data-tab", options: tabs, value: isTimeline ? "timeline" : "storyteller" })}
      </div>
      ${isTimeline ? renderTimelineTab(game, { hasDock: false }) : renderStageColumn(game, stage)}
    </section>
  `;
}

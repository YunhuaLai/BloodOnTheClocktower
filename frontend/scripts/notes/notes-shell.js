import { markNewScreen } from "../double-tap.js";
import { renderRoleNameDatalist, renderTravellerRoleNameDatalist } from "../notes-claims.js";
import { ensureNotesState, getActiveGame, getNotesSpaceId, onNotesSpaceChange } from "../notes-state.js";
import { keepRoom } from "../rooms/status.js";
import { setSiteNav } from "../site-nav.js";
import { app, noteTabOptions, state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { scheduleNotesBack } from "./notes-back.js";
import { renderSegments } from "./notes-chrome.js";
import { applySeatAngles } from "./notes-dial.js";
import { renderGameBar, renderPhasePickerSheet } from "./notes-game-bar.js";
import { renderGameMenu, renderTimersSheet } from "./notes-game-menu.js";
import { renderNotesHome } from "./notes-home-render.js";
import { renderPlayerColumns, renderPlayersTab } from "./notes-players-tab-render.js";
import { renderRoleInfoRoleDatalists } from "./notes-role-info-fields.js";
import { renderNotesSaveAlert } from "./notes-save-alert.js";
import { getRingPlayer } from "./notes-seats-render.js";
import { renderSetupPage } from "./notes-setup-render.js";
import { isIncomingShareActive } from "./notes-share.js";
import { renderSharePanel, renderShareReceivePage } from "./notes-share-render.js";
import { captureSheetFocus, restoreSheetFocus, setSheetNotice, syncNotesSheet } from "./notes-sheet.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { renderStorytellerTab } from "./notes-storyteller-render.js";
import { onSeatEditorMove } from "./notes-storyteller-view.js";
import { getNominationDay, rememberTimelineGroupState, renderInferenceTab, renderTimelineTab } from "./notes-timeline-render.js";
import { attachTimers, clearTimerSpace, detachTimers, openTimers, renderTimerStrip } from "./notes-timers.js";

onNotesSpaceChange(clearTimerSpace);

function renderTabContent(game) {
  const tab = state.notes.ui.activeTab;

  if (tab === "storyteller") {
    return renderStorytellerTab(game);
  }

  if (game.mode === "storyteller" && tab !== "timeline") {
    state.notes.ui.activeTab = "storyteller";
    return renderStorytellerTab(game);
  }

  if (tab === "timeline") {
    return renderTimelineTab(game);
  }

  if (tab === "deduction") {
    return renderInferenceTab(game);
  }

  state.notes.ui.activeTab = "players";
  return renderPlayersTab(game);
}

// A wide window has room for the list, the ring and 时间线 or 推理 next to each other, and for the words of the bar's buttons.
const SPLIT_LAYOUT_QUERY = "(min-width: 1200px)";
const splitLayoutMedia = typeof window !== "undefined" ? window.matchMedia?.(SPLIT_LAYOUT_QUERY) || null : null;
// Which of the two the last column shows. Opening a player sets the active tab back to 玩家, and that column must not
// jump back to 时间线 with it, so it is remembered apart from the active tab.
let splitSideTab = "timeline";

const isWideWindow = () => Boolean(splitLayoutMedia?.matches);

/** Whether the game is shown in columns. A storyteller's page has a layout of its own. */
export function isSplitLayout(game) {
  return Boolean(game && game.mode !== "storyteller" && isWideWindow());
}

function getSplitSideTab() {
  const tab = state.notes.ui.activeTab;
  if (tab === "timeline" || tab === "deduction") {
    splitSideTab = tab;
  }
  return splitSideTab;
}

function renderSplitContent(game) {
  const side = getSplitSideTab();
  const sideTabs = noteTabOptions.filter((tab) => tab.value === "timeline" || tab.value === "deduction");

  return `
    ${renderPlayerColumns(game, renderGameActions(game, { isRing: true }))}
    <section class="notes-column notes-column--side" data-scroll-key="column-${side}">
      <div class="notes-column-head">
        ${renderSegments({ label: "右侧栏内容", action: "switch-tab", attribute: "data-tab", options: sideTabs, value: side })}
      </div>
      ${side === "deduction" ? renderInferenceTab(game) : renderTimelineTab(game, { hasDock: false })}
    </section>
  `;
}

/**
 * What is done most during a game: a nomination by day, and 「记一条信息」. `isRing`: they stand under the ring, where the
 * seat picked there is the one that is nominated.
 */
function renderGameActions(game, { isRing = false } = {}) {
  const { activeTab, playerView } = state.notes.ui;
  const isPlayers = isRing || activeTab === "players";
  if (!isPlayers && activeTab !== "timeline") return "";
  const day = isPlayers ? (game.phaseType === "day" ? Number(game.phaseNumber) || 1 : 0) : getNominationDay(game);
  const nominee = isRing || (isPlayers && playerView === "table") ? getRingPlayer(game) : null;
  const buttons = [
    day && `<button type="button" class="notes-dock-button notes-nomination-add" data-notes-action="add-nomination" data-day-number="${day}" data-focus-key="nomination-add:${day}"${nominee ? ` data-nominee-seat="${nominee.seat}"` : ""}>${nominee ? `提名 ${nominee.seat} 号` : "新增提名"}</button>`,
    // The storyteller's own records are out of sight while the private information is hidden, and so is the way to add one.
    !isStoryShielded(game) && `<button type="button" class="notes-dock-button is-main" data-notes-action="open-record" data-sheet-trigger="record" data-focus-key="open-record" aria-haspopup="dialog">记一条信息</button>`,
  ].filter(Boolean);
  return buttons.length ? `<div class="notes-dock-actions">${buttons.join("")}</div>` : "";
}

// At the foot of the screen, within reach of the thumb.
function renderDock(game) {
  const { activeTab } = state.notes.ui;
  const tabs = game.mode === "storyteller"
    ? [{ value: "storyteller", label: "说书人" }, noteTabOptions.find((tab) => tab.value === "timeline")]
    : noteTabOptions;

  return `
    <div class="notes-dock">
      ${renderGameActions(game)}
      <nav class="notes-tabbar" aria-label="记录页面">
        ${tabs.map((tab) => `
          <button
            type="button"
            class="notes-tab${activeTab === tab.value ? " active" : ""}"
            data-notes-action="switch-tab"
            data-tab="${escapeHtml(tab.value)}"
            aria-pressed="${activeTab === tab.value ? "true" : "false"}"
          >${escapeHtml(tab.label)}</button>
        `).join("")}
      </nav>
    </div>
  `;
}

/**
 * Open / closed state of every keyed <details> (data-details-key) under root, so a re-render (opening a seat
 * picker, picking a seat) does not collapse the night-order item or acquired-ability record the user is in.
 */
export function captureDetailsState(root) {
  const state = new Map();
  root?.querySelectorAll?.("details[data-details-key]").forEach((element) => {
    state.set(element.dataset.detailsKey, Boolean(element.open));
  });
  return state;
}

/** Put back the open / closed state captured before a re-render; new <details> keep their default. */
export function restoreDetailsState(root, state) {
  if (!state?.size) return;
  root?.querySelectorAll?.("details[data-details-key]").forEach((element) => {
    if (state.has(element.dataset.detailsKey)) {
      element.open = state.get(element.dataset.detailsKey);
    }
  });
}

// What scrolls on its own (a sheet, the columns of a wide window) stays where the user was: every edit redraws the page.
const getScrollBoxes = () => [...(app.querySelectorAll?.("[data-scroll-key]") || [])];
const captureScroll = () => new Map(getScrollBoxes().map((box) => [box.dataset.scrollKey, [box.scrollTop, box.scrollLeft]]));

function restoreScroll(scrolled) {
  getScrollBoxes().forEach((box) => {
    const [top, left] = scrolled.get(box.dataset.scrollKey) || [];
    if (top) box.scrollTop = top;
    if (left) box.scrollLeft = left;
  });
}

function renderGamePage(notes, game) {
  document.title = `${game.title} · 对局房间`;
  const detailsState = captureDetailsState(app);
  rememberTimelineGroupState(app);
  const scrolled = captureScroll();
  // The day panel saves (and re-renders) on every vote chip or select: keep focus on the control the
  // user was on, without scrolling, so several votes can be ticked in a row.
  const focusKey = document.activeElement?.dataset?.focusKey || "";
  const sheetFocus = focusKey ? null : captureSheetFocus();
  const pageScrollY = focusKey && typeof window.scrollY === "number" ? window.scrollY : null;
  const split = isSplitLayout(game);
  openTimers(getNotesSpaceId(), game.id);
  app.innerHTML = `
    <section class="notes-shell${split ? " notes-shell--split" : ""}">
      ${renderGameBar(game, { wide: isWideWindow() })}

      <div class="notes-tab-content${split ? " notes-tab-content--split" : ""}">
        ${split ? renderSplitContent(game) : renderTabContent(game)}
      </div>

      ${split ? "" : renderDock(game)}
      ${renderGameMenu(game)}
      ${renderPhasePickerSheet(game)}
      ${renderSharePanel()}
      ${renderRoleNameDatalist(game)}
      ${renderRoleInfoRoleDatalists(game)}
      ${renderTravellerRoleNameDatalist(game)}
    </section>
  `;
  restoreDetailsState(app, detailsState);
  applySeatAngles(app);
  restoreScroll(scrolled);
  if (focusKey) {
    findByFocusKey(focusKey)?.focus?.({ preventScroll: true });
  }
  restoreSheetFocus(sheetFocus);
  if (pageScrollY !== null && window.scrollY !== pageScrollY) {
    window.scrollTo?.(window.scrollX || 0, pageScrollY);
  }
}

// The bar at the top of a game stays in sight, and what is scrolled to stops under it (--game-bar-height). It grows with
// the running timers and the save alert, also without the page being drawn again.
const barSize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncBarHeight);

function syncBarHeight() {
  const height = app.querySelector?.(".notes-game-bar")?.offsetHeight;
  if (height) app.style.setProperty("--game-bar-height", `${height}px`);
}

function watchBarHeight() {
  syncBarHeight(); // at once: whoever has asked for this redraw scrolls right after it
  barSize?.disconnect();
  const bar = app.querySelector?.(".notes-game-bar");
  if (bar) barSize?.observe(bar);
}

// 防窥: nothing of the game shows but how much time is left. The timers can still be used.
function renderHiddenPage(game) {
  document.title = "笔记已遮挡";
  openTimers(getNotesSpaceId(), game.id);
  app.innerHTML = `
    <section class="notes-shell notes-private">
      <button type="button" class="primary-link" data-notes-action="privacy">显示笔记</button>
      ${renderTimerStrip()}
      <button type="button" class="secondary-link" data-notes-action="open-menu" data-menu="timers" data-sheet-trigger="timers" aria-haspopup="dialog">计时器和常亮</button>
      ${renderTimersSheet()}
    </section>
  `;
}

// Crossing the width of the columns redraws an open game in the other layout.
splitLayoutMedia?.addEventListener?.("change", () => {
  if (app?.querySelector?.(".notes-shell:not(.notes-private)")) {
    renderNotesPage();
  }
});

// The storyteller's seats: the fields of a seat move between the page and a sheet.
onSeatEditorMove(() => {
  if (getActiveGame()?.mode === "storyteller" && app?.querySelector?.(".notes-shell:not(.notes-private)")) {
    renderNotesPage();
  }
});

const findByFocusKey = (key) =>
  [...(app.querySelectorAll?.("[data-focus-key]") || [])].find((element) => element.dataset.focusKey === key);

/**
 * A button tapped while a field was being typed in leaves the focus there (see mousedown in router.js), and the redraw takes
 * that field off the page: the focus goes on to the button, not to nowhere. Not back to a field: that opens the keyboard.
 */
export function focusTapped({ dataset }) {
  const { activeElement, body } = document;
  if (dataset.focusKey && (!activeElement || activeElement === body)) findByFocusKey(dataset.focusKey)?.focus?.({ preventScroll: true });
}

// Whoever uses a keyboard or a screen reader stays on the control they have just used.
function keepFocus(draw) {
  const key = document.activeElement?.dataset?.focusKey;
  draw();
  if (key) findByFocusKey(key)?.focus?.({ preventScroll: true });
}

// Runs before the page is put together, while the fields of the last one are still there.
let beforeDraw = () => {};
export function onBeforeDraw(listener) {
  beforeDraw = listener;
}

let drawnScreen = "";

// The room list, the setup form and each game share one address, so the router does not notice going from one to
// another: a new screen starts at its top instead of where the last one was scrolled to.
function startScreenAtTop(notes, game) {
  const screen = notes.ui.screen === "game" && game ? `game:${game.id}` : notes.ui.screen === "setup" ? "setup" : "home";
  if (drawnScreen && drawnScreen !== screen) {
    window.scrollTo?.(0, 0);
  }
  drawnScreen = screen;
}

let drawnView = "";

// Another screen, tab or view has taken the place of the last one, whichever way: the second tap of a double tap would land
// on whatever is there now. A phase or a seat of the same view is not another one: those are tapped quickly on purpose.
function noteView({ ui }, game) {
  const view = isIncomingShareActive() ? ["share"]
    : ui.screen === "game" && game ? [game.id, ui.hiddenGame === game.id, ui.activeTab, ui.playerView]
      : [ui.screen === "setup" ? "setup" : "home", ui.savedSelecting];
  const key = view.join(" ");
  if (key !== drawnView) markNewScreen();
  drawnView = key;
}

export function renderNotesPage() {
  beforeDraw();
  detachTimers();
  const notes = ensureNotesState();
  const game = getActiveGame();
  // Under 防窥 there is none on the page either.
  setSheetNotice(() => (notes.ui.screen === "game" && notes.ui.hiddenGame === game?.id ? "" : renderNotesSaveAlert("sheet")));

  // Only the list of games is a page of the site like the others, with its navigation (on a phone it has a heading of its
  // own instead of the header). The rest is a task of its own: it has its own tabs at the bottom and its own way back.
  const isList = !isIncomingShareActive() && notes.ui.screen !== "setup" && (notes.ui.screen !== "game" || !game);
  setSiteNav(isList ? "tabs" : "none");

  // /notes?share=<令牌>: the preview of a shared game comes first, until it is saved or cancelled.
  if (isIncomingShareActive()) {
    renderShareReceivePage();
  } else if (notes.ui.screen === "setup") {
    keepFocus(() => renderSetupPage(notes));
    applySeatAngles(app);
  } else if (isList) {
    renderNotesHome(notes);
  } else {
    if (notes.ui.hiddenGame === game.id) renderHiddenPage(game);
    else renderGamePage(notes, game);
    attachTimers();
    watchBarHeight();
  }
  startScreenAtTop(notes, game);
  keepRoom(!isIncomingShareActive() && notes.ui.screen === "game" ? game : null, notes.ui.hiddenGame === game?.id);
  // Lock or release the page behind a bottom sheet, whichever way this render went.
  syncNotesSheet();
  scheduleNotesBack();
  noteView(notes, game);
}

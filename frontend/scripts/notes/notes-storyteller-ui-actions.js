import { markNewScreen } from "../double-tap.js";
import {
  finishPlayerEdit,
  persistPlayerDraft,
  togglePlayerStoryMarker,
  updatePlayerField,
} from "./notes-player-actions.js";
import { renderNotesPage } from "./notes-shell.js";
import {
  assignRandomStorytellerRoles,
  applySetupPlan,
  clearStorytellerAssignments,
} from "./notes-storyteller-actions.js";
import { closeNotesSheets, getActiveGame, getDraftOrPlayer, saveNotesState } from "../notes-state.js";

import { openBoard } from "./notes-board.js";
import { splitMarkers } from "./notes-overlay-role.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { isStoryShielded, toggleStoryShield } from "./notes-story-shield.js";
import { getGuideField, refreshToldMessage, runNightGuide, updateNightGuideDraft } from "./notes-storyteller-guide.js";
import { toggleHeir } from "./notes-storyteller-succession.js";
import { markScreenChange } from "./notes-storyteller-tap-guard.js";
import { finishSettingUp, isSeatEditorBeside, isSettingUp } from "./notes-storyteller-view.js";
import { movePhase } from "./notes-timeline-actions.js";

export { openNextGuideSeat } from "./notes-storyteller-guide.js";

/** 占卜师的干扰项: the marker goes from the seat that has it to the one chosen (none for ""), as one step of 撤销. */
function moveMarker(marker, playerId) {
  const holds = (player) => splitMarkers(getDraftOrPlayer(player).storytellerNotes).includes(marker);
  getActiveGame().players.filter((player) => holds(player) !== (player.id === playerId)).forEach((player) => {
    togglePlayerStoryMarker(player.id, marker);
    persistPlayerDraft(player.id, `marker:${marker}`);
  });
}

export function handleStorytellerFieldChange(target, committed) {
  if (target.dataset?.storyHerring) {
    if (committed) {
      moveMarker(target.dataset.storyHerring, target.value);
      renderNotesPage();
    }
    return true;
  }
  if (!target.closest?.("[data-guide]") || !getGuideField(target)) return false;
  // `input` has saved it already; a `change` fired by a redraw would write the previous step back.
  const key = !committed && updateNightGuideDraft(getActiveGame(), target);
  if (key) saveNotesState({ historyGroup: "guide:" + key });
  return true;
}

// An ability field typed in the guide has been saved without a re-render.
export function refreshNightGuide(target) {
  refreshToldMessage(getActiveGame(), target);
}

const ENDING = "[data-story-ending]";
// Where each face of the page begins: the guide, or the grimoire with the day in a few lines at its top. In a wide window
// the grimoire has columns of its own, and those lines begin the third one.
const DAY_START = ".story-grimoire, [data-story-day]";
const PAGE_START = "[data-guide], .story-grimoire, .story-phase-bar";

// Each step starts at the top of the screen, wherever the page was scrolled to; at once, not gliding there. The hint that
// the game may be over stands above all of them, so the page starts there while it is shown.
function showOnScreen(selector) {
  (document.querySelector(ENDING) || document.querySelector(selector))?.scrollIntoView?.({ block: "start", behavior: "instant" });
}

// The page has gone on to something else: under the finger may be, instead of the guide, a seat of the grimoire (提前天亮).
// Not for the steps of the guide, which are tapped quickly one after the other.
function markPageChange(button) {
  markScreenChange(button);
  markNewScreen();
}

// The same step as the + in the header, but for the questions it asks at the end of a night: the guide has asked them.
function advancePhase(notes) {
  notes.ui.activeTab = "storyteller";
  movePhase(getActiveGame(), 1);
}

/**
 * 结束对局 / 继续对局, from the hint or from 详情: the page is drawn again, and once the game is over it is the
 * storyteller's own page, from the way to the settlement on.
 */
export function showGameEnd(game, button, notes) {
  if (game.endedAt) {
    finishPlayerEdit();
    closeNotesSheets();
    notes.ui.activeTab = "storyteller";
  }
  const isInBar = Boolean(button.closest?.(".story-phase-bar, .story-dock"));
  renderNotesPage();
  if (game.endedAt) showOnScreen(".story-grimoire, [data-story-ended]");
  else if (isInBar) showOnScreen(PAGE_START);
  // 继续对局 stands where 结束对局 was: the second tap of a double tap must not take the first one back.
  markPageChange(button);
}

export function handleStorytellerAction(action, button, notes) {
  if (action === "host-room") {
    import("../rooms/host.js").then(m => m.hostRoom()).catch(() => alert("加载失败，请刷新重试。"));
    return true;
  }
  if (action === "open-board") {
    openBoard();
    return true;
  }
  if (action.startsWith("plan-")) {
    applySetupPlan(button, action);
    return true;
  }
  if (action === "start-first-night") {
    const game = getActiveGame();
    if (game) {
      finishSettingUp(game);
      renderNotesPage();
      showOnScreen(PAGE_START);
      markPageChange(button);
    }
    return true;
  }
  if (action.startsWith("guide-")) {
    const game = getActiveGame();
    const wasSettingUp = isSettingUp(game);
    const hadHint = Boolean(document.querySelector(ENDING));
    const next = runNightGuide(game, action, button);
    // The guide stands under the setup until it is used; from then on it comes first.
    if (next) finishSettingUp(game);
    if (next === "dawn") {
      advancePhase(notes);
      showOnScreen(DAY_START);
    } else if (next) {
      saveNotesState();
      renderNotesPage();
      const isNewHint = !hadHint && Boolean(document.querySelector(ENDING));
      if (wasSettingUp || isNewHint || !["guide-auto", "guide-mark", "guide-succeed"].includes(action)) showOnScreen("[data-guide]");
      if (action === "guide-auto") return true;
    }
    if (next === "dawn") markPageChange(button);
    else if (next) markScreenChange(button);
    return true;
  }
  if (action === "begin-night" || action === "begin-day") {
    const game = getActiveGame();
    if (game?.phaseType === (action === "begin-night" ? "day" : "night")) {
      advancePhase(notes);
      showOnScreen(action === "begin-night" ? PAGE_START : DAY_START);
      markPageChange(button);
    }
    return true;
  }
  if (action === "heir-succeed") {
    const game = getActiveGame();
    if (game && !isStoryShielded(game) && toggleHeir(game, button.dataset.playerId)) saveNotesState();
    renderNotesPage();
    markPageChange(button);
    return true;
  }
  if (action === "ignore-ending") {
    notes.ui.ignoredEnding = button.dataset.ending || "";
    renderNotesPage();
    markPageChange(button);
    return true;
  }
  if (action === "toggle-story-privacy") {
    const game = getActiveGame();
    if (game) {
      toggleStoryShield(game);
      renderNotesPage();
    }
    return true;
  }

  if (action === "random-assign-roles") {
    assignRandomStorytellerRoles();
    return true;
  }

  if (action === "clear-assignments") {
    clearStorytellerAssignments();
    return true;
  }

  if (action === "select-story-player") {
    notes.ui.selectedPlayerId = button.dataset.playerId || "";
    notes.ui.ringPlayerId = notes.ui.selectedPlayerId;
    // 改身份 opens the sheet on that field.
    notes.ui.storyEdit = button.dataset.edit || "";
    notes.ui.playerSheetOpen = !isSeatEditorBeside();
    if (notes.ui.playerSheetOpen) noteSheetTrigger("story-player", button);
    renderNotesPage();
    return true;
  }

  if (action === "close-story-player") {
    notes.ui.playerSheetOpen = false;
    renderNotesPage();
    return true;
  }

  // One of a few values of a seat's field, as a select of the same field would write it (handleNotesFieldChange).
  if (action === "set-story-field") {
    const { playerId, field, value } = button.dataset;
    updatePlayerField(playerId, field, value);
    persistPlayerDraft(playerId);
    renderNotesPage();
    // 记死亡 is 改回存活 now: the second tap of a double tap must not bring the player back.
    if (button.closest?.(".story-dock")) markScreenChange(button);
    return true;
  }

  if (action === "toggle-story-marker") {
    const playerId = button.dataset.playerId || "";
    if (togglePlayerStoryMarker(playerId, button.dataset.marker || "")) {
      persistPlayerDraft(playerId);
    }
    renderNotesPage();
    return true;
  }

  return false;
}

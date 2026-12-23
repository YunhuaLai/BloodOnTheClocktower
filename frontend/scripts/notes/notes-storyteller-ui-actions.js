import {
  persistPlayerDraft,
  togglePlayerStoryMarker,
} from "./notes-player-actions.js";
import { renderNotesPage } from "./notes-shell.js";
import {
  assignRandomStorytellerRoles,
  applySetupPlan,
  clearStorytellerAssignments,
} from "./notes-storyteller-actions.js";
import { getActiveGame, saveNotesState } from "../notes-state.js";

import { openBoard } from "./notes-board.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { toggleStoryShield } from "./notes-story-shield.js";
import { getGuideField, refreshToldMessage, runNightGuide, updateNightGuideDraft } from "./notes-storyteller-guide.js";
import { markScreenChange } from "./notes-storyteller-tap-guard.js";
import { finishSettingUp, isSeatEditorBeside, isSettingUp } from "./notes-storyteller-view.js";
import { handleTimelineAction } from "./notes-timeline-actions.js";

export { openNextGuideSeat } from "./notes-storyteller-guide.js";

export function handleStorytellerFieldChange(target, committed) {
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

// Each step starts at the top of the screen, wherever the page was scrolled to; at once, not gliding there.
function showOnScreen(selector) {
  document.querySelector(selector)?.scrollIntoView?.({ block: "start", behavior: "instant" });
}

// The same step as the + in the header, snapshot of the ended phase included.
function advancePhase(notes) {
  notes.ui.activeTab = "storyteller";
  handleTimelineAction("advance-phase", { dataset: { step: "1" } }, getActiveGame());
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
      showOnScreen("[data-guide], .story-phase-bar");
      markScreenChange(button);
    }
    return true;
  }
  if (action.startsWith("guide-")) {
    const game = getActiveGame();
    const wasSettingUp = isSettingUp(game);
    const next = runNightGuide(game, action, button);
    // The guide stands under the setup until it is used; from then on it comes first.
    if (next) finishSettingUp(game);
    if (next === "dawn") {
      advancePhase(notes);
      showOnScreen("[data-story-day]");
    } else if (next) {
      saveNotesState();
      renderNotesPage();
      if (wasSettingUp || !["guide-auto", "guide-mark"].includes(action)) showOnScreen("[data-guide]");
      if (action === "guide-auto") return true;
    }
    if (next) markScreenChange(button);
    return true;
  }
  if (action === "begin-night" || action === "begin-day") {
    const game = getActiveGame();
    if (game?.phaseType === (action === "begin-night" ? "day" : "night")) {
      advancePhase(notes);
      showOnScreen(action === "begin-night" ? "[data-guide]" : "[data-story-day]");
      markScreenChange(button);
    }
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

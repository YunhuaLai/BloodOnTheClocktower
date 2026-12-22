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
import { createDefaultStorytellerState, getActiveGame, saveNotesState } from "../notes-state.js";

import { openBoard } from "./notes-board.js";
import { runNightGuide, updateNightGuideDraft } from "./notes-storyteller-render.js";

export function handleStorytellerFieldChange(target, committed) {
  if (!target.closest?.("[data-guide]")) return false;
  // `input` has saved it already; a `change` fired by a redraw would write the previous step back.
  const key = !committed && updateNightGuideDraft(getActiveGame(), target);
  if (key) saveNotesState({ historyGroup: "guide:" + key });
  return true;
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
  if (action.startsWith("guide-")) {
    if (runNightGuide(getActiveGame(), action, button)) {
      saveNotesState();
      renderNotesPage();
    }
    return true;
  }
  if (action === "toggle-story-privacy") {
    const game = getActiveGame();
    if (game) {
      game.storyteller = {
        ...createDefaultStorytellerState(),
        ...(game.storyteller || {}),
        privacyShield: !game.storyteller?.privacyShield,
      };
      saveNotesState();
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

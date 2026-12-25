import { normalizeNotesTab, saveNotesState } from "../notes-state.js";
import {
  addTravellerToGame,
  exportActiveGame,
  handleDeleteGame,
  removeTravellerFromGame,
} from "./notes-game-actions.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { isSplitLayout, renderNotesPage } from "./notes-shell.js";
import { markScreenChange } from "./notes-storyteller-tap-guard.js";

// A tab starts at its own top: the page keeps its scroll position when it is drawn again, which would be somewhere in the
// middle of the other tab. A page scrolled less far than that stays where it is.
function showTabStart() {
  const content = document.querySelector(".notes-tab-content");
  const margin = Number.parseFloat(content && window.getComputedStyle?.(content).scrollMarginTop) || 0;
  if (content?.getBoundingClientRect?.().top < margin) {
    content.scrollIntoView({ block: "start", behavior: "instant" });
  }
}

// The day's panel from its heading on; after many nominations 新增提名, which comes after them, matters more.
function showNominations() {
  const panel = document.querySelector("#notesDayRecordPanel");
  const addButton = panel?.querySelector?.(".notes-nomination-add");
  panel?.scrollIntoView?.({ block: "start", behavior: "instant" });
  addButton?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  addButton?.focus?.({ preventScroll: true });
}

export function handleRoomAction(action, button, notes, game) {
  if (action === "delete-game") {
    handleDeleteGame(notes, game);
    return true;
  }

  if (action === "export-game") {
    exportActiveGame();
    return true;
  }

  if (action === "add-traveller") {
    if (
      addTravellerToGame(
        document.querySelector("#travellerRoleInput")?.value || "",
        document.querySelector("#travellerJoinedDayInput")?.value || null,
      )
    ) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "remove-traveller") {
    if (removeTravellerFromGame(button.dataset.playerId || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "save-game") {
    // Player edits are already saved as they are made; this writes them out at once.
    saveNotesState({ immediate: true, touch: false });
    renderNotesPage();
    return true;
  }

  if (action === "switch-tab") {
    const tab = normalizeNotesTab(button.dataset.tab);
    const isOtherTab = notes.ui.activeTab !== tab;
    const toNominations = button.dataset.show === "nominations";
    notes.ui.activeTab = tab;
    notes.ui.scriptSheetOpen = false;
    notes.ui.playerSheetOpen = false;
    // Today's nominations, not those of a past day being filled in.
    if (toNominations) notes.ui.timelineEditDay = 0;
    renderNotesPage();
    if (toNominations) {
      showNominations();
      markScreenChange(button);
    } else if (isOtherTab && !isSplitLayout(game)) {
      showTabStart();
    }
    return true;
  }

  if (action === "toggle-script-sheet") {
    notes.ui.scriptSheetOpen = !notes.ui.scriptSheetOpen;
    if (notes.ui.scriptSheetOpen) noteSheetTrigger("script", button);
    renderNotesPage();
    return true;
  }

  if (action === "close-script-sheet") {
    notes.ui.scriptSheetOpen = false;
    renderNotesPage();
    return true;
  }

  return false;
}

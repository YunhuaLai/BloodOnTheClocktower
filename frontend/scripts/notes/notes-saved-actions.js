import {
  clearSavedGameSelection,
  deleteSavedGames,
  openGameById,
  selectAllSavedGames,
  toggleGameFavorite,
  toggleSavedGameSelection,
} from "./notes-game-actions.js";
import { getShownSavedGames } from "./notes-home-render.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { renderNotesPage } from "./notes-shell.js";

/** What is typed in the search box. Games it no longer shows are not left selected: 删除 would take them unseen. */
export function setSavedQuery(notes, query) {
  notes.ui.savedQuery = query;
  if (!notes.ui.selectedSavedGameIds?.length) return;
  const shown = new Set(getShownSavedGames(notes).map((game) => game.id));
  notes.ui.selectedSavedGameIds = notes.ui.selectedSavedGameIds.filter((id) => shown.has(id));
}

export function handleSavedGameAction(action, button, notes) {
  if (action === "open-current-game" || action === "open-game") {
    openGameById(button.dataset.gameId || notes.activeGameId);
    return true;
  }

  // The save alert's 删除旧对局.
  if (action === "view-saved") {
    notes.ui.savedSelecting = notes.games.length > 0;
    renderNotesPage();
    document.querySelector("#notesSavedSection")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    return true;
  }

  if (action === "open-home-more" || action === "open-saved-menu") {
    notes.ui.menu = action === "open-saved-menu" ? "saved-menu" : "home-more";
    notes.ui.menuGameId = button.dataset.gameId || "";
    noteSheetTrigger(notes.ui.menu, button);
    renderNotesPage();
    return true;
  }

  if (action === "toggle-saved-search") {
    notes.ui.savedSearchOpen = !notes.ui.savedSearchOpen;
    notes.ui.savedQuery = "";
    renderNotesPage();
    document.querySelector("#savedSearchInput")?.focus?.();
    return true;
  }

  if (action === "start-saved-selection" || action === "end-saved-selection") {
    notes.ui.savedSelecting = action === "start-saved-selection";
    notes.ui.selectedSavedGameIds = [];
    renderNotesPage();
    return true;
  }

  if (action === "toggle-game-favorite") {
    toggleGameFavorite(notes, button.dataset.gameId || "");
    return true;
  }

  if (action === "toggle-saved-selection") {
    toggleSavedGameSelection(
      notes,
      button.dataset.gameId || "",
      Boolean(button.checked),
    );
    return true;
  }

  if (action === "select-all-saved-games") {
    selectAllSavedGames(notes, getShownSavedGames(notes));
    return true;
  }

  if (action === "clear-saved-selection") {
    clearSavedGameSelection(notes);
    return true;
  }

  if (action === "delete-saved-game") {
    deleteSavedGames(notes, [button.dataset.gameId || ""], "删除这个对局？");
    return true;
  }

  if (action === "delete-selected-games") {
    deleteSavedGames(notes, notes.ui.selectedSavedGameIds || []);
    return true;
  }

  return false;
}

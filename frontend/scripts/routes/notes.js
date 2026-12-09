// The /notes page (对局笔记), loaded on demand by router.js with import("./routes/notes.js"): the home
// page and the encyclopedia never need these modules, which are most of the app's code. The server
// preloads this module's static imports in the page shell of /notes (backend/offline-manifest.js:
// scripts/routes/<name>.js belongs to the route /<name>), so opening /notes directly still fetches
// everything in one round.

import { handleNotesAction, handleNotesFieldChange, handleNotesImportFile, handleSetupScriptImportFile } from "../notes-actions.js";
import { createSetupDraftFromGames, ensureNotesState } from "../notes-state.js";
import { initCloudSync, onCloudChange, takeCloudDataChange } from "../notes/notes-cloud.js";
import { handleCloudFormSubmit } from "../notes/notes-cloud-actions.js";
import { refreshCloudPanel } from "../notes/notes-cloud-render.js";
import { deleteSavedGames, openGameById, toggleGameFavorite } from "../notes/notes-game-actions.js";
import { releaseNotesSheet } from "../notes/notes-sheet.js";
import { renderNotesPage } from "../notes/notes-shell.js";

export {
  deleteSavedGames,
  handleCloudFormSubmit,
  handleNotesAction,
  handleNotesFieldChange,
  handleNotesImportFile,
  handleSetupScriptImportFile,
  releaseNotesSheet,
  toggleGameFavorite,
};

// Renders /notes (the catalog is already loaded). previousPath is the page the app showed before
// ("/notes/" counts as /notes).
let cloudStarted = false;

function isNotesPageShown() {
  const segments = window.location.pathname.split("/").filter(Boolean);
  return segments.length === 1 && segments[0] === "notes";
}

// 云同步 starts the first time /notes is shown. A sync that changed the games redraws the saved-games
// list on the home screen; the game being played is never redrawn under the user (see notes-cloud.js).
function startCloudSync() {
  if (cloudStarted) {
    return;
  }
  cloudStarted = true;
  onCloudChange(() => {
    const changed = takeCloudDataChange();
    if (!isNotesPageShown()) {
      return;
    }
    const screen = ensureNotesState().ui.screen;
    if (changed && screen === "home") {
      renderNotesPage();
      return;
    }
    refreshCloudPanel();
  });
  initCloudSync();
}

export function renderNotesRoute(previousPath) {
  startCloudSync();
  const notes = ensureNotesState();
  const params = new URLSearchParams(window.location.search);
  const shouldCreate = params.get("create") === "1";
  const requestedGameId = params.get("game") || "";

  // /notes?game=<id>: the home page's "continue" links open that saved game directly.
  if (!shouldCreate && notes.games.some((game) => game.id === requestedGameId)) {
    window.history.replaceState({}, "", "/notes");
    openGameById(requestedGameId);
    return;
  }

  if (shouldCreate) {
    notes.ui.creatingGame = true;
    notes.ui.screen = "setup";
    notes.ui.setupDraft = createSetupDraftFromGames(notes.games);
    window.history.replaceState({}, "", "/notes");
  } else if (String(previousPath || "").replace(/\/+$/, "") !== "/notes") {
    // Coming back from an encyclopedia page mid-game (the 百科 link in the stage bar) resumes that game;
    // a fresh page load still starts on the saved-games list.
    const resumeGame = Boolean(previousPath) && notes.ui.screen === "game";
    if (notes.ui.screen !== "setup" && !resumeGame) {
      notes.ui.screen = "home";
    }
  }
  renderNotesPage();
}

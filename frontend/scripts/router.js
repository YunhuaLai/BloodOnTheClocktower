import { renderLoadError, renderNotFound, renderRoleDetail, renderScriptDetail, renderTermDetail } from "./catalog-details.js";
import { ensureCatalogDetail, ensureFullCatalog, loadBootstrapCatalog, loadHomeCatalog } from "./catalog-data.js";
import { renderHome } from "./catalog-home.js";
import {
  renderRoleIndex,
  renderRoles,
  renderScriptIndex,
  renderScripts,
  renderTermIndex,
  resetRoleRenderLimit,
  resetScriptRenderLimit,
  showMoreRoles,
  showMoreScripts,
  syncFilterButtons,
} from "./catalog-indexes.js";
import {
  handleNotesAction,
  handleNotesFieldChange,
  handleNotesImportFile,
} from "./notes-actions.js";
import { deleteSavedGames, openGameById, toggleGameFavorite } from "./notes/notes-game-actions.js";
import { createSetupDraftFromGames, ensureNotesState, flushNotesState } from "./notes-state.js";
import { releaseNotesSheet } from "./notes/notes-sheet.js";
import { renderNotesPage } from "./notes/notes-shell.js";
import { app, state } from "./state.js";

let savedSwipeState = null;
let suppressSavedSwipeClick = false;
let roleSearchTimer = null;
let scriptSearchTimer = null;

export function scrollToHash() {
  if (!window.location.hash) {
    window.scrollTo({ top: 0, behavior: "auto" });
    return;
  }

  requestAnimationFrame(() => {
    const target = document.querySelector(window.location.hash);
    if (target) {
      target.scrollIntoView();
    }
  });
}

// Marks the nav entry of the current section (role / script / term detail pages count as their index).
export function syncNavCurrent(section) {
  document.querySelectorAll?.(".nav a[data-nav]").forEach((link) => {
    if (link.dataset.nav === section) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

export async function renderRoute() {
  const previousPath = state.currentPath;
  const segments = window.location.pathname.split("/").filter(Boolean);
  const isNotesRoute = segments.length === 1 && segments[0] === "notes";
  state.currentPath = window.location.pathname;

  document.body.classList.toggle("notes-route", isNotesRoute);
  syncNavCurrent(segments[0] || "");
  if (!isNotesRoute) {
    // Left the game page (back button, a link) with a bottom sheet open: it is gone, so is its scroll lock.
    if (state.notes?.ui) {
      state.notes.ui.timelineComposeOpen = false;
      state.notes.ui.phasePickerOpen = false;
    }
    releaseNotesSheet();
  }

  if (!segments.length) {
    await loadHomeCatalog();
    renderHome();
    return;
  }

  window.scrollTo({ top: 0, behavior: "auto" });

  if (segments.length === 1 && segments[0] === "scripts") {
    await loadBootstrapCatalog();
    renderScriptIndex();
    return;
  }

  if (segments.length === 1 && segments[0] === "roles") {
    await loadBootstrapCatalog();
    renderRoleIndex();
    return;
  }

  if (segments.length === 1 && segments[0] === "terms") {
    await loadBootstrapCatalog();
    renderTermIndex();
    return;
  }

  if (segments.length === 1 && segments[0] === "notes") {
    await ensureFullCatalog();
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
    } else if (previousPath !== "/notes") {
      // Coming back from an encyclopedia page mid-game (the 百科 link in the stage bar) resumes that game;
      // a fresh page load still starts on the saved-games list.
      const resumeGame = Boolean(previousPath) && notes.ui.screen === "game";
      if (notes.ui.screen !== "setup" && !resumeGame) {
        notes.ui.screen = "home";
      }
    }
    renderNotesPage();
    return;
  }

  if (segments.length === 2 && segments[0] === "scripts") {
    await ensureCatalogDetail("scripts", segments[1]);
    renderScriptDetail(segments[1]);
    return;
  }

  if (segments.length === 2 && segments[0] === "roles") {
    await ensureCatalogDetail("roles", segments[1]);
    renderRoleDetail(segments[1]);
    return;
  }

  if (segments.length === 2 && segments[0] === "terms") {
    await ensureCatalogDetail("terms", segments[1]);
    renderTermDetail(segments[1]);
    return;
  }

  renderNotFound();
}

function navigateTo(url) {
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (url !== current) {
    window.history.pushState({}, "", url);
  }
  renderRoute().catch((error) => {
    console.error(error);
    renderLoadError();
  });
}

async function loadInitialCatalog() {
  app.innerHTML = `
    <section class="section" aria-live="polite" aria-busy="true">
      <div class="empty-state">正在加载资料…</div>
    </section>
  `;
  try {
    await renderRoute();
  } catch (error) {
    console.error(error);
    renderLoadError();
  }
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-link]");
  if (!link) {
    return;
  }

  const url = new URL(link.href);
  if (url.origin !== window.location.origin) {
    return;
  }

  event.preventDefault();
  navigateTo(`${url.pathname}${url.search}${url.hash}`);
});

document.addEventListener("click", (event) => {
  const button = event.target.closest(".filter");
  if (!button) {
    return;
  }

  state.activeFilter = button.dataset.filter;
  resetRoleRenderLimit();
  syncFilterButtons();
  renderRoles();
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-catalog-action]");
  if (!button) {
    return;
  }

  event.preventDefault();
  if (button.dataset.catalogAction === "more-scripts") {
    showMoreScripts();
  } else if (button.dataset.catalogAction === "more-roles") {
    showMoreRoles();
  } else if (button.dataset.catalogAction === "toggle-role-scope") {
    state.roleScope = state.roleScope === "all" ? "published" : "all";
    resetRoleRenderLimit();
    renderRoles();
  }
});

document.addEventListener("click", (event) => {
  if (suppressSavedSwipeClick && event.target.closest(".notes-saved-item")) {
    suppressSavedSwipeClick = false;
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  const button = event.target.closest("[data-notes-action]");
  if (!button) {
    return;
  }

  if (button.type !== "checkbox") {
    event.preventDefault();
  }
  handleNotesAction(button);
});

document.addEventListener("input", (event) => {
  if (event.target.id === "scriptSearchInput") {
    state.scriptQuery = event.target.value;
    resetScriptRenderLimit();
    window.clearTimeout(scriptSearchTimer);
    scriptSearchTimer = window.setTimeout(renderScripts, 180);
    return;
  }

  if (event.target.id === "searchInput") {
    resetRoleRenderLimit();
    window.clearTimeout(roleSearchTimer);
    roleSearchTimer = window.setTimeout(renderRoles, 180);
    return;
  }

  if (event.target.closest(".notes-setup, .notes-shell, .notes-home")) {
    handleNotesFieldChange(event.target);
  }
});

// Enter in a lone text field would submit the create form and reload the page; creating is a button.
document.addEventListener("submit", (event) => {
  if (event.target.id === "notesSetupForm") {
    event.preventDefault();
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-notes-import]")) {
    void handleNotesImportFile(event.target);
    return;
  }

  if (event.target.id === "scriptStatusFilter") {
    state.scriptStatusFilter = event.target.value;
    resetScriptRenderLimit();
    renderScripts();
    return;
  }

  if (event.target.id === "scriptLevelFilter") {
    state.scriptLevelFilter = event.target.value;
    resetScriptRenderLimit();
    renderScripts();
    return;
  }

  if (event.target.id === "scriptSort") {
    state.scriptSort = event.target.value;
    resetScriptRenderLimit();
    renderScripts();
    return;
  }

  if (event.target.closest(".notes-setup, .notes-shell, .notes-home")) {
    handleNotesFieldChange(event.target, true);
  }
});

// Role-info segment and stepper buttons, and the buttons of a 玩家 list row or the player sheet (typing a
// claim or extra info and then tapping a seat number, status or tag), keep focus where it is: blurring a
// typed field would fire `change`, re-render the page before the tap's click, and drop the click. The
// `input` event has already saved what was typed.
document.addEventListener("mousedown", (event) => {
  if (event.target.closest(".notes-roleinfo-step, .notes-roleinfo-segment, .notes-roleinfo-ability-toggle, .story-truth-chip, .notes-overview-row button, .notes-player-sheet button")) {
    event.preventDefault();
  }
});

document.addEventListener("pointerdown", (event) => {
  const swipe = event.target.closest("[data-swipe-game-id]");
  if (
    !swipe ||
    event.target.closest(".notes-saved-check, .notes-saved-star, .notes-saved-delete")
  ) {
    return;
  }

  savedSwipeState = {
    swipe,
    gameId: swipe.dataset.swipeGameId,
    startX: event.clientX,
    startY: event.clientY,
    deltaX: 0,
    dragging: false,
    pointerId: event.pointerId,
  };
});

document.addEventListener("pointermove", (event) => {
  if (!savedSwipeState || savedSwipeState.pointerId !== event.pointerId) {
    return;
  }

  const deltaX = event.clientX - savedSwipeState.startX;
  const deltaY = event.clientY - savedSwipeState.startY;
  if (!savedSwipeState.dragging && Math.abs(deltaX) < 12) {
    return;
  }

  if (!savedSwipeState.dragging && Math.abs(deltaY) > Math.abs(deltaX)) {
    savedSwipeState = null;
    return;
  }

  savedSwipeState.dragging = true;
  savedSwipeState.deltaX = Math.max(-120, Math.min(120, deltaX));
  savedSwipeState.swipe.classList.add("is-swiping");
  savedSwipeState.swipe.style.transform = `translateX(${savedSwipeState.deltaX}px)`;
});

document.addEventListener("pointerup", (event) => {
  if (!savedSwipeState || savedSwipeState.pointerId !== event.pointerId) {
    return;
  }

  const { swipe, gameId, deltaX, dragging } = savedSwipeState;
  savedSwipeState = null;
  swipe.classList.remove("is-swiping");
  swipe.style.transform = "";

  if (dragging) {
    suppressSavedSwipeClick = true;
  }

  if (!dragging || Math.abs(deltaX) < 72) {
    return;
  }

  const notes = ensureNotesState();
  if (deltaX > 0) {
    toggleGameFavorite(notes, gameId);
  } else {
    deleteSavedGames(notes, [gameId], "删除这个对局？");
  }
});

window.addEventListener("popstate", () => {
  renderRoute().catch((error) => {
    console.error(error);
    renderLoadError();
  });
});

window.addEventListener("pagehide", flushNotesState);

export function startApp() {
  loadInitialCatalog();
}

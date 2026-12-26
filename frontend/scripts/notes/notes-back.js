import { state } from "../state.js";
import { isIncomingShareActive } from "./notes-share.js";

/**
 * The phone's back button (and iPhone's edge swipe) on /notes: it closes what is on top (a dialog, a sheet, then
 * the game itself, back to the saved-games list) before it leaves the page.
 *
 * All of these share one address, so the browser only knows about them if there is a history entry for each. The
 * page is not asked to announce what it opens and closes. After every render, and whenever a <dialog> opens or
 * closes, the number of open layers is compared with the level written in the current entry: missing entries are
 * added, and those of layers closed by a button on the page are gone back over, so they never pile up.
 *
 * An entry holds { notesLevel, notesRun } and nothing else: no game, no id, no token.
 */

// How long to wait for the browser to go back over entries before taking the current one as it is.
const TRAVERSAL_MS = 1000;

let page = null; // { goToList, reopen } while /notes is on screen
let settling = 0;
let traversal = 0; // our own history.go() under way
let dialogs = []; // open ones, the last opened at the end
let dialogWatch = null;
let lastScreen = null; // { screen, gameId } last shown above the list, for the forward button
let run = 0; // tells the entries of one stretch on /notes from those of an earlier one

const isNotesAddress = () => /^\/notes\/?$/.test(window.location?.pathname || "");

/**
 * Whether the address asks routes/notes.js for something: a shared game, one of the saved games, the setup form, the
 * list with 导入备份.
 * panel, room, replay and script only count together with those. Anything else says nothing about the page: links
 * forwarded in WeChat, for one, come with from= and isappinstalled=, and keep them in every entry.
 */
function isRouteRequest() {
  const params = new URLSearchParams(window.location.search);
  return params.has("share") || Boolean(params.get("game")) || params.get("create") === "1" || params.get("import") === "1";
}

/** The level written in the current history entry; null when it is not one of ours. */
export function getEntryLevel() {
  const level = window.history?.state?.notesLevel;
  return Number.isInteger(level) && level >= 0 ? level : null;
}

function getScreen() {
  const { ui, games = [], activeGameId } = state.notes || {};
  if (ui?.screen === "setup") return { screen: "setup", gameId: "" };
  if (ui?.screen === "game" && games.some((game) => game.id === activeGameId)) return { screen: "game", gameId: activeGameId };
  return null;
}

function getOpenDialogs() {
  const open = [...(document.querySelectorAll?.("dialog[open]") || [])];
  dialogs = [...dialogs.filter((dialog) => open.includes(dialog)), ...open.filter((dialog) => !dialogs.includes(dialog))];
  return dialogs;
}

const getSheet = () => document.querySelector?.("[data-notes-sheet]") || null;

function getOpenLevel() {
  // The preview of a shared game (?share=) is a page of its own.
  if (isIncomingShareActive()) return 0;
  return (getScreen() ? 1 : 0) + (getSheet() ? 1 : 0) + getOpenDialogs().length;
}

// The address is passed along unchanged; the entry gets no more than these two numbers.
function writeEntry(method, level) {
  const { pathname, search, hash } = window.location;
  window.history[method]({ notesLevel: level, notesRun: run }, "", `${pathname}${search || ""}${hash || ""}`);
}

function settle() {
  settling = 0;
  if (typeof window === "undefined" || !page || traversal || !isNotesAddress()) return;
  lastScreen = getScreen() || lastScreen;

  const wanted = getOpenLevel();
  let level = getEntryLevel();
  if (level === null) {
    run = Date.now();
    level = 0;
    writeEntry("replaceState", level);
  } else {
    run = window.history.state.notesRun; // After a refresh the entry is all that is left.
  }
  if (wanted < level) {
    traversal = setTimeout(() => {
      traversal = 0;
      if (typeof window !== "undefined" && page && isNotesAddress()) writeEntry("replaceState", getOpenLevel());
    }, TRAVERSAL_MS);
    window.history.go(wanted - level);
    return;
  }
  while (level < wanted) {
    level += 1;
    writeEntry("pushState", level);
  }
}

/** Something may have opened or closed. Waits for the current click to finish: one layer often replaces another. */
export function scheduleNotesBack() {
  if (page && !settling) settling = setTimeout(settle, 0);
}

function closeDialog(dialog) {
  // The same as Esc: a dialog in the middle of sending something may refuse.
  if (dialog.dispatchEvent(new Event("cancel", { cancelable: true })) && dialog.open) dialog.close();
}

function closeTopLayer() {
  const dialog = getOpenDialogs().at(-1);
  if (dialog) {
    closeDialog(dialog);
    return;
  }
  const sheet = getSheet();
  if (sheet) {
    sheet.querySelector("[data-sheet-close]")?.click();
    return;
  }
  page.goToList();
}

/**
 * The browser went to another history entry. Returns whether that was a step inside this page, which is then
 * done; otherwise the router draws the address as usual.
 */
export function handleNotesPop() {
  const isOwnStep = traversal !== 0;
  clearTimeout(traversal);
  traversal = 0;
  const level = getEntryLevel();
  if (!page || level === null || !isNotesAddress() || isRouteRequest() || isIncomingShareActive()) return false;

  const isSameRun = window.history.state.notesRun === run;
  run = window.history.state.notesRun;
  if (!isOwnStep) {
    let open = getOpenLevel();
    if (level < open) {
      // What is being typed is saved first, as when another control is tapped.
      if (document.activeElement?.matches?.("input, textarea")) document.activeElement.blur();
      while (level < open) {
        closeTopLayer();
        const left = getOpenLevel();
        if (left >= open) break; // It stays open: settle() puts its entry back.
        open = left;
      }
    } else if (level > 0 && open === 0 && isSameRun) {
      // Forward from the list. An entry of an earlier stretch is reached by going back: the list stays.
      reopenLastScreen();
    }
  }
  scheduleNotesBack();
  return true;
}

/** Shows the game or the setup form that was last on screen, if it is still there. */
export function reopenLastScreen() {
  if (lastScreen && !getScreen()) page?.reopen(lastScreen);
}

/** /notes is on screen from now on. goToList() closes the game or the setup form, reopen({ screen, gameId }) shows it again. */
export function enterNotesBack({ goToList, reopen }) {
  page = { goToList, reopen };
  // Going back over a closed sheet must not scroll the page: each screen looks after its own position.
  if (window.history && "scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  if (!dialogWatch && typeof MutationObserver === "function" && document.body) {
    dialogWatch = new MutationObserver(() => {
      const before = dialogs;
      const after = getOpenDialogs();
      if (before.length !== after.length || before.some((dialog, index) => dialog !== after[index])) scheduleNotesBack();
    });
    dialogWatch.observe(document.body, { attributes: true, attributeFilter: ["open"], childList: true, subtree: true });
  }
}

/** Another page is shown. */
export function leaveNotesBack() {
  if (!page) return;
  page = null;
  clearTimeout(settling);
  clearTimeout(traversal);
  settling = 0;
  traversal = 0;
  dialogs = [];
  dialogWatch?.disconnect();
  dialogWatch = null;
  if (window.history && "scrollRestoration" in window.history) window.history.scrollRestoration = "auto";
}

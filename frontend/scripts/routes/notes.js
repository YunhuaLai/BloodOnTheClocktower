// The /notes page (对局笔记), loaded on demand by router.js with import("./routes/notes.js"): the home
// page and the encyclopedia never need these modules, which are most of the app's code. The server
// preloads this module's static imports in the page shell of /notes (backend/offline-manifest.js:
// scripts/routes/<name>.js belongs to the route /<name>), so opening /notes directly still fetches
// everything in one round.

import { commitTypedName, goToGameList, handleNotesAction as runNotesAction, handleNotesFieldChange as applyFieldChange, handleSetupScriptImportFile } from "../notes-actions.js";
import { ensureNotesState, findGuestCopy, getGuestGame, getNotesSpaceId, importGuestGame, onBeforeSpaceChange, onNotesSaved, onNotesSpaceChange, onNotesUnreadChange, prepareNotesSetup } from "../notes-state.js";
import { enterNotesBack, getEntryLevel, handleNotesPop as popNotesScreen, leaveNotesBack, reopenLastScreen, scheduleNotesBack } from "../notes/notes-back.js";
import { initCloudSync, onCloudChange, takeCloudDataChange } from "../notes/notes-cloud.js";
import { handleCloudFormSubmit } from "../notes/notes-cloud-actions.js";
import { refreshCloudPanel } from "../notes/notes-cloud-render.js";
import { clearIncomingShare, closeSharePanel, loadIncomingShare, onShareChange, openSharePanel, takeShareReturn } from "../notes/notes-share.js";
import { refreshSharePanel } from "../notes/notes-share-render.js";
import { releaseNotesSheet, syncNotesSheet } from "../notes/notes-sheet.js";
import { keepNotesStorage } from "../notes/notes-storage-usage.js";
import { isNameInput, isTyping, noteComposition, retireInput } from "../notes/notes-name-typing.js";
import { deleteSavedGames, openGameById, selectSetupScript, toggleGameFavorite } from "../notes/notes-game-actions.js";
import { onBeforeDraw, renderNotesPage } from "../notes/notes-shell.js";
import { enterNotes, roomToReopen } from "../rooms/status.js";
import { state } from "../state.js";

export {
  deleteSavedGames,
  handleCloudFormSubmit,
  handleSetupScriptImportFile,
  leaveNotesBack,
  noteComposition,
  releaseNotesSheet,
  toggleGameFavorite,
};

// A field of a sheet reports its change just before the focus moves to the next field. Drawing the page at that
// moment would take the next field away and fold the phone's keyboard, so it waits until the focus has arrived;
// captureSheetFocus (notes-sheet.js) then keeps it there.
const SHEET_TEXT = ".notes-player-sheet :is(input, textarea), .notes-record-sheet :is(input, textarea)";
let waitingChange = null;
let isCommitting = false;

function applyWaitingChange() {
  if (!waitingChange) return;
  const { target, timer } = waitingChange;
  clearTimeout(timer);
  waitingChange = null;
  if (isNotesPageShown()) applyFieldChange(target, true);
}

// The buttons of the sheet leave the focus in the field (router.js), so what was just typed there has reported no
// change yet, and the button's own redraw would drop it. Some browsers report it while that field is being removed.
// So do those of the 玩家 tab, the bars and the storyteller's seats, where only a name is still to be saved. Returns whether
// it was a name that is not to be saved (commitTypedName).
function commitTypedText() {
  const field = document.activeElement;
  if (!field?.matches) return false;
  const isChanged = field.value !== field.defaultValue;
  // Also a name typed back to what it was: the button may change it, and the redraw would write the typed one again.
  const isDropped = isNameInput(field) && (isChanged || isTyping(field)) && commitTypedName(field) === "dropped";
  if (!isChanged || !field.matches(SHEET_TEXT)) return isDropped;
  isCommitting = true;
  try {
    applyFieldChange(field, true);
  } finally {
    isCommitting = false;
  }
  return isDropped;
}

/** The page goes to the background ("hidden") or away ("closing"): saves the name being typed as far as it is one. */
export function saveTypedName(when) {
  const field = document.activeElement;
  if (isNameInput(field) && isTyping(field)) commitTypedName(field, when);
}

// The page is drawn again with a name still being typed, because the layout changed (turning a tablet, dragging the
// window's edge), another page is opened or the account signed out: the field goes with it. What was typed must be in the
// game before the page is put together, and before the games of another space take the place of these. Some browsers
// report a change while the field is removed, which would come too late, and some do not.
function settleTypedName() {
  const field = document.activeElement;
  if (!isNameInput(field)) return;
  saveTypedName("redraw");
  retireInput(field);
}
onBeforeDraw(settleTypedName);
onBeforeSpaceChange(settleTypedName);

export function handleNotesFieldChange(target, refreshInterface = false) {
  if (isCommitting) return;
  applyWaitingChange();
  // Now, not after the wait: whether the name is final shows only at this moment, and the page may be gone by then.
  if (refreshInterface && isNameInput(target) && !["settled", "handled"].includes(commitTypedName(target))) return;
  if (refreshInterface && target.matches?.(SHEET_TEXT)) {
    waitingChange = { target, timer: setTimeout(applyWaitingChange, 0) };
    return;
  }
  applyFieldChange(target, refreshInterface);
}

/** The focus has left a field. A name still waiting there reports no change if the window was away in between. */
export function handleNotesFieldLeave(target) {
  if (!isCommitting && isNameInput(target) && isTyping(target)) handleNotesFieldChange(target, true);
}

export function handleNotesAction(button) {
  applyWaitingChange();
  // 撤销 takes back the letters just typed. They are not in the game: the step before them stays.
  if (commitTypedText() && button.dataset.notesAction === "undo") {
    renderNotesPage();
    return;
  }
  runNotesAction(button);
}

/** See notes-back.js. When the address leads to another page, a name still being typed is saved first. */
export function handleNotesPop() {
  const isInside = popNotesScreen();
  if (!isInside) settleTypedName();
  return isInside;
}

// The browser's forward button, from the saved-games list back to what was open.
function reopenScreen({ screen, gameId }) {
  const { ui, games, activeGameId } = ensureNotesState();
  if (screen === "setup") {
    ui.creatingGame = true;
    ui.screen = "setup";
    prepareNotesSetup(state.notes);
    renderNotesPage();
  } else if (gameId === activeGameId) {
    ui.screen = "game";
    renderNotesPage();
  } else if (games.some((game) => game.id === gameId)) {
    openGameById(gameId);
  }
}

// Renders /notes (the catalog is already loaded). previousPath is the page the app showed before
// ("/notes/" counts as /notes).
let cloudStarted = false;
let shareStarted = false;

function isNotesPageShown() {
  const segments = window.location.pathname.split("/").filter(Boolean);
  return segments.length === 1 && segments[0] === "notes";
}

// 云同步 starts the first time /notes is shown. A sync that changed the games redraws the saved-games
// list on the home screen; the game being played is never redrawn under the user (see notes-cloud.js).
export function startCloudSync() {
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
  onNotesSaved(keepNotesStorage);
  // Games that turned up in IndexedDB after the page was drawn: only the saved-games list is redrawn.
  onNotesUnreadChange(({ added }) => {
    if (added && isNotesPageShown() && ensureNotesState().ui.screen === "home") renderNotesPage();
  });
  onNotesSpaceChange(() => {
    releaseNotesSheet();
    if (!isNotesPageShown()) return;
    const { pathname, search, hash } = window.location;
    const params = new URLSearchParams(search);
    if (params.has("share") || params.has("game")) {
      params.delete("share");
      params.delete("game");
      const query = params.toString();
      window.history.replaceState(window.history.state, "", `${pathname}${query ? `?${query}` : ""}${hash || ""}`);
    }
    renderNotesPage();
  });
}

// 对局分享: the 分享 sheet is redrawn in place when its link is ready; the ?share= page when the shared game
// has been read.
function startShareUpdates() {
  if (shareStarted) {
    return;
  }
  shareStarted = true;
  onShareChange((kind) => {
    if (!isNotesPageShown()) {
      return;
    }
    if (kind === "outgoing" && refreshSharePanel()) {
      syncNotesSheet();
      scheduleNotesBack();
      return;
    }
    renderNotesPage();
  });
}

// 从「多人房间」去登录再回来（?room=1），而这一局还留在游客空间：问一下，只把这一局导入账号。以前回答过「导入游客
// 对局？」的账号不会再看到那个问题，不问就会落到对局列表，也不知道为什么。已经导入过、只是换了 id 的（账号里删过同一个
// id 的对局），直接用那一份，不再导入第二份。返回它在账号里的 id。
function offerGuestGame(id) {
  if (!getNotesSpaceId()) return "";
  const game = getGuestGame(id);
  if (!game) {
    window.alert("当前账号里没有刚才那一局，也没能在这台设备的游客空间里找到它。可以退出登录后回到游客空间查看。");
    return "";
  }
  const copy = findGuestCopy(id);
  if (copy) return copy;
  if (!window.confirm(`「${game.title || "未命名对局"}」还在游客空间，当前账号里没有。把这一局导入账号并打开吗？\n选「取消」会留在游客空间，退出登录后能看到。`)) return "";
  const imported = importGuestGame(id);
  if (!imported) window.alert("导入没有成功，这一局仍在游客空间。请检查本机存储后重试。");
  return imported;
}

export function renderNotesRoute(previousPath) {
  enterNotes();
  enterNotesBack({ goToList: goToGameList, reopen: reopenScreen });
  startCloudSync();
  startShareUpdates();
  const notes = ensureNotesState();
  const params = new URLSearchParams(window.location.search);
  const shouldCreate = params.get("create") === "1";
  let requestedGameId = params.get("game") || "";
  const launch = state.pendingTeamGame;
  delete state.pendingTeamGame;
  const room = state.pendingRoomGame;
  delete state.pendingRoomGame;
  const shareToken = params.get("share");

  // Coming to /notes from another page: a 分享 sheet left open there is gone.
  closeSharePanel({ silent: true });

  // /notes?share=<令牌>: a game someone shared. It is read (no login needed) and previewed; nothing is saved
  // until the user picks 保存到本机 (notes-share-actions.js), which also takes ?share= out of the address.
  if (shareToken !== null) {
    void loadIncomingShare(shareToken);
    renderNotesPage();
    return;
  }
  clearIncomingShare();

  // 从手机上的房间页来建、打开自己的对局（rooms/guest-own.js）。放了太久的不算：那是没打开成的上一次。
  if (room && Date.now() - room.at < 120000) {
    notes.ui.screen = "home";
    renderNotesPage();
    import("../rooms/own-game.js").then((module) => (isNotesPageShown() ? module.openOwnGame(room) : null)).catch((error) => {
      console.error(error);
      window.alert("没有打开成功，请回到房间再点一次。");
    });
    return;
  }

  // /notes?import=1: 首页的「导入备份」。按钮在对局列表上，所以总是打开列表：上次离开时停在创建表单的，表单留着，
  // 点「创建对局」接着填。
  if (params.get("import") === "1") {
    window.history.replaceState({}, "", "/notes");
    goToGameList();
    return;
  }

  // ?panel=share: 从分享面板去登录，登录后回到这一局并重新打开分享面板（notes-share-actions.js）。只认本标签页
  // 刚从分享面板出发的那一局；标记无论这局在不在都用掉。
  const reopenShare = params.get("panel") === "share" && takeShareReturn(requestedGameId);

  const forRoom = params.get("room") === "1";
  if (forRoom && requestedGameId && !shouldCreate && !notes.games.some((game) => game.id === requestedGameId)) {
    window.history.replaceState({}, "", "/notes");
    requestedGameId = offerGuestGame(requestedGameId) || requestedGameId;
  }

  // /notes?game=<id>: the home page's "continue" links open that saved game directly.
  if (!shouldCreate && notes.games.some((game) => game.id === requestedGameId)) {
    window.history.replaceState({}, "", "/notes");
    openGameById(requestedGameId);
    const game = notes.games.find(g=>g.id===requestedGameId);
    if (game && reopenShare && openSharePanel(game.id)) {
      renderNotesPage();
      return;
    }
    if (game && forRoom && game.mode === "storyteller") {
      notes.ui.activeTab = "storyteller";
      renderNotesPage();
      return;
    }
    if (game && launch===game && game.mode==="storyteller") {
      notes.ui.activeTab="storyteller";
      renderNotesPage();
      import("../rooms/host.js").then(module=>{
        if (notes===state.notes && notes.activeGameId===game.id && /^\/notes\/?$/.test(location.pathname)) return module.hostRoom();
      }).catch(()=>alert("无法连接公共圆桌，请从小队详情继续主持。"));
    } else if(game && params.get("replay")==="1") {
      import("../replay/history.js").then(module=>{
        if (notes===state.notes && notes.activeGameId===game.id && /^\/notes\/?$/.test(location.pathname)) module.openHistory(game);
      }).catch(()=>alert("无法打开回放，请刷新后重试。"));
    }
    return;
  }

  // ?game= 指向当前空间里没有的对局（比如登录后选了「仅留在游客空间」的游客对局）：落在对局首页，地址也清干净。
  if (requestedGameId && !shouldCreate) {
    window.history.replaceState({}, "", "/notes");
  }

  // Back (or forward) from another page to an entry of this one: the list or the game, as it was (notes-back.js).
  const level = previousPath && !shouldCreate ? getEntryLevel() : null;
  if (level !== null) {
    if (level === 0) {
      goToGameList();
    } else {
      reopenLastScreen();
      renderNotesPage();
    }
    return;
  }

  if (shouldCreate) {
    // Same as the 创建对局 button on the page (notes-setup-actions.js, new-game).
    notes.ui.creatingGame = true;
    notes.ui.screen = "setup";
    prepareNotesSetup(notes);
    selectSetupScript(params.get("script")); // from a script's page (catalog-details.js); no or an unknown id changes nothing
    window.history.replaceState({}, "", "/notes");
  } else if (previousPath === "/profile" || previousPath === "/profile/") {
    notes.ui.screen = "home";
  } else if (String(previousPath || "").replace(/\/+$/, "") !== "/notes") {
    // Coming back from an encyclopedia page mid-game (the 百科 link in the stage bar) resumes that game;
    // a fresh page load still starts on the saved-games list, unless the game that was open has a 多人房间 to keep up.
    const resumeGame = Boolean(previousPath) && notes.ui.screen === "game";
    if (notes.ui.screen !== "setup" && !resumeGame) {
      const room = roomToReopen();
      if (room && notes.games.some((game) => game.id === room.id && game.mode === "storyteller")) {
        notes.ui.activeTab = "storyteller";
        notes.ui.hiddenGame = room.hidden ? room.id : "";
        openGameById(room.id);
        return;
      }
      notes.ui.screen = "home";
    }
  }
  renderNotesPage();
}

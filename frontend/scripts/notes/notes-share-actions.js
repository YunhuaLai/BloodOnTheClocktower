// 对局分享的按钮：打开 / 关闭「分享」面板、复制链接、系统分享、发送 / 下载文件，以及收到的分享
// 「保存到本机」/「取消」。

import { mergeTruth } from "./notes-share-truth.js";
import { closeNotesSheets, importSharedSettlement, ensureNotesState, getNotesSpaceToken, importSharedGame } from "../notes-state.js";
import { downloadJson, getGameBackupFilename, openGameById } from "./notes-game-actions.js";
import { finishPlayerEdit } from "./notes-player-actions.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { renderNotesPage } from "./notes-shell.js";
import { copyText } from "../copy-text.js";
import { holdKeyboard } from "../keyboard-proxy.js";
import { isWeChat } from "../wechat.js";
import {
  clearIncomingShare,
  closeSharePanel,
  createShareLink,
  createSharePayload,
  getIncomingShare,
  getSharePanelState,
  markShareReturn,
  loadIncomingShare,
  openSharePanel,
  setShareNotice,
} from "./notes-share.js";

/** Takes ?share= out of the address, so a reload does not open the share again. */
export function removeShareParam() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("share")) {
    return;
  }
  params.delete("share");
  const query = params.toString();
  window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

function isAbort(error) {
  return error?.name === "AbortError";
}

async function copyLink() {
  const space = getNotesSpaceToken();
  const { url } = getSharePanelState();
  if (!url) {
    return;
  }
  const isCopied = await copyText(url);
  if (space !== getNotesSpaceToken()) return;
  if (isCopied) {
    setShareNotice("链接已复制，可以粘贴发给对方了。");
  } else {
    const input = document.querySelector?.("[data-share-link-input]");
    input?.focus?.();
    input?.select?.();
    setShareNotice("没能自动复制，请长按或选中上面的链接手动复制。");
  }
}

async function shareLinkWithSystem() {
  const space = getNotesSpaceToken();
  const { url, game } = getSharePanelState();
  if (!url) {
    return;
  }
  try {
    await navigator.share({ title: game?.title || "血染钟楼对局", text: `血染钟楼对局「${game?.title || ""}」`, url });
  } catch (error) {
    if (space === getNotesSpaceToken() && !isAbort(error)) {
      console.warn("System share failed", error);
      setShareNotice("系统分享没有成功，可以改用「复制链接」。");
    }
  }
}

async function sendGameFile() {
  const space = getNotesSpaceToken();
  const { game } = getSharePanelState();
  if (!game) {
    return;
  }
  try {
    const text = JSON.stringify(createSharePayload(game), null, 2);
    const file = new File([text], getGameBackupFilename(game), { type: "application/json" });
    await navigator.share({ files: [file], title: game.title });
  } catch (error) {
    if (space === getNotesSpaceToken() && !isAbort(error)) {
      console.warn("Could not share the game file", error);
      setShareNotice(isWeChat() ? "没能发送文件，可以改用「复制对局文字」发给对方。" : "没能发送文件，可以改用「下载文件」再手动发给对方。");
    }
  }
}

// 登录表单只在档案页顶部（/profile#account）：关掉分享面板，再像点站内链接一样换到那一页（router.js 监听 popstate）。
// 登录后回到这一局并重新打开分享面板（routes/notes.js 认 ?panel=share）。
function goToCloudLogin(notes) {
  const gameId = getSharePanelState().gameId || notes.activeGameId;
  finishPlayerEdit();
  closeSharePanel({ silent: true });
  closeNotesSheets();
  if (gameId) markShareReturn(gameId);
  const back = gameId ? `/notes?game=${encodeURIComponent(gameId)}&panel=share` : "/notes";
  holdKeyboard();
  window.history.pushState({ inside: true }, "", `/profile?return=${encodeURIComponent(back)}#account`);
  window.dispatchEvent(new Event("popstate"));
}

function importIncoming(mode) {
  const share = getIncomingShare();
  if (share.status !== "ready") {
    return;
  }
  finishPlayerEdit();
  let game;
  try {
    if (share.payload.type === "botc-truth") {
      const local = ensureNotesState().games.find(g => g.id === share.game.id);
      const merged = mergeTruth(local, share.payload);
      if (!window.confirm("仅更新结算胜方、原因、伪装及玩家身份、阵营、变化和醉毒。保留私人笔记、原始判断和个人总结。确定导入？")) return;
      game = importSharedSettlement(local, merged.settlement);
    } else {
      if (mode === "replace" && !window.confirm("整局替换会覆盖本机私人笔记、手动判断、阶段快照、结算和私聊。要保留这些内容，请取消并另存为副本。仍要替换？")) return;
      game = importSharedGame(share.payload, { mode });
    }
  } catch (error) {
    console.warn("Could not import the shared game", error);
    window.alert(error instanceof Error ? `保存失败：${error.message}` : "保存失败。");
    return;
  }
  clearIncomingShare();
  removeShareParam();
  openGameById(game.id);
}

function cancelIncoming(notes) {
  clearIncomingShare();
  removeShareParam();
  notes.ui.screen = "home";
  renderNotesPage();
}

export function handleShareAction(action, button, notes) {
  if (action === "share-game") {
    const gameId = button.dataset.gameId || notes.activeGameId;
    // One sheet at a time.
    closeNotesSheets();
    noteSheetTrigger("share", button);
    if (openSharePanel(gameId)) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "share-close") {
    closeSharePanel({ silent: true });
    renderNotesPage();
    return true;
  }

  if (action === "share-manage") {
    const space = getNotesSpaceToken();
    import("./notes-share-manage.js").then(m => {
      if (space === getNotesSpaceToken()) return m.manageShares();
    }).catch(() => window.alert("无法加载链接管理，请刷新重试。"));
    return true;
  }
  if (action === "share-retry" || action === "share-scope") {
    const scope = action === "share-retry" ? getSharePanelState().scope : button.dataset.scope;
    if (scope === "full" && !window.confirm("完整备份会公开所有身份、私人笔记、私聊、判断和历史。持有链接者都能保存，撤销无法收回副本。确认已获得所有相关笔记作者授权并生成链接？")) return true;
    if (scope === "truth" && !window.confirm("将发布结算身份、阵营、变化、醉毒、胜方、原因及伪装。请确认文字中没有未经授权的私人内容。已保存副本无法撤回。")) return true;
    void createShareLink(undefined, scope);
    return true;
  }

  if (action === "share-copy-link") {
    void copyLink();
    return true;
  }

  if (action === "share-system") {
    void shareLinkWithSystem();
    return true;
  }

  if (action === "share-send-file") {
    void sendGameFile();
    return true;
  }

  if (action === "share-download-file") {
    const { game } = getSharePanelState();
    if (game) {
      downloadJson(createSharePayload(game), getGameBackupFilename(game), {
        how: "对方在「我的 → 对局备份」里粘贴，就能导入。文字太长、聊天里发不出去时，登录后用链接分享。",
        tooLong: "请登录后用链接分享。",
      });
      if (!isWeChat()) setShareNotice("已下载对局文件，把它发给对方即可。");
    }
    return true;
  }

  if (action === "share-sign-in") {
    goToCloudLogin(notes);
    return true;
  }

  if (action === "share-import") {
    const mode = ["replace", "copy"].includes(button.dataset.shareMode) ? button.dataset.shareMode : "auto";
    importIncoming(mode);
    return true;
  }

  if (action === "share-cancel") {
    cancelIncoming(notes);
    return true;
  }

  if (action === "share-retry-load") {
    void loadIncomingShare(getIncomingShare().token, { force: true });
    return true;
  }

  return false;
}

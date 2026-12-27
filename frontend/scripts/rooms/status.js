// 说书人页「多人房间」按钮上的状态：在不在同步、几个座位已认领。同步在 host.js 里，这里只记状态、画按钮，并在打开一局
// 有房间的对局时把 host.js 叫起来接着同步。每个笔记页都会加载这个文件，保持小。
import { getNotesSpaceId } from "../notes-state.js";

const TEXT = {
  connecting: "连接中",
  live: "同步中",
  retry: "连接中断",
  elsewhere: "在另一个页面同步",
  stale: "未同步，请刷新",
  ended: "已失效",
};

// 这个标签页正开着哪一局说书人对局、笔记是不是遮着：刷新后要回到它，同步才能接上（routes/notes.js）。
const OPEN_KEY = "notes-room-open";
let opened;

let status = null; // { gameId, kind, claimed, total }；没有房间在同步时是 null
let asked = "";

export function roomKey(gameId, space = getNotesSpaceId()) {
  return `notes-room:${space}:${gameId}`;
}

/** 「同步中 5/9」；没有房间在同步时是空的。 */
export function roomState(gameId) {
  if (status?.gameId !== gameId) return "";
  const count = status.total ? ` ${status.claimed}/${status.total}` : "";
  return `${TEXT[status.kind]}${status.kind === "live" ? count : ""}`;
}

export function setRoomStatus(next) {
  status = next;
  document.querySelectorAll?.('[data-notes-action="host-room"]').forEach((button) => {
    const node = button.querySelector("[data-room-state]");
    const text = roomState(button.dataset.gameId);
    if (node && node.textContent !== text) node.textContent = text;
  });
}

// 夜间向导里「大字展示」下面的「发到他手机」：没有房间在同步、数据库里没有这个功能时是空的。内容由 host-tells.js 画，
// 向导不直接引用它；情况变了只换这一行，不重画整页，说书人可能正在打字。
let phone = null;  // { gameId, line(step), act(action, step) }
let shown = null;  // 现在画着的那一步：{ gameId, step, line }

export function setPhoneTool(tool, only) {
  if (only && phone !== only) return;
  phone = tool;
  refreshPhoneLine();
}

/** step：{ item, reminder, text, isRewritten, isChanged }，text 是「实际告知」里现在的文字。 */
export function renderPhoneLine(game, step) {
  const line = phone?.gameId === game.id ? phone.line(step) : "";
  shown = { gameId: game.id, step, line };
  return `<div class="story-guide-phone" data-guide-phone>${line}</div>`;
}

export function refreshPhoneLine() {
  const node = document.querySelector?.("[data-guide-phone]");
  if (!node || !shown) return;
  const typed = node.closest?.("[data-guide]")?.querySelector("[data-message-text]")?.value;
  const line = phone?.gameId === shown.gameId ? phone.line({ ...shown.step, text: typed ?? shown.step.text }) : "";
  if (line === shown.line) return;
  shown.line = line;
  const held = node.contains?.(document.activeElement) && document.activeElement.dataset.notesAction;
  node.innerHTML = line;
  if (held) node.querySelector(`[data-notes-action="${held}"]`)?.focus();
}

/** 向导里的按钮：send、recall，或只撤回一部分的 drop。 */
export function usePhone(game, action, step) {
  if (phone?.gameId === game.id) phone.act(action, step);
}

function rememberOpen(value) {
  if (opened === value) return;
  opened = value;
  try {
    window.sessionStorage.setItem(OPEN_KEY, value);
  } catch { /* 刷新后回到对局列表，点开这一局就接上 */ }
}

/** 刷新前开着的那一局，它有房间时才算：{ id, hidden }，否则是 null。 */
export function roomToReopen() {
  try {
    const [id, hidden] = JSON.parse(window.sessionStorage.getItem(OPEN_KEY) || "[]");
    return id && window.localStorage.getItem(roomKey(id)) ? { id, hidden } : null;
  } catch {
    return null;
  }
}

/** 每次画笔记页时调用；game 是正开着的对局，在别的画面时是 null。每次进到一局只试一次，不弹窗。 */
export function keepRoom(game, hidden = false) {
  const key = game?.mode === "storyteller" ? roomKey(game.id) : "";
  rememberOpen(key ? JSON.stringify([game.id, hidden]) : "");
  if (asked === key) return;
  asked = key;
  try {
    if (!key || !window.localStorage.getItem(key)) return;
  } catch {
    return;
  }
  import("./host.js").then((module) => module.resumeRoom()).catch(() => {
    if (asked === key) asked = "";
  });
}

/** 又走到 /notes（比如看完百科回来）：下一次画页面时再试。 */
export function enterNotes() {
  asked = "";
}

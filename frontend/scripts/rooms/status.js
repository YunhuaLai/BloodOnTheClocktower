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

export function roomLabel(gameId) {
  if (status?.gameId !== gameId) return "多人房间";
  const count = status.total ? ` ${status.claimed}/${status.total}` : "";
  return `多人房间 · ${TEXT[status.kind]}${status.kind === "live" ? count : ""}`;
}

export function setRoomStatus(next) {
  status = next;
  document.querySelectorAll?.('[data-notes-action="host-room"]').forEach((button) => {
    const label = roomLabel(button.dataset.gameId);
    if (button.textContent !== label) button.textContent = label;
  });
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

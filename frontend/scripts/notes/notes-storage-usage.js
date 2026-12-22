// 本机存储的用量和持久化：「我的」页的「本机存储」卡片，以及保存对局后自动申请一次持久存储。
// 没有持久存储时，设备空间紧张或长期不打开，浏览器可以不打招呼地清掉整个网站的数据。

import { ensureNotesState, getNotesSpaceId, getNotesStorageSize } from "../notes-state.js";
import { escapeHtml } from "../utils.js";
import { downloadJson } from "./notes-game-actions.js";
import { notesSpaceKey } from "./notes-spaces.js";
import { listNotesBackups } from "./notes-storage.js";

const ASKED_KEY = "botc-storage-persist-asked";
const ASK_AGAIN_MS = 30 * 24 * 60 * 60 * 1000;
let askedHere = false;

/** 是否已经是持久存储；浏览器不支持时为 null。 */
async function isPersistent() {
  try {
    return navigator.storage?.persist ? await navigator.storage.persisted() : null;
  } catch {
    return null;
  }
}

async function requestPersistence() {
  try {
    return Boolean(await navigator.storage.persist());
  } catch (error) {
    console.warn("Could not ask for persistent storage", error);
    return false;
  }
}

/** 有对局保存下来之后调用。有的浏览器会弹窗问用户，所以被拒绝后 30 天内不再自动问。 */
export async function keepNotesStorage() {
  if (askedHere || !ensureNotesState().games.length) return;
  askedHere = true;
  if (await isPersistent() !== false) return;
  try {
    if (Date.now() - Number(window.localStorage.getItem(ASKED_KEY)) < ASK_AGAIN_MS) return;
    window.localStorage.setItem(ASKED_KEY, String(Date.now()));
  } catch {
    return; // 记不下问过没有，就不自动问，免得每次打开都弹窗
  }
  await requestPersistence();
}

export function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(Math.round(bytes / 1024), bytes ? 1 : 0)} KB`;
  const gigabyte = 1024 ** 3;
  return bytes < gigabyte ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / gigabyte).toFixed(1)} GB`;
}

const formatDay = (time) => new Date(time).toLocaleDateString("zh-CN");
// 浏览器按 UTF-16 存这些文本，一个字符两字节。
const textBytes = (length) => length * 2;

async function readUsage() {
  const spaceKey = notesSpaceKey(getNotesSpaceId());
  const [persistent, estimate, backups] = await Promise.all([
    isPersistent(),
    Promise.resolve(navigator.storage?.estimate?.()).catch(() => null),
    listNotesBackups(window.localStorage).catch(() => []),
  ]);
  // 只列当前空间的：同一台设备上别的账号的原文不在这里露出来。
  return { persistent, estimate, backups: backups.filter(({ name }) => name.startsWith(`${spaceKey}:before-`)) };
}

const PERSISTENCE_TEXT = new Map([
  [true, "持久存储已开启：设备空间紧张时，浏览器不会自动清掉这里的对局。"],
  [false, "持久存储未开启：设备空间紧张或很久不打开时，浏览器可能清掉本机的对局。"],
  [null, "这个浏览器不支持持久存储，请定期备份或登录云同步。"],
]);

function renderUsage({ persistent, estimate, backups }) {
  const { games, size } = getNotesStorageSize();
  const free = estimate?.quota ? estimate.quota - (estimate.usage || 0) : 0;
  return `<p>当前空间 ${games} 局对局，约 ${formatBytes(textBytes(size))}。${
    free > 0 ? `浏览器给本站的空间还剩约 ${formatBytes(free)}。` : ""}</p>
    <p>${PERSISTENCE_TEXT.get(persistent)}</p>
    ${persistent === false ? '<div class="profile-backup"><button type="button" class="secondary-link" data-storage="persist">申请持久存储</button></div>' : ""}
    ${backups.map(({ savedAt, size: length, expiresAt }, index) => `<p>升级存储前的原文（${
      escapeHtml(formatDay(savedAt))}，约 ${formatBytes(textBytes(length))}），${
      escapeHtml(formatDay(expiresAt))} 后自动删除。对局都已经搬到新的存储里，它只用来恢复旧版。</p>
    <div class="profile-backup">
      <button type="button" class="secondary-link" data-storage="export" data-index="${index}">导出原文</button>
      <button type="button" class="secondary-link" data-storage="remove" data-index="${index}">现在删除</button>
    </div>`).join("")}
    <p role="status"></p>`;
}

/** 在 root 里画用量，返回 refresh()。 */
export function mountStorageUsage(root) {
  let markup;
  let usage;
  async function refresh(message = "") {
    usage = await readUsage();
    if (!root.isConnected) return;
    const next = renderUsage(usage);
    if (next !== markup) root.innerHTML = markup = next;
    if (message) root.querySelector('[role="status"]').textContent = message;
  }
  async function run(button) {
    const backup = usage.backups[Number(button.dataset.index)];
    if (button.dataset.storage === "persist") {
      const granted = await requestPersistence();
      await refresh(granted ? "已开启持久存储。" : "浏览器这次没有同意。把网站添加到主屏幕或收藏后再试，更容易通过。");
    } else if (button.dataset.storage === "export") {
      downloadJson(JSON.parse(await backup.read()), `血染钟楼-升级前原文-${new Date(backup.savedAt).toISOString().slice(0, 10)}.json`);
    } else if (window.confirm("删除升级存储前的原文？当前的对局不受影响，但删除后无法恢复，也就不能再用它退回旧版。")) {
      await backup.remove();
      await refresh("已删除。");
    }
  }
  root.onclick = (event) => {
    const button = event.target.closest("[data-storage]");
    if (!button) return;
    run(button).catch((error) => {
      console.warn("Storage action failed", error);
      root.querySelector('[role="status"]').textContent = "操作没有完成，请刷新页面后重试。";
    });
  };
  refresh().catch((error) => console.warn("Could not read the storage usage", error));
  return { refresh: () => refresh().catch(() => {}) };
}

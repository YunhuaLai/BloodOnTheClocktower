// 账号删掉以后留在这台设备上的东西。
//
// 对局在本机按账号分空间存，账号没了就再也登录不进那个空间。所以记下是哪个账号，在云同步卡片里让用户选：把对局搬到现在的
// 空间，还是从这台设备上删掉。选之前什么都不动。每台设备都走这一条路：登录着的在同步时发现，早就退出了登录的靠
// accountsToCheck 隔一天问一次。

import { getNotesSpaceId, importSpaceGames } from "../notes-state.js";
import { clubKey } from "../achievements/store.js";
import { profiles, saveProfiles } from "./notes-roster.js";
import { dropPendingNotesOf, handOverPendingNotes, notesSpaceKey } from "./notes-spaces.js";
import { countSpaceGames, removeSpace } from "./notes-storage.js";

const LIST_KEY = "botc-notes-deleted-accounts";
// 清理时会删掉所有名字里带着账号 id 的键，所以只认真正的 id，短的可能碰巧出现在别的键里。
const ACCOUNT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function readList() {
  try {
    const list = JSON.parse(window.localStorage.getItem(LIST_KEY) || "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string" && ACCOUNT_ID.test(id)) : [];
  } catch {
    return [];
  }
}

function writeList(list) {
  if (list.length) window.localStorage.setItem(LIST_KEY, JSON.stringify(list));
  else window.localStorage.removeItem(LIST_KEY);
}

// 上次问「还在不在」的时间，后面接账号 id，跟着账号的其他东西一起清掉。
const CHECKED_KEY = "botc-notes-account-checked:";
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** 对局还留在本机、现在没有登录的账号，一天之内问过的除外。没登录就发现不了它已经删掉，那些对局会一直打不开。 */
export function accountsToCheck(signedIn = "") {
  try {
    const storage = window.localStorage;
    const known = readList();
    const prefix = notesSpaceKey("x").slice(0, -1);
    return Array.from({ length: Number(storage.length) || 0 }, (_, index) => storage.key(index))
      .filter((key) => key?.startsWith(prefix)).map((key) => key.slice(prefix.length))
      .filter((id) => ACCOUNT_ID.test(id) && id !== signedIn && !known.includes(id)
        && !(Math.abs(Date.now() - Number(storage.getItem(CHECKED_KEY + id))) < CHECK_INTERVAL_MS));
  } catch {
    return [];
  }
}

export function noteAccountChecked(userId) {
  try {
    window.localStorage.setItem(CHECKED_KEY + userId, String(Date.now()));
  } catch { /* 存储满了：下次打开再问 */ }
}

export function noteDeletedAccount(userId) {
  const list = readList();
  if (ACCOUNT_ID.test(userId) && !list.includes(userId)) writeList([...list, userId]);
}

/** 登录着，还同步成功了：这个账号还在，记错了就划掉。 */
export function forgetDeletedAccount(userId) {
  const list = readList();
  if (list.includes(userId)) writeList(list.filter((id) => id !== userId));
}

// 这个账号存在本机的一切：对局，还有昵称、成就、计时、房间记录这些名字里带着账号 id 的键。记录最后才划掉，中途失败下次接着清。
async function removeAccount(userId) {
  const storage = window.localStorage;
  await removeSpace(storage, notesSpaceKey(userId));
  const keys = Array.from({ length: Number(storage.length) || 0 }, (_, index) => storage.key(index));
  for (const key of keys) if (key?.includes(userId)) storage.removeItem(key);
  writeList(readList().filter((id) => id !== userId));
}

/** 已经删掉的账号在这台设备上还留着几局。 */
export function countLeftoverGames() {
  try {
    return readList().reduce((sum, id) => sum + countSpaceGames(window.localStorage, notesSpaceKey(id)), 0);
  } catch {
    return 0;
  }
}

/** 一局都没留下的账号没什么要问的，直接清掉。它认领过的旧版副本里可能还有别的对局，留给现在的空间处理。 */
export async function tidyDeletedAccounts() {
  for (const id of readList()) {
    if (id === getNotesSpaceId() || countSpaceGames(window.localStorage, notesSpaceKey(id))) continue;
    handOverPendingNotes(window.localStorage, id, getNotesSpaceId());
    await removeAccount(id);
  }
}

// 常用玩家合并进来；昵称和成长档案只在这边还没有时搬。放不下也不影响对局。
function takeOverProfiles(userId) {
  const storage = window.localStorage;
  const here = getNotesSpaceId();
  try {
    const roster = profiles(userId);
    if (roster.length) saveProfiles(here, roster, true);
    for (const keyOf of [(id) => `player-profile:v1:${id || "guest"}`, clubKey]) {
      const value = storage.getItem(keyOf(userId));
      if (value !== null && storage.getItem(keyOf(here)) === null) storage.setItem(keyOf(here), value);
    }
  } catch (error) {
    console.warn("Could not take over the profile of a deleted account", error);
  }
}

/**
 * 把留下的对局搬到现在的空间。返回 { added, left, failed }：left 局读不出来，它们的账号原样留着；failed：有的没存进来，也原样
 * 留着，可以再试。
 */
export async function keepLeftoverGames() {
  const total = { added: 0, left: 0, failed: false };
  for (const id of readList()) {
    const result = await importSpaceGames(id);
    if (!result) {
      total.failed = true;
      continue;
    }
    total.added += result.added;
    total.left += result.left;
    if (result.left) continue;
    takeOverProfiles(id);
    handOverPendingNotes(window.localStorage, id, getNotesSpaceId());
    await removeAccount(id);
  }
  return total;
}

/** 从这台设备上删掉，不能恢复。 */
export async function dropLeftoverGames() {
  for (const id of readList()) {
    if (id === getNotesSpaceId()) continue;
    dropPendingNotesOf(window.localStorage, id);
    await removeAccount(id);
  }
}

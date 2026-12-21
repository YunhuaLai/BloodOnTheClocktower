// 对局笔记在本机的存放（外层格式 4）。notes-state.js 决定保存什么，这里决定放在哪里。
//
// - 空间键（botc-game-notes-v3:<空间>）存一份小索引：每局只有 { id, rev }，加上当前对局、删除记录、同步基线、草稿。
// - 每局的正文单独存，键是 <空间键>:game:<rev>，内容不可变；改动就换一个新的 rev。
// - 写入总是同步写进 localStorage：先写新正文，再写索引，最后删旧正文。索引那一次写入就是提交，之前失败
//   等于什么都没发生。关闭页面时 IndexedDB 的写入不保证完成，所以它不能当第一落点。
// - 提交之后，不在玩的对局由 settleNotesStorage 搬进 IndexedDB，localStorage 里只留索引和当前这局。
// - 没有 IndexedDB 时正文都留在 localStorage。放不下单独一份时（迁移一个快满的旧存储），正文内嵌在索引里：
//   只有一次写入，而且比原来的小。
//
// 旧页面读到外层格式 4 会整页只读，不会覆盖（见 docs/notes-version-rollout.md）。

import {
  deleteBackups, deleteColdBodies, hasColdStore, listBackups, listColdBodies, putBackup, putColdBodies,
  readBackup, readColdBodies,
} from "./notes-cold-store.js";
import { packJson, unpackJson } from "./notes-pack.js";
import { readNotesRecord } from "./notes-spaces.js";

/** 这一版能读的最高外层格式。 */
export const NOTES_STORAGE_FORMAT = 4;
/** 写出的外层格式。回滚时改回 3 重新部署：照常读新布局，下次保存写回单键旧格式，并收走拆开的正文。 */
export const NOTES_WRITE_FORMAT = 4;

const BACKUP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 正文发现没人引用之后再留这么久才删。另一个标签页可能刚写完正文、还没写索引；浏览器崩溃时 localStorage 也可能
 * 退回几秒前的索引，那时还要用到 IndexedDB 里的旧正文。 */
export const NOTES_ORPHAN_MS = 60 * 1000;
const SPACE_KEY = /^botc-game-notes-v3:(?:guest|account:[^:]+)$/;
const BODY_KEY = /^(botc-game-notes-v3:(?:guest|account:[^:]+)):game:([^:]+)$/;
const LOCAL_BACKUP_KEY = /^botc-game-notes-v3:(?:guest|account:[^:]+):before-(?:game-v\d+|storage-v\d+)$/;
const backupTimesKey = "botc-notes-backup-times";

// 已知在 IndexedDB 里的正文。内容不可变，所以只会多出没用的，不会过时。
const coldTexts = new Map();
// stageBodies 已经放进 IndexedDB、等着被保存引用的正文：文本 → rev。
const staged = new Map();
// 等着写进 IndexedDB 的迁移前原文。
let waitingBackups = [];
// 没人引用的正文 → 第一次发现的时间。
const orphanSince = new Map();

const bodyKey = (spaceKey, rev) => `${spaceKey}:game:${rev}`;
const newRev = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function removeKey(storage, key) {
  try {
    storage.removeItem(key);
  } catch (error) {
    console.warn("Could not remove an old copy of the game notes", error);
  }
}

function storedKeys(storage) {
  return Array.from({ length: Number(storage.length) || 0 }, (_, index) => storage.key(index)).filter(Boolean);
}

/**
 * 读出一个空间。返回 { record, slots }，读不出来时返回 null。
 * slot 是一局的存放记录：{ id, rev, text, inline, game, missing }。rev 为 null 表示还没有单独存过（旧布局）；
 * missing 表示索引里有、正文这会儿读不到。外层格式比这一版新时 slots 为空，由调用方按 record.schemaVersion 处理。
 */
export function readSpace(storage, spaceKey, raw) {
  const record = readNotesRecord(raw);
  if (!record) return null;
  const games = record.games || [];
  if (record.schemaVersion > NOTES_STORAGE_FORMAT) return { record, slots: [] };
  if (record.schemaVersion !== 4) {
    return { record, slots: games.map((game) => ({ id: game?.id, rev: null, text: null, inline: false, game })) };
  }
  if (record.conflicts) record.sync = { ...record.sync, conflicts: unpackJson(JSON.stringify(record.conflicts)) };
  return { record, slots: games.map((entry) => {
    const inline = Object.hasOwn(entry, "body");
    const slot = { id: entry.id, rev: entry.rev, inline, text: inline ? JSON.stringify(entry.body) : null };
    return readSlot(storage, spaceKey, slot);
  }) };
}

/** 填上 slot 的正文和内容；读不到或读不通时标成 missing。 */
export function readSlot(storage, spaceKey, slot) {
  const key = bodyKey(spaceKey, slot.rev);
  const text = slot.text ?? storage.getItem(key) ?? coldTexts.get(key) ?? null;
  if (text === null) return { ...slot, missing: true };
  try {
    return { ...slot, text, game: unpackJson(text), missing: false };
  } catch (error) {
    console.warn("A stored game could not be unpacked", error);
    return { ...slot, missing: true };
  }
}

// 除了阶段快照和换座记录，其余内容很小，每次都比较；那两样占九成体积，只比较是不是同一批对象。
// 就地改快照的只有「修正历史判断」，它改的是当前对局，由 touched 走完整比较。
function outline({ phaseSnapshots, seatHistory, ...rest }) {
  return {
    text: JSON.stringify([rest, phaseSnapshots && Object.keys(phaseSnapshots), Boolean(seatHistory)]),
    parts: [...Object.values(phaseSnapshots || {}), ...(seatHistory || [])],
  };
}

function sameOutline(a, b) {
  return a.text === b.text && a.parts.length === b.parts.length && a.parts.every((part, index) => part === b.parts[index]);
}

/** 记下「内存里这局就是存着的这份」，之后没改动就不用重新打包。 */
export function trackSlot(slot, game, schemaVersion) {
  return { ...slot, game, schemaVersion, outline: outline(game) };
}

/** 一局要存的 slot：没改动时原样返回 known，否则是一份等着提交的新 slot（rev 为 null）。 */
export function slotFor(game, known, { touched = false, schemaVersion } = {}) {
  const now = outline(game);
  const same = known?.rev && known.outline && sameOutline(known.outline, now);
  if (same && !touched) return known;
  const next = { id: game.id, rev: null, text: null, inline: false, game, schemaVersion, outline: now };
  if (NOTES_WRITE_FORMAT === 3) return next;
  // 从旧布局搬过来的对局核对一遍再存。
  next.text = packJson(fullGame(next), { verify: !known?.rev });
  return same && next.text === known.text ? known : next;
}

// 要写出的完整对局。读不出来而原样留着的（没有 outline）不加也不改版本号。
function fullGame({ game, outline: tracked, schemaVersion }) {
  return tracked && schemaVersion ? { ...game, schemaVersion } : game;
}

// games 留在外层：旧页面看到的仍是带 schemaVersion 和 games 的记录，只是版本更高。同步冲突里存着整局的两个版本，
// 所以也打包。
function indexText({ sync, ...meta }, slots) {
  const entries = slots.map(({ id, rev, inline, text }) =>
    `{"id":${JSON.stringify(id ?? null)},"rev":${JSON.stringify(rev)}${inline ? `,"body":${text}` : ""}}`);
  const { conflicts, ...rest } = sync || {};
  const packed = conflicts && Object.keys(conflicts).length ? `"conflicts":${packJson(conflicts)},` : "";
  return `{"schemaVersion":4,"games":[${entries.join(",")}],${packed}${JSON.stringify({ ...meta, sync: rest }).slice(1)}`;
}

function writeSingle(storage, spaceKey, meta, slots) {
  if (slots.some((slot) => slot.missing)) throw new Error("The old format needs every game, and some could not be read");
  const raw = JSON.stringify({ schemaVersion: 3, ...meta, games: slots.map(fullGame) });
  storage.setItem(spaceKey, raw);
  return { raw, slots: slots.map((slot) => ({ ...slot, rev: null, text: null, inline: false })) };
}

function writeSplit(storage, spaceKey, meta, slots) {
  const written = [];
  let full = false;
  try {
    const placed = slots.map((slot) => {
      if (slot.missing || (slot.rev && !slot.inline)) return slot;
      const text = slot.text ?? packJson(fullGame(slot), { verify: true });
      const next = { ...slot, text, rev: slot.rev || staged.get(text) || newRev(), inline: false };
      const key = bodyKey(spaceKey, next.rev);
      staged.delete(text);
      if (coldTexts.has(key)) return next;
      try {
        if (full) return { ...next, inline: true };
        storage.setItem(key, text);
        written.push(key);
        return next;
      } catch {
        full = true;
        return { ...next, inline: true };
      }
    });
    const raw = indexText(meta, placed);
    storage.setItem(spaceKey, raw);
    return { raw, slots: placed };
  } catch (error) {
    for (const key of written) removeKey(storage, key);
    throw error;
  }
}

function writeSpace(storage, spaceKey, meta, slots) {
  if (NOTES_WRITE_FORMAT === 3) {
    try {
      return writeSingle(storage, spaceKey, meta, slots);
    } catch (error) {
      console.warn("The game notes do not fit the old format; keeping them split", error);
    }
  }
  return writeSplit(storage, spaceKey, meta, slots);
}

/**
 * 保存一个空间。成功返回 { raw, slots }（slots 与传入的一一对应，rev 都已填好）；失败抛错，存储保持原样。
 * previous 是上一次读出或写出的 slots，用来收走不再引用的正文。
 */
export function commitSpace({ storage, spaceKey, loadedRaw, meta, slots, previous }) {
  if (NOTES_WRITE_FORMAT === 4 && slots.every((slot) => slot.rev) && indexText(meta, slots) === loadedRaw) {
    return { raw: loadedRaw, slots };
  }
  let result;
  try {
    result = writeSpace(storage, spaceKey, meta, slots);
  } catch (error) {
    // 写不下时，迁移前的旧副本让位给现在的对局。
    if (!dropLocalBackups(storage)) throw error;
    result = writeSpace(storage, spaceKey, meta, slots);
  }
  const used = new Set(result.slots.filter((slot) => !slot.inline).map((slot) => slot.rev));
  for (const { rev } of previous) if (rev && !used.has(rev)) removeKey(storage, bodyKey(spaceKey, rev));
  if (NOTES_WRITE_FORMAT === 4 && previous.some((slot) => !slot.rev)) {
    keepBackup(storage, `${spaceKey}:before-storage-v4`, loadedRaw);
  }
  return result;
}

// ---- 迁移前的原文：留 30 天，只用于回滚 ----

function backupTimes(storage) {
  try {
    return JSON.parse(storage.getItem(backupTimesKey)) || {};
  } catch {
    return {};
  }
}

function localBackups(storage) {
  return storedKeys(storage).filter((key) => LOCAL_BACKUP_KEY.test(key));
}

function dropLocalBackups(storage) {
  const keys = localBackups(storage);
  for (const key of keys) removeKey(storage, key);
  return keys.length > 0;
}

function keepLocalBackup(storage, name, raw) {
  try {
    if (storage.getItem(name) === null) storage.setItem(name, raw);
  } catch {
    // 只是回滚用的副本，放不下就不留；对局已经完整写进新布局。
  }
}

function keepBackup(storage, name, raw) {
  if (hasColdStore()) waitingBackups.push({ name, raw });
  else keepLocalBackup(storage, name, raw);
}

async function settleBackups(storage) {
  const now = Date.now();
  const waiting = waitingBackups;
  waitingBackups = [];
  try {
    while (waiting.length) {
      await putBackup(waiting[0].name, waiting[0].raw, now);
      waiting.shift();
    }
  } catch (error) {
    for (const { name, raw } of waiting) keepLocalBackup(storage, name, raw);
    throw error;
  }
  for (const key of localBackups(storage)) {
    await putBackup(key, storage.getItem(key), now);
    removeKey(storage, key);
  }
  const expired = (await listBackups()).filter(({ savedAt }) => now - savedAt > BACKUP_DAYS * DAY_MS);
  if (expired.length) await deleteBackups(expired.map(({ key }) => key));
}

/** 没有 IndexedDB 时，旧副本从第一次看到起留 30 天。 */
export function expireLocalBackups(storage, now = Date.now()) {
  const keys = localBackups(storage);
  const known = backupTimes(storage);
  const times = Object.fromEntries(keys.map((key) => [key, Number(known[key]) || now]));
  for (const key of keys) {
    if (now - times[key] <= BACKUP_DAYS * DAY_MS) continue;
    removeKey(storage, key);
    delete times[key];
  }
  if (JSON.stringify(times) === JSON.stringify(known)) return;
  try {
    storage.setItem(backupTimesKey, JSON.stringify(times));
  } catch (error) {
    console.warn("Could not record how long the old copies are kept", error);
  }
}

/** 设置页用：[{ name, savedAt, size, expiresAt, read(), remove() }]，新的在前。 */
export async function listNotesBackups(storage) {
  const describe = (name, savedAt, size, read, remove) =>
    ({ name, savedAt, size, expiresAt: savedAt + BACKUP_DAYS * DAY_MS, read, remove });
  const times = backupTimes(storage);
  const local = localBackups(storage).map((key) => describe(key, Number(times[key]) || Date.now(),
    storage.getItem(key).length, async () => storage.getItem(key), async () => removeKey(storage, key)));
  const cold = hasColdStore() ? (await listBackups()).map(({ key, name, savedAt, size }) =>
    describe(name, savedAt, size, () => readBackup(key), () => deleteBackups([key]))) : [];
  return [...local, ...cold].sort((a, b) => b.savedAt - a.savedAt);
}

// ---- IndexedDB ----

let hydrating = null;

/** 把 IndexedDB 里的正文读进内存，之后 readSpace 就能同步读到。同时只有一次在读。 */
export function hydrateNotesStorage() {
  hydrating ||= readColdBodies().then((bodies) => {
    for (const [key, text] of bodies) coldTexts.set(key, text);
  }).finally(() => {
    hydrating = null;
  });
  return hydrating;
}

/** 这个空间有没有正文要等 IndexedDB 读出来。 */
export function spaceNeedsHydration(storage, spaceKey) {
  const index = readIndex(storage, spaceKey);
  return Boolean(index?.games.some((entry) => !entry.body && storage.getItem(bodyKey(spaceKey, entry.rev)) === null));
}

function readIndex(storage, spaceKey) {
  const record = readNotesRecord(storage.getItem(spaceKey));
  return record?.schemaVersion <= NOTES_STORAGE_FORMAT ? { ...record, games: record.schemaVersion === 4 ? record.games || [] : [] } : null;
}

// 哪些正文可以删：索引读得出来、没有引用它，而且上次整理时就已经是这样。读不出索引（或格式更新）的空间一律不删，
// 正文可能是仅存的一份。
function expiredOrphans(storage, keys) {
  const revs = new Map();
  const now = Date.now();
  return keys.filter((key) => {
    const [, spaceKey, rev] = BODY_KEY.exec(key) || [];
    if (!spaceKey) return false;
    if (!revs.has(spaceKey)) {
      const index = readIndex(storage, spaceKey);
      revs.set(spaceKey, index && new Set(index.games.map((entry) => entry.rev)));
    }
    const used = revs.get(spaceKey);
    if (!used || used.has(rev)) {
      orphanSince.delete(key);
      return false;
    }
    if (!orphanSince.has(key)) orphanSince.set(key, now);
    return now - orphanSince.get(key) >= NOTES_ORPHAN_MS;
  });
}

function movableBodies(storage) {
  const entries = [];
  for (const spaceKey of storedKeys(storage).filter((key) => SPACE_KEY.test(key))) {
    const index = readIndex(storage, spaceKey);
    for (const { id, rev, body } of index?.games || []) {
      const key = bodyKey(spaceKey, rev);
      // 正在玩的那局每次改动都会换正文，留在 localStorage，不来回搬。内嵌的正文搬走后，下次保存索引就会变小。
      const text = body ? !coldTexts.has(key) && JSON.stringify(body) : id !== index.activeGameId && storage.getItem(key);
      if (text) entries.push([key, text]);
    }
  }
  return entries;
}

async function settleBodies(storage) {
  if (NOTES_WRITE_FORMAT === 4) {
    const entries = movableBodies(storage);
    if (entries.length) await putColdBodies(entries);
    for (const [key, text] of entries) {
      coldTexts.set(key, text);
      removeKey(storage, key);
    }
  }
  const cold = await listColdBodies();
  const keys = new Set([...storedKeys(storage), ...cold]);
  for (const key of orphanSince.keys()) if (!keys.has(key)) orphanSince.delete(key);
  const unused = expiredOrphans(storage, [...keys]);
  for (const key of unused) {
    if (storage.getItem(key) !== null) removeKey(storage, key);
    // 先忘掉再删：删除途中有人保存同样的正文时，会照常写进 localStorage。
    coldTexts.delete(key);
    orphanSince.delete(key);
  }
  if (unused.length) await deleteColdBodies(unused);
}

let settling = null;

/**
 * 提交之后的整理：不在玩的对局搬进 IndexedDB，删掉没有索引引用的正文，迁移前原文搬走并清理过期的。每一步都先确认
 * IndexedDB 已落盘再删 localStorage 里的那份，失败时对局仍在原处。返回 true 表示还有正文等着到期再删。
 */
export function settleNotesStorage(storage) {
  settling ||= (async () => {
    if (!hasColdStore()) return false;
    const results = await Promise.allSettled([settleBodies(storage), settleBackups(storage)]);
    for (const { reason } of results) if (reason) console.warn("Could not tidy up the stored game notes", reason);
    return orphanSince.size > 0;
  })().finally(() => {
    settling = null;
  });
  return settling;
}

/**
 * 先把一批正文直接放进 IndexedDB，随后保存同样内容的对局时只写索引。新设备第一次同步要拉下整个历史，
 * 全部先写 localStorage 可能放不下。放不进去也没关系，保存时照常写 localStorage。
 */
export async function stageBodies(spaceKey, games, schemaVersion) {
  staged.clear();
  if (NOTES_WRITE_FORMAT !== 4 || !hasColdStore() || !games.length) return;
  const entries = games.map((game) => [newRev(), packJson({ ...game, schemaVersion })]);
  try {
    await putColdBodies(entries.map(([rev, text]) => [bodyKey(spaceKey, rev), text]));
  } catch (error) {
    console.warn("Could not store downloaded games ahead of saving them", error);
    return;
  }
  for (const [rev, text] of entries) {
    coldTexts.set(bodyKey(spaceKey, rev), text);
    staged.set(text, rev);
  }
}

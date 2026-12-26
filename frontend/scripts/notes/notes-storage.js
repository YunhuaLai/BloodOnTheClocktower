// 对局笔记在本机的存放（外层格式 4）。notes-state.js 决定保存什么，这里决定放在哪里。
//
// - 空间键（botc-game-notes-v3:<空间>）存一份小索引：每局只有 { id, rev }，加上当前对局、删除记录、同步基线、草稿。
// - 每局的正文单独存，键是 <空间键>:game:<rev>，内容不可变；改动就换一个新的 rev。
// - 写入总是同步写进 localStorage：先写新正文，再写索引。索引那一次写入就是提交，之前失败等于什么都没发生。
//   关闭页面时 IndexedDB 的写入不保证完成，所以它不能当第一落点。
// - 换下的旧正文过几秒、确认索引没有引用才删：两个标签页几乎同时保存时，后写的索引可能还指着它。
//   整理时再核对一遍，索引引用的正文要是不见了，就用内存里的那份补回去。
// - 提交之后，不在玩的对局由 settleNotesStorage 搬进 IndexedDB，localStorage 里只留索引和当前这局。
// - 没有 IndexedDB 时正文都留在 localStorage。放不下单独一份时（迁移一个快满的旧存储），正文内嵌在索引里：
//   只有一次写入，而且比原来的小。
//
// 旧页面读到外层格式 4 会整页只读，不会覆盖（见 docs/notes-version-rollout.md）。所以还是格式 3 的空间，要等离线时
// 打开的也是能读格式 4 的版本之后才改写（notes-offline-gate.js），在那之前照旧写单键的格式 3。

import {
  deleteBackups, deleteColdBodies, hasColdStore, listBackups, listColdBodies, putBackup, putColdBodies,
  readBackup, readColdBodies,
} from "./notes-cold-store.js";
import { offlineCopyReads } from "./notes-offline-gate.js";
import { createPackMemory, packJson, packJsonPaced, unpackJson } from "./notes-pack.js";
import { readOnce } from "./notes-snapshot-texts.js";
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
/** 这个页面自己换下的正文在 localStorage 里再留这么久。比上面短：正在玩的那局每改一次就换下一份，留久了会占满。 */
export const NOTES_REPLACED_MS = 5 * 1000;
/** 预先放进 IndexedDB 的正文过了这么久还没被引用，就不再拿来用：别的标签页可能已经当孤儿删了（见 NOTES_ORPHAN_MS）。 */
const STAGED_MS = NOTES_ORPHAN_MS / 2;
const SPACE_KEY = /^botc-game-notes-v3:(?:guest|account:[^:]+)$/;
const BODY_KEY = /^(botc-game-notes-v3:(?:guest|account:[^:]+)):game:([^:]+)$/;
const LOCAL_BACKUP_KEY = /^botc-game-notes-v3:(?:guest|account:[^:]+):before-(?:game-v\d+|storage-v\d+)$/;
const backupTimesKey = "botc-notes-backup-times";

// 已知在 IndexedDB 里的正文。内容不可变，但别的标签页可能把没人引用的删掉，所以每次整理都按实际的键校正。
const coldTexts = new Map();
// stageBodies 已经放进 IndexedDB、等着被保存引用的正文：文本 → { rev, at }。
const staged = new Map();
// stageBodies 已经打包并核对过的对局：对局对象 → { text, outline }。随后第一次保存它时用，只用一次。
const packedGames = new WeakMap();
// 这个页面换下、还没删的正文：键 → 换下的时间。
const replacedAt = new Map();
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

/** 空间不足。名字和代码各浏览器不同；其他写入错误（没有权限、存储损坏）腾空间也没用。 */
function isQuotaError(error) {
  return ["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED", "QUOTA_EXCEEDED_ERR"].includes(error?.name) ||
    error?.code === 22 || error?.code === 1014;
}

const isSplit = (raw) => Boolean(raw?.startsWith('{"schemaVersion":4,'));

/** 保存这个空间时要写的外层格式。 */
export function notesWriteFormat(loadedRaw) {
  if (NOTES_WRITE_FORMAT === 3) return 3;
  return isSplit(loadedRaw) || offlineCopyReads(NOTES_STORAGE_FORMAT) ? 4 : 3;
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

/** readSpace 读出过的这一份，正文现在是不是还读得到。别的标签页会把正文挪进 IndexedDB，这个页面要重新读过才有。 */
export function hasSlotBody(storage, spaceKey, { rev, inline }) {
  if (rev === null || inline) return true;
  const key = bodyKey(spaceKey, rev);
  return coldTexts.has(key) || storage.getItem(key) !== null;
}

// 除了阶段快照和换座记录，其余内容很小，每次都比较；那两样占九成体积，只比较是不是同一批对象。
// 快照只会整份换掉、不就地改（notes-replay.js）；当前对局仍由 touched 走完整比较。
export function outline(game) {
  return readOnce("outline", game, readOutline);
}

function readOutline({ phaseSnapshots, seatHistory, ...rest }) {
  return {
    text: JSON.stringify([rest, phaseSnapshots && Object.keys(phaseSnapshots), Boolean(seatHistory)]),
    parts: [...Object.values(phaseSnapshots || {}), ...(seatHistory || [])],
  };
}

export function sameOutline(a, b) {
  return a.text === b.text && a.parts.length === b.parts.length && a.parts.every((part, index) => part === b.parts[index]);
}

/** 记下「内存里这局就是存着的这份」，之后没改动就不用重新打包。 */
export function trackSlot(slot, game, schemaVersion) {
  return { ...slot, game, schemaVersion, outline: outline(game) };
}

/** 一局要存的 slot：没改动时原样返回 known，否则是一份等着提交的新 slot（rev 为 null）。 */
export function slotFor(game, known, { touched = false, schemaVersion, format = 4 } = {}) {
  const now = outline(game);
  const same = known?.rev && known.outline && sameOutline(known.outline, now);
  if (same && !touched) return known;
  const next = { id: game.id, rev: null, text: null, inline: false, game, schemaVersion, outline: now };
  if (format === 3) return next;
  // 从旧布局搬过来的对局核对一遍再存。
  next.text = takePacked(next) ?? packJson(fullGame(next), known?.rev ? { memory: packMemoryOf(game) } : { verify: true });
  if (same && known.text && (next.text === known.text || next.text === known.reordered)) return known;
  // 对局里后来才有的字段，在内存里排在最后，读回来却排在别处。只有顺序不同就不重写：另一个标签页只是打开这一局，不该让
  // 原来的标签页变成「笔记已在其他页面修改」。
  if (same && known.text && sameContent(unpackJson(known.text), fullGame(next))) {
    known.reordered = next.text; // 下次不用再拆开比
    return known;
  }
  return next;
}

/** 存成 JSON 后内容是不是一样，不管字段的先后。 */
function sameContent(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keysOf = (value) => Object.keys(value).filter((key) => value[key] !== undefined);
  const keys = keysOf(a);
  return keys.length === keysOf(b).length && keys.every((key) => Object.hasOwn(b, key) && sameContent(a[key], b[key]));
}

// 最近改的那一局上次打包时认出的子树。只留一局的。
let packMemory = new WeakMap();

function packMemoryOf(game) {
  if (!packMemory.has(game)) packMemory = new WeakMap([[game, createPackMemory()]]);
  return packMemory.get(game);
}

function takePacked({ game, outline: now }) {
  const packed = packedGames.get(game);
  packedGames.delete(game);
  return packed && sameOutline(packed.outline, now) ? packed.text : null;
}

/** 这一局是不是刚由 stageBodies 打包好、还没保存过。 */
export function isStagedGame(game) {
  return packedGames.has(game);
}

// 要写出的完整对局。读不出来而原样留着的（没有 outline）不加也不改版本号。
function fullGame({ game, outline: tracked, schemaVersion }) {
  return tracked && schemaVersion ? { ...game, schemaVersion } : game;
}

// 上一次打包的同步冲突。每次保存都要写进索引，而里面是整局的两个版本，打包比一般的保存还慢。冲突条目写下后不再改，
// 要改就换一个新的（见 notes-state.js 的 getNotesSyncMetadata），所以还是同一批条目时内容也一样。
let packedConflicts = { entries: [], text: "" };

function packConflicts(conflicts) {
  const entries = Object.entries(conflicts);
  const same = entries.length === packedConflicts.entries.length && entries.every(([id, conflict], index) => {
    const [knownId, known] = packedConflicts.entries[index];
    return id === knownId && conflict === known;
  });
  if (!same) packedConflicts = { entries, text: packJson(conflicts) };
  return packedConflicts.text;
}

// games 留在外层：旧页面看到的仍是带 schemaVersion 和 games 的记录，只是版本更高。同步冲突里存着整局的两个版本，
// 所以也打包。
function indexText({ sync, ...meta }, slots) {
  const entries = slots.map(({ id, rev, inline, text }) =>
    `{"id":${JSON.stringify(id ?? null)},"rev":${JSON.stringify(rev)}${inline ? `,"body":${text}` : ""}}`);
  const { conflicts, ...rest } = sync || {};
  const packed = conflicts && Object.keys(conflicts).length ? `"conflicts":${packConflicts(conflicts)},` : "";
  return `{"schemaVersion":4,"games":[${entries.join(",")}],${packed}${JSON.stringify({ ...meta, sync: rest }).slice(1)}`;
}

// 字段顺序和旧版一样，没有改动时写出来的就是原来那份。
function writeSingle(storage, spaceKey, { activeGameId, ...meta }, slots, loadedRaw) {
  const raw = JSON.stringify({ schemaVersion: 3, activeGameId, games: slots.map(fullGame), ...meta });
  if (raw !== loadedRaw) storage.setItem(spaceKey, raw);
  return { raw, slots: slots.map((slot) => ({ ...slot, rev: null, text: null, inline: false })) };
}

function writeSplit(storage, spaceKey, meta, slots) {
  const written = [];
  let full = false;
  try {
    const placed = slots.map((slot) => {
      if (slot.missing || (slot.rev && !slot.inline)) return slot;
      const text = slot.text ?? packJson(fullGame(slot), { verify: true });
      const next = { ...slot, text, rev: slot.rev || stagedRev(text) || newRev(), inline: false };
      const key = bodyKey(spaceKey, next.rev);
      if (coldTexts.has(key)) return next;
      try {
        if (full) return { ...next, inline: true };
        storage.setItem(key, text);
        written.push(key);
        return next;
      } catch (error) {
        if (!isQuotaError(error)) throw error;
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

function stagedRev(text) {
  const entry = staged.get(text);
  return entry && Date.now() - entry.at < STAGED_MS ? entry.rev : null;
}

// 写不下时依次腾地方再写：先是换下的旧正文，再是迁移前的旧副本。
function makingRoom(storage, write) {
  const steps = [() => dropReplaced(storage, { all: true }), () => dropLocalBackups(storage)];
  for (;;) {
    try {
      return write();
    } catch (error) {
      if (!isQuotaError(error)) throw error;
      let freed = false;
      while (steps.length && !freed) freed = steps.shift()();
      if (!freed) throw error;
    }
  }
}

function writeSpace(storage, spaceKey, meta, slots, loadedRaw, format) {
  // 单键格式要有全部正文；放不下时也改写成新布局，它小得多，总比存不进去好。
  if (format === 3 && !slots.some((slot) => slot.missing)) {
    try {
      return makingRoom(storage, () => writeSingle(storage, spaceKey, meta, slots, loadedRaw));
    } catch (error) {
      if (!isQuotaError(error)) throw error;
      console.warn("The game notes do not fit the old format; splitting them", error);
    }
  }
  return makingRoom(storage, () => writeSplit(storage, spaceKey, meta, slots));
}

/**
 * 保存一个空间。成功返回 { raw, slots }（slots 与传入的一一对应，rev 都已填好）；失败抛错，存储保持原样。
 * previous 是上一次读出或写出的 slots，用来收走不再引用的正文。originalAs：仍写单键格式、但会改写更早格式的对局时，
 * 原文留作这个名字的副本。
 */
export function commitSpace({ storage, spaceKey, loadedRaw, meta, slots, previous, format, originalAs = "" }) {
  if (format === 4 && slots.every((slot) => slot.rev) && indexText(meta, slots) === loadedRaw) {
    return { raw: loadedRaw, slots };
  }
  const result = writeSpace(storage, spaceKey, meta, slots, loadedRaw, format);
  const now = Date.now();
  const used = new Set(result.slots.filter((slot) => !slot.inline).map((slot) => slot.rev));
  for (const { rev } of previous) if (rev && !used.has(rev)) replacedAt.set(bodyKey(spaceKey, rev), now);
  dropReplaced(storage);
  if (loadedRaw && !isSplit(loadedRaw) && result.raw !== loadedRaw) {
    if (isSplit(result.raw)) keepBackup(storage, `${spaceKey}:before-storage-v4`, loadedRaw);
    else if (originalAs) keepBackup(storage, `${spaceKey}:${originalAs}`, loadedRaw);
  }
  return result;
}

// 某个空间的索引现在引用着哪些正文；索引读不出来（或格式更新）时为 null，这时一份都不能删。
function referencedRevs(storage) {
  const known = new Map();
  return (spaceKey) => {
    if (!known.has(spaceKey)) {
      const index = readIndex(storage, spaceKey);
      known.set(spaceKey, index && new Set(index.games.map((entry) => entry.rev)));
    }
    return known.get(spaceKey);
  };
}

function dropReplaced(storage, { all = false } = {}) {
  const now = Date.now();
  const revsOf = referencedRevs(storage);
  let freed = false;
  for (const [key, at] of replacedAt) {
    if (!all && now - at < NOTES_REPLACED_MS) continue;
    const [, spaceKey, rev] = BODY_KEY.exec(key);
    const used = revsOf(spaceKey);
    replacedAt.delete(key);
    // 还有索引指着它，说明另一个页面用旧索引盖过了这边：留着。索引读不出来也留着，以后由孤儿清理来管。
    if (!used || used.has(rev) || storage.getItem(key) === null) continue;
    removeKey(storage, key);
    freed = true;
  }
  return freed;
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
  for (const key of keys) {
    if (hasColdStore()) waitingBackups.push({ name: key, raw: storage.getItem(key) });
    removeKey(storage, key);
  }
  return keys.length > 0;
}

// 先留在 localStorage，这样整理之前就刷新页面也还在；整理时搬进 IndexedDB。放不下就在内存里等着搬。只是回滚用的
// 副本，都不行就不留；对局已经完整保存。
function keepBackup(storage, name, raw) {
  try {
    if (storage.getItem(name) === null) storage.setItem(name, raw);
  } catch {
    if (hasColdStore()) waitingBackups.push({ name, raw });
  }
}

async function settleBackups(storage) {
  const now = Date.now();
  while (waitingBackups.length) {
    const [waiting] = waitingBackups;
    await putBackup(waiting.name, waiting.raw, now);
    waitingBackups = waitingBackups.filter((item) => item !== waiting);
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

/**
 * 这个空间存着几局。索引在、却读不出来时算一局：里面有东西，只是不知道有多少。一局都没有时，看没处理的同步冲突里还有几局
 * 云端那一版（在这里删了，在别的设备上又改过），那可能是最后一份。
 */
export function countSpaceGames(storage, spaceKey) {
  const raw = storage.getItem(spaceKey);
  if (raw === null) return 0;
  const record = readNotesRecord(raw);
  if (!record || record.games?.length) return record?.games.length ?? 1;
  try {
    const conflicts = record.conflicts ? unpackJson(JSON.stringify(record.conflicts)) : record.sync?.conflicts;
    return Object.values(conflicts || {}).filter((conflict) => conflict?.remote).length;
  } catch {
    return 1;
  }
}

/**
 * 把一个空间从这台设备上整个删掉：索引、正文、迁移前的副本和放在它名下的其他记录。不能是正打开着的空间。
 * 先删 localStorage：索引没了，别的整理就不会再把它的正文搬进 IndexedDB。IndexedDB 没删成会抛错，再调一次接着删。
 */
export async function removeSpace(storage, spaceKey) {
  if (settling) await settling;
  const inSpace = (key) => key === spaceKey || key.startsWith(`${spaceKey}:`) || key.startsWith(`${spaceKey}-`);
  for (const key of storedKeys(storage).filter(inSpace)) removeKey(storage, key);
  waitingBackups = waitingBackups.filter(({ name }) => !inSpace(name));
  for (const key of [...coldTexts.keys()].filter(inSpace)) coldTexts.delete(key);
  if (!hasColdStore()) return;
  const bodies = (await listColdBodies()).filter(inSpace);
  if (bodies.length) await deleteColdBodies(bodies);
  const backups = (await listBackups()).filter(({ name }) => inSpace(name)).map(({ key }) => key);
  if (backups.length) await deleteBackups(backups);
}

// 哪些正文可以删：索引读得出来、没有引用它，而且上次整理时就已经是这样。读不出索引（或格式更新）的空间一律不删，
// 正文可能是仅存的一份。
function expiredOrphans(storage, keys) {
  const now = Date.now();
  const revsOf = referencedRevs(storage);
  return keys.filter((key) => {
    const [, spaceKey, rev] = BODY_KEY.exec(key) || [];
    if (!spaceKey || replacedAt.has(key)) return false;
    const used = revsOf(spaceKey);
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

// 索引引用着、但两边都没有的正文：内存里还有就补写回去。会走到这里的情况：别的标签页用旧索引盖过了这边、把它当成
// 换下的删了，或者浏览器丢了 IndexedDB 里的数据。返回补写了几份。
async function restoreLostBodies(storage, { spaceKey, slots }, cold) {
  const index = readIndex(storage, spaceKey);
  const used = new Set(index?.games.filter((entry) => !entry.body).map((entry) => entry.rev));
  const lost = slots.filter(({ rev, text }) => {
    const key = bodyKey(spaceKey, rev);
    return rev && text && used.has(rev) && !cold.has(key) && storage.getItem(key) === null;
  }).map(({ rev, text }) => [bodyKey(spaceKey, rev), text]);
  const crowded = lost.filter(([key, text]) => {
    try {
      storage.setItem(key, text);
      return false;
    } catch {
      return true;
    }
  });
  if (crowded.length) {
    if (!hasColdStore()) throw new Error("Some game notes went missing and could not be written back");
    await putColdBodies(crowded);
    for (const [key, text] of crowded) coldTexts.set(key, text);
  }
  return lost.length;
}

function forgetOrphans(keys) {
  for (const key of orphanSince.keys()) if (!keys.has(key)) orphanSince.delete(key);
}

async function settleBodies(storage, current) {
  let cold = new Set();
  let problem = null;
  if (hasColdStore()) {
    try {
      cold = new Set(await listColdBodies());
      for (const key of coldTexts.keys()) if (!cold.has(key)) coldTexts.delete(key);
    } catch (error) {
      // 读不到实际有哪些，就按已知的算；localStorage 这边照样整理。
      problem = error;
      cold = new Set(coldTexts.keys());
    }
  }
  const restored = await restoreLostBodies(storage, current(), cold);
  // IndexedDB 里可能还有同一份，所以先不清 orphanSince 的记录，下面一起删。
  for (const key of expiredOrphans(storage, storedKeys(storage))) removeKey(storage, key);
  if (problem) throw problem;
  if (!hasColdStore()) {
    forgetOrphans(new Set(storedKeys(storage)));
    return restored;
  }

  const entries = NOTES_WRITE_FORMAT === 4 ? movableBodies(storage) : [];
  if (entries.length) await putColdBodies(entries);
  for (const [key, text] of entries) {
    cold.add(key);
    coldTexts.set(key, text);
    removeKey(storage, key);
  }
  forgetOrphans(new Set([...storedKeys(storage), ...cold]));
  const unused = expiredOrphans(storage, [...cold]);
  for (const key of unused) {
    // 先忘掉再删：删除途中有人保存同样的正文时，会照常写进 localStorage。
    coldTexts.delete(key);
    orphanSince.delete(key);
  }
  if (unused.length) await deleteColdBodies(unused);
  return restored;
}

async function settleOnce(storage, current) {
  dropReplaced(storage);
  const results = await Promise.allSettled([
    settleBodies(storage, current),
    hasColdStore() ? settleBackups(storage) : null,
  ]);
  for (const { reason } of results) if (reason) console.warn("Could not tidy up the stored game notes", reason);
  // 搬不进 IndexedDB 的旧副本留在 localStorage，一样只留 30 天。
  expireLocalBackups(storage);
  // 刚补写回 localStorage 的，下一轮再搬。
  if (replacedAt.size || results[0].value) return NOTES_REPLACED_MS;
  // 失败的过一会儿再试：可能只是手机睡眠之后误判成超时。
  const failed = results.some(({ status }) => status === "rejected");
  return failed || orphanSince.size || waitingBackups.length ? NOTES_ORPHAN_MS : 0;
}

let settling = null;
let settleAgain = false;

/**
 * 提交之后的整理：不在玩的对局搬进 IndexedDB，删掉没有索引引用的正文，补回不见了的，迁移前原文搬走并清理过期的。
 * 每一步都先确认 IndexedDB 已落盘再删 localStorage 里的那份，失败时对局仍在原处。整理途中又要求整理，就在结束后再来
 * 一轮：前一轮可能已经错过新的内容。current() 返回这个页面打开的空间 { spaceKey, slots }。返回多少毫秒后应该再整理
 * 一次，0 表示不用。
 */
export function settleNotesStorage(storage, current = () => ({ spaceKey: "", slots: [] })) {
  if (settling) {
    settleAgain = true;
    return settling;
  }
  settling = (async () => {
    try {
      let next;
      do {
        settleAgain = false;
        next = await settleOnce(storage, current);
      } while (settleAgain);
      return next;
    } finally {
      settling = null;
    }
  })();
  return settling;
}

/**
 * 先把一批正文直接放进 IndexedDB，随后保存同样内容的对局时只写索引。新设备第一次同步要拉下整个历史，
 * 全部先写 localStorage 可能放不下。放不进去也没关系，保存时照常写 localStorage。
 * 打包一局大的要不少时间，所以一局一局来，中间等 pause()；随后保存这些对局对象时不用再打包。它们在保存之前不能再改。
 */
export async function stageBodies(spaceKey, games, schemaVersion, pause) {
  staged.clear();
  const entries = [];
  for (const game of games) {
    const text = await packJsonPaced({ ...game, schemaVersion }, pause);
    packedGames.set(game, { text, outline: outline(game) });
    entries.push([newRev(), text]);
    await pause();
  }
  if (!hasColdStore() || !entries.length) return;
  const at = Date.now();
  try {
    await putColdBodies(entries.map(([rev, text]) => [bodyKey(spaceKey, rev), text]));
  } catch (error) {
    console.warn("Could not store downloaded games ahead of saving them", error);
    return;
  }
  for (const [rev, text] of entries) {
    coldTexts.set(bodyKey(spaceKey, rev), text);
    staged.set(text, { rev, at });
  }
}

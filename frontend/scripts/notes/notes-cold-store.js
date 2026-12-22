// 对局正文在 IndexedDB 里的存放。只负责读写，存什么、什么时候搬由 notes-storage.js 决定。
//
// 数据库 botc-game-notes：
// - bodies：键是正文键（<空间键>:game:<rev>），值是 notes-pack.js 的紧凑文本。
// - backups：键是 [名称, 保存时间, 字符数]，值是迁移前的原文；只列键就能判断过期、显示大小，不用读正文。

const DATABASE = "botc-game-notes";
const STORES = ["bodies", "backups"];

// 有的浏览器偶尔会一直不回应打开请求或某个事务；等太久就当作失败，下次读写重新连接。
const OPEN_TIMEOUT_MS = 15000;
const TRANSACTION_TIMEOUT_MS = 10000;
class ColdStoreTimeout extends Error {}

let opening = null;

export function hasColdStore() {
  try {
    return Boolean(globalThis.indexedDB);
  } catch {
    return false; // 有些内嵌页面连读这个属性都会抛错
  }
}

function open() {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE, 1);
    let late = false;
    const timer = window.setTimeout(() => {
      late = true;
      reject(new ColdStoreTimeout("IndexedDB did not answer"));
    }, OPEN_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      }
    };
    request.onsuccess = () => {
      window.clearTimeout(timer);
      const database = request.result;
      if (late) {
        database.close();
        return;
      }
      // 以后的版本要升级数据库时，这个页面让路；下一次读写会重新打开。
      database.onversionchange = () => {
        database.close();
        opening = null;
      };
      database.onclose = () => {
        opening = null;
      };
      resolve(database);
    };
    request.onerror = () => {
      window.clearTimeout(timer);
      reject(request.error || new Error("IndexedDB could not be opened"));
    };
  });
}

// work(store) 发出请求并返回它们。等整个事务落盘才算完成。超时后会要求中止，但它仍可能迟到完成，所以调用方只能当作
// 「不知道写没写进去」：写入失败就不删原来那份，多写进去的正文由整理时当孤儿收走。
function transact(database, name, mode, work) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(name, mode, mode === "readwrite" ? { durability: "strict" } : undefined);
    const timer = window.setTimeout(() => {
      reject(new ColdStoreTimeout("IndexedDB did not finish in time"));
      try {
        transaction.abort();
      } catch {
        // 已经结束了。
      }
    }, TRANSACTION_TIMEOUT_MS);
    const requests = work(transaction.objectStore(name));
    transaction.oncomplete = () => {
      window.clearTimeout(timer);
      resolve(requests.map((request) => request.result));
    };
    transaction.onabort = transaction.onerror = () => {
      window.clearTimeout(timer);
      reject(transaction.error || new Error("IndexedDB transaction failed"));
    };
  });
}

async function run(name, mode, work) {
  for (let attempt = 1; ; attempt += 1) {
    if (!hasColdStore()) throw new Error("IndexedDB is not available");
    const current = (opening ||= open());
    try {
      return await transact(await current, name, mode, work);
    } catch (error) {
      // 手机浏览器会在后台断开连接：重新打开再试一次。超时的不当场重试，免得调用方等上两倍时间。
      if (opening === current) opening = null;
      if (attempt === 2 || error instanceof ColdStoreTimeout) {
        current.then((database) => database.close(), () => {});
        throw error;
      }
    }
  }
}

/** 全部正文：Map(正文键 → 紧凑文本)。 */
export async function readColdBodies() {
  const [keys, texts] = await run("bodies", "readonly", (store) => [store.getAllKeys(), store.getAll()]);
  return new Map(keys.map((key, index) => [key, texts[index]]));
}

export async function listColdBodies() {
  return (await run("bodies", "readonly", (store) => [store.getAllKeys()]))[0];
}

/** 写入并读回核对；有一份对不上就抛错，调用方不能删掉原来的那份。 */
export async function putColdBodies(entries) {
  await run("bodies", "readwrite", (store) => entries.map(([key, text]) => store.put(text, key)));
  const stored = await run("bodies", "readonly", (store) => entries.map(([key]) => store.get(key)));
  if (stored.some((text, index) => text !== entries[index][1])) throw new Error("IndexedDB did not keep the game notes");
}

export function deleteColdBodies(keys) {
  return run("bodies", "readwrite", (store) => keys.map((key) => store.delete(key)));
}

export async function listBackups() {
  const [keys] = await run("backups", "readonly", (store) => [store.getAllKeys()]);
  return keys.map((key) => ({ key, name: key[0], savedAt: key[1], size: key[2] }));
}

export function putBackup(name, raw, savedAt) {
  return run("backups", "readwrite", (store) => [store.put(raw, [name, savedAt, raw.length])]);
}

export async function readBackup(key) {
  return (await run("backups", "readonly", (store) => [store.get(key)]))[0];
}

export function deleteBackups(keys) {
  return run("backups", "readwrite", (store) => keys.map((key) => store.delete(key)));
}

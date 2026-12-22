// 最小的 IndexedDB 桩：只有 notes-cold-store.js 用到的接口。数据挂在返回的对象上，多次「刷新页面」共用一份。
// fail：设成函数后，对应的写入会让整个事务失败（"put" / "open"）；silent：打开请求一直不回应。
// hang：设成函数后，含有对应请求的事务一直不结束，要求中止也没有反应；release() 让它们迟到完成。
function createFakeIndexedDB() {
  const stores = new Map();
  const control = { stores, fail: null, silent: false, hang: null };
  let hanging = [];
  const keyOf = (key) => JSON.stringify(key);

  function transaction(name) {
    const store = stores.get(name);
    const requests = [];
    const tx = { error: null, abort() {} };
    const request = (kind, run) => {
      const entry = { result: undefined };
      requests.push({ kind, run, entry });
      return entry;
    };
    tx.objectStore = () => ({
      get: (key) => request("get", () => store.get(keyOf(key))?.value),
      getAll: () => request("getAll", () => sorted(store).map((row) => row.value)),
      getAllKeys: () => request("getAllKeys", () => sorted(store).map((row) => row.key)),
      put: (value, key) => request("put", () => { store.set(keyOf(key), { key, value: structuredClone(value) }); }),
      delete: (key) => request("delete", () => { store.delete(keyOf(key)); }),
    });
    setImmediate(() => {
      if (requests.some(({ kind }) => control.fail?.(kind))) {
        tx.error = new Error("fake IndexedDB failure");
        tx.onabort?.();
        return;
      }
      const finish = () => {
        for (const { run, entry } of requests) entry.result = run();
        tx.oncomplete?.();
      };
      if (requests.some(({ kind }) => control.hang?.(kind))) hanging.push(finish);
      else finish();
    });
    return tx;
  }

  const sorted = (store) => [...store.values()].sort((a, b) => (keyOf(a.key) < keyOf(b.key) ? -1 : 1));
  const database = {
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore: (name) => stores.set(name, new Map()),
    transaction,
    close() {},
  };
  control.factory = {
    open() {
      const request = { result: database };
      if (control.silent) return request;
      setImmediate(() => {
        if (control.fail?.("open")) {
          request.error = new Error("fake IndexedDB cannot open");
          request.onerror?.();
          return;
        }
        if (!stores.size) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
  control.release = () => {
    control.hang = null;
    for (const finish of hanging.splice(0)) finish();
  };
  control.bodies = () => [...(stores.get("bodies")?.values() || [])].map((row) => row.key);
  control.backups = () => [...(stores.get("backups")?.values() || [])];
  return control;
}

module.exports = { createFakeIndexedDB };

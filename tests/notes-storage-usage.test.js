// 「我的」页的「本机存储」卡片，以及保存对局后自动申请持久存储。
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDevice, DAY_MS, KEY, largeGames, oldRecord } = require("./fixtures/notes-device.js");

// 浏览器的 navigator.storage：记下问了几次，回答由测试决定。
function stubStorageManager(t, manager) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { storage: manager }, configurable: true, writable: true });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
  });
}

function storageManager({ persisted = false, grant = false } = {}) {
  const manager = {
    asked: 0,
    persisted: async () => persisted,
    persist: async () => {
      manager.asked += 1;
      persisted ||= grant;
      return persisted;
    },
    estimate: async () => ({ quota: 3 * 1024 ** 3, usage: 1024 ** 3 }),
  };
  return manager;
}

async function mountCard(device, page) {
  const { mountStorageUsage } = await page.load("notes/notes-storage-usage.js");
  const status = { textContent: "" };
  const root = { isConnected: true, innerHTML: "", querySelector: () => status };
  mountStorageUsage(root);
  await device.settle(0);
  const click = async (storage, index = 0) => {
    const button = { dataset: { storage, index: String(index) } };
    root.onclick({ target: { closest: () => button } });
    await device.settle(0);
    return status.textContent;
  };
  return { root, click };
}

test("saving a game asks for persistent storage once, and again only a month later", async (t) => {
  const device = createDevice(t);
  const manager = storageManager();
  stubStorageManager(t, manager);
  const open = async () => {
    const page = await device.open();
    return { page, ...(await page.load("notes/notes-storage-usage.js")) };
  };
  const first = await open();
  await first.keepNotesStorage();
  assert.equal(manager.asked, 0, "nothing to keep yet");
  first.page.games().push(first.page.notes.createGameFromSetup({ title: "甲", scriptMode: "custom", playerCount: 7, mode: "player" }));
  first.page.save();
  await first.keepNotesStorage();
  await first.keepNotesStorage();
  assert.equal(manager.asked, 1);
  await (await open()).keepNotesStorage();
  assert.equal(manager.asked, 1, "a refusal is not questioned on every visit");
  device.clock += 31 * DAY_MS;
  await (await open()).keepNotesStorage();
  assert.equal(manager.asked, 2);
});

test("storage that is already persistent is not asked for", async (t) => {
  const device = createDevice(t);
  const manager = storageManager({ persisted: true });
  stubStorageManager(t, manager);
  device.storage.set(KEY, oldRecord(await largeGames(device, 1)));
  const page = await device.open();
  await (await page.load("notes/notes-storage-usage.js")).keepNotesStorage();
  assert.equal(manager.asked, 0);
  const { root } = await mountCard(device, page);
  assert.match(root.innerHTML, /持久存储已开启/);
  assert.doesNotMatch(root.innerHTML, /data-storage="persist"/);
});

test("a browser without the storage API gets advice instead of a button", async (t) => {
  const device = createDevice(t);
  stubStorageManager(t, undefined);
  const { root } = await mountCard(device, await device.open());
  assert.match(root.innerHTML, /当前空间 0 局对局，约 0 KB。</);
  assert.match(root.innerHTML, /这个浏览器不支持持久存储，请定期备份或登录云同步。/);
  assert.doesNotMatch(root.innerHTML, /data-storage=/);
});

test("the card shows the size, asks for persistence, and exports or deletes the pre-upgrade original", async (t) => {
  const device = createDevice(t);
  const manager = storageManager();
  stubStorageManager(t, manager);
  const record = oldRecord(await largeGames(device, 2));
  device.storage.set(KEY, record);
  device.storage.set("botc-game-notes-v3:account:someone:before-storage-v4", "别的账号的原文");
  const page = await device.open();
  page.games()[0].title = "第 1 场（改）";
  assert.equal(page.save(), true);
  await device.settle();

  const { root, click } = await mountCard(device, page);
  assert.match(root.innerHTML, /当前空间 2 局对局，约 \d+ KB。浏览器给本站的空间还剩约 2\.0 GB。/);
  assert.equal(root.innerHTML.match(/升级存储前的原文/g).length, 1, "another account's original is not listed");

  assert.match(await click("persist"), /没有同意/);
  assert.match(root.innerHTML, /data-storage="persist"/);

  const files = [];
  const { document } = global;
  const { createObjectURL, revokeObjectURL } = URL;
  t.after(() => Object.assign(URL, { createObjectURL, revokeObjectURL }));
  URL.createObjectURL = (blob) => { files.push(blob); return "blob:test"; };
  URL.revokeObjectURL = () => {};
  document.createElement = () => ({ click() {}, remove() {} });
  document.body = { append() {} };
  await click("export");
  assert.equal(files.length, 1);
  const original = JSON.parse(await files[0].text());
  assert.deepEqual(original, JSON.parse(record), "exactly what was stored before the upgrade");
  assert.equal(page.notes.previewNotesImport(original).changed, 1, "the exported original can be restored as a backup");

  device.confirm = false;
  await click("remove");
  assert.match(root.innerHTML, /升级存储前的原文/);
  device.confirm = true;
  assert.equal(await click("remove"), "已删除。");
  assert.doesNotMatch(root.innerHTML, /升级存储前的原文/);
  const { listNotesBackups } = await page.load("notes/notes-storage.js");
  const kept = await listNotesBackups(global.window.localStorage);
  assert.deepEqual(await Promise.all(kept.map((backup) => backup.read())), ["别的账号的原文"], "only this space's original is gone");
  assert.equal((await device.open()).games().length, 2);
});

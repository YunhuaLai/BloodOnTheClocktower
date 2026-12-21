// notes-storage*.test.js 共用：一台「设备」，localStorage、IndexedDB 桩和时钟跨页面共用，可以反复打开页面。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createFakeIndexedDB } = require("./fake-indexeddb.js");
const { playLargeGame } = require("./large-game.js");

const KEY = "botc-game-notes-v3:guest";
const DAY_MS = 24 * 60 * 60 * 1000;
const clone = (value) => JSON.parse(JSON.stringify(value));
const size = (storage) => [...storage].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
const bodyKeys = (storage) => [...storage.keys()].filter((key) => key.includes(":game:"));

// 一台设备：localStorage、IndexedDB 和时钟跨页面共用。open() 等于打开（或刷新）一个页面。
function createDevice(t, { indexedDB = true, quota = Infinity } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-storage-"));
  const source = path.join(directory, "source");
  fs.cpSync(path.resolve(__dirname, "../../frontend/scripts"), source, { recursive: true });
  fs.writeFileSync(path.join(source, "package.json"), '{"type":"module"}');
  const saved = { window: global.window, document: global.document, indexedDB: Object.getOwnPropertyDescriptor(globalThis, "indexedDB"), warn: console.warn, now: Date.now };
  const device = { storage: new Map(), quota, failKeys: null, cold: createFakeIndexedDB(), warnings: [], alerts: [], confirm: true, clock: 0 };
  let timers = [];
  let pages = 0;
  const { storage } = device;
  global.document = { querySelector: () => null, getElementById: () => null };
  console.warn = (...args) => device.warnings.push(args.map(String).join(" "));
  Date.now = () => saved.now() + device.clock;
  if (indexedDB) Object.defineProperty(globalThis, "indexedDB", { value: device.cold.factory, configurable: true, writable: true });

  device.write = (key, value) => {
    const next = size(storage) - (storage.has(key) ? key.length + storage.get(key).length : 0) + key.length + value.length;
    if (next > device.quota || device.failKeys?.(key)) throw Object.assign(new Error("quota"), { name: "QuotaExceededError" });
    storage.set(key, value);
  };
  // 到时间的定时器都跑掉，直到没有新的、IndexedDB 也停下来。
  device.settle = async (milliseconds = 2000) => {
    device.clock += milliseconds;
    for (let round = 0; round < 60; round += 1) {
      const due = timers.filter((timer) => timer.at <= Date.now());
      timers = timers.filter((timer) => !due.includes(timer));
      for (const timer of due) void timer.run();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  device.open = async ({ start = true, patch } = {}) => {
    timers = [];
    const listeners = new Map();
    global.window = {
      addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) || []), listener]),
      removeEventListener() {},
      setTimeout: (run, delay = 0) => {
        const timer = { run, at: Date.now() + delay };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (timer) => { timers = timers.filter((item) => item !== timer); },
      alert: (message) => device.alerts.push(message),
      confirm: () => device.confirm,
      localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => device.write(key, String(value)),
        removeItem: (key) => storage.delete(key),
        get length() { return storage.size; },
        key: (index) => [...storage.keys()][index] ?? null,
      },
    };
    // 每个页面一份新的模块：模块里的状态不跨页面。
    const root = path.join(directory, `page-${pages += 1}`);
    fs.cpSync(source, root, { recursive: true });
    if (patch) {
      const file = path.join(root, patch.file);
      const text = fs.readFileSync(file, "utf8");
      assert.ok(text.includes(patch.from), patch.from);
      fs.writeFileSync(file, text.replace(patch.from, patch.to));
    }
    const load = (name) => import(pathToFileURL(path.join(root, name)).href);
    const page = {
      load,
      notes: await load("notes-state.js"),
      replay: await load("notes/notes-replay.js"),
      state: (await load("state.js")).state,
      digest: (await load("notes/notes-cloud-merge.js")).getGameDigest,
      emit: (event) => (listeners.get("storage") || []).forEach((listener) => listener(event)),
    };
    page.games = () => page.notes.ensureNotesState().games;
    page.save = () => page.notes.saveNotesState({ immediate: true, touch: false });
    if (start) await page.notes.startNotesStorage();
    return page;
  };
  t.after(() => {
    global.window = saved.window;
    global.document = saved.document;
    console.warn = saved.warn;
    Date.now = saved.now;
    if (saved.indexedDB) Object.defineProperty(globalThis, "indexedDB", saved.indexedDB);
    else delete globalThis.indexedDB;
    // 系统忙时，Windows 可能还占着刚读过的文件，删除要重试。
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  return device;
}

// 旧版写出的单键记录。
function oldRecord(games, extra = {}) {
  return JSON.stringify({
    schemaVersion: 3, activeGameId: games[0]?.id || "", games: games.map((game) => ({ ...game, schemaVersion: game.schemaVersion ?? 9 })),
    deletedGameIds: [], imports: {}, sync: {}, drafts: {}, ...extra,
  });
}

async function largeGames(device, count) {
  const page = await device.open({ start: false });
  return Array.from({ length: count }, (_, index) => clone(playLargeGame(page, { title: `第 ${index + 1} 场` })));
}

module.exports = { bodyKeys, clone, createDevice, DAY_MS, KEY, largeGames, oldRecord, size };

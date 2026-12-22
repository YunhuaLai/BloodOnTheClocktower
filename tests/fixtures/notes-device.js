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

// 每打开一个页面就要一整套新的模块文件。硬链接比复制快得多，也不会让几个测试进程抢着写磁盘。
function linkTree(from, to) {
  fs.mkdirSync(to);
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) linkTree(source, target);
    else fs.linkSync(source, target);
  }
}

// 一台设备：localStorage、IndexedDB 和时钟跨页面共用。open() 等于打开（或刷新）一个页面；之前打开的页面还能接着调用，
// 但它的定时器都停了，等于被系统冻结的标签页。serviceWorker 可以换成 fakeServiceWorker() 造的桩。
function createDevice(t, { indexedDB = true, quota = Infinity } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-storage-"));
  const source = path.join(directory, "source");
  fs.cpSync(path.resolve(__dirname, "../../frontend/scripts"), source, { recursive: true });
  fs.writeFileSync(path.join(source, "package.json"), '{"type":"module"}');
  const globals = ["indexedDB", "navigator"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const saved = { window: global.window, document: global.document, warn: console.warn, now: Date.now };
  const device = { storage: new Map(), quota, failKeys: null, failName: "QuotaExceededError", cold: createFakeIndexedDB(), warnings: [], alerts: [], confirms: [], confirm: true, clock: 0,
    serviceWorker: undefined, app: { innerHTML: "", querySelectorAll: () => [], querySelector: () => null } };
  let timers = [];
  let pages = 0;
  const { storage } = device;
  global.document = {
    querySelector: (selector) => (selector === "#app" ? device.app : null), querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, title: "", body: { classList: { toggle() {}, add() {}, remove() {} } },
  };
  Object.defineProperty(globalThis, "navigator", { value: { get serviceWorker() { return device.serviceWorker; } }, configurable: true, writable: true });
  console.warn = (...args) => device.warnings.push(args.map(String).join(" "));
  Date.now = () => saved.now() + device.clock;
  if (indexedDB) Object.defineProperty(globalThis, "indexedDB", { value: device.cold.factory, configurable: true, writable: true });

  device.write = (key, value) => {
    const next = size(storage) - (storage.has(key) ? key.length + storage.get(key).length : 0) + key.length + value.length;
    if (next > device.quota || device.failKeys?.(key)) throw Object.assign(new Error("cannot write"), { name: device.failName });
    storage.set(key, value);
  };
  // 到时间的定时器都跑掉，直到没有新的、IndexedDB 也停下来。
  device.settle = async (milliseconds = 2000) => {
    // 先让已经开始的异步步骤走到定时器那里，再拨时钟。
    for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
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
      location: { pathname: "/", search: "", hash: "" },
      scrollTo() {},
      addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) || []), listener]),
      removeEventListener() {},
      setTimeout: (run, delay = 0) => {
        const timer = { run, at: Date.now() + delay };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (timer) => { timers = timers.filter((item) => item !== timer); },
      alert: (message) => device.alerts.push(message),
      confirm: (message) => {
        device.confirms.push(message);
        return device.confirm;
      },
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
    linkTree(source, root);
    if (patch) {
      const file = path.join(root, patch.file);
      const text = fs.readFileSync(file, "utf8");
      assert.ok(text.includes(patch.from), patch.from);
      fs.rmSync(file); // 是硬链接，直接写会连原来那份一起改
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
  t.after(async () => {
    // 页面还在后台整理的，让它收尾再撤掉这些全局对象；到时间的定时器不再跑。
    for (let round = 0; round < 60; round += 1) await new Promise((resolve) => setImmediate(resolve));
    global.window = saved.window;
    global.document = saved.document;
    console.warn = saved.warn;
    Date.now = saved.now;
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    // 系统忙时，Windows 可能还占着刚读过的文件，要重试。不用 rmSync 的 maxRetries：Node 20 在 Windows 上会为每个
    // 非空目录都等一遍，一次清理要几十秒。
    for (let attempt = 1; ; attempt += 1) {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
        return;
      } catch (error) {
        if (attempt === 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  });
  return device;
}

// navigator.serviceWorker 的桩。reads：当前生效的那一版说自己能读的外层格式；undefined 是还没有应答代码的旧版。
function fakeServiceWorker(reads) {
  const listeners = [];
  const workerOf = (format) => ({
    postMessage(_message, [port]) {
      if (format) port.postMessage({ version: "test", notesStorageFormat: format });
      else port.close(); // 不回答；不关掉的话，测试进程会一直等着
    },
  });
  const container = {
    registration: { active: workerOf(reads) },
    getRegistration: async () => container.registration,
    addEventListener: (_type, listener) => listeners.push(listener),
    // 新版装好并接管页面。
    replace(format) {
      container.registration = { active: workerOf(format) };
      for (const listener of listeners) listener();
    },
  };
  return container;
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

module.exports = { bodyKeys, clone, createDevice, DAY_MS, fakeServiceWorker, KEY, largeGames, oldRecord, size };

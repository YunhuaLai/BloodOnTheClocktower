// 访客座位页（/board#room-…）的轮询：后台不请求，失败逐步放慢，恢复后立刻续上，离开后全部停掉。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const board = { players: [{ seat: 1, name: "甲" }, { seat: 2, name: "乙" }], number: 1, left: 0 };

async function openRoom(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-room-guest-"));
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const { join } = await import(pathToFileURL(path.join(directory, "rooms/guest.js")).href);

  const keys = ["document", "window", "localStorage", "Option", "fetch", "setTimeout", "clearTimeout", "setInterval", "clearInterval"];
  const previous = Object.fromEntries(keys.map((key) => [key, global[key]]));
  t.after(() => {
    Object.assign(global, previous);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  const listeners = new Map();
  const target = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => listeners.get(type) === listener && listeners.delete(type),
  };
  const element = (extra = {}) => ({ textContent: "", innerHTML: "", value: "", parentNode: { hidden: false }, replaceChildren() {}, ...extra });
  const nodes = { p: [element(), element()], button: [element(), element()], select: element(), textarea: element() };
  const controls = { querySelectorAll: (name) => nodes[name], querySelector: (name) => nodes[name] };
  const storage = new Map();
  const polls = new Map(); // pending setTimeout calls that are not the 12 s request timeout
  const room = { online: true, reads: 0, claimError: null };
  let timerId = 0;
  Object.assign(global, {
    document: { hidden: false, ...target },
    window: target,
    localStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    Option: function Option() {},
    setTimeout: (callback, ms) => {
      timerId += 1;
      if (ms !== 12000) polls.set(timerId, { callback, ms });
      return timerId;
    },
    clearTimeout: (id) => polls.delete(id),
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async (url, { body }) => {
      const { action } = JSON.parse(body);
      if (action === "read") room.reads += 1;
      if (!room.online) throw new TypeError("Failed to fetch");
      if (String(url).includes("/auth/")) {
        return { ok: true, json: async () => ({ user: { id: "guest", is_anonymous: true }, access_token: "token", refresh_token: "refresh", expires_at: Date.now() / 1000 + 3600 }) };
      }
      if (room.gone) return { ok: false, json: async () => ({ code: "P0001", message: "unavailable" }) };
      if (action === "claim") return { ok: false, json: async () => room.claimError };
      return { ok: true, json: async () => ({ board, taken: [], online: true }) };
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const table = element();
  const leave = join({ children: [controls, table] }, "invitation");
  await settle();
  return {
    room, nodes, table, listeners, polls, leave, settle,
    delays: () => [...polls.values()].map(({ ms }) => ms),
    async tick() {
      const [[id, { callback }]] = polls;
      polls.delete(id);
      callback();
      await settle();
    },
    async show(hidden) {
      document.hidden = hidden;
      listeners.get("visibilitychange")();
      await settle();
    },
  };
}

test("polling slows down while the connection fails and recovers at once when it is back", async (t) => {
  const page = await openRoom(t);
  assert.deepEqual(page.delays(), [2000]);

  page.room.online = false;
  const waits = [];
  for (let index = 0; index < 6; index += 1) {
    await page.tick();
    waits.push(...page.delays());
  }
  assert.deepEqual(waits, [4000, 8000, 16000, 30000, 30000, 30000]);
  assert.match(page.nodes.p[0].textContent, /连接中断/);

  page.room.online = true;
  const reads = page.room.reads;
  page.listeners.get("online")();
  await page.settle();
  assert.equal(page.room.reads, reads + 1);
  assert.deepEqual(page.delays(), [2000]);
});

test("a hidden page stops polling, and leaving the room stops everything", async (t) => {
  const page = await openRoom(t);
  const reads = page.room.reads;
  await page.show(true);
  assert.deepEqual(page.delays(), []);
  assert.equal(page.room.reads, reads);

  await page.show(false);
  assert.equal(page.room.reads, reads + 1);
  assert.deepEqual(page.delays(), [2000]);

  page.leave();
  assert.deepEqual(page.delays(), []);
  assert.equal(page.listeners.size, 0);
});

test("a seat someone else just took is named as the reason", async (t) => {
  const page = await openRoom(t);
  const [claim] = page.nodes.button;
  page.nodes.select.value = "1";

  page.room.claimError = { code: "23505", message: "duplicate key value violates unique constraint" };
  await claim.onclick({ currentTarget: claim });
  assert.equal(page.nodes.p[1].textContent, "这个座位刚被别人认领，请换一个座位。");

  page.room.claimError = { code: "P0001", message: "identity required" };
  await claim.onclick({ currentTarget: claim });
  assert.equal(page.nodes.p[1].textContent, "认领失败，请检查网络后重试。");
});

test("a room that is gone stops the polling and leads back to the join form", async (t) => {
  const page = await openRoom(t);
  assert.doesNotMatch(page.table.innerHTML, /href="\/board"/);
  page.room.gone = true;
  await page.tick();
  assert.equal(page.nodes.p[0].textContent, "房间不存在或已关闭");
  assert.match(page.table.innerHTML, /<a class="secondary-link" href="\/board">重新输入邀请码<\/a>/);
  assert.deepEqual(page.delays(), []);
  assert.equal(page.listeners.size, 0);
});

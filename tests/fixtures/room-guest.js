// 玩家手机上的房间页，配一个假的服务器：每个测试写明它怎么回答。
const { after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createListeners, fakeRealtime } = require("./realtime");
const { removeTempDirectory } = require("./temp-directory.js");

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const LINE = "line-room";
const board = { players: [{ seat: 1, name: "甲" }, { seat: 2, name: "乙" }], number: 1, left: 0 };
const seat = (number, extra = {}) => ({ claim: "claim-" + number, seat: number, name: board.players[number - 1].name, team: false, mark: "mark", memo: "", ...extra });

// One copy of the scripts for the tests without an account and one for those with: who is signed in is read once per page.
const copies = new Map();
function copyScripts(name) {
  if (!copies.has(name)) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-room-guest-"));
    copies.set(name, directory);
    fs.cpSync(path.resolve(__dirname, "../../frontend/scripts"), directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  }
  return copies.get(name);
}
after(async () => {
  for (const directory of copies.values()) {
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  }
});

const settle = async () => { for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve)); };

// 一个测试可以先后打开几个页面，收尾只做一次。页面手上可能还有请求（比如刚看过，正在告诉说书人）：等它们做完、
// 都离开房间，再把全局对象换回测试之前的。
const opened = new WeakMap();
function pagesOf(t) {
  if (!opened.has(t)) {
    const keys = ["document", "window", "localStorage", "Option", "fetch", "confirm", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "WebSocket"];
    const previous = Object.fromEntries(keys.map((key) => [key, global[key]]));
    const pages = [];
    opened.set(t, pages);
    t.after(async () => {
      await settle();
      for (const leave of pages) leave();
      Object.assign(global, previous);
    });
  }
  return opened.get(t);
}

/** old：数据库还没执行 room_seats 迁移。votes：手机提名和举手的迁移也执行了，回答里的 floor（见 room.floor，测试直接改它）。letters：发身份的迁移也执行了。setup：建对局和夜间信息的迁移也执行了，说书人发来的座位表。live：通知的迁移也执行了，回答里多出来的（lobby、hands，见 room.live）；频道是 LINE 和「line-」加认领的编号，Date.now 改成虚拟的，用 pass(ms) 走。leaving：删除账号的迁移也执行了，谁的账号在冷静期里。stored：打开前本机已有的记录（带 session 就是登录着账号）。answers：每个动作的回答。 */
async function openRoom(t, { old = false, letters = false, setup = null, votes = null, live = null, leaving, stored = {}, answers = {} } = {}) {
  const directory = copyScripts(stored === session ? "account" : "guest");
  const load = (file) => import(pathToFileURL(path.join(directory, file)).href);

  const pages = pagesOf(t);

  const { listeners, target } = createListeners();
  const storage = new Map(Object.entries(stored).map(([key, value]) => [key, JSON.stringify(value)]));
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    key: (index) => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  };
  const element = () => ({ textContent: "", innerHTML: "", value: "", hidden: false, disabled: false, options: [], focus() {}, select() {},
    replaceChildren(...options) { this.options = options; }, setAttribute(name, value) { this[name] = value; },
    classList: { toggle() {} }, getBoundingClientRect: () => ({ top: 500 }) });
  const nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  };
  node("[data-seat]").children = [element(), element()];

  const polls = new Map(); // pending setTimeout calls that are not the 12 s request timeout
  const room = { old, letters, setup, floor: votes, live, setups: [], leaving, leavings: [], visits: 0, plays: 0, phones: 0, online: true, calls: [], confirms: [], answers: { ...answers }, signups: 0 };
  const seen = (extra = {}) => ({ board, taken: [], online: true, open: true, layout: 1, ...extra });
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  let timerId = 0;
  const realtime = fakeRealtime();
  const seconds = []; // 每秒跑一次的
  let now = Date.now();
  if (live) t.mock.method(Date, "now", () => now);
  Object.assign(global, {
    WebSocket: realtime.WebSocket,
    document: { hidden: false, querySelector: () => null, querySelectorAll: () => [], ...target },
    window: { ...target, localStorage, navigator: {}, location: { hash: "", search: "", pathname: "/board" }, setTimeout: () => 0, clearTimeout() {} },
    localStorage,
    Option: function Option(text, value) { Object.assign(this, { text, value: String(value) }); },
    confirm: (text) => { room.confirms.push(text); return true; },
    setTimeout: (callback, ms) => {
      timerId += 1;
      if (ms !== 12000) polls.set(timerId, { callback, ms, at: Date.now() + ms });
      return timerId;
    },
    clearTimeout: (id) => polls.delete(id),
    setInterval: (callback, ms) => {
      if (ms === 1000) {
        seconds.push(callback);
        return 0;
      }
      timerId += 1; // 连接的心跳
      polls.set(timerId, { callback, ms, at: Date.now() + ms, isRepeating: true });
      return timerId;
    },
    clearInterval: (id) => polls.delete(id),
    fetch: async (url, { body, headers }) => {
      const name = String(url).split("?")[0].split("/").at(-1);
      const { action, payload, ...rest } = JSON.parse(body);
      const bearer = headers.Authorization || headers.authorization || "";
      const as = { "Bearer account": "account", "Bearer token": "guest" }[bearer] || "nobody";
      if (name === "notes_room_visit") {
        room.visits += 1;
        if (!room.live && room.online) return reply(404, { code: "PGRST202", message: "Could not find the function public.notes_room_visit" });
      }
      if (name === "notes_room_play") {
        room.plays += 1;
        if (!room.floor && room.online) return reply(404, { code: "PGRST202", message: "Could not find the function public.notes_room_play" });
      }
      if (name === "notes_room_phone") {
        room.phones += 1;
        if (!room.letters && room.online) return reply(404, { code: "PGRST202", message: "Could not find the function public.notes_room_phone" });
      }
      if (name === "notes_room_setup") {
        room.setups.push({ action, payload, as, ...rest });
        if (!room.online) throw new TypeError("Failed to fetch");
        if (!room.setup) return reply(404, { code: "PGRST202", message: "Could not find the function public.notes_room_setup" });
        const value = typeof room.setup === "function" ? await room.setup() : room.setup;
        return value instanceof Error ? reply(value.status, { message: value.message }) : reply(200, value);
      }
      // 谁的账号在冷静期里。leaving 没有写：迁移还没执行。
      if (name === "account_leaving") {
        room.leavings.push({ as, ...rest });
        if (!room.online) throw new TypeError("Failed to fetch");
        return room.leaving ? reply(200, room.leaving) : reply(404, { code: "PGRST202", message: "Could not find the function public.account_leaving" });
      }
      room.calls.push({ name, action, payload, as, ...rest });
      if (!room.online) throw new TypeError("Failed to fetch");
      if (String(url).includes("/auth/")) {
        if (room.auth) return room.auth(name);
        room.signups += 1;
        return reply(200, { user: { id: "guest", is_anonymous: true }, access_token: "token", refresh_token: "refresh", expires_at: Date.now() / 1000 + 3600 });
      }
      if (name === "notes_room_guest" && room.old) {
        return reply(404, { code: "PGRST202", message: "Could not find the function public.notes_room_guest" });
      }
      if (room.gone) return reply(400, { code: "P0001", message: "unavailable" });
      const answer = room.answers[action];
      const value = typeof answer === "function" ? await answer({ payload, as, ...rest }) : answer;
      if (value instanceof Error) return reply(value.status || 400, { code: value.code, message: value.message });
      if (name === "notes_room") return reply(200, value === undefined ? (action === "read" ? { board, taken: [], online: true } : null) : value);
      return reply(200, { ...(/_(phone|play|visit)$/.test(name) && room.setup ? { tells: true } : {}), ...(/_(play|visit)$/.test(name) && room.floor ? { floor: structuredClone(room.floor) } : {}),
        ...seen(value), ...(name === "notes_room_visit" ? { lines: [LINE, ...(value?.mine ? ["line-" + value.mine.claim] : [])], ...structuredClone(room.live) } : {}) });
    },
  });
  // The page looks these up only when it has to know about an account; on a busy machine loading them outlasts settle().
  if (stored === session) {
    await load("notes-state.js");
    await load("notes/notes-cloud.js");
  }
  await load("notes/notes-spaces.js");
  const { join } = await load("rooms/guest.js");
  const table = node("[data-board]");
  const leave = join({ children: [{ querySelector: node }], querySelector: node }, CODE);
  pages.push(leave);
  await settle();

  const data = (name) => node(`[data-${name}]`);
  return {
    room, realtime, node, table, listeners, polls, storage, leave, settle, data, seen, load,
    status: node("p"), select: node("select"), memo: node("textarea"),
    badge: () => (data("seat").hidden ? "" : data("seat").children.map((item) => item.textContent).join(" ")),
    choices: () => node("select").options.map((option) => option.text),
    count: (action) => room.calls.filter((call) => call.action === action).length,
    delays: () => [...polls.values()].map(({ ms }) => ms),
    async tick() {
      const [[id, { callback }]] = polls;
      polls.delete(id);
      callback();
      await settle();
    },
    /** 每秒跑一次的都跑一次。 */
    async second() {
      seconds.forEach((callback) => callback());
      await settle();
    },
    /** 过这么久：到点的都照顺序跑一遍。只在 live 时用。 */
    async pass(ms) {
      const until = now + ms;
      for (;;) {
        const [next] = [...polls].filter(([, { at }]) => at <= until).sort(([, a], [, b]) => a.at - b.at);
        if (!next) break;
        now = Math.max(now, next[1].at);
        if (next[1].isRepeating) next[1].at += next[1].ms;
        else polls.delete(next[0]);
        next[1].callback();
        await settle();
      }
      now = until;
    },
    async press(name) {
      await data(name).onclick();
      await settle();
    },
    async claim(number) {
      node("select").value = String(number);
      await data("claim").onclick();
      await settle();
    },
    write(text) {
      node("textarea").value = text;
      node("textarea").oninput();
    },
    async show(hidden) {
      document.hidden = hidden;
      listeners.get("visibilitychange")();
      await settle();
    },
  };
}

const failure = (message, code, status = 400) => Object.assign(Error(message), { code, status });
// An identity saved on an earlier visit.
const saved = { ["board-guest:" + CODE]: { access_token: "token", refresh_token: "refresh", expires_at: Date.now() / 1000 + 3600, id: "guest" } };
const LOGIN = "botc-notes-cloud-session-v3";
const session = { [LOGIN]: { session: { access_token: "account", refresh_token: "refresh-account", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: ACCOUNT, email: "a@example.org" } } } };

module.exports = { ACCOUNT, CODE, LINE, LOGIN, board, failure, openRoom, saved, seat, session };

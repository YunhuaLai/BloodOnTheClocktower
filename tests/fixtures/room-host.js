// 开着多人房间面板的说书人页面，配一个假的服务器。真正的数据库规则由 scripts/check-room-seats.mjs 和 check-room-letters.mjs 检查。
const { openGuide } = require("./guide-page");

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const chef = [{ id: "r001", name: "厨师", type: "townsfolk", abilityData: {} }];
const SESSION = JSON.stringify({ session: {
  access_token: "account", refresh_token: "refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: ACCOUNT, email: "a@example.org" } } });
const settle = async () => { for (let index = 0; index < 30; index += 1) await new Promise((resolve) => setImmediate(resolve)); };

// 和 notes_room_send 一样的回答；真正的规则由 scripts/check-room-letters.mjs 检查。
function sendLetters(server, action, payload) {
  if (action !== "list") {
    if (!payload.page || !Number.isInteger(payload.turn)) return { error: "没带页面和序号" };
    if (payload.turn <= server.turn) return { stale: true };
    server.turn = payload.turn;
  }
  const refused = [];
  let recalled;
  for (const { claim, player, content } of action === "send" ? payload.items : []) {
    if (server.seats.some((seat) => seat.claim === claim && seat.player === player)) {
      server.sent[claim] = { name: content.name, alignment: content.alignment ?? null, got: false, seen: false };
    } else refused.push(claim);
  }
  if (action === "recall" && server.sent[payload.claim]) {
    recalled = server.sent[payload.claim].seen;
    delete server.sent[payload.claim];
  }
  return { refused, recalled, claims: server.seats.filter((seat) => seat.claim).map(({ claim }) =>
    ({ claim, sure: !server.unsure.includes(claim), role: server.sent[claim] || null })) };
}

/** old：数据库还没执行 room_seats 迁移。letters：发身份的迁移也执行了。 */
async function openHost(t, { old = false, letters = false, roles = chef, seats = { 1: { name: "甲" }, 2: { name: "乙" } } } = {}) {
  const page = await openGuide(t, { roles, seats, stored: { "botc-notes-cloud-session-v3": SESSION } });
  const keys = ["localStorage", "location", "fetch", "confirm", "alert", "Option", "setTimeout", "clearTimeout"];
  const previous = Object.fromEntries(keys.map((key) => [key, global[key]]));
  t.after(() => { Object.assign(global, previous); });

  const storage = global.window.localStorage;
  const removed = new Set();
  const read = storage.getItem;
  Object.assign(storage, {
    getItem: (key) => (removed.has(key) ? null : read(key)),
    removeItem: (key) => removed.add(key),
    setItem: ((write) => (key, value) => { removed.delete(key); write(key, String(value)); })(storage.setItem),
  });

  // What the page draws on: the button in the notes and the panel.
  const element = () => ({ textContent: "", innerHTML: "", value: "", hidden: false, disabled: false, dataset: {}, focus() {}, select() {}, add() {}, replaceChildren() {} });
  const dialogs = [];
  global.document.createElement = () => {
    const nodes = new Map();
    const dialog = { ...element(), open: false, querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, dialog.make());
      return nodes.get(selector);
    }, make() {
      const inner = new Map();
      return { ...element(), querySelector(selector) {
        if (!inner.has(selector)) inner.set(selector, element());
        return inner.get(selector);
      } };
    }, showModal() { dialog.open = true; }, close() { dialog.open = false; }, remove() { dialog.open = false; dialog.removed = true; } };
    dialogs.push(dialog);
    return dialog;
  };
  const polls = new Map();
  let timerId = 0;
  const server = { old, letters, calls: [], sends: [], answers: {}, seats: [], open: true, sent: {}, unsure: [], turn: 0 };
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  const listeners = new Map();
  Object.assign(global.window, {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => listeners.get(type) === listener && listeners.delete(type),
    location: { pathname: "/notes", search: "", hash: "", origin: "https://example.org" },
  });
  Object.assign(global, {
    localStorage: storage,
    location: global.window.location,
    confirm: global.window.confirm,
    alert: global.window.alert,
    Option: function Option() {},
    setTimeout: (callback, ms) => {
      timerId += 1;
      polls.set(timerId, { callback, ms });
      return timerId;
    },
    clearTimeout: (id) => polls.delete(id),
    fetch: async (url, { body }) => {
      const name = String(url).split("/").at(-1);
      const { action, payload, ...rest } = JSON.parse(body);
      if (!name.startsWith("notes_room")) return reply(200, {});
      if (name === "notes_room_send") {
        server.sends.push({ action, payload, invitation: rest.invitation });
        if (server.offline || server.letters === "offline") throw new TypeError("Failed to fetch");
        if (!server.letters) return reply(404, { code: "PGRST202", message: "Could not find the function" });
        const answer = server.answers["letters:" + action];
        if (answer) return reply(answer.status || 200, answer.body);
        return reply(200, sendLetters(server, action, payload));
      }
      server.calls.push({ name, action, payload, ...rest });
      if (server.offline) throw new TypeError("Failed to fetch");
      if (name === "notes_room_host" && server.old) return reply(404, { code: "PGRST202", message: "Could not find the function" });
      const answer = server.answers[action];
      if (answer) return reply(answer.status || 200, answer.body);
      if (name === "notes_room") return reply(200, action === "close" ? null : CODE);
      return reply(200, { room: CODE, open: server.open, seats: server.seats });
    },
  });
  const button = { dataset: { gameId: page.current().id }, textContent: "" };
  global.document.querySelectorAll = (selector) => (selector.includes("host-room") ? [button] : []);
  server.seats = page.current().players.map(({ id, seat, name }) => ({ player: id, seat, name }));
  await page.load("rooms/host.js");
  const status = await page.load("rooms/status.js");
  status.enterNotes(); // as if the page had just been opened

  const key = `notes-room:${ACCOUNT}:${page.current().id}`;
  const pageKey = "notes-room-page:" + CODE;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  return {
    ...page, server, storage, polls, button, dialogs, key, status, pageKey, listeners,
    later: (ms) => { now += ms; },
    // 这个浏览器的另一个标签页，用同样的两条记录说明自己在发，还是已经关掉了。
    otherTab: (name = "page-b") => ({
      hold() {
        storage.setItem(`${pageKey}:${name}`, now + 35000);
        storage.setItem(pageKey, name);
      },
      leave: () => storage.setItem(`${pageKey}:${name}`, now + 5000),
    }),
    // 一个标签页说自己还会发多久，毫秒。
    liveFor: (name) => Number(storage.getItem(`${pageKey}:${name}`)) - now,
    panel: () => dialogs.at(-1),
    // 名单上某一座的那一段。
    row: (seat) => dialogs[0].querySelector("[data-seats]").querySelector("ul").innerHTML.split("<li>").find((part) => part.includes(`>${seat} 号`)),
    pressRow: async (action, claim) => {
      dialogs[0].querySelector("[data-seats]").querySelector("ul").onclick({ target: { closest: (selector) =>
        (selector === "[data-letter]" ? { dataset: { letter: action, claim } } : null) } });
      await settle();
    },
    calls: () => server.calls.map((call) => call.name + ":" + call.action),
    async press() {
      page.tap("host-room");
      await settle();
    },
    async tick() {
      const [[id, { callback }]] = polls;
      polls.delete(id);
      callback();
      await settle();
    },
    async draw() {
      page.render();
      await settle();
    },
  };
}

module.exports = { ACCOUNT, CODE, openHost, settle };

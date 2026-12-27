// 开着多人房间面板的说书人页面，配一个假的服务器。真正的数据库规则由 scripts/check-room-seats.mjs 和 check-room-letters.mjs 检查。
const { openGuide } = require("./guide-page");
const { createListeners, fakeRealtime } = require("./realtime");

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const HOST_LINE = "line-host";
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

// 和 notes_room_tell 一样的回答；真正的规则由 scripts/check-room-tells.mjs 检查。
function tellPhones(server, action, payload) {
  if (action !== "list") {
    if (!payload.page || !Number.isInteger(payload.turn)) return { error: "没带页面和序号" };
    if (payload.turn <= server.tellTurn) return { stale: true };
    server.tellTurn = payload.turn;
  }
  const [refused, full] = [[], []];
  let [recalled, watched] = [0, 0];
  for (const { claim, player } of action === "send" ? payload.to : []) {
    const mine = server.told[claim] ||= {};
    if (!server.seats.some((seat) => seat.claim === claim && seat.player === player)) refused.push(claim);
    else if (!mine[payload.slot] && Object.keys(mine).length >= 30) full.push(claim);
    else mine[payload.slot] = { text: payload.text, number: payload.number, got: false, seen: false };
  }
  for (const [claim, mine] of action === "recall" ? Object.entries(server.told) : []) {
    for (const slot of Object.keys(mine)) {
      if ((payload.claim && payload.claim !== claim) || (payload.slot && payload.slot !== slot)) continue;
      recalled += 1;
      watched += Number(mine[slot].seen);
      delete mine[slot];
    }
  }
  return { refused, full, recalled, watched, claims: server.seats.filter((seat) => seat.claim).map(({ claim }) => ({
    claim, sure: !server.unsure.includes(claim), known: Boolean(server.sent[claim]),
    tells: Object.entries(server.told[claim] || {}).map(([slot, { got, seen }]) => ({ slot, got, seen })) })) };
}

// 和 notes_room_floor 一样的回答；真正的规则由 scripts/check-room-votes.mjs 检查。手机做了什么由测试直接改 server.floor：
//   calls [{ id, player, target }]，ballot.hands [{ player, up }]。
function answerFloor(server, action, payload) {
  const { floor } = server;
  const { board } = server.calls.findLast(({ payload: sent }) => sent?.board)?.payload || {};
  const isToday = (day) => Boolean(board?.day && board.number === day);
  let refused, was;
  if (action !== "list") {
    if (!payload.page || !Number.isInteger(payload.turn)) return { error: "没带页面和序号" };
    if (floor.page && floor.page !== payload.page) return { superseded: true };
    if (payload.turn <= server.floorTurn) return { stale: true };
    server.floorTurn = payload.turn;
  }
  const { ballot } = floor;
  if (action === "open") {
    if (isToday(payload.day)) Object.assign(floor, { day: payload.day, open: true, marks: payload.marks });
    else refused = "night";
  } else if (action === "close") floor.open = false;
  else if (action === "answer") {
    const call = floor.calls.find(({ id }) => id === payload.id);
    was = floor.withdrawn?.includes(payload.id) ? "withdrawn" : call ? "pending" : "taken";
    floor.calls = floor.calls.filter((item) => item !== call);
    floor.answered.push([payload.id, payload.ok]);
  } else if (action === "ballot") {
    if (floor.ended.includes(payload.id)) refused = "gone";
    else if (ballot?.id === payload.id) { /* 说过的，再说一遍 */ }
    else if (!isToday(payload.day)) refused = "night";
    else if (ballot) refused = "busy";
    else floor.ballot = { ...payload, state: "open", hands: [] };
  } else if (action === "lock") {
    if (ballot?.id === payload.id) ballot.state = "locked";
    else refused = "gone";
  } else if (action === "finish" || action === "cancel") {
    floor.ended.push(payload.id);
    if (ballot?.id === payload.id) floor.ballot = null;
  }
  const shown = floor.ballot && (({ id, day, nomination, target, exile, state, hands }) => ({ id, day, nomination, target, exile, state, hands }))(floor.ballot);
  return structuredClone({ ...(refused ? { refused } : {}), ...(was ? { was } : {}), day: floor.day, open: floor.open && isToday(floor.day),
    calls: board?.day ? floor.calls.filter(({ target }) => board.players.some((player) => player.id === target)) : [], ballot: shown || null });
}

/** 画着的一块 <div …>…</div>，里面还有 div 也算得对：[开头, 内容开始, 内容结束]。 */
function findDiv(html, mark) {
  const start = html.indexOf(mark);
  if (start < 0) return null;
  const from = html.indexOf(">", start) + 1;
  let depth = 1;
  for (const tag of html.slice(from).matchAll(/<(\/?)div\b/g)) {
    depth += tag[1] ? -1 : 1;
    if (!depth) return [start, from, from + tag.index];
  }
  return null;
}

// 和 notes_room_live 一样的回答；真正的规则由 scripts/check-room-push.mjs 检查。
function answerLive(server, action, payload) {
  const { live } = server;
  let refused;
  if (action !== "look") {
    if (!payload.page || !Number.isInteger(payload.turn)) return { error: "没带页面和序号" };
    if (live.page && live.page !== payload.page) return { superseded: true };
    if (payload.turn <= live.turn) return { stale: true };
    live.turn = payload.turn;
    if (action === "hands" && server.floor.ballot) refused = "voting";
    else live[action === "wait" ? "waiting" : "hands"] = payload.on;
  }
  return { ...(refused ? { refused } : {}), waiting: live.waiting, hands: live.hands, ...(live.off ? {} : { line: HOST_LINE }) };
}

/** old：数据库还没执行 room_seats 迁移。letters：发身份的迁移也执行了。tells：座位表和夜间信息的迁移也执行了。votes：手机提名和举手的也执行了。live：通知和等候室的也执行了，频道是 HOST_LINE。 */
async function openHost(t, { old = false, letters = false, tells = false, votes = false, live = false, rings = false, roles = chef, seats = { 1: { name: "甲" }, 2: { name: "乙" } }, ...options } = {}) {
  const page = await openGuide(t, { roles, seats, ...options, stored: { "botc-notes-cloud-session-v3": SESSION } });
  const keys = ["localStorage", "location", "fetch", "confirm", "alert", "Option", "sessionStorage", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "WebSocket"];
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
  const element = () => ({ textContent: "", innerHTML: "", value: "", hidden: false, disabled: false, dataset: {}, focus() {}, select() {}, add() {}, append() {}, replaceChildren() {}, setAttribute() {}, querySelectorAll: () => [] });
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
  const realtime = fakeRealtime();
  const server = { old, letters, tells, votes, live: live && { waiting: false, hands: false, turn: 0 }, lives: [], floors: [], floorTurn: 0,
    floor: { day: null, open: false, marks: null, calls: [], ballot: null, answered: [], ended: [] }, calls: [], sends: [], setups: [], phones: [], leavings: 0, leaving: {}, answers: {}, seats: [], open: true, sent: {}, told: {}, unsure: [], turn: 0, tellTurn: 0 };
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  // 手机上做过的事（测试直接改 server）数据库会让说书人的频道响：认领、提名和收回、举手和放下。只在 rings 时替它响。
  const readPhones = () => ({ seats: server.seats.map(({ claim }) => claim).join(), calls: server.floor.calls.map(({ id }) => id).join(),
    ballot: server.floor.ballot?.id, hands: JSON.stringify(server.floor.ballot?.hands.map(({ player, up }) => [player, up])) });
  let phones;
  function ringPhones() {
    const before = phones;
    phones = readPhones();
    if (before && (before.seats !== phones.seats || before.calls !== phones.calls || (before.ballot === phones.ballot ? before.hands !== phones.hands : phones.hands?.length > 2))) realtime.ring(HOST_LINE);
  }
  const { listeners, target } = createListeners();
  Object.assign(global.document, target);
  Object.assign(global.window, {
    ...target,
    location: { pathname: "/notes", search: "", hash: "", origin: "https://example.org" },
  });
  Object.assign(global, {
    localStorage: storage,
    location: global.window.location,
    confirm: global.window.confirm,
    alert: global.window.alert,
    Option: function Option() {},
    WebSocket: realtime.WebSocket,
    setTimeout: (callback, ms) => {
      timerId += 1;
      polls.set(timerId, { callback, ms, at: Date.now() + ms });
      return timerId;
    },
    clearTimeout: (id) => polls.delete(id),
    setInterval: () => 0, // 只有连接的心跳用它
    clearInterval: () => {},
    fetch: async (url, { body }) => {
      const name = String(url).split("/").at(-1);
      const { action, payload, ...rest } = JSON.parse(body);
      if (name === "account_leaving") {
        server.leavings += 1;
        return reply(200, server.leaving);
      }
      if (!name.startsWith("notes_room")) return reply(200, {});
      if (name === "notes_room_send") {
        server.sends.push({ action, payload, invitation: rest.invitation });
        if (server.offline || server.letters === "offline") throw new TypeError("Failed to fetch");
        if (!server.letters) return reply(404, { code: "PGRST202", message: "Could not find the function" });
        await server.lettersGate; // 测试拿住的一次：放开以前没有回答
        const answer = server.answers["letters:" + action];
        if (answer) return reply(answer.status || 200, answer.body);
        return reply(200, sendLetters(server, action, payload));
      }
      if (name === "notes_room_setup" || name === "notes_room_tell") {
        const isSetup = name === "notes_room_setup";
        server[isSetup ? "setups" : "phones"].push({ action, payload, invitation: rest.invitation });
        // slow：这一次先不处理。lost：处理了，回答丢了。
        const slow = !isSetup && server.slow;
        if (slow) await slow(action, payload);
        if (server.offline || server.tells === "offline") throw new TypeError("Failed to fetch");
        if (!server.tells) return reply(404, { code: "PGRST202", message: "Could not find the function" });
        const answer = server.answers[(isSetup ? "setup:" : "tell:") + action];
        if (answer) return reply(answer.status || 200, answer.body);
        const told = isSetup ? { saved: true } : tellPhones(server, action, payload);
        if (server.lost === action) throw new TypeError("Failed to fetch");
        return reply(200, told);
      }
      if (name === "notes_room_live") {
        server.lives.push({ action, payload, invitation: rest.invitation });
        if (server.slowLive) await server.slowLive(action, payload);
        if (server.offline || server.live === "offline") throw new TypeError("Failed to fetch");
        if (!server.live) return reply(404, { code: "PGRST202", message: "Could not find the function" });
        const answer = server.answers["live:" + action];
        if (answer) return reply(answer.status || 200, answer.body);
        const told = answerLive(server, action, payload);
        if (server.lostLive === action) throw new TypeError("Failed to fetch");
        return reply(200, told);
      }
      if (name === "notes_room_floor") {
        server.floors.push({ action, payload, invitation: rest.invitation });
        // slowFloor：这一次先不处理。lostFloor：处理了，回答丢了。
        if (server.slowFloor) await server.slowFloor(action, payload);
        if (server.offline || server.votes === "offline") throw new TypeError("Failed to fetch");
        if (!server.votes) return reply(404, { code: "PGRST202", message: "Could not find the function" });
        const answer = server.answers["floor:" + action];
        if (answer) return reply(answer.status || 200, answer.body);
        const told = answerFloor(server, action, payload);
        if (server.lostFloor === action) throw new TypeError("Failed to fetch");
        return reply(200, told);
      }
      server.calls.push({ name, action, payload, ...rest });
      if (server.slowHost) await server.slowHost(action, payload);
      if (server.offline) throw new TypeError("Failed to fetch");
      if (name === "notes_room_host" && server.old) return reply(404, { code: "PGRST202", message: "Could not find the function" });
      const answer = server.answers[action];
      if (answer) return reply(answer.status || 200, answer.body);
      if (name === "notes_room") return reply(200, action === "close" ? null : CODE);
      return reply(200, { room: CODE, open: server.open, seats: server.seats });
    },
  });
  // 按钮上的状态写在它里面的 [data-room-state]；合起来念：「多人房间 · 同步中 5/9」。
  const state = { textContent: "" };
  const button = { dataset: { gameId: page.current().id }, querySelector: () => state,
    get textContent() { return "多人房间" + (state.textContent && " · " + state.textContent); } };
  // 向导里「发到他手机」那一行：不重画整页，只换它自己。
  const PHONE = /(data-guide-phone>)([\s\S]*?)(<\/div>)/;
  const phoneLine = {
    get innerHTML() { return page.app.innerHTML.match(PHONE)[2]; },
    set innerHTML(value) { page.app.innerHTML = page.app.innerHTML.replace(PHONE, (_, start, old, end) => start + value + end); },
    querySelector: () => null,
  };
  const find = global.document.querySelector;
  global.document.querySelector = (selector) => {
    if (selector === "dialog[open]") return dialogs.find((dialog) => dialog.open) || null;
    if (selector === "[data-guide-phone]") return PHONE.test(page.app.innerHTML) ? phoneLine : null;
    return find(selector);
  };
  // 白天的手机提名和举手：同样只换那几块。
  const voteSlots = () => [...page.app.innerHTML.matchAll(/data-room-votes="([^"]*)"/g)].map(([mark, slot]) => ({
    dataset: { roomVotes: slot },
    get innerHTML() { const [, from, to] = findDiv(page.app.innerHTML, mark); return page.app.innerHTML.slice(from, to); },
    set innerHTML(value) {
      const [, from, to] = findDiv(page.app.innerHTML, mark);
      page.app.innerHTML = page.app.innerHTML.slice(0, from) + value + page.app.innerHTML.slice(to);
    },
    querySelectorAll: () => [],
  }));
  global.document.querySelectorAll = (selector) => (selector.includes("host-room") ? [button] : selector === "[data-room-votes]" ? voteSlots() : []);
  // 点开名单上的一座，返回那个框（host-seat.js）；点不开是 null。
  function openSeat(claim) {
    const isSeat = (dialog) => dialog?.open && dialog.className?.includes("room-seat-box");
    dialogs.filter(isSeat).forEach((dialog) => dialog.querySelector("[data-seat-close]").onclick());
    dialogs[0].querySelector("[data-seats]").querySelector("ul").onclick({ target: { closest: (selector) =>
      (selector === "[data-seat-open]" && claim ? { dataset: { seatOpen: claim } } : null) } });
    return isSeat(dialogs.at(-1)) ? dialogs.at(-1) : null;
  }
  const session = new Map();
  global.sessionStorage = { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => session.set(key, String(value)), removeItem: (key) => session.delete(key) };
  server.seats = page.current().players.map(({ id, seat, name }) => ({ player: id, seat, name }));
  await page.load("rooms/host.js");
  const status = await page.load("rooms/status.js");
  status.enterNotes(); // as if the page had just been opened

  const key = `notes-room:${ACCOUNT}:${page.current().id}`;
  const pageKey = "notes-room-page:" + CODE;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  return {
    ...page, popups: page.dialogs, server, realtime, storage, polls, button, dialogs, key, status, pageKey, listeners,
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
    openSeat,
    /** 名单上某一座点开以后写着什么：发送情况、说明和看得到的按钮。没有人的座位点不开，是空的。 */
    row(seat) {
      const cell = dialogs[0].querySelector("[data-seats]").querySelector("ul").innerHTML.split("<li>").find((part) => part.includes(`<b>${seat}</b>`));
      const box = openSeat(cell.match(/data-seat-open="([^"]*)"/)?.[1]);
      if (!box) return "";
      const [letter, waiting, send, recall] = ["[data-seat-letter]", "[data-seat-waiting]", "[data-seat-send]", "[data-seat-recall]"].map((selector) => box.querySelector(selector));
      const text = [letter.hidden ? "" : `${letter.className}">${letter.textContent}<`, waiting.hidden ? "" : "请他刷新页面；还不行就当面给他看", send.hidden ? "" : `[${send.textContent}]`, recall.hidden ? "" : "[撤回]"].join("");
      box.querySelector("[data-seat-close]").onclick();
      return text;
    },
    /** 点开一座，按里面的按钮：send、recall、release。藏着的按不到。 */
    async pressRow(action, claim) {
      const press = openSeat(claim)?.querySelector(`[data-seat-${action}]`);
      if (press && !press.hidden) press.onclick();
      await settle();
    },
    /** 点开的那个座位里写的结果。 */
    seatSaid: () => dialogs.findLast((dialog) => dialog.className?.includes("room-seat-box"))?.querySelector("[data-seat-result]").textContent,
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
    /** 过这么久：到点的都照顺序跑一遍。 */
    async pass(ms) {
      const until = now + ms;
      if (rings) ringPhones();
      for (;;) {
        const [next] = [...polls].filter(([, { at }]) => at <= until).sort(([, a], [, b]) => a.at - b.at);
        if (!next) break;
        polls.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].callback();
        await settle();
      }
      now = until;
    },
    /** 手机提名和举手画着的一块：panel、note、row:提名编号。没有这一块是 null。 */
    votes: (slot = "panel") => voteSlots().find((node) => node.dataset.roomVotes === slot)?.innerHTML ?? null,
    session,
    async draw() {
      page.render();
      await settle();
    },
  };
}

module.exports = { ACCOUNT, CODE, HOST_LINE, openHost, settle };

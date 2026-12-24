// 说书人的「多人房间」：开房、座位名单、释放和停止认领、自动续上、同一局只有一个页面在发，以及数据库还没有新函数时照旧能用。
// 服务器是假的，真正的数据库规则由 scripts/check-room-seats.mjs 检查。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openGuide } = require("./fixtures/guide-page");

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const roles = [{ id: "r001", name: "厨师", type: "townsfolk", abilityData: {} }];
const SESSION = JSON.stringify({ session: {
  access_token: "account", refresh_token: "refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: ACCOUNT, email: "a@example.org" } } });
const settle = async () => { for (let index = 0; index < 30; index += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** old：数据库还没执行 room_seats 迁移。 */
async function openHost(t, { old = false } = {}) {
  const page = await openGuide(t, { roles, seats: { 1: { name: "甲" }, 2: { name: "乙" } }, stored: { "botc-notes-cloud-session-v3": SESSION } });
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
  const server = { old, calls: [], answers: {}, seats: [], open: true };
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  Object.assign(global.window, { addEventListener() {}, location: { pathname: "/notes", search: "", hash: "", origin: "https://example.org" } });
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
  return {
    ...page, server, storage, polls, button, dialogs, key, status,
    pageKey: "notes-room-page:" + CODE,
    panel: () => dialogs.at(-1),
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

test("开房：座位表带着玩家标识发出去，按钮上看得到在同步、几个座位已认领", async (t) => {
  const page = await openHost(t);
  page.server.seats[0].claim = "claim-1";
  await page.press();
  const [create] = page.server.calls;
  assert.equal(create.name + ":" + create.action, "notes_room_host:create");
  assert.deepEqual(create.payload.board.players.map(({ id, seat }) => [id, seat]), page.current().players.map(({ id, seat }) => [id, seat]));
  assert.equal(JSON.stringify(create.payload).includes("trueRole"), false, "只发公开的圆桌");
  assert.equal(page.button.textContent, "多人房间 · 同步中 1/7");
  assert.equal(page.storage.getItem(page.key), CODE);
  assert.equal(page.storage.getItem(page.pageKey), create.payload.page);

  const seats = page.panel().querySelector("[data-seats]");
  assert.equal(seats.hidden, false);
  assert.equal(seats.querySelector("h3").textContent, "座位 · 已认领 1/7");
  const rows = seats.querySelector("ul").innerHTML;
  assert.match(rows, /1 号 · 甲[\s\S]*匿名认领[\s\S]*data-release="claim-1"[\s\S]*2 号 · 乙[\s\S]*未认领/);
  assert.equal(rows.match(/data-release/g).length, 1, "没人认领的座位不用释放");

  // 重画页面后按钮上的字还在。
  await page.draw();
  assert.match(page.app.innerHTML, /data-notes-action="host-room"[^>]*>多人房间 · 同步中 1\/7</);
});

test("换座后马上按新的座位表再发一次；没有变化时只发心跳", async (t) => {
  const page = await openHost(t);
  await page.press();
  page.panel().close();
  await page.tick();
  assert.deepEqual(page.calls(), ["notes_room_host:create"]);

  const { players } = page.current();
  [players[0].seat, players[1].seat] = [2, 1];
  players.sort((a, b) => a.seat - b.seat);
  await page.tick();
  const { action, payload } = page.server.calls.at(-1);
  assert.equal(action, "publish");
  assert.deepEqual(payload.board.players.slice(0, 2).map(({ id, name, seat }) => [id, name, seat]), [[players[0].id, "乙", 1], [players[1].id, "甲", 2]]);
  assert.ok(payload.turn > page.server.calls[0].payload.turn);
});

test("释放和停止认领：释放前确认，名单按服务器的回答更新", async (t) => {
  const page = await openHost(t);
  Object.assign(page.server.seats[1], { claim: "claim-2", team: true });
  await page.press();
  const seats = page.panel().querySelector("[data-seats]");
  assert.match(seats.querySelector("ul").innerHTML, /小队成员本人/);
  const release = () => seats.querySelector("ul").onclick({ target: { closest: () => ({ dataset: { release: "claim-2" } }) } });

  page.dialogs.length = 0;
  global.confirm = () => false;
  release();
  await settle();
  assert.equal(page.calls().includes("notes_room_host:release"), false);

  global.confirm = (text) => { assert.match(text, /释放「2 号 · 乙」/); return true; };
  delete page.server.seats[1].claim;
  release();
  await settle();
  assert.deepEqual(page.server.calls.at(-1), { name: "notes_room_host", action: "release", invitation: CODE, payload: { claim: "claim-2" } });
  assert.equal(seats.querySelector("h3").textContent, "座位 · 已认领 0/7");
  assert.equal(page.button.textContent, "多人房间 · 同步中 0/7");
});

test("停止认领后可以重新开放", async (t) => {
  const page = await openHost(t);
  await page.press();
  const panel = page.panel();
  const lock = panel.querySelector("[data-lock]");
  page.server.open = false;
  lock.onclick();
  await settle();
  assert.deepEqual(page.server.calls.at(-1).payload, { open: false });
  assert.match(panel.querySelector("[data-seats]").querySelector("p").textContent, /已停止认领/);
  assert.equal(panel.querySelector("[data-seats]").querySelector("[data-lock]").textContent, "重新开放认领");
  page.server.open = true;
  lock.onclick();
  await settle();
  assert.deepEqual(page.server.calls.at(-1).payload, { open: true });
});

test("刷新后自动接着同步，不弹窗；去百科再回来也一样", async (t) => {
  const page = await openHost(t);
  page.storage.setItem(page.key, CODE);
  page.storage.setItem(page.pageKey, "page-before");
  await page.draw();
  assert.deepEqual(page.calls(), ["notes_room_host:open"]);
  assert.equal(page.server.calls[0].payload.last, "page-before");
  assert.equal(page.server.calls[0].payload.force, false);
  assert.equal(page.dialogs.length, 0);
  assert.equal(page.button.textContent, "多人房间 · 同步中 0/7");
  await page.draw();
  assert.equal(page.server.calls.length, 1, "重画页面不会再开一次");

  global.window.location.pathname = "/roles";
  await page.tick();
  assert.equal(page.polls.size, 0, "离开对局页就停下");
  assert.equal(page.button.textContent, "多人房间");
  global.window.location.pathname = "/notes";
  page.status.enterNotes();
  await page.draw();
  assert.equal(page.calls().at(-1), "notes_room_host:open");
  assert.equal(page.button.textContent, "多人房间 · 同步中 0/7");
});

test("自动续上时房间已经过期：只在按钮上说明，不弹窗；再点就是开新房间", async (t) => {
  const page = await openHost(t);
  page.storage.setItem(page.key, CODE);
  page.server.answers.open = { status: 400, body: { code: "P0001", message: "unavailable" } };
  await page.draw();
  assert.equal(page.button.textContent, "多人房间 · 已失效");
  assert.equal(page.storage.getItem(page.key), null);
  assert.equal(page.polls.size, 0);
  await page.press();
  assert.equal(page.calls().at(-1), "notes_room_host:create");
});

test("另一个页面接手后，这个页面停下来，不会抢回去；要由说书人点「改由本页同步」", async (t) => {
  const page = await openHost(t);
  page.storage.setItem(page.key, CODE);
  page.server.answers.open = { body: { superseded: true } };
  await page.draw();
  assert.equal(page.button.textContent, "多人房间 · 在另一个页面同步");
  assert.equal(page.polls.size, 0);
  assert.equal(page.storage.getItem(page.pageKey), null, "没接手就不能记成自己在发");

  await page.press();
  let panel = page.panel();
  assert.match(panel.querySelector("p").textContent, /另一个页面同步/);
  assert.equal(panel.querySelector("[data-take-over]").hidden, false);
  delete page.server.answers.open;
  panel.querySelector("[data-take-over]").onclick();
  await settle();
  assert.equal(page.server.calls.at(-1).payload.force, true);
  assert.equal(page.button.textContent, "多人房间 · 同步中 0/7");
  assert.equal(panel.querySelector("[data-take-over]").hidden, true);

  page.server.answers.publish = { body: { superseded: true } };
  page.current().players[0].name = "改名";
  await page.tick();
  assert.equal(page.server.calls.at(-1).payload.force, false);
  assert.equal(page.button.textContent, "多人房间 · 在另一个页面同步");
  assert.equal(page.polls.size, 0);

  // 同一个浏览器的标签页接手时，不用问服务器就知道。
  delete page.server.answers.publish;
  panel = page.panel();
  panel.querySelector("[data-take-over]").onclick();
  await settle();
  assert.equal(page.button.textContent, "多人房间 · 同步中 0/7");
  const sent = page.server.calls.length;
  page.storage.setItem(page.pageKey, "page-of-another-tab");
  await page.tick();
  assert.equal(page.server.calls.length, sent);
  assert.equal(page.button.textContent, "多人房间 · 在另一个页面同步");
});

test("刷新后回到有房间的那一局：正开着的才算，遮着的笔记还是遮着", async (t) => {
  const page = await openHost(t);
  const session = new Map();
  global.window.sessionStorage = { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => session.set(key, value) };
  const { id } = page.current();
  page.state.notes.ui.screen = "home";
  await page.draw();
  page.state.notes.ui.screen = "game";
  await page.draw();
  assert.equal(page.status.roomToReopen(), null, "没有房间的对局照旧从列表开始");
  page.storage.setItem(page.key, CODE);
  assert.deepEqual(page.status.roomToReopen(), { id, hidden: false });
  page.state.notes.ui.hiddenGame = id;
  await page.draw();
  assert.deepEqual(page.status.roomToReopen(), { id, hidden: true });
  page.state.notes.ui.screen = "home";
  await page.draw();
  assert.equal(page.status.roomToReopen(), null, "回过列表就不再自己打开");
});

test("断网时一直重试，放慢但不停，恢复后接着发", async (t) => {
  const page = await openHost(t);
  await page.press();
  page.panel().close();
  page.current().players[0].name = "改名";
  page.server.offline = true;
  const waits = [];
  for (let index = 0; index < 5; index += 1) {
    await page.tick();
    waits.push([...page.polls.values()][0].ms);
  }
  assert.deepEqual(waits, [4000, 8000, 16000, 16000, 16000]);
  assert.equal(page.button.textContent, "多人房间 · 连接中断");
  page.server.offline = false;
  await page.tick();
  assert.equal(page.server.calls.at(-1).payload.board.players[0].name, "改名");
  assert.equal(page.button.textContent, "多人房间 · 同步中 0/7");
});

test("数据库还没有新函数：开房、发圆桌、关房都走旧接口，不报错也不反复试", async (t) => {
  const page = await openHost(t, { old: true });
  await page.press();
  assert.deepEqual(page.calls(), ["notes_room_host:create", "notes_room:create"]);
  const { snapshot } = page.server.calls[1];
  assert.deepEqual(Object.keys(snapshot.players[0]).includes("id"), false, "旧接口的圆桌里不能有玩家标识");
  const panel = page.panel();
  assert.equal(panel.querySelector("p").textContent, "正在同步公共圆桌");
  assert.equal(panel.querySelector("[data-seats]").hidden, true);
  assert.equal(panel.querySelector("input").value, `https://example.org/board#room-${CODE}`);
  assert.equal(page.button.textContent, "多人房间 · 同步中");
  assert.equal(page.dialogs.length, 1);

  page.current().players[0].name = "改名";
  await page.tick();
  page.current().players[0].name = "再改";
  await page.tick();
  assert.deepEqual(page.calls().slice(2), ["notes_room:publish", "notes_room:publish"]);

  global.confirm = () => true;
  await panel.querySelector("[data-close-room]").onclick();
  assert.equal(page.calls().at(-1), "notes_room:close");
  assert.equal(page.storage.getItem(page.key), null);
  assert.equal(page.button.textContent, "多人房间");
});

test("数据库还没有新函数：打开有房间的一局只试一次，之后等说书人自己点", async (t) => {
  const page = await openHost(t, { old: true });
  page.storage.setItem(page.key, CODE);
  await page.draw();
  assert.deepEqual(page.calls(), ["notes_room_host:open"]);
  assert.equal(page.button.textContent, "多人房间");
  assert.equal(page.polls.size, 0);
  page.status.enterNotes();
  await page.draw();
  assert.equal(page.server.calls.length, 1);
  await page.press();
  assert.equal(page.calls().at(-1), "notes_room:publish");
  assert.equal(page.server.calls.at(-1).invitation, CODE, "还是原来那间房");
});

// 玩家手机上的房间页（/board#room-…）：轮询、认领和换座、退出和被释放、私人笔记不丢、小队成员自动入座，以及数据库还没有
// 新函数时照旧能用。服务器是假的：每个测试写明它怎么回答；真正的数据库规则由 scripts/check-room-seats.mjs 检查。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const board = { players: [{ seat: 1, name: "甲" }, { seat: 2, name: "乙" }], number: 1, left: 0 };
const seat = (number, extra = {}) => ({ claim: "claim-" + number, seat: number, name: board.players[number - 1].name, team: false, mark: "mark", memo: "", ...extra });

// One copy of the scripts for the tests without an account and one for those with: who is signed in is read once per page.
const copies = new Map();
function copyScripts(name) {
  if (!copies.has(name)) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-room-guest-"));
    copies.set(name, directory);
    fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  }
  return copies.get(name);
}
test.after(() => {
  for (const directory of copies.values()) {
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** old：数据库还没执行 room_seats 迁移。stored：打开前本机已有的记录（带 session 就是登录着账号）。answers：每个动作的回答。 */
async function openRoom(t, { old = false, stored = {}, answers = {} } = {}) {
  const directory = copyScripts(stored === session ? "account" : "guest");
  const load = (file) => import(pathToFileURL(path.join(directory, file)).href);

  const keys = ["document", "window", "localStorage", "Option", "fetch", "confirm", "setTimeout", "clearTimeout", "setInterval", "clearInterval"];
  const previous = Object.fromEntries(keys.map((key) => [key, global[key]]));
  t.after(() => { Object.assign(global, previous); });

  const listeners = new Map();
  const storage = new Map(Object.entries(stored).map(([key, value]) => [key, JSON.stringify(value)]));
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    key: (index) => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  };
  const target = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => listeners.get(type) === listener && listeners.delete(type),
  };
  const element = () => ({ textContent: "", innerHTML: "", value: "", hidden: false, disabled: false, options: [], focus() {}, select() {},
    replaceChildren(...options) { this.options = options; } });
  const nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  };
  node("[data-seat]").children = [element(), element()];

  const polls = new Map(); // pending setTimeout calls that are not the 12 s request timeout
  const room = { old, online: true, calls: [], confirms: [], answers: { ...answers }, signups: 0 };
  const seen = (extra = {}) => ({ board, taken: [], online: true, open: true, layout: 1, ...extra });
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  let timerId = 0;
  Object.assign(global, {
    document: { hidden: false, querySelector: () => null, querySelectorAll: () => [], ...target },
    window: { ...target, localStorage, navigator: {}, location: { hash: "", search: "", pathname: "/board" }, setTimeout: () => 0, clearTimeout() {} },
    localStorage,
    Option: function Option(text, value) { Object.assign(this, { text, value: String(value) }); },
    confirm: (text) => { room.confirms.push(text); return true; },
    setTimeout: (callback, ms) => {
      timerId += 1;
      if (ms !== 12000) polls.set(timerId, { callback, ms });
      return timerId;
    },
    clearTimeout: (id) => polls.delete(id),
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async (url, { body, headers }) => {
      const name = String(url).split("?")[0].split("/").at(-1);
      const { action, payload, ...rest } = JSON.parse(body);
      const bearer = headers.Authorization || headers.authorization || "";
      const as = { "Bearer account": "account", "Bearer token": "guest" }[bearer] || "nobody";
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
      return reply(200, seen(value));
    },
  });
  // The page looks these up only when it has to know about an account; on a busy machine loading them outlasts settle().
  if (stored === session) {
    await load("notes-state.js");
    await load("notes/notes-cloud.js");
  }
  await load("notes/notes-spaces.js");
  const { join } = await load("rooms/guest.js");
  const settle = async () => { for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const table = element();
  const leave = join({ children: [{ querySelector: node }, table] }, CODE);
  await settle();

  const data = (name) => node(`[data-${name}]`);
  return {
    room, table, listeners, polls, storage, leave, settle, data, seen, load,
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

for (const old of [false, true]) {
  const which = old ? "旧数据库" : "新数据库";
  const LOOK = old ? "read" : "state";

  test(`${which}：连接中断时逐步放慢，恢复后立刻续上`, async (t) => {
    const page = await openRoom(t, { old });
    assert.deepEqual(page.delays(), [2000]);

    page.room.online = false;
    const waits = [];
    for (let index = 0; index < 6; index += 1) {
      await page.tick();
      waits.push(...page.delays());
    }
    assert.deepEqual(waits, [4000, 8000, 16000, 30000, 30000, 30000]);
    assert.match(page.status.textContent, /连接中断/);

    page.room.online = true;
    const looks = page.count(LOOK);
    page.listeners.get("online")();
    await page.settle();
    assert.equal(page.count(LOOK), looks + 1);
    assert.deepEqual(page.delays(), [2000]);
  });

  test(`${which}：页面在后台时不请求，离开后全部停掉`, async (t) => {
    const page = await openRoom(t, { old });
    const looks = page.count(LOOK);
    await page.show(true);
    assert.deepEqual(page.delays(), []);
    assert.equal(page.count(LOOK), looks);

    await page.show(false);
    assert.equal(page.count(LOOK), looks + 1);
    assert.deepEqual(page.delays(), [2000]);

    page.leave();
    assert.deepEqual(page.delays(), []);
    assert.equal(page.listeners.size, 0);
  });

  test(`${which}：座位刚被别人认领时说明原因`, async (t) => {
    const taken = old ? failure("duplicate key value violates unique constraint", "23505", 409) : { error: "taken", taken: [1] };
    const page = await openRoom(t, { old, answers: { claim: taken } });
    await page.claim(1);
    assert.equal(page.data("feedback").textContent, "这个座位刚被别人认领，请换一个座位。");
    assert.equal(page.badge(), "");

    page.room.answers.claim = failure("identity required", "P0001");
    await page.claim(1);
    assert.equal(page.data("feedback").textContent, "认领失败，请检查网络后重试。");
  });

  test(`${which}：房间没了就停止轮询，带回加入页，没保存的笔记还能复制`, async (t) => {
    const page = await openRoom(t, { old, answers: { claim: old ? { seat: 1, memo: "" } : { mine: seat(1) } } });
    await page.claim(1);
    page.write("还没保存");
    assert.doesNotMatch(page.table.innerHTML, /href="\/board"/);
    page.room.gone = true;
    await page.tick();
    assert.equal(page.status.textContent, "房间不存在或已关闭");
    assert.match(page.table.innerHTML, /<a class="secondary-link" href="\/board">重新输入邀请码<\/a>/);
    assert.deepEqual(page.delays(), []);
    assert.equal(page.listeners.size, 0);
    assert.equal(page.memo.value, "还没保存");
    assert.equal(page.data("notes").hidden, false);
    assert.equal(page.data("copy").hidden, false);
    assert.equal(page.data("save").hidden, true);
    assert.match(page.data("notice").textContent, /笔记/);
    assert.equal(page.storage.has("board-last"), false, "加入页不再提议回到这间房");
    assert.equal(page.storage.has("board-guest:" + CODE), false);
    assert.equal(JSON.parse(page.storage.get("board-draft:" + CODE)).text, "还没保存", "刷新后还能复制");
  });
}

test("数据库还没有新函数：只问一次，之后全走旧接口，没有退出和换座", async (t) => {
  const page = await openRoom(t, { old: true, stored: saved, answers: { mine: { seat: 2, memo: "旧笔记" } } });
  assert.equal(page.badge(), "2 号 乙");
  assert.equal(page.memo.value, "旧笔记");
  assert.equal(page.data("manage").hidden, true);
  await page.tick();
  await page.tick();
  const names = page.room.calls.map((call) => call.name + ":" + call.action);
  assert.equal(names.filter((name) => name === "notes_room_guest:state").length, 1);
  assert.equal(names.filter((name) => name === "notes_room:mine").length, 1);
  assert.equal(names.filter((name) => name === "notes_room:read").length, 3);

  page.write("新笔记");
  await page.press("save");
  assert.equal(page.room.calls.at(-2).message, "新笔记");
  assert.equal(page.data("feedback").textContent, "已保存");
  assert.equal(page.storage.has("board-draft:" + CODE), false);
  await page.tick();
  assert.equal(page.memo.value, "新笔记");
});

test("数据库还没有新函数：登录着账号也照旧匿名认领", async (t) => {
  const page = await openRoom(t, { old: true, stored: session, answers: { claim: ({ chosen }) => ({ seat: chosen, memo: "" }) } });
  assert.deepEqual(page.choices(), ["选择你的座位", "1 号 · 甲", "2 号 · 乙"]);
  await page.claim(2);
  assert.equal(page.badge(), "2 号 乙");
  assert.deepEqual(page.room.calls.filter((call) => call.as === "account").map((call) => call.name), ["notes_room_guest"], "只用来试过一次新函数");
  assert.equal(page.room.signups, 1);
});

test("认领带上看到的号码、名字和座位表版本；座位表变过，选好的座位要重选", async (t) => {
  const page = await openRoom(t, { answers: { state: { taken: [] } } });
  assert.deepEqual(page.choices(), ["选择你的座位", "1 号 · 甲", "2 号 · 乙"]);
  assert.equal(page.data("claim").disabled, true, "没选座位时不能认领");
  page.select.value = "2";
  page.select.onchange();
  assert.equal(page.data("claim").disabled, false);

  // 还没点认领，说书人把两个人对调了。
  const swapped = { ...board, players: [{ seat: 1, name: "乙" }, { seat: 2, name: "甲" }] };
  page.room.answers.state = { board: swapped, layout: 2 };
  await page.tick();
  assert.equal(page.select.value, "");
  assert.equal(page.data("claim").disabled, true);
  await page.data("claim").onclick();
  assert.equal(page.count("claim"), 0);

  // 点下去的同时才对调：服务器说「变了」，这里不能当成认领成功。
  page.room.answers.claim = { error: "changed", board: swapped, layout: 3 };
  await page.claim(1);
  assert.deepEqual(page.room.calls.at(-1).payload, { seat: 1, name: "乙", layout: 2 });
  assert.equal(page.data("feedback").textContent, "座位刚调整过，请核对后重新选择。");
  assert.equal(page.badge(), "");
});

test("说书人换座后，手机上的号码和名字跟着变，并请玩家核对；换到别的座位时笔记不丢", async (t) => {
  const page = await openRoom(t, { answers: { claim: { mine: seat(1) } } });
  await page.claim(1);
  assert.equal(page.badge(), "1 号 甲");
  assert.equal(JSON.parse(page.storage.get("board-last")).seat, "1 号 · 甲");
  page.write("甲说他是厨师");

  page.room.answers.state = { mine: { ...seat(1), seat: 2, memo: undefined }, layout: 2 };
  await page.tick();
  assert.equal(page.badge(), "2 号 甲");
  assert.match(page.data("notice").textContent, /你现在是「2 号 · 甲」/);
  assert.equal(page.memo.value, "甲说他是厨师");
  assert.equal(JSON.parse(page.storage.get("board-last")).seat, "2 号 · 甲");

  assert.equal(page.data("pick").hidden, true);
  await page.press("switch");
  assert.equal(page.data("pick").hidden, false);
  assert.equal(page.data("claim").textContent, "换到这个座位");
  page.room.answers.claim = { mine: { ...seat(2), claim: "another", memo: "" }, layout: 2 };
  await page.claim(1);
  assert.equal(page.data("pick").hidden, true);
  assert.equal(page.memo.value, "甲说他是厨师", "没保存过的内容留在框里");
  assert.equal(page.data("feedback").textContent, "有未保存的更改");
});

test("被说书人释放：说明原因，没保存的内容还在，能复制也能重新认领", async (t) => {
  const page = await openRoom(t, { answers: { claim: { mine: seat(1) } } });
  await page.claim(1);
  page.write("写到一半");
  page.room.answers.state = { was: { reason: "released", memo: "" } };
  await page.tick();
  assert.equal(page.badge(), "");
  assert.match(page.data("notice").textContent, /说书人已把你移出座位/);
  assert.equal(page.memo.value, "写到一半");
  assert.equal(page.data("notes").hidden, false);
  assert.equal(page.data("copy").hidden, false);
  assert.equal(page.data("save").hidden, true);
  assert.equal(page.data("pick").hidden, false);

  // 刷新后同样看得到原因和笔记；说书人停止认领后不再给认领的入口。
  const stored = Object.fromEntries([...page.storage].map(([key, value]) => [key, JSON.parse(value)]));
  page.leave();
  const again = await openRoom(t, { stored, answers: { state: { open: false, was: { reason: "removed", memo: "" } } } });
  assert.match(again.data("notice").textContent, /移出对局.*已停止认领/);
  assert.equal(again.memo.value, "写到一半");
  assert.equal(again.data("pick").hidden, true);
});

test("自己退出时把没保存的内容一起交上去；重新打开时从服务器取回", async (t) => {
  const page = await openRoom(t, { answers: { claim: { mine: seat(1) }, leave: { was: { reason: "left", memo: "最后一句" } } } });
  await page.claim(1);
  page.write("最后一句");
  await page.press("leave");
  assert.match(page.room.confirms[0], /退出「1 号 · 甲」/);
  assert.equal(page.room.calls.at(-1).payload.memo, "最后一句");
  assert.equal(page.badge(), "");
  assert.match(page.data("notice").textContent, /你已退出座位/);
  assert.equal(page.storage.has("board-draft:" + CODE), false);

  page.leave();
  const again = await openRoom(t, { stored: saved, answers: { state: { was: { reason: "left", memo: "最后一句" } } } });
  assert.equal(again.memo.value, "最后一句");
  assert.equal(again.data("notes").hidden, false);
});

test("只有一台手机：退出时交上去的笔记，重新认领带回来，不算另一台设备改的", async (t) => {
  const page = await openRoom(t, { answers: { claim: { mine: seat(1, { memo: "开头", mark: "a" }) }, leave: { was: { reason: "left", memo: "开头，后来写的" } } } });
  await page.claim(1);
  page.write("开头，后来写的");
  await page.press("leave");
  page.room.answers.state = { was: { reason: "left", memo: "开头，后来写的" } };
  page.write("开头，后来写的，退出后又写");
  assert.equal(JSON.parse(page.storage.get("board-draft:" + CODE)).base, "开头，后来写的");
  const back = { mine: seat(2, { memo: "开头，后来写的", mark: "b" }) };
  page.room.answers.claim = back;
  await page.claim(2);
  assert.equal(page.memo.value, "开头，后来写的，退出后又写");
  assert.equal(page.data("notice").hidden, true);

  // 退出后刷新过，笔记是从服务器取回来的，也一样。
  const again = await openRoom(t, { stored: saved, answers: { state: { was: { reason: "left", memo: "开头，后来写的" } }, claim: back } });
  again.write("开头，后来写的，刷新后又写");
  await again.claim(2);
  assert.equal(again.data("notice").hidden, true);
  // 真的在另一台设备上改过，还是要提醒。
  again.room.answers.state = { mine: seat(2, { memo: "另一台设备写的", mark: "c" }) };
  await again.tick();
  assert.match(again.data("notice").textContent, /另一台设备上也改过/);
});

test("刷新前没保存的笔记会回到框里，不会被服务器上的旧内容盖掉", async (t) => {
  const stored = { ...saved, ["board-draft:" + CODE]: { text: "草稿", base: "旧内容", at: Date.now() } };
  const page = await openRoom(t, { stored, answers: { state: { mine: seat(1, { memo: "旧内容" }) } } });
  assert.equal(page.memo.value, "草稿");
  assert.equal(page.data("feedback").textContent, "有未保存的更改");
  assert.equal(page.data("notice").hidden, true, "服务器上的没变过，不用提醒");
  page.room.answers.save = { mine: seat(1, { memo: "草稿" }) };
  page.room.answers.state = { mine: seat(1, { memo: undefined }) };
  await page.press("save");
  assert.equal(page.room.calls.at(-1).payload.memo, "草稿");
  assert.equal(page.data("feedback").textContent, "已保存");
  assert.equal(page.storage.has("board-draft:" + CODE), false);
  await page.tick();
  assert.equal(page.data("notice").hidden, true);
});

const reload = (page) => {
  page.leave();
  return Object.fromEntries([...page.storage].map(([key, value]) => [key, JSON.parse(value)]));
};

for (const old of [false, true]) {
  test(`${old ? "旧数据库" : "新数据库"}：有没保存的草稿时另一台设备改过，刷新后仍然提醒，保存之后才不再提醒`, async (t) => {
    const answer = (memo) => (old ? { mine: { seat: 1, memo } } : { state: { mine: seat(1, { memo, mark: memo }) } });
    const page = await openRoom(t, { old, stored: saved, answers: answer("开头") });
    page.write("开头，这台设备接着写");
    const again = await openRoom(t, { old, stored: reload(page), answers: answer("开头") });
    assert.equal(again.data("notice").hidden, true, "那边没改过就不提醒");

    let next = again;
    for (let index = 0; index < 2; index += 1) {
      next = await openRoom(t, { old, stored: reload(next), answers: answer("开头，另一台设备写的") });
      assert.equal(next.memo.value, "开头，这台设备接着写");
      assert.match(next.data("notice").textContent, /另一台设备上也改过，现在保存会盖掉/);
      assert.equal(next.data("notice").hidden, false);
      next.write("开头，这台设备接着写"); // 接着打字不会把提醒的依据改掉
    }
    next.room.answers.save = old ? undefined : { mine: seat(1, { memo: "开头，这台设备接着写", mark: "saved" }) };
    await next.press("save");
    assert.equal(next.data("feedback").textContent, "已保存");
    next.write("保存之后又写");
    const last = await openRoom(t, { old, stored: reload(next), answers: answer("开头，这台设备接着写") });
    assert.equal(last.memo.value, "保存之后又写");
    assert.equal(last.data("notice").hidden, true);
  });
}

test("保存途中接着打字：自己刚存的那份不算另一台设备改的", async (t) => {
  const page = await openRoom(t, { stored: saved, answers: { state: { mine: seat(1, { memo: "开头", mark: "a" }) } } });
  page.write("第一段");
  page.room.answers.save = () => {
    page.write("第一段，第二段");
    return { mine: seat(1, { memo: "第一段", mark: "b" }) };
  };
  await page.press("save");
  assert.equal(page.memo.value, "第一段，第二段");
  assert.equal(page.data("feedback").textContent, "仍有未保存的更改");
  assert.equal(page.data("notice").hidden, true);
  const again = await openRoom(t, { stored: reload(page), answers: { state: { mine: seat(1, { memo: "第一段", mark: "b" }) } } });
  assert.equal(again.memo.value, "第一段，第二段");
  assert.equal(again.data("notice").hidden, true);
});

test("服务器不认这台手机的令牌了：换一个新的，座位还在", async (t) => {
  let valid = false;
  const page = await openRoom(t, { stored: saved, answers: { state: ({ as }) => {
    if (as === "guest" && !valid) return failure("JWT expired", "PGRST301", 401);
    return as === "guest" ? { mine: seat(1) } : {};
  } } });
  assert.match(page.status.textContent, /连接中断/);
  assert.equal(page.badge(), "");
  assert.equal(page.data("notice").hidden, true);
  valid = true;
  await page.tick();
  assert.equal(page.room.calls.filter((call) => call.name === "token").length, 1, "用刷新令牌换，不重新注册");
  assert.equal(page.room.calls.some((call) => call.name === "signup"), false);
  assert.equal(page.badge(), "1 号 甲");
});

const MEMBER = { state: ({ as }) => (as === "account" ? { mine: seat(2, { team: true, memo: "账号里的笔记" }) } : { taken: [2] }) };
const signedOut = (page) => {
  assert.equal(page.badge(), "");
  assert.match(page.data("notice").textContent, /账号已退出登录.*座位还在/);
  assert.doesNotMatch(page.data("notice").textContent, /请重新认领|不是你的/);
  assert.equal(page.data("pick").hidden, true, "不引导他去认领");
  assert.equal(page.data("login").hidden, false);
  assert.equal(JSON.parse(page.storage.get("board-last")).seat, "2 号 · 乙", "加入页还写着他的座位");
};

test("小队成员在另一个标签页退出登录：说明座位还在，登录回来就恢复；刷新后也一样", async (t) => {
  const page = await openRoom(t, { stored: session, answers: MEMBER });
  assert.equal(page.badge(), "2 号 乙 · 小队座位");
  assert.equal(page.data("login").hidden, true);
  page.write("还没保存的");
  page.storage.set(LOGIN, JSON.stringify({ session: null }));
  await page.tick();
  signedOut(page);
  await page.tick();
  signedOut(page);
  assert.equal(page.memo.value, "还没保存的");

  page.storage.set(LOGIN, JSON.stringify(session[LOGIN]));
  await page.tick();
  assert.equal(page.badge(), "2 号 乙 · 小队座位");
  assert.equal(page.data("notice").hidden, true);
  assert.equal(page.data("login").hidden, true);
  assert.equal(page.memo.value, "还没保存的");

  // 退出登录后刷新；这台设备换了人用，仍可以自己选座位。
  page.storage.set(LOGIN, JSON.stringify({ session: null }));
  const again = await openRoom(t, { stored: reload(page), answers: { ...MEMBER, claim: { mine: seat(1), taken: [1, 2] } } });
  signedOut(again);
  await again.press("manual");
  assert.equal(again.data("pick").hidden, false);
  const { claim } = again.room.answers;
  again.room.answers.claim = { error: "taken", taken: [1, 2] };
  await again.claim(1);
  assert.match(again.data("feedback").textContent, /刚被别人认领/);
  assert.match(again.data("notice").textContent, /座位还在/, "没选上别的座位，不等于原来的没了");
  assert.doesNotMatch(again.data("notice").textContent, /请重新认领/);
  again.room.answers.claim = claim;
  await again.claim(1);
  assert.equal(again.badge(), "1 号 甲");
  assert.equal(again.data("login").hidden, true);
  again.room.answers.state = ({ as }) => (as === "guest" ? { mine: seat(1, { memo: undefined }) } : {});
  await again.tick();
  assert.equal(again.badge(), "1 号 甲");
});

test("小队成员的刷新令牌被拒：同样说明，别的标签页重新登录后自动恢复", async (t) => {
  const page = await openRoom(t, { stored: session, answers: MEMBER });
  const { session: login } = session[LOGIN];
  page.storage.set(LOGIN, JSON.stringify({ session: { ...login, expires_at: 0 } }));
  const refusal = { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" };
  page.room.auth = async () => ({ ok: false, status: 400, json: async () => refusal, text: async () => JSON.stringify(refusal) });
  await page.tick();
  signedOut(page);
  assert.match(page.status.textContent, /已连接/, "圆桌照常看");
  page.storage.set(LOGIN, JSON.stringify(session[LOGIN]));
  await page.tick();
  assert.equal(page.badge(), "2 号 乙 · 小队座位");
});

test("换成了另一个账号：说明座位在原来的账号里；没来得及刷新的保存不会写进别人的座位", async (t) => {
  const page = await openRoom(t, { stored: session, answers: MEMBER });
  page.write("原来账号的");
  const other = { access_token: "another", refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "22222222-2222-4222-8222-222222222222" } };
  page.storage.set(LOGIN, JSON.stringify({ session: other }));
  await page.press("save");
  assert.equal(page.count("save"), 0);
  assert.match(page.data("feedback").textContent, /重新登录后座位还在/);
  assert.equal(page.memo.value, "原来账号的");
  await page.tick();
  assert.match(page.data("notice").textContent, /另一个账号.*座位还在原来的账号里/);
  assert.equal(page.data("pick").hidden, true);

  // 换回来时座位已经被说书人释放：这时才说座位没了。
  page.storage.set(LOGIN, JSON.stringify(session[LOGIN]));
  page.room.answers.state = { was: { reason: "released", memo: "" } };
  await page.tick();
  assert.match(page.data("notice").textContent, /说书人已把你移出座位/);
  assert.equal(page.data("login").hidden, true);
  assert.equal(page.data("pick").hidden, false);
});

test("状态没变就不重写，读屏软件不会每两秒念一遍", async (t) => {
  const page = await openRoom(t, { stored: saved, answers: { state: { mine: seat(1) } } });
  let writes = 0;
  for (const node of [page.status, page.data("notice"), page.data("feedback")]) {
    let text = node.textContent;
    Object.defineProperty(node, "textContent", { get: () => text, set: (value) => { text = value; writes += 1; } });
  }
  for (let index = 0; index < 3; index += 1) await page.tick();
  assert.equal(writes, 0);
  for (const text of ["写", "写字", "写字时"]) page.write(text);
  assert.equal(writes, 1, "「有未保存的更改」只说一次");
});

test("没连上时不会误报「被移出」；身份确实失效时才说明并可重新认领", async (t) => {
  const expired = { ["board-guest:" + CODE]: { ...saved["board-guest:" + CODE], expires_at: 0 } };
  const page = await openRoom(t, { stored: expired, answers: { state: ({ as }) => (as === "guest" ? { mine: seat(1) } : {}) } });
  assert.equal(page.badge(), "1 号 甲", "过期的令牌会先刷新");

  const broken = await openRoom(t, { stored: expired });
  broken.room.auth = async () => { throw new TypeError("Failed to fetch"); };
  broken.storage.set("board-guest:" + CODE, JSON.stringify(expired["board-guest:" + CODE]));
  await broken.tick();
  assert.match(broken.data("notice").textContent, /无法恢复匿名身份/);
  assert.equal(broken.storage.has("board-guest:" + CODE), true, "只是没连上，身份要留着");

  broken.room.auth = async () => ({ ok: false, status: 400, json: async () => ({ error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }) });
  await broken.tick();
  assert.equal(broken.storage.has("board-guest:" + CODE), false);
  assert.equal(broken.data("pick").hidden, false);
});

test("认领时已经发出的那次轮询回来晚了，不会把刚认领的座位当成没了", async (t) => {
  const page = await openRoom(t, { answers: { claim: { mine: seat(1) } } });
  let release;
  page.room.answers.state = () => new Promise((resolve) => { release = () => resolve({}); });
  await page.tick();
  await page.claim(1);
  assert.equal(page.badge(), "1 号 甲");
  release();
  await page.settle();
  assert.equal(page.badge(), "1 号 甲");
  page.room.answers.state = ({ as }) => (as === "guest" ? { mine: seat(1, { memo: undefined }) } : {});
  await page.tick();
  assert.equal(page.badge(), "1 号 甲");
  assert.equal(page.data("notice").hidden, true);
});

test("小队成员登录着打开就自动对上座位，用的是账号，不另建匿名身份", async (t) => {
  const page = await openRoom(t, { stored: session, answers: { state: ({ as, payload }) => (as === "account" && payload.sit ? { mine: seat(2, { team: true }) } : {}) } });
  assert.equal(page.badge(), "2 号 乙 · 小队座位");
  assert.match(page.data("scope").textContent, /同一账号/);
  assert.equal(page.room.signups, 0);
  page.room.answers.save = { mine: seat(2, { team: true, memo: "笔记" }) };
  page.write("笔记");
  await page.press("save");
  assert.equal(page.room.calls.at(-1).as, "account");
  assert.equal(page.storage.get("botc-notes-cloud-session-v3"), JSON.stringify(session["botc-notes-cloud-session-v3"]), "房间不改账号的登录");
});

test("座位被别人占着、说书人还没连上、自己退出过：各有说明，由玩家决定下一步", async (t) => {
  const page = await openRoom(t, { stored: session, answers: { state: { taken: [2], team: { status: "taken", seat: 2, name: "乙" } } } });
  assert.equal(page.room.calls.at(-1).as, "account");
  assert.match(page.data("notice").textContent, /「2 号 · 乙」，已经被别人认领了。请说书人/);
  assert.equal(page.data("pick").hidden, true);
  await page.press("manual");
  assert.equal(page.data("pick").hidden, false);
  assert.deepEqual(page.choices(), ["选择你的座位", "1 号 · 甲"]);

  page.room.answers.state = { team: { status: "waiting" } };
  await page.tick();
  assert.match(page.data("notice").textContent, /说书人的页面还没连上/);

  page.room.answers.state = ({ payload }) => (payload.again ? { mine: seat(2, { team: true }) } : { team: { status: "left", seat: 2, name: "乙" } });
  await page.tick();
  assert.equal(page.data("sit").textContent, "坐回「2 号 · 乙」");
  assert.equal(page.badge(), "");
  await page.press("sit");
  assert.equal(page.badge(), "2 号 乙 · 小队座位");
});

test("加入页：能回到上次的房间；已经关闭的给出说明，过期的不显示", async (t) => {
  const page = await openRoom(t);
  page.leave();
  const previous = global.location;
  t.after(() => { global.location = previous; });
  const went = [];
  global.location = { hash: "", replace: (url) => went.push(url), reload: () => went.push("reload") };
  const { mountBoard } = await page.load("routes/board.js");
  const open = async () => {
    const button = {};
    const card = { textContent: "", querySelector: () => button };
    const app = { innerHTML: "", querySelector: (selector) => (selector === "[data-last-room]" ? card : {}) };
    mountBoard(app);
    await page.settle();
    return { app, card, button };
  };

  page.storage.set("board-last", JSON.stringify({ code: CODE, seat: "1 号 · <甲>", at: Date.now() }));
  const form = await open();
  assert.match(form.app.innerHTML, /上次的房间，你是<b>1 号 · &lt;甲&gt;<\/b>[\s\S]*回到上次的房间/);
  form.button.onclick();
  assert.deepEqual(went, [`/board#room-${CODE}`, "reload"]);
  assert.equal(form.card.textContent, "");

  page.room.online = false;
  await open();
  assert.equal(page.storage.has("board-last"), true, "没连上时不下结论");
  page.room.online = true;
  page.room.gone = true;
  const closed = await open();
  assert.equal(closed.card.textContent, "上次的房间已经关闭或过期。");
  assert.equal(page.storage.has("board-last"), false);

  const day = 24 * 60 * 60 * 1000;
  page.storage.set("board-last", JSON.stringify({ code: CODE, seat: "", at: Date.now() - day }));
  page.storage.set("board-draft:old", JSON.stringify({ text: "很久以前", at: Date.now() - 3 * day }));
  page.storage.set("board-draft:new", JSON.stringify({ text: "刚写的", at: Date.now() }));
  page.storage.set("board-guest:old", JSON.stringify({ access_token: "x", expires_at: (Date.now() - 3 * day) / 1000 }));
  assert.doesNotMatch((await open()).app.innerHTML, /上次的房间/);
  assert.deepEqual([...page.storage.keys()].filter((key) => /^board-(draft|guest):/.test(key)), ["board-draft:new"]);
});

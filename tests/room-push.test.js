// 多人房间的通知：收到就早点去看；没有、断了、被拒、失灵、被人乱发，都退回隔几秒看一次，什么都不少。两端的服务器和 Realtime
// 都是假的，时间也是虚拟的；哪个频道什么时候响由 scripts/check-room-push.mjs 检查，真浏览器里由 check-room-push-live.mjs 走一遍。
const test = require("node:test");
const assert = require("node:assert/strict");
const { fakeRealtime } = require("./fixtures/realtime");
const { HOST_LINE, openHost, settle } = require("./fixtures/room-host");
const { LINE, LOGIN, board, openRoom, saved, seat, session } = require("./fixtures/room-guest");

/** 坐在 1 号的手机，通知已经连上。 */
async function openPhone(t, { live = {}, answers = {}, ...options } = {}) {
  const page = await openRoom(t, { live, stored: saved, letters: true, answers: { state: { mine: seat(1) }, ...answers }, ...options });
  const looks = () => page.room.calls.filter(({ action }) => action === "state").length;
  /** run 之后又看了几次。 */
  const during = async (run) => {
    const before = looks();
    await run();
    return looks() - before;
  };
  return { ...page, looks, during, ring: async (...topics) => { page.realtime.ring(...topics); await settle(); } };
}

test("手机：收到发来的身份，马上告诉说书人收到了；之后照样半分钟才核对一次", async (t) => {
  let sent = null;
  const state = ({ payload }) => ({ mine: seat(1), letters: sent ? [{ ...sent, content: payload.letters?.includes(sent.id) ? undefined : sent.content }] : [] });
  const page = await openPhone(t, { answers: { state } });
  await page.pass(5000);
  const reported = () => page.room.calls.filter(({ payload }) => payload?.letters?.includes("letter-1")).length;
  sent = { id: "letter-1", kind: "role", slot: "", again: false, seen: false, content: { name: "厨师", type: "townsfolk", ability: "" } };
  await page.ring("line-claim-1");
  await page.pass(1000);
  assert.deepEqual([page.data("letter").hidden, reported()], [false, 0]);
  await page.pass(2000);
  assert.equal(reported(), 1);
  assert.ok(await page.during(() => page.pass(25000)) <= 1);
});

test("手机：笔记变了不会响，所以存之前先看一眼；另一台设备存过别的就先提醒，再按一次才盖掉，退出也一样", async (t) => {
  let there = { memo: "", mark: "m0" };
  const state = ({ payload }) => ({ mine: { ...seat(1), mark: there.mark, memo: payload.mark === there.mark ? undefined : there.memo } });
  const save = ({ payload }) => {
    there = { memo: payload.memo, mark: "m" + payload.memo };
    return state({ payload: {} });
  };
  const page = await openPhone(t, { answers: { state, save, leave: (body) => { save(body); return {}; } } });
  await page.pass(5000);
  const write = (text) => { page.memo.value = text; page.memo.oninput(); };
  write("第一版");
  await page.press("save");
  assert.deepEqual([there.memo, page.data("feedback").textContent], ["第一版", "已保存"]);
  there = { memo: "平板上写的", mark: "tablet" };
  write("第二版");
  await page.press("save");
  assert.deepEqual([there.memo, page.memo.value, page.data("feedback").textContent], ["平板上写的", "第二版", "还没有保存。"]);
  assert.match(page.data("notice").textContent, /在另一台设备上也改过/);
  await page.press("save");
  assert.equal(there.memo, "第二版");
  there = { memo: "平板上又写的", mark: "tablet-2" };
  await page.press("leave");
  assert.equal(there.memo, "平板上又写的", "这边没改过，不能拿旧的盖掉");
});

test("手机：在另一个标签页退出登录，不用等到下一次核对就写明", async (t) => {
  const page = await openRoom(t, { live: {}, stored: session, letters: true, answers: { state: ({ as }) => (as === "account" ? { mine: seat(1, { team: true }) } : {}) } });
  await page.pass(15000); // 刚连上的几秒里不判断通知灵不灵
  const before = page.count("state");
  await page.second();
  await page.pass(1000);
  assert.deepEqual([page.badge(), page.count("state")], ["1 号 甲 · 小队座位", before], "没变就不用问");
  page.storage.set(LOGIN, JSON.stringify({ session: null }));
  await page.second();
  await page.pass(1000);
  assert.match(page.data("notice").textContent, /账号已退出登录/);
  const after = page.count("state");
  await page.second();
  await page.pass(10000);
  assert.deepEqual([page.count("state"), page.status.textContent], [after, "已连接，实时更新"], "这不是通知没送到");
});

test("手机：匿名坐着的时候，在另一个标签页登录了账号：只多看一次，不会一直问", async (t) => {
  let mine;
  const page = await openPhone(t, { answers: { state: () => ({ mine }), claim: () => ({ mine: (mine = seat(1)) }) } });
  await page.pass(1000);
  await page.claim(1);
  await page.pass(1000);
  assert.equal(page.badge(), "1 号 甲");
  page.storage.set(LOGIN, JSON.stringify(session[LOGIN]));
  const before = page.count("state");
  for (let index = 0; index < 20; index += 1) {
    await page.second();
    await page.pass(1000);
  }
  assert.ok(page.count("state") - before <= 2, String(page.count("state") - before));
});

test("手机：数据库没有这个功能时只试一次，不连，照旧每两秒看一次", async (t) => {
  const page = await openRoom(t, { stored: saved, letters: true, answers: { state: { mine: seat(1) } } });
  for (let index = 0; index < 4; index += 1) await page.tick();
  assert.deepEqual([page.room.visits, page.realtime.sockets.length, page.badge(), page.delays()], [1, 0, "1 号 甲", [2000]]);
  assert.equal(page.status.textContent, "已连接");
});

test("手机：连上以后听房间和自己的座位，半分钟才核对一次；一响就看，两个频道一起响只看一次", async (t) => {
  const page = await openPhone(t);
  assert.deepEqual(page.realtime.topics(), ["line-claim-1", LINE]);
  await page.pass(1000); // 连上之前可能漏了什么：刚连上看一次
  assert.equal(page.status.textContent, "已连接，实时更新");
  assert.ok(await page.during(() => page.pass(60000)) <= 3, "不再每两秒看一次");

  page.room.answers.state = { mine: seat(1), board: { ...board, number: 2 } };
  assert.equal(await page.during(async () => {
    await page.ring(LINE, "line-claim-1");
    await page.pass(150);
  }), 1);
  assert.match(page.table.innerHTML, /夜晚 2/);
  assert.equal(await page.during(() => page.pass(20000)), 0, "看过就不再看");
  await page.ring("line-claim-2", "别的房间");
  assert.equal(await page.during(() => page.pass(5000)), 0, "别人的频道收不到");
});

test("手机：换座位、退出以后只听新的；关掉通知的总开关，下次核对就断开，照旧每两秒看", async (t) => {
  const page = await openPhone(t);
  await page.pass(1000);
  page.room.answers.state = { mine: seat(2) };
  await page.ring(LINE);
  await page.pass(1000);
  assert.deepEqual(page.realtime.topics(), ["line-claim-2", LINE]);
  assert.equal(page.realtime.sockets.length, 1, "不用重新连");
  page.room.answers.state = {};
  await page.ring(LINE);
  await page.pass(1000);
  assert.deepEqual(page.realtime.topics(), [LINE]);

  page.room.live = { lines: [] };
  await page.pass(31000);
  assert.deepEqual(page.realtime.topics(), []);
  assert.ok(await page.during(() => page.pass(20000)) >= 9);
  assert.equal(page.status.textContent, "已连接");
  page.room.live = {};
  await page.pass(6000);
  assert.deepEqual(page.realtime.topics(), [LINE], "再打开，不用刷新页面");
});

test("手机：连接数满了、连上又断了，都照旧每两秒看；连回来马上补看一次", async (t) => {
  const page = await openPhone(t);
  await page.pass(1000);
  page.realtime.refuse = true;
  page.realtime.cut();
  assert.ok(await page.during(() => page.pass(60000)) >= 29, "被拒绝加入的时候");
  assert.ok(page.realtime.joins < 20, "重连越等越久，不会一直试");
  page.realtime.refuse = false;
  await page.pass(31000);
  assert.deepEqual(page.realtime.topics(), ["line-claim-1", LINE]);
  assert.ok(await page.during(() => page.pass(20000)) <= 1);

  page.room.answers.state = { mine: seat(1), board: { ...board, number: 3 } };
  page.realtime.cut(); // 这时候变的，通知没有收到
  await page.pass(2500);
  assert.match(page.table.innerHTML, /夜晚 3/);
});

test("手机：连着却收不到通知，核对时发现了就改回每两秒看，过几分钟再试", async (t) => {
  const page = await openPhone(t);
  await page.pass(10000);
  page.room.answers.state = { mine: seat(1), board: { ...board, number: 2 } };
  await page.pass(34000);
  assert.match(page.table.innerHTML, /夜晚 2/, "最多晚半分钟");
  assert.equal(page.status.textContent, "已连接");
  assert.ok(await page.during(() => page.pass(60000)) >= 29);
  await page.pass(5 * 60000);
  assert.ok(await page.during(() => page.pass(20000)) <= 1, "再试着靠它");
  // 说书人离线不会有通知，不能因此不靠它了；通知比回答晚到一点也不算失灵。
  page.room.answers.state = { mine: seat(1), board: { ...board, number: 2 }, online: false };
  await page.pass(31000);
  assert.match(page.status.textContent, /暂时离线/);
  page.room.answers.state = { mine: seat(1), board: { ...board, number: 4 } };
  while (!/夜晚 4/.test(page.table.innerHTML)) await page.pass(500);
  await page.pass(1000);
  await page.ring(LINE);
  await page.pass(4000);
  assert.equal(page.status.textContent, "已连接，实时更新");
});

test("手机：几号有人坐没有固定的顺序，换了顺序不当成漏了通知", async (t) => {
  const page = await openPhone(t, { answers: { state: { mine: seat(1), taken: [1, 2, 3] } } });
  await page.pass(15000);
  page.room.answers.state = { mine: seat(1), taken: [2, 3, 1] };
  await page.pass(40000);
  assert.equal(page.status.textContent, "已连接，实时更新");
  page.room.answers.state = { mine: seat(1), taken: [2, 3] };
  await page.pass(40000);
  assert.equal(page.status.textContent, "已连接", "真的少了一个又没响，才是");
});

test("手机：有人乱发通知，也只和没有通知时一样勤", async (t) => {
  const page = await openPhone(t);
  await page.pass(1000);
  const looks = await page.during(async () => {
    for (let index = 0; index < 600; index += 1) {
      page.realtime.ring(LINE);
      await page.pass(100);
    }
  });
  assert.ok(looks >= 25 && looks <= 42, `一分钟看了 ${looks} 次`);
});

test("手机：切到后台就断开、不再看；回来先看，再连", async (t) => {
  const page = await openPhone(t);
  await page.pass(1000);
  await page.show(true);
  assert.deepEqual([page.realtime.topics(), await page.during(() => page.pass(60000))], [[], 0]);
  assert.ok(await page.during(() => page.show(false)) >= 1);
  assert.deepEqual(page.realtime.topics(), ["line-claim-1", LINE]);
  page.leave();
  assert.deepEqual([page.realtime.topics(), page.polls.size], [[], 0], "离开以后什么也不留");
});

test("手机：正在看、正在认领的时候响了，做完再看一次，不会漏掉", async (t) => {
  const page = await openPhone(t);
  await page.pass(1000);
  let release;
  page.room.answers.state = () => new Promise((resolve) => { release = () => resolve({ mine: seat(1) }); });
  await page.ring(LINE);
  await page.pass(200);
  await page.ring(LINE);
  await page.pass(1000);
  page.room.answers.state = { mine: seat(1), board: { ...board, number: 2 } };
  release();
  await settle();
  await page.pass(1500);
  assert.match(page.table.innerHTML, /夜晚 2/);

  page.room.answers.save = () => new Promise((resolve) => { release = () => resolve({ mine: seat(1) }); });
  page.write("记一笔");
  page.data("save").onclick();
  await settle();
  page.room.answers.state = { mine: seat(1), board: { ...board, number: 3 } };
  await page.ring(LINE);
  await page.pass(300);
  release();
  await settle();
  await page.pass(2500);
  assert.match(page.table.innerHTML, /夜晚 3/);
});

test("手机：看的时候正好提了名，那次的回答不算数，马上再看一次，不等下一次核对", async (t) => {
  const page = await openPhone(t, { votes: { open: true, marks: { by: [], of: [], travellers: [] } } });
  await page.pass(15000);
  const later = performance.now() + 60000; // 按钮早就画好了，不算连点
  t.mock.method(performance, "now", () => later);
  const old = { mine: seat(1) };
  const now = { mine: seat(1), board: { ...board, number: 2 }, taken: [1, 2] };
  let release;
  page.room.answers.state = () => new Promise((resolve) => { release = () => resolve(old); });
  await page.ring(LINE);
  await page.pass(200);
  page.room.answers.nominate = old;
  page.data("votes-select").value = "2";
  page.data("votes-select").onchange();
  await page.press("votes-send");
  assert.equal(page.count("nominate"), 1);
  page.room.answers.state = now;
  release();
  await settle();
  assert.equal(await page.during(() => page.pass(1500)), 1);
  assert.match(page.table.innerHTML, /夜晚 2/);
});

test("手机：通知还连着、只是请求没成功：越等越久地重试，不等半分钟", async (t) => {
  const page = await openPhone(t);
  await page.pass(15000);
  page.room.online = false;
  await page.ring(LINE);
  await page.pass(200);
  assert.match(page.status.textContent, /连接中断/);
  const tries = await page.during(() => page.pass(30000));
  assert.ok(tries >= 2 && tries <= 4, String(tries));
  page.room.online = true;
  await page.pass(30000);
  assert.equal(page.status.textContent, "已连接，实时更新");
  page.room.online = false;
  await page.ring(LINE);
  await page.pass(200);
  page.room.online = true;
  page.room.answers.state = { mine: seat(1), board: { ...board, number: 2 } };
  await page.pass(4100);
  assert.match(page.table.innerHTML, /夜晚 2/, "第一次重试就在四秒以内");
});

test("手机：举手的时候每五秒核对一次；座位表还没准备好时照旧等着它", async (t) => {
  const page = await openPhone(t, { votes: { open: true, marks: { by: [], of: [], travellers: [] }, ballot: { id: "b", from: 1, to: 2, exile: false, state: "open", up: false, version: 0 } } });
  await page.pass(1000);
  const looks = await page.during(() => page.pass(30000));
  assert.ok(looks >= 5 && looks <= 7, String(looks));

  const other = await openPhone(t, { setup: { ready: false } });
  await other.pass(20000);
  assert.ok(other.room.setups.length >= 2);
  other.room.setup = { ready: true, mine: "a".repeat(32), script: { mode: "free" }, players: [{ key: "a".repeat(32), seat: 1, name: "甲" }] };
  await other.pass(20000);
  assert.equal(other.data("own").hidden, false);
});

// ---------------------------------------------------------------------------------------------------

/** 说书人开着面板，1 号有人；通知已经连上。 */
async function openPanel(t, options = {}) {
  const page = await openHost(t, { live: true, letters: true, ...options });
  page.server.seats[0].claim = "claim-1";
  await page.press();
  await page.pass(100);
  const asks = () => page.calls().filter((call) => call === "notes_room_host:seats").length;
  return { ...page, asks, about: () => page.panel().querySelector("[data-about]").textContent,
    during: async (run) => { const before = asks(); await run(); return asks() - before; } };
}

test("说书人：数据库没有这个功能时只问一次，名单照旧每四秒看", async (t) => {
  const page = await openPanel(t, { live: false });
  assert.ok(await page.during(() => page.pass(20000)) >= 2);
  assert.deepEqual([page.server.lives.length, page.realtime.sockets.length], [1, 0]);
  assert.doesNotMatch(page.about(), /实时更新/);
});

test("说书人：一响就看名单和收没收到；平时半分钟核对一次；断了就照旧", async (t) => {
  const page = await openPanel(t);
  assert.deepEqual(page.realtime.topics(), [HOST_LINE]);
  assert.match(page.about(), /实时更新已连上/);
  await page.pass(1000);
  const quiet = page.server.sends.length;
  assert.equal(await page.during(() => page.pass(60000)), 0, "心跳的回答里就有名单");
  assert.ok(page.server.sends.length - quiet <= 3, "收没收到也是半分钟核对一次");
  assert.ok(page.calls().filter((call) => call.endsWith(":publish")).length >= 3, "心跳照旧");

  page.server.seats[1].claim = "claim-2";
  const sends = page.server.sends.length;
  page.realtime.ring(HOST_LINE);
  await page.pass(200);
  assert.equal(page.button.textContent, "多人房间 · 同步中 2/7");
  assert.equal(page.server.sends.length, sends + 1, "收没收到、看没看过也看一眼");

  page.realtime.refuse = true;
  page.realtime.cut();
  assert.ok(await page.during(() => page.pass(20000)) >= 2);
  assert.match(page.about(), /没有连上，改为每隔几秒/);
});

test("说书人：连着却收不到通知，心跳时发现有人认领了，就改回每几秒看", async (t) => {
  const page = await openPanel(t);
  await page.pass(10000);
  page.server.seats[1].claim = "claim-2";
  await page.pass(20000);
  assert.match(page.about(), /没有连上/);
  assert.ok(await page.during(() => page.pass(20000)) >= 2);
});

test("说书人：换到别的页面同步、笔记旧了就不再听；关掉通知以后几分钟内退回", async (t) => {
  const page = await openPanel(t);
  page.otherTab().hold();
  await page.pass(2100);
  assert.deepEqual(page.realtime.topics(), []);
  page.otherTab().leave();
  await page.pass(10000);
  assert.deepEqual(page.realtime.topics(), [HOST_LINE], "接回来又听");
  page.server.live.off = true;
  await page.pass(5 * 60000 + 3000);
  assert.deepEqual(page.realtime.topics(), []);
  assert.match(page.about(), /每隔几秒看一次/);
});

test("说书人：手机提名和举手一响就到；举手时每五秒核对，没响的变化看到了就改回一秒一次", async (t) => {
  const page = await openPanel(t, { votes: true, tells: true, phase: { phaseType: "day", phaseNumber: 1 } });
  page.panel().close();
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("votes-open");
  await page.pass(2100);
  const { floor } = page.server;
  const looks = () => page.server.floors.filter(({ action }) => action === "list").length;
  const idOf = (number) => page.current().players.find((player) => player.seat === number).id;
  let before = looks();
  await page.pass(14000);
  assert.ok(looks() - before <= 1);
  floor.calls.push({ id: "call-1", player: idOf(1), target: idOf(2) });
  page.realtime.ring(HOST_LINE);
  await page.pass(200);
  assert.match(page.votes(), /1号 甲 → 2号 乙/);

  page.wait(1000);
  page.tap("votes-take");
  await settle();
  page.wait(1000);
  page.tap("votes-start");
  await settle();
  floor.ballot.hands = [{ player: idOf(1), up: false }];
  page.realtime.ring(HOST_LINE);
  await page.pass(1000);
  before = looks();
  await page.pass(20000);
  assert.ok(looks() - before <= 5, String(looks() - before));
  floor.ballot.hands = [{ player: idOf(1), up: true }];
  page.realtime.ring(HOST_LINE);
  await page.pass(1000);
  assert.match(page.votes(), /<b>1 票<\/b>/);
  await page.pass(10000);
  floor.ballot.hands = [{ player: idOf(1), up: false }];
  await page.pass(9000);
  assert.match(page.votes(), /<b>0 票<\/b>/);
  before = looks();
  await page.pass(10000);
  assert.ok(looks() - before >= 8, "不再靠通知");
});

test("说书人：正在看名单的时候又响了，看完马上再看一次", async (t) => {
  const page = await openPanel(t);
  const beats = () => page.calls().filter((call) => call.endsWith(":publish")).length;
  await page.pass(15000);
  for (const before = beats(); beats() === before;) await page.pass(500); // 刚发过心跳：之后十几秒里名单只靠自己去看
  const old = structuredClone(page.server.seats);
  let release;
  page.server.slowHost = () => new Promise((resolve) => { release = resolve; });
  page.realtime.ring(HOST_LINE);
  await page.pass(200);
  assert.ok(release, "正在看");
  page.server.seats[1].claim = "claim-2";
  page.realtime.ring(HOST_LINE);
  await page.pass(1500);
  page.server.slowHost = null;
  page.server.answers.seats = { body: { room: "r", open: true, seats: old } }; // 在他认领之前读的
  release();
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  delete page.server.answers.seats;
  await settle();
  await page.pass(200);
  assert.equal(page.button.textContent, "多人房间 · 同步中 2/7");
});

test("说书人：夜间信息也一样，正在看的时候又响了就再看一次", async (t) => {
  const page = await openPanel(t, { tells: true });
  page.panel().querySelector("[data-tells-all]").onclick();
  const lists = () => page.server.phones.filter(({ action }) => action === "list").length;
  await page.pass(5000);
  let release, resume;
  page.server.slow = () => new Promise((resolve) => { release = resolve; });
  page.realtime.ring(HOST_LINE);
  await page.pass(1000);
  assert.ok(release, "正在看");
  page.server.slow = null;
  page.server.slowHost = () => new Promise((resolve) => { resume = resolve; });
  const before = lists();
  page.realtime.ring(HOST_LINE);
  await page.pass(1000);
  assert.ok(resume, "先看名单，还没轮到夜间信息");
  release(); // 这时回来的是响之前的
  await settle();
  page.server.slowHost = null;
  resume();
  await settle();
  await page.pass(100);
  assert.equal(lists(), before + 1);
});

/** 第一天白天，停在「时间线」上，手机提名开放着；通知已经连上，通知灵不灵也过了刚连上那几秒。 */
async function openVotes(t, options = {}) {
  const page = await openPanel(t, { votes: true, tells: true, rings: true, ...options, phase: { phaseType: "day", phaseNumber: 1 } });
  page.panel().close();
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("votes-open");
  await page.pass(20000);
  const idOf = (number) => page.current().players.find((player) => player.seat === number).id;
  return { ...page, nominate: (name, from, to) => page.server.floor.calls.push({ id: name, player: idOf(from), target: idOf(to) }) };
}

test("说书人：误点入夜再撤销，等着确认的提名和没有通知时一样快回来，也不当成漏了通知", async (t) => {
  const page = await openVotes(t);
  page.nominate("call-1", 1, 2);
  await page.pass(1000);
  assert.match(page.votes(), /1号 甲 → 2号 乙/);
  await page.pass(15000);
  page.wait(1000);
  page.tap("begin-night");
  await page.pass(3000);
  page.tap("undo");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.equal(page.current().phaseType, "day");
  await page.pass(5000);
  assert.match(page.votes(), /1号 甲 → 2号 乙/, "不用等到下一次核对");
  await page.pass(15000);
  assert.match(page.about(), /实时更新已连上/, "它是跟着圆桌回来的，本来就不会响");

  // 他按下「提名」时说书人正好点了入夜：这个页面还没见过这一条，撤销回来才第一次看到
  page.wait(1000);
  page.tap("begin-night");
  page.nominate("call-2", 3, 4);
  await page.pass(20000);
  page.tap("undo");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  await page.pass(5000);
  assert.match(page.votes(), /data-call="call-2"/);
  await page.pass(15000);
  assert.match(page.about(), /实时更新已连上/);
});

test("说书人：被提名的旅行者移除了又撤销，提名跟着回来，不当成漏了通知", async (t) => {
  const page = await openVotes(t);
  const visitor = page.current().players[6];
  Object.assign(visitor, { isTraveller: true, trueRole: "窃贼" });
  page.nominate("call-1", 1, 7);
  await page.pass(20000);
  assert.match(page.votes(), /data-call="call-1"/);
  const { handleRoomAction } = await page.load("notes/notes-room-actions.js");
  handleRoomAction("remove-traveller", { dataset: { playerId: visitor.id } }, page.current());
  await page.pass(20000);
  assert.equal(page.current().players.length, 6);
  assert.doesNotMatch(page.votes(), /data-call=/, "他走了，这条提名就没有了");
  assert.match(page.votes(), /手机提名：已开放/, "一直开放着");
  page.wait(1000);
  page.tap("undo");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.equal(page.current().players.length, 7);
  await page.pass(20000);
  assert.match(page.votes(), /data-call="call-1"/);
  await page.pass(5000);
  assert.match(page.about(), /实时更新已连上/, "是他自己撤销回来的，本来就不会响");
  page.nominate("call-2", 2, 3);
  await page.pass(1000);
  assert.match(page.votes(), /data-call="call-2"/, "新的提名照旧一响就到");
});

test("说书人：核对时看到了没响过的手机提名，才是漏了通知，改回每两秒看", async (t) => {
  const page = await openVotes(t, { rings: false });
  page.nominate("call-1", 1, 2);
  await page.pass(20000);
  assert.match(page.votes(), /1号 甲 → 2号 乙/);
  assert.match(page.about(), /没有连上，改为每隔几秒/);
});

test("说书人：开着的时候数据库被回滚，马上断开，稳定地照旧每两秒看", async (t) => {
  const page = await openVotes(t);
  page.server.live = false;
  await page.pass(5 * 60000 + 3000);
  assert.deepEqual([page.realtime.topics(), page.realtime.open?.().length], [[], 0]);
  assert.doesNotMatch(page.about(), /实时更新/);
  const { length } = page.realtime.sockets;
  for (let round = 0; round < 4; round += 1) {
    page.nominate("call-" + round, 1, 2);
    await page.pass(2500);
    assert.match(page.votes(), new RegExp(`data-call="call-${round}"`), "两秒就看得到");
    page.server.floor.calls = [];
    await page.pass(2 * 60000);
  }
  assert.equal(page.realtime.sockets.length, length, "不再重新连");
});

test("说书人：加了、移除了没人认领的玩家，不当成漏了通知", async (t) => {
  const page = await openPanel(t);
  await page.pass(15000);
  const extra = { player: "player-8", seat: 8, name: "旅人" };
  page.server.seats.push(extra);
  await page.pass(25000);
  assert.match(page.about(), /实时更新已连上/);
  page.server.seats.pop();
  await page.pass(25000);
  assert.match(page.about(), /实时更新已连上/);
});

test("说书人：断网时按了「让大家都看得到」，换别的页面同步以后再接回来，不会自己发出去", async (t) => {
  const page = await openVotes(t);
  page.server.offline = true;
  page.wait(1000);
  page.tap("votes-public");
  await page.pass(3000);
  assert.match(page.votes(), /只有你看得到。连不上服务器/);
  page.otherTab().hold();
  await page.pass(20000);
  page.server.offline = false;
  await page.pass(3000);
  page.otherTab().leave();
  await page.pass(30000);
  assert.equal(page.button.textContent.includes("同步中"), true);
  assert.deepEqual([page.server.live.hands, /手机举手：只有你看得到</.test(page.votes())], [false, true]);
});

test("说书人：接回来以后还没问到大家看不看得到，就不写", async (t) => {
  const page = await openVotes(t);
  assert.match(page.votes(), /手机举手：只有你看得到</);
  page.otherTab().hold();
  await page.pass(2100);
  page.server.live.hands = true; // 那边打开了
  page.server.answers["live:look"] = { status: 500, body: { message: "boom" } };
  page.otherTab().leave();
  await page.pass(20000);
  assert.match(page.votes(), /手机提名：/);
  assert.doesNotMatch(page.votes(), /手机举手/);
  delete page.server.answers["live:look"];
  await page.pass(60000);
  assert.match(page.votes(), /手机举手：大家都看得到</);
});

test("说书人：让出去之前的那次请求，接回来以后才有回答：不用它，重新问", async (t) => {
  const page = await openVotes(t);
  let release;
  page.server.slowLive = () => new Promise((resolve) => { release = resolve; });
  page.wait(1000);
  page.tap("votes-public");
  await settle();
  assert.ok(release, "正在告诉服务器");
  page.otherTab().hold();
  await page.pass(2100);
  page.otherTab().leave();
  await page.pass(10000);
  assert.match(page.button.textContent, /同步中/);
  page.server.slowLive = null;
  page.server.answers["live:hands"] = { body: { waiting: false, hands: true, line: HOST_LINE } }; // 当时打开了，后来那边又关上了
  release();
  await page.pass(3000);
  assert.match(page.votes(), /手机举手：只有你看得到</);
});

// ---------------------------------------------------------------------------------------------------

/** 只有连接：虚拟的定时器，页面在前台。 */
async function openWire(t, topics) {
  const page = await openRoom(t, { live: {}, stored: saved }); // 只借它的定时器和文件
  page.leave();
  const { openChannel } = await page.load("live-channel.js");
  const server = fakeRealtime();
  global.WebSocket = server.WebSocket;
  const seen = [];
  const channel = openChannel(topics, { state: (isOnline) => seen.push(isOnline), changed: (topic) => seen.push(topic) });
  await settle();
  return { ...page, server, seen, channel };
}

test("连接：全都加入了才算连上；换频道不断线，离开的那个再响也不理", async (t) => {
  const { server, seen, channel, pass } = await openWire(t, ["a", "b"]);
  assert.deepEqual(seen, [false, true]);
  assert.match(server.sockets[0].url, /^wss:\/\/.*\/realtime\/v1\/websocket\?apikey=.*vsn=1\.0\.0/);
  channel.listen(["b", "a"]);
  assert.equal(server.joins, 2, "一样的不用再加入");
  channel.listen(["b", "c"]);
  await settle();
  assert.deepEqual([server.topics(), seen, server.sockets.length], [["b", "c"], [false, true, false, true], 1]);
  const [socket] = server.sockets;
  socket.receive({ topic: "realtime:a", event: "broadcast", payload: { event: "changed" } });
  socket.receive({ topic: "realtime:c", event: "broadcast", payload: { event: "别的" } });
  server.ring("c");
  assert.deepEqual(seen.slice(4), ["c"]);
  channel.listen([]);
  assert.deepEqual([server.topics(), channel.isOnline()], [[], false]);
  await pass(60000);
  assert.equal(server.sockets.length, 1, "没有要听的就不连");
  channel.listen(["a"]);
  await settle();
  assert.equal(channel.isOnline(), true);
  channel.stop();
  assert.deepEqual(server.topics(), []);
});

test("连接：不让加入（连接数满了）时马上断开重来，不占着连接干等", async (t) => {
  const { server, seen, channel, pass } = await openWire(t, ["a", "b"]);
  server.refuse = true;
  server.cut();
  await pass(1600);
  assert.deepEqual([server.sockets.length, server.open().length, channel.isOnline()], [2, 0, false], "回答不行就断开，不等超时");
  await pass(60000);
  assert.ok(server.sockets.length <= 8, String(server.sockets.length));
  server.refuse = false;
  await pass(32000);
  assert.deepEqual([server.topics(), channel.isOnline(), seen.at(-1)], [["a", "b"], true, true]);
  channel.stop();
});

test("连接：每二十秒一次心跳，有回音就一直连着；一次没有回音就重新连", async (t) => {
  const { server, channel, pass } = await openWire(t, ["a"]);
  await pass(5 * 60000);
  assert.deepEqual([server.sockets.length, server.sockets[0].sent.filter(({ event }) => event === "heartbeat").length], [1, 15]);
  server.silent = true; // 断了，但浏览器还没发现
  await pass(20000);
  assert.equal(channel.isOnline(), true, "刚发出去，等它回");
  server.silent = false;
  await pass(20000);
  assert.equal(server.sockets[0].readyState, 3);
  await pass(1600);
  assert.deepEqual([server.sockets.length, channel.isOnline(), server.topics()], [2, true, ["a"]]);
  channel.stop();
});

for (const [name, packet] of [["频道出错（phx_error）", { event: "phx_error", payload: {} }],
  ["服务器说这个频道不行了（system error）", { event: "system", payload: { status: "error", message: "limit" } }]]) {
  test(`连接：${name}，马上重新连；别的频道的、不是出错的不算`, async (t) => {
    const { server, channel, pass } = await openWire(t, ["a", "b"]);
    const [socket] = server.sockets;
    socket.receive({ ...packet, topic: "realtime:别的", ref: null });
    socket.receive({ topic: "realtime:a", event: "system", ref: null, payload: { status: "ok" } });
    assert.deepEqual([channel.isOnline(), socket.readyState], [true, 1]);
    socket.receive({ ...packet, topic: "realtime:a", ref: null });
    assert.deepEqual([channel.isOnline(), socket.readyState], [false, 3], "退回轮询，不能以为还在听");
    await pass(1600);
    assert.deepEqual([server.sockets.length, channel.isOnline(), server.topics()], [2, true, ["a", "b"]]);
    channel.stop();
  });
}

test("连接：没有回音、一连上就断，重连都越等越久", async (t) => {
  const { server, channel, pass } = await openWire(t, ["a"]);
  server.silent = true;
  server.cut();
  await pass(60000);
  const stuck = server.sockets.length;
  assert.ok(stuck >= 3 && stuck <= 7, String(stuck));
  server.silent = false;
  let count = server.sockets.length;
  for (let index = 0; index < 1200; index += 1) {
    server.cut(); // 每次刚连上就断
    await pass(100);
  }
  assert.ok(server.sockets.length - count <= 10, String(server.sockets.length - count));
  await pass(40000);
  assert.equal(channel.isOnline(), true);
  await pass(40000);
  server.cut();
  count = server.sockets.length;
  await pass(1600);
  assert.equal(server.sockets.length, count + 1, "连稳过的，断了马上重连");
  channel.stop();
});

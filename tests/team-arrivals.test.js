// 小队详情里「谁进了房间」：只看公共圆桌，不带身份；有通知就马上变，没有就隔几秒看一次，数据库还没更新时照样有。
const test = require("node:test");
const assert = require("node:assert/strict");
const { CODE, LINE, openRoom, session } = require("./fixtures/room-guest");

const team = (extra = {}) => ({ members: [], minimum: 5, ends: 0, rounds: [{ id: "a", finished: true, room: null, started: 0, winner: "good" }, { id: "b", finished: false, room: CODE, started: 0, ...extra }] });

/** 借手机那一页的假服务器和虚拟的定时器。登录着账号：也不能带上它。 */
async function openArrivals(t, options = {}) {
  const page = await openRoom(t, { live: {}, stored: session, answers: { state: { taken: [2] } }, ...options });
  page.leave();
  await page.pass(5000);
  page.room.calls.length = 0;
  const { createArrivals } = await page.load("routes/team-arrivals.js");
  const { sessionPanels } = await page.load("routes/team-sessions.js");
  const changes = [];
  const arrivals = createArrivals(() => changes.push(arrivals.of(team())));
  t.after(() => arrivals.stop());
  const line = (round) => sessionPanels(team(round), arrivals.of(team(round))).match(/data-arrivals>([^<]*)</)?.[1];
  return { ...page, arrivals, changes, line, asks: () => page.room.calls.length };
}

test("写着进了几个、谁还没进；一有人进来就变，圆桌别的变化不重画", async (t) => {
  const page = await openArrivals(t);
  assert.equal(page.line(), undefined, "还没问到");
  await page.settle();
  assert.equal(page.line(), "已进房间 1/2，还没进：1 号 · 甲");
  assert.ok(page.room.calls.every(({ as, name, action }) => as === "nobody" && name === "notes_room_visit" && action === "state"), "不带身份");
  assert.deepEqual(page.realtime.topics(), [LINE]);
  await page.pass(1000);
  const before = page.asks();
  await page.pass(40000);
  assert.ok(page.asks() - before <= 1);
  page.changes.length = 0;
  page.realtime.ring(LINE);
  await page.pass(1000);
  assert.deepEqual(page.changes, [], "没有人进来");
  page.room.answers.state = { taken: [1, 2] };
  page.realtime.ring(LINE);
  await page.pass(1000);
  assert.deepEqual(page.changes, [{ total: 2, absent: [] }]);
  assert.equal(page.line(), "2 人都进房间了");
  assert.equal(page.line({ finished: true }), undefined, "结束了就不写");
  assert.deepEqual(page.realtime.topics(), [], "也不再听");
  const ended = page.asks();
  await page.pass(60000);
  assert.equal(page.asks(), ended);
});

test("数据库还没有新函数：用旧的，隔几秒看一次；断网留着上次的，房间关了就不写；切到后台不看", async (t) => {
  const page = await openArrivals(t, { live: {} });
  page.room.live = null;
  page.room.answers.read = { board: { players: [{ seat: 1, name: "甲" }, { seat: 2, name: "乙" }] }, taken: [2], online: true };
  page.line();
  await page.settle();
  assert.equal(page.line(), "已进房间 1/2，还没进：1 号 · 甲");
  const visits = page.room.visits;
  await page.pass(31000);
  assert.deepEqual([page.room.visits, page.realtime.topics(), page.room.calls.map(({ name }) => name)], [visits, [], Array(4).fill("notes_room")]);
  page.room.online = false;
  await page.pass(20000);
  assert.equal(page.line(), "已进房间 1/2，还没进：1 号 · 甲");
  page.room.online = true;
  global.document.hidden = true;
  await page.pass(11000);
  const before = page.asks();
  await page.pass(60000);
  assert.equal(page.asks(), before, "在后台");
  global.document.hidden = false;
  page.room.gone = true;
  page.line(); // 回到前台时小队会重新同步一次
  await page.settle();
  assert.equal(page.line(), undefined);
});

test("名字当成文字画；离开这一页以后什么也不留", async (t) => {
  const page = await openArrivals(t, { answers: { state: { taken: [], board: { players: [{ seat: 1, name: "<b>" }] } } } });
  page.line();
  await page.settle();
  assert.equal(page.line(), "已进房间 0/1，还没进：1 号 · &lt;b&gt;");
  page.arrivals.stop();
  assert.deepEqual([page.realtime.topics(), page.polls.size, page.listeners.has("visibilitychange")], [[], 0, false]);
});

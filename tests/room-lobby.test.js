// 临时局的等候室：说书人新开房间、还没开始时，手机上先写谁到了；点「开始对局」或者天亮就换成圆桌，之后不再回来。
// 服务器是假的，数据库的规则由 scripts/check-room-push.mjs 检查。
const test = require("node:test");
const assert = require("node:assert/strict");
const { HOST_LINE, openHost, settle } = require("./fixtures/room-host");
const { LINE, board, openRoom, saved, seat } = require("./fixtures/room-guest");

const textOf = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

test("手机：等候室写剧本、几个人、谁到了；照样能认领；开始以后马上换成圆桌", async (t) => {
  const page = await openRoom(t, { live: { lobby: {} }, letters: true, stored: saved, answers: { state: { taken: [2] } } });
  assert.match(textOf(page.table.innerHTML), /^等说书人开始 2 名玩家，已到 1 名 1 号 · 甲 还没到 2 号 · 乙 已到 请先在上面选你的座位。$/);
  assert.deepEqual([page.data("pick").hidden, page.choices()], [false, ["选择你的座位", "1 号 · 甲"]]);
  page.room.live.lobby = { mode: "script", name: "<暗流>" };
  page.room.answers.claim = page.room.answers.state = { taken: [1, 2], mine: seat(1) };
  await page.claim(1);
  await page.pass(1000);
  assert.match(page.table.innerHTML, /剧本：<b>&lt;暗流&gt;<\/b>/);
  assert.match(textOf(page.table.innerHTML), /已到 2 名 1 号 · 甲 你 2 号 · 乙 已到 坐好等着/);
  assert.deepEqual([page.badge(), page.status.textContent], ["1 号 甲", "等说书人开始 · 已连接，实时更新"]);
  delete page.room.live.lobby;
  page.realtime.ring(LINE);
  await page.pass(200);
  assert.match(page.table.innerHTML, /public-board/);
  assert.doesNotMatch(page.table.innerHTML + page.status.textContent, /等说书人开始/);
  page.room.live.lobby = { mode: "free" };
  page.room.answers.state = { taken: [1, 2], mine: seat(1), board: { ...board, number: 1 } };
  page.realtime.ring(LINE);
  await page.pass(1000);
  assert.match(page.table.innerHTML, /不限剧本/);
});

/** 刚分好座位、还没开始的临时局。 */
async function openNew(t, options = {}) {
  const page = await openHost(t, { live: true, letters: true, tells: true, phase: { phaseType: "night", phaseNumber: 1 }, ...options });
  const lobby = () => {
    const box = page.panel().querySelector("[data-lobby]");
    return box.hidden ? "" : box.querySelector("h3").textContent;
  };
  return { ...page, lobby, note: () => page.panel().querySelector("[data-lobby]").querySelector("p").textContent,
    waits: () => page.server.lives.filter(({ action }) => action === "wait").map(({ payload }) => payload.on),
    async start() {
      page.panel().querySelector("[data-start]").onclick();
      await settle();
    } };
}

test("说书人：新开的临时局有等候室，写着还差几号；没到齐也能开始，先问一次", async (t) => {
  const page = await openNew(t);
  await page.press();
  assert.deepEqual([page.waits(), page.server.live.waiting], [[true], true]);
  assert.equal(page.lobby(), "等候室 · 已到 0/7，还差 1 号、2 号、3 号、4 号、5 号、6 号、7 号");
  page.server.seats.forEach((item) => { if (item.seat !== 3) item.claim = "claim-" + item.seat; });
  await page.pass(100);
  page.realtime.ring(HOST_LINE);
  await page.pass(1000);
  assert.equal(page.lobby(), "等候室 · 已到 6/7，还差 3 号");

  const asked = [];
  global.confirm = (text) => { asked.push(text); return asked.length > 1; };
  await page.start();
  assert.deepEqual([page.server.live.waiting, page.waits()], [true, [true]], "取消了就还等着");
  await page.start();
  assert.match(asked[0], /^3 号 还没有认领座位/);
  assert.deepEqual([page.server.live.waiting, page.lobby()], [false, ""]);
  await page.pass(6 * 60000);
  assert.deepEqual([page.waits(), page.lobby()], [[true, false], ""], "不会再回到等候室");
});

test("说书人：到齐了不用问；没连上就写明，一直试到服务器收到，回答丢了再说一遍也一样", async (t) => {
  const page = await openNew(t);
  page.server.seats.forEach((item) => { item.claim = "claim-" + item.seat; });
  await page.press();
  assert.equal(page.lobby(), "等候室 · 已到 7/7，都到了");
  global.confirm = () => assert.fail("到齐了还问");
  page.server.lostLive = "wait";
  await page.start();
  assert.equal(page.server.live.waiting, false, "其实已经收到了");
  assert.match(page.note(), /连不上服务器/);
  page.server.lostLive = "";
  await page.pass(10000);
  assert.deepEqual([page.waits(), page.lobby()], [[true, false, false], ""]);
});

test("说书人：另一个页面已经接手时，这边按的不算数，也不会一直重发；不停在「正在开始」", async (t) => {
  const page = await openNew(t);
  page.server.seats.forEach((item) => { item.claim = "claim-" + item.seat; });
  await page.press();
  page.server.live.page = "另一个页面";
  await page.start();
  await page.pass(60000);
  assert.deepEqual([page.waits(), page.server.live.waiting], [[true, false], true]);
  assert.doesNotMatch(page.note(), /正在开始|连不上/);
});

test("说书人：别的页面在同步时不显示等候室；接回来再问一遍，照旧能开始", async (t) => {
  const page = await openNew(t);
  page.server.seats.forEach((item) => { item.claim = "claim-" + item.seat; });
  await page.press();
  await page.pass(1000);
  assert.match(page.lobby(), /等候室/);
  page.otherTab().hold();
  await page.pass(2100);
  assert.equal(page.lobby(), "", "按了也不算数，就不给按");
  page.otherTab().leave();
  await page.pass(10000);
  assert.match(page.lobby(), /等候室/);
  await page.start();
  assert.deepEqual([page.server.live.waiting, page.lobby()], [false, ""]);
});

test("说书人：忘了点，天亮就自己开始；撤销回第 1 夜也不再显示", async (t) => {
  const page = await openNew(t);
  await page.press();
  assert.notEqual(page.lobby(), "");
  const game = page.current();
  game.phaseType = "day";
  await page.pass(2100);
  assert.equal(page.lobby(), "");
  game.phaseType = "night";
  await page.pass(2100);
  assert.equal(page.lobby(), "", "手机上已经是圆桌了，这边不能还写着等候室");
});

test("说书人：小队局、已经开始的一局、续上的旧房间都没有等候室；数据库没有这个功能时也没有", async (t) => {
  const check = async (name, change, options) => {
    const page = await openNew(t, options);
    change?.(page);
    await page.press();
    await page.pass(3000);
    assert.deepEqual([page.waits(), page.lobby()], [[], ""], name);
  };
  await check("白天", null, { phase: { phaseType: "day", phaseNumber: 1 } });
  await check("第 2 夜", null, { phase: { phaseType: "night", phaseNumber: 2 } });
  await check("第 1 夜已经走了几步", (page) => { page.current().storyteller = { nights: { 1: { steps: { a: { done: true } } } } }; });
  await check("旧房间", (page) => page.storage.setItem(page.key, "0f8fad5b-d9cb-469f-a165-70867728950e"));
  const page = await openNew(t, { live: false });
  await page.press();
  await page.pass(3000);
  assert.deepEqual([page.waits(), page.lobby()], [[true], ""], "只试一次");
  const team = await openNew(t);
  team.current().id = "team-1";
  await team.press();
  await team.pass(3000);
  assert.deepEqual([team.waits(), team.lobby()], [[], ""]);
});

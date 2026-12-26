// 申请了删除的账号怎么写给别人看：小队、车队和房间（frontend/scripts/account-leaving.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const { CODE, openRoom, saved, seat, session } = require("./fixtures/room-guest");
const { openHost } = require("./fixtures/room-host");

const YEAR = new Date().getFullYear();
const DUE = new Date(YEAR + 1, 0, 10, 4, 10).toISOString();
const DAY = `${YEAR + 1} 年 1 月 10 日`;
const load = () => import("../frontend/scripts/account-leaving.js");
const team = (days, extra = {}) => ({ id: "t", ends: new Date(Date.parse(DUE) + days * 86400000).toISOString(), ...extra });

test("日期：今年的不写年份", async () => {
  const { leavingDay } = await load();
  assert.equal(leavingDay(new Date(YEAR, 11, 5).toISOString()), "12 月 5 日");
  assert.equal(leavingDay(DUE), DAY);
});

test("小队：房主走了小队也会没有，才提醒转让；和自己无关的小队什么也不写", async () => {
  const { teamLeaving } = await load();
  const teams = { t: [{ name: "阿钟", owner: true, due: DUE }, { name: "小雨", owner: false, due: DUE }] };
  const [owner, member] = teamLeaving(team(1), { teams });
  assert.match(owner, new RegExp(`^房主「阿钟」的账号将在 ${DAY}删除，这个小队也会跟着消失。可以请对方先转让房主`));
  assert.equal(member, `「小雨」的账号将在 ${DAY}删除。`);
  assert.equal(teamLeaving(team(-1), { teams })[0], `房主「阿钟」的账号将在 ${DAY}删除。`, "那天之前就结束了");
  assert.deepEqual(teamLeaving({ ...team(1), id: "other" }, { teams }), []);
  for (const nothing of [undefined, {}]) assert.deepEqual(teamLeaving(team(1), nothing), []);
  // 自己要走：只在自己是房主、小队到时会没有时提醒。
  assert.match(teamLeaving(team(1, { owner: true }), { me: DUE })[0], /^你的账号将在.*可以先把房主转让给别人/);
  for (const [days, extra] of [[-1, { owner: true }], [1, { owner: false }], [1, { owner: true, cancelled: true }]]) {
    assert.deepEqual(teamLeaving(team(days, extra), { me: DUE }), []);
  }
});

test("车队：队长走了会解散", async () => {
  const { crewLeaving } = await load();
  const crews = { c: [{ name: "阿钟", captain: true, due: DUE }, { name: "小雨", captain: false, due: DUE }] };
  assert.deepEqual(crewLeaving({ id: "c" }, { crews }), [`队长「阿钟」的账号将在 ${DAY}删除，车队到时会解散。`, `「小雨」的账号将在 ${DAY}删除。`]);
  assert.match(crewLeaving({ id: "c", captain: true }, { me: DUE })[0], /^你的.*解散/);
  assert.deepEqual(crewLeaving({ id: "c" }, { me: DUE }), []);
});

test("手机：坐下以后才问，看得到说书人和同桌的；用坐下时的身份", async (t) => {
  const page = await openRoom(t);
  page.room.leaving = { host: DUE, seats: { 2: DUE } };
  assert.equal(page.room.leavings.length, 0, "只看圆桌的不问");
  page.room.answers.claim = { mine: seat(1) };
  page.room.answers.state = { mine: seat(1), taken: [1, 2] };
  await page.claim(1);
  await page.tick();
  assert.deepEqual(page.room.leavings[0], { as: "guest", invitation: CODE });
  const { name } = page.seen().board.players.find((player) => player.seat === 2);
  assert.equal(page.data("leaving").hidden, false);
  assert.equal(page.data("leaving").textContent, `说书人的账号将在 ${DAY}删除。\n2 号${name ? `「${name}」` : ""}的账号将在 ${DAY}删除。`);

  // 座位没变不再问；座位没了就不写。
  const { length } = page.room.leavings;
  await page.tick();
  assert.equal(page.room.leavings.length, length);
  page.room.answers.state = {};
  await page.tick();
  assert.equal(page.data("leaving").hidden, true);
});

test("手机：数据库还没有这个函数时什么也不写，也不反复问", async (t) => {
  const page = await openRoom(t, { live: {}, stored: saved, answers: { state: { mine: seat(1) } } });
  assert.equal(page.room.leavings.length, 1);
  for (const taken of [[1, 2], [1, 2, 3]]) {
    page.room.answers.state = { mine: seat(1), taken };
    await page.pass(100000);
  }
  assert.equal(page.room.leavings.length, 1);
  assert.equal(page.data("leaving").hidden, true);
  assert.equal(page.status.textContent.startsWith("已连接"), true);
});

test("手机：又有人坐下时，隔一会儿再问一次；用账号坐下的用账号问", async (t) => {
  const page = await openRoom(t, { live: {}, letters: true, stored: session, leaving: {}, answers: { state: { mine: seat(1), taken: [1] } } });
  assert.deepEqual(page.room.leavings, [{ as: "account", invitation: CODE }]);
  page.room.leaving = { seats: { 3: DUE } };
  page.room.answers.state = { mine: seat(1), taken: [3, 1] };
  await page.pass(30000);
  assert.equal(page.room.leavings.length, 1, "刚问过");
  await page.pass(70000);
  assert.equal(page.room.leavings.length, 2);
  assert.match(page.data("leaving").textContent, /^3 号.*删除。$/);
  page.room.answers.state = { mine: seat(1), taken: [1, 3] };
  await page.pass(200000);
  assert.equal(page.room.leavings.length, 2, "只是顺序不同");
});

test("手机：说书人给人换了座，马上重新问，不写到别人头上", async (t) => {
  const page = await openRoom(t, { stored: saved, leaving: { seats: { 2: DUE } }, answers: { state: { mine: seat(1), taken: [1, 2, 3] } } });
  assert.match(page.data("leaving").textContent, /^2 号/);
  page.room.leaving = { seats: { 3: DUE } };
  page.room.answers.state = { mine: seat(1), taken: [1, 2, 3], layout: 2 };
  await page.tick();
  assert.equal(page.room.leavings.length, 2, "不用等一分钟");
  assert.match(page.data("leaving").textContent, /^3 号/);
  // 问不到的话宁可不写，也不留着旧的。
  page.room.leaving = undefined;
  page.room.answers.state = { mine: seat(1), taken: [1, 2, 3], layout: 3 };
  await page.tick();
  assert.equal(page.data("leaving").hidden, true);
});

test("手机：要走的人离开了座位，后来坐上去的是别人", async (t) => {
  const sit = (taken) => { page.room.answers.state = { mine: seat(1), taken }; };
  const page = await openRoom(t, { live: {}, stored: saved, leaving: { seats: { 2: DUE } }, answers: { state: { mine: seat(1), taken: [1, 2] } } });
  assert.match(page.data("leaving").textContent, /^2 号/);
  sit([1]);
  await page.pass(31000);
  assert.equal(page.data("leaving").hidden, true);
  page.room.leaving = {};
  sit([1, 2]);
  await page.pass(100000);
  assert.equal(page.data("leaving").hidden, true);
  assert.equal(page.room.leavings.length, 2, "座位和上次一样，中间换过人，还是要问");
});

test("说书人：换座以后还是写在那个人头上", async (t) => {
  const page = await openHost(t);
  Object.assign(page.server.seats[0], { claim: "claim-1" });
  Object.assign(page.server.seats[1], { claim: "claim-2" });
  page.server.leaving = { seats: { 1: DUE } };
  await page.press();
  await page.pass(10000);
  const line = () => page.panel().querySelector("[data-seats]").querySelector("[data-leaving]").textContent;
  assert.equal(line(), `1 号「甲」的账号将在 ${DAY}删除。`);
  const [first, second] = page.server.seats;
  [first.seat, second.seat] = [2, 1];
  page.server.leaving = { seats: { 2: DUE } };
  const asked = page.server.leavings;
  await page.pass(10000);
  assert.equal(page.server.leavings, asked + 1);
  assert.equal(line(), `2 号「甲」的账号将在 ${DAY}删除。`);
});

test("说书人：面板开着才问，坐着的人变了再问一次，写在名单下面", async (t) => {
  const page = await openHost(t);
  await page.press();
  assert.equal(page.server.leavings, 0, "还没有人坐下");
  page.server.leaving = { seats: { 1: DUE } };
  page.server.seats[0].claim = "claim-1";
  await page.pass(10000);
  assert.equal(page.server.leavings, 1);
  const line = page.panel().querySelector("[data-seats]").querySelector("[data-leaving]");
  assert.equal(line.hidden, false);
  assert.equal(line.textContent, `1 号「甲」的账号将在 ${DAY}删除。`);
  await page.pass(20000);
  assert.equal(page.server.leavings, 1);
  page.panel().close();
  page.server.seats[1].claim = "claim-2";
  await page.pass(60000);
  assert.equal(page.server.leavings, 1, "面板收着不问");
});

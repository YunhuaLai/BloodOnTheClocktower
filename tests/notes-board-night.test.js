// 夜里谁死了、谁活过来了，公共圆桌都等天亮才变：手机、同设备的公共屏幕用的是同一份 projectBoard。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openHost } = require("./fixtures/room-host");
const { openGuide } = require("./fixtures/guide-page");

const roles = [{ id: "r001", name: "厨师", type: "townsfolk", abilityData: {} }];
const execution = { phaseType: "day", phaseNumber: 1, cause: "execution" };
const seats = {
  1: { status: "executed", death: execution, ghostVoteUsed: true, ghostVoteSource: "manual" },
  2: { status: "executed", death: execution },
  3: {},
};
const day = { phaseType: "day", phaseNumber: 1 };

/** 停在第 1 天：1 号死了、死人票用过（手动标的），2 号死了、还有票。 */
async function openDay(t, open = openGuide, options = {}) {
  const page = await open(t, { roles, seats, phase: day, ...options });
  const { applyStatusChange } = await page.load("notes/notes-death.js");
  const { shiftGamePhase } = await page.load("notes/notes-game-actions.js");
  const { projectBoard } = await page.load("notes/notes-board.js");
  const setStatus = (seat, status) => applyStatusChange(page.player(seat), status, page.current());
  return { ...page, projectBoard, setStatus, step: (count = 1) => shiftGamePhase(page.current(), count),
    /** 每一座在圆桌上写的是什么。 */
    table: (project = projectBoard) => project(page.current()).players.slice(0, 3).map(({ dead, vote }) => (dead ? vote ? "有票" : "无票" : "存活")).join(" ") };
}

test("夜里复活和夜里死亡一样，天亮才写到圆桌上", async (t) => {
  const page = await openDay(t);
  assert.equal(page.table(), "无票 有票 存活");
  page.step();
  assert.equal(page.table(), "无票 有票 存活");
  page.setStatus(1, "alive");
  page.setStatus(2, "alive");
  page.setStatus(3, "night-dead");
  assert.equal(page.table(), "无票 有票 存活", "一个字也不能变");
  // 复活之后同一夜又死了：桌上本来就是死的。
  page.setStatus(2, "night-dead");
  assert.equal(page.table(), "无票 有票 存活");
  // 回头看昨天，桌上还是夜里。
  page.step(-1);
  assert.equal(page.table(), "无票 有票 存活");
  page.step();
  page.step();
  assert.equal(page.table(), "存活 有票 有票");
  // 白天复活是当着大家的面，马上写。
  page.setStatus(2, "alive");
  assert.equal(page.table(), "存活 存活 有票");
});

test("当天处决和流放的写死亡，另标明今天还照活人提名和投票；别的死法、入夜以后都不标", async (t) => {
  const page = await openDay(t, openGuide, { seats: {} });
  const { isDeadVoterOnDay } = await page.load("notes/notes-death.js");
  const die = (seat, status, death) => Object.assign(page.player(seat), { status, death });
  die(1, "executed", execution);
  die(2, "executed", { ...execution, cause: "exile" });
  die(3, "night-dead", { phaseType: "night", phaseNumber: 1, cause: "demon" });
  die(4, "night-dead", { phaseType: "day", phaseNumber: 1, cause: "ability" });
  die(5, "executed", null); // 旧存档，不知道是哪一天
  const shown = () => page.projectBoard(page.current()).players;
  assert.deepEqual(shown().slice(0, 6).map(({ seat, dead, vote, today }) => [seat, dead, vote, today]),
    [[1, true, true, true], [2, true, true, true], [3, true, true, undefined], [4, true, true, undefined], [5, true, true, undefined], [6, false, false, undefined]]);
  // 手机照这个写，说书人核对时的那一格照 isDeadVoterOnDay 写：每个人都要一致。
  for (const { seat, dead, today } of shown()) assert.equal(dead && !today, isDeadVoterOnDay(page.player(seat), 1), seat + " 号");
  assert.ok(shown().every((player) => "today" in player === Boolean(player.today)), "没有这样的人时，发出去的和原来一字不差");
  page.step();
  assert.ok(shown().every((player) => !("today" in player) && player.dead === (player.seat <= 5)));
  page.step();
  assert.ok(shown().every((player) => !("today" in player)), "第二天就是死人了");
});

test("复活会清掉「死人票已用」：说书人刷新页面、重新开始同步以后，圆桌上也不能变回有票", async (t) => {
  const page = await openDay(t);
  const session = new Map();
  global.window.sessionStorage = { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => session.set(key, value) };
  page.table();
  page.step();
  page.setStatus(1, "alive");
  assert.equal(page.player(1).ghostVoteUsed, false);
  const reloaded = await page.load("notes/notes-board.js?reloaded");
  assert.equal(page.table(reloaded.projectBoard), "无票 有票 存活");
  // 换了一个标签页：手动标的查不到了，票数记录里查得到的还认得。
  session.clear();
  page.current().phaseSnapshots[3].dayRecords = [{ dayNumber: 2, nominations: [{ id: "n", nominatorSeat: "3", nomineeSeat: "4", voterSeats: ["1"] }] }];
  const elsewhere = await page.load("notes/notes-board.js?elsewhere");
  assert.equal(page.table(elsewhere.projectBoard), "无票 有票 存活");
});

test("没有昨天的快照（旧存档）时照原来的画法；夜里刚加上的人不会算成死的", async (t) => {
  const page = await openDay(t);
  page.step();
  page.current().players[2].id = "newcomer";
  page.setStatus(3, "alive");
  assert.equal(page.table(), "无票 有票 存活");
  delete page.current().phaseSnapshots;
  page.setStatus(2, "alive");
  page.setStatus(3, "night-dead");
  assert.equal(page.table(), "无票 存活 存活");
});

test("发到手机上的圆桌：夜里复活前后一字不差，重新接上同步也一样", async (t) => {
  const page = await openDay(t, openHost, { seats: Object.fromEntries(Object.entries(seats).map(([seat, value]) => [seat, { name: "玩家" + seat, ...value }])) });
  await page.press();
  page.step();
  await page.tick();
  const sent = () => {
    const board = page.server.calls.filter(({ payload }) => payload?.board).at(-1).payload.board;
    return JSON.stringify(board.players.map(({ seat, dead, vote }) => [seat, dead, vote]));
  };
  const before = sent();
  assert.match(before, /\[1,true,false\],\[2,true,true\],\[3,false,false\]/);
  page.setStatus(1, "alive");
  page.setStatus(3, "night-dead");
  const count = page.server.calls.length;
  await page.tick();
  assert.equal(page.server.calls.length, count, "没有变化就不发，手机上什么也看不出来");
  page.later(16000);
  await page.tick();
  assert.equal(sent(), before);
  page.step();
  await page.tick();
  assert.match(sent(), /\[1,false,false\],\[2,true,true\],\[3,true,true\]/);
});

// 手机提名和举手：玩家在手机上提名、举手，说书人确认、核对过才写进对局；不替他裁决，断网、重复、撤销都不会记错或记两次。
// 服务器是假的，真正的数据库规则由 scripts/check-room-votes.mjs 检查；真浏览器里的样子由 check-room-votes-live.mjs 走一遍。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openHost, settle } = require("./fixtures/room-host");
const phone = require("./fixtures/room-guest");

const plain = (id, name, type) => ({ id, name, type, ability: "", abilityData: {} });
const roles = [plain("r004", "厨师", "townsfolk"), plain("r011", "投毒者", "minion"), plain("r021", "小恶魔", "demon"), plain("r050", "管家", "outsider"), plain("r060", "窃贼", "traveller")];
const NAMES = ["甲", "乙", "丙", "丁", "戊", "己", "庚"];

/** 第一天白天，停在「时间线」上，七个人里 claimed 几号有手机。 */
async function openDay(t, { claimed = [1, 2, 3], seats = {}, ...options } = {}) {
  const page = await openHost(t, { letters: true, tells: true, votes: true, roles, phase: { phaseType: "day", phaseNumber: 1 },
    seats: Object.fromEntries(NAMES.map((name, index) => [index + 1, { name, trueRole: "厨师", ...seats[index + 1] }])), ...options });
  page.server.seats.forEach((item) => { if (claimed.includes(item.seat)) item.claim = "claim-" + item.seat; });
  await page.press();
  page.dialogs[0].close();
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  const { floor } = page.server;
  const idOf = (seat) => page.current().players.find((player) => player.seat === seat).id;
  const change = (attributes, target) => {
    const [name] = Object.keys(attributes);
    target.closest = (query) => (query.includes(name) ? target : null);
    target.matches = (query) => query.includes(name);
    page.actions.handleNotesFieldChange(target, true);
  };
  const self = {
    ...page, floor, idOf, click: page.tap,
    async tap(action, text = "", after) {
      page.tap("votes-" + action, text, after);
      await settle();
    },
    /** 页面上没有这个按钮（刚收起来、旧的画面上按的），照样收到了一次点击。 */
    async force(action, data = {}) {
      await page.pass(400);
      (await page.load("rooms/votes-state.js")).useVotes(page.current(), "votes-" + action, data);
      await settle();
    },
    panel: page.votes,
    row: (index = 0) => page.votes("row:" + self.nominations()[index].id),
    said: () => page.votes()?.match(/class="room-votes-said">([^<]*)</)?.[1] || "",
    count: () => Number(page.votes()?.match(/<b>(\d+) 票<\/b>/)?.[1]),
    record: (day = 1) => page.current().dayRecords.find((record) => record.dayNumber === day),
    nominations: (day = 1) => self.record(day)?.nominations || [],
    lines: (day) => self.nominations(day).map(({ nominatorSeat, nomineeSeat, voterSeats }) => `${nominatorSeat}→${nomineeSeat}:${voterSeats.join()}`),
    sent: (action) => page.server.floors.filter((call) => call.action === action).map(({ payload }) => payload),
    /** 手机发来一条提名。 */
    async call(id, from, to) {
      floor.calls.push({ id, player: idOf(from), target: idOf(to) });
      await page.pass(2100);
    },
    /** 手机收到、举手、放下：{ 几号: 举没举 }。 */
    async hands(hands, fresh) {
      for (const [seat, up] of Object.entries(hands)) {
        const player = idOf(Number(seat));
        floor.ballot.hands = [...floor.ballot.hands.filter((hand) => hand.player !== player), { player, up, ...(fresh === undefined ? {} : { fresh }) }];
      }
      await page.pass(1100);
    },
    /** 每一格：{ 几号: 写着什么 }，算一票的前面加 +。 */
    chips: () => Object.fromEntries([...page.votes().matchAll(/aria-pressed="(\w+)"[\s\S]*?<b>(\d+)号( 亡)?<\/b><small>([^<]*)</g)].map(([, up, seat, dead, text]) =>
      [seat, (up === "true" ? "+" : "") + (dead ? "亡 " : "") + text])),
    order: () => [...page.votes().matchAll(/<b>(\d+)号/g)].map(([, seat]) => Number(seat)),
    fill(field, value, id = self.nominations().at(-1).id) {
      change({ "data-nomination-field": field, "data-nomination-id": id }, { dataset: { dayNumber: "1", nominationId: id, nominationField: field }, value: String(value) });
    },
    /** 在提名那一条里手动勾一个人的票。 */
    tick(seat, id = self.nominations().at(-1).id) {
      change({ "data-voter-seat": seat }, { dataset: { dayNumber: "1", nominationId: id, voterSeat: String(seat) }, type: "checkbox", checked: true });
    },
    async nominate(from, to) {
      page.tap("add-nomination");
      const { id } = self.nominations().at(-1);
      self.fill("nominatorSeat", from, id);
      self.fill("nomineeSeat", to, id);
      await settle();
      return id;
    },
    async start(index = self.nominations().length - 1) {
      const { id } = self.nominations()[index];
      const button = page.buttons().find((item) => item.dataset.notesAction === "votes-start" && item.dataset.nomination === id);
      assert.ok(button, "「手机举手」");
      page.wait(1000);
      page.actions.handleNotesAction(button);
      await settle();
    },
  };
  await page.pass(2100);
  return self;
}

test("默认关着：只有一个按钮，不问第二次；没人认领、夜里都没有入口", async (t) => {
  const page = await openDay(t);
  assert.match(page.panel(), /手机提名：没有开放[\s\S]*开放手机提名/);
  assert.equal(page.votes("note"), "");
  await page.pass(60000);
  assert.deepEqual(page.server.floors.map(({ action }) => action), ["list"], "没用的时候只问过一次");

  const empty = await openDay(t, { claimed: [] });
  assert.equal(empty.panel(), "");
  assert.equal(empty.server.floors.length, 0);
  const night = await openDay(t, { phase: { phaseType: "night", phaseNumber: 2 } });
  assert.equal(night.server.floors.length, 0);
});

test("数据库没有这个功能：没有入口，只试一次；断网、出错不算没有，过一会儿自己好", async (t) => {
  const page = await openDay(t, { votes: false });
  await page.pass(60000);
  assert.deepEqual([page.panel(), page.server.floors.length], ["", 1]);
  await page.nominate(1, 2);
  assert.equal(page.row(), "");

  const slow = await openDay(t, { votes: "offline" });
  assert.equal(slow.panel(), "");
  await slow.pass(60000);
  assert.ok(slow.server.floors.length > 2 && slow.server.floors.length < 10, "越试越慢：" + slow.server.floors.length);
  slow.server.votes = true;
  await slow.pass(20000);
  assert.match(slow.panel(), /开放手机提名/);
});

test("开放、手机提名、确认：记进对局一次；大家都看得到的（谁提过、被提过、旅行者）跟着更新；停止", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  assert.deepEqual([page.floor.open, page.floor.day, page.floor.marks], [true, 1, { by: [], of: [], travellers: [] }]);
  assert.match(page.panel(), /手机提名：已开放/);
  await page.call("c1", 3, 5);
  assert.match(page.panel(), /3号 丙 → 5号 戊[\s\S]*确认[\s\S]*不采用/);
  assert.equal(page.votes("note").replace(/<[^>]*>/g, ""), "1 条手机提名待确认。");
  assert.deepEqual(page.lines(), [], "没确认之前不写进对局");
  await page.tap("take");
  assert.deepEqual(page.lines(), ["3→5:"]);
  assert.deepEqual([page.nominations()[0].id, page.nominations()[0].visibility, page.nominations()[0].occurredPhase], ["nomination-c1", "public", { phaseType: "day", phaseNumber: 1 }]);
  assert.deepEqual(page.floor.answered, [["c1", true]]);
  assert.deepEqual(page.floor.marks, { by: [page.idOf(3)], of: [page.idOf(5)], travellers: [] });
  assert.doesNotMatch(page.panel(), /确认/);
  assert.match(page.row(), /手机举手/, "记下来的那一条展开着，接着就能举手");
  await page.pass(10000);
  assert.deepEqual(page.sent("open").length, 2, "没变就不再写");
  await page.tap("close");
  assert.equal(page.floor.open, false);
  assert.match(page.panel(), /没有开放/);
});

test("提醒只是提醒：今天提过、被提名过、已死亡都能确认；流放不提醒；不采用不写进对局", async (t) => {
  const page = await openDay(t, { seats: { 3: { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "demon" } } } });
  const visitor = page.current().players[6];
  Object.assign(visitor, { isTraveller: true, trueRole: "窃贼" });
  await page.nominate(3, 5);
  await page.tap("open");
  await page.call("c1", 3, 5);
  await page.call("c2", 1, 7);
  await page.call("c3", 2, 4);
  await page.call("c4", 3, 7);
  const cards = page.panel().split("<li>").slice(1).map((card) => card.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
  assert.deepEqual(cards.map((card) => card.split(" 确认")[0]), ["3号 丙 → 5号 戊 3号已死亡，3号今天已经提名过，5号今天已经被提名过", "流放 · 1号 甲 → 7号 庚", "2号 乙 → 4号 丁", "流放 · 3号 丙 → 7号 庚"]);
  assert.deepEqual(page.floor.marks.travellers, [visitor.id]);
  await page.tap("decline");
  assert.deepEqual([page.floor.answered, page.lines()], [[["c1", false]], ["3→5:"]]);
  await page.tap("take");
  await page.tap("take");
  await page.tap("take");
  assert.deepEqual(page.lines(), ["3→5:", "1→7:", "2→4:", "3→7:"]);
  assert.deepEqual(page.floor.marks.by, [page.idOf(2), page.idOf(3)], "发起流放不算提过名");
});

test("确认的时候断网、重复点、回答丢了、刷新：只记一条，连上以后补报", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 3, 5);
  page.server.lostFloor = "answer";
  await page.tap("take");
  assert.deepEqual(page.lines(), ["3→5:"]);
  await page.pass(9000);
  assert.equal(page.sent("answer").length > 1, true);
  await page.force("take", { call: "c1" });
  await page.force("decline", { call: "c1" });
  page.server.lostFloor = "";
  await page.pass(20000);
  assert.deepEqual([page.lines(), new Set(page.floor.answered.map(String))], [["3→5:"], new Set(["c1,true"])], "已经确认的不能再改口");
  // 服务器那里还等着（上次根本没送到，页面又刷新过，什么也不记得）：对局里已经有了，不再问说书人，只补报。
  page.floor.calls.push({ id: "c1", player: page.idOf(3), target: page.idOf(5) });
  await page.pass(20000);
  assert.deepEqual([page.lines(), page.floor.calls, page.floor.answered.at(-1)], [["3→5:"], [], ["c1", true]]);
  assert.doesNotMatch(page.panel(), /待确认的手机提名/);
});

test("他刚好收回：没确认的卡片消失并说明；已经记进对局的写明，让说书人决定", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 3, 5);
  page.floor.calls = [];
  await page.pass(2100);
  assert.doesNotMatch(page.panel(), /待确认/);
  assert.equal(page.said(), "3号的提名已经收回或失效。");
  await page.call("c2", 2, 5);
  page.floor.withdrawn = ["c2"];
  await page.tap("take");
  assert.match(page.said(), /2号刚好收回了提名，但这条已经记进对局/);
  assert.deepEqual(page.lines(), ["2→5:"]);
});

test("举手：从被提名人的下一位起顺时针；没手机的写明要看桌上；锁定、核对、一次记入，撤销一步全退回", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  assert.deepEqual([page.floor.ballot.target, page.floor.ballot.caller, page.floor.ballot.exile, page.floor.ballot.day], [page.idOf(5), page.idOf(3), false, 1]);
  assert.deepEqual(page.order(), [6, 7, 1, 2, 3, 4, 5]);
  assert.match(page.row(), /正在用手机举手/);
  page.render();
  assert.match(page.app.innerHTML, /notes-nomination-votes is-voting/, "手动的格子收起来");
  await page.hands({ 1: true, 2: false });
  assert.deepEqual(page.chips(), { 6: "没用手机", 7: "没用手机", 1: "+举手", 2: "没举", 3: "手机没收到", 4: "没用手机", 5: "没用手机" });
  assert.match(page.panel(), /6号、7号、3号、4号、5号要看桌上/);
  assert.match(page.panel(), /<b>1 票<\/b> \/ 需 4/);
  await page.tap("pick", "6号");
  await page.tap("pick", "2号");
  await page.tap("pick", "2号");
  assert.deepEqual([page.chips()[6], page.chips()[2]], ["+手动 · 计票", "手动 · 不计"]);
  await page.hands({ 2: true });
  assert.equal(page.chips()[2], "手动 · 不计", "说书人点过的以他为准");
  await page.force("record");
  assert.deepEqual(page.lines(), ["3→5:"], "没锁定不能记入，对局一个字也没变");
  await page.tap("lock");
  assert.equal(page.floor.ballot.state, "locked");
  assert.match(page.panel(), /已锁定[\s\S]*记入 2 票/);
  await page.tap("pick", "3号");
  await page.tap("record", "记入 3 票");
  await page.force("record");
  assert.deepEqual([page.lines(), page.floor.ballot], [["3→5:1,3,6"], null]);
  assert.equal(page.said(), "已记入 3 票。");
  assert.match(page.row(), /手机举手/);
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /is-voting/);
  page.click("undo");
  assert.deepEqual(page.lines(), ["3→5:"], "一步撤销");
  page.click("redo");
  assert.deepEqual(page.lines(), ["3→5:1,3,6"]);
});

test("锁定时刚改过的标出来；死人票用过的先不算，点一下才算；流放不管死人票；手动记过的留着", async (t) => {
  const dead = { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "demon" } };
  const page = await openDay(t, { seats: { 1: dead, 2: { ...dead, ghostVoteUsed: true, ghostVoteSource: "manual" }, 7: {} } });
  Object.assign(page.current().players[6], { isTraveller: true, trueRole: "窃贼" });
  await page.nominate(3, 5);
  page.tick(4);
  assert.deepEqual(page.lines(), ["3→5:4"]);
  await page.start();
  await page.hands({ 1: true, 2: true, 3: true }, false);
  assert.deepEqual(page.chips(), { 6: "没用手机", 7: "没用手机", 1: "+亡 举手", 2: "亡 举手 · 票已用", 3: "+举手", 4: "+手动 · 计票", 5: "没用手机" });
  await page.hands({ 3: true }, true);
  await page.tap("lock");
  assert.equal(page.chips()[3], "+举手 · 刚改过");
  await page.tap("pick", "2号");
  await page.tap("record");
  assert.deepEqual(page.lines(), ["3→5:1,2,3,4"]);
  assert.deepEqual([1, 2].map((seat) => page.player(seat).ghostVoteUsed), [true, true]);

  await page.nominate(3, 7);
  await page.start();
  assert.equal(page.floor.ballot.exile, true);
  await page.hands({ 1: true, 2: true });
  assert.deepEqual([page.chips()[1], page.chips()[2], page.count()], ["+亡 举手", "+亡 举手", 2]);
  assert.match(page.panel(), /流放举手：3号 → 7号 庚[\s\S]*<b>2 票<\/b> \/ 需 4/);
});

test("说书人在玩家页上关掉过的死人票，这次用了就算用过，和手动勾一样", async (t) => {
  const page = await openDay(t, { seats: { 1: { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "demon" }, ghostVoteUsed: false, ghostVoteSource: "manual" } } });
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  await page.tap("lock");
  await page.tap("record");
  assert.equal(page.player(1).ghostVoteUsed, true);
});

test("连点两下：不会锁定完就记入，不会开始两次，也不会记两条", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  await page.tap("lock");
  await page.tap("record", "", 100);
  assert.deepEqual([page.floor.ballot?.state, page.lines()], ["locked", ["3→5:"]], "第二下落在「记入」上，不算");
  await page.tap("record");
  assert.deepEqual(page.lines(), ["3→5:1"]);
  assert.deepEqual([page.sent("ballot").length, page.sent("lock").length, page.sent("finish").length], [1, 1, 1]);
});

test("改了被提名人、删了提名、撤销掉提名、入夜：这次举手自动取消；取消之前先问一句", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  page.fill("nomineeSeat", 6);
  await page.pass(1100);
  assert.deepEqual([page.floor.ballot, page.said()], [null, "这条提名改过了，刚才的举手已经取消。要的话请重新开始。"]);

  await page.start();
  await page.hands({ 1: true });
  page.popups.answer = false;
  await page.tap("cancel");
  assert.equal(page.floor.ballot.state, "open");
  page.popups.answer = true;
  await page.tap("cancel");
  assert.deepEqual([page.floor.ballot, page.popups.confirm.length], [null, 2]);

  await page.start();
  page.click("delete-nomination");
  await page.pass(1100);
  assert.deepEqual([page.floor.ballot, page.lines()], [null, []]);

  await page.nominate(3, 5);
  await page.tap("open");
  await page.start();
  await page.hands({ 1: true });
  assert.match(page.votes("note"), /手机举手还没记入/);
  page.click("begin-night");
  await page.pass(3100);
  assert.deepEqual([page.floor.ballot, page.floor.open, page.panel(), page.lines()], [null, false, null, ["3→5:"]]);
  assert.equal(page.popups.confirm.length, 2, "入夜不多问");
});

test("第二天默认关着；刚天亮圆桌还没更新到今天时，等它更新了再开", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  page.click("begin-night");
  await page.pass(4100);
  assert.equal(page.floor.open, false);
  page.state.notes.ui.activeTab = "storyteller";
  page.render();
  page.click("begin-day");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  await page.pass(10);
  assert.match(page.panel(), /没有开放/);
  await page.tap("open");
  assert.match(page.panel(), /正在开放/);
  await page.pass(4100);
  assert.deepEqual([page.floor.open, page.floor.day], [true, page.current().phaseNumber]);
  assert.match(page.panel(), /已开放/);
  // 直接改到下一天，没有经过夜里
  page.current().phaseNumber += 1;
  page.render();
  await page.pass(4100);
  assert.match(page.panel(), /没有开放/);
  assert.equal(page.floor.open, false);
});

test("开始、锁定、记入的回答丢了：自己再说一遍，还是同一次；断网时可以改为手动记，连上以后收尾", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  page.server.lostFloor = "ballot";
  await page.start();
  page.server.lostFloor = "";
  await page.pass(3000);
  assert.equal(new Set(page.sent("ballot").map(({ id }) => id)).size, 1);
  await page.hands({ 1: true, 2: true });
  page.server.lostFloor = "lock";
  await page.tap("lock");
  page.server.lostFloor = "";
  await page.pass(3000);
  assert.match(page.panel(), /已锁定[\s\S]*记入 2 票/);
  page.server.offline = true;
  await page.tap("record");
  assert.deepEqual(page.lines(), ["3→5:1,2"]);
  assert.ok(page.floor.ballot, "没能告诉服务器");
  await page.pass(4000);
  page.server.offline = false;
  await page.pass(20000);
  assert.equal(page.floor.ballot, null);

  await page.nominate(2, 6);
  await page.start();
  await page.hands({ 1: true });
  page.server.offline = true;
  await page.pass(8000);
  assert.match(page.panel(), /连不上服务器/);
  await page.tap("local");
  await page.tap("pick", "7号");
  await page.tap("record", "记入 2 票");
  assert.deepEqual(page.lines(), ["3→5:1,2", "2→6:1,7"]);
  page.server.offline = false;
  await page.pass(20000);
  assert.equal(page.floor.ballot, null);
});

test("刷新页面：接着刚才那次，手动改过的还在；记入以后没来得及收尾的，不再拿出来问", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  await page.tap("pick", "6号");
  const reload = async () => {
    const { createVotes } = await page.load("rooms/host-votes.js");
    const server = page.server;
    const again = createVotes({
      call: async (name, body) => JSON.parse(await (await global.fetch("https://x.supabase.co/rest/v1/rpc/notes_" + name, { body: JSON.stringify(body) })).text()),
      write: async (name, action, payload) => JSON.parse(await (await global.fetch("https://x.supabase.co/rest/v1/rpc/notes_" + name, { body: JSON.stringify({ action, payload: { page: "p", turn: server.floorTurn + 1, ...payload } }) })).text()),
      isMissing: () => false, invitation: () => "0f8fad5b-d9cb-469f-a165-70867728950e", isActive: () => true, live: () => true, isOpen: () => true,
      seats: () => server.seats, isOutdated: () => false, lost: () => false, sync() {},
    }, page.current().id);
    again.synced();
    await settle();
    return again;
  };
  const first = await reload();
  assert.deepEqual([page.chips()[1], page.chips()[6], page.count()], ["+举手", "+手动 · 计票", 2]);
  await page.tap("lock");
  page.server.offline = true;
  await page.tap("record");
  assert.deepEqual(page.lines(), ["3→5:1,6"]);
  first.stop();
  page.server.offline = false;
  const second = await reload();
  assert.equal(page.floor.ballot, null);
  assert.doesNotMatch(page.panel(), /记入/);
  second.stop();
});

test("另一个标签页刚改过这份笔记：不写进对局，请他刷新", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 3, 5);
  page.storage.setItem("botc-game-notes-v3:account:11111111-1111-4111-8111-111111111111", "saved by the other tab");
  await page.tap("take");
  assert.match(page.said(), /另一个页面改过这份笔记，本页不是最新的。请刷新页面/);
  assert.deepEqual([page.lines(), page.sent("answer")], [[], []]);
});

test("同步换到别的页面：入口收起来，不再写", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 3, 5);
  page.floor.page = "tab-2";
  await page.tap("decline");
  assert.equal(page.panel(), "");
  const { length } = page.server.floors;
  await page.pass(9000);
  assert.equal(page.server.floors.length, length);
});

test("私密信息收起来时照常能用；整局藏起来时没有；面板里没有角色和醉毒，每桌的说法一样", async (t) => {
  const show = async (seats, privacy) => {
    const page = await openDay(t, { seats });
    if (privacy) page.current().storyteller.privacyMode = true;
    await page.nominate(3, 5);
    await page.tap("open");
    await page.call("c1", 1, 2);
    await page.start();
    await page.hands({ 1: true, 2: false });
    const [panel, note] = [page.panel(), page.votes("note")];
    await page.tap("lock");
    const text = (panel + note + page.panel()).replace(/data-(player|call|nomination|focus-key)="[^"]*"/g, "");
    page.state.notes.ui.hiddenGame = page.current().id;
    page.render();
    assert.equal(page.panel(), null);
    return text;
  };
  const usual = await show({});
  assert.doesNotMatch(usual, /厨师|中毒|醉酒|管家|窃贼/);
  assert.equal(await show({ 1: { trueRole: "管家", condition: "poisoned" }, 2: { trueRole: "投毒者" }, 5: { trueRole: "小恶魔", condition: "drunk" } }), usual);
  assert.equal(await show({}, true), usual);
});

// ---------------------------------------------------------------------------------------------------
// 说书人端：同时在路上的请求、别的页面

test("正在看的时候点了锁定：不等那一次，晚回来的旧样子不用", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  let free;
  page.server.slowFloor = (action) => (action === "list" ? new Promise((resolve) => { free = resolve; }) : null);
  await page.pass(1100);
  assert.ok(free, "一次轮询还在路上");
  await page.tap("lock");
  assert.match(page.panel(), /已锁定/);
  const { ballot } = page.floor;
  page.server.answers["floor:list"] = { body: { day: 1, open: false, calls: [], ballot: { ...ballot, state: "open", hands: [] } } };
  page.server.slowFloor = null;
  free();
  await settle();
  assert.match(page.panel(), /已锁定[\s\S]*记入 1 票/);
  assert.equal(page.sent("lock").length, 1);
});

test("上一次还没结束：说清楚，不顶掉它，接着用它", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.nominate(2, 6);
  const other = page.nominations()[0];
  page.floor.ballot = { id: "other", day: 1, nomination: other.id, target: page.idOf(5), exile: false, state: "open", hands: [{ player: page.idOf(1), up: true }] };
  await page.start(1);
  assert.match(page.said(), /上一次举手还没有结束/);
  assert.match(page.panel(), /手机举手：3号 → 5号 戊/);
  await page.tap("lock");
  assert.equal(page.floor.ballot.state, "locked");
  await page.tap("record");
  assert.deepEqual(page.lines(), ["3→5:1", "2→6:"]);
});

test("说书人移动了座位：待确认的提名和举手跟着人走，记下的是现在的号码", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 1, 2);
  const { swapSeats } = await page.load("notes/notes-game-actions.js");
  swapSeats(page.current(), 2, 6);
  page.render();
  await page.pass(2100);
  assert.match(page.panel(), /1号 甲 → 6号 乙/);
  await page.tap("take");
  assert.deepEqual(page.lines(), ["1→6:"]);
  await page.start();
  await page.hands({ 6: true, 3: true });
  await page.tap("lock");
  swapSeats(page.current(), 6, 7);
  page.render();
  await page.pass(1100);
  await page.tap("record");
  assert.deepEqual(page.lines(), ["1→7:3,7"]);
});

// ---------------------------------------------------------------------------------------------------
// 玩家手机

const players = [["甲"], ["乙"], ["丙", { dead: true, vote: true }], ["丁", { dead: true, vote: false }], ["戊"]].map(([name, more], index) => ({ seat: index + 1, name, dead: false, vote: false, ...more }));
const table = { day: true, number: 1, highest: 0, threshold: 2, end: 0, left: 0, players };
const OPEN = { open: true, marks: { by: [], of: [], travellers: [] } };
const BALLOT = { id: "b1", from: 1, to: 5, exile: false, state: "open" };

/** 坐在 number 号的手机。room.floor 是服务器会说的 floor，测试直接改；hand、nominate、withdraw 照服务器的规则改它。 */
async function openPhone(t, number = 2, floor = { open: false }) {
  const mine = { claim: "claim-" + number, seat: number, name: players[number - 1].name, team: false, mark: "m", memo: "" };
  const say = (more = {}) => () => ({ board: table, mine, ...more });
  let ahead = 0; // 每次按之前都隔了一会儿
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + ahead);
  const page = await phone.openRoom(t, { stored: phone.saved, letters: true, setup: { ready: false }, votes: floor });
  const { room } = page;
  const press = (name, wait = 1000) => {
    ahead += wait;
    return page.press(name);
  };
  const act = (run) => ({ payload }) => {
    const refused = run(payload, room.floor);
    return { board: table, mine, ...(refused ? { floor: { ...structuredClone(room.floor), refused } } : {}) };
  };
  Object.assign(room.answers, {
    state: say(),
    hand: act(({ ballot, up, version }, seen) => {
      if (seen.ballot?.id !== ballot || seen.ballot.state !== "open") return "late";
      if (seen.ballot.version === version) Object.assign(seen.ballot, { up, version: version + Number(seen.ballot.up !== up) });
      else if (seen.ballot.version !== version + 1 || seen.ballot.up !== up) return "stale";
    }),
    nominate: act(({ id, seat }, seen) => {
      if (seen.call?.id === id) return;
      if (!seen.open) return "closed";
      if (seen.call?.state === "pending") return "pending";
      seen.call = { id, to: seat, state: "pending" };
    }),
    withdraw: act(({ id }, seen) => {
      if (seen.call?.id !== id || seen.call.state !== "pending") return "late";
      seen.call.state = "withdrawn";
    }),
  });
  await page.tick();
  const text = (name) => (page.data("votes-" + name).hidden ? "" : page.data("votes-" + name).textContent);
  return {
    ...page, say, press,
    shown: () => !page.data("votes").hidden,
    title: () => text("title"), note: () => text("note"), hand: () => text("hand"),
    canNominate: () => !page.data("votes-pick").hidden,
    options: () => page.data("votes-select").options.map((option) => option.text),
    choose(value) {
      page.data("votes-select").value = String(value);
      page.data("votes-select").onchange();
    },
    raise: () => press("votes-hand"),
    sent: (action) => room.calls.filter((call) => call.action === action).map(({ payload }) => payload),
    /** 现在画着的全部，不含随机编号。 */
    screen: () => JSON.stringify([page.data("votes").hidden, text("title"), text("hand"), text("note"), page.data("votes-select").options.map((option) => option.text), page.table.innerHTML]),
  };
}

test("手机：没开放时什么也没有；没坐下的人看得到圆桌上「举手中」，没有按钮，也不写几个人举了", async (t) => {
  const page = await openPhone(t);
  assert.equal(page.shown(), false);
  page.room.answers.state = () => ({ board: table });
  page.room.floor = { ...OPEN, ballot: BALLOT };
  await page.tick();
  assert.equal(page.shown(), false);
  assert.match(page.table.innerHTML, /1 → 5 号 · 举手中/);
});

test("手机：数据库没有这个功能时没有入口，新函数只试一次，别的照常", async (t) => {
  const page = await phone.openRoom(t, { stored: phone.saved, letters: true, answers: { state: { mine: phone.seat(1) } } });
  for (let index = 0; index < 4; index += 1) await page.tick();
  assert.deepEqual([page.room.plays, page.data("votes").hidden, page.badge()], [1, true, "1 号 甲"]);
});

test("手机提名：选人、送出、等说书人确认；可以收回；采用、没采用都写明；今天提过的只提醒", async (t) => {
  const page = await openPhone(t, 2, { open: true, marks: { by: [2], of: [5], travellers: [1] } });
  assert.deepEqual([page.title(), page.canNominate()], ["", true]);
  assert.deepEqual(page.options(), ["手机提名：选人", "1 号 甲（旅行者，发起流放）", "2 号 乙（你自己）", "3 号 丙", "4 号 丁", "5 号 戊（今天已被提名过）"]);
  assert.match(page.note(), /你今天已经提名过/);
  assert.equal(page.data("votes-send").disabled, true);
  page.choose(1);
  assert.deepEqual([page.data("votes-send").textContent, page.note()], ["发起流放", ""]);
  page.choose(3);
  await page.press("votes-send");
  assert.deepEqual(page.sent("nominate").map(({ seat, name, day, layout }) => [seat, name, day, layout]), [[3, "丙", 1, 1]]);
  assert.deepEqual([page.title(), page.note(), page.canNominate()], ["你提名了 3 号 丙", "等说书人确认，确认了才算。", false]);
  page.room.floor.open = false;
  await page.tick();
  assert.equal(page.title(), "你提名了 3 号 丙", "说书人停止以后还能收回");
  page.room.floor.open = true;
  await page.press("votes-withdraw");
  assert.deepEqual([page.room.floor.call.state, page.canNominate()], ["withdrawn", true]);
  page.choose(3);
  await page.press("votes-send");
  assert.equal(new Set(page.sent("nominate").map(({ id }) => id)).size, 2);
  page.room.floor.call.state = "declined";
  await page.tick();
  assert.match(page.note(), /说书人没有采用上一次提名（3 号 丙），可以重新提/);
  page.room.floor.call.state = "taken";
  await page.tick();
  assert.match(page.note(), /说书人已记下：3 号 丙/);
});

test("按钮原地换了：连点的第二下不会收回提名，正要按「提名」时冒出来的举手不会被按到", async (t) => {
  const page = await openPhone(t, 2, structuredClone(OPEN));
  page.choose(3);
  await page.press("votes-send");
  await page.press("votes-withdraw", 0);
  assert.equal(page.room.floor.call.state, "pending");
  page.room.floor.ballot = { ...BALLOT, up: false, version: 0 };
  await page.tick();
  await page.press("votes-hand", 0);
  assert.deepEqual([page.sent("hand"), page.hand()], [[], "举手"]);
  await page.raise();
  assert.equal(page.room.floor.ballot.up, true);
});

test("手机提名没等到回答：再按一次还是同一条；其实送到了的，下次看到就好了；被拒绝的写明原因", async (t) => {
  const page = await openPhone(t, 2, structuredClone(OPEN));
  page.choose(3);
  page.room.online = false;
  await page.press("votes-send");
  assert.match(page.note(), /没有确认送到，请再按一次；不会重复/);
  await page.press("votes-send");
  assert.equal(new Set(page.sent("nominate").map(({ id }) => id)).size, 1);
  page.room.online = true;
  page.room.floor.call = { id: page.sent("nominate")[0].id, to: 3, state: "pending" };
  await page.tick();
  assert.deepEqual([page.title(), page.note()], ["你提名了 3 号 丙", "等说书人确认，确认了才算。"]);
  page.room.floor.call = undefined;
  await page.tick();
  page.choose(5);
  page.room.floor.open = false;
  await page.press("votes-send");
  assert.match(page.note(), /说书人已经停止手机提名/);
});

test("举手：按下去马上显示，送到了再写明；放下；锁定后写明算的是什么；正在举手时看得勤", async (t) => {
  const page = await openPhone(t, 2, { ...OPEN, ballot: { ...BALLOT, up: false, version: 0 } });
  assert.deepEqual([page.title(), page.hand(), page.note(), page.canNominate()], ["1 号 甲 提名 5 号 戊", "举手", "你没有举手。", false]);
  assert.ok(page.delays().includes(1000));
  let free;
  const answer = page.room.answers.hand;
  page.room.answers.hand = (body) => new Promise((resolve) => { free = () => resolve(answer(body)); });
  await page.raise();
  assert.deepEqual([page.hand(), page.note()], ["放下手", "举手正在送出…"]);
  free();
  await page.settle();
  assert.deepEqual([page.room.floor.ballot.up, page.note()], [true, "你举着手，锁定之前可以放下。"]);
  page.room.answers.hand = answer;
  await page.raise();
  assert.deepEqual([page.room.floor.ballot.up, page.hand()], [false, "举手"]);
  await page.raise();
  page.room.floor.ballot.state = "locked";
  await page.tick();
  assert.deepEqual([page.note(), page.data("votes-hand").disabled], ["已锁定：你举了手。", true]);
  assert.ok(page.delays().includes(2000));
  page.room.floor = structuredClone(OPEN);
  await page.tick();
  assert.deepEqual([page.title(), page.canNominate()], ["", true]);
});

test("连按几下只算最后的样子；断网时一直试；没赶上锁定的写明请当面说", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  const answer = page.room.answers.hand;
  const waiting = [];
  page.room.answers.hand = (body) => new Promise((resolve) => waiting.push(() => resolve(answer(body))));
  await page.raise();
  await page.raise();
  await page.raise();
  await page.raise();
  assert.equal(page.sent("hand").length, 1, "同时只送一次");
  page.room.answers.hand = answer;
  waiting.shift()();
  await page.settle();
  const flush = async () => {
    const [id, { callback }] = [...page.polls].find(([, { ms }]) => ms === 0) || [];
    if (!id) return;
    page.polls.delete(id);
    callback();
    await page.settle();
  };
  await flush();
  assert.deepEqual([page.room.floor.ballot.up, page.hand(), page.note()], [false, "举手", "你没有举手。"]);

  page.room.online = false;
  await page.raise();
  assert.deepEqual([page.hand(), page.note()], ["放下手", "举手正在送出…"]);
  page.room.online = true;
  page.room.floor.ballot.state = "locked";
  await page.tick();
  assert.match(page.note(), /没赶上说书人锁定，刚才那一下没有算进去。请当面告诉他/);
  assert.equal(page.hand(), "举手");
});

test("回答丢了再送一次不算两次；另一个标签页刚改过时以看到的为准；在路上的旧轮询不会把手放下", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  // 收到了，但回答没回来
  Object.assign(page.room.floor.ballot, { up: true, version: 1 });
  await page.raise();
  assert.deepEqual([page.room.floor.ballot.version, page.hand(), page.note()], [1, "放下手", "你举着手，锁定之前可以放下。"]);
  // 另一个标签页放下又举起
  Object.assign(page.room.floor.ballot, { up: true, version: 3 });
  await page.raise();
  assert.deepEqual([page.room.floor.ballot.up, page.hand()], [true, "放下手"]);
  assert.match(page.note(), /在另一个页面上改过/);

  // 轮询先出发，举手后出发、先回来
  let free;
  page.room.answers.state = () => new Promise((resolve) => { free = () => resolve({ board: table, mine: { claim: "claim-2", seat: 2, name: "乙", mark: "m", memo: "" }, floor: { open: false, ballot: { ...BALLOT, up: true, version: 3 } } }); });
  await page.tick();
  await page.raise();
  assert.equal(page.hand(), "举手");
  page.room.answers.state = page.say();
  free();
  await page.settle();
  assert.equal(page.hand(), "举手", "旧的回答不用");
});

test("死人：写明会用掉死人票，已经用过的提醒先问，都不拦；流放不提死人票", async (t) => {
  const note = async (number, ballot) => (await openPhone(t, number, { open: false, ballot: { ...BALLOT, ...ballot, up: false, version: 0 } })).note();
  assert.equal(await note(3), "你没有举手。你已死亡，举手会用掉死人票。");
  assert.equal(await note(4), "你没有举手。你的死人票已经用过了，先问说书人。");
  assert.equal(await note(4, { exile: true }), "你没有举手。");
  const exile = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, exile: true, up: false, version: 0 } });
  assert.deepEqual([exile.title(), exile.hand()], ["流放 5 号 戊（1 号 甲 发起）", "举手支持流放"]);
});

test("换了座位或退出：上一个座位的手和提名不留下；说书人关了房间就收起来", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  page.room.online = false;
  await page.raise();
  page.room.online = true;
  page.room.answers.state = () => ({ board: table, mine: { claim: "claim-3", seat: 5, name: "戊", mark: "m", memo: "" } });
  await page.tick();
  assert.deepEqual([page.hand(), page.note()], ["举手", "你没有举手。"]);
  page.room.gone = true;
  await page.tick(); // 上一个座位没送到的那次，已经不用送了
  await page.tick();
  assert.deepEqual([page.shown(), page.sent("hand").length], [false, 1]);
});

test("每个活着的座位看到的一样：手机不知道谁的角色会影响投票，回答里也没有别人的手", async (t) => {
  const floor = { ...OPEN, ballot: { ...BALLOT, up: false, version: 0 } };
  const screens = [];
  for (const number of [1, 2, 5]) screens.push((await openPhone(t, number, structuredClone(floor))).screen());
  assert.equal(new Set(screens).size, 1);
  assert.doesNotMatch(screens[0], /管家|主人|中毒|醉酒|票数/);
});

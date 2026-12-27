// 手机提名和举手：玩家在手机上提名、举手，说书人确认、核对过才写进对局；不替他裁决，断网、重复、撤销都不会记错或记两次。
// 服务器是假的，真正的数据库规则由 scripts/check-room-votes.mjs 检查；真浏览器里的样子由 check-room-votes-live.mjs 走一遍。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openHost, settle } = require("./fixtures/room-host");
const phone = require("./fixtures/room-guest");

const plain = (id, name, type) => ({ id, name, type, ability: "", abilityData: {} });
const roles = [plain("r004", "厨师", "townsfolk"), plain("r011", "投毒者", "minion"), plain("r021", "小恶魔", "demon"), plain("r050", "管家", "outsider"), plain("r060", "窃贼", "traveller")];
// ROOM_LIVE=1：数据库有通知时，同样的事再走一遍，见 room-votes-live.test.js。
const LIVE = Boolean(process.env.ROOM_LIVE);
const NAMES = ["甲", "乙", "丙", "丁", "戊", "己", "庚"];
// 手机上举手那一块写的。数据库没有「大家都看得到」这个功能时，不提谁看得到。
const PRIVATE = "只有说书人看得到谁举了手。";
const DOWN = "你没有举手。" + (LIVE ? PRIVATE : "");
const UP = "你举着手，锁定之前可以放下。" + (LIVE ? PRIVATE : "");

/** 第一天白天，停在「时间线」上，七个人里 claimed 几号有手机。 */
async function openDay(t, { claimed = [1, 2, 3], seats = {}, ...options } = {}) {
  const page = await openHost(t, { letters: true, tells: true, votes: true, live: LIVE, rings: LIVE, roles, phase: { phaseType: "day", phaseNumber: 1 },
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
      page.wait(1000);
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
    /** 举手的时候，等到下一次看：没有通知时一秒，有通知时五秒核对一次。 */
    nextLook: () => page.pass(LIVE ? 5100 : 1100),
    /** 每一格：{ 几号: 写着什么 }，算一票的前面加 +。 */
    chips: () => Object.fromEntries([...page.votes().matchAll(/aria-pressed="(\w+)"[\s\S]*?<b>(\d+)号( 亡)?<\/b><small>([^<]*)</g)].map(([, up, seat, dead, text]) =>
      [seat, (up === "true" ? "+" : "") + (dead ? "亡 " : "") + text])),
    order: () => [...page.votes().matchAll(/<b>(\d+)号/g)].map(([, seat]) => Number(seat)),
    fill(field, value, id = self.nominations().at(-1).id, day = 1) {
      change({ "data-nomination-field": field, "data-nomination-id": id }, { dataset: { dayNumber: String(day), nominationId: id, nominationField: field }, value: String(value) });
    },
    /** 在提名那一条里手动勾一个人的票。 */
    tick(seat, id = self.nominations().at(-1).id) {
      change({ "data-voter-seat": seat }, { dataset: { dayNumber: "1", nominationId: id, voterSeat: String(seat) }, type: "checkbox", checked: true });
    },
    async nominate(from, to, day = 1) {
      page.actions.handleNotesAction(page.buttons().find((item) => item.dataset.notesAction === "add-nomination" && item.dataset.dayNumber === String(day)));
      const { id } = self.nominations(day).at(-1);
      self.fill("nominatorSeat", from, id, day);
      self.fill("nomineeSeat", to, id, day);
      await settle();
      return id;
    },
    /** 换到另一个阶段，和页面上面的阶段切换一样。 */
    async go(type, number) {
      (await page.load("notes/notes-game-actions.js")).setGamePhase(page.current(), type, number);
      page.render();
      await page.pass(3000);
    },
    async start(index = self.nominations().length - 1, day = 1) {
      const { id } = self.nominations(day).at(index);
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

/** 同一局在另一个页面上接着用：刷新过的（这个标签页里记着的还在），或者 fresh：另一个标签页、另一台设备。 */
async function otherPage(page, { fresh = false } = {}) {
  if (fresh) page.session.clear();
  const { createVotes } = await page.load("rooms/host-votes.js");
  const { server } = page;
  const ask = async (name, body) => (await global.fetch("https://x.supabase.co/rest/v1/rpc/notes_" + name, { body: JSON.stringify(body) })).json();
  const again = createVotes({
    page: "p", call: ask, write: (name, action, payload) => ask(name, { action, payload: { page: "p", turn: server.floorTurn + 1, ...payload } }),
    isMissing: () => false, invitation: () => "0f8fad5b-d9cb-469f-a165-70867728950e", isActive: () => true, live: () => true, isHere: () => true, isOpen: () => true,
    seats: () => server.seats, isOutdated: () => false, isPushed: () => false, unheard() {}, hands: () => null, lost: () => false, sync() {},
  }, page.current().id);
  again.reopened(page.storage.getItem(page.pageKey)); // 和 host.js 接手时一样：告诉它之前是哪个页面，再记成自己
  page.storage.setItem(page.pageKey, "p");
  again.synced();
  await settle();
  return again;
}
const textOf = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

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
  await page.force("record", { plan: "6,1|" });
  assert.deepEqual(page.lines(), ["3→5:"], "没锁定不能记入，对局一个字也没变");
  await page.tap("lock");
  assert.equal(page.floor.ballot.state, "locked");
  assert.match(page.panel(), /已锁定[\s\S]*记入 2 票/);
  await page.tap("pick", "3号");
  await page.tap("record", "记入 3 票");
  assert.equal(page.said(), "已记入 3 票。");
  await page.force("record");
  assert.deepEqual([page.lines(), page.floor.ballot], [["3→5:1,3,6"], null]);
  assert.match(page.row(), /手机举手/);
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /is-voting/);
  page.click("undo");
  assert.deepEqual(page.lines(), ["3→5:"], "一步撤销");
  page.tapMore("redo");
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
  assert.deepEqual(page.chips(), { 6: "没用手机", 7: "没用手机", 1: "+亡 举手", 2: "亡 举手 · 票已用", 3: "+举手", 4: "+原来有票", 5: "没用手机" });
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

test("流放举手的时候移除这名旅行者：页面照常画，举手取消并写明", async (t) => {
  const page = await openDay(t);
  Object.assign(page.current().players[6], { isTraveller: true, trueRole: "窃贼" });
  await page.nominate(3, 7);
  await page.start();
  await page.hands({ 1: true });
  const { handleRoomAction } = await page.load("notes/notes-room-actions.js");
  handleRoomAction("remove-traveller", { dataset: { playerId: page.idOf(7) } }, page.current());
  assert.equal(page.current().players.length, 6);
  await page.pass(3000);
  assert.deepEqual([page.floor.ballot, page.said()], [null, "这条提名改过了，刚才的举手已经取消。要的话请重新开始。"]);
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

test("第一条手机提名到了，「+ 记一条」移开：正要按它的那一下不会落在这里", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  page.floor.calls.push({ id: "c1", player: page.idOf(1), target: page.idOf(6) });
  await page.pass(2100);
  await page.tap("close", "", 100);
  assert.equal(page.floor.open, true, "刚移开，不算");
  await page.tap("close");
  assert.equal(page.floor.open, false);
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
  (await page.load("notes/notes-game-actions.js")).setGamePhase(page.current(), "day", page.current().phaseNumber + 1);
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

test("开始的回答丢了，别的页面接手后取消，这边又接回来：不再开始，写明已经结束，也不会不停地问", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  page.server.lostFloor = "ballot";
  await page.start();
  page.server.lostFloor = "";
  page.floor.ended.push(page.floor.ballot.id);
  page.floor.ballot = null;
  await page.pass(4000);
  assert.deepEqual([page.sent("ballot").length, page.floor.ballot, page.said()], [2, null, "这次举手已经在别处结束了。"]);
  assert.match(page.row(), /votes-start/, "可以重新开始");
  // 那边取消以后又开始了一次：接着用那一次，说的也是那一次
  page.server.lostFloor = "ballot";
  await page.start();
  page.server.lostFloor = "";
  page.floor.ended.push(page.floor.ballot.id);
  page.floor.ballot.id = "another";
  await page.pass(4000);
  assert.match(page.panel(), /正在举手/);
  assert.match(page.said(), /这次举手是在别的页面上开始的/);
  await page.tap("cancel");
  assert.equal(page.floor.ballot, null);

  // 不管是什么原因，没做成又没说为什么：隔一会儿再问，不会一直发
  let asked = 0;
  page.server.slowFloor = async () => { if ((asked += 1) > 50) throw new Error("停不下来"); };
  page.server.answers["floor:ballot"] = { body: { day: 1, open: false, calls: [], ballot: null } };
  await page.start();
  await page.tap("pick", "6号");
  assert.equal(asked, 1, "这中间点了别的，也不提前再问");
  for (let index = 0; index < 5; index += 1) await page.pass(1000);
  assert.ok(asked >= 2 && asked <= 6, "五秒里问了 " + asked + " 次，最多一秒一次");
  delete page.server.answers["floor:ballot"];
  await page.pass(4000);
  assert.equal(page.floor.ballot?.state, "open");
});

test("改为手动记以后又连上：手机马上锁定，票数照他核对的，不在眼前变；手机上最后不一样的写出来", async (t) => {
  const used = { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "demon" }, ghostVoteUsed: true, ghostVoteSource: "manual" };
  const page = await openDay(t, { seats: { 6: used } });
  await page.nominate(3, 5);
  page.tick(3);
  await page.start();
  await page.hands({ 1: true, 2: true, 4: false, 5: false });
  page.server.offline = true;
  await page.pass(8000);
  await page.tap("local");
  await page.tap("pick", "7号");
  const before = [page.count(), page.chips()];
  assert.equal(before[0], 4);
  // 他核对的时候手机还能改：2 号放下，4 号举起，6 号的死人票用过了也举起，7 号没有举，1 号的手机退出了。3 号原来就有票，5 号没变，不用写
  await page.hands({ 2: false, 3: true, 4: true, 6: true, 7: false });
  page.floor.ballot.hands.splice(0, 1); // 锁定时没有 1 号，票还照说书人看到的
  page.server.offline = false;
  await page.pass(10000);
  assert.equal(page.floor.ballot.state, "locked", "连上以后手机不能再改");
  assert.deepEqual([page.count(), page.chips()], before);
  assert.match(textOf(page.panel()), /手动记 · 4 票/);
  assert.match(textOf(page.panel()), /手机上最后和这里不一样：6号举手，2号没举，4号举手。票没有跟着变，要改请点座位。/);
  const reloaded = await otherPage(page);
  assert.deepEqual([page.count(), page.chips()], before, "刷新以后也不变");
  assert.match(textOf(page.panel()), /手动记 · 4 票[\s\S]*2号没举，4号举手/);
  await page.tap("pick", "4号");
  assert.doesNotMatch(textOf(page.panel()), /4号举手/, "他点过的就是他决定的");
  await page.tap("record", "记入 5 票");
  reloaded.stop();
  assert.deepEqual([page.lines(), page.floor.ballot], [["3→5:1,2,3,4,7"], null]);
});

test("还没开始就断网、改为手动记：连上以后不会再到手机上开始一次", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  page.server.offline = true;
  await page.start();
  await page.pass(8000);
  await page.tap("local");
  await page.tap("pick", "1号");
  const asked = page.sent("ballot").length;
  page.server.offline = false;
  await page.pass(10000);
  assert.deepEqual([page.sent("ballot").length, page.floor.ballot, page.count()], [asked, null, 1]);
  await page.tap("record", "记入 1 票");
  await page.pass(4000);
  assert.deepEqual([page.lines(), page.floor.ballot], [["3→5:1"], null]);
});

test("刷新页面：接着刚才那次，手动改过的还在；记入以后没来得及收尾的，不再拿出来问", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  await page.tap("pick", "6号");
  const before = await otherPage(page);
  assert.deepEqual([page.chips()[1], page.chips()[6], page.count(), page.said()], ["+举手", "+手动 · 计票", 2, ""]);
  before.stop();
  const first = await otherPage(page);
  assert.deepEqual([page.chips()[6], page.said()], ["+手动 · 计票", ""], "一直是这个标签页，刷新几次都不用再核对");
  await page.tap("lock");
  page.server.offline = true;
  await page.tap("record");
  assert.deepEqual(page.lines(), ["3→5:1,6"]);
  first.stop();
  page.server.offline = false;
  const second = await otherPage(page);
  assert.equal(page.floor.ballot, null);
  assert.doesNotMatch(page.panel(), /记入/);
  second.stop();
});

test("两个标签页来回换：回到原来那一页，手动点过的还在，也写明别的页面上点过的要再核对", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  await page.tap("pick", "6号");
  const other = page.otherTab();
  other.hold();
  await page.pass(4100);
  assert.equal(page.panel(), "", "别的页面在用");
  other.leave();
  await page.pass(12000);
  assert.deepEqual([page.chips()[1], page.chips()[6]], ["+举手", "+手动 · 计票"]);
  assert.equal(page.said(), "这次举手中途换到过别的页面，那边手动点过的座位请再核对一次。");
  // 说过一次就好：这一页刷新以后不再说
  const reloaded = await otherPage(page);
  assert.deepEqual([page.chips()[6], page.said()], ["+手动 · 计票", ""]);
  reloaded.stop();
});

test("离开这一局再回来，中间没有别的页面用过：接着刚才那次，不用再核对", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.tap("pick", "6号");
  const mine = page.current();
  page.state.notes.games.push({ ...structuredClone(mine), id: "game-other" });
  page.state.notes.activeGameId = "game-other";
  page.render();
  await page.pass(6000);
  const { length } = page.server.floors;
  page.state.notes.activeGameId = mine.id;
  page.state.notes.ui.activeTab = "storyteller";
  page.render();
  await page.press();
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  await page.pass(6000);
  assert.ok(page.server.floors.length > length);
  assert.deepEqual([page.chips()[6], page.said()], ["+手动 · 计票", ""]);
});

test("两个标签页来回换：手机提名开没开放，以别的页面最后说的为准", async (t) => {
  const page = await openDay(t);
  const other = page.otherTab();
  const away = async (open) => {
    other.hold();
    await page.pass(4100);
    Object.assign(page.floor, { day: 1, open });
    other.leave();
    await page.pass(12000);
    return [page.floor.open, /已开放/.test(page.panel())];
  };
  await page.tap("open");
  assert.deepEqual(await away(false), [false, false], "那边停止了，回来不会自己又开放");
  assert.deepEqual(await away(true), [true, true], "那边开放了，回来就是开放的");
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
  await page.nextLook();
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
// 说书人端：已经记着的票、别的日子、别的对局

test("对局里已经记着票，换到读不到手动记录的标签页或设备：没用手机的照旧算着，记入后会变成什么写在上面", async (t) => {
  const page = await openDay(t);
  await page.nominate(1, 5);
  for (const seat of [3, 4, 6, 7]) page.tick(seat);
  await page.start();
  await page.hands({ 1: true });
  assert.equal(page.count(), 5);
  const other = await otherPage(page, { fresh: true });
  assert.equal(page.count(), 5, "另一个标签页");
  assert.match(page.said(), /别的页面上开始的，那边手动点过的座位请再核对/);
  assert.match(textOf(page.panel()), /对局里已经记着 4 票：3号、4号、6号、7号。记入后变成 5 票：加上 1号。/);
  assert.match(textOf(page.panel()), / 2号、5号要看桌上/, "已经记着的不用再点");
  // 3 号的手机这时才收到，他没有举：以手机为准，但要看得到他原来那一票没了
  await page.hands({ 3: false });
  assert.deepEqual([page.chips()[3], page.chips()[4], page.count()], ["没举 · 原来有票", "+原来有票", 4]);
  assert.match(textOf(page.panel()), /记入后变成 4 票：去掉 3号，加上 1号。/);
  assert.match(page.panel(), /class="room-votes-warn">对局里已经记着/);
  await page.tap("lock");
  await page.tap("record", "记入 4 票");
  assert.deepEqual(page.lines(), ["1→5:1,4,6,7"]);
  other.stop();
});

test("断网时记入、没等连上就关掉标签页：新的标签页里再记一次，也不会少", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true, 2: true });
  await page.tap("pick", "6号");
  await page.tap("pick", "7号");
  await page.tap("lock");
  page.server.offline = true;
  await page.tap("record", "记入 4 票");
  assert.deepEqual(page.lines(), ["3→5:1,2,6,7"]);
  page.server.offline = false;
  const other = await otherPage(page, { fresh: true });
  assert.match(textOf(page.panel()), /已锁定 · 4 票[\s\S]*对局里已经记着 4 票：1号、2号、6号、7号。记入后不变。/);
  await page.tap("record", "记入 4 票");
  assert.deepEqual(page.lines(), ["3→5:1,2,6,7"]);
  other.stop();
});

test("同一条提名重新举手：用手机的以这次为准，没用手机的沿用；说书人点过的还是优先；死人票用在这一条上的不算用过", async (t) => {
  const page = await openDay(t, { seats: { 3: { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "demon" } } } });
  await page.nominate(1, 5);
  await page.start();
  await page.hands({ 1: true, 2: true, 3: true });
  await page.tap("pick", "6号");
  await page.tap("lock");
  await page.tap("record");
  assert.deepEqual([page.lines(), page.player(3).ghostVoteUsed], [["1→5:1,2,3,6"], true]);
  await page.start();
  await page.hands({ 1: false, 2: true, 3: true });
  assert.deepEqual(page.chips(), { 6: "+原来有票", 7: "没用手机", 1: "没举 · 原来有票", 2: "+举手", 3: "+亡 举手", 4: "没用手机", 5: "没用手机" });
  await page.tap("pick", "6号");
  assert.equal(page.chips()[6], "手动 · 不计");
  assert.match(textOf(page.panel()), /记入后变成 2 票：去掉 1号、6号。/);
  await page.tap("lock");
  await page.tap("record", "记入 2 票");
  assert.deepEqual(page.lines(), ["1→5:2,3"]);
});

test("按下「记入」时票和画着的不一样了：不记，请他再核对", async (t) => {
  const page = await openDay(t);
  await page.nominate(1, 5);
  await page.start();
  await page.hands({ 1: true, 2: true });
  await page.tap("lock");
  await page.force("record", { plan: "1|" });
  assert.deepEqual([page.lines(), page.said()], [["1→5:"], "票刚刚变过，没有记。请核对后再按一次。"]);
  await page.tap("record", "记入 2 票");
  assert.deepEqual(page.lines(), ["1→5:1,2"]);
});

test("回看以前的白天：今天等确认的提名不会记到那一天，举手不取消，手机提名也不停；写明要回来", async (t) => {
  const page = await openDay(t, { phase: { phaseType: "day", phaseNumber: 2 } });
  await page.tap("open");
  await page.call("c1", 1, 6);
  await page.go("day", 1);
  assert.doesNotMatch(page.panel(), /votes-take|votes-open|votes-close/);
  assert.match(textOf(page.panel()), /第 2 天：1 条手机提名待确认。请回到那一天处理。/);
  await page.force("take", { call: "c1" });
  assert.deepEqual([page.nominations(1).length, page.floor.answered, page.floor.open], [0, [], true]);
  await page.go("day", 2);
  assert.match(page.panel(), /1号 甲 → 6号 己/);
  await page.tap("take");
  assert.deepEqual([page.lines(1), page.lines(2)], [[], ["1→6:"]]);
});

test("断网过了一夜：昨天没确认的提名不在今天出现，也记不进来", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 1, 5);
  page.server.offline = true;
  page.click("begin-night");
  await page.pass(3000);
  await page.go("day", 2);
  assert.doesNotMatch(page.panel() || "", /votes-take/);
  assert.equal(page.votes("note") || "", "");
  await page.force("take", { call: "c1" });
  assert.deepEqual([page.nominations(1).length, page.nominations(2).length, page.sent("answer")], [0, 0, []]);
});

test("举手的时候回看别的阶段再回来：没有取消；真的入夜才取消，第二天写明", async (t) => {
  const page = await openDay(t, { phase: { phaseType: "day", phaseNumber: 2 } });
  await page.tap("open");
  await page.nominate(3, 5, 2);
  await page.start(-1, 2);
  await page.hands({ 1: true });
  for (const [type, number] of [["night", 2], ["day", 1]]) {
    await page.go(type, number);
    assert.deepEqual([page.floor.ballot?.state, page.floor.open], ["open", true], type + number);
  }
  assert.match(textOf(page.panel()), /第 2 天：手机举手还没记入。请回到那一天处理。/);
  assert.doesNotMatch(page.panel(), /votes-lock|votes-cancel/);
  await page.force("cancel");
  await page.go("day", 2);
  assert.deepEqual([page.chips()[1], page.floor.ballot.state], ["+举手", "open"]);
  await page.go("night", 3);
  assert.deepEqual([page.floor.ballot, page.floor.open], [null, false]);
  await page.go("day", 3);
  assert.equal(page.said(), "第 2 天没记入的手机举手已经取消。");
  await page.go("night", 4);
  await page.go("day", 4);
  assert.equal(page.said(), "", "又过了一天就不写了");
});

test("举手中误点入夜、再撤销回白天：手机提名真的停了，和说书人看到的一样；入夜前等着确认的还在", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  await page.call("c1", 1, 6);
  await page.nominate(3, 5);
  await page.start();
  let free;
  page.server.slowFloor = (action) => (action === "cancel" ? new Promise((resolve) => { free = resolve; }) : null);
  page.click("begin-night");
  await page.pass(3000);
  page.server.slowFloor = null;
  free(); // 「取消」到的时候，圆桌已经是夜里了：回答里没有开放，不等于停止了
  await page.pass(3000);
  assert.deepEqual([page.floor.ballot, page.floor.open], [null, false]);
  page.click("undo");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  await page.pass(6000);
  assert.equal(page.current().phaseType, "day");
  assert.match(page.panel(), /手机提名：没有开放[\s\S]*开放手机提名/);
  assert.match(textOf(page.panel()), /1号 甲 → 6号 己/, "他的手机上还写着等说书人确认");
  assert.equal(page.said(), "第 1 天没记入的手机举手已经取消。");
  await page.pass(20000);
  assert.deepEqual([page.floor.open, page.sent("close").length], [false, 1], "只说一次");
  await page.tap("decline");
  await page.tap("open");
  assert.deepEqual([page.floor.open, page.sent("open").at(-1).day], [true, 1]);
  assert.match(page.panel(), /已开放/);
  await page.tap("close");
  await page.pass(9000);
  assert.deepEqual([page.floor.open, page.sent("close").length], [false, 2]);
});

test("开放的回答丢了就入夜：不知道开没开，也要说一次停止", async (t) => {
  const page = await openDay(t);
  page.server.lostFloor = "open";
  await page.tap("open");
  page.server.lostFloor = "";
  page.click("begin-night");
  await page.pass(9000);
  assert.deepEqual([page.floor.open, page.sent("open").length, page.sent("close").length], [false, 1, 1]);
});

test("开放着就换了页面，过了一夜：撤销回那一天时手机上又开放了，这边看到就停止", async (t) => {
  const page = await openDay(t);
  await page.tap("open");
  page.floor.page = "p"; // 原来的页面从这里起什么也写不进去
  page.click("begin-night");
  await page.pass(3000);
  page.state.notes.ui.activeTab = "storyteller";
  page.render();
  page.click("begin-day");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  await page.pass(3000);
  const other = await otherPage(page);
  const synced = async () => {
    for (let round = 0; round < 4; round += 1) {
      await page.pass(2100);
      other.synced();
      await settle();
    }
  };
  await synced();
  const asked = page.server.floors.length;
  await synced();
  assert.deepEqual([page.floor.day, page.floor.open, page.server.floors.length], [1, true, asked], "今天没有用，看过就不再问");
  page.click("undo");
  page.click("undo");
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.deepEqual([page.current().phaseType, page.current().phaseNumber], ["day", 1]);
  await synced();
  assert.match(page.panel(), /手机提名：没有开放/);
  assert.equal(page.floor.open, false);
  other.stop();
});

test("举手的时候打开另一局：原来那一局的举手和开放都不动，另一局的内容不发出去", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.tap("open");
  await page.start();
  await page.hands({ 1: true });
  const mine = page.current();
  const other = { ...structuredClone(mine), id: "game-other", dayRecords: [], phaseType: "night", phaseNumber: 1, furthestPhase: { phaseType: "night", phaseNumber: 1 } };
  page.state.notes.games.push(other);
  // 正好有一次请求在路上
  let free;
  page.server.slowFloor = () => new Promise((resolve) => { free = resolve; });
  await page.nextLook();
  const before = page.server.floors.length;
  page.state.notes.activeGameId = other.id;
  page.render();
  page.server.slowFloor = null;
  free();
  await settle();
  await page.pass(1500);
  assert.deepEqual([page.floor.ballot?.state, page.floor.open, page.floor.marks.by], ["open", true, [page.idOf(3)]]);
  assert.deepEqual(page.server.floors.slice(before).filter(({ action }) => action !== "list"), []);
  page.state.notes.activeGameId = mine.id;
  page.render();
  await page.pass(1500);
  assert.equal(page.floor.ballot?.state, "open");
});

test("举手的时候回到列表，这一局在那里被云同步换掉：再打开时才取消，写明为什么", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  await page.start();
  await page.hands({ 1: true });
  let free; // 正好有一次请求在路上
  page.server.slowFloor = () => new Promise((resolve) => { free = resolve; });
  await page.nextLook();
  page.state.notes.ui.screen = "home";
  page.render();
  // 另一台设备的版本里没有这条提名
  page.nominations().length = 0;
  page.server.slowFloor = null;
  free();
  await settle();
  for (let i = 0; i < 5; i += 1) await page.pass(1000);
  assert.equal(page.floor.ballot?.state, "open", "在列表里不处理");
  page.state.notes.ui.screen = "game";
  page.render();
  for (let i = 0; i < 40; i += 1) await settle(); // 房间自动续上，要先加载 host.js
  await page.pass(3000);
  assert.deepEqual([page.floor.ballot, page.said()], [null, "这条提名改过了，刚才的举手已经取消。要的话请重新开始。"]);
});

test("补记以前的白天：那几条提名没有「手机举手」，今天的有", async (t) => {
  const page = await openDay(t);
  await page.nominate(3, 5);
  assert.match(page.row(), /手机举手/);
  const old = page.nominations()[0].id;
  await page.go("day", 2);
  await page.nominate(1, 2, 2);
  assert.match(page.votes("row:" + page.nominations(2)[0].id), /手机举手/);
  page.state.notes.ui.timelineEditDay = 1;
  page.render();
  page.click("toggle-nomination");
  assert.equal(page.votes("row:" + old), "", "以前的");
});

// ---------------------------------------------------------------------------------------------------
// 玩家手机

const players = [["甲"], ["乙"], ["丙", { dead: true, vote: true }], ["丁", { dead: true, vote: false }], ["戊"]].map(([name, more], index) => ({ seat: index + 1, name, dead: false, vote: false, ...more }));
const table = { day: true, number: 1, highest: 0, threshold: 2, end: 0, left: 0, players };
const OPEN = { open: true, marks: { by: [], of: [], travellers: [] } };
const BALLOT = { id: "b1", from: 1, to: 5, exile: false, state: "open" };

/** 坐在 number 号的手机。room.floor 是服务器会说的 floor，测试直接改；hand、nominate、withdraw 照服务器的规则改它。 */
/** 数据库对一次举手的规则（notes_room_play 的 hand），真正的那份由 scripts/check-room-votes.mjs 检查。 */
function raiseHand(ballot, { up, version }) {
  if (ballot.version === version) Object.assign(ballot, { up, version: version + 1 });
  else if (ballot.version !== version + 1 || ballot.up !== up) return "stale";
}

async function openPhone(t, number = 2, floor = { open: false }, live = LIVE ? {} : null) {
  const mine = { claim: "claim-" + number, seat: number, name: players[number - 1].name, team: false, mark: "m", memo: "" };
  const say = (more = {}) => () => ({ board: table, mine, ...more });
  let ahead = 0; // 每次按之前都隔了一会儿
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + ahead);
  const page = await phone.openRoom(t, { stored: phone.saved, letters: true, setup: { ready: false }, votes: floor, live });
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
      return raiseHand(seen.ballot, { up, version });
    }),
    nominate: act(({ id, seat }, seen) => {
      if (seen.call?.id === id) return;
      if (!seen.open) return "closed";
      if (seen.call?.state === "pending") return "pending";
      seen.call = { id, to: seat, state: "pending" };
    }),
    withdraw: act(({ id }, seen) => {
      if (seen.call?.id !== id || !["pending", "withdrawn"].includes(seen.call.state)) return "late";
      seen.call.state = "withdrawn";
    }),
  });
  // 下一次看。有通知时是因为响了才看，不到一秒：没送到的那一下一秒以后才重试。
  const tick = !live ? page.tick : async () => {
    page.realtime.ring(phone.LINE, "line-" + mine.claim);
    await page.pass(page.realtime.topics().length ? 900 : 2100);
  };
  await tick();
  const text = (name) => (page.data("votes-" + name).hidden ? "" : page.data("votes-" + name).textContent);
  return {
    ...page, say, press, tick,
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
    /** 提名和举手那一条现在写的全部，不含随机编号。 */
    screen: () => JSON.stringify([page.data("votes").hidden, text("title"), text("hand"), text("note"), page.data("votes-select").options.map((option) => option.text)]),
    /** 圆桌下面的几个数。 */
    facts: () => page.table.innerHTML.split("public-board-facts")[1].replace(/<[^>]*>/g, " ").replace(/^[^>]*>|\s+/g, " ").trim(),
  };
}

test("手机：没开放时什么也没有；没坐下的人看得到圆桌上「举手中」，没有按钮，也不写几个人举了", async (t) => {
  const page = await openPhone(t);
  assert.equal(page.shown(), false);
  page.room.answers.state = () => ({ board: table });
  page.room.floor = { ...OPEN, ballot: BALLOT };
  await page.tick();
  assert.equal(page.shown(), false);
  assert.match(page.facts(), /当前提名 1 号 → 5 号 举手中 最高/);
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
  assert.deepEqual(page.sent("nominate").map(({ seat, name, day, layout, claim }) => [seat, name, day, layout, claim]), [[3, "丙", 1, 1, "claim-2"]]);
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

test("收回提名没等到回答，再按一次：写已经收回，不说是说书人答复的", async (t) => {
  const page = await openPhone(t, 2, { ...structuredClone(OPEN), call: { id: "c1", to: 3, state: "pending" } });
  const answer = page.room.answers.withdraw;
  page.room.answers.withdraw = (body) => {
    answer(body);
    throw new TypeError("Failed to fetch");
  };
  await page.press("votes-withdraw");
  assert.match(page.note(), /没有确认送到，请再按一次；不会重复/);
  page.room.answers.withdraw = answer;
  await page.press("votes-withdraw");
  assert.deepEqual([page.sent("withdraw").length, page.canNominate()], [2, true]);
  assert.doesNotMatch(page.note(), /说书人|没有确认/);
});

test("举手卡在路上，改按放下，刷新时看着已经是放下的：还是要送一次，晚到的举手才不算", async (t) => {
  for (const raised of [false, true]) {
    const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: raised, version: 3 } });
    const { hand } = page.room.answers;
    let fail, late;
    page.room.answers.hand = (body) => new Promise((resolve, reject) => {
      late = () => hand(body);
      fail = () => reject(new TypeError("Failed to fetch"));
    });
    await page.raise();
    await page.raise(); // 上一次还没结束，先不送
    assert.equal(page.sent("hand").length, 1);
    page.room.answers.hand = hand;
    fail();
    await page.settle();
    await page.tick(); // 等着重试的时候刷新了一次：服务器上和他想要的一样
    await page.tick(); // 重试
    assert.deepEqual(page.sent("hand").map(({ up, version }) => [up, version]), [[!raised, 3], [raised, 3]]);
    assert.equal(late().floor.refused, "stale");
    await page.tick();
    assert.deepEqual([page.room.floor.ballot.up, page.hand(), page.note()],
      [raised, raised ? "放下手" : "举手", raised ? UP : DOWN]);
  }
});

test("没等到回答、其实已经送到了：刷新时看到就好，不多送一次；上一次举手没等到的，不算在这一次里", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  const { hand } = page.room.answers;
  page.room.answers.hand = (body) => {
    hand(body);
    throw new TypeError("Failed to fetch");
  };
  await page.raise();
  await page.tick();
  assert.equal(page.note(), UP);
  await page.tick(); // 重试
  assert.equal(page.sent("hand").length, 1);

  // 上一次举手的还没回答，这一次已经开始：按了又放下，什么也不用送
  const next = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  let fail;
  next.room.answers.hand = () => new Promise((resolve, reject) => { fail = () => reject(new TypeError("Failed to fetch")); });
  await next.raise();
  next.room.floor.ballot = { ...BALLOT, id: "b2", up: false, version: 0 };
  await next.tick();
  await next.raise();
  await next.raise();
  fail();
  await next.settle();
  await next.tick();
  await next.tick();
  assert.deepEqual([next.sent("hand").length, next.hand(), next.note()], [1, "举手", DOWN]);
});

// 很差的网络：来回都可能慢到二十秒，或者干脆丢了；手机十二秒没等到就算失败，那次却可能还在路上。时间是假的，种子固定。
test("很差的网络下随便按几下：最后总是他最后按的那样，也不会说成别的页面改过", async (t) => {
  const { load } = await phone.openRoom(t);
  const { createVotes } = await load("rooms/guest-votes.js");
  let seed = 169, now = 0, events = [], timers = 0;
  const random = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
  const at = (ms, run) => {
    timers += 1;
    events.push({ id: timers, time: now + ms, run });
    return timers;
  };
  t.mock.method(performance, "now", () => now);
  t.mock.method(Date, "now", () => now);
  Object.assign(global, { setTimeout: (run, ms) => at(ms, run), clearTimeout: (id) => { events = events.filter((event) => event.id !== id); } });

  async function play() {
    now += 1000;
    const begin = now;
    events = [];
    const ballot = { ...BALLOT, up: false, version: 0 };
    const nodes = new Map();
    const find = (name) => nodes.get(name) || nodes.set(name, { textContent: "", hidden: false, disabled: false }).get(name);
    const isBad = () => now - begin < 40000;
    // 一段路要多久；Infinity 是丢了。写操作去的路上最容易卡住，刷新大多很快。
    const trip = (stuck) => (!isBad() || random() > stuck ? 40 + random() * 300 : random() < 0.15 ? Infinity : 8000 + random() * 12000);
    const post = (run, stuck) => new Promise((resolve, reject) => {
      at(12000, () => reject(new TypeError("aborted")));
      const there = trip(stuck);
      if (there < Infinity) at(there, () => {
        const answer = structuredClone({ ...run(), board: table });
        const back = trip(0.15);
        if (back < Infinity) at(back, () => resolve(answer));
      });
    });
    // 和 guest.js 一样：同时在路上的刷新，回答比写操作晚就不用了；没写完也照样刷新。
    let round = 0, claims = 0;
    const mine = { claim: "claim-2", seat: 2 };
    const votes = createVotes(find, async (action, payload) => {
      claims += Number(payload.claim !== mine.claim);
      try {
        const seen = await post(() => {
          const refused = raiseHand(ballot, payload);
          return { floor: { open: false, ballot, ...(refused ? { refused } : {}) } };
        }, 0.6);
        votes.take(mine, seen);
        return seen;
      } finally { round += 1; }
    });
    const poll = async () => {
      const asked = round;
      try {
        const seen = await post(() => ({ floor: { open: false, ballot } }), 0.1);
        if (asked === round) votes.take(mine, seen);
      } catch { /* 下次再看 */ }
      at(1000, poll);
    };
    votes.take(mine, { board: table, layout: 1, floor: { open: false, ballot: { ...ballot } } });
    void poll();
    let last = false, blamed = false;
    for (let count = 1 + Math.floor(random() * 5), time = 500; count; count -= 1) {
      at(time += random() < 0.5 ? 400 + random() * 2500 : random() * 14000, () => {
        find("votes-hand").onclick();
        last = find("votes-hand").textContent === "放下手";
      });
    }
    while (events.length && now - begin < 100000) {
      const next = events.reduce((first, event) => (event.time < first.time ? event : first));
      events.splice(events.indexOf(next), 1);
      now = next.time;
      next.run();
      await new Promise(setImmediate);
      blamed ||= /另一个页面/.test(find("votes-note").textContent);
    }
    votes.stop();
    assert.equal(claims, 0);
    return { isWrong: ballot.up !== last || (find("votes-hand").textContent === "放下手") !== last, blamed };
  }
  const games = [];
  for (let index = 0; index < 600; index += 1) games.push(await play());
  const total = (name) => games.reduce((sum, game) => sum + Number(game[name]), 0);
  assert.deepEqual([total("isWrong"), total("blamed")], [0, 0]);
});

test("举手：按下去马上显示，送到了再写明；放下；锁定后写明算的是什么；正在举手时看得勤", async (t) => {
  const page = await openPhone(t, 2, { ...OPEN, ballot: { ...BALLOT, up: false, version: 0 } });
  assert.deepEqual([page.title(), page.hand(), page.note(), page.canNominate()], ["1 号 甲 提名 5 号 戊", "举手", DOWN, false]);
  assert.ok(LIVE || page.delays().includes(1000));
  let free;
  const answer = page.room.answers.hand;
  page.room.answers.hand = (body) => new Promise((resolve) => { free = () => resolve(answer(body)); });
  await page.raise();
  assert.deepEqual([page.hand(), page.note()], ["放下手", "举手正在送出…"]);
  free();
  await page.settle();
  assert.deepEqual([page.room.floor.ballot.up, page.note()], [true, UP]);
  page.room.answers.hand = answer;
  await page.raise();
  assert.deepEqual([page.room.floor.ballot.up, page.hand()], [false, "举手"]);
  await page.raise();
  page.room.floor.ballot.state = "locked";
  await page.tick();
  assert.deepEqual([page.note(), page.data("votes-hand").disabled], ["已锁定：你举了手。", true]);
  assert.ok(LIVE || page.delays().includes(2000));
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
  assert.equal(page.sent("hand")[0].claim, "claim-2", "写明是坐在哪里按的：晚到了也不会算到新的座位上");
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
  assert.deepEqual([page.room.floor.ballot.up, page.hand(), page.note()], [false, "举手", DOWN]);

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
  assert.deepEqual([page.room.floor.ballot.version, page.hand(), page.note()], [1, "放下手", UP]);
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
  assert.equal(await note(3), DOWN + "你已死亡，举手会用掉死人票。");
  assert.equal(await note(4), DOWN + "你的死人票已经用过了，先问说书人。");
  assert.equal(await note(4, { exile: true }), DOWN);
  const exile = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, exile: true, up: false, version: 0 } });
  assert.deepEqual([exile.title(), exile.hand()], ["流放 5 号 戊（1 号 甲 发起）", "举手支持流放"]);
});

test("当天刚上处决台、被流放的人，这一天还照活人算：不写已死亡，也不写死人票", async (t) => {
  const today = structuredClone(table);
  Object.assign(today.players[1], { dead: true, vote: true, today: true });
  const page = await openPhone(t, 2, structuredClone(OPEN));
  page.room.answers.state = page.say({ board: today });
  await page.tick();
  assert.equal(page.note(), "");
  page.room.floor = { ...OPEN, ballot: { ...BALLOT, up: false, version: 0 } };
  await page.tick();
  assert.equal(page.note(), DOWN);
});

test("手其实送到了、只是回答丢了，说书人很快记入：不说没算进去，请他当面核对", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  page.room.online = false;
  await page.raise();
  page.room.online = true;
  page.room.floor = { open: false };
  await page.tick();
  assert.match(page.note(), /没有确认送到。请当面和说书人核对/);
  assert.doesNotMatch(page.note(), /没赶上|没有算/);
  // 紧接着又开始了下一次：这句话还在
  const next = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  next.room.online = false;
  await next.raise();
  next.room.online = true;
  next.room.floor = { open: false, ballot: { ...BALLOT, id: "b2", up: false, version: 0 } };
  await next.tick();
  assert.match(next.note(), /没有确认送到/);
  await next.raise();
  assert.equal(next.note(), UP);
  // 再下一次举手开始时，以前的话就不留了
  next.room.floor = { open: false, ballot: { ...BALLOT, id: "b3", up: true, version: 1 } };
  await next.tick();
  assert.equal(next.note(), UP);
});

test("举手的回答丢了、马上又按放下：那是他自己举的，直接放下，不说是别的页面改的", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  const answer = page.room.answers.hand;
  page.room.answers.hand = (body) => {
    answer(body);
    throw new TypeError("Failed to fetch"); // 收到了，回答没回来
  };
  await page.raise();
  assert.equal(page.room.floor.ballot.version, 1);
  page.room.answers.hand = answer;
  await page.raise();
  for (const [id, { callback, ms }] of [...page.polls]) {
    if (ms) continue;
    page.polls.delete(id);
    callback();
  }
  await page.settle();
  assert.deepEqual([page.room.floor.ballot.up, page.hand(), page.note()], [false, "举手", DOWN]);

  // 举着手，按放下还在路上，又按了举手：再送一次「举手」，路上那次晚到了就不算
  const again = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: true, version: 1 } });
  const hear = again.room.answers.hand;
  let late;
  again.room.answers.hand = (body) => {
    late = () => hear(body);
    throw new TypeError("Failed to fetch");
  };
  await again.raise();
  again.room.answers.hand = hear;
  again.room.answers.state = again.say(); // 先看了一眼：圆桌那边还是举着的
  await again.tick();
  await again.raise();
  assert.deepEqual([again.room.floor.ballot.up, again.room.floor.ballot.version], [true, 2]);
  assert.equal(late().floor.refused, "stale");
  await again.tick();
  assert.deepEqual([again.hand(), again.note()], ["放下手", UP]);
  // 这次「举手」的回答也丢了，再按放下：还是他自己改的，不说是别的页面
  again.room.answers.hand = (body) => {
    hear(body);
    throw new TypeError("Failed to fetch");
  };
  await again.raise();
  await again.raise();
  again.room.answers.hand = hear;
  await again.raise();
  for (let round = 0; round < 3; round += 1) {
    for (const [id, { callback, ms }] of [...again.polls]) {
      if (ms) continue;
      again.polls.delete(id);
      callback();
    }
    await again.settle();
  }
  assert.deepEqual([again.room.floor.ballot.up, again.hand(), again.note()], [false, "举手", DOWN]);

  // 回答丢了以后，另一个标签页又改过：那就不是他自己刚才那一下了，照旧写明，以看到的为准
  const other = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  const reply = other.room.answers.hand;
  other.room.answers.hand = (body) => {
    reply(body);
    Object.assign(other.room.floor.ballot, { up: true, version: 3 });
    throw new TypeError("Failed to fetch");
  };
  await other.raise();
  other.room.answers.hand = reply;
  await other.raise();
  for (const [id, { callback, ms }] of [...other.polls]) {
    if (ms) continue;
    other.polls.delete(id);
    callback();
  }
  await other.settle();
  assert.deepEqual([other.room.floor.ballot.up, other.hand()], [true, "放下手"]);
  assert.match(other.note(), /另一个页面/);
});

test("一直没送到：第二次失败起写明请当面举手", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  page.room.online = false;
  await page.raise();
  assert.equal(page.note(), "举手正在送出…");
  const [id, { callback }] = [...page.polls].findLast(([, { ms }]) => ms === 1000);
  page.polls.delete(id);
  callback();
  await page.settle();
  assert.equal(page.note(), "举手还没有送到，正在重试。请当面举手。");
  await page.raise();
  assert.match(page.note(), /^放下还没有送到，正在重试。请当面告诉说书人。/);
  // 下一次举手从头算
  page.room.online = true;
  page.room.floor = { open: false, ballot: { ...BALLOT, id: "b2", up: false, version: 0 } };
  await page.tick();
  page.room.online = false;
  await page.raise();
  assert.equal(page.note(), "举手正在送出…");
});

test("按钮写的是按下去会做什么，不再另外标「已按下」", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: true, version: 1 } });
  assert.deepEqual([page.hand(), page.data("votes-hand")["aria-pressed"], page.data("votes-hand").className], ["放下手", undefined, "room-ballot-hand is-up"]);
  const { VOTES } = await page.load("rooms/guest-votes.js");
  assert.doesNotMatch(VOTES, /aria-pressed/);
});

test("换了座位或退出：上一个座位的手和提名不留下；说书人关了房间就收起来", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } });
  page.room.online = false;
  await page.raise();
  page.room.online = true;
  page.room.answers.state = () => ({ board: table, mine: { claim: "claim-3", seat: 5, name: "戊", mark: "m", memo: "" } });
  await page.tick();
  assert.deepEqual([page.hand(), page.note()], ["举手", DOWN]);
  page.room.gone = true;
  await page.tick(); // 上一个座位没送到的那次，已经不用送了
  await page.tick();
  assert.deepEqual([page.shown(), page.sent("hand").length], [false, 1]);
});

test("每个活着的座位看到的一样：手机不知道谁的角色会影响投票，回答里也没有别人的手", async (t) => {
  const floor = { ...OPEN, ballot: { ...BALLOT, up: false, version: 0 } };
  const screens = [];
  for (const number of [1, 2, 5]) {
    const page = await openPhone(t, number, structuredClone(floor));
    screens.push(page.screen());
    // 圆桌只由大家都看得到的内容和自己的座位号决定
    const { renderBoard } = await page.load("routes/board.js");
    assert.equal(page.table.innerHTML, renderBoard(table, 0, { from: 1, to: 5, state: "open" }, undefined, number));
  }
  assert.equal(new Set(screens).size, 1);
  assert.doesNotMatch(screens[0], /管家|主人|中毒|醉酒|票数/);
});

// ---------------------------------------------------------------------------------------------------
// 公开举手：默认关，说书人打开以后大家都看得到谁用手机举了手

test("说书人：默认只有他看得到；打开、关上都写明，提醒每桌同一句，不看魔典里有没有街头风琴手", async (t) => {
  const texts = [];
  for (const name of ["厨师", "街头风琴手"]) {
    const page = await openDay(t, { live: true, roles: [...roles, plain("r700", "街头风琴手", "minion")], seats: { 4: { trueRole: name } } });
    assert.equal(page.server.live.hands, false);
    const { panel } = page;
    texts.push(panel());
    assert.match(panel(), /手机举手：只有你看得到<[\s\S]*让大家都看得到<[\s\S]*有闭眼投票、票数保密的角色时不要打开，例如街头风琴手。/);
    await page.tap("public");
    assert.deepEqual([page.server.live.hands, /手机举手：大家都看得到</.test(panel())], [true, true]);
    texts.push(panel());
    await page.tap("private");
    assert.deepEqual([page.server.live.hands, /手机举手：只有你看得到</.test(panel())], [false, true]);
  }
  assert.deepEqual(texts.slice(0, 2), texts.slice(2));
});

test("说书人：举手的中途不能改，旧画面上按的也不算；服务器说正在举手就照实写", async (t) => {
  const page = await openDay(t, { live: true });
  await page.nominate(1, 5);
  await page.tap("start");
  assert.ok(page.floor.ballot);
  assert.doesNotMatch(page.panel(), /让大家都看得到</);
  assert.match(page.panel(), /手机举手：只有你看得到</, "举手的时候也写着现在是哪一种");
  await page.force("public");
  assert.deepEqual([page.server.live.hands, page.server.lives.filter(({ action }) => action === "hands")], [false, []]);
  await page.tap("cancel");
  // 另一个页面刚开始的一次举手，这边还不知道
  page.floor.ballot = { id: "other", day: 1, nomination: "n", target: "p", state: "open", hands: [] };
  await page.tap("public");
  assert.equal(page.server.live.hands, false);
  assert.match(page.said(), /正在举手，这一次结束以后才能改/);
  assert.match(page.panel(), /手机举手：只有你看得到</);
});

test("说书人：改的时候断网就写明，一直试到服务器收到；数据库没有这个功能时没有这一项", async (t) => {
  const page = await openDay(t, { live: true });
  page.server.live = "offline";
  await page.tap("public");
  assert.match(page.panel(), /手机举手：只有你看得到。连不上服务器，正在重试</);
  page.server.live = { waiting: false, hands: false, turn: 0 };
  await page.pass(10000);
  assert.deepEqual([page.server.live.hands, /手机举手：大家都看得到</.test(page.panel())], [true, true]);
  const old = await openDay(t, { live: false, rings: false });
  assert.match(old.panel(), /手机提名：没有开放/);
  assert.doesNotMatch(old.panel(), /看得到/);
});

test("手机：不知道大家看不看得到时就不写：数据库没有这个功能，或者这一页是执行迁移之前打开的", async (t) => {
  const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } }, null);
  assert.equal(page.note(), "你没有举手。");
  page.room.live = { hands: [1] }; // 这时执行了迁移，说书人打开了「让大家都看得到」。这一页还在用原来的接口
  await page.tick();
  await page.raise();
  await page.tick();
  assert.deepEqual([page.room.visits, page.note()], [1, "你举着手，锁定之前可以放下。"]);
  const other = await openPhone(t, 1, { open: false, ballot: { ...BALLOT, up: true, version: 1 } }, { hands: [1] });
  assert.equal(other.note(), "你举着手，锁定之前可以放下。大家都看得到谁举了手：1 号。", "同一时间别的手机上写的");
});

test("手机：断网时按的那次已经结束、又开始了新的一次：请他核对的那句后面照样写谁看得到", async (t) => {
  const lost = "刚才的举手已经结束，你最后按的那一下没有确认送到。请当面和说书人核对。";
  for (const [live, who] of [[{ hands: [] }, "大家都看得到谁举了手，现在还没有人。"], [{ hands: [1] }, "大家都看得到谁举了手：1 号。"], [{}, PRIVATE], [null, ""]]) {
    const page = await openPhone(t, 2, { open: false, ballot: { ...BALLOT, up: false, version: 0 } }, live);
    page.room.online = false;
    await page.raise();
    page.room.online = true;
    page.room.floor = { open: false, ballot: { ...BALLOT, id: "b2", up: false, version: 0 } };
    await page.tick();
    assert.equal(page.note(), lost + who);
    // 锁定以后不能再举，就不用写了
    page.room.floor.ballot.state = "locked";
    await page.tick();
    assert.equal(page.note(), lost);
  }
});

test("手机：没在举手的时候说书人改了大家看不看得到，不会响；下一次举手一开始就写对", async (t) => {
  const page = await openPhone(t, 2, { open: false }, {});
  for (const hands of [[], undefined, []]) {
    page.room.live = hands ? { hands } : {};
    page.room.floor = { open: false, ballot: { ...BALLOT, id: "b" + Math.random(), up: false, version: 0 } };
    if (!hands) delete page.room.live.hands;
    await page.tick(); // 开始举手，房间响一次
    assert.equal(page.note(), "你没有举手。" + (hands ? "大家都看得到谁举了手，现在还没有人。" : PRIVATE));
    page.room.floor = { open: false };
    page.room.live = {};
    await page.tick();
  }
});

test("手机：举手之前就写明谁看得到；打开时圆桌上标出举着手的座位，关着时没有，别人举手也不变", async (t) => {
  const ballot = { ...BALLOT, up: false, version: 0 };
  const hidden = await openPhone(t, 2, { open: false, ballot }, {});
  assert.equal(hidden.note(), "你没有举手。" + PRIVATE);
  assert.equal((await openPhone(t, 2, { open: false, ballot }, { lines: [] })).note(), "你没有举手。" + PRIVATE, "只是关掉了通知");
  assert.match(hidden.facts(), /当前提名 1 号 → 5 号 举手中 最高/);
  assert.doesNotMatch(hidden.table.innerHTML, /is-up|>举手</);

  const page = await openPhone(t, 2, { open: false, ballot }, { hands: [] });
  assert.equal(page.note(), "你没有举手。大家都看得到谁举了手，现在还没有人。");
  assert.match(page.facts(), /当前提名 1 号 → 5 号 举手中 · 手机举手 0 人 最高/);
  page.room.live.hands = [1, 4];
  page.realtime.ring(phone.LINE);
  await page.pass(1000);
  assert.match(page.facts(), /举手中 · 手机举手 2 人 最高/);
  assert.equal(page.table.innerHTML.match(/ is-up"/g).length, 2);
  assert.equal(page.table.innerHTML.match(/>举手</g).length, 2);
  assert.equal(page.note(), "你没有举手。大家都看得到谁举了手：1、4 号。");
  delete page.room.floor.ballot;
  delete page.room.live.hands;
  page.realtime.ring(phone.LINE);
  await page.pass(1000);
  assert.doesNotMatch(page.table.innerHTML, /is-up|举手/);
});

// 玩家一键建自己的对局：手机上的按钮和核对框（guest-own.js），对局页里建、打开、更新（own-game.js），小队页的入口和成就去重。
// 座位表由数据库给出，规则由 scripts/check-room-tells.mjs 检查；真浏览器里的样子由 check-room-tells-live.mjs 走一遍。
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { openGuide } = require("./fixtures/guide-page");
const phone = require("./fixtures/room-guest");

const plain = (id, name, type) => ({ id, name, type, ability: `${name}的能力。`, abilityData: {} });
const roles = [plain("r001", "厨师", "townsfolk"), plain("r002", "共情者", "townsfolk"), plain("r021", "小恶魔", "demon"), plain("r022", "投毒者", "minion"),
  plain("r130", "乞丐", "traveller"), plain("r131", "枪手", "traveller"), plain("r700", "灯神", "fabled")];
const scripts = [{ id: "s001", name: "暗流涌动", roleIds: ["r001", "r002", "r021", "r022"] }];
const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const NAMES = ["甲", "乙", "丙", "丁", "戊", "己"];
const key = (n) => String(n).padStart(32, "a");
const GAME = "b".repeat(32);
/** order：1 号起依次是谁。名字按人走。 */
const people = (order = [1, 2, 3, 4, 5], names = {}) => order.map((who, index) => ({ key: key(who), seat: index + 1, name: names[who] ?? NAMES[who - 1] }));
const setupOf = (extra = {}) => ({ ready: true, game: GAME, mine: key(3), players: people(), script: { mode: "script", id: "s001", name: "暗流涌动", roles: [], fabled: [] }, ...extra });
const traveller = (who, seat, role = "r130", name = "旅" + who) => ({ key: key(who), seat, name, traveller: true, role });
const CHEF = { name: "厨师", type: "townsfolk", alignment: "good", ability: "厨师的能力。" };
const IMP = { name: "小恶魔", type: "demon", alignment: "evil", ability: "小恶魔的能力。" };

/** 对局页，里面还没有对局。核对框里的勾选框按画出来的内容给。 */
async function openNotes(t, options = {}) {
  const page = await openGuide(t, { roles, scripts, seats: {}, ...options });
  const storage = global.window.localStorage;
  storage.removeItem = ((write) => (name) => write(name, ""))(storage.setItem);
  const previous = global.localStorage;
  global.localStorage = storage;
  t.after(() => { global.localStorage = previous; });
  const boxes = [];
  global.window.location = { pathname: "/notes", search: "", hash: "" };
  global.window.addEventListener = () => {};
  global.window.removeEventListener = () => {};
  const createElement = global.document.createElement;
  global.document.createElement = (tag) => {
    if (tag !== "dialog") return createElement(tag);
    const nodes = new Map();
    const node = (selector) => nodes.get(selector) || nodes.set(selector, { checked: true, textContent: "", dataset: {} }).get(selector);
    const box = { innerHTML: "", isOpen: false, showModal() { box.isOpen = true; }, close() { box.isOpen = false; }, remove() {}, node,
      querySelector: (selector) => (box.innerHTML.includes(selector.slice(1, -1)) ? node(selector) : null),
      querySelectorAll: () => [...box.innerHTML.matchAll(/data-own-name="([^"]+)"/g)].map(([, id]) => Object.assign(node("name " + id), { dataset: { ownName: id } })) };
    boxes.push(box);
    return box;
  };
  Object.assign(page.state.notes, { games: [], activeGameId: "" });
  page.state.notes.ui.screen = "home";
  page.notes.saveNotesState({ immediate: true, touch: false });
  const own = await page.load("rooms/own-game.js");
  const store = await page.load("rooms/guest-store.js");
  const { layoutOf } = await page.load("rooms/guest-own.js");
  return {
    ...page, own, store, boxes, layoutOf, storage,
    games: () => page.state.notes.games,
    game: () => page.state.notes.games.find((game) => game.id.startsWith("seat-")),
    seats: () => page.current().players.map(({ seat, name }) => seat + name).join(" "),
    box: () => boxes.filter(({ isOpen }) => isOpen).at(-1),
    /** 在手机上点按钮，来到对局页。和 guest-own.js 一样算有没有改过名字。 */
    arrive(setup = setupOf(), extra = {}) {
      const record = store.readOwnGame(CODE);
      return own.openOwnGame({ invitation: CODE, space: "", setup, at: Date.now(), role: null, phase: { phaseType: "night", phaseNumber: 1 },
        renamed: Boolean(record) && record.layout !== layoutOf(setup), ...extra });
    },
    /** 刷新后读回来的那一局。 */
    async reload() {
      page.notes.flushNotesState();
      page.state.notes = { ...page.state.notes, loaded: false, games: [] };
      return page.notes.ensureNotesState().games;
    },
  };
}

test("一次建好：座位、名字、自己几号、剧本、身份都在；再点一次打开原来的，不会多一局", async (t) => {
  const page = await openNotes(t);
  await page.arrive(setupOf(), { role: CHEF, phase: { phaseType: "day", phaseNumber: 2 } });
  const [game, ...others] = page.games();
  assert.deepEqual(others, []);
  assert.deepEqual([game.id, game.mode, game.scriptId, game.scriptName, game.playerCount, game.selfSeat, game.phaseType, game.phaseNumber],
    ["seat-" + GAME, "player", "s001", "暗流涌动", 5, 3, "day", 2]);
  assert.match(game.title, /^暗流涌动 · \d+月\d+日$/);
  assert.equal(page.seats(), "1甲 2乙 3丙 4丁 5戊");
  assert.deepEqual(game.players.map(({ id }) => id), [1, 2, 3, 4, 5].map(key));
  const me = game.players[2];
  assert.deepEqual([me.claim, me.alignment, me.extraInfo], ["厨师", "good", ""]);
  assert.deepEqual(me.claimHistory.map(({ role, visibility }) => [role, visibility]), [["厨师", "private"]]);
  assert.ok(game.players.every((player) => player === me || (!player.claim && player.alignment === "unknown")));
  assert.ok(game.players.every(({ trueRole, status }) => !trueRole && status === "alive"));
  assert.deepEqual([page.state.notes.ui.screen, page.state.notes.activeGameId], ["game", game.id]);
  assert.deepEqual(page.dialogs.alert, []);

  game.players[0].notes = "我记的";
  page.notes.saveNotesState();
  await page.arrive();
  assert.equal(page.games().length, 1);
  assert.equal(page.box(), undefined, "nothing to ask");
  page.tap("open-menu", "更多工具");
  assert.match(page.app.innerHTML, /旅行者和传奇角色/);
  assert.doesNotMatch(page.app.innerHTML, /回到房间/);
  page.store.rememberRoom(CODE, "3 号 · 丙");
  page.render();
  assert.match(page.app.innerHTML, new RegExp(`href="/board#room-${CODE}" data-link[^>]*><span>回到房间</span>`));
  page.tap("close-menu");
  assert.equal(page.games()[0].players[0].notes, "我记的");
  // 换一台设备、同一个账号：这台设备上没有「建过」的记录，也不会多建。
  page.storage.removeItem("board-own:" + CODE);
  await page.arrive();
  assert.equal(page.games().length, 1);
  assert.equal(page.store.readOwnGame(CODE).id, game.id);
});

test("邪恶的身份不写进自称身份，也不算作猜中了恶魔", async (t) => {
  const page = await openNotes(t);
  await page.arrive(setupOf(), { role: IMP });
  const me = page.game().players[2];
  assert.deepEqual([me.claim, me.guessedRole, me.alignment, me.extraInfo], ["", undefined, "unknown", "我的身份：小恶魔（邪恶）"], "nor is the seat marked 坏 on the table");
  assert.equal(me.claimHistory, undefined);
  // 被告知变成邪恶的镇民也一样
  const { game } = page.own.buildOwnGame({ setup: setupOf(), role: { ...CHEF, alignment: "evil" } });
  assert.deepEqual([game.players[2].claim, game.players[2].extraInfo], ["", "我的身份：厨师（邪恶）"]);
  const seated = setupOf({ mine: key(6), players: [...people(), traveller(6, 6)] });
  const [beggar] = page.own.buildOwnGame({ setup: seated, role: { name: "乞丐", type: "traveller", alignment: "evil" } }).game.players.slice(5);
  assert.deepEqual([beggar.claim, beggar.alignment, beggar.extraInfo], ["乞丐", "unknown", "我的身份：乞丐（邪恶）"]);
  const none = page.own.buildOwnGame({ setup: setupOf(), role: null }).game;
  assert.ok(none.players.every((player) => !player.claim && !player.extraInfo && player.alignment === "unknown"), "nothing received, nothing written");
});

test("自定义名单和传奇角色带过去；带不过去的说清楚", async (t) => {
  const page = await openNotes(t);
  const build = (script) => page.own.buildOwnGame({ setup: setupOf({ script: { id: "", roles: [], fabled: [], ...script } }) });
  const custom = build({ mode: "custom", name: "自选板子", roles: ["r001", "r021"], fabled: ["r700"] });
  assert.deepEqual([custom.game.scriptMode, custom.game.scriptName, custom.game.customRoleIds, custom.game.fabledRoleIds, custom.missed], ["custom", "自选板子", ["r001", "r021"], ["r700"], []]);
  const newer = build({ mode: "custom", name: "自选板子", roles: ["r001", "r998"], fabled: ["r999"] });
  assert.deepEqual(newer.game.customRoleIds, ["r001"]);
  assert.match(newer.missed.join(""), /有 2 个角色这台设备的资料里没有/);
  const short = build({ mode: "custom", name: "自选板子", short: true });
  assert.deepEqual([short.game.scriptMode, short.game.customRoleIds, short.missed], ["free", [], []]);
  const unknown = build({ mode: "script", id: "s999", name: "新板子" });
  assert.deepEqual([unknown.game.scriptMode, unknown.game.scriptId, unknown.game.scriptName], ["script", "", "新板子"]);
  assert.match(unknown.missed.join(""), /没有「新板子」/);
  // 只有名字相近的另一个板子：不能悄悄换成它
  const alike = build({ mode: "script", id: "s999", name: "暗流" });
  assert.deepEqual([alike.game.scriptId, alike.game.scriptName], ["", "暗流"]);
  assert.match(alike.missed.join(""), /没有「暗流」/);
  assert.equal(build({ mode: "script", id: "s001", name: "改过名字" }).game.scriptName, "暗流涌动", "the id decides");
});

test("旅行者带着公开的角色坐在后面；自己是旅行者也可以", async (t) => {
  const page = await openNotes(t);
  const setup = setupOf({ mine: key(6), players: [...people(), traveller(6, 6), traveller(7, 7, "r999")] });
  await page.arrive(setup, { role: { name: "乞丐", type: "traveller", alignment: "evil" } });
  const game = page.game();
  assert.deepEqual([game.playerCount, game.selfSeat, game.travellerRoleIds], [5, 6, ["r130"]]);
  assert.deepEqual(game.players.slice(5).map(({ id, seat, isTraveller, claim, name, alignment }) => [id, seat, isTraveller, claim, name, alignment]),
    [[key(6), 6, true, "乞丐", "旅6", "unknown"], [key(7), 7, true, "", "旅7", "unknown"]]);
});

test("换座、改名、自己换了位置：自己点了才改，记过的跟着人走，一次撤销全部退回", async (t) => {
  const page = await openNotes(t);
  await page.arrive();
  const game = page.game();
  Object.assign(game.players[0], { notes: "甲的笔记", claim: "共情者" });
  game.players[1].name = "我起的外号";
  game.dayRecords = [{ dayNumber: 1, nominations: [{ id: "n1", nominatorSeat: "1", nomineeSeat: "5", voterSeats: ["1", "3"] }], abilityRecords: [] }];
  page.notes.saveNotesState({ immediate: true });
  const before = JSON.stringify(game.players);

  // 1 号和 5 号对调，丁改名，自己从 3 号的丙换成 2 号的乙
  const setup = setupOf({ mine: key(2), players: people([5, 2, 3, 4, 1], { 4: "小丁" }) });
  await page.arrive(setup);
  assert.equal(page.games().length, 1);
  assert.equal(JSON.stringify(page.game().players), before, "nothing changes until the player says so");
  const { innerHTML } = page.box();
  for (const text of ["1 号 · 甲 → <b>5 号</b>", "5 号 · 戊 → <b>1 号</b>", "4 号：丁 → <b>小丁</b>", "2 号：我起的外号 → <b>乙</b>", "你现在是<b>2 号 · 乙</b>"]) assert.ok(innerHTML.includes(text), text);
  page.box().node("[data-own-cancel]").onclick();
  assert.equal(JSON.stringify(page.game().players), before);

  await page.arrive(setup);
  page.box().querySelectorAll()[0].checked = false; // 留着自己起的外号
  assert.equal(page.box().querySelectorAll()[0].dataset.ownName, key(2));
  page.box().node("[data-own-update]").onclick();
  assert.equal(page.seats(), "1戊 2我起的外号 3丙 4小丁 5甲");
  assert.deepEqual([page.current().selfSeat, page.player(5).notes, page.player(5).claim], [2, "甲的笔记", "共情者"]);
  const [nomination] = page.current().dayRecords[0].nominations;
  assert.deepEqual([nomination.nominatorSeat, nomination.nomineeSeat, nomination.voterSeats], ["5", "1", ["3", "5"]]);

  // 再打开：没有要改的，也不再问外号
  await page.arrive(setup);
  assert.equal(page.box(), undefined);

  const { moveHistory } = await page.load("notes/notes-game-actions.js");
  moveHistory(page.current(), "undo");
  assert.equal(page.seats(), "1甲 2我起的外号 3丙 4丁 5戊");
  assert.equal(page.current().selfSeat, 3);
  assert.equal(page.current().dayRecords[0].nominations[0].nominatorSeat, "1");
  // 撤销之后座位又不一样了：再打开时还会问座位
  await page.arrive(setup);
  assert.match(page.box().innerHTML, /1 号 · 甲 → <b>5 号<\/b>/);
});

test("旅行者来了、走了、自己先加过：不重复加，也不替玩家删", async (t) => {
  const page = await openNotes(t);
  await page.arrive();
  const { addTravellerToGame } = await page.load("notes/notes-game-actions.js");
  addTravellerToGame("枪手");
  page.player(6).notes = "自己加的";
  page.notes.saveNotesState();
  const both = setupOf({ players: [...people(), traveller(6, 6), traveller(7, 7, "r131")] });
  await page.arrive(both);
  assert.match(page.box().innerHTML, /新来的旅行者<\/h3><ul><li>6 号 · 旅6 · 乞丐<\/li><\/ul>/);
  page.box().node("[data-own-update]").onclick();
  assert.deepEqual(page.current().players.slice(5).map(({ seat, claim, notes, isTraveller }) => [seat, claim, notes, isTraveller]), [[6, "乞丐", "", true], [7, "枪手", "自己加的", true]]);
  assert.equal(page.current().timeline[0].text, "旅行者加入：6号 乞丐");
  // 乞丐离场，枪手坐到 6 号：都留着，提醒一句
  const left = setupOf({ players: [...people(), traveller(7, 6, "r131")] });
  await page.arrive(left);
  assert.match(page.box().innerHTML, /6 号 · 旅6已经不在房间里了/);
  page.box().node("[data-own-update]").onclick();
  assert.deepEqual(page.current().players.slice(5).map(({ seat, claim }) => [seat, claim]), [[6, "枪手"], [7, "乞丐"]]);
  assert.equal(page.current().players.length, 7);

  // 最后一位离场：没有能替玩家改的，也要说一声，说过一次就好
  const alone = await openNotes(t);
  await alone.arrive(setupOf({ players: [...people(), traveller(6, 6)] }));
  await alone.arrive();
  assert.match(alone.box().innerHTML, /6 号 · 旅6已经不在房间里了/);
  assert.doesNotMatch(alone.box().innerHTML, /data-own-update/);
  alone.box().node("[data-own-cancel]").onclick();
  assert.equal(alone.store.readOwnGame(CODE).layout, alone.layoutOf(setupOf()));
  await alone.arrive();
  assert.equal(alone.box(), undefined);
  assert.equal(alone.current().players.length, 6);
});

test("有意记得和房间里不一样：看过一次选了不改，就不再每次都问；房间里又变了才再问", async (t) => {
  const page = await openNotes(t);
  await page.arrive();
  const { moveSeats } = await page.load("notes/notes-game-actions.js");
  moveSeats(page.current(), new Map([[key(1), 2], [key(2), 1]]));
  page.notes.saveNotesState();
  await page.arrive();
  page.box().node("[data-own-cancel]").onclick();
  await page.arrive();
  assert.equal(page.box(), undefined);
  await page.arrive(setupOf(), { role: CHEF });
  assert.match(page.box().innerHTML, /填上说书人发给我的身份/, "but what came since is still offered");
  page.box().node("[data-own-cancel]").onclick();
  await page.arrive(setupOf({ players: people([1, 2, 3, 5, 4]) }));
  assert.match(page.box().innerHTML, /<h3>座位<\/h3>/);
});

test("另一个标签页改过、本机存不下：不更新，也不记成已经更新", async (t) => {
  const page = await openNotes(t);
  await page.arrive();
  const setup = setupOf({ players: people([5, 2, 3, 4, 1]) });
  await page.arrive(setup);
  const index = "botc-game-notes-v3:guest";
  const stored = page.storage.getItem(index);
  assert.ok(stored);
  page.storage.setItem(index, stored + " ");
  page.box().node("[data-own-update]").onclick();
  assert.match(page.dialogs.alert.at(-1), /在别的页面里改过/);
  assert.equal(page.seats(), "1甲 2乙 3丙 4丁 5戊");
  assert.notEqual(page.store.readOwnGame(CODE).layout, page.layoutOf(setup));

  page.storage.setItem(index, stored);
  await page.arrive(setup);
  const write = page.storage.setItem;
  page.storage.setItem = (name, value) => { if (!name.startsWith("board-")) throw new Error("QuotaExceededError"); write(name, value); };
  page.box().node("[data-own-update]").onclick();
  page.storage.setItem = write;
  assert.match(page.dialogs.alert.at(-1), /更新没有存下来/);
  assert.notEqual(page.store.readOwnGame(CODE).layout, page.layoutOf(setup));
});

test("先建对局、后收到身份：打开时问一次；说了不填就不再问，填过的不会被盖掉", async (t) => {
  const page = await openNotes(t);
  await page.arrive();
  await page.arrive(setupOf(), { role: CHEF });
  assert.match(page.box().innerHTML, /填上说书人发给我的身份/);
  assert.doesNotMatch(page.box().innerHTML, /厨师/, "the box does not say which");
  page.box().node("[data-own-update]").onclick();
  assert.equal(page.player(3).claim, "厨师");
  await page.arrive(setupOf(), { role: IMP });
  assert.equal(page.box(), undefined);
  assert.equal(page.player(3).claim, "厨师");

  const other = await openNotes(t);
  await other.arrive();
  await other.arrive(setupOf(), { role: CHEF });
  other.box().node("[data-own-cancel]").onclick();
  await other.arrive(setupOf(), { role: CHEF });
  assert.equal(other.box(), undefined);
  assert.equal(other.player(3).claim, "");

  // 先认错了座位，换过来以后收到的是另一个身份：重新问，也提醒原来那个座位上还写着
  const moved = await openNotes(t);
  await moved.arrive(setupOf(), { role: IMP });
  await moved.arrive(setupOf({ mine: key(2) }), { role: CHEF });
  assert.match(moved.box().innerHTML, /填上说书人发给我的身份/);
  assert.match(moved.box().innerHTML, /原来的座位（3 号 · 丙）的补充信息里还写着「我的身份」/);
  moved.box().node("[data-own-update]").onclick();
  assert.deepEqual([moved.player(2).claim, moved.current().selfSeat], ["厨师", 2]);
  assert.match(moved.player(3).extraInfo, /我的身份/, "what was written stays until the player deletes it");
});

test("对不上人就什么也不改；座位表不完整就不建", async (t) => {
  const page = await openNotes(t);
  for (const players of [people([1, 2, 3, 4]), [...people(), traveller(6, 8)], people([1, 2, 4, 5, 6]), [traveller(6, 1), ...people().map((item) => ({ ...item, seat: item.seat + 1 }))]]) {
    await page.arrive(setupOf({ players }));
    assert.match(page.dialogs.alert.pop(), /没有建对局/);
  }
  assert.deepEqual(page.games(), []);
  await page.arrive();
  const before = JSON.stringify(page.game());
  await page.arrive(setupOf({ players: people([1, 2, 3, 4, 5, 6]) }));
  assert.match(page.dialogs.alert.pop(), /对不上，没有改动/);
  assert.equal(JSON.stringify({ ...page.game(), updatedAt: "" }), JSON.stringify({ ...JSON.parse(before), updatedAt: "" }));
});

test("删掉之后再建是新的一局；换了账号、本机没存好、读不出来都不建", async (t) => {
  const page = await openNotes(t);
  await page.arrive(setupOf(), { space: "someone-else" });
  assert.match(page.dialogs.alert.pop(), /登录的账号变了/);
  await page.arrive();
  const { deleteSavedGames } = await page.load("notes/notes-game-actions.js");
  deleteSavedGames(page.state.notes, ["seat-" + GAME]);
  assert.deepEqual(page.games(), []);
  page.dialogs.answer = false;
  await page.arrive();
  assert.match(page.dialogs.confirm.at(-1), /可能已经删除/);
  assert.deepEqual(page.games(), []);
  page.dialogs.answer = true;
  await page.arrive();
  assert.deepEqual(page.games().map(({ id }) => id), [`seat-${GAME}-2`], "a deleted id is not used again: the cloud would delete it once more");
  await page.arrive();
  assert.equal(page.games().length, 1);

  // 删除已经同步过：本机的删除记录清掉了，只有云端的那一份记着。另一台没有建过的设备也一样。
  const synced = await openNotes(t);
  synced.state.notes.sync = { bases: { ["seat-" + GAME]: { revision: 2, digest: null } }, conflicts: { [`seat-${GAME}-2`]: {} } };
  synced.dialogs.answer = false;
  await synced.arrive();
  assert.match(synced.dialogs.confirm.at(-1), /可能已经删除/);
  assert.deepEqual(synced.games(), []);
  synced.dialogs.answer = true;
  await synced.arrive(setupOf(), { role: CHEF });
  assert.deepEqual(synced.games().map(({ id }) => id), [`seat-${GAME}-3`]);
  assert.equal(synced.player(3).claim, "厨师", "agreed to on the phone a moment ago");

  const full = await openNotes(t);
  const write = full.storage.setItem;
  full.storage.setItem = (name, value) => { if (!name.startsWith("board-")) throw new Error("QuotaExceededError"); write(name, value); };
  await full.arrive();
  assert.deepEqual(full.games(), []);
  assert.match(full.dialogs.alert.at(-1), /没有建成|没有安全保存/);
  full.storage.setItem = write;
});

test("存下、读回、导出、导入之后还是同一局；摘要不变，云同步不会当成改过；旧存档不受影响", async (t) => {
  const page = await openNotes(t);
  const old = page.notes.normalizeGame({ id: "game-old", title: "以前的一局", mode: "player", playerCount: 5, players: [{ seat: 1, name: "老甲" }] }, 0);
  page.state.notes.games.push(old);
  const setup = setupOf({ players: [...people(), traveller(6, 6)] });
  await page.arrive(setup, { role: CHEF });
  const { getGameDigest } = await page.load("notes/notes-cloud-merge.js");
  // 旅行者（手动加的也一样）读回来时会补一条声明记录，所以从读回来的样子开始比。
  const again = (game) => page.notes.normalizeGame(JSON.parse(JSON.stringify(game)), 0);
  const digest = getGameDigest(again(page.game()));
  assert.equal(getGameDigest(again(again(page.game()))), digest);
  const { game: alone } = page.own.buildOwnGame({ setup: setupOf(), role: CHEF });
  assert.equal(getGameDigest(again(alone)), getGameDigest(alone));
  const backup = JSON.parse(JSON.stringify(page.notes.createAllGamesBackup()));
  const read = await page.reload();
  assert.deepEqual(read.map(({ id }) => id).sort(), ["game-old", "seat-" + GAME]);
  assert.equal(getGameDigest(read.find(({ id }) => id !== "game-old")), digest);
  assert.equal(read.find(({ id }) => id === "game-old").players[0].name, "老甲");

  const other = await openNotes(t);
  other.notes.importNotesBackup(backup);
  assert.equal(getGameDigest(other.game()), digest);
  await other.arrive(setup);
  assert.equal(other.games().length, 2, "the imported one is opened");
  assert.equal(other.state.notes.activeGameId, "seat-" + GAME);
});

test("账号里的对局没同步完也照常建，说一声可能有两局；正开着的那一局，编辑框里的先收好", async (t) => {
  const ACCOUNT = "c0ffee00-0000-4000-8000-000000000001";
  const session = JSON.stringify({ session: { access_token: "a", refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: ACCOUNT, email: "a@example.org" } } });
  const page = await openNotes(t, { stored: { "botc-notes-cloud-session-v3": session } });
  global.window.navigator = { onLine: false };
  const other = Object.assign(page.notes.createGameFromSetup({ scriptMode: "free", playerCount: 5, mode: "player" }), { id: "game-other" });
  page.state.notes.games.push(other);
  page.state.notes.activeGameId = other.id;
  const { beginPlayerEdit } = await page.load("notes/notes-player-actions.js");
  beginPlayerEdit(other.players[1].id);
  other.players[1].claim = "共情者";
  await page.arrive(setupOf(), { space: page.notes.getNotesSpaceId() });
  assert.equal(page.notes.getNotesSpaceId(), ACCOUNT);
  assert.equal(page.games().length, 2);
  assert.match(page.dialogs.alert.at(-1), /还没同步完。要是在另一台设备上已经建过，之后会看到两局/);
  assert.match(page.games().find(({ id }) => id === other.id).timeline[0].text, /2号/);
  assert.equal(page.game().timeline.length, 0);
});

test("重建的那一局读不出来：不再另建一份，也不说成是删掉了", async (t) => {
  const page = await openNotes(t);
  page.state.notes.sync = { bases: { ["seat-" + GAME]: { revision: 2, digest: null } }, conflicts: {} };
  await page.arrive();
  assert.equal(page.game().id, `seat-${GAME}-2`);
  page.notes.flushNotesState();
  const index = "botc-game-notes-v3:guest";
  const { rev } = JSON.parse(page.storage.getItem(index)).games[0];
  page.storage.removeItem(`${index}:game:${rev}`);
  page.state.notes = { ...page.state.notes, loaded: false, games: [], activeGameId: "" };
  page.notes.ensureNotesState();
  const asked = page.dialogs.confirm.length;
  await page.arrive();
  assert.match(page.dialogs.alert.at(-1), /现在读不出来。没有另建/);
  assert.deepEqual([page.games().length, page.dialogs.confirm.length], [0, asked]);
});

test("同一间房里别人的那一局：分享过来是另一局，盖不掉自己的；从文件导入的，打开前先问是不是自己的", async (t) => {
  const page = await openNotes(t);
  await page.arrive(setupOf({ mine: key(1) }), { role: IMP });
  const theirs = JSON.parse(JSON.stringify(page.notes.createAllGamesBackup()));
  page.state.notes.games = [];
  page.storage.removeItem("board-own:" + CODE);

  const mine = await openNotes(t);
  await mine.arrive();
  const id = mine.game().id;
  mine.game().players[0].notes = "我记的";
  const shared = mine.notes.readSharedGame(theirs);
  assert.notEqual(shared.id, id, "the preview finds no local game to replace");
  mine.notes.importSharedGame(theirs, { mode: "replace" });
  assert.equal(mine.games().length, 2);
  assert.equal(mine.games().find((game) => game.id === id).players[0].notes, "我记的");
  // 说书人的那一局不受影响：再收到一次还是更新同一局
  const hosted = mine.notes.createGameFromSetup({ scriptMode: "free", playerCount: 5, mode: "storyteller" });
  assert.equal(mine.notes.readSharedGame({ ...theirs, games: [{ ...hosted, id: "team-1" }], game: { ...hosted, id: "team-1" } }).id, "team-1");

  const file = await openNotes(t);
  file.notes.importNotesBackup(theirs);
  file.dialogs.answer = false;
  await file.arrive();
  assert.match(file.dialogs.confirm.at(-1), /自己是「1 号 · 甲」，不是你现在的座位/);
  assert.deepEqual(file.games().map((game) => game.id).sort(), [id, id + "-2"]);
  assert.deepEqual([file.current().id, file.current().selfSeat], [id + "-2", 3]);
  assert.ok(file.current().players.every((player) => !player.extraInfo));
  file.storage.removeItem("board-own:" + CODE);
  file.state.notes.games.sort((a, b) => (a.id < b.id ? -1 : 1));
  const asked = file.dialogs.confirm.length;
  await file.arrive();
  assert.deepEqual([file.dialogs.confirm.length, file.current().id], [asked, id + "-2"], "the one where I sit is mine");
});

test("同一个账号既主持又当玩家：先问，两份各是各的；小队对局带着场次，成就只算一局", async (t) => {
  const page = await openNotes(t);
  const round = "11111111-2222-4333-8444-555555555555";
  const hosted = Object.assign(page.notes.createGameFromSetup({ scriptMode: "free", playerCount: 5, mode: "storyteller" }), { id: "team-" + round });
  const { collectFacts } = await page.load("achievements/catalog.js");
  page.state.notes.games.push(hosted);
  page.dialogs.answer = false;
  await page.arrive(setupOf({ game: "team-" + round }));
  assert.match(page.dialogs.confirm.at(-1), /已经有你主持的这一局/);
  assert.equal(page.games().length, 1);
  page.dialogs.answer = true;
  await page.arrive(setupOf({ game: "team-" + round }));
  assert.deepEqual(page.games().map(({ id, mode }) => [id, mode]), [["seat-team-" + round, "player"], ["team-" + round, "storyteller"]]);
  const facts = collectFacts({ games: page.games(), catalog: roles });
  assert.deepEqual([facts.games, facts.storyteller], [1, 1]);
  assert.equal(collectFacts({ games: page.games().slice(0, 1), catalog: roles }).games, 1, "on its own it counts");
  const { summarize } = await page.load("statistics/summary.js");
  assert.equal(typeof summarize, "function");

  // 小队页：说书人和成员各找到自己的那一份
  const { sessionPanels } = await page.load("routes/team-sessions.js");
  const team = (host) => sessionPanels({ members: [], minimum: 5, ends: 0, rounds: [{ id: round, host, started: 0, winner: "good", finished: false, room: CODE }] });
  assert.match(team(false), new RegExp(`/notes\\?game=seat-team-${round}">我的对局<`));
  assert.doesNotMatch(team(false), /game=team-/);
  assert.match(team(true), new RegExp(`game=team-${round}">我的对局<`));
  assert.match(team(true), new RegExp(`game=seat-team-${round}">我的玩家对局<`));

  // 不是小队的：编号是由说书人那一局的 id 算出来的
  const solo = await openNotes(t);
  solo.state.notes.games.push(Object.assign(solo.notes.createGameFromSetup({ scriptMode: "free", playerCount: 5, mode: "storyteller" }), { id: "game-mine" }));
  solo.dialogs.answer = false;
  await solo.arrive(setupOf({ game: crypto.createHash("sha256").update("game-mine").digest("hex").slice(0, 32) }));
  assert.equal(solo.dialogs.confirm.length, 1);
  assert.equal(solo.games().length, 1);
});

// ---------------------------------------------------------------------------------------------------
// 手机上的按钮

const PLAYERS = phone.board.players;
const phoneSetup = (extra = {}) => ({ ready: true, game: GAME, mine: key(1), players: PLAYERS.map(({ seat, name }) => ({ key: key(seat), seat, name })),
  script: { mode: "script", id: "s001", name: "暗流<涌动>", roles: [], fabled: [] }, ...extra });
const mine = { mine: phone.seat(1) };

/** role：看过的身份。letters：说书人发来的，和 role 二选一。 */
async function openPhone(t, { role = null, letters = role ? [{ id: "l1", kind: "role", slot: "", again: false, seen: true, content: role }] : [], ...options } = {}) {
  const page = await phone.openRoom(t, { letters: true, stored: phone.saved, answers: { state: { ...mine, letters } }, ...options });
  const boxes = [];
  const pushed = [];
  global.document.body = { append() {} };
  global.document.createElement = () => {
    const nodes = new Map();
    const box = { innerHTML: "", isOpen: false, showModal() { box.isOpen = true; }, close() { box.isOpen = false; }, remove() {},
      querySelector: (selector) => nodes.get(selector) || nodes.set(selector, { checked: true, textContent: "" }).get(selector) };
    boxes.push(box);
    return box;
  };
  global.window.history = { pushState: (_state, _title, url) => pushed.push(url) };
  global.window.dispatchEvent = () => {};
  const { state } = await page.load("state.js");
  delete state.pendingRoomGame;
  await page.settle();
  return { ...page, boxes, pushed, state, open: () => page.press("own-open"), label: () => (page.data("own").hidden ? "" : page.data("own-open").textContent) };
}

test("手机：坐下之后才有按钮，核对框写明剧本、几号、存在哪里，不写身份；座位表和身份经内存传过去，不进网址", async (t) => {
  const page = await openPhone(t, { setup: phoneSetup(), role: IMP });
  assert.equal(page.label(), "建我的对局");
  assert.deepEqual(page.room.setups.map(({ action, as }) => [action, as]), [["read", "guest"]]);
  await page.tick();
  assert.equal(page.room.setups.length, 1, "asked once, not at every look");
  await page.open();
  const [box] = page.boxes;
  assert.ok(box.isOpen);
  assert.match(box.innerHTML, /暗流&lt;涌动&gt;/);
  assert.match(box.innerHTML, /1 号 · 甲/);
  assert.match(box.innerHTML, /存在这个浏览器里（没有登录）/);
  assert.doesNotMatch(box.innerHTML, /小恶魔|邪恶/);
  box.querySelector("[data-own-create]").onclick();
  await page.settle();
  assert.deepEqual(page.pushed, ["/notes"]);
  const { pendingRoomGame } = page.state;
  assert.deepEqual([pendingRoomGame.invitation, pendingRoomGame.space, pendingRoomGame.role.name, pendingRoomGame.setup.game], [phone.CODE, "", "小恶魔", GAME]);
  assert.doesNotMatch(JSON.stringify([...page.storage]), /小恶魔/, "nor is it kept on the phone");
});

test("手机：核对框和它的按钮看不出收没收到身份；真的没有，建好以后才说", async (t) => {
  const letter = { id: "l1", kind: "role", slot: "", again: false, seen: true, content: IMP };
  const phones = { 看过: [letter], 还没看: [{ ...letter, seen: false }], 没发过: [], 只有夜间信息: [{ id: "t1", kind: "tell", slot: "", again: false, seen: true, content: { day: false, number: 1, text: "话" } }] };
  const SHOWN = ["own", "own-open", "feedback", "notice", "letter", "letter-hold", "letter-tap", "letter-card", "tells", "tells-hold", "tells-tap", "tells-card"];
  const looks = {};
  for (const [name, letters] of Object.entries(phones)) {
    const steps = [];
    const page = await openPhone(t, { setup: phoneSetup(), letters });
    const look = () => steps.push([page.boxes.map(({ innerHTML, isOpen }) => [innerHTML, isOpen]), page.boxes.at(-1)?.querySelector("[data-own-result]").textContent, page.pushed.length,
      SHOWN.map((part) => [page.data(part).hidden, page.data(part).disabled, page.data(part).textContent, page.data(part).innerHTML])]);
    look();
    await page.open();
    look();
    const [box] = page.boxes;
    assert.match(box.innerHTML, /data-own-role checked>/, name);
    assert.match(box.innerHTML, /每台手机上都有这一项/);
    assert.doesNotMatch(box.innerHTML, /小恶魔|邪恶|你还没看/);

    // 刚从后台回来：勾着就要等，和有没有身份无关
    page.room.answers.state = () => new Promise(() => {});
    await page.show(true);
    await page.show(false);
    box.querySelector("[data-own-create]").onclick();
    await page.settle();
    look();
    assert.match(box.querySelector("[data-own-result]").textContent, /还在重新连接/, name);
    assert.deepEqual(page.pushed, []);
    // 不勾就不用等
    box.querySelector("[data-own-role]").checked = false;
    box.querySelector("[data-own-create]").onclick();
    await page.settle();
    look();
    assert.deepEqual([page.pushed, page.state.pendingRoomGame.role, page.state.pendingRoomGame.isRoleMissing], [["/notes"], "declined", false], name);
    looks[name] = steps;
  }
  for (const [name, steps] of Object.entries(looks)) assert.deepEqual(steps, looks.看过, name);

  for (const [name, letters] of Object.entries(phones)) {
    const page = await openPhone(t, { setup: phoneSetup(), letters });
    await page.open();
    page.boxes[0].querySelector("[data-own-create]").onclick();
    await page.settle();
    const { role, isRoleMissing } = page.state.pendingRoomGame;
    assert.deepEqual([page.pushed, role?.name, isRoleMissing], [["/notes"], name === "看过" ? "小恶魔" : undefined, name !== "看过"], name);
  }
  // 数据库里没有发身份这个功能：这间房里每台手机都没有这一项
  const old = await openPhone(t, { setup: phoneSetup(), answers: { state: mine } });
  await old.open();
  assert.doesNotMatch(old.boxes[0].innerHTML, /data-own-role|身份/);
  old.boxes[0].querySelector("[data-own-create]").onclick();
  await old.settle();
  assert.deepEqual([old.state.pendingRoomGame.role, old.state.pendingRoomGame.isRoleMissing], [null, false]);
});

test("要填身份而手上没有：建好以后说一声，之后收到、看过了再打开会问；带了身份的不说", async (t) => {
  const page = await openNotes(t);
  await page.arrive(setupOf(), { isRoleMissing: true });
  assert.equal(page.games().length, 1);
  assert.match(page.dialogs.alert.at(-1), /没有填上身份.*再点「打开我的对局」就能补上/);
  await page.arrive(setupOf(), { role: CHEF });
  assert.match(page.box().innerHTML, /填上说书人发给我的身份/);
  page.box().node("[data-own-update]").onclick();
  assert.equal(page.player(3).claim, "厨师");

  const other = await openNotes(t);
  await other.arrive(setupOf(), { role: CHEF });
  assert.deepEqual(other.dialogs.alert, []);
});

test("手机：不勾身份就不带；建过之后变成「打开」，座位变了变成「更新」，换了空间重新是「建」", async (t) => {
  const page = await openPhone(t, { setup: phoneSetup(), role: CHEF });
  await page.open();
  page.boxes[0].querySelector("[data-own-role]").checked = false;
  page.boxes[0].querySelector("[data-own-create]").onclick();
  await page.settle();
  assert.equal(page.state.pendingRoomGame.role, "declined");

  const { layoutOf } = await page.load("rooms/guest-own.js");
  const record = (extra) => page.storage.set("board-own:" + phone.CODE, JSON.stringify({ id: "seat-" + GAME, space: "", layout: layoutOf(phoneSetup()), at: Date.now(), ...extra }));
  record();
  await page.tick();
  assert.equal(page.label(), "打开我的对局");
  await page.open();
  assert.equal(page.boxes.length, 1, "opened without asking");
  assert.equal(page.state.pendingRoomGame.renamed, false);
  record({ layout: "[]" });
  await page.tick();
  assert.equal(page.label(), "座位有调整，更新我的对局");
  await page.open();
  assert.equal(page.state.pendingRoomGame.renamed, true);
  record({ space: phone.ACCOUNT });
  await page.tick();
  assert.equal(page.label(), "建我的对局");
  await page.open();
  assert.match(page.boxes.at(-1).innerHTML, /之前建的那一局在登录的账号里/);
});

test("手机：迁移没执行时没有按钮，也不再问；座位表没准备好就慢慢再看", async (t) => {
  const none = await openPhone(t);
  assert.equal(none.label(), "");
  for (let index = 0; index < 3; index += 1) await none.tick();
  assert.equal(none.room.setups.length, 1);
  assert.equal(none.data("feedback").textContent, "");

  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const late = await openPhone(t, { setup: { ready: false } });
  assert.equal(late.label(), "");
  await late.tick();
  assert.equal(late.room.setups.length, 1);
  now += 4500;
  late.room.setup = phoneSetup();
  await late.tick();
  assert.equal(late.label(), "建我的对局");
  // 点的时候刚好在换座
  late.room.setup = { ready: false };
  await late.open();
  assert.match(late.data("feedback").textContent, /刚有变动/);
  assert.equal(late.boxes.length, 0);

  const old = await openPhone(t, { old: true, letters: false, answers: { mine: { seat: 1, memo: "" } } });
  assert.deepEqual([old.label(), old.room.setups.length], ["", 0], "the oldest database has nobody to ask");
});

test("手机：第一次读座位表时断网、服务器出错：不当成没有这个功能，恢复之后不用刷新就有按钮", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (const broken of [() => { throw new TypeError("Failed to fetch"); }, () => phone.failure("boom", "", 500)]) {
    const page = await openPhone(t, { setup: broken });
    assert.deepEqual([page.label(), page.room.setups.length, page.data("feedback").textContent], ["", 1, ""]);
    now += 4500;
    await page.tick();
    assert.deepEqual([page.label(), page.room.setups.length], ["", 2], "still broken: asked again");
    now += 9000;
    page.room.setup = phoneSetup();
    await page.tick();
    assert.equal(page.label(), "建我的对局");
  }
});

test("手机：没坐下、退出之后没有按钮；说书人的页面开在同一个浏览器里就不建", async (t) => {
  const page = await openPhone(t, { setup: phoneSetup() });
  page.storage.set("notes-room-page:" + phone.CODE, "tab");
  page.storage.set(`notes-room-page:${phone.CODE}:tab`, String(Date.now() + 30000));
  await page.open();
  assert.match(page.data("feedback").textContent, /会打断房间同步/);
  assert.equal(page.boxes.length, 0);
  page.storage.set(`notes-room-page:${phone.CODE}:tab`, String(Date.now() - 1));
  await page.open();
  assert.equal(page.boxes.length, 1);
  page.room.answers.state = {};
  await page.tick();
  assert.equal(page.label(), "");
  assert.equal(page.boxes[0].isOpen, false, "the box goes with the seat");
});

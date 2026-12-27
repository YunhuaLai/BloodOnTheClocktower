// 「更多」：对局顶栏放不下的工具都在这里，一样不能少。两种视角共用；说书人的少几样，隐藏私密信息时再少几样。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openNotesDom } = require("./fixtures/notes-dom");

const role = (id, name, type, more = {}) => ({ id, name, type, ability: `${name}的能力。`, abilityData: {}, ...more });
const roles = [role("r001", "厨师", "townsfolk"), role("r002", "共情者", "townsfolk"), role("r021", "小恶魔", "demon"), role("r022", "投毒者", "minion"),
  role("r130", "乞丐", "traveller"), role("r131", "枪手", "traveller"), role("r700", "灯神", "fabled")];
const scripts = [{ id: "s001", name: "暗流涌动", roleIds: roles.map(({ id }) => id) }];
const setup = { scriptMode: "script", scriptId: "s001", playerCount: 7 };
const DAY_2 = { phaseType: "day", phaseNumber: 2 };
const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const open = (t, options = {}) => openNotesDom(t, { roles, scripts, setup, phase: DAY_2, ...options });

const text = (element) => (element?.textContent || "").replace(/\s+/g, " ").trim();
const openMore = (page) => { if (!page.sheet()) page.tap("open-menu", "更多工具"); };
/** Every button and link of 更多 in its order, by its words (a row has its value after them). */
const items = (page) => {
  openMore(page);
  return page.sheet().querySelectorAll("button, a").filter((item) => item.dataset.notesAction !== "close-menu")
    .map((item) => text(/notes-(?:tile|menu-row)/.test(item.className) ? item.querySelector("span") : item));
};
const about = (page) => page.sheet().querySelector(".notes-more-about").children.filter((child) => child.tag).map(text);
const hint = (page) => page.sheet().querySelectorAll(".notes-menu-hint").map(text);
const linkTo = (page, label) => page.sheet().querySelectorAll("a").find((link) => text(link).startsWith(label))?.getAttribute("href");

const TILES = ["计时器和常亮", "剧本", "角色百科", "待确认 0", "交换座位", "重做"];
const ROWS = ["旅行者和传奇角色", "分享这一局", "导出", "保存"];
const THEME = "外观：自动浅色深色";

test("更多 has every tool of a player's game, also once it is over and put away", async (t) => {
  const page = await open(t);
  assert.deepEqual(items(page), [...TILES, ...ROWS, "历史回放", THEME, "结束对局", "结束并归档", "删除这局"]);
  assert.deepEqual(about(page), ["第 1 局", "暗流涌动，7 人，玩家视角", "镇民 5 / 外来者 0 / 爪牙 1 / 恶魔 1"]);
  assert.equal(linkTo(page, "角色百科"), "/roles", "the site's header is not shown in a game");

  // 结束 leaves it open: what comes next is in it.
  page.tap("game-end");
  const review = ["复盘报告", "赛后结算", "历史回放", "用当前判断修正历史判断"];
  assert.deepEqual(items(page), [...TILES, ...ROWS, ...review, THEME, "继续对局", "归档", "删除这局"]);
  assert.match(about(page)[1], /，已结束$/);
  assert.match(text(page.find("open-phase-picker", "当前阶段")), /^白天 2 ?已结束$/, "and the bar says so");
  page.tap("game-archive");
  assert.deepEqual(items(page).slice(-3), ["继续对局", "取消归档", "删除这局"]);
  assert.match(about(page)[1], /，已归档$/);
  page.tap("close-menu", "收起");
  assert.equal(page.sheet(), null);
  assert.match(text(page.find("open-phase-picker", "当前阶段")), /^白天 2 ?已归档$/);
});

test("the bar and its 更多 are on every tab, over the hidden page only the timers", async (t) => {
  const page = await open(t);
  const bar = () => page.app.querySelector(".notes-game-bar").querySelectorAll("button").filter((button) => !button.closest(".notes-timer-strip")).map((button) => button.getAttribute("aria-label"));
  for (const tab of ["玩家", "时间线", "推理"]) {
    page.tap("switch-tab", tab);
    assert.deepEqual(bar(), ["返回对局列表", "撤销", "上一阶段", "当前阶段：白天 2，点按选择阶段", "下一阶段", "防窥", "更多工具"], tab);
    assert.ok(items(page).length > 10, tab);
    page.tap("close-menu");
  }
  page.tap("privacy", "防窥");
  assert.deepEqual(page.app.querySelectorAll("button").map(text).filter(Boolean), ["显示笔记", "计时器和常亮"]);
  assert.doesNotMatch(text(page.app), /第 1 局|白天|1号/);
  page.tap("open-menu", "计时器和常亮");
  assert.equal(page.sheet().dataset.notesSheet, "timers");
  page.tap("close-menu");
  page.tap("privacy", "显示笔记");
  assert.ok(page.app.querySelector(".notes-game-bar"));
});

test("a running clock shows its time on every tab and over the hidden page", async (t) => {
  const page = await open(t);
  page.tap("open-menu", "更多工具");
  page.tap("open-menu", "计时器和常亮");
  const start = page.sheet().querySelectorAll("button").find((button) => /^timer-/.test(button.dataset.notesAction) && /开始/.test(text(button)));
  assert.ok(start, "a clock can be started here");
  page.press(start);
  page.tap("close-menu");
  const strip = () => { const node = page.app.querySelector("#notesTimerStrip"); return node.hidden ? "" : text(node); };
  for (const tab of ["玩家", "时间线", "推理"]) {
    page.tap("switch-tab", tab);
    assert.match(strip(), /\d+:\d\d/, tab);
  }
  page.tap("privacy", "防窥");
  assert.match(strip(), /\d+:\d\d/, "hidden");
});

test("each tile and row opens its own sheet, which closes again", async (t) => {
  const page = await open(t);
  page.game().checklist = [{ text: "问 3 号", playerId: "", done: false }, { text: "问过了", playerId: "", done: true }];
  page.render();
  const sheets = { "计时器和常亮": "timers", "剧本": "script", "待确认 1": "checklist", "交换座位": "swap", "旅行者和传奇角色": "room-roles" };
  for (const [label, id] of Object.entries(sheets)) {
    openMore(page);
    page.tap("open-menu", label);
    assert.equal(page.sheet().dataset.notesSheet, id);
    assert.equal(page.app.querySelectorAll("[data-notes-sheet]").length, 1, "one sheet at a time");
    page.tap("close-menu", "收起");
    assert.equal(page.sheet(), null, id);
  }
  openMore(page);
  page.tap("open-menu", "剧本");
  assert.match(text(page.sheet()), /厨师的能力。.*小恶魔的能力。/);
  page.tap("close-menu");
  openMore(page);
  page.tap("open-menu", "待确认");
  assert.deepEqual(page.sheet().querySelectorAll('input[type="text"]').map((field) => field.value), ["问 3 号", "问过了", ""]);
});

test("travellers come and go in their sheet, the fabled of the script are named there", async (t) => {
  const page = await open(t);
  page.game().fabledRoleIds = ["r700"];
  const openTravellers = () => { openMore(page); page.tap("open-menu", "旅行者和传奇角色"); };
  openTravellers();
  assert.match(text(page.sheet()), /可在开局后加入/);
  page.app.querySelector("#travellerRoleInput").value = "乞丐";
  page.tap("add-traveller", "添加");
  assert.equal(page.game().players.length, 8);
  assert.match(text(page.sheet()), /1 位在场8号 乞丐（第 2 天加入）/, "the sheet is still there");
  page.tap("close-menu");
  assert.match(about((openMore(page), page))[1], /^暗流涌动，7 人，旅行者 1，/);
  page.tap("open-menu", "旅行者和传奇角色");
  page.tap("remove-traveller", "移除8号旅行者");
  assert.equal(page.game().players.length, 7);
});

test("ways back: to the room the seats came from, and to the team", async (t) => {
  const page = await open(t);
  openMore(page);
  assert.deepEqual([linkTo(page, "回到房间"), linkTo(page, "返回小队")], [undefined, undefined]);
  const previous = global.localStorage;
  global.localStorage = global.window.localStorage;
  t.after(() => { global.localStorage = previous; });
  const { rememberRoom } = await page.load("rooms/guest-store.js");
  page.storage.set(`board-own:${CODE}`, JSON.stringify({ id: page.game().id, space: page.notes.getNotesSpaceId(), at: Date.now() }));
  rememberRoom(CODE, "3 号 · 丙");
  page.render();
  assert.equal(linkTo(page, "回到房间"), `/board#room-${CODE}`);

  page.game().id = `team-${CODE}`;
  page.state.notes.activeGameId = page.game()?.id || `team-${CODE}`;
  page.render();
  assert.equal(linkTo(page, "返回小队 · 发布复盘"), `/teams?round=${CODE}`);
});

test("looking back at a phase: its judgements can be corrected, or it says that none were kept", async (t) => {
  const page = await open(t, { phase: { phaseType: "night", phaseNumber: 1 } });
  page.tap("advance-phase", "下一阶段");
  page.tap("advance-phase", "下一阶段");
  assert.ok(!items(page).includes("用当前判断修正历史判断"));
  assert.deepEqual(hint(page), []);
  page.tap("close-menu");
  page.tap("advance-phase", "上一阶段");
  assert.ok(items(page).includes("用当前判断修正历史判断"));
  assert.deepEqual(hint(page), []);
  page.game().phaseSnapshots = {};
  page.render();
  assert.ok(!items(page).includes("用当前判断修正历史判断"));
  assert.deepEqual(hint(page), ["该阶段没有快照，无法还原当时的判断。"]);
});

test("deleting asks first, and leads back to the list", async (t) => {
  const page = await open(t);
  page.dialogs.answer = false;
  openMore(page);
  page.tap("delete-game", "删除这局");
  assert.equal(page.dialogs.confirm.length, 1);
  assert.equal(page.state.notes.games.length, 1);
  page.dialogs.answer = true;
  openMore(page);
  page.tap("delete-game", "删除这局");
  assert.equal(page.state.notes.games.length, 0);
  assert.equal(page.state.notes.ui.screen, "home");
});

test("a storyteller's 更多: no script, saving or deleting; less again while the private information is hidden", async (t) => {
  const page = await open(t);
  Object.assign(page.game(), { mode: "storyteller", checklist: [{ text: "机密待办", playerId: "", done: false }] });
  page.game().players[0].trueRole = "小恶魔";
  page.state.notes.ui.activeTab = "storyteller";
  page.render();
  const endings = [THEME, "结束对局", "结束并归档"];
  assert.deepEqual(items(page), ["计时器和常亮", "角色百科", "待确认 1", "交换座位", "重做", "记一条信息", "多人房间", "隐藏私密信息", "旅行者和传奇角色", "分享这一局", "历史回放", ...endings]);
  page.state.notes.ui.menu = "script";
  page.render();
  assert.equal(page.sheet(), null, "what the script marks as 已出现 looks at the true roles");

  const { toggleStoryShield } = await page.load("notes/notes-story-shield.js");
  toggleStoryShield(page.game());
  page.render();
  assert.deepEqual(items(page), ["计时器和常亮", "角色百科", "交换座位", "重做", "多人房间", "显示私密信息", "旅行者和传奇角色", "分享这一局", ...endings]);
  assert.deepEqual(hint(page), ["私密信息隐藏时，历史回放也不显示。"]);
  page.game().endedAt = "2026-12-27T01:00:00.000Z";
  page.render();
  assert.deepEqual(items(page), ["计时器和常亮", "角色百科", "交换座位", "重做", "多人房间", "显示私密信息", "旅行者和传奇角色", "分享这一局", THEME, "继续对局", "归档"]);
  for (const menu of ["more", "room-roles", "swap", "timers", "record", "checklist"]) {
    page.state.notes.ui.menu = menu;
    page.render();
    assert.doesNotMatch(text(page.app), /机密|小恶魔/, menu);
    assert.equal(Boolean(page.sheet()), !["record", "checklist"].includes(menu), menu);
  }
});

test("a row of the list has a line of its own only when there is something to say", async (t) => {
  const page = await open(t);
  Object.assign(page.game().players[1], { extraInfo: "首夜报 3/8" });
  page.render();
  const rows = page.app.querySelectorAll(".notes-seat-row");
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((row) => text(row.querySelector(".notes-seat-note"))), ["", "首夜报 3/8", "", "", "", "", ""]);
  assert.equal(rows[2].querySelector(".notes-seat-note"), null);
});

test("a wide window has the timers and 重做 on the bar too", async (t) => {
  const page = await open(t, { isWide: true });
  const words = page.app.querySelector(".notes-game-bar-end").querySelectorAll("button").map((button) => text(button) || button.getAttribute("aria-label"));
  assert.deepEqual(words, ["撤销", "重做", "计时器", "防窥", "更多工具"]);
  assert.equal(text(page.app.querySelector(".notes-game-bar-title")), "第 1 局暗流涌动，7 人");
  assert.ok(items(page).length > 10);
});

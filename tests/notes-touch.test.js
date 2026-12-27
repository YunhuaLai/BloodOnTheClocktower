// 手机上点按时的几处：打着字去点按钮、矮屏上的圆桌、弹层后面的警告、坐满的圆桌、推理的进度。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openNotesDom } = require("./fixtures/notes-dom.js");

const FULL_TABLE = { setup: { scriptMode: "free", playerCount: 15, selfSeat: 7 }, phase: { phaseType: "day", phaseNumber: 2 } };

test("打着自称去点同一行的按钮：字和点按都算数，焦点落在点的那个按钮上，不回到输入框", async (t) => {
  const page = await openNotesDom(t);
  const claim = () => page.app.querySelector(`.notes-seat-claim[data-player-id="${page.player(3).id}"]`);
  for (const [name, action, label, read] of [
    ["厨师", "cycle-player-field", "3号位判断", (player) => player.alignment],
    ["士兵", "set-player-field", "3号位醉/毒", (player) => player.condition],
    ["圣徒", "cycle-player-field", "3号位状态", (player) => player.status],
  ]) {
    const before = read(page.player(3));
    await page.type(claim(), name, { leave: false });
    page.tap(action, label);
    assert.equal(page.player(3).claim, name);
    assert.notEqual(read(page.player(3)), before, label);
    assert.equal(document.activeElement, page.find(action, label), "the one on the page now");
  }
});

test("没在打字时点按钮：不替浏览器移动焦点", async (t) => {
  const page = await openNotesDom(t);
  page.tap("cycle-player-field", "3号位判断");
  assert.equal(document.activeElement, document.body);
});

test("创建页改完板子名字直接点「创建」：离开输入框不重画，按钮还是手指按下去的那个", async (t) => {
  const page = await openNotesDom(t, { roles: [{ id: "r1", name: "厨师", type: "townsfolk" }, { id: "r2", name: "小恶魔", type: "demon" }] });
  page.tap("go-home");
  page.tap("new-game");
  page.tap("set-setup-script-mode", "自选角色");
  for (const name of ["厨师", "小恶魔"]) page.tap("toggle-setup-custom-role", name);
  const button = page.find("create-game");
  await page.type('[name="scriptName"]', "周五的板子");
  assert.equal(page.find("create-game"), button, "drawn again between the press and the click, the tap is lost");
  page.press(button);
  assert.equal(page.game().scriptName, "周五的板子");
  assert.equal(page.state.notes.ui.screen, "game");
});

/** 屏幕高 600：顶栏到 57，底栏从 464 开始，选中的座位下面那块在 [top, bottom]，跟着页面滚。 */
async function openLowScreen(t, { top, bottom, isWide = false, ...options }) {
  const page = await openNotesDom(t, { isWide, ...options });
  const { MiniElement } = await import("./fixtures/mini-dom.mjs");
  let scrolled = 0;
  window.scrollBy = ({ top: by }) => { scrolled += by; };
  const { getBoundingClientRect, scrollIntoView } = MiniElement.prototype;
  MiniElement.prototype.getBoundingClientRect = function () {
    if (this.matches(".notes-game-bar")) return { top: 0, bottom: 57 };
    if (this.matches(".notes-dock")) return { top: 464, bottom: 600 };
    return { top: top - scrolled, bottom: bottom - scrolled };
  };
  MiniElement.prototype.scrollIntoView = function (options) { scrolled += 1; this.scrollOptions = options; };
  t.after(() => Object.assign(MiniElement.prototype, { getBoundingClientRect, scrollIntoView }));
  return { page, scrolled: () => scrolled };
}

test("矮屏上点了圆桌的座位：页面往上走，刚好露出下面那块；露得出来的时候不动", async (t) => {
  for (const [place, expected] of [
    [{ top: 486, bottom: 691 }, 227],
    [{ top: 200, bottom: 405 }, 0],
    [{ top: 486, bottom: 1200 }, 429], // 比中间那段还高：它的开头停在顶栏下面
  ]) {
    await t.test(JSON.stringify(place), async (t) => {
      const { page, scrolled } = await openLowScreen(t, place);
      page.tap("set-player-view", "圆桌");
      page.tap("select-seat", "5");
      assert.equal(scrolled(), expected);
      assert.equal(page.state.notes.ui.ringPlayerId, page.player(5).id);
    });
  }
});

test("宽屏的圆桌自己一栏，没有底栏：只滚那一栏", async (t) => {
  const { page } = await openLowScreen(t, { top: 486, bottom: 691, isWide: true });
  page.tap("select-seat", "5");
  assert.deepEqual(page.app.querySelector("section.notes-seat-panel").scrollOptions, { block: "nearest", behavior: "instant" });
});

// 说书人的圆桌：选中后下面那块是 section，走法一样；宽屏时填写项在圆桌旁边（aside），页面不动。
for (const [stage, phase] of [["分配身份", { phaseType: "night", phaseNumber: 1 }], ["白天的魔典", { phaseType: "day", phaseNumber: 2 }]]) {
  test(`说书人的圆桌（${stage}）：矮屏上走到编辑区，点一个座位只是选中他；宽屏不动`, async (t) => {
    for (const [place, expected] of [[{ top: 486, bottom: 635 }, 171], [{ top: 200, bottom: 349 }, 0], [{ top: 486, bottom: 635, isWide: true }, 0]]) {
      await t.test(JSON.stringify(place), async (t) => {
        const { page, scrolled } = await openLowScreen(t, { ...place, setup: { scriptMode: "free", playerCount: 7, mode: "storyteller" }, phase });
        page.state.notes.ui.activeTab = "storyteller";
        page.state.notes.ui.playerView = "table";
        page.render();
        const saved = JSON.stringify(page.game());
        page.tap("select-seat", "5");
        assert.equal(scrolled(), expected);
        assert.equal(page.state.notes.ui.ringPlayerId, page.player(5).id);
        assert.equal(Boolean(page.app.querySelector("section.notes-seat-panel")), !place.isWide);
        assert.equal(JSON.stringify(page.game()), saved, "picking a seat changes nothing in the game");
      });
    }
  });
}

test("说书人圆桌下面点「改身份」：原来的名字整个选中，直接打字就是换掉", async (t) => {
  const roles = [{ id: "r1", name: "士兵", type: "townsfolk" }, { id: "r2", name: "厨师", type: "townsfolk" }];
  const page = await openNotesDom(t, { roles, setup: { scriptMode: "free", playerCount: 7, mode: "storyteller" }, phase: { phaseType: "day", phaseNumber: 2 } });
  Object.assign(page.state.notes.ui, { activeTab: "storyteller", playerView: "table" });
  page.player(3).trueRole = "士兵";
  page.render();
  page.tap("select-seat", "3");
  page.tap("select-story-player", "改身份");
  const field = document.activeElement;
  assert.equal(field.dataset.field, "trueRole");
  // 键盘打字只换掉选中的那一段；没选中时光标在最前面。
  const { value, selectionStart = 0, selectionEnd = 0 } = field;
  await page.type(field, value.slice(0, selectionStart) + "厨" + value.slice(selectionEnd));
  assert.equal(page.player(3).trueRole, "厨");
  // 重画以后不再选一遍，不然接着打的字会盖掉前面的。
  field.focus();
  page.render();
  assert.notEqual(document.activeElement.selectionEnd, 2);

  page.tap("close-story-player");
  page.tap("select-seat", "4");
  page.tap("select-story-player", "选身份");
  assert.equal(document.activeElement.value, "");
  // 从魔典点开座位的，焦点在关闭按钮上，不替他选字。
  page.tap("close-story-player");
  page.tap("select-story-player", "更多");
  assert.notEqual(document.activeElement.dataset.sheetClose, undefined);
});

test("弹层开着时存不下：弹层上面也有那条警告，重试成功就没了；读屏软件只念页面上的那一条", async (t) => {
  const page = await openNotesDom(t);
  const alerts = () => page.app.querySelectorAll("[data-notes-save-alert]").filter((slot) => !slot.hidden);
  const { setItem } = window.localStorage;
  page.tap("open-player", "编辑3号位");
  assert.equal(alerts().length, 0);
  window.localStorage.setItem = () => { throw new Error("full"); };
  page.tap("set-player-field", "坏");
  assert.equal(page.notes.flushNotesState(), false);
  const own = page.sheet().querySelector("[data-notes-save-alert]");
  assert.equal(own.hidden, false, "it comes up under the open sheet, without another redraw");
  assert.match(own.textContent, /最近的修改没有保存到本机/);
  assert.deepEqual(alerts().map((slot) => slot.getAttribute("role")), ["alert", null]);

  page.tap("close-player-sheet");
  page.tap("open-menu", "更多");
  assert.match(page.sheet().textContent, /最近的修改没有保存到本机/);
  assert.equal(document.activeElement.closest("[data-notes-save-alert]"), null, "the sheet still opens on its own first button");
  window.localStorage.setItem = setItem;
  page.tap("retry-save", "", page.sheet());
  assert.equal(alerts().length, 0);

  window.localStorage.setItem = () => { throw new Error("full"); };
  page.tap("close-menu");
  page.tap("cycle-player-field", "3号位判断");
  page.notes.flushNotesState();
  page.tap("open-menu", "更多");
  page.tap("go-home", "去删除旧对局", page.sheet());
  assert.equal(page.sheet(), null);
  assert.equal(page.state.notes.ui.screen, "home");
  window.localStorage.setItem = setItem;
});

test("防窥时页面上没有警告，打开的计时器弹层里也没有", async (t) => {
  const page = await openNotesDom(t);
  page.tap("privacy");
  page.tap("open-menu", "计时器");
  assert.ok(page.sheet());
  assert.equal(page.app.querySelector("[data-notes-save-alert]"), null);
});

test("超过 15 个座位：每个座位只挂最要紧的两个标记，别的写在选中后的下面，读屏软件照样听得全", async (t) => {
  const page = await openNotesDom(t, FULL_TABLE);
  const { createDefaultPlayer } = page.notes;
  const { players } = page.game();
  const seat = (number) => page.app.querySelector(`.notes-ring-seat[data-player-id="${page.player(number).id}"]`);
  const marks = (number) => [...seat(number).querySelectorAll(".notes-ring-notes b")].map((mark) => mark.textContent);
  const fill = () => {
    Object.assign(page.player(7), { alignment: "evil", condition: "poisoned", tags: ["demon", "conflict"] });
    Object.assign(page.player(2), { alignment: "suspect", status: "executed", death: { cause: "execution", phaseType: "day", phaseNumber: 1 }, condition: "poisoned" });
    page.player(3).tags = ["demon"];
  };
  fill();
  page.tap("set-player-view", "圆桌");
  assert.deepEqual(marks(7), ["自己", "魔?", "坏", "醉/毒"], "15 seats: as before");

  players.push(Object.assign(createDefaultPlayer(16), { isTraveller: true, joinedDay: 1 }));
  page.render();
  assert.deepEqual(marks(7), ["坏", "醉"]);
  assert.deepEqual(marks(2), ["疑", "处1"]);
  assert.deepEqual(marks(3), ["魔?"]);
  assert.deepEqual(marks(16), ["旅"]);
  assert.match(seat(7).getAttribute("aria-label"), /自己.*判断坏.*醉\/毒.*标签恶魔\?、冲突/);
  page.tap("select-seat", "7");
  assert.match(page.app.querySelector(".notes-seat-panel-note").textContent, /自己；恶魔\?；冲突/);
});

test("推理算着的时候，进度写在标题下面，不把整块换成贴边的一行字", async (t) => {
  const page = await openNotesDom(t, { roles: [{ id: "r1", name: "厨师", type: "townsfolk" }] });
  page.state.catalog.fullLoaded = true;
  const panel = { id: "", outerHTML: "", progress: { textContent: "" }, querySelector: (selector) => (selector === "[data-analysis-progress]" ? panel.progress : null) };
  document.getElementById = (id) => Object.assign(panel, { id });
  const workers = [];
  global.Worker = class {
    constructor() { workers.push(this); }
    addEventListener(type, listener) { this[`on${type}`] = listener; }
    postMessage(message) { this.message = message; }
    terminate() {}
  };
  t.after(() => { delete global.Worker; });
  page.tap("switch-tab", "推理");
  const header = page.app.querySelector(".notes-analysis-header");
  assert.ok(header.querySelector("[data-analysis-progress]"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(workers.length, 1);
  const { onmessage, message } = workers[0];
  onmessage({ data: { id: message.id, progress: { checked: 1, total: 80 } } });
  assert.equal(panel.progress.textContent, "正在复核局势 1 / 80");
  assert.equal(panel.textContent, undefined);
  onmessage({ data: { id: message.id, analysis: { setup: { minion: 1, demon: 1 }, observations: [], unsupported: [], results: [], signals: [], worldsChecked: 0 } } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(panel.outerHTML, /这里会列出可能的局势/);
});

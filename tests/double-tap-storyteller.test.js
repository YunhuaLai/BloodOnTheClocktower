// 说书人这边连点两下（double-tap.js）：换掉整屏、开关占满整屏的框以后，同一处的第二下不能落在新画出来的东西上。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page.js");
const { openNotesDom } = require("./fixtures/notes-dom.js");
const { openHost, settle } = require("./fixtures/room-host.js");

/** 一根手指：down 换一处按下去（上一次换屏的那一处不能替这一次挡着），again 是同一处紧接着的第二下，返回它算不算数。 */
async function finger(load) {
  const { watchDoubleTaps } = await load("double-tap.js");
  const listeners = {};
  watchDoubleTaps({ addEventListener: (type, listener) => { listeners[type] = listener; } });
  const place = { clientX: 0, clientY: 30 };
  const event = (gap = 0) => {
    const result = { ...place, detail: 1, timeStamp: performance.now() + gap, counts: true, preventDefault() {}, stopImmediatePropagation() { result.counts = false; } };
    return result;
  };
  return {
    down() {
      place.clientX += 100;
      listeners.pointerdown(event());
    },
    key: () => listeners.keydown({ key: "Escape" }),
    again(gap = 150) {
      const second = event(gap);
      listeners.click(second);
      return second.counts;
    },
  };
}

test("隐藏和显示私密信息以后，同一处的第二下不算；换阶段照旧可以连点", async (t) => {
  const page = await openNotesDom(t, { setup: { scriptMode: "free", playerCount: 7, mode: "storyteller" }, phase: { phaseType: "day", phaseNumber: 2 } });
  page.state.notes.ui.activeTab = "storyteller";
  const { renderNotesPage } = await page.load("notes/notes-shell.js");
  renderNotesPage();
  const { down, again } = await finger(page.load);
  const press = (action, text) => { down(); page.tap(action, text); };
  for (const text of ["隐藏私密信息", "显示私密信息"]) {
    press("toggle-story-privacy", text);
    assert.equal(again(), false, text);
    assert.equal(again(600), true, `${text}: a tap for the new screen`);
  }
  press("advance-phase", "上一阶段");
  assert.equal(again(), true);
});

test("打开和收起座位的弹层以后，同一处的第二下不算；弹层里连着点照旧", async (t) => {
  const page = await openNotesDom(t, { setup: { scriptMode: "free", playerCount: 7, mode: "storyteller" }, phase: { phaseType: "day", phaseNumber: 2 } });
  page.state.notes.ui.activeTab = "storyteller";
  const { renderNotesPage } = await page.load("notes/notes-shell.js");
  const { isStoryShielded } = await page.load("notes/notes-story-shield.js");
  renderNotesPage();
  const { down, again, key } = await finger(page.load);
  const press = (action, text) => { down(); page.tap(action, text); };
  press("select-story-player");
  assert.ok(page.app.querySelector('[data-notes-sheet="story-player"]'));
  assert.equal(again(), false, "打开以后，手指下可能是「死亡」「中毒」");
  assert.equal(again(600), true);
  press("set-story-field", "中毒");
  assert.equal(again(), true, "同一个弹层里重画，不算换屏");
  press("close-story-player");
  assert.equal(page.app.querySelector("[data-notes-sheet]"), null);
  assert.equal(again(), false, "收起以后，手指下可能是「隐藏私密信息」");
  assert.equal(again(600), true);
  assert.equal(isStoryShielded(page.game()), false);
  // 按 Esc 收起，马上再点原来的座位：不是连点。
  press("select-story-player");
  key();
  page.tap("close-story-player");
  assert.equal(again(), true);
});

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const guideRoles = fs.readdirSync(ROLE_DIR).filter((name) => /^r0(0\d|1\d|2[0-2])-/.test(name)).map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));

test("提前天亮、进入夜晚以后，同一处的第二下不算，点不开魔典的座位；向导里一步接一步照旧可以快点", async (t) => {
  const page = await openGuide(t, {
    roles: guideRoles,
    seats: { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" },
    phase: { phaseType: "night", phaseNumber: 2 },
  });
  const { down, again } = await finger(page.load);
  const press = (action, text) => { down(); page.tap(action, text); };
  press("guide-skip");
  assert.equal(again(400), true, "隔 0.4 秒点下一步的跳过");
  press("guide-finish");
  assert.equal(page.current().phaseType, "day");
  assert.equal(again(), false, "提前天亮");
  assert.equal(again(600), true);
  press("begin-night");
  assert.equal(page.current().phaseType, "night");
  assert.equal(again(), false, "进入夜晚");
  assert.equal(again(600), true);
});

test("房间面板：打开、点开座位、核对身份和关掉以后，同一处的第二下都不算", async (t) => {
  const roles = [{ id: "r004", name: "厨师", type: "townsfolk", ability: "厨师的能力。", abilityData: {} }];
  const page = await openHost(t, { letters: true, roles, seats: { 1: { name: "甲", trueRole: "厨师" } } });
  page.server.seats[0].claim = "claim-1";
  const { down, again } = await finger(page.load);
  /** 按着做一件事；下一件事隔得够久。 */
  const once = async (name, run) => {
    down();
    await run();
    await settle();
    assert.equal(again(), false, name);
    assert.equal(again(600), true, `${name}：看清了再点`);
  };
  await once("打开面板", () => page.press());
  const [panel] = page.dialogs;
  let box = null;
  await once("点开座位", () => { box = page.openSeat("claim-1"); });
  await once("返回面板", () => box.querySelector("[data-seat-close]").onclick());
  await once("给大家发身份", () => panel.querySelector("[data-letters-all]").onclick());
  assert.notEqual(page.dialogs.at(-1), box, "the letters are on the screen to be looked at");
  await once("取消", () => page.dialogs.at(-1).querySelector("[data-letters-cancel]").onclick());
  assert.equal(page.server.calls.filter(({ name, action }) => name.includes("send") && action === "send").length, 0, "nothing went out unseen");
  // 「停止认领」做完，原处就是「重新开放认领」
  await once("停止认领", () => panel.querySelector("[data-lock]").onclick());
  assert.deepEqual(page.server.calls.filter(({ action }) => action === "lock").map(({ payload }) => payload.open), [false]);
  await once("关掉面板", () => panel.querySelector("[data-hide-room]").onclick());
});

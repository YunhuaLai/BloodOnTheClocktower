// 说书人这边连点两下（double-tap.js）：换掉整屏、开关占满整屏的框以后，同一处的第二下不能落在新画出来的东西上。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openNotesDom } = require("./fixtures/notes-dom.js");
const { openHost, settle } = require("./fixtures/room-host.js");

const PLACE = { clientX: 40, clientY: 30 };

/** 一根手指：down 按下去，again 是同一处紧接着的第二下，返回它算不算数。 */
async function finger(load) {
  const { watchDoubleTaps } = await load("double-tap.js");
  const listeners = {};
  watchDoubleTaps({ addEventListener: (type, listener) => { listeners[type] = listener; } });
  const event = (gap = 0) => {
    const result = { ...PLACE, detail: 1, timeStamp: performance.now() + gap, counts: true, preventDefault() {}, stopImmediatePropagation() { result.counts = false; } };
    return result;
  };
  return {
    down: () => listeners.pointerdown(event()),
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
  await once("关掉面板", () => panel.querySelector("[data-hide-room]").onclick());
});

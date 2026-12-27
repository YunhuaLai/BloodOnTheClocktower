// 连点两下：第一下换掉整屏以后，同一处的第二下不能落在新画出来的东西上（double-tap.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openNotesDom } = require("./fixtures/notes-dom.js");

/** 打开着一局的对局页，和一根手指：press 点一个按钮，again 是隔一会儿的下一下，返回这一下算不算数。 */
async function openWithFinger(t) {
  const page = await openNotesDom(t, { phase: { phaseType: "day", phaseNumber: 2 } });
  const { watchDoubleTaps } = await page.load("double-tap.js");
  const listeners = {};
  watchDoubleTaps({ addEventListener: (type, listener, isCapture) => {
    assert.equal(isCapture, true, `${type}: before the page's own listeners`);
    listeners[type] = listener;
  } });
  const fire = (type, event) => {
    let counts = true;
    listeners[type]({ detail: 1, preventDefault() { counts = false; }, stopImmediatePropagation() { counts = false; }, ...event });
    return counts;
  };
  const PLACE = { clientX: 245, clientY: 430 };
  return {
    page, fire,
    press(action, text) {
      fire("pointerdown", { ...PLACE, timeStamp: performance.now() });
      page.tap(action, text);
    },
    again({ gap = 150, dx = 0, dy = 0, ...more } = {}) {
      const event = { clientX: PLACE.clientX + dx, clientY: PLACE.clientY + dy, timeStamp: performance.now() + gap, ...more };
      if (!more.isKey) fire("pointerdown", event);
      const isPressed = more.isKey || fire("mousedown", event);
      const counts = fire("click", event);
      assert.equal(isPressed, counts, "a field does not get the focus either");
      return counts;
    },
  };
}

test("打开一局、换列表和圆桌、换页、返回、创建、遮挡以后，同一处的第二下不算", async (t) => {
  const { page, press, again } = await openWithFinger(t);
  const steps = [
    ["set-player-view", "圆桌"], ["set-player-view", "列表"], ["switch-tab", "时间线"], ["switch-tab", "玩家"],
    ["privacy"], ["privacy"], ["go-home"], ["open-game"], ["go-home"], ["new-game"], ["go-home"],
  ];
  for (const [action, text] of steps) {
    press(action, text);
    assert.equal(again(), false, `${action} ${text || ""}`);
    assert.equal(again({ gap: 300, dx: 9, dy: -12 }), false, `${action}: a little beside it, a little later`);
  }
  press("open-home-more");
  press("start-saved-selection");
  assert.equal(again(), false, "a row would be ticked");
  assert.deepEqual(page.state.notes.ui.selectedSavedGameIds, []);
});

test("画得慢，第二下比换屏还早：也不算；一直连点的后面几下都不算", async (t) => {
  const { press, again } = await openWithFinger(t);
  press("set-player-view", "圆桌");
  assert.equal(again({ gap: -40 }), false);
  for (const gap of [200, 400, 600, 800]) assert.equal(again({ gap }), false, `${gap}`);
  assert.equal(again({ gap: 1200 }), true);
});

test("下一次点按照常算：点别处马上就算，同一处过一会儿也算；键盘和读屏软件的点击一直算", async (t) => {
  const { press, again } = await openWithFinger(t);
  const open = () => { press("go-home"); press("open-game"); };
  open();
  assert.equal(again({ gap: 60, dy: 62 }), true, "the next row of the list");
  open();
  assert.equal(again({ gap: 60, dx: -45 }), true, "the button next to it");
  open();
  assert.equal(again({ gap: 360 }), true);
  open();
  assert.equal(again({ gap: 20, detail: 0, clientX: 0, clientY: 0, isKey: true }), true);
  assert.equal(again({ gap: 20, detail: 0, isKey: true }), true, "a click made by a program carries no count of taps");
});

test("连点「新增提名」只加一条，从玩家页和时间线都一样；看清了再点就加第二条", async (t) => {
  const { page, press, again } = await openWithFinger(t);
  const count = () => page.game().dayRecords.flatMap((record) => record.nominations).length;
  for (const [tab, expected] of [["玩家", 1], ["时间线", 2]]) {
    press("switch-tab", tab);
    press("add-nomination", "新增提名");
    assert.equal(count(), expected);
    assert.equal(again(), false, tab);
  }
  assert.equal(again({ gap: 600 }), true);
});

test("特意连着点的不拦：换阶段、撤销", async (t) => {
  const { page, press, again } = await openWithFinger(t);
  press("advance-phase", "下一阶段");
  assert.equal(again(), true);
  press("advance-phase", "上一阶段");
  assert.equal(again(), true);
  press("undo");
  assert.equal(again(), true);
  assert.equal(page.state.notes.ui.activeTab, "players");
});

test("矮屏上选了座位，页面自己走动以后：一会儿里点哪里都不算，过了就算；没走动时点别处马上算", async (t) => {
  const { page, press, again } = await openWithFinger(t);
  const { MiniElement } = await import("./fixtures/mini-dom.mjs");
  const { getBoundingClientRect } = MiniElement.prototype;
  let [scrolled, foot] = [0, 464];
  window.scrollBy = ({ top }) => { scrolled += top; };
  MiniElement.prototype.getBoundingClientRect = function () {
    if (this.matches(".notes-game-bar")) return { top: 0, bottom: 57 };
    return this.matches(".notes-dock") ? { top: foot, bottom: foot + 136 } : { top: 486 - scrolled, bottom: 691 - scrolled };
  };
  t.after(() => { MiniElement.prototype.getBoundingClientRect = getBoundingClientRect; });
  const elsewhere = { dx: -150, dy: -200 };
  press("set-player-view", "圆桌");

  // again 也核对按下的那一下：焦点和下拉框不会先动。
  press("select-seat", "1");
  assert.equal(scrolled, 227);
  for (const gap of [-40, 130, 250, 400, 590]) assert.equal(again({ gap, ...elsewhere }), false, `${gap}`);
  assert.equal(again({ gap: 400 }), false, "the same place too");
  assert.equal(again({ gap: 20, detail: 0, isKey: true }), true, "a keyboard or a screen reader");
  assert.equal(again({ gap: 610, ...elsewhere }), true, "the taps that did not count have not made it longer");

  press("select-seat", "7");
  assert.equal(scrolled, 227, "the fields are in sight already");
  assert.equal(again({ gap: 60, ...elsewhere }), true);

  [scrolled, foot] = [0, 708]; // a high screen
  press("select-seat", "3");
  assert.equal(scrolled, 0);
  assert.equal(again({ gap: 60, ...elsewhere }), true);
  assert.equal(page.state.notes.ui.ringPlayerId, page.player(3).id);
});

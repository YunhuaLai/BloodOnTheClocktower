// 顶栏会变高（计时条、存不下的警告）：滚到它下面的东西跟着它实际的高度走，不被盖住。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openNotesDom } = require("./fixtures/notes-dom.js");

const STYLES = path.join(__dirname, "../frontend/styles/notes");

test("对局里要停在顶栏下面的，都按量出来的高度让开", () => {
  const found = [];
  for (const file of ["game.css", "story.css", "storyteller.css", "timeline-tabs.css"]) {
    const css = fs.readFileSync(path.join(STYLES, file), "utf8");
    for (const [, value] of css.matchAll(/scroll-margin-(?:top|block):\s*([^;]+);/g)) {
      assert.match(value, /^calc\(var\(--game-bar-height, 57px\) \+ \d+px\)/, `${file}: ${value}`);
      found.push(file);
    }
  }
  assert.deepEqual(found, ["game.css", "story.css", "story.css", "story.css", "storyteller.css", "timeline-tabs.css", "timeline-tabs.css", "timeline-tabs.css"]);
});

test("画完马上量，之后顶栏自己变高变矮也跟着；没有顶栏的画面不动它", async (t) => {
  const watched = [];
  let resize;
  const saved = global.ResizeObserver;
  global.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe(element) { watched.push(element); }
    disconnect() { watched.length = 0; }
  };
  t.after(() => { global.ResizeObserver = saved; });
  const page = await openNotesDom(t, { phase: { phaseType: "day", phaseNumber: 2 } });
  let height = 57;
  Object.defineProperty(Object.getPrototypeOf(page.app), "offsetHeight", {
    configurable: true, get() { return this.classList.contains("notes-game-bar") ? height : 0; },
  });
  const read = () => page.app.style["--game-bar-height"];
  page.tap("switch-tab", "时间线");
  assert.equal(read(), "57px");

  height = 102;
  page.tap("switch-tab", "玩家");
  assert.equal(read(), "102px", "before anything is scrolled to");
  assert.deepEqual(watched, [page.app.querySelector(".notes-game-bar")], "the bar on the page, not the one before");

  height = 57;
  resize();
  assert.equal(read(), "57px", "收起计时 does not draw the page again");

  page.tap("go-home");
  resize();
  assert.equal(read(), "57px");
});

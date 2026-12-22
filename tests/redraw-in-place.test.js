// 详情页先显示一部分、再补全时：展开的列表保持展开，正在看的那一块留在屏幕上原来的位置。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.resolve(__dirname, "../frontend/scripts/redraw-in-place.js"), "utf8");
const loading = import(`data:text/javascript,${encodeURIComponent(source)}`);

// A page as its sections from top to bottom, [title, height], inside one that holds them all; the screen is 800 high.
function createPage(t, sections, { scrolled = 0, lists = [] } = {}) {
  const previous = global.window;
  t.after(() => {
    global.window = previous;
  });
  const page = { sections, lists, scrolled, jumps: [] };
  const block = ([title], index) => ({
    querySelector: (selector) => (selector.startsWith("h2") && title ? { textContent: ` ${title} ` } : null),
    getBoundingClientRect: () => {
      const height = (list) => list.reduce((sum, [, size]) => sum + size, 0);
      const top = height(page.sections.slice(0, index)) - page.scrolled;
      return { top, bottom: top + page.sections[index][1] };
    },
  });
  page.root = {
    querySelectorAll: (selector) =>
      selector === "details"
        ? page.lists
        : [{ querySelector: () => ({}), getBoundingClientRect: () => ({ top: -page.scrolled, bottom: 9999 }) }, ...page.sections.map(block)],
  };
  global.window = {
    innerHeight: 800,
    scrollBy: ({ top, behavior }) => {
      page.jumps.push(behavior);
      page.scrolled += top;
    },
  };
  return page;
}

test("what is being read stays in place when the page above it grows, and opened lists stay open", async (t) => {
  const { redrawInPlace } = await loading;
  const page = createPage(t, [["技能", 300], ["还在获取", 100], ["出现板子", 900]], {
    scrolled: 350,
    lists: [{ open: false }, { open: true }],
  });
  redrawInPlace(page.root, () => {
    page.sections = [["技能", 300], ["玩法", 500], ["误区", 400], ["出现板子", 900], ["关联角色", 300]];
    page.lists = [{ open: false }, { open: false }, { open: false }];
  });
  assert.equal(page.scrolled, 350 + 800);
  assert.deepEqual(page.jumps, ["instant"], "not the smooth scrolling the page has otherwise");
  assert.deepEqual(page.lists.map(({ open }) => open), [false, true, false]);
});

test("the page does not move for a reader above the new texts, or at the note they replace", async (t) => {
  const { redrawInPlace } = await loading;
  for (const [sections, title] of [[[["技能", 900], ["还在获取", 100]], "above"], [[["技能", 100], ["还在获取", 900]], "note"]]) {
    const page = createPage(t, sections, { scrolled: 50 });
    redrawInPlace(page.root, () => {
      page.sections = [sections[0], ["玩法", 500], ["误区", 400]];
    });
    assert.equal(page.scrolled, 50, title);
  }
});

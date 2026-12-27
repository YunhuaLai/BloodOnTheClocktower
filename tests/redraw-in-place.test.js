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
    querySelector: () => null,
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

// The names of a script's roles, each with the box below it that says what the role does (renderRoleNames).
function createNames(ids) {
  const names = ids.map((id) => {
    const box = { hidden: true };
    const attributes = { "aria-expanded": "false" };
    return {
      box,
      dataset: { roleName: id },
      getAttribute: (name) => attributes[name],
      setAttribute: (name, value) => { attributes[name] = value; },
      parentElement: { nextElementSibling: box },
      getBoundingClientRect: () => ({ top: 100 + 40 * names.slice(0, ids.indexOf(id)).filter((name) => !name.box.hidden).length }),
    };
  });
  const isOpen = (name) => name.getAttribute("aria-expanded") === "true";
  return {
    names,
    readOpen: () => {
      names.forEach((name) => assert.equal(isOpen(name), !name.box.hidden, name.dataset.roleName));
      return names.filter(isOpen).map((name) => name.dataset.roleName);
    },
    querySelectorAll: (selector) => (selector === "[data-role-name]" ? names : []),
    querySelector: (selector) => (selector.startsWith("[data-role-name]") ? names.find(isOpen) || null : null),
  };
}

test("one role at a time is open; its name stays under the finger, and it is open again after the page is drawn anew", async (t) => {
  const { applyView, readView, toggleRoleBox } = await loading;
  const page = createPage(t, []);
  const root = createNames(["r1", "r2", "r3"]);
  toggleRoleBox(root, root.names[0]);
  assert.deepEqual([root.readOpen(), page.scrolled], [["r1"], 0]);
  toggleRoleBox(root, root.names[2]);
  assert.deepEqual([root.readOpen(), page.scrolled], [["r3"], -40], "the box above it has closed");
  toggleRoleBox(root, root.names[2]);
  assert.deepEqual(root.readOpen(), []);

  toggleRoleBox(root, root.names[1]);
  const redrawn = createNames(["r1", "r2", "r3"]);
  applyView(redrawn, readView(root));
  assert.deepEqual(redrawn.readOpen(), ["r2"]);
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

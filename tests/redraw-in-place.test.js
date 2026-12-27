// 详情页先显示一部分、再补全时：展开的列表保持展开，正在看的那一块、那一行留在屏幕上原来的位置。
// 点开一个角色：名字留在手指下面，能力不被屏幕底部的按钮挡住。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.resolve(__dirname, "../frontend/scripts/redraw-in-place.js"), "utf8");
const loading = import(`data:text/javascript,${encodeURIComponent(source)}`);

const sum = (sizes) => sizes.reduce((total, size) => total + size, 0);

// A page as its sections from top to bottom, [title, height] or [title, the heights of its rows], inside one that holds
// them all. The screen is 800 high; its bars cover 47 at the top and 139 at the bottom, as the page says in CSS.
function createPage(t, sections, { scrolled = 0, lists = [], padding = ["47px", "139px"] } = {}) {
  const previous = { window: global.window, document: global.document };
  t.after(() => Object.assign(global, previous));
  const page = { sections, lists, scrolled, jumps: [] };
  const getHeight = ([, size]) => (Array.isArray(size) ? sum(size) : size);
  const block = ([title, size], index) => {
    const getTop = () => sum(page.sections.slice(0, index).map(getHeight)) - page.scrolled;
    const rows = Array.isArray(size) ? size : [];
    return {
      querySelector: (selector) => (selector.startsWith("h2") && title ? { textContent: ` ${title} ` } : null),
      querySelectorAll: (selector) => (selector !== "li" ? [] : rows.map((height, row) => ({
        getBoundingClientRect: () => {
          const top = getTop() + sum(rows.slice(0, row));
          return { top, bottom: top + height };
        },
      }))),
      getBoundingClientRect: () => ({ top: getTop(), bottom: getTop() + getHeight([title, size]) }),
    };
  };
  page.root = {
    querySelector: () => null,
    querySelectorAll: (selector) =>
      selector === "details"
        ? page.lists
        : [{ querySelector: () => ({}), getBoundingClientRect: () => ({ top: -page.scrolled, bottom: 9999 }) }, ...page.sections.map(block)],
  };
  global.document = { documentElement: {} };
  global.window = {
    innerHeight: 800,
    get scrollY() {
      return page.scrolled;
    },
    getComputedStyle: () => ({ scrollPaddingTop: padding[0], scrollPaddingBottom: padding[1] }),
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

test("the row of the night order that is being read stays in place when the rows above it get their texts", async (t) => {
  const { redrawInPlace } = await loading;
  const names = Array(20).fill(44);
  const full = names.map((height, index) => (index % 2 ? height + 30 : height));
  const draw = (scrolled, before, after) => {
    const page = createPage(t, [["角色", 100], ["首夜", before]], { scrolled });
    redrawInPlace(page.root, () => {
      page.sections = [["角色", 100], ["首夜", after]];
    });
    return page.scrolled;
  };
  // The middle of the screen, 400 + 200, is in the 12th row: 100 + 11 * 44 = 584 is its top. Five of the 11 rows above it grow.
  assert.equal(draw(200, names, full), 200 + 5 * 30);
  assert.equal(draw(0, names, full), 0, "at the top of the page it is the first rows that are read");
  assert.equal(draw(200, names, [...full, 44]), 200, "with other rows in it only the section stays in place");
});

// The names of a script's roles from 100 down the page, 40 high, each with the box below it that says what the role does
// (renderRoleNames).
function createNames(ids, page, boxHeight = 40) {
  const names = ids.map((id, index) => {
    const getTop = () => 100 + 40 * index + boxHeight * names.slice(0, index).filter((name) => !name.box.hidden).length - page.scrolled;
    const box = { hidden: true, getBoundingClientRect: () => ({ top: getTop() + 40, bottom: getTop() + 40 + (box.hidden ? 0 : boxHeight) }) };
    const attributes = { "aria-expanded": "false" };
    return {
      box,
      dataset: { roleName: id },
      getAttribute: (name) => attributes[name],
      setAttribute: (name, value) => { attributes[name] = value; },
      parentElement: { nextElementSibling: box },
      getBoundingClientRect: () => ({ top: getTop(), bottom: getTop() + 40 }),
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
  const root = createNames(["r1", "r2", "r3"], page);
  toggleRoleBox(root, root.names[0]);
  assert.deepEqual([root.readOpen(), page.scrolled], [["r1"], 0]);
  toggleRoleBox(root, root.names[2]);
  assert.deepEqual([root.readOpen(), page.scrolled], [["r3"], -40], "the box above it has closed");
  toggleRoleBox(root, root.names[2]);
  assert.deepEqual(root.readOpen(), []);

  toggleRoleBox(root, root.names[1]);
  const redrawn = createNames(["r1", "r2", "r3"], page);
  applyView(redrawn, readView(root));
  assert.deepEqual(redrawn.readOpen(), ["r2"]);
});

test("what opens behind the bars at the bottom of the screen is brought above them, as far as its name can go up", async (t) => {
  const { toggleRoleBox } = await loading;
  const ids = Array.from({ length: 16 }, (_, index) => `r${index}`);
  const open = (index, { boxHeight, ...options } = {}) => {
    const page = createPage(t, [], options);
    const root = createNames(ids, page, boxHeight);
    toggleRoleBox(root, root.names[index]);
    const [name, box] = [root.names[index], root.names[index].box].map((part) => part.getBoundingClientRect());
    return { name: name.top, box: box.bottom, scrolled: page.scrolled, jumps: page.jumps };
  };

  // 800 - 139 = 661 is free. The box of the 13th name, at 100 + 12 * 40 = 580, ends at 660: just in sight.
  assert.deepEqual(open(12), { name: 580, box: 660, scrolled: 0, jumps: ["instant"] });
  assert.deepEqual(open(13), { name: 581, box: 661, scrolled: 39, jumps: ["instant", undefined] }, "scrolled as the page's CSS says: smoothly");
  assert.deepEqual(open(13, { boxHeight: 900 }), { name: 47, box: 987, scrolled: 573, jumps: ["instant", undefined] }, "the name stays below the tabs");
  assert.equal(open(3, { boxHeight: 900, scrolled: 200 }).scrolled, 200, "a name that is itself behind the tabs is not pushed further");
  assert.equal(open(15, { padding: ["auto", "auto"] }).scrolled, 0, "without bars the screen ends at 800");

  // Closing it again moves nothing.
  const page = createPage(t, []);
  const root = createNames(ids, page);
  toggleRoleBox(root, root.names[15]);
  const { scrolled } = page;
  toggleRoleBox(root, root.names[15]);
  assert.equal(page.scrolled, scrolled);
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

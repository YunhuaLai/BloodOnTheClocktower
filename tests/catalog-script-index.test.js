// 板子目录（frontend/scripts/catalog-indexes.js）：一行写板子的一句介绍，没有就写角色数；分级（难度）2026-12 起整个去掉了。
// 用下面自己造的几个板子来测，不写资料库里具体的编号和数量。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const made = [
  { id: "p1", name: "板子一", status: "published", level: "甲级", author: "作者甲", text: "写了介绍。", roleIds: ["r1"] },
  { id: "p2", name: "板子二", level: "乙级", text: "板子二", description: "这里填写剧本介绍。", roleIds: ["r1", "r2"] },
  { id: "p3", name: "板子三", status: "published" },
  { id: "d1", name: "草稿一", status: "draft", level: "乙级", roleIds: [] },
];

async function loadIndex(t, scripts = made) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-catalog-scripts-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const elements = new Map();
  const element = () => ({ innerHTML: "", textContent: "", hidden: false, value: "", checked: false, setAttribute() {} });
  for (const selector of ["#app", "#scriptGrid", "#scriptResultCount", "#scriptSearchInput", "#scriptStars"]) {
    elements.set(selector, element());
  }
  global.window = { clearTimeout, setTimeout, localStorage: { getItem: () => null, setItem: () => {} } };
  global.document = {
    title: "",
    querySelector: (selector) => elements.get(selector) || null,
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const state = (await load("state.js")).state;
  const indexes = await load("catalog-indexes.js");
  t.after(async () => {
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  state.scripts = scripts;
  state.scriptStatusFilter = "published";
  state.scriptQuery = "";

  const grid = elements.get("#scriptGrid");
  const page = {
    state,
    indexes,
    elements,
    // As the change handlers in router.js do.
    choose(field, value) {
      state[field] = value;
      indexes.resetScriptRenderLimit();
      indexes.renderScripts();
    },
    matched: () => Number(elements.get("#scriptResultCount").textContent.match(/匹配 (\d+)/)[1]),
    shownIds: () => [...grid.innerHTML.matchAll(/href="\/scripts\/([^"]+)"/g)].map(([, id]) => id),
  };
  return page;
}

const text = (page) => `${page.elements.get("#app").innerHTML}${page.elements.get("#scriptGrid").innerHTML}`;

test("a row says what the script is about, or how many roles it has; no page has levels any more", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderScriptIndex();
  page.indexes.renderScripts();
  const row = (id) => page.elements.get("#scriptGrid").innerHTML.match(new RegExp(`href="/scripts/${id}"[\\s\\S]*?<p>([\\s\\S]*?)</p>`))[1].trim();
  assert.equal(row("p1"), "写了介绍。");
  assert.equal(row("p2"), "2 个角色", "its own name again is not an introduction");
  assert.equal(row("p3"), "0 个角色", "fields that an old cache does not have");
  assert.doesNotMatch(text(page), /甲级|乙级|未分级|难度|scriptLevelFilter/);

  page.choose("scriptStatusFilter", "draft");
  assert.match(row("d1"), /^<b class="script-status">草稿<\/b> 0 个角色$/);
});

test("the status and the order can be chosen, and the search does not look at the level", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderScripts();
  assert.deepEqual(page.shownIds(), ["p1", "p2", "p3"], "no status counts as published");
  page.choose("scriptSort", "role-count");
  assert.deepEqual(page.shownIds(), ["p2", "p1", "p3"]);
  page.choose("scriptStatusFilter", "all");
  assert.equal(page.matched(), made.length);
  page.choose("scriptQuery", "作者甲");
  assert.deepEqual(page.shownIds(), ["p1"]);
  page.choose("scriptQuery", "乙级");
  assert.equal(page.matched(), 0);
});

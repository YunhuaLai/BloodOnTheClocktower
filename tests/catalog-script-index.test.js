// 板子目录的「难度」下拉（frontend/scripts/catalog-indexes.js）：只列当前「状态」下真有板子的分级，没分级的板子
// 归在末尾的「未分级」；换状态后选项跟着变，选着的分级不在了就回到「全部难度」。
// 行为用下面自己造的几个板子来测，不写资料库里具体的编号和数量；最后一条拿真实的资料库过一遍规则。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");
const { augmentEncyclopedia } = require("../backend/data/catalog");
const { loadLibraryData } = require("../backend/data/library");

const library = augmentEncyclopedia(loadLibraryData());
const statusOf = (script) => script.status || "published";
const levelOf = (script) => String(script.level || "").trim();

// 已上架：甲级、乙级各一个，没分级的两个（一个是空的，一个只有空格）。草稿：丙级、乙级各一个，都有分级。
const made = [
  { id: "p1", name: "板子一", status: "published", level: "甲级", roleIds: [] },
  { id: "p2", name: "板子二", level: "乙级", roleIds: [] }, // no status counts as published
  { id: "p3", name: "板子三", status: "published", level: "", roleIds: [] },
  { id: "p4", name: "板子四", status: "published", level: " ", roleIds: [] },
  { id: "d1", name: "草稿一", status: "draft", level: "丙级", roleIds: [] },
  { id: "d2", name: "草稿二", status: "draft", level: "乙级", roleIds: [] },
];

async function loadIndex(t, scripts = made) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-catalog-scripts-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const elements = new Map();
  const element = () => ({ innerHTML: "", textContent: "", hidden: false, value: "", checked: false, setAttribute() {} });
  for (const selector of ["#app", "#scriptGrid", "#scriptResultCount", "#scriptLevelFilter", "#scriptSearchInput", "#scriptStars"]) {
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
  state.scriptLevelFilter = "all";
  state.scriptQuery = "";

  const select = elements.get("#scriptLevelFilter");
  const grid = elements.get("#scriptGrid");
  const page = {
    state,
    indexes,
    select,
    elements,
    // As the change handlers in router.js do.
    choose(field, value) {
      state[field] = value;
      indexes.resetScriptRenderLimit();
      indexes.renderScripts();
    },
    options: () => [...select.innerHTML.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(([, value, label]) => ({ value, label })),
    matched: () => Number(elements.get("#scriptResultCount").textContent.match(/匹配 (\d+)/)[1]),
    shownIds: () => [...grid.innerHTML.matchAll(/href="\/scripts\/([^"]+)"/g)].map(([, id]) => id),
  };
  return page;
}

const labels = (page) => page.options().map((option) => option.label);

test("the select lists the levels of the scripts with the chosen status, and each finds a script", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderScripts();

  // 丙级 is only on a draft: it is not offered among the published scripts.
  assert.deepEqual(labels(page).slice(0, 1), ["全部难度"]);
  assert.deepEqual(labels(page).slice(1).sort(), ["乙级", "未分级", "甲级"].sort());
  assert.equal(page.matched(), 4);

  for (const option of page.options().slice(1)) {
    page.choose("scriptLevelFilter", option.value);
    assert.ok(page.matched() > 0, `${option.label} finds nothing`);
    assert.equal(page.select.value, option.value);
  }
});

test("未分级 comes last and finds the scripts without a level", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderScripts();
  const last = page.options().at(-1);
  assert.equal(last.label, "未分级");

  page.choose("scriptLevelFilter", last.value);
  assert.deepEqual(page.shownIds().sort(), ["p3", "p4"]);
  assert.match(page.elements.get("#scriptGrid").innerHTML, /<p class="eyebrow">[^<]*未分级<\/p>/);

  // Every draft has a level: no such option there.
  page.choose("scriptStatusFilter", "draft");
  assert.equal(labels(page).includes("未分级"), false);
  assert.equal(page.state.scriptLevelFilter, "all");
});

test("changing the status changes the levels; a level that is gone goes back to 全部难度", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderScripts();
  const published = labels(page);

  page.choose("scriptStatusFilter", "draft");
  assert.deepEqual(labels(page).slice(1).sort(), ["丙级", "乙级"].sort());
  page.choose("scriptLevelFilter", "丙级");
  assert.deepEqual(page.shownIds(), ["d1"]);
  assert.equal(page.select.value, "丙级");

  // Back to the published scripts: none is 丙级.
  page.choose("scriptStatusFilter", "published");
  assert.equal(page.state.scriptLevelFilter, "all");
  assert.equal(page.select.value, "all");
  assert.deepEqual(labels(page), published);
  assert.equal(page.matched(), 4);

  // A level both have stays chosen.
  page.choose("scriptLevelFilter", "乙级");
  page.choose("scriptStatusFilter", "all");
  assert.equal(page.state.scriptLevelFilter, "乙级");
  assert.equal(page.select.value, "乙级");
  assert.deepEqual(page.shownIds().sort(), ["d2", "p2"]);
  assert.ok(labels(page).includes("丙级"));
});

test("only the level select is written again, and only when its options change", async (t) => {
  const page = await loadIndex(t);
  const search = page.elements.get("#scriptSearchInput");
  const app = page.elements.get("#app");
  search.value = "板子";
  page.state.scriptQuery = "板子";
  page.indexes.renderScripts();
  const written = page.select.innerHTML;

  page.select.innerHTML = "kept";
  page.choose("scriptSort", "name");
  page.choose("scriptLevelFilter", "all");
  assert.equal(page.select.innerHTML, "kept", "the same options are not written twice");

  page.choose("scriptStatusFilter", "draft");
  assert.notEqual(page.select.innerHTML, "kept");
  assert.notEqual(page.select.innerHTML, written);
  // The toolbar itself is never drawn by renderScripts: the search box is the element it was, with its text.
  assert.equal(app.innerHTML, "");
  assert.equal(search.value, "板子");
});

test("opened again, the page draws the select for the state that was kept", async (t) => {
  const page = await loadIndex(t);
  const app = page.elements.get("#app");
  const drawnSelect = () => app.innerHTML.match(/<select id="scriptLevelFilter">([\s\S]*?)<\/select>/)[1];

  // Left on a level that the status no longer has (as when the data changed, or the status was set elsewhere).
  page.state.scriptStatusFilter = "published";
  page.state.scriptLevelFilter = "丙级";
  page.indexes.renderScriptIndex();
  assert.equal(page.state.scriptLevelFilter, "all");
  assert.doesNotMatch(drawnSelect(), /丙级/);
  assert.match(drawnSelect(), /<option value="all" selected>/);

  // Left on one it has: still chosen, in the list and in the select.
  page.state.scriptStatusFilter = "draft";
  page.state.scriptLevelFilter = "丙级";
  page.indexes.renderScriptIndex();
  assert.equal(page.state.scriptLevelFilter, "丙级");
  assert.match(drawnSelect(), /<option value="丙级" selected>/);
  assert.deepEqual(page.shownIds(), ["d1"]);
});

test("in the library as it is, under every status: each level offered finds a script, and 未分级 is there when it is needed", async (t) => {
  const page = await loadIndex(t, library.scripts);
  for (const status of ["published", "draft", "review", "archived", "all"]) {
    page.choose("scriptStatusFilter", status);
    const scripts = library.scripts.filter((script) => status === "all" || statusOf(script) === status);
    assert.equal(page.matched(), scripts.length, status);
    assert.equal(labels(page).includes("未分级"), scripts.some((script) => !levelOf(script)), `${status}: 未分级`);
    assert.deepEqual(labels(page).slice(1).filter((label) => label !== "未分级").sort(), [...new Set(scripts.map(levelOf).filter(Boolean))].sort(), status);

    for (const option of page.options().slice(1)) {
      page.choose("scriptLevelFilter", option.value);
      assert.ok(page.matched() > 0, `${status}: ${option.label} finds nothing`);
    }
    page.choose("scriptLevelFilter", "all");
  }
});

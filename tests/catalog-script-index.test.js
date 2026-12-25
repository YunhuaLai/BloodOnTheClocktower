// 板子目录的「难度」下拉（frontend/scripts/catalog-indexes.js）：只列当前「状态」下真有板子的分级，没分级的板子
// 归在末尾的「未分级」；换状态后选项跟着变，选着的分级不在了就回到「全部难度」。用的是资料库里真实的板子。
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

async function loadIndex(t) {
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
  state.scripts = library.scripts;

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

test("among the published scripts, every level in the select finds a script", async (t) => {
  const page = await loadIndex(t);
  assert.equal(page.state.scriptStatusFilter, "published");
  page.indexes.renderScripts();

  const options = page.options();
  assert.equal(options[0].label, "全部难度");
  assert.ok(options.length > 3);
  // 「官方剧本」 is only on drafts now: it is not offered here.
  assert.equal(options.some((option) => option.label === "官方剧本"), false);
  assert.equal(library.scripts.some((script) => statusOf(script) === "draft" && script.level === "官方剧本"), true);

  for (const option of options.slice(1)) {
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
  assert.deepEqual(page.shownIds().sort(), ["s012", "s016", "s061"]);
  assert.match(page.elements.get("#scriptGrid").innerHTML, /尔虞我诈 · 未分级/);

  // A status in which every script has a level has no such option.
  page.state.scripts = library.scripts.filter((script) => script.level);
  page.choose("scriptLevelFilter", "all");
  assert.equal(page.options().some((option) => option.label === "未分级"), false);
});

test("changing the status changes the levels; a level that is gone goes back to 全部难度", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderScripts();
  const published = page.options().map((option) => option.label);

  page.choose("scriptStatusFilter", "draft");
  const draft = page.options().map((option) => option.label);
  assert.ok(draft.includes("官方剧本"));
  assert.notDeepEqual(draft, published);
  page.choose("scriptLevelFilter", "官方剧本");
  const draftOfficial = page.matched();
  assert.equal(draftOfficial, library.scripts.filter((script) => statusOf(script) === "draft" && script.level === "官方剧本").length);
  assert.equal(page.select.value, "官方剧本");

  // Back to the published scripts: none is 官方剧本.
  page.choose("scriptStatusFilter", "published");
  assert.equal(page.state.scriptLevelFilter, "all");
  assert.equal(page.select.value, "all");
  assert.deepEqual(page.options().map((option) => option.label), published);
  assert.equal(page.matched(), library.scripts.filter((script) => statusOf(script) === "published").length);

  // A level both have stays chosen.
  page.choose("scriptLevelFilter", "民间自定义剧本");
  page.choose("scriptStatusFilter", "all");
  assert.equal(page.state.scriptLevelFilter, "民间自定义剧本");
  assert.equal(page.select.value, "民间自定义剧本");
  assert.ok(page.options().some((option) => option.label === "官方剧本"));
});

test("only the level select is written again, and only when its options change", async (t) => {
  const page = await loadIndex(t);
  const search = page.elements.get("#scriptSearchInput");
  const app = page.elements.get("#app");
  search.value = "尔虞";
  page.state.scriptQuery = "尔虞";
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
  assert.equal(search.value, "尔虞");
  page.state.scriptQuery = "";
});

test("opened again, the page draws the select for the state that was kept", async (t) => {
  const page = await loadIndex(t);
  const app = page.elements.get("#app");
  const drawnSelect = () => app.innerHTML.match(/<select id="scriptLevelFilter">([\s\S]*?)<\/select>/)[1];

  // Left on a level that the status no longer has (as when the data changed, or the status was set elsewhere).
  page.state.scriptStatusFilter = "published";
  page.state.scriptLevelFilter = "官方剧本";
  page.indexes.renderScriptIndex();
  assert.equal(page.state.scriptLevelFilter, "all");
  assert.doesNotMatch(drawnSelect(), /官方剧本/);
  assert.match(drawnSelect(), /<option value="all" selected>/);

  // Left on one it has: still chosen, in the list and in the select.
  page.state.scriptStatusFilter = "draft";
  page.state.scriptLevelFilter = "官方剧本";
  page.indexes.renderScriptIndex();
  assert.equal(page.state.scriptLevelFilter, "官方剧本");
  assert.match(drawnSelect(), /<option value="官方剧本" selected>/);
  assert.ok(page.matched() > 0);

  page.state.scriptStatusFilter = "published";
  page.state.scriptLevelFilter = "all";
});

// 术语目录（frontend/scripts/catalog-indexes.js）：按分类排，搜索框按名称、英文名、别名、分类和简介找。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const terms = [
  { id: "day", name: "白天", category: "流程", aliases: ["日间"], summary: "公开讨论的阶段。" },
  { id: "poisoned", name: "中毒", englishName: "Poisoned", category: "状态", aliases: [], summary: "能力失效，本人不知道。" },
  { id: "night", name: "夜晚", category: "流程", summary: "说书人逐个叫醒玩家。" },
  { id: "tricky", name: "<b>", category: "状态", aliases: ["Drunk"], summary: '"引号"' },
];

async function loadIndex(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-catalog-terms-"));
  const previous = { document: global.document, window: global.window };
  const elements = new Map(["#app", "#termGrid", "#termResultCount"].map((selector) => [selector, { innerHTML: "", textContent: "" }]));
  global.window = { localStorage: { getItem: () => null, setItem: () => {} } };
  global.document = { title: "", querySelector: (selector) => elements.get(selector) || null, querySelectorAll: () => [] };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  t.after(async () => {
    Object.assign(global, previous);
    await removeTempDirectory(directory);
  });
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const { state } = await load("state.js");
  const indexes = await load("catalog-indexes.js");
  state.terms = terms;
  const grid = elements.get("#termGrid");
  return {
    app: elements.get("#app"),
    grid,
    count: () => elements.get("#termResultCount").textContent,
    indexes,
    state,
    // 分类和它下面的术语，照页面上的先后。
    shown: () => [...grid.innerHTML.matchAll(/<h2[^>]*>.*?band-label">([^<]*)<|href="\/terms\/([^"]+)"/g)].map(([, category, id]) => category || id),
  };
}

test("按分类排，分类照资料里的先后；别名写在名字后面", async (t) => {
  const page = await loadIndex(t);
  page.indexes.renderTermIndex();
  assert.deepEqual(page.shown(), ["流程", "day", "night", "状态", "poisoned", "tricky"]);
  assert.match(page.grid.innerHTML, /<h3>白天 <small>日间<\/small><\/h3>\s*<p>公开讨论的阶段。<\/p>/);
  assert.match(page.grid.innerHTML, /<h3>&lt;b&gt; <small>Drunk<\/small><\/h3>\s*<p>&quot;引号&quot;<\/p>/);
  assert.equal(page.count(), "4 个术语");
});

test("搜索框按名称、英文名、别名、分类和简介找，不分大小写", async (t) => {
  const page = await loadIndex(t);
  for (const [query, expected] of [
    ["中毒", ["状态", "poisoned"]],
    ["poison", ["状态", "poisoned"]],
    ["日间", ["流程", "day"]],
    ["  叫醒 ", ["流程", "night"]],
    ["drunk", ["状态", "tricky"]],
    ["流程", ["流程", "day", "night"]],
  ]) {
    page.state.termQuery = query;
    page.indexes.renderTerms();
    assert.deepEqual(page.shown(), expected, query);
    assert.equal(page.count(), `${expected.length - 1} 个术语`);
  }

  page.state.termQuery = "没有这个";
  page.indexes.renderTerms();
  assert.match(page.grid.innerHTML, /无匹配术语。/);
  assert.equal(page.count(), "0 个术语");
});

test("看完一个术语回到目录，搜索的字还在", async (t) => {
  const page = await loadIndex(t);
  page.state.termQuery = '中"';
  page.indexes.renderTermIndex();
  assert.match(page.app.innerHTML, /id="termSearchInput" type="search" value="中&quot;"/);
});

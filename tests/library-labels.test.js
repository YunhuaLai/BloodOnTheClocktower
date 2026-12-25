// 板子的分级和术语页的小节（2026-12 站长定下的）：「官方剧本」只给有作者、出处像官方的板子；没写作者的不分级；
// 「社区剧本」并进「民间自定义剧本」；术语里占位的「实战提示」删掉，没有内容的小节整节不出现。
// 读 YAML（和构建同一条路），页面用和服务端直出同一个 buildDetailPage。
const test = require("node:test");
const assert = require("node:assert/strict");

const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads");
const { loadLibraryData, loadLibraryDataAsync } = require("../backend/data/library");

const source = loadLibraryData();
const scriptsById = new Map(source.scripts.map((script) => [script.id, script]));
const frontend = Promise.all([import("../frontend/scripts/catalog-details.js"), import("../frontend/scripts/catalog-format.js")])
  .then(([details, format]) => ({ ...details, ...format }));
const viaJson = (value) => JSON.parse(JSON.stringify(value));
const headings = (html) => [...html.matchAll(/<h2>([^<]*)<\/h2>/g)].map((match) => match[1]);

async function getCatalog(change = (data) => data) {
  const { addDetails, readCollections } = await frontend;
  const data = change(augmentEncyclopedia(await loadLibraryDataAsync()));
  return addDetails(readCollections(viaJson(buildCatalogData(data))), viaJson(buildDetailsData(data)));
}

test("官方剧本 is only on a script that names an author", () => {
  const official = source.scripts.filter((script) => script.level === "官方剧本" || (script.tags || []).includes("官方剧本"));
  assert.ok(official.length > 10, "the scripts are read");
  assert.deepEqual(official.filter((script) => !String(script.author || "").trim()).map(({ id }) => id), []);
  // The label and the tag go together.
  assert.deepEqual(official.filter((script) => script.level !== "官方剧本" || !(script.tags || []).includes("官方剧本")).map(({ id }) => id), []);
});

test("a script without a level has no tag saying what it is either, and the list shows 未分级", () => {
  const unlabelled = source.scripts.filter((script) => !String(script.level || "").trim());
  for (const id of ["s012", "s016", "s061", "s040"]) {
    assert.ok(unlabelled.some((script) => script.id === id), id);
  }
  const kindTags = ["官方剧本", "官方推荐", "民间剧本", "社区剧本", "自定义剧本"];
  assert.deepEqual(unlabelled.filter((script) => (script.tags || []).some((tag) => kindTags.includes(tag))).map(({ id }) => id), []);
  // Every script still has both fields, in the form the importer writes them.
  assert.deepEqual(source.scripts.filter((script) => typeof script.level !== "string" || !Array.isArray(script.tags)).map(({ id }) => id), []);
});

test("the scripts on the official custom scripts page are 官方推荐自定义剧本, written as s004 is", () => {
  for (const id of ["s004", "s015", "s019", "s021", "s026", "s583", "s812"]) {
    const script = scriptsById.get(id);
    assert.equal(script.level, "官方推荐自定义剧本", id);
    assert.deepEqual(script.tags.slice(0, 2), ["官方推荐", "自定义剧本"], id);
    assert.equal(script.tags.some((tag) => ["官方剧本", "民间剧本"].includes(tag)), false, id);
  }
});

test("社区剧本 and 民间自定义剧本 are one level, with one tag", () => {
  assert.deepEqual(source.scripts.filter((script) => script.level === "社区剧本" || (script.tags || []).includes("社区剧本")).map(({ id }) => id), []);
  // The 45 that were 社区剧本: 「官混」 says what the script is made of, and stays beside the new tag.
  const mixed = source.scripts.filter((script) => (script.tags || []).includes("官混") && script.level === "民间自定义剧本");
  assert.ok(mixed.length >= 45, String(mixed.length));
  assert.deepEqual(mixed.filter((script) => !script.tags.includes("民间剧本")).map(({ id }) => id), []);
});

test("no term has a sentence that only holds the place of an example", () => {
  assert.equal(source.terms.length, 32);
  const placeholders = ["可以在关联角色的详情页里看到这个关键词如何影响实际局面。", "这是通用规则词，适合先理解概念，再结合具体角色查看。"];
  for (const term of source.terms) {
    assert.ok(Array.isArray(term.detail?.examples), `${term.id} keeps the field`);
    assert.deepEqual(term.detail.examples.filter((text) => placeholders.includes(String(text).trim())), [], term.id);
    assert.ok(String(term.detail.howItWorks || "").trim() || term.detail.commonMistakes?.length, `${term.id} still says something`);
  }
});

test("a term page leaves out a section with nothing in it", async () => {
  const { buildDetailPage } = await frontend;
  const { html } = buildDetailPage("terms", "exile", await getCatalog());
  assert.ok(headings(html).includes("怎么理解"));
  assert.equal(headings(html).includes("实战提示"), false);
  assert.equal(html.includes("暂无资料"), false);

  // One that has an example shows it.
  const withExample = await getCatalog((data) => {
    data.terms.find((term) => term.id === "exile").detail.examples = ["旅行者被流放后仍然可以发言。"];
    return data;
  });
  const shown = buildDetailPage("terms", "exile", withExample).html;
  assert.deepEqual(headings(shown).slice(-1), ["实战提示"]);
  assert.match(shown, /旅行者被流放后仍然可以发言。/);

  // Nothing at all: no empty headings, and the page still opens.
  const bare = await getCatalog((data) => {
    data.terms.find((term) => term.id === "exile").detail = {};
    return data;
  });
  assert.deepEqual(headings(buildDetailPage("terms", "exile", bare).html), []);
});

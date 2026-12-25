// 板子的分级和术语页的小节（2026-12 站长定下的）：「官方剧本」只给有作者、出处像官方的板子；没写作者的不分级；
// 「社区剧本」并进「民间自定义剧本」；术语里占位的「实战提示」删掉，没有内容的小节整节不出现。
// 读 YAML（和构建同一条路），页面用和服务端直出同一个 buildDetailPage。
const test = require("node:test");
const assert = require("node:assert/strict");

const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads");
const { loadLibraryData, loadLibraryDataAsync } = require("../backend/data/library");

const source = loadLibraryData();
const frontend = Promise.all([import("../frontend/scripts/catalog-details.js"), import("../frontend/scripts/catalog-format.js")])
  .then(([details, format]) => ({ ...details, ...format }));
const viaJson = (value) => JSON.parse(JSON.stringify(value));
const headings = (html) => [...html.matchAll(/<h2>([^<]*)<\/h2>/g)].map((match) => match[1]);

async function getCatalog(change = (data) => data) {
  const { addDetails, readCollections } = await frontend;
  const data = change(augmentEncyclopedia(await loadLibraryDataAsync()));
  return addDetails(readCollections(viaJson(buildCatalogData(data))), viaJson(buildDetailsData(data)));
}

// 这里断言的是规则，不是现在的资料：不写具体的编号、数量、条数。给板子补分级、上架草稿、新增术语、给术语写真的例子，
// 都不该让这些测试失败；页面的测试用自己改出来的资料。

const kindTags = ["官方剧本", "官方推荐", "民间剧本", "社区剧本", "自定义剧本"];
const levelOf = (script) => String(script.level || "").trim();
const tagsOf = (script) => script.tags || [];
const OFFICIAL_CUSTOM_SCRIPTS_PAGE = "https://bloodontheclocktower.com/pages/custom-scripts";

test("官方剧本 is only on a script that names an author", () => {
  assert.ok(source.scripts.length > 0, "the scripts are read");
  const official = source.scripts.filter((script) => levelOf(script) === "官方剧本" || tagsOf(script).includes("官方剧本"));
  assert.deepEqual(official.filter((script) => !String(script.author || "").trim()).map(({ id }) => id), []);
  // The label and the tag go together.
  assert.deepEqual(official.filter((script) => levelOf(script) !== "官方剧本" || !tagsOf(script).includes("官方剧本")).map(({ id }) => id), []);
});

test("a script without a level has no tag saying what it is either", () => {
  const unlabelled = source.scripts.filter((script) => !levelOf(script));
  assert.deepEqual(unlabelled.filter((script) => tagsOf(script).some((tag) => kindTags.includes(tag))).map(({ id }) => id), []);
  // Every script has both fields, in the form the importer writes them.
  assert.deepEqual(source.scripts.filter((script) => typeof script.level !== "string" || !Array.isArray(script.tags)).map(({ id }) => id), []);
});

test("官方推荐自定义剧本 is written one way: its two tags, and no tag of another kind", () => {
  const recommended = source.scripts.filter((script) => levelOf(script) === "官方推荐自定义剧本");
  for (const script of recommended) {
    assert.ok(["官方推荐", "自定义剧本"].every((tag) => tagsOf(script).includes(tag)), script.id);
    assert.equal(tagsOf(script).some((tag) => ["官方剧本", "民间剧本", "社区剧本"].includes(tag)), false, script.id);
  }
  // The tag is not on a script of another level.
  assert.deepEqual(source.scripts.filter((script) => tagsOf(script).includes("官方推荐") && !recommended.includes(script)).map(({ id }) => id), []);
  // A script that gives the official custom scripts page as its source is one of them.
  const fromThePage = source.scripts.filter((script) => String(script.sourceUrl || "").trim() === OFFICIAL_CUSTOM_SCRIPTS_PAGE);
  assert.deepEqual(fromThePage.filter((script) => !recommended.includes(script)).map(({ id }) => id), []);
});

test("社区剧本 is not a level or a tag: those scripts are 民间自定义剧本", () => {
  assert.deepEqual(source.scripts.filter((script) => levelOf(script) === "社区剧本" || tagsOf(script).includes("社区剧本")).map(({ id }) => id), []);
});

test("no term has a sentence that only holds the place of an example", () => {
  assert.ok(source.terms.length > 0, "the terms are read");
  const placeholders = ["可以在关联角色的详情页里看到这个关键词如何影响实际局面。", "这是通用规则词，适合先理解概念，再结合具体角色查看。"];
  for (const term of source.terms) {
    const examples = term.detail?.examples ?? [];
    assert.ok(Array.isArray(examples), `${term.id}: examples is a list`);
    assert.deepEqual(examples.filter((text) => placeholders.includes(String(text).trim())), [], term.id);
  }
});

// A term of the library, with the three sections as the test says.
async function getTermPage(detail) {
  const { buildDetailPage } = await frontend;
  let id;
  const catalog = await getCatalog((data) => {
    id = data.terms[0].id;
    data.terms[0].detail = detail;
    return data;
  });
  return buildDetailPage("terms", id, catalog).html;
}

test("a term page leaves out a section with nothing in it", async () => {
  const html = await getTermPage({ howItWorks: ["第一条说明。"], commonMistakes: ["第一个误区。"], examples: [] });
  assert.deepEqual(headings(html), ["怎么理解", "常见误区"]);
  assert.equal(html.includes("暂无资料"), false);

  // One that has an example shows it.
  const shown = await getTermPage({ howItWorks: ["第一条说明。"], commonMistakes: [], examples: ["一个真的例子。"] });
  assert.deepEqual(headings(shown), ["怎么理解", "实战提示"]);
  assert.match(shown, /一个真的例子。/);

  // Nothing at all, or no such fields: no empty headings, and the page still opens.
  assert.deepEqual(headings(await getTermPage({})), []);
  assert.deepEqual(headings(await getTermPage({ howItWorks: "", commonMistakes: [" "], examples: null })), []);
});

test("a role page names the level of each of its scripts, and says 未分级 for one that has none", async () => {
  const { buildDetailPage } = await frontend;
  let roleId;
  const catalog = await getCatalog((data) => {
    // Two published scripts that share a character: one is given a level, the other loses its own.
    const published = data.scripts.filter((script) => (script.status || "published") === "published");
    const [first, second] = published.flatMap((script) =>
      published.filter((other) => other !== script && other.roleIds.some((id) => script.roleIds.includes(id))).slice(0, 1).map((other) => [script, other]))[0];
    roleId = first.roleIds.find((id) => second.roleIds.includes(id));
    Object.assign(first, { id: "s-test-level", level: "试验分级" });
    Object.assign(second, { id: "s-test-none", level: " " });
    return data;
  });
  const { html } = buildDetailPage("roles", roleId, catalog);
  const labelOf = (id) => html.match(new RegExp(`href="/scripts/${id}"[^>]*>\\s*<span>[^<]*</span>\\s*<small>([^<]*)</small>`))?.[1];
  assert.equal(labelOf("s-test-level"), "试验分级");
  assert.equal(labelOf("s-test-none"), "未分级");
  // The other lists drawn by the same function are as they were: a term by its category, a role by its type.
  assert.equal(/<small><\/small>/.test(html), false, "no empty label");
});

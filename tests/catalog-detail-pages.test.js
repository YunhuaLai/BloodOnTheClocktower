// What the pages of a role and a script show (buildDetailPage in frontend/scripts/catalog-details.js), from the data as
// the server makes it: only texts that the role really has, its jinxes and night actions, and the same page whether
// the browser has the whole catalog, only the answer of /api/roles/<id>, or the server draws it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { augmentEncyclopedia } = require("../backend/data/catalog.js");
const { buildCatalogData, buildDetailsData, buildRelated } = require("../backend/data/catalog-payloads.js");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

const loading = Promise.all([import("../frontend/scripts/catalog-details.js"), import("../frontend/scripts/catalog-format.js")])
  .then(([details, format]) => ({ ...details, ...format }));
const viaJson = (value) => JSON.parse(JSON.stringify(value));

const library = augmentEncyclopedia({
  scripts: [
    { id: "s001", name: "上架板子", status: "published", roleIds: ["r001", "r002", "r004", "r005"] },
    { id: "s002", name: "草稿板子", status: "draft", roleIds: ["r001", "r003"] },
  ],
  roles: [
    {
      id: "r001", name: "占卜师", englishName: "fortune-teller", type: "townsfolk", ability: "每个夜晚，你要选择两名玩家。",
      firstNightReminder: "唤醒占卜师。", otherNightReminder: "唤醒<b>占卜师</b>。", abilityData: { timing: "eachNight" },
    },
    { id: "r002", name: "小恶魔", englishName: "imp", type: "demon", ability: "杀人。", abilityData: {} },
    { id: "r003", name: "草稿爪牙", englishName: "xitele111", type: "minion", ability: "作恶。", firstNightReminder: "1", abilityData: {} },
    { id: "r004", name: "士兵", englishName: "soldier", type: "townsfolk", ability: "恶魔的负面能力对你无效。", abilityData: {} },
    {
      id: "r005", name: "有讲解的", englishName: "saint", type: "outsider", ability: "能力。", keywords: "中毒 死亡", abilityData: {},
      detail: { playTips: ["自己写的玩法。"], commonMistakes: ["自己写的误区。"], relatedRoleIds: ["r002"] },
    },
  ],
  jinxes: [
    { id: "j001", name: "占卜师&小恶魔", roleIds: ["r001", "r002"], rule: "都在上架板子里的相克。" },
    { id: "j002", name: "占卜师&草稿爪牙", roleIds: ["r001", "r003"], rule: "对方只在<草稿>里的相克。" },
    { id: "j003", name: "单独一条", roleIds: ["r002"], rule: "只说小恶魔自己。" },
  ],
  terms: [],
});
const indexes = {
  rolesById: new Map(library.roles.map((role) => [role.id, role])),
  scriptsById: new Map(library.scripts.map((script) => [script.id, script])),
};

async function getFullCatalog(data = library) {
  const { addDetails, readCollections } = await loading;
  return addDetails(readCollections(viaJson(buildCatalogData(data))), viaJson(buildDetailsData(data)));
}

// As catalog-data.js puts the answer of GET /api/<kind>/<id> together.
function getOwnCatalog(kind, item, data, dataIndexes) {
  const related = viaJson(buildRelated(kind, item, data, dataIndexes));
  const catalog = { roles: [], scripts: [], jinxes: [], terms: [], ...related };
  return { ...catalog, [kind]: [viaJson(item), ...catalog[kind].filter((other) => other.id !== item.id)] };
}

async function getPage(kind, id) {
  const { buildDetailPage } = await loading;
  return buildDetailPage(kind, id, await getFullCatalog()).html;
}

const headings = (html) => [...html.matchAll(/<h2>([^<]*)<\/h2>/g)].map((match) => match[1]);

test("the ability comes right after the name, before everything else", async () => {
  const html = await getPage("roles", "r001");
  const order = ["<h1>占卜师</h1>", "Fortune Teller", "每个夜晚，你要选择两名玩家。", "占卜师是《上架板子》", "detail-tags", "夜晚行动", "相克规则", "所属剧本"];
  const positions = order.map((text) => html.indexOf(text));
  assert.ok(positions.every((position) => position > 0), String(positions));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.match(html, /<p class="role-english-name" lang="en">Fortune Teller<\/p>/);
  assert.doesNotMatch(await getPage("roles", "r003"), /role-english-name|xitele/i);
});

test("a role without texts of its own gets no advice, and nothing empty", async () => {
  for (const id of ["r001", "r002", "r003", "r004"]) {
    assert.doesNotMatch(await getPage("roles", id), /玩家玩法提示|说书人注意|常见误区|关键词|关联角色|暂无|无关/, id);
  }
  assert.deepEqual(Object.keys(library.roles[0].detail).sort(), ["abilitySummary", "overview", "relatedRoleIds"]);

  const plain = await getPage("roles", "r004");
  assert.deepEqual(headings(plain), []);
  assert.match(plain, /detail-layout--side-only/);
  assert.doesNotMatch(plain, /<article class="detail-main">/);
});

test("what a role's own YAML says is shown", async () => {
  const html = await getPage("roles", "r005");
  assert.deepEqual(headings(html), ["玩家玩法提示", "常见误区"], "and 说书人注意, which it does not have, is not filled up");
  assert.match(html, /自己写的玩法。[\s\S]*自己写的误区。/);
  assert.match(html, /关键词[\s\S]*中毒[\s\S]*关联角色[\s\S]*href="\/roles\/r002"/);
});

test("night actions are shown per night, placeholders are not", async () => {
  const html = await getPage("roles", "r001");
  assert.match(html, /<h3>首夜<\/h3>\s*<p>唤醒占卜师。<\/p>[\s\S]*<h3>其他夜晚<\/h3>\s*<p>唤醒&lt;b&gt;占卜师&lt;\/b&gt;。<\/p>/);
  assert.doesNotMatch(await getPage("roles", "r003"), /夜晚行动/);
});

test("jinxes name and link the other role; those with draft-only roles are folded away", async () => {
  const html = await getPage("roles", "r001");
  const [open, folded] = html.slice(html.indexOf("相克规则")).split("<details");
  assert.match(open, /href="\/roles\/r002" data-link data-type="demon">小恶魔<\/a>[\s\S]*都在上架板子里的相克。/);
  assert.doesNotMatch(open, /草稿爪牙/);
  assert.match(folded, /<summary>另有 1 条与草稿板子里的角色相克<\/summary>[\s\S]*href="\/roles\/r003"[\s\S]*对方只在&lt;草稿&gt;里的相克。/);

  // Seen from the draft role, the other one is published.
  const draft = await getPage("roles", "r003");
  assert.match(draft, /href="\/roles\/r001"/);
  assert.doesNotMatch(draft, /<details/);
  // About one role alone: headed by the jinx's own name.
  assert.match(await getPage("roles", "r002"), /<strong>单独一条<\/strong>[\s\S]*只说小恶魔自己。/);
  assert.doesNotMatch(await getPage("roles", "r004"), /相克/);
});

test("while the details are missing, the page has what the catalog knows", async () => {
  const { buildDetailPage, readCollections } = await loading;
  const catalog = readCollections(viaJson(buildCatalogData(library)));
  const { html } = buildDetailPage("roles", "r001", catalog, { detailsMissing: "loading" });
  assert.match(html, /每个夜晚，你要选择两名玩家。[\s\S]*详细资料还在获取[\s\S]*都在上架板子里的相克。/);
  assert.doesNotMatch(html, /夜晚行动/);
});

test("every script, draft or not, can start a game with itself", async () => {
  for (const id of ["s001", "s002"]) {
    assert.match(await getPage("scripts", id), new RegExp(`<a class="primary-link [^"]*" href="/notes\\?create=1&amp;script=${id}" data-link>用这个板子开一局</a>`));
  }
});

test("opened from a link or from the index, a page is the same", async () => {
  const { buildDetailPage } = await loading;
  const same = (kind, item, data, dataIndexes, full) => {
    const own = getOwnCatalog(kind, item, data, dataIndexes);
    assert.deepEqual(buildDetailPage(kind, item.id, own), buildDetailPage(kind, item.id, full), item.id);
  };
  const small = await getFullCatalog();
  library.roles.forEach((role) => same("roles", role, library, indexes, small));
  library.scripts.forEach((script) => same("scripts", script, library, indexes, small));

  // And in the real library, for every role that has a jinx.
  const data = getEncyclopediaData();
  const full = await getFullCatalog(data);
  const dataIndexes = {
    rolesById: new Map(data.roles.map((role) => [role.id, role])),
    scriptsById: new Map(data.scripts.map((script) => [script.id, script])),
  };
  const withJinx = new Set(data.jinxes.flatMap((jinx) => jinx.roleIds));
  assert.ok(withJinx.size > 100);
  withJinx.forEach((id) => same("roles", dataIndexes.rolesById.get(id), data, dataIndexes, full));
});

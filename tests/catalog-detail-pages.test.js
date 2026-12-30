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
    { id: "s001", name: "上架板子", status: "published", roleIds: ["r9901", "r9902", "r9904", "r9905"] },
    { id: "s002", name: "草稿板子", status: "draft", roleIds: ["r9901", "r9903"] },
  ],
  roles: [
    {
      id: "r9901", name: "占卜师", englishName: "fortune-teller", type: "townsfolk", ability: "每个夜晚，你要选择两名玩家。",
      firstNightReminder: "唤醒占卜师。", otherNightReminder: "唤醒<b>占卜师</b>。", abilityData: { timing: "eachNight" },
    },
    { id: "r9902", name: "小恶魔", englishName: "imp", type: "demon", ability: "杀人。", abilityData: {} },
    { id: "r9903", name: "草稿爪牙", englishName: "xitele111", type: "minion", ability: "作恶。", firstNightReminder: "1", abilityData: {} },
    { id: "r9904", name: "士兵", englishName: "soldier", type: "townsfolk", ability: "恶魔的负面能力对你无效。", abilityData: {} },
    {
      id: "r9905", name: "有讲解的", englishName: "saint", type: "outsider", ability: "能力。", keywords: "中毒 死亡", abilityData: {},
      detail: { playTips: ["自己写的玩法。"], commonMistakes: ["自己写的误区。"], relatedRoleIds: ["r9902"] },
    },
  ],
  jinxes: [
    { id: "j001", name: "占卜师&小恶魔", roleIds: ["r9901", "r9902"], rule: "都在上架板子里的相克。" },
    { id: "j002", name: "占卜师&草稿爪牙", roleIds: ["r9901", "r9903"], rule: "对方只在<草稿>里的相克。" },
    { id: "j003", name: "单独一条", roleIds: ["r9902"], rule: "只说小恶魔自己。" },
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

// One of the four parts of a script's page: roles, first, other, intro.
function getPanel(html, name) {
  const start = html.indexOf(`<section class="script-panel script-panel--${name}">`);
  assert.ok(start > 0, name);
  const next = html.indexOf('<section class="script-panel ', start + 1);
  return html.slice(start, next < 0 ? html.length : next);
}

const getIntroHeadings = (html) => [...getPanel(html, "intro").matchAll(/<h3>([^<]*)<\/h3>/g)].map((match) => match[1]);

test("the ability comes right after the name, before everything else", async () => {
  const html = await getPage("roles", "r9901");
  const order = ["<h1>占卜师</h1>", "Fortune Teller", "每个夜晚，你要选择两名玩家。", "夜晚行动", "相克规则", "在 2 个板子里"];
  const positions = order.map((text) => html.indexOf(text));
  assert.ok(positions.every((position) => position > 0), String(positions));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.match(html, /<span class="role-english-name" lang="en">Fortune Teller<\/span>/);
  assert.doesNotMatch(await getPage("roles", "r9903"), /role-english-name|xitele/i);
});

test("a role without texts of its own gets no advice, and nothing empty", async () => {
  for (const id of ["r9901", "r9902", "r9903", "r9904"]) {
    assert.doesNotMatch(await getPage("roles", id), /玩家玩法提示|说书人注意|常见误区|关键词|关联角色|暂无|无关/, id);
  }
  assert.deepEqual(Object.keys(library.roles[0].detail).sort(), ["abilitySummary", "overview", "relatedRoleIds"]);

  const plain = await getPage("roles", "r9904");
  assert.deepEqual(headings(plain), []);
  assert.doesNotMatch(plain, /<(section|aside|ul|div)[^>]*>\s*<\/\1>/, "nor a frame around nothing");
});

test("what a role's own YAML says is shown", async () => {
  const html = await getPage("roles", "r9905");
  assert.deepEqual(headings(html), ["玩家玩法提示", "常见误区"], "and 说书人注意, which it does not have, is not filled up");
  assert.match(html, /自己写的玩法。[\s\S]*自己写的误区。/);
  assert.match(html, /关键词[\s\S]*中毒[\s\S]*关联角色[\s\S]*href="\/roles\/r9902"/);
});

test("a role page does not repeat its type and scripts in a sentence; an overview of its own is shown", async () => {
  const { buildDetailPage } = await loading;
  for (const id of ["r9901", "r9902", "r9903", "r9904", "r9905"]) {
    assert.doesNotMatch(await getPage("roles", id), /class="lead"|detail-tags/, id);
  }
  const catalog = await getFullCatalog();
  assert.match(buildDetailPage("roles", "r9901", catalog).meta.description, /^占卜师是《上架板子》/, "search engines still get it");

  const roles = catalog.roles.map((role) => (role.id === "r9901" ? { ...role, detail: { ...role.detail, overview: "自己写的介绍。" } } : role));
  assert.match(buildDetailPage("roles", "r9901", { ...catalog, roles }).html, /<p class="lead">自己写的介绍。<\/p>/);
});

test("a script page only shows what is written about the script, and nothing made up", async () => {
  const { buildDetailPage } = await loading;
  const catalog = await getFullCatalog();
  const withScript = (extra) => ({ ...catalog, scripts: catalog.scripts.map((script) => (script.id === "s001" ? { ...script, ...extra } : script)) });
  const getScriptPage = (extra) => buildDetailPage("scripts", "s001", withScript(extra));

  // Nothing at all, and what importers leave behind.
  for (const extra of [{}, { text: "上架板子", en: "上架板子" }, { en: "原来的名字" }, { text: "无" }, { text: "。。。" }, { detail: { overview: "这里填写剧本介绍。" } }]) {
    const { html, meta } = getScriptPage(extra);
    assert.doesNotMatch(html, /class="lead"|核心体验|特殊关注|<aside/, JSON.stringify(extra));
    assert.deepEqual(getIntroHeadings(html), []);
    assert.match(html, /<p class="detail-line"><span>4 个角色<\/span> <\/p>/, "the name is not said twice");
    assert.doesNotMatch(html, /作者|未知|detail-tags/);
    assert.match(meta.description, /^《上架板子》收录 4 个角色：2 镇民 \/ 1 外来者 \/ 1 恶魔。/);
  }

  // With nothing but the line that a wide screen has in the head, 介绍 is left out there: a heading over a stock picture.
  const bare = { id: "s9999", name: "没有图的板子", status: "draft", roleIds: ["r9901"] };
  const getBarePage = (extra) => buildDetailPage("scripts", "s9999", { ...catalog, scripts: [{ ...bare, ...extra }] }).html;
  for (const extra of [{}, { text: "一句介绍。" }, { image: "/assets/clock-tower-night.jpg" }]) {
    assert.match(getBarePage(extra), /<section class="script-panel script-panel--intro is-empty">/, JSON.stringify(extra));
  }
  for (const extra of [{ image: "https://example.test/own.png" }, { tags: ["自己的标签"] }, { detail: { storytellerNotes: ["一条提示。"] } }]) {
    assert.match(getBarePage(extra), /<section class="script-panel script-panel--intro">/, JSON.stringify(extra));
  }

  const { html, meta } = getScriptPage({
    en: "Published",
    author: "写板子的人",
    level: "入门",
    tags: ["民间剧本", "自己的标签"],
    detail: { overview: "自己写的介绍。", playStyle: ["自己写的体验。"], bestFor: ["新手"] },
    additional: [{ 剧本介绍: "第一段。<br><br>第二段。" }, "一条规则。", { 剧本介绍: "自己写的介绍。" }, { 剧本介绍: "" }],
  });
  assert.equal(meta.description, "自己写的介绍。");
  assert.match(html, /<p class="detail-line"><span>4 个角色<\/span> <span class="script-author">作者：写板子的人<\/span> <span lang="en">Published<\/span> <span class="script-lead">自己写的介绍。<\/span><\/p>/);
  assert.doesNotMatch(html, /入门|民间剧本|is-empty/, "neither the level nor a tag that says the same");
  assert.match(html, /<ul class="detail-tags"><li>自己的标签<\/li><\/ul>/);
  assert.deepEqual(getIntroHeadings(html), ["核心体验", "剧本介绍", "额外规则", "适合玩家"], "the introduction is not shown twice");
  assert.match(html, /<li>第一段。<\/li><li>第二段。<\/li>/);
});

test("the four parts of a script's page are all on it, one of them chosen; the tabs need no script", async () => {
  const html = await getPage("scripts", "s001");
  const tabs = [...html.matchAll(/<input class="page-tab page-tab--(\w+)" type="radio" name="script-tab" id="([\w-]+)" data-page-tab( checked)? \/>/g)];
  assert.deepEqual(tabs.map(([, name, , checked]) => [name, Boolean(checked)]), [["roles", true], ["first", false], ["other", false], ["intro", false]]);
  const labels = [...html.matchAll(/<label for="([\w-]+)">([^<]+)<\/label>/g)].map(([, id, label]) => [id, label]);
  assert.deepEqual(labels, tabs.map(([, , id], index) => [id, ["角色", "首夜", "其他夜晚", "介绍"][index]]));
  assert.deepEqual(headings(html), ["角色", "首夜", "其他夜晚", "介绍"], "every part, with a heading for the screen that shows all of them");
  tabs.forEach(([, name]) => assert.ok(getPanel(html, name).length > 60, name));
});

test("the roles of a script are links to their pages, with the ability folded under each name", async () => {
  const panel = getPanel(await getPage("scripts", "s001"), "roles");
  assert.deepEqual([...panel.matchAll(/<span class="band-label">([^<]+)<\/span> <span class="band-count">(\d+)<\/span>/g)].map(([, label, count]) => [label, count]),
    [["镇民", "2"], ["外来者", "1"], ["恶魔", "1"]]);
  assert.match(panel, /<a href="\/roles\/r9901" data-role-name="r9901" aria-expanded="false" aria-controls="role-box-r9901"><span class="script-image-missing role-icon" aria-hidden="true">占<\/span>占卜师<\/a>/);
  assert.match(panel, /<li class="role-box" id="role-box-r9901" hidden><p>每个夜晚，你要选择两名玩家。<\/p><a href="\/roles\/r9901" data-link>查看角色详情<\/a><\/li>/);
});

test("a script without roles says so; the number of roles is the number of names, in every script there is", async () => {
  const { buildDetailPage } = await loading;
  const catalog = await getFullCatalog();
  const scripts = [{ id: "s003", name: "空草稿", status: "draft", roleIds: [] }];
  const empty = buildDetailPage("scripts", "s003", { ...catalog, scripts }).html;
  assert.match(getPanel(empty, "roles"), /<p class="script-note">0 个已录入角色<\/p>/);
  assert.match(empty, /<p class="detail-line"><span>0 个角色<\/span> <\/p>/);
  assert.doesNotMatch(await getPage("scripts", "s001"), /已录入角色/);

  const library = await getFullCatalog(getEncyclopediaData());
  const wrong = library.scripts.filter(({ id }) => {
    const { html } = buildDetailPage("scripts", id, library);
    const [said, shown] = [html.match(/<span>(\d+) 个角色<\/span>/)[1], html.match(/ data-role-name="/g)?.length || 0];
    return Number(said) !== shown || /已录入角色/.test(html) !== (shown === 0);
  });
  assert.deepEqual(wrong.map(({ id }) => id), []);
});

test("the few travellers of another type are shown as travellers", async () => {
  const { buildDetailPage } = await loading;
  const catalog = await getFullCatalog();
  const roles = catalog.roles.map((role) => (role.id === "r9903" ? { ...role, type: "traveller2" } : role));
  const scripts = catalog.scripts.map((script) => (script.id === "s002" ? { ...script, nightOrder: { first: ["r9903"], other: [] } } : script));
  const { html, meta } = buildDetailPage("scripts", "s002", { ...catalog, roles, scripts });
  assert.match(getPanel(html, "roles"), /<span class="band-label">旅行者<\/span> <span class="band-count">1<\/span>[\s\S]*data-role-name="r9903"/);
  assert.match(getPanel(html, "first"), /<li data-type="traveller">[\s\S]*<span class="visually-hidden">旅行者<\/span>/);
  assert.match(meta.description, /收录 2 个角色：1 镇民 \/ 1 旅行者。/);

  const role = buildDetailPage("roles", "r9903", { ...catalog, roles }).html;
  assert.match(role, /<article class="detail role-page" data-type="traveller">[\s\S]*<b>旅行者<\/b>/);
  assert.match(buildDetailPage("roles", "r9901", { ...catalog, roles }).html, /href="\/roles\/r9903" data-link data-type="traveller"/);
  assert.doesNotMatch(html + role, /traveller2/);
});

test("the night order says what the storyteller does, where that is known", async () => {
  const { buildDetailPage, readCollections } = await loading;
  const nightOrder = { first: ["r9902", "r9901", "r9903"], other: ["r9901"] };
  const withOrder = (catalog, extra) => ({ ...catalog, scripts: catalog.scripts.map((script) => (script.id === "s001" ? { ...script, nightOrder, ...extra } : script)) });
  const rowsOf = (html, night) => [...getPanel(html, night).matchAll(/<li data-type="(\w+)">([\s\S]*?)<\/li>/g)].map(([, type, row]) => ({
    type,
    position: row.match(/night-position">(\d+)</)[1],
    name: row.match(/data-link><span class="script-image-missing role-icon" aria-hidden="true">.<\/span>([^<]*)<\/a>/)[1],
    label: row.match(/<span class="visually-hidden">([^<]*)<\/span>/)[1],
    texts: [...row.matchAll(/<p>([^<]*)<\/p>/g)].map((match) => match[1]),
    hasBox: row.includes("<div"),
  }));

  const full = buildDetailPage("scripts", "s001", withOrder(await getFullCatalog())).html;
  assert.deepEqual(rowsOf(full, "first"), [
    { type: "demon", position: "1", name: "小恶魔", label: "恶魔", texts: [], hasBox: false },
    { type: "townsfolk", position: "2", name: "占卜师", label: "镇民", texts: ["唤醒占卜师。"], hasBox: true },
    { type: "minion", position: "3", name: "草稿爪牙", label: "爪牙", texts: [], hasBox: false }, // "1" is a placeholder
  ], "the type is the colour of the name, and a word for screen readers");
  assert.deepEqual(rowsOf(full, "other").map((row) => row.texts), [["唤醒&lt;b&gt;占卜师&lt;/b&gt;。"]]);
  assert.doesNotMatch(full, /夜序为推算结果/);
  const estimated = buildDetailPage("scripts", "s001", withOrder(await getFullCatalog(), { nightOrderEstimated: true })).html;
  assert.equal(estimated.match(/夜序为推算结果，请在开局前核对原剧本。/g).length, 2, "said on both nights");

  // From /api/catalog alone, or with a copy of the answer from before it had these texts: the names, and nothing empty.
  const names = buildDetailPage("scripts", "s001", withOrder(readCollections(viaJson(buildCatalogData(library))))).html;
  assert.deepEqual(rowsOf(names, "first").map((row) => [row.name, row.texts, row.hasBox]), [["小恶魔", [], false], ["占卜师", [], false], ["草稿爪牙", [], false]]);
  assert.match(getPanel(await getPage("scripts", "s001"), "first"), /无固定首夜行动。/);
  assert.match(getPanel(await getPage("scripts", "s001"), "other"), /无固定其他夜晚行动。/);
});

test("long lists are folded: the scripts of a role after 8, the jinxes of a script after 12", async () => {
  const { buildDetailPage } = await loading;
  const catalog = await getFullCatalog();
  const scripts = Array.from({ length: 11 }, (_, index) => ({ id: `s1${index}`, name: `板子${index}`, status: "published", roleIds: ["r9904"] }));
  const roles = catalog.roles.map((role) => (role.id === "r9904" ? { ...role, scriptIds: scripts.map((script) => script.id) } : role));
  const role = buildDetailPage("roles", "r9904", { ...catalog, roles, scripts }).html;
  assert.match(role, /在 11 个板子里/);
  const [open, folded] = role.split("<details");
  assert.equal(open.match(/href="\/scripts\/s1/g).length, 8);
  assert.match(folded, /<summary>其余 3 个板子<\/summary>/);
  assert.equal(folded.match(/href="\/scripts\/s1/g).length, 3);

  const jinxes = Array.from({ length: 15 }, (_, index) => ({ id: `j${index}`, name: "占卜师 & 小恶魔", roleIds: ["r9901", "r9902"], rule: `第 ${index} 条。` }));
  const panel = getPanel(buildDetailPage("scripts", "s001", { ...catalog, jinxes }).html, "roles");
  assert.match(panel, /15 条相克规则/);
  assert.equal(panel.split("<details")[0].match(/第 \d+ 条。/g).length, 12);
  assert.match(panel, /<summary>其余 3 条相克规则<\/summary>/);
});

test("night actions are shown per night, placeholders are not", async () => {
  const html = await getPage("roles", "r9901");
  assert.match(html, /<h3>首夜<\/h3>\s*<p>唤醒占卜师。<\/p>[\s\S]*<h3>其他夜晚<\/h3>\s*<p>唤醒&lt;b&gt;占卜师&lt;\/b&gt;。<\/p>/);
  assert.doesNotMatch(await getPage("roles", "r9903"), /夜晚行动/);
});

test("jinxes name and link the other role; those with draft-only roles are folded away", async () => {
  const html = await getPage("roles", "r9901");
  const [open, folded] = html.slice(html.indexOf("相克规则")).split("<details");
  assert.match(open, /href="\/roles\/r9902" data-link data-type="demon"><span class="script-image-missing role-icon" aria-hidden="true">小<\/span>小恶魔<\/a>[\s\S]*都在上架板子里的相克。/);
  assert.doesNotMatch(open, /草稿爪牙/);
  assert.match(folded, /<summary>另有 1 条与草稿板子里的角色相克<\/summary>[\s\S]*href="\/roles\/r9903"[\s\S]*对方只在&lt;草稿&gt;里的相克。/);

  // Seen from the draft role, the other one is published.
  const draft = await getPage("roles", "r9903");
  assert.match(draft, /href="\/roles\/r9901"/);
  assert.doesNotMatch(draft, /<details/);
  // About one role alone: headed by the jinx's own name.
  assert.match(await getPage("roles", "r9902"), /<strong>单独一条<\/strong>[\s\S]*只说小恶魔自己。/);
  assert.doesNotMatch(await getPage("roles", "r9904"), /相克/);
});

// 写在「私货商人」名下的房规只属于一个板子：别的板子就算也有这两个角色，也不照它玩。
test("a house rule of one script is on the page of that script only", async () => {
  const { buildDetailPage } = await loading;
  const { jinxAppliesToRoleSet } = require("../scripts/lib/jinx-utils.js");
  const rule = { id: "j1", name: "占卜师&小恶魔", roleIds: ["r9901", "r9902"], roleNames: ["占卜师", "小恶魔"], rule: "只在这个板子里的房规。" };
  const scripts = ["s001", "s002"].map((id) => ({ id, name: id, status: "published", roleIds: ["r9901", "r9902"] }));
  const roles = library.roles.filter(({ id }) => ["r9901", "r9902"].includes(id));
  const shownOn = async (jinx) => {
    const catalog = await getFullCatalog(augmentEncyclopedia({ scripts, roles, jinxes: [jinx], terms: [] }));
    const pages = [["scripts", "s001"], ["scripts", "s002"], ["roles", "r9901"]];
    const shown = pages.filter(([kind, id]) => buildDetailPage(kind, id, catalog).html.includes(rule.rule)).map(([, id]) => id);
    // The export of a script takes the same ones.
    const exported = scripts.filter(({ id }) => jinxAppliesToRoleSet(jinx, new Set(["r9901", "r9902"]), { sourceScriptId: id })).map(({ id }) => id);
    assert.deepEqual(exported, shown.filter((id) => id !== "r9901"));
    return shown;
  };
  assert.deepEqual(await shownOn({ ...rule, appliesWhen: "source", sourceScriptIds: ["s002"] }), ["s002"]);
  // Any other jinx goes with its characters, wherever it was first seen.
  assert.deepEqual(await shownOn({ ...rule, sourceScriptIds: ["s002"] }), ["s001", "s002", "r9901"]);
});

test("while the details are missing, the page has what the catalog knows", async () => {
  const { buildDetailPage, readCollections } = await loading;
  const catalog = readCollections(viaJson(buildCatalogData(library)));
  const { html } = buildDetailPage("roles", "r9901", catalog, { detailsMissing: "loading" });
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

test("the page of a role that no script has any more points to the one that took its place", async () => {
  const { buildDetailPage } = await loading;
  const role = (id, name, more) => ({ id, name, type: "townsfolk", ability: "能力。", abilityData: {}, ...more });
  const pagesOf = async (id, scripts, others) => {
    const data = augmentEncyclopedia({ scripts, roles: [role("r1", "热气球"), ...others], jinxes: [], terms: [] });
    const dataIndexes = { rolesById: new Map(data.roles.map((item) => [item.id, item])), scriptsById: new Map(data.scripts.map((item) => [item.id, item])) };
    const own = getOwnCatalog("roles", data.roles.find((item) => item.id === id), data, dataIndexes);
    const pages = [data, await getFullCatalog(data), own].map((catalog) => buildDetailPage("roles", id, catalog));
    pages.forEach((page) => assert.equal(page.html, pages[0].html, "the same from the server, the catalog and one request"));
    return pages[0];
  };
  const board = (roleIds, status = "published") => ({ id: "s1", name: "板子", status, roleIds });
  const renamed = role("r2", "气球驾驶员", { formerNames: ["热气球"] });
  const link = /已换成<\/h2>[\s\S]*href="\/roles\/r2"[\s\S]*气球驾驶员[\s\S]*未归属板子/;

  const page = await pagesOf("r1", [board(["r2"])], [renamed]);
  assert.match(page.html, link);
  assert.equal(page.meta.noindex, true);
  assert.doesNotMatch((await pagesOf("r2", [board(["r2"])], [renamed])).html, /已换成|热气球/, "the new one does not say its former name");
  // A role of a script, even a draft, is one of its own; and what only drafts have has not taken anybody's place.
  assert.doesNotMatch((await pagesOf("r1", [board(["r2"]), { ...board(["r1"], "draft"), id: "s2" }], [renamed])).html, /已换成/);
  assert.doesNotMatch((await pagesOf("r1", [board(["r2"], "draft")], [renamed])).html, /已换成/);
  assert.doesNotMatch((await pagesOf("r1", [board(["r2"])], [role("r2", "热气球")])).html, /已换成/, "only the same name");
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const scripts = [
  { id: "s1", name: "暗流涌动", status: "published" },
  { id: "s2", name: "黯月初升" }, // no status counts as published
  { id: "s3", name: "自制板子甲", status: "draft" },
  { id: "s4", name: "自制板子乙", status: "draft" },
];

const roles = [
  { id: "r1", name: "占卜师", type: "townsfolk", ability: "每个夜晚，你要选择两名玩家：你会得知他们之中是否有恶魔。", scriptIds: ["s3", "s1", "s4"], scriptNames: ["自制板子甲", "暗流涌动", "自制板子乙"] },
  { id: "r2", name: "投毒者", type: "minion", ability: "每个夜晚，你要选择一名玩家：他中毒。", scriptIds: ["s1"], scriptNames: ["暗流涌动"] },
  { id: "r3", name: "自制毒师", type: "minion", ability: "首个夜晚，你选择的玩家中毒。", scriptIds: ["s3"], scriptNames: ["自制板子甲"] },
  { id: "r4", name: "旧数据角色", type: "townsfolk", summary: "只有摘要的旧数据。", scriptId: "s2", scriptNames: ["黯月初升"] },
  { id: "r5", name: "无主角色", type: "townsfolk", ability: "没有板子。", scriptIds: [], scriptNames: [] },
];

async function loadCatalog(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-catalog-roles-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const elements = new Map();
  const element = () => ({ innerHTML: "", textContent: "", hidden: false, value: "", attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } });
  for (const selector of ["#app", "#roleGrid", "#roleResultCount", "#roleScopeToggle", "#searchInput"]) {
    elements.set(selector, element());
  }
  global.window = { clearTimeout, setTimeout, localStorage: { getItem: () => null, setItem: () => {} } };
  global.document = {
    title: "",
    querySelector: (selector) => elements.get(selector) || null,
    querySelectorAll: () => [],
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = { state: (await load("state.js")).state, indexes: await load("catalog-indexes.js"), elements, load };
  t.after(async () => {
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.scripts = scripts;
  modules.state.roles = roles;
  modules.state.activeFilter = "all";
  modules.state.roleScope = "published";
  return modules;
}

const names = (list) => list.map((role) => role.name).sort();

test("catalog stars persist independently and combine with role filters", async (t) => {
  const { elements, indexes, load, state } = await loadCatalog(t);
  const { toggleFavorite } = await load("catalog-favorites.js");
  const storage = new Map();
  window.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const grid = elements.get("#roleGrid");
  const readStars = () => Object.fromEntries([...grid.innerHTML.matchAll(/data-star="role:(\w+)"[^>]* aria-pressed="(\w+)"/g)].map(([, id, pressed]) => [id, pressed]));
  toggleFavorite("role:r1");
  toggleFavorite("script:s1");
  indexes.renderRoleIndex();
  assert.deepEqual(readStars(), { r1: "true", r2: "false", r4: "false" });

  state.roleStarred = true;
  indexes.renderRoleIndex();
  assert.match(elements.get("#app").innerHTML, /id="roleStars"[^>]* aria-label="只看收藏" aria-pressed="true"/);
  assert.deepEqual(readStars(), { r1: "true" });
  state.activeFilter = "minion";
  assert.deepEqual(indexes.getRoleMatches("").visible, []);
  state.activeFilter = "all";
  toggleFavorite("role:r1");
  assert.deepEqual(indexes.getRoleMatches("").visible, []);
});

test("the role index lists only roles from published scripts until the scope is widened", async (t) => {
  const { state, indexes } = await loadCatalog(t);

  let matches = indexes.getRoleMatches("");
  assert.deepEqual(names(matches.visible), ["占卜师", "投毒者", "旧数据角色"]);
  assert.equal(matches.hiddenCount, 2);

  state.roleScope = "all";
  matches = indexes.getRoleMatches("");
  assert.equal(matches.visible.length, 5);
  assert.equal(matches.hiddenCount, 0);
});

test("role search matches ability text, and reports matches hidden by the scope", async (t) => {
  const { state, indexes } = await loadCatalog(t);

  const matches = indexes.getRoleMatches("中毒");
  assert.deepEqual(names(matches.visible), ["投毒者"]);
  assert.equal(matches.hiddenCount, 1);

  // Roles that only carry the legacy `summary` field stay searchable.
  assert.deepEqual(names(indexes.getRoleMatches("旧数据").visible), ["旧数据角色"]);

  state.activeFilter = "townsfolk";
  assert.deepEqual(names(indexes.getRoleMatches("中毒").visible), []);
});

test("role search finds English names, with or without the hyphen", async (t) => {
  const { state, indexes } = await loadCatalog(t);
  state.roles = [{ ...roles[0], englishName: "fortune-teller" }, { ...roles[1], englishName: "poisoner" }];

  assert.deepEqual(names(indexes.getRoleMatches("Poisoner").visible), ["投毒者"]);
  for (const query of ["fortune-teller", "Fortune Teller", "fortune"]) {
    assert.deepEqual(names(indexes.getRoleMatches(query).visible), ["占卜师"], query);
  }
});

test("role search finds a role by a former name and says so; nothing else shows the former name", async (t) => {
  const { state, indexes, elements } = await loadCatalog(t);
  state.roles = [{ ...roles[0], name: "气球驾驶员", formerNames: ["<热气球>"] }, roles[1]];
  const search = (query) => {
    elements.get("#searchInput").value = query;
    indexes.renderRoles();
    return elements.get("#roleGrid").innerHTML;
  };
  assert.match(search("热气球"), /<h3>气球驾驶员 <small>原名 &lt;热气球&gt;<\/small><\/h3>/);
  for (const query of ["", "气球驾驶员", "占", "气球", "暗流涌动"]) {
    const html = search(query);
    assert.doesNotMatch(html, /原名|热气球/, query);
  }
  assert.match(search("气球"), /<h3>气球驾驶员<\/h3>/);
});

test("the list shows the abilities; the search (site-search.js) a short script line with published scripts first", async (t) => {
  const { indexes, elements } = await loadCatalog(t);

  assert.equal(indexes.getRoleScriptSummary(roles[0]), "暗流涌动、自制板子甲 等 3 个板子");
  assert.equal(indexes.getRoleScriptSummary(roles[1]), "暗流涌动");
  assert.equal(indexes.getRoleScriptSummary(roles[4]), "未归属板子");
  assert.equal(indexes.getRoleAbilityText(roles[3]), "只有摘要的旧数据。");

  indexes.renderRoles();
  const html = elements.get("#roleGrid").innerHTML;
  assert.ok(html.includes("你会得知他们之中是否有恶魔"));
  assert.ok(!html.includes("undefined"));
  assert.ok(!html.includes("自制毒师"));
  assert.equal(elements.get("#roleResultCount").textContent, "3 个角色");
  const toggle = elements.get("#roleScopeToggle");
  assert.equal(toggle.hidden, false);
  assert.match(toggle.textContent, /另有 2 个/);
  assert.equal(toggle.attributes["aria-pressed"], "false");
});

test("each name in the role index has its icon in front, inside the link", async (t) => {
  const { state, indexes, elements } = await loadCatalog(t);
  state.roles = [{ ...roles[0], hasIcon: true }, roles[1]];
  indexes.renderRoles();
  const html = elements.get("#roleGrid").innerHTML;
  assert.match(html, /<a href="\/roles\/r1" data-link>\s*<img class="role-icon" src="\/assets\/roles\/small\/r1\.webp"[^>]*>\s*<h3>占卜师<\/h3>/);
  assert.match(html, /<a href="\/roles\/r2" data-link>\s*<span class="script-image-missing role-icon"[^>]*>投<\/span>\s*<h3>投毒者<\/h3>/);
});

test("roles without script names, as /api/catalog sends them, look the names up in the scripts", async (t) => {
  const { state, indexes } = await loadCatalog(t);
  state.roles = roles.map(({ scriptNames, ...role }) => role);

  assert.equal(indexes.getRoleScriptSummary(state.roles[0]), "暗流涌动、自制板子甲 等 3 个板子");
  assert.equal(indexes.getRoleScriptSummary(state.roles[3]), "黯月初升");
  assert.equal(indexes.getRoleScriptSummary(state.roles[4]), "未归属板子");
  // Searching by script name, published or not.
  assert.deepEqual(names(indexes.getRoleMatches("暗流涌动").visible), ["占卜师", "投毒者"]);
  state.roleScope = "all";
  assert.deepEqual(names(indexes.getRoleMatches("自制板子甲").visible), ["占卜师", "自制毒师"]);
});

test("a search that only matches draft-script roles explains why the list is empty", async (t) => {
  const { indexes, elements } = await loadCatalog(t);
  elements.get("#searchInput").value = "自制毒师";
  indexes.renderRoles();
  assert.match(elements.get("#roleGrid").innerHTML, /已上架板子里没有匹配的角色/);
  assert.match(elements.get("#roleScopeToggle").textContent, /另有 1 个/);
});

test("the role search is still there after coming back from a role's page", async (t) => {
  const { indexes, elements, state } = await loadCatalog(t);
  state.roleQuery = '占卜"';
  indexes.renderRoleIndex();
  assert.match(elements.get("#app").innerHTML, /id="searchInput" type="search" value="占卜&quot;"/);
});

test("the script list and a script's own page use the picture that gives way to a block when it fails", async (t) => {
  const { indexes, elements, state, load } = await loadCatalog(t);
  const grid = { innerHTML: "" };
  elements.set("#scriptGrid", grid);
  state.scripts = [{ ...scripts[0], image: "https://x.test/a.png" }, { ...scripts[1], image: "" }];
  indexes.renderScripts();
  assert.match(grid.innerHTML, /<img class="script-card-image" src="https:\/\/x\.test\/a\.png"[^>]* data-initial="暗" loading="lazy"/);
  assert.match(grid.innerHTML, /<span class="script-image-missing script-card-image" aria-hidden="true">黯<\/span>/);

  const { buildDetailPage } = await load("catalog-details.js");
  const page = (id) => buildDetailPage("scripts", id, { scripts: state.scripts, roles: [], terms: [], jinxes: [] }).html;
  assert.match(page("s1"), /<img class="detail-image" src="https:\/\/x\.test\/a\.png"[^>]* data-initial="暗"/);
  assert.match(page("s2"), /<span class="script-image-missing detail-image" aria-hidden="true">黯<\/span>/);
});

test("headings go down one level at a time: h1, the types, their roles", async (t) => {
  const { indexes, elements, state } = await loadCatalog(t);
  const levels = () => [...`${elements.get("#app").innerHTML}${elements.get("#roleGrid").innerHTML}`.matchAll(/<h([1-6])/g)].map((match) => Number(match[1]));
  indexes.renderRoleIndex();
  assert.deepEqual(levels(), [1, 2, 3, 3, 2, 3]);
  state.activeFilter = "townsfolk";
  indexes.renderRoleIndex();
  assert.deepEqual(levels(), [1, 2, 3, 3], "the band of the only type is its heading too");
});

test("the filters: seven types, each a button that says whether it is chosen", async (t) => {
  const { elements, indexes, state } = await loadCatalog(t);
  state.activeFilter = "minion";
  indexes.renderRoleIndex();
  const buttons = [...elements.get("#app").innerHTML.matchAll(/<button type="button" class="filter" data-filter="(\w+)"[^>]* aria-pressed="(\w+)">([^<]+)<\/button>/g)];
  assert.deepEqual(buttons.map(([, type, , label]) => [type, label]), [
    ["townsfolk", "镇民"], ["outsider", "外来者"], ["minion", "爪牙"], ["demon", "恶魔"], ["traveller", "旅行者"], ["fabled", "传奇"], ["all", "全部"],
  ]);
  assert.deepEqual(buttons.filter(([, , pressed]) => pressed === "true").map(([, type]) => type), ["minion"]);
});

test("every role stands under one of the types, also the few travellers with a type of their own", async (t) => {
  const { elements, indexes, state } = await loadCatalog(t);
  const grid = elements.get("#roleGrid");
  const readBands = () => [...grid.innerHTML.matchAll(/<span class="band-label">([^<]+)<\/span> <span class="band-count">(\d+)<\/span>/g)].map(([, label, count]) => [label, Number(count)]);
  state.roles = [...roles, { id: "r6", name: "暗夜公爵", type: "traveller2", ability: "能力。", scriptIds: ["s3"] }];
  state.roleScope = "all";
  elements.get("#searchInput").value = "暗夜公爵";
  indexes.renderRoles();
  assert.equal(elements.get("#roleResultCount").textContent, "1 个角色");
  assert.deepEqual(readBands(), [["旅行者", 1]]);
  assert.match(grid.innerHTML, /href="\/roles\/r6"/);
  assert.deepEqual(names(indexes.getRoleMatches("旅行者").visible), ["暗夜公爵"], "found by the word the list shows");
  state.activeFilter = "traveller";
  assert.deepEqual(names(indexes.getRoleMatches("").visible), ["暗夜公爵"]);

  // The real library: nothing is counted above the list that is not in it.
  const library = getEncyclopediaData();
  Object.assign(state, { roles: library.roles, scripts: library.scripts, activeFilter: "all" });
  elements.get("#searchInput").value = "";
  indexes.renderRoles();
  assert.equal(elements.get("#roleResultCount").textContent, `${library.roles.length} 个角色`);
  assert.equal(readBands().reduce((sum, [, count]) => sum + count, 0), library.roles.length);
});

test("40 of a type at first, then 60 more at a time; the rest is there after going back, not after opening the list anew", async (t) => {
  const { elements, indexes, state } = await loadCatalog(t);
  const grid = elements.get("#roleGrid");
  state.roles = Array.from({ length: 150 }, (_, index) => ({ id: `t${index}`, name: `镇民${index}`, type: "townsfolk", ability: "能力。", scriptIds: ["s1"] }))
    .concat(Array.from({ length: 61 }, (_, index) => ({ id: `m${index}`, name: `爪牙${index}`, type: "minion", ability: "能力。", scriptIds: ["s1"] })));
  const read = () => ({
    rows: [...grid.innerHTML.matchAll(/href="\/roles\/(\w)/g)].reduce((counts, [, type]) => ({ ...counts, [type]: (counts[type] || 0) + 1 }), {}),
    more: [...grid.innerHTML.matchAll(/data-catalog-action="more-roles" data-type="(\w+)">([^<]+)</g)].map(([, type, text]) => `${type}: ${text}`),
  });
  indexes.renderRoleIndex();
  assert.deepEqual(read(), { rows: { t: 40, m: 40 }, more: ["townsfolk: 继续显示镇民（还有 110 个）", "minion: 继续显示爪牙（还有 21 个）"] });
  assert.match(grid.innerHTML, /<span class="band-label">镇民<\/span> <span class="band-count">150<\/span>/, "the band has the whole number");

  indexes.showMoreRoles("townsfolk");
  assert.deepEqual(read().rows, { t: 100, m: 40 });
  indexes.renderRoleIndex({ returning: true });
  assert.deepEqual(read().rows, { t: 100, m: 40 });
  indexes.renderRoleIndex();
  assert.deepEqual(read().rows, { t: 40, m: 40 });
});

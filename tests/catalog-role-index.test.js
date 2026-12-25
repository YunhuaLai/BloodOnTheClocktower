const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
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

test("catalog stars persist independently and combine with role filters", async t => {
  const { indexes, elements, state } = await loadCatalog(t);
  const storage = new Map();
  window.localStorage = {getItem:key => storage.get(key), setItem:(key,value) => storage.set(key,value)};
  const grid = elements.get("#roleGrid");
  const filter = {checked:false};
  elements.set("#roleStars", filter);
  indexes.renderRoleIndex();
  const star = {dataset:{star:"role:r1"},setAttribute() {}};
  const click = () => grid.onclick({target:{closest:() => star}});
  click();
  indexes.renderRoleIndex();
  filter.checked = true;
  filter.onchange();
  assert.match(grid.innerHTML, /role:r1/);
  assert.doesNotMatch(grid.innerHTML, /role:r2/);
  state.activeFilter = "minion";
  assert.deepEqual(indexes.getRoleMatches("",true).visible, []);
  state.activeFilter = "all";
  click();
  assert.deepEqual(indexes.getRoleMatches("",true).visible, []);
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

test("role cards show the ability and a short script line with published scripts first", async (t) => {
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

test("roles without script names, as /api/catalog sends them, look the names up in the scripts", async (t) => {
  const { state, indexes, elements } = await loadCatalog(t);
  state.roles = roles.map(({ scriptNames, ...role }) => role);

  assert.equal(indexes.getRoleScriptSummary(state.roles[0]), "暗流涌动、自制板子甲 等 3 个板子");
  assert.equal(indexes.getRoleScriptSummary(state.roles[3]), "黯月初升");
  assert.equal(indexes.getRoleScriptSummary(state.roles[4]), "未归属板子");
  // Searching by script name, published or not.
  assert.deepEqual(names(indexes.getRoleMatches("暗流涌动").visible), ["占卜师", "投毒者"]);
  state.roleScope = "all";
  assert.deepEqual(names(indexes.getRoleMatches("自制板子甲").visible), ["占卜师", "自制毒师"]);
  indexes.renderRoles();
  assert.ok(elements.get("#roleGrid").innerHTML.includes("暗流涌动、自制板子甲 等 3 个板子"));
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
  assert.match(grid.innerHTML, /<img src="https:\/\/x\.test\/a\.png"[^>]* data-initial="暗" loading="lazy"/);
  assert.match(grid.innerHTML, /<span class="script-image-missing" aria-hidden="true">黯<\/span>/);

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
  assert.deepEqual(levels(), [1, 2, 2], "a list of one type has no heading of its own");
});

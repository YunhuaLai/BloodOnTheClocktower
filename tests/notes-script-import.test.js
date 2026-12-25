const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const roles = [
  { id: "r001", name: "洗衣妇", type: "townsfolk", englishName: "washerwoman" },
  { id: "r006", name: "占卜师", type: "townsfolk", englishName: "fortune-teller" },
  { id: "r008", name: "僧侣", type: "townsfolk", englishName: "monk" },
  { id: "r878", name: "", type: "townsfolk", englishName: "monk" },
  { id: "r1008", name: "囚犯", type: "outsider", englishName: "prisoner" },
  { id: "r2436", name: "卢卡", type: "townsfolk", englishName: "prisoner" },
  { id: "r020", name: "红唇女郎", type: "minion", englishName: "scarlet-woman" },
  { id: "r021", name: "小恶魔", type: "demon", englishName: "imp" },
  { id: "r104", name: "圣洁之魂", type: "fabled", englishName: "spirit-of-ivory" },
  { id: "r128", name: "窃贼", type: "traveller", englishName: "thief" },
  { id: "r900", name: "提示标记", type: "token", englishName: "some-token" },
  { id: "r458", name: "游侠", type: "traveller2", englishName: "ranger" },
];

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-script-import-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    alert: () => {},
    confirm: () => true,
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
    },
  };
  const appStub = { innerHTML: "" };
  const elements = new Map([["#app", appStub]]);
  global.document = {
    title: "",
    querySelector: (selector) => elements.get(selector) || null,
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    app: appStub,
    elements,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    actions: await load("notes/notes-game-actions.js"),
    shell: await load("notes/notes-shell.js"),
    importer: await load("notes/notes-script-import.js"),
    catalog: await load("catalog-details.js"),
    story: await load("notes/notes-storyteller-render.js"),
    setupActions: await load("notes/notes-setup-actions.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.roles = roles.map((role) => ({ ...role }));
  modules.state.scripts = [];
  modules.notes.ensureNotesState();
  return modules;
}

function openCustomSetup(modules) {
  const { state, notes } = modules;
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = { ...notes.createDefaultSetupDraft(), scriptMode: "custom" };
}

test("estimated order warnings survive bootstrap and appear at all three decision points", async t => {
  const { state, notes, shell, app, catalog, story } = await loadFrontend(t);
  const { buildBootstrapData } = require("../backend/data/catalog-summaries");
  const { SCRIPTS_DIR, readYamlFile } = require("../scripts/lib/library-io");
  const scripts = fs.readdirSync(SCRIPTS_DIR).filter(f => /^s(87[5-9]|8[89]\d|9[01]\d|920)-/.test(f))
    .map(f => readYamlFile(path.join(SCRIPTS_DIR, f)));
  assert.equal(scripts.length, 46);
  const summary = buildBootstrapData({ scripts, roles, terms: [], jinxes: [], rules: [] });
  assert.ok(summary.scripts.every(s => s.nightOrderEstimated));
  const script = { ...scripts[0], roleIds: ["r001"], nightOrder: { first: ["r001"], other: ["r001"] } };
  state.scripts = [script];
  catalog.renderDetail("scripts", script.id);
  assert.match(app.innerHTML, /夜序为推算结果/);
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  const draft = { ...notes.createDefaultSetupDraft(), scriptId: script.id, scriptMode: "script", mode: "storyteller" };
  state.notes.ui.setupDraft = draft;
  for (const query of ["", script.name, script.name.slice(0, 2)]) {
    draft.scriptQuery = query;
    shell.renderNotesPage();
    assert.match(app.innerHTML, /夜序为推算结果/);
  }
  const game = notes.createGameFromSetup({ ...draft, scriptQuery: script.name, playerCount: 7 });
  game.phaseType = "night";
  assert.match(story.renderStorytellerTab(game), /夜序为推算结果/);
  script.nightOrderEstimated = false;
  assert.doesNotMatch(story.renderStorytellerTab(game), /夜序为推算结果/);
});

test("both entry forms are read, _meta is kept apart and duplicates collapse", async (t) => {
  const { importer } = await loadFrontend(t);
  const parsed = importer.parseScriptJson(JSON.stringify([
    { id: "_meta", name: "我的剧本", author: "某人", logo: "https://example.com/x.png" },
    "washerwoman",
    { id: "imp" },
    { id: "custom_role", name: "自制角色", team: "townsfolk", ability: "……" },
    "Washer_Woman",
    42,
    null,
    ["nested"],
  ]));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.meta, { name: "我的剧本", author: "某人" });
  assert.deepEqual(parsed.entries, [
    { id: "washerwoman", name: "" },
    { id: "imp", name: "" },
    { id: "custom_role", name: "自制角色" },
  ]);
});

test("ids match englishName ignoring case, underscores, hyphens and spaces", async (t) => {
  const { importer } = await loadFrontend(t);
  assert.equal(importer.normalizeScriptRoleKey("Fortune_Teller"), "fortuneteller");
  assert.equal(importer.normalizeScriptRoleKey(" scarlet-woman "), "scarletwoman");
  assert.equal(importer.normalizeScriptRoleKey("Spirit Of Ivory"), "spiritofivory");

  const result = importer.importScriptJson(
    JSON.stringify(["FORTUNE_TELLER", "fortuneteller", "Scarlet Woman", { id: "spirit_of_ivory" }, "IMP", "thief"]),
    roles,
  );
  assert.equal(result.ok, true);
  assert.equal(result.scriptName, "");
  assert.deepEqual(result.customRoleIds, ["r006", "r020", "r021"]);
  assert.deepEqual(result.fabledRoleIds, ["r104"]);
  assert.deepEqual(result.travellerRoles, [{ id: "r128", name: "窃贼" }]);
  assert.deepEqual(result.unknown, []);
});

test("an English id shared by several site roles picks the named, earliest one", async (t) => {
  const { importer } = await loadFrontend(t);
  const result = importer.importScriptJson('["monk","prisoner"]', roles);
  assert.deepEqual(result.customRoleIds, ["r008", "r1008"]);
  const reversed = importer.importScriptJson('["monk","prisoner"]', [...roles].reverse());
  assert.deepEqual(reversed.customRoleIds, ["r008", "r1008"]);
});

test("quarantine excludes the incomplete monk and its ability from the catalog", () => {
  const { augmentEncyclopedia } = require("../backend/data/catalog");
  const data = augmentEncyclopedia({
    roles: roles.map(r => ({ ...r, quarantined: r.id === "r878" })),
    roleAbilities: [{ id: "r878", englishName: "monk", recordable: true }],
  });
  assert.ok(!data.roles.some(r => r.id === "r878"));
  assert.ok(!data.roles.find(r => r.id === "r008").abilityData?.recordable);
});

test("local exports preserve stable ids and named English collisions stay distinct", async t => {
  const { importer } = await loadFrontend(t);
  const versions = [1, 2].map(i => ({ id: "r90" + i, englishName: "shared", name: "同名", type: "townsfolk", ability: "相同" }));
  const entries = versions.map(role => ({ ...role, team: role.type }));
  const { findRoleEntry } = require("../scripts/manage-official-json");
  const files = versions.map(data => ({ data }));
  assert.equal(findRoleEntry(files, entries[1]).entry.data.id, "r902");
  const result = importer.importScriptJson(JSON.stringify([...entries,
    { id: "prisoner", name: "囚犯" }, { id: "prisoner", name: "卢卡" },
  ]), [...roles, ...versions]);
  assert.deepEqual(result.customRoleIds, ["r901", "r902", "r1008", "r2436"]);
});

test("unknown ids are reported, the rest still import", async (t) => {
  const { importer } = await loadFrontend(t);
  const result = importer.importScriptJson(
    JSON.stringify(["washerwoman", "not_a_role", { id: "homebrew_x", name: "自制甲" }, { id: "abc", name: "ABC" }, "imp", "some-token"]),
    roles,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.customRoleIds, ["r001", "r021"]);
  assert.deepEqual(result.otherRoles, [{ id: "r900", name: "提示标记" }]);
  assert.deepEqual(result.unknown.map(importer.formatUnknownScriptRole), ["not_a_role", "自制甲（homebrew_x）", "abc"]);
});

test("bad input gives a Chinese error instead of a result", async (t) => {
  const { importer } = await loadFrontend(t);
  const cases = [
    ["", /没有内容/],
    ["   ", /没有内容/],
    ["[\"washerwoman\",", /不是合法的 JSON/],
    ['{"id":"_meta","name":"x"}', /应该是一个数组/],
    ['"washerwoman"', /应该是一个数组/],
    ['[{"id":"_meta","name":"空剧本"}]', /没有任何角色/],
    ['["nope","nada"]', /一个角色都没对上/],
    ['["spirit_of_ivory","thief"]', /没有本站收录的镇民/],
  ];
  for (const [text, pattern] of cases) {
    const result = importer.importScriptJson(text, roles);
    assert.equal(result.ok, false, text);
    assert.match(result.error, pattern, text);
  }
  assert.equal(importer.importScriptJson("﻿[\"imp\",\"washerwoman\"]", roles).ok, true);
});

test("importing fills the custom pool, fabled list and name; failures leave the draft's roles alone", async (t) => {
  const modules = await loadFrontend(t);
  const { state, actions, app } = modules;
  openCustomSetup(modules);
  state.notes.ui.setupDraft.customRoleIds = ["r008"];
  state.notes.ui.setupDraft.fabledRoleIds = [];

  assert.equal(actions.importSetupScriptJson("not json"), false);
  let draft = state.notes.ui.setupDraft;
  assert.deepEqual(draft.customRoleIds, ["r008"]);
  assert.equal(draft.scriptImportText, "not json");
  assert.equal(draft.scriptImportResult.ok, false);
  assert.match(draft.scriptImportResult.error, /不是合法的 JSON/);

  assert.equal(actions.importSetupScriptJson('["nobody","nothing"]'), false);
  draft = state.notes.ui.setupDraft;
  assert.deepEqual(draft.customRoleIds, ["r008"]);
  assert.deepEqual(draft.scriptImportResult.unknown, ["nobody", "nothing"]);
  modules.shell.renderNotesPage();
  assert.match(app.innerHTML, /一个角色都没对上/);
  assert.match(app.innerHTML, /以下角色本站暂未收录/);

  const text = JSON.stringify([
    { id: "_meta", name: "周五自制", author: "说书人A" },
    "washerwoman", { id: "imp" }, "spirit_of_ivory", "thief", "mystery_role",
  ]);
  assert.equal(actions.importSetupScriptJson(text), true);
  draft = state.notes.ui.setupDraft;
  assert.equal(draft.scriptMode, "custom");
  assert.equal(draft.scriptName, "周五自制");
  assert.deepEqual(draft.customRoleIds, ["r001", "r021"]);
  assert.deepEqual(draft.fabledRoleIds, ["r104"]);
  assert.equal(draft.scriptImportText, "");
  assert.deepEqual(draft.scriptImportResult.travellers, ["窃贼"]);
  assert.deepEqual(draft.scriptImportResult.unknown, ["mystery_role"]);

  modules.shell.renderNotesPage();
  assert.match(app.innerHTML, /已导入「周五自制」（说书人A）/);
  assert.match(app.innerHTML, /以下角色本站暂未收录，没有导入/);
  assert.match(app.innerHTML, /mystery_role/);
  assert.match(app.innerHTML, /旅行者不在这里选，开局后在对局里添加/);
  assert.match(app.innerHTML, /data-notes-script-import/);
  assert.doesNotMatch(app.innerHTML, /style="/);

  assert.equal(actions.handleCreateGame(), true);
  const game = state.notes.games[0];
  assert.equal(game.scriptMode, "custom");
  assert.equal(game.scriptName, "周五自制");
  assert.deepEqual(game.customRoleIds, ["r001", "r021"]);
  assert.deepEqual(game.fabledRoleIds, ["r104"]);
});

test("a script without _meta keeps the name already typed", async (t) => {
  const modules = await loadFrontend(t);
  const { state, actions } = modules;
  openCustomSetup(modules);
  state.notes.ui.setupDraft.scriptName = "我起的名";
  assert.equal(actions.importSetupScriptJson('["washerwoman","imp"]'), true);
  assert.equal(state.notes.ui.setupDraft.scriptName, "我起的名");
});

test("a chosen file is read and imported; an oversized file is refused", async (t) => {
  const modules = await loadFrontend(t);
  const { state, actions } = modules;
  openCustomSetup(modules);

  const file = (text, size = text.length) => ({ size, text: async () => text });
  assert.equal(await actions.importSetupScriptFile(file('[{"id":"_meta","name":"文件剧本"},{"id":"washerwoman"},"imp"]')), true);
  assert.equal(state.notes.ui.setupDraft.scriptName, "文件剧本");
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["r001", "r021"]);

  assert.equal(await actions.importSetupScriptFile(file("[]", 3 * 1024 * 1024)), false);
  assert.match(state.notes.ui.setupDraft.scriptImportResult.error, /超过 2 MB/);
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["r001", "r021"]);

  assert.equal(await actions.importSetupScriptFile(file("garbage")), false);
  assert.equal(state.notes.ui.setupDraft.scriptImportText, "");
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["r001", "r021"]);
});

test("entries that are not ids are counted, traveller2 is not offered as a traveller, sizes are capped", async (t) => {
  const { importer } = await loadFrontend(t);
  const parsed = importer.parseScriptJson('[123, null, {"name":"自制"}, "", "_meta", {"id":"_meta","name":"x"}, "imp"]');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.skipped, 5);
  assert.deepEqual(parsed.entries, [{ id: "imp", name: "" }]);
  assert.equal(importer.importScriptJson('[123, null, "imp"]', roles).skipped, 2);
  assert.match(importer.importScriptJson('[123, {"name":"x"}]', roles).error, /没有可识别的角色 id（2 项格式不对）/);

  const ranger = importer.importScriptJson('["imp","ranger"]', roles);
  assert.deepEqual(ranger.travellerRoles, []);
  assert.deepEqual(ranger.otherRoles, [{ id: "r458", name: "游侠" }]);

  const longName = "名".repeat(200);
  const named = importer.importScriptJson(JSON.stringify([{ id: "_meta", name: longName }, "imp"]), roles);
  assert.equal(named.scriptName.length, 60);

  const huge = `["imp",${'"x",'.repeat(600000)}"washerwoman"]`;
  assert.ok(huge.length > importer.SCRIPT_IMPORT_MAX_BYTES);
  assert.match(importer.importScriptJson(huge, roles).error, /超过 2 MB/);
});

test("the import panel shows only in 自选角色, escapes what the script says, and lists skipped entries", async (t) => {
  const modules = await loadFrontend(t);
  const { state, notes, actions, shell, app } = modules;
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  shell.renderNotesPage();
  assert.doesNotMatch(app.innerHTML, /导入剧本 JSON/);

  openCustomSetup(modules);
  shell.renderNotesPage();
  assert.match(app.innerHTML, /导入剧本 JSON/);
  assert.doesNotMatch(app.innerHTML, /id="setupScriptImport" class="notes-script-import" open/);

  actions.importSetupScriptJson(JSON.stringify([
    { id: "_meta", name: "<img src=x onerror=1>", author: "<b>A</b>" },
    "imp", { id: "<script>x</script>", name: "<i>自制</i>" }, 7,
  ]));
  shell.renderNotesPage();
  assert.doesNotMatch(app.innerHTML, /<img src=x|<b>A<\/b>|<script>x|<i>自制/);
  assert.match(app.innerHTML, /&lt;img src=x onerror=1&gt;/);
  assert.match(app.innerHTML, /&lt;i&gt;自制&lt;\/i&gt;（&lt;script&gt;x&lt;\/script&gt;）/);
  assert.match(app.innerHTML, /另有 1 项不是角色 id/);
  assert.match(app.innerHTML, /id="setupScriptImport" class="notes-script-import" open/);
});

test("the import button reads the textarea, and the result goes away on the next setup action", async (t) => {
  const modules = await loadFrontend(t);
  const { state, setupActions, elements, app } = modules;
  openCustomSetup(modules);
  elements.set("#scriptImportText", { value: '[{"id":"_meta","name":"按钮导入"},"washerwoman","imp"]' });

  assert.equal(setupActions.handleSetupAction("import-script-json", {}, state.notes), true);
  assert.equal(state.notes.ui.setupDraft.scriptName, "按钮导入");
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["r001", "r021"]);
  assert.match(app.innerHTML, /已导入「按钮导入」/);

  // Choosing a file keeps the message until the file arrives.
  setupActions.handleSetupAction("pick-script-json", {}, state.notes);
  assert.equal(state.notes.ui.setupDraft.scriptImportResult?.ok, true);

  setupActions.handleSetupAction("toggle-setup-custom-role", { dataset: { roleId: "r006" } }, state.notes);
  assert.equal(state.notes.ui.setupDraft.scriptImportResult, null);
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["r001", "r021", "r006"]);
  assert.doesNotMatch(app.innerHTML, /已导入「按钮导入」/);

  elements.set("#scriptImportText", { value: "oops" });
  setupActions.handleSetupAction("import-script-json", {}, state.notes);
  assert.equal(state.notes.ui.setupDraft.scriptImportResult.ok, false);
  setupActions.handleSetupAction("clear-custom-roles", {}, state.notes);
  assert.equal(state.notes.ui.setupDraft.scriptImportResult, null);
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, []);
});

test("a file that fails to read does not undo edits made while it was loading", async (t) => {
  const modules = await loadFrontend(t);
  const { state, actions } = modules;
  openCustomSetup(modules);
  state.notes.ui.setupDraft.customRoleIds = ["r001"];
  const file = {
    size: 10,
    text: async () => {
      state.notes.ui.setupDraft = { ...state.notes.ui.setupDraft, customRoleIds: ["r001", "r021"] };
      throw new Error("read failed");
    },
  };
  assert.equal(await actions.importSetupScriptFile(file), false);
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["r001", "r021"]);
  assert.match(state.notes.ui.setupDraft.scriptImportResult.error, /读取失败/);
});

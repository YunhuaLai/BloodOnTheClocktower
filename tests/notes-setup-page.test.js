const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-setup-page-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
    },
  };
  const appStub = { innerHTML: "" };
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    app: appStub,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    actions: await load("notes/notes-game-actions.js"),
    shell: await load("notes/notes-shell.js"),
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
  modules.state.roles = [
    { id: "town", name: "镇民甲", type: "townsfolk" },
    { id: "demon", name: "恶魔甲", type: "demon" },
    { id: "fabled", name: "传奇甲", type: "fabled" },
  ];
  modules.state.scripts = [
    { id: "s001", name: "暗流涌动", en: "Trouble Brewing", englishName: "trouble-brewing", roleIds: ["town", "demon"] },
    { id: "s002", name: "黯月初升", en: "Bad Moon Rising", englishName: "bad-moon-rising", roleIds: ["town", "demon"] },
    { id: "s003", name: "梦殒春宵", en: "Sects & Violets", englishName: "sects-and-violets", roleIds: ["town", "demon"] },
    { id: "s010", name: "美愿成真", englishName: "wish-come-true", roleIds: ["town", "demon"] },
    { id: "s011", name: "美梦成真", englishName: "dream-come-true", roleIds: ["town", "demon"] },
  ];
  modules.notes.ensureNotesState();
  return modules;
}

test("without saved games the setup draft keeps the plain defaults", async (t) => {
  const { notes } = await loadFrontend(t);
  assert.deepEqual(notes.createSetupDraftFromGames([]), notes.createDefaultSetupDraft());
  assert.deepEqual(notes.createSetupDraftFromGames(undefined), notes.createDefaultSetupDraft());
});

test("a new setup draft carries over the latest game but not its seat", async (t) => {
  const { notes } = await loadFrontend(t);
  const latest = notes.createGameFromSetup({
    scriptMode: "script", scriptId: "s010", scriptName: "美愿成真",
    playerCount: 12, selfSeat: 7, mode: "storyteller", title: "周五局",
  });
  const older = notes.createGameFromSetup({ scriptMode: "script", scriptName: "暗流涌动", playerCount: 8 });

  const draft = notes.createSetupDraftFromGames([latest, older]);
  assert.equal(draft.scriptMode, "script");
  assert.equal(draft.scriptId, "s010");
  assert.equal(draft.scriptName, "美愿成真");
  assert.equal(draft.playerCount, 12);
  assert.equal(draft.mode, "storyteller");
  assert.equal(draft.selfSeat, 1);
  assert.equal(draft.title, "");
  assert.equal(notes.validateSetupDraft(draft).script?.id, "s010");

  const custom = notes.createGameFromSetup({
    scriptMode: "custom", scriptName: "我的池", customRoleIds: ["town", "demon"],
    fabledRoleIds: ["fabled"], playerCount: 6, selfSeat: 4,
  });
  const customDraft = notes.createSetupDraftFromGames([custom, latest]);
  assert.equal(customDraft.scriptMode, "custom");
  assert.equal(customDraft.scriptName, "我的池");
  assert.deepEqual(customDraft.customRoleIds, ["town", "demon"]);
  assert.deepEqual(customDraft.fabledRoleIds, ["fabled"]);
  assert.equal(customDraft.playerCount, 6);
  assert.equal(customDraft.mode, "player");
  assert.equal(customDraft.selfSeat, 1);
});

test("an old game whose script no longer resolves leaves the script unselected", async (t) => {
  const { notes } = await loadFrontend(t);
  const legacy = notes.createGameFromSetup({ scriptMode: "script", scriptName: "不存在的剧本", playerCount: 9 });
  assert.equal(legacy.scriptId, "");
  const draft = notes.createSetupDraftFromGames([legacy]);
  assert.equal(draft.scriptId, "");
  assert.equal(draft.scriptName, "");
  assert.equal(draft.playerCount, 9);
  assert.equal(notes.validateSetupDraft(draft).ok, false);
});

test("the script search resolves exact names first and reports fuzzy picks", async (t) => {
  const { notes, state, actions } = await loadFrontend(t);
  assert.equal(notes.resolveScriptQuery("黯月初升").script?.id, "s002");
  assert.equal(notes.resolveScriptQuery("黯月初升").exact, true);
  const fuzzy = notes.resolveScriptQuery("成真");
  assert.equal(fuzzy.script?.id, "s010");
  assert.equal(fuzzy.exact, false);
  assert.equal(fuzzy.alternatives, 1);

  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  assert.equal(actions.updateSetupDraftField("scriptQuery", "美梦"), false);
  assert.equal(state.notes.ui.setupDraft.scriptId, "s011");
  assert.equal(state.notes.ui.setupDraft.scriptName, "美梦成真");
  actions.updateSetupDraftField("scriptQuery", "查无此本");
  assert.equal(state.notes.ui.setupDraft.scriptId, "");
  assert.equal(actions.selectSetupScript("s003"), true);
  assert.equal(state.notes.ui.setupDraft.scriptId, "s003");
  assert.equal(state.notes.ui.setupDraft.scriptQuery, "");
});

test("the list of scripts shows an English name, not the name a script had before; that one still finds it", async (t) => {
  const { app, notes, state, shell } = await loadFrontend(t);
  state.scripts.push({ id: "s228", name: "异数算略", en: "异数略算", englishName: "item", roleIds: ["town", "demon"] });
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  shell.renderNotesPage();
  const options = [...app.innerHTML.matchAll(/<option value="[^"]*"[^>]*><\/option>/g)].map(([option]) => option);
  assert.ok(options.includes('<option value="暗流涌动" label="Trouble Brewing"></option>'));
  assert.ok(options.includes('<option value="美愿成真"></option>'));
  assert.ok(options.includes('<option value="异数算略"></option>'));
  assert.doesNotMatch(app.innerHTML, /异数略算/);
  assert.equal(notes.resolveScriptQuery("异数略算").script?.id, "s228");
});

test("the create page refuses a script that does not resolve and keeps the draft", async (t) => {
  const { app, notes, state, actions } = await loadFrontend(t);
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  actions.updateSetupDraftField("scriptQuery", "查无此本");

  assert.equal(actions.handleCreateGame(), false);
  assert.equal(state.notes.games.length, 0);
  assert.equal(state.notes.ui.screen, "setup");
  assert.match(state.notes.ui.setupDraft.setupError, /找不到剧本“查无此本”/);
  assert.match(app.innerHTML, /找不到剧本“查无此本”/);

  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  assert.equal(actions.handleCreateGame(), false);
  assert.equal(state.notes.ui.setupDraft.setupError, "请先选择剧本。");
  assert.equal(state.notes.games.length, 0);

  actions.selectSetupScript("s002");
  actions.updateSetupDraftField("mode", "storyteller");
  assert.equal(actions.handleCreateGame(), true);
  assert.equal(state.notes.games.length, 1);
  assert.equal(state.notes.games[0].scriptId, "s002");
  assert.equal(state.notes.games[0].scriptName, "黯月初升");
  assert.equal(state.notes.games[0].mode, "storyteller");
  assert.equal(state.notes.ui.screen, "game");
});

test("script chips show the base editions first time, then sort by how often each was played", async (t) => {
  const { app, notes, state, shell } = await loadFrontend(t);
  const chipIds = () => [...app.innerHTML.matchAll(/data-script-id="([^"]+)"/g)].map((match) => match[1]);
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = notes.createSetupDraftFromGames(state.notes.games);
  shell.renderNotesPage();
  assert.deepEqual(chipIds(), ["s001", "s002", "s003"]);
  assert.doesNotMatch(app.innerHTML, /<small>\d+ 局<\/small>/);

  const play = (scriptId) => notes.createGameFromSetup({ scriptMode: "script", scriptId });
  // Newest first: s011 latest (1 play), s001 twice, s010 twice but older, plus a custom-pool game.
  state.notes.games = [
    play("s011"),
    play("s001"),
    notes.createGameFromSetup({ scriptMode: "custom", customRoleIds: ["town"] }),
    play("s010"),
    play("s001"),
    play("s010"),
  ];
  state.notes.ui.setupDraft = notes.createSetupDraftFromGames(state.notes.games);
  shell.renderNotesPage();

  assert.deepEqual(chipIds(), ["s001", "s010", "s011", "s002", "s003"]);
  assert.match(app.innerHTML, /data-script-id="s011"\s+aria-pressed="true"/);
  assert.match(app.innerHTML, /暗流涌动<\/strong>\s*<small>2 局<\/small>/);
  assert.match(app.innerHTML, /美梦成真<\/strong>\s*<small>1 局<\/small>/);
  assert.doesNotMatch(app.innerHTML, /黯月初升<\/strong>\s*<small>/);
  assert.match(app.innerHTML, /<details id="notesSetupMore"/);
  assert.ok(app.innerHTML.indexOf("记录视角") < app.innerHTML.indexOf("可选角色"));
});

test("a stale create error clears on the next setup action, and only where the page updates", async (t) => {
  const { app, notes, state, actions, setupActions } = await loadFrontend(t);
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = { ...notes.createDefaultSetupDraft(), scriptMode: "custom" };

  assert.equal(actions.handleCreateGame(), false);
  assert.match(state.notes.ui.setupDraft.setupError, /还没有选任何角色/);
  setupActions.handleSetupAction("toggle-setup-custom-role", { dataset: { roleId: "town" } }, state.notes);
  assert.deepEqual(state.notes.ui.setupDraft.customRoleIds, ["town"]);
  assert.equal(state.notes.ui.setupDraft.setupError, "");
  assert.doesNotMatch(app.innerHTML, /还没有选任何角色/);

  // A field that neither re-renders nor patches the page keeps the error, so screen and draft agree.
  state.notes.ui.setupDraft = { ...notes.createDefaultSetupDraft(), setupError: "请先选择剧本。" };
  assert.equal(actions.updateSetupDraftField("selfSeat", "3"), false);
  assert.equal(state.notes.ui.setupDraft.setupError, "请先选择剧本。");
  assert.equal(actions.updateSetupDraftField("playerCount", "8"), true);
  assert.equal(state.notes.ui.setupDraft.setupError, "");
});

test("switching role source and back keeps the chosen script and the pool name", async (t) => {
  const { notes, state, actions } = await loadFrontend(t);
  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  actions.selectSetupScript("s001");
  actions.updateSetupDraftField("scriptMode", "free");
  actions.updateSetupDraftField("scriptMode", "script");
  assert.equal(state.notes.ui.setupDraft.scriptId, "s001");
  assert.equal(state.notes.ui.setupDraft.scriptName, "暗流涌动");

  actions.updateSetupDraftField("scriptMode", "custom");
  actions.updateSetupDraftField("scriptName", "我的池");
  actions.updateSetupDraftField("scriptMode", "script");
  assert.equal(state.notes.ui.setupDraft.scriptName, "暗流涌动");
  actions.updateSetupDraftField("scriptMode", "custom");
  assert.equal(state.notes.ui.setupDraft.scriptName, "我的池");

  // A non-script game never picks up the parked script id.
  state.notes.ui.setupDraft = { ...state.notes.ui.setupDraft, customRoleIds: ["town"] };
  assert.equal(actions.handleCreateGame(), true);
  assert.equal(state.notes.games[0].scriptMode, "custom");
  assert.equal(state.notes.games[0].scriptId, "");
  assert.equal(state.notes.games[0].scriptName, "我的池");
});

test("the selected script keeps a chip beyond the top list, and old games resolve like the room does", async (t) => {
  const { app, notes, state, shell } = await loadFrontend(t);
  const extra = Array.from({ length: 7 }, (_, index) => ({ id: `x${index}`, name: `剧本${index}`, englishName: `extra-${index}`, roleIds: [] }));
  state.scripts = [...state.scripts, ...extra];
  const play = (scriptId) => notes.createGameFromSetup({ scriptMode: "script", scriptId });
  // Latest game uses x6 once; six other scripts are played twice each.
  state.notes.games = [play("x6"), ...["x0", "x1", "x2", "x3", "x4", "x5"].flatMap((id) => [play(id), play(id)])];
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = notes.createSetupDraftFromGames(state.notes.games);
  shell.renderNotesPage();
  const chipIds = [...app.innerHTML.matchAll(/data-script-id="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(chipIds.slice(0, 7), ["x0", "x1", "x2", "x3", "x4", "x5", "x6"]);
  assert.match(app.innerHTML, /data-script-id="x6"\s+aria-pressed="true"/);

  // A game stored with the englishName as its scriptId still counts and still seeds the draft.
  const legacy = { ...play("s001"), scriptId: "bad-moon-rising", scriptName: "" };
  const draft = notes.createSetupDraftFromGames([legacy]);
  assert.equal(draft.scriptId, "s002");
  assert.equal(draft.scriptName, "黯月初升");
});

test("role source uses the new names, and old free / custom games load under them", async (t) => {
  const { app, notes, state, shell, setupActions } = await loadFrontend(t);
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  shell.renderNotesPage();
  const labels = [...app.innerHTML.matchAll(/data-script-mode="(\w+)"[^>]*>([^<]+)</g)].map((match) => `${match[1]}:${match[2]}`);
  assert.deepEqual(labels, ["script:按剧本", "free:全部角色", "custom:自选角色"]);
  assert.match(app.innerHTML, /只能选这个剧本里的角色/);
  setupActions.handleSetupAction("set-setup-script-mode", { dataset: { scriptMode: "free" } }, state.notes);
  assert.equal(state.notes.ui.setupDraft.scriptMode, "free");
  assert.match(app.innerHTML, /data-script-mode="free"[^>]*aria-pressed="true"/);
  assert.match(app.innerHTML, /不限剧本，任何角色都能选/);

  assert.equal(notes.createGameFromSetup({ scriptMode: "free" }).scriptName, "全部角色");
  assert.equal(notes.createGameFromSetup({ scriptMode: "custom", customRoleIds: ["town"] }).scriptName, "自选角色");

  const base = notes.createGameFromSetup({ scriptMode: "script", scriptId: "s001" });
  const backup = {
    games: [
      { ...base, id: "old-free", scriptMode: "free", scriptId: "", scriptName: "自由模式" },
      { ...base, id: "old-custom-default", scriptMode: "custom", scriptId: "", scriptName: "自定义角色池", customRoleIds: ["town"] },
      { ...base, id: "old-custom-named", scriptMode: "custom", scriptId: "", scriptName: "周五自制本", customRoleIds: ["town"] },
    ],
  };
  assert.equal(notes.importNotesBackup(backup), 3);
  state.notes.loaded = false;
  const byId = (id) => notes.ensureNotesState().games.find((game) => game.id === id);
  assert.equal(byId("old-free").scriptMode, "free");
  assert.equal(byId("old-free").scriptName, "全部角色");
  assert.equal(byId("old-custom-default").scriptMode, "custom");
  assert.equal(byId("old-custom-default").scriptName, "自选角色");
  assert.equal(byId("old-custom-named").scriptName, "周五自制本");
});

test("a chosen script never becomes the 自选角色 name, and a typed name survives mode switches", async (t) => {
  const { notes, state, actions } = await loadFrontend(t);
  state.notes.ui.setupDraft = notes.createDefaultSetupDraft();
  actions.updateSetupDraftField("scriptQuery", "月");
  assert.equal(state.notes.ui.setupDraft.scriptId, "s002");
  actions.updateSetupDraftField("scriptMode", "custom");
  assert.equal(state.notes.ui.setupDraft.scriptName, "");

  actions.selectSetupScript("s001");
  actions.updateSetupDraftField("scriptMode", "free");
  actions.updateSetupDraftField("scriptMode", "custom");
  assert.equal(state.notes.ui.setupDraft.scriptName, "");

  actions.updateSetupDraftField("scriptName", "周五自制本");
  for (const mode of ["script", "free", "custom", "script", "custom"]) {
    actions.updateSetupDraftField("scriptMode", mode);
    if (mode === "script") {
      assert.equal(state.notes.ui.setupDraft.scriptId, "s001");
      assert.equal(state.notes.ui.setupDraft.scriptName, "暗流涌动");
      assert.equal(state.notes.ui.setupDraft.scriptQuery, "");
    }
  }
  assert.equal(state.notes.ui.setupDraft.scriptName, "周五自制本");

  // Creating with an empty name falls back to the default.
  state.notes.ui.setupDraft = { ...state.notes.ui.setupDraft, scriptName: "", customRoleIds: ["town"] };
  assert.equal(actions.handleCreateGame(), true);
  assert.equal(state.notes.games[0].scriptName, "自选角色");

  // Carrying over the last game: a typed name is kept, the default name leaves the box empty.
  const named = notes.createGameFromSetup({ scriptMode: "custom", scriptName: "周五自制本", customRoleIds: ["town"] });
  assert.equal(notes.createSetupDraftFromGames([named]).scriptName, "周五自制本");
  assert.equal(notes.createSetupDraftFromGames([state.notes.games[0]]).scriptName, "");
});

test("adding a role by name asks for a name when the box is empty, and says so only when no role has it", async (t) => {
  const { state, actions } = await loadFrontend(t);
  const alerts = [];
  global.window.alert = (text) => alerts.push(text);
  actions.updateSetupDraftField("scriptMode", "custom");
  for (const [add, field, empty, unknown, name] of [
    [actions.addSetupCustomRole, "customRole", "请先输入角色名。", "基础角色不存在。", "镇民甲"],
    [actions.addSetupFabledRole, "fabledRole", "请先输入传奇角色名。", "传奇角色不存在。", "传奇甲"],
  ]) {
    alerts.length = 0;
    assert.equal(add(""), false);
    assert.equal(add("  "), false);
    assert.equal(add("查无此人"), false);
    assert.deepEqual(alerts, [empty, empty, unknown]);
    // What was typed counts as well when the box itself is not on the page.
    actions.updateSetupDraftField(`${field}Query`, name);
    assert.equal(add(""), true);
    assert.equal(state.notes.ui.setupDraft[`${field}Ids`].length, 1);
  }
});

test("the dial shows every seat of the table, and the player's own is picked on it", async (t) => {
  const { app, notes, state, shell, setupActions } = await loadFrontend(t);
  state.notes.ui.creatingGame = true;
  state.notes.ui.screen = "setup";
  state.notes.ui.setupDraft = { ...notes.createDefaultSetupDraft(), playerCount: 9, selfSeat: 9 };
  shell.renderNotesPage();
  const act = (action, dataset = {}) => setupActions.handleSetupAction(action, { dataset }, state.notes);
  const seats = () => [...app.innerHTML.matchAll(/data-notes-action="set-self-seat" data-seat="(\d+)"[^>]*aria-pressed="(true|false)"/g)];
  const own = () => seats().filter(([, , pressed]) => pressed === "true").map(([, seat]) => Number(seat));
  assert.equal(seats().length, 9);
  assert.deepEqual(own(), [9]);
  assert.match(app.innerHTML, /data-seat-count="9"/);
  assert.match(app.innerHTML, /<strong>9 号<\/strong><span>你坐这里<\/span>/);

  assert.equal(act("set-self-seat", { seat: "4" }), true);
  assert.equal(state.notes.ui.setupDraft.selfSeat, 4);
  assert.deepEqual(own(), [4]);

  // One seat fewer than the own one: it moves to the last that is left. 5 and 15 are the ends.
  act("set-self-seat", { seat: "9" });
  act("step-player-count", { step: "-1" });
  assert.equal(state.notes.ui.setupDraft.playerCount, 8);
  assert.deepEqual(own(), [8]);
  assert.match(app.innerHTML, /<option value="8" selected>8 人<\/option>/);
  assert.match(app.innerHTML, /<span data-type="townsfolk">镇民 5<\/span>/);
  const step = (label) => app.innerHTML.match(new RegExp(`aria-label="${label}"\\s*(disabled)?`))[1] || "";
  for (let at = 8; at > 5; at -= 1) act("step-player-count", { step: "-1" });
  assert.equal(state.notes.ui.setupDraft.playerCount, 5);
  assert.deepEqual([step("减一人"), step("加一人")], ["disabled", ""]);
  act("step-player-count", { step: "-1" });
  assert.equal(state.notes.ui.setupDraft.playerCount, 5);
  for (let at = 5; at < 15; at += 1) act("step-player-count", { step: "1" });
  assert.equal(seats().length, 15);
  assert.deepEqual([step("减一人"), step("加一人")], ["", "disabled"]);

  // The storyteller has no seat to pick.
  act("set-setup-mode", { mode: "storyteller" });
  assert.equal(seats().length, 0);
  assert.equal((app.innerHTML.match(/class="notes-dial-seat"/g) || []).length, 15);
  assert.match(app.innerHTML, /<strong>说书人<\/strong><span>不占座位<\/span>/);
});

test("the arrow of the page keeps what is filled in, 清空重填 starts over", async (t) => {
  const { app, notes, state, shell, setupActions } = await loadFrontend(t);
  const act = (action, dataset = {}) => setupActions.handleSetupAction(action, { dataset }, state.notes);
  act("new-game");
  assert.doesNotMatch(app.innerHTML, /data-notes-action="reset-setup"/);
  assert.match(app.innerHTML, /<header class="notes-page-bar has-back">\s*<button[^>]*data-notes-action="go-home"/);

  act("select-setup-script", { scriptId: "s003" });
  notes.markNotesSetupDraftEdited();
  shell.renderNotesPage();
  assert.match(app.innerHTML, /data-notes-action="reset-setup">清空重填</);
  act("go-home");
  assert.equal(state.notes.ui.screen, "home");
  act("new-game");
  assert.equal(state.notes.ui.setupDraft.scriptId, "s003");

  act("reset-setup");
  assert.equal(state.notes.ui.screen, "setup");
  assert.equal(state.notes.ui.setupDraftDirty, false);
  assert.notEqual(state.notes.ui.setupDraft.scriptId, "s003");
  assert.doesNotMatch(app.innerHTML, /data-notes-action="reset-setup"/);
});

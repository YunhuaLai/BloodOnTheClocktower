const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const emptyAnalysis = {
  setup: { minion: 1, demon: 1 },
  observations: [],
  unsupported: [],
  results: [],
  signals: [],
  worldsChecked: 0,
};

async function loadFrontend(t, analysis = emptyAnalysis) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-inference-tab-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const previousFetch = global.fetch;
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const appStub = { innerHTML: "" };
  // The analysis panel renders a loading placeholder and swaps its outerHTML once the request settles.
  const panels = new Map();
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    getElementById: (id) => {
      if (!panels.has(id)) panels.set(id, { id, outerHTML: "" });
      return panels.get(id);
    },
  };
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, json: async () => analysis };
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    app: appStub,
    panels,
    requests,
    storage,
    directory,
    stateModule: await load("state.js"),
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    global.fetch = previousFetch;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.roles = [];
  modules.notes.ensureNotesState();
  return modules;
}

function openGame(modules, tab, setup = {}) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, ...setup });
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = tab;
  return game;
}

// Lets the queued analysis request (queueMicrotask -> fetch -> json) settle.
async function settle() {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function fakeButton(action) {
  return { dataset: { notesAction: action }, closest: () => null };
}

function fakeInput(dataset, value) {
  const input = {
    value,
    type: "text",
    dataset,
    closest: (selector) => (selector === "[data-suspected-role-row][data-suspected-role-field]" ? input : null),
  };
  return input;
}

test("the 推理 tab shows the analysis area first, then suspected roles, then 我的备忘", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules, "deduction");
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;

  const analysis = html.indexOf('id="notesWorldAnalysis-');
  const suspected = html.indexOf("notes-suspected-roles");
  const memo = html.indexOf("我的备忘");
  assert.ok(analysis > 0, "analysis panel (loading placeholder) is on the 推理 tab");
  assert.ok(suspected > analysis);
  assert.ok(memo > suspected);
  for (const field of ["summary", "goodTeam", "evilTeam", "plan"]) {
    assert.ok(html.indexOf(`data-inference-field="${field}"`) > memo);
  }
  assert.ok(html.includes("正在计算局势"));
  // Let the analysis request queued by the renders finish before the stubs are torn down.
  await settle();
});

test("with nothing computable the 推理 tab shows a guide instead of a blank space", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules, "deduction");
  modules.shell.renderNotesPage();
  await settle();

  const [panel] = [...modules.panels.values()];
  assert.match(panel.outerHTML, /在玩家页记录身份和技能信息后，这里会列出可能的局势/);

  // The result is cached: the next render shows the guide straight away.
  modules.shell.renderNotesPage();
  assert.match(modules.app.innerHTML, /这里会列出可能的局势/);
  assert.ok(!modules.app.innerHTML.includes("正在计算局势"));
});

test("memo and suspected-role edits reuse the cached analysis, player edits refresh it", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "deduction");
  modules.shell.renderNotesPage();
  await settle();
  assert.equal(modules.requests.length, 1);

  modules.actions.handleNotesFieldChange({
    value: "像是投毒局",
    dataset: { inferenceField: "summary" },
    closest: (selector) => (selector === "[data-inference-field]" ? { dataset: { inferenceField: "summary" } } : null),
  });
  modules.actions.handleNotesAction(fakeButton("add-suspected-role"));
  assert.ok(!modules.app.innerHTML.includes("正在计算局势"), "the panel does not flash back to loading");
  assert.equal(modules.requests.length, 1);
  assert.equal(modules.requests[0].game.inference, undefined);

  // A claim typed in the 玩家 list changes what the backend reads, so 推理 asks again.
  modules.state.notes.ui.activeTab = "players";
  const claimInput = {
    value: "洗衣妇",
    type: "text",
    dataset: { playerId: game.players[0].id, field: "claim" },
    closest: (selector) => (selector === "[data-player-id][data-field]" ? claimInput : null),
  };
  modules.actions.handleNotesFieldChange(claimInput);
  assert.equal(game.players[0].claim, "洗衣妇", "玩家 list edits are saved straight away");
  modules.state.notes.ui.activeTab = "deduction";
  modules.shell.renderNotesPage();
  assert.ok(modules.app.innerHTML.includes("正在计算局势"));
  await settle();
  assert.equal(modules.requests.length, 2);
  assert.equal(modules.requests[1].game.players[0].claim, "洗衣妇");
});

test("suspected roles added and edited on the 推理 tab are saved", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "deduction");
  modules.shell.renderNotesPage();

  modules.actions.handleNotesAction(fakeButton("add-suspected-role"));
  modules.actions.handleNotesAction(fakeButton("add-suspected-role"));
  modules.actions.handleNotesFieldChange(fakeInput({ suspectedRoleRow: "0", suspectedRoleField: "role" }, "投毒者"));
  modules.actions.handleNotesFieldChange(fakeInput({ suspectedRoleRow: "0", suspectedRoleField: "note" }, "3号说的"));
  modules.actions.handleNotesAction(fakeButton("remove-suspected-role"));
  modules.notes.flushNotesState();

  const saved = readStoredNotes(modules.storage, modules.stateModule.notesStorageKey);
  const savedGame = saved.games.find((item) => item.id === game.id);
  assert.deepEqual(savedGame.suspectedRoles, [{ role: "投毒者", note: "3号说的" }]);
  assert.match(modules.app.innerHTML, /value="投毒者"/);
  // Let the analysis request queued by the renders finish before the stubs are torn down.
  await settle();
});

test("the 玩家 tab does not carry the analysis, suspected roles or game management buttons", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules, "players");
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  const start = html.indexOf("notes-player-view-switch");
  assert.ok(start > 0, "the 玩家 tab rendered");
  const tab = html.slice(start);

  assert.ok(!tab.includes("notesWorldAnalysis-"));
  assert.ok(!tab.includes("notes-suspected-roles"));
  assert.ok(!tab.includes("notes-overview-actions"));
  assert.equal(modules.requests.length, 0);
  await settle();
  assert.equal(modules.requests.length, 0, "the 玩家 tab does not request an analysis");
});

test("game management sits in the 详情 body with 删除这局 on its own row", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules, "players");
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  const body = html.slice(html.indexOf("</summary>"), html.indexOf("</details>"));

  for (const action of ["save-game", "export-game", "go-home", "delete-game"]) {
    assert.equal(html.split(`data-notes-action="${action}"`).length, 2, `${action} renders once`);
    assert.ok(body.includes(`data-notes-action="${action}"`), `${action} is inside 详情`);
  }
  const row = body.slice(body.indexOf("notes-game-meta-action-row"), body.indexOf("notes-game-meta-danger"));
  assert.ok(!row.includes("delete-game"));
  const deleteButton = body.match(/<button[^>]*data-notes-action="delete-game"[^>]*>/)[0];
  assert.match(deleteButton, /class="notes-game-meta-delete"/);
  assert.doesNotMatch(deleteButton, /secondary-link|primary-link/);
  assert.ok(body.includes("travellerRoleInput"), "the traveller input is in 详情 too");

  // Same body on every player tab.
  for (const tab of ["players", "timeline", "deduction"]) {
    modules.state.notes.ui.activeTab = tab;
    modules.shell.renderNotesPage();
    const tabHtml = modules.app.innerHTML;
    assert.ok(tabHtml.slice(0, tabHtml.indexOf("</details>")).includes('data-notes-action="delete-game"'));
    assert.ok(!tabHtml.includes("travellerRoleInput", tabHtml.indexOf("</details>")));
  }
  // Let the analysis request queued by the renders finish before the stubs are torn down.
  await settle();
});

test("deleting from 详情 still asks first", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "players");
  global.window.confirm = () => false;
  modules.actions.handleNotesAction(fakeButton("delete-game"));
  assert.equal(modules.state.notes.games.length, 1);
  global.window.confirm = () => true;
  modules.actions.handleNotesAction(fakeButton("delete-game"));
  assert.ok(!modules.state.notes.games.some((item) => item.id === game.id));
});

test("storyteller games keep their 详情 without the player game-management row", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules, "storyteller", { mode: "storyteller" });
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  assert.ok(html.includes('data-details-key="game-meta"'));
  assert.ok(!html.includes("notes-game-meta-actions"));
  assert.ok(!html.includes('data-notes-action="delete-game"'));
});

test("保存 in 详情 writes autosaved player edits out at once", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "players");
  const player = game.players[3];
  const input = {
    value: "说自己是厨师",
    type: "text",
    dataset: { playerId: player.id, field: "extraInfo" },
    closest: (selector) => (selector === "[data-player-id][data-field]" ? input : null),
  };
  modules.actions.handleNotesFieldChange(input);
  assert.equal(modules.notes.getPlayerDraft(player.id), null, "no draft is left behind");
  modules.actions.handleNotesAction(fakeButton("save-game"));

  assert.equal(player.extraInfo, "说自己是厨师");
  const saved = readStoredNotes(modules.storage, modules.stateModule.notesStorageKey);
  assert.equal(saved.games[0].players[3].extraInfo, "说自己是厨师");
});

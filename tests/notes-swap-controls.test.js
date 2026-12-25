const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// The 换座 row says on screen what each select is for, and asking for two identical seats says why
// nothing happened instead of looking like a dead button.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-swap-controls-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  const alerts = [];
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: message => alerts.push(message),
    localStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  };
  const appStub = { innerHTML: "", querySelectorAll: () => [] };
  global.document = {
    title: "",
    querySelector: selector => (selector === "#app" ? appStub : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = name => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    directory, app: appStub, storage, alerts,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    roster: await load("notes/notes-roster.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
    gameActions: await load("notes/notes-game-actions.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.roles = [];
  modules.notes.ensureNotesState();
  return modules;
}

function openGame(modules) {
  const game = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  game.players.push({ ...modules.notes.createDefaultPlayer(8, { isTraveller: true }), name: "旅" });
  modules.state.notes.games = [game];
  modules.state.notes.activeGameId = game.id;
  modules.state.notes.ui.screen = "game";
  return game;
}

// The swap button as the page renders it: the two selects are read out of the surrounding row.
function swapButton(from, to) {
  const selects = [{ value: String(from) }, { value: String(to) }];
  const row = { querySelectorAll: selector => (selector === "select" ? selects : []) };
  return { dataset: { notesAction: "swap-seats" }, closest: selector => (selector === ".notes-swap" ? row : null) };
}

test("the swap row labels both selects on screen", async t => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const html = modules.roster.renderSwap(game);
  // Visible text, not only an aria-label.
  assert.match(html, /<span>原座位<\/span>\s*<select>/);
  assert.match(html, /<span>目标座位<\/span>\s*<select>/);
  assert.equal(html.includes("aria-label"), false);
  assert.equal((html.match(/<select>/g) || []).length, 2);
  // Every seat, travellers included, can still be picked on either side.
  assert.equal((html.match(/<option value="8">/g) || []).length, 2);
});

test("asking to swap a seat with itself says why nothing happened", async t => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const ids = game.players.map(p => p.id);
  assert.equal(modules.gameActions.swapSeats(game, 3, 3), false);
  assert.deepEqual(modules.alerts, ["请选择两个不同的座位。"]);
  assert.deepEqual(game.players.map(p => p.id), ids);

  // Through the page's own handler, which is where the silent failure showed.
  modules.actions.handleNotesAction(swapButton(1, 1));
  assert.deepEqual(modules.alerts, ["请选择两个不同的座位。", "请选择两个不同的座位。"]);
  assert.deepEqual(game.players.map(p => p.id), ids);
});

test("a seat that is not in the game stays silent, and two real seats still swap", async t => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const ids = game.players.map(p => p.id);
  assert.equal(modules.gameActions.swapSeats(game, 1, 99), false);
  assert.deepEqual(modules.alerts, []);

  modules.actions.handleNotesAction(swapButton(2, 5));
  assert.deepEqual(modules.alerts, []);
  assert.equal(game.players[1].id, ids[4]);
  assert.equal(game.players[4].id, ids[1]);

  // The traveller rule still has its own message.
  modules.actions.handleNotesAction(swapButton(1, 8));
  assert.deepEqual(modules.alerts, ["旅行者只能与旅行者换座。"]);
});

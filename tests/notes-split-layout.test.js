const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// Wide windows show a player's game in three columns: the list, the ring with the seat picked on it, and 时间线 or 推理.

async function loadFrontend(t, wide) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-split-layout-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  const media = { matches: wide, addEventListener: () => {} };
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: () => {},
    matchMedia: () => media,
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const appStub = { innerHTML: "" };
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    app: appStub,
    media,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    load,
    shell: await load("notes/notes-shell.js"),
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

function openGame(modules, mode, tab) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode });
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = tab;
  modules.shell.renderNotesPage();
  return game;
}

test("a wide window shows the players beside the timeline, with no bottom tab bar", async (t) => {
  const modules = await loadFrontend(t, true);
  openGame(modules, "player", "players");
  const html = modules.app.innerHTML;

  assert.match(html, /notes-shell--split/);
  assert.match(html, /notes-seat-list[\s\S]*notes-ring[\s\S]*notes-column--side[\s\S]*notes-timeline-panel/);
  assert.doesNotMatch(html, /class="notes-tabbar"|class="notes-dock"/);
  // The switch over the last column offers 时间线 and 推理 only: 玩家 is always on screen, and so are both of its views.
  assert.match(html, /data-tab="timeline"[^>]*aria-pressed="true"/);
  assert.match(html, /data-tab="deduction"[^>]*aria-pressed="false"/);
  assert.doesNotMatch(html, /data-tab="players"|data-notes-action="set-player-view"/);
  // What a phone has at its foot stands under the ring.
  const ring = html.slice(html.indexOf("notes-ring"), html.indexOf("notes-column--side"));
  assert.match(ring, /data-notes-action="open-record"/);
});

test("by day the seat picked on the ring is the one its button nominates", async (t) => {
  const modules = await loadFrontend(t, true);
  const game = openGame(modules, "player", "players");
  game.phaseType = "day";
  modules.shell.renderNotesPage();
  const add = () => modules.app.innerHTML.match(/<button[^>]*data-notes-action="add-nomination"[^>]*>[^<]*/g);
  assert.match(add()[0], />新增提名$/);
  modules.state.notes.ui.ringPlayerId = game.players[4].id;
  modules.shell.renderNotesPage();
  assert.match(add()[0], /data-nominee-seat="5">提名 5 号$/);
  assert.match(add()[1], />新增提名$/, "the one of 时间线 is for whoever is picked there");
});

test("the side column keeps showing 推理 after a player is opened", async (t) => {
  const modules = await loadFrontend(t, true);
  openGame(modules, "player", "deduction");
  assert.doesNotMatch(modules.app.innerHTML, /notes-timeline-panel/);

  // Opening a player sets the active tab back to 玩家.
  modules.state.notes.ui.activeTab = "players";
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  assert.doesNotMatch(html, /notes-timeline-panel/);
  assert.match(html, /data-tab="deduction"[^>]*aria-pressed="true"/);
});

test("a nomination is shown where it is filled in, whatever the last column showed", async (t) => {
  const modules = await loadFrontend(t, true);
  const { handleTimelineAction } = await modules.load("notes/notes-timeline-actions.js");
  const game = openGame(modules, "player", "players");
  Object.assign(game, { phaseType: "day", phaseNumber: 3 });
  const { ui } = modules.state.notes;
  const add = (day) => handleTimelineAction("add-nomination", { dataset: { dayNumber: String(day) } }, game);
  const shown = () => [...modules.app.innerHTML.matchAll(/data-nomination-card="([^"]+)"/g)].map(([, id]) => id);
  const ids = (day) => game.dayRecords.find((record) => record.dayNumber === day).nominations.map(({ id }) => id);

  for (const [activeTab, timelineEditDay] of [["players", 0], ["timeline", 0], ["deduction", 0], ["timeline", 1], ["players", 1]]) {
    Object.assign(ui, { activeTab, timelineEditDay });
    modules.shell.renderNotesPage();
    add(3); // under the ring: today
    assert.deepEqual(shown(), ids(3), `${activeTab} ${timelineEditDay}`);
  }
  for (const activeTab of ["timeline", "players"]) {
    Object.assign(ui, { activeTab, timelineEditDay: 1 });
    modules.shell.renderNotesPage();
    add(1); // in the panel of the past day itself
    assert.deepEqual(shown(), ids(1), `the past day stays open: ${activeTab}`);
  }
});

test("a narrow window keeps the single column and the bottom tab bar", async (t) => {
  const modules = await loadFrontend(t, false);
  openGame(modules, "player", "players");
  const html = modules.app.innerHTML;

  assert.doesNotMatch(html, /notes-shell--split/);
  assert.match(html, /class="notes-tabbar"/);
  assert.match(html, /data-tab="players"/);
});

test("a storyteller's wide window: 魔典, the ring with the seat, and the phase or 时间线; the shield covers the first two", async (t) => {
  const modules = await loadFrontend(t, true);
  const game = openGame(modules, "storyteller", "storyteller");
  game.players[0].trueRole = "小恶魔";
  modules.shell.renderNotesPage();
  const columns = () => modules.app.innerHTML.split('<section class="notes-column ').slice(1);
  assert.match(modules.app.innerHTML, /notes-shell--split/);
  assert.doesNotMatch(modules.app.innerHTML, /class="notes-tabbar"/);
  assert.equal(columns().length, 3);
  assert.match(columns()[0], /story-seat-list/);
  assert.match(columns()[1], /story-ring[\s\S]*story-seat-inspector/);
  assert.match(columns()[2], /data-story-setup/);
  modules.state.notes.ui.activeTab = "timeline";
  modules.shell.renderNotesPage();
  assert.match(columns()[2], /notes-timeline-panel/);
  assert.match(columns()[1], /story-ring/, "the first two stay");

  const { toggleStoryShield } = await modules.load("notes/notes-story-shield.js");
  toggleStoryShield(game);
  modules.shell.renderNotesPage();
  assert.equal(columns().length, 2);
  assert.match(columns()[0], /story-privacy-shield/);
  assert.doesNotMatch(modules.app.innerHTML.replace(/<datalist[\s\S]*?<\/datalist>/g, ""), /小恶魔|story-ring|story-seat-list/);
});

test("the list of games has the site's navigation, on phones without the header; a game, hidden notes and the create form have neither", async (t) => {
  const modules = await loadFrontend(t, false);
  const { notes } = modules.state;
  const classes = new Set();
  global.document.body = { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
  const shown = (ui) => {
    Object.assign(notes.ui, ui);
    modules.shell.renderNotesPage();
    return [...classes];
  };

  assert.deepEqual(shown({ screen: "home" }), ["hide-site-header"]);
  const { id } = openGame(modules, "player", "players");
  assert.deepEqual([...classes], ["hide-site-chrome"]);
  assert.deepEqual(shown({ hiddenGame: id }), ["hide-site-chrome"]);
  assert.match(modules.app.innerHTML, /显示笔记/);
  assert.deepEqual(shown({ hiddenGame: "", screen: "setup" }), ["hide-site-chrome"]);
  assert.deepEqual(shown({ screen: "home" }), ["hide-site-header"]);
  // The game asked for is gone: that is the list again.
  notes.games = [];
  assert.deepEqual(shown({ screen: "game" }), ["hide-site-header"]);
});

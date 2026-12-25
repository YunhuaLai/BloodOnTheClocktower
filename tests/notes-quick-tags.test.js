const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// The quick tags are 恶魔? / 爪牙? / 外来? / 冲突 / 改口. The retired 可信 / 可疑 / 信息位 / 已确认死亡 tags
// are migrated by normalizePlayer, which both localStorage saves and imported backups go through.

const NOTES_KEY = "botc-game-notes-v3:guest";

async function loadFrontend(t, storage = new Map()) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-quick-tags-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: () => {},
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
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
  const stateModule = await load("state.js");
  const modules = {
    app: appStub,
    storage,
    stateModule,
    state: stateModule.state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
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

function legacyPlayer(seat, alignment, tags, extra = {}) {
  return { id: `p${seat}`, seat, name: `${seat}号`, claim: "", alignment, status: "alive", condition: "unknown", tags, ...extra };
}

function legacyGame(players) {
  return {
    id: "legacy-tags",
    title: "旧标签",
    scriptMode: "free",
    playerCount: players.length,
    mode: "player",
    phaseType: "day",
    phaseNumber: 1,
    players,
  };
}

const legacyPlayers = () => [
  legacyPlayer(1, "unknown", ["trusted"]),
  legacyPlayer(2, "unknown", ["suspicious"]),
  legacyPlayer(3, "evil", ["trusted"]),
  legacyPlayer(4, "good", ["suspicious"]),
  legacyPlayer(5, "unknown", ["confirmed-dead"]),
  legacyPlayer(6, "unknown", ["info", "demon"]),
  legacyPlayer(7, "unknown", ["suspicious", "minion", "outsider", "conflict", "unknown-tag"]),
  legacyPlayer(8, "unknown", ["trusted", "suspicious"]),
  legacyPlayer(9, undefined, ["trusted"]),
];

function importLegacy(modules) {
  const backup = { type: "botc-notes-backup", schemaVersion: 2, activeGameId: "legacy-tags", games: [legacyGame(legacyPlayers())] };
  assert.equal(modules.notes.importNotesBackup(backup), 1);
  return modules.state.notes.games[0];
}

function assertMigrated(game) {
  const bySeat = (seat) => game.players.find((player) => player.seat === seat);
  // 可信 / 可疑 become the judgement when none was recorded.
  assert.deepEqual([bySeat(1).alignment, bySeat(1).tags], ["good", []]);
  assert.deepEqual([bySeat(2).alignment, bySeat(2).tags], ["suspect", []]);
  // A recorded judgement wins; the tag is only dropped.
  assert.deepEqual([bySeat(3).alignment, bySeat(3).tags], ["evil", []]);
  assert.deepEqual([bySeat(4).alignment, bySeat(4).tags], ["good", []]);
  // 已确认死亡 is dropped without touching the status (how they died is unknown).
  assert.deepEqual([bySeat(5).alignment, bySeat(5).status, bySeat(5).tags], ["unknown", "alive", []]);
  // 信息位 is dropped; kept tags survive.
  assert.deepEqual([bySeat(6).alignment, bySeat(6).tags], ["unknown", ["demon"]]);
  assert.deepEqual([bySeat(7).alignment, bySeat(7).tags], ["suspect", ["minion", "outsider", "conflict"]]);
  // Both 可信 and 可疑 read as 疑; a missing judgement counts as 未知.
  assert.equal(bySeat(8).alignment, "suspect");
  assert.equal(bySeat(9).alignment, "good");
}

test("the quick tags are 恶魔? / 爪牙? / 外来? / 冲突 / 改口 with their stored values kept", async (t) => {
  const { stateModule } = await loadFrontend(t);
  assert.deepEqual(
    stateModule.noteTagOptions.map((tag) => [tag.value, tag.label, tag.short]),
    [
      ["demon", "恶魔?", "魔?"],
      ["minion", "爪牙?", "爪?"],
      ["outsider", "外来?", "外?"],
      ["conflict", "冲突", "冲"],
      ["reclaimed", "改口", "改"],
    ],
  );
});

test("an imported backup migrates the retired tags without losing a judgement", async (t) => {
  const modules = await loadFrontend(t);
  assertMigrated(importLegacy(modules));
});

test("an old localStorage save is migrated on load, and the migration is idempotent", async (t) => {
  const storage = new Map();
  storage.set(NOTES_KEY, JSON.stringify({ schemaVersion: 2, activeGameId: "legacy-tags", games: [legacyGame(legacyPlayers())] }));
  const first = await loadFrontend(t, storage);
  const migrated = first.state.notes.games[0];
  assertMigrated(migrated);

  // Saving and loading again, or re-importing the migrated game, changes nothing.
  first.notes.saveNotesState({ immediate: true, touch: false });
  assert.doesNotMatch(JSON.stringify(readStoredNotes(storage, NOTES_KEY)), /"(trusted|suspicious|info|confirmed-dead)"/);
  first.state.notes.loaded = false;
  first.notes.ensureNotesState();
  const reloaded = first.state.notes.games[0];
  assert.notEqual(reloaded, migrated, "the game was read back from storage");
  assertMigrated(reloaded);
  assert.deepEqual(
    reloaded.players.map((player) => [player.alignment, player.tags]),
    migrated.players.map((player) => [player.alignment, player.tags]),
  );
  const backup = first.notes.createAllGamesBackup();
  first.notes.importNotesBackup(JSON.parse(JSON.stringify(backup)));
  assertMigrated(first.state.notes.games[0]);
});

test("new-format players keep their tags, including 改口", async (t) => {
  const modules = await loadFrontend(t);
  const players = [legacyPlayer(1, "unknown", ["reclaimed", "conflict"]), legacyPlayer(2, "evil", ["demon"])];
  modules.notes.importNotesBackup({ type: "botc-notes-backup", schemaVersion: 2, games: [legacyGame(players)] });
  const [first, second] = modules.state.notes.games[0].players;
  assert.deepEqual([first.alignment, first.tags], ["unknown", ["reclaimed", "conflict"]]);
  assert.deepEqual([second.alignment, second.tags], ["evil", ["demon"]]);
});

function button(action, dataset = {}) {
  return { dataset: { notesAction: action, ...dataset }, closest: () => null };
}

function openGame(modules) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "players";
  return game;
}

function seatMarkup(html, seat) {
  const start = html.indexOf(`aria-label="${seat}号位`);
  assert.ok(start >= 0, `seat ${seat} is rendered`);
  return html.slice(html.lastIndexOf("<button", start), html.indexOf("</button>", start));
}

test("toggling 改口 is saved, listed in the update line and shown on the roundtable seat", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const player = game.players[1];
  const toggle = (tag) => modules.actions.handleNotesAction(button("toggle-tag", { playerId: player.id, tag }));

  modules.actions.handleNotesAction(button("open-player", { playerId: player.id }));
  assert.match(modules.app.innerHTML, /data-tag="reclaimed"[^>]*aria-pressed="false"[^>]*>改口</);
  toggle("reclaimed");
  assert.match(modules.app.innerHTML, /data-tag="reclaimed"[^>]*aria-pressed="true"[^>]*>改口</);
  toggle("demon");
  toggle("conflict");
  toggle("retired-or-unknown");
  modules.actions.handleNotesAction(button("close-player-sheet", { playerId: player.id }));

  assert.deepEqual(player.tags, ["reclaimed", "demon", "conflict"]);
  const update = game.timeline.find((entry) => entry.text.includes(" 更新："));
  assert.equal(update.text, "2号位 更新：标签 改口、恶魔?、冲突");

  modules.actions.handleNotesAction(button("set-player-view", { view: "table" }));
  const seat = seatMarkup(modules.app.innerHTML, 2);
  // At most two badges, in the quick-tag order rather than the order they were tapped.
  assert.match(seat, /has-tags/);
  assert.match(seat, /<span class="player-seat-tags"><b data-tag="demon">魔\?<\/b><b data-tag="conflict">冲<\/b><\/span>/);
  assert.doesNotMatch(seat, /data-tag="reclaimed">改</);
  assert.match(seat, /标签恶魔\?、冲突/);
  // A seat without tags has no badge row.
  assert.doesNotMatch(seatMarkup(modules.app.innerHTML, 3), /player-seat-tags|has-tags/);
});

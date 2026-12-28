// 「清理旧版副本」: the copies left over from before the notes moved into the account spaces
// (the migration snapshot and the two old keys) can be deleted by the user, but only once every
// game in them is also in the current space.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const GUEST_KEY = "botc-game-notes-v3:guest";
const PENDING_KEY = "botc-game-notes-v3:pending";
const LEGACY_V2 = "botc-game-notes-v2";
const LEGACY_V1 = "botc-game-notes-v1";
const AUTH_KEY = "botc-notes-cloud-session-v3";

function game(id, title = id) {
  return { id, title, players: [], schemaVersion: 3 };
}

function record(games, extra = {}) {
  return JSON.stringify({ schemaVersion: 3, activeGameId: games[0]?.id, games, ...extra });
}

function session(id) {
  return JSON.stringify({ session: { user: { id }, access_token: "test", refresh_token: "test" } });
}

async function loadFrontend(t, entries = []) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-cleanup-"));
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const storage = new Map(entries);
  const listeners = new Map();
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalWarn = console.warn;
  global.document = { querySelector: () => null };
  global.window = {
    setTimeout,
    clearTimeout,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
  };
  console.warn = () => {};
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  t.after(async () => {
    global.window = originalWindow;
    global.document = originalDocument;
    console.warn = originalWarn;
    await removeTempDirectory(directory);
  });
  return {
    notes: await load("notes-state.js"),
    load,
    storage,
    setFromOtherTab(key, newValue) {
      storage.set(key, newValue);
      for (const listener of listeners.get("storage") || []) listener({ key, newValue });
    },
  };
}

test("the old copies are only offered for deletion after they have been claimed into this space", async (t) => {
  const { notes, storage } = await loadFrontend(t, [
    [LEGACY_V2, record([game("old-1"), game("old-2")])],
    [LEGACY_V1, record([game("old-1")])],
    [`${LEGACY_V2}-migrated-at`, new Date().toISOString()],
    [`${LEGACY_V2}-source`, "fingerprint"],
  ]);

  assert.deepEqual(notes.ensureNotesState().games, []);
  assert.equal(notes.getNotesImportOptions().pending, 2);
  // Unclaimed, the snapshot is still the only record of those games: no cleanup entry at all.
  assert.equal(notes.getLegacyNotesCleanup(), null);
  assert.equal(notes.clearLegacyNotesCopies(), null);
  assert.equal(storage.has(LEGACY_V2), true);

  assert.equal(notes.resolveNotesImport("pending", true), true);
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["old-1", "old-2"]);

  const plan = notes.getLegacyNotesCleanup();
  assert.deepEqual(plan.keys, [PENDING_KEY, LEGACY_V2, LEGACY_V1]);
  assert.deepEqual([plan.games, plan.missing, plan.ready], [2, 0, true]);

  assert.deepEqual(notes.clearLegacyNotesCopies().keys, plan.keys);
  for (const key of [LEGACY_V2, LEGACY_V1, `${LEGACY_V2}-migrated-at`, `${LEGACY_V2}-source`]) {
    assert.equal(storage.has(key), false, `${key} should be gone`);
  }
  // Every game of this space survives, and the copies are not offered a second time.
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["old-1", "old-2"]);
  assert.deepEqual(JSON.parse(storage.get(GUEST_KEY)).games.map(({ id }) => id), ["old-1", "old-2"]);
  assert.equal(JSON.parse(storage.get(PENDING_KEY)).cleared, true);
  assert.equal(notes.getLegacyNotesCleanup(), null);
  assert.equal(notes.getNotesImportOptions().pending, 0);
  assert.equal(notes.getNotesSaveProblem(), "");
});

test("after the cleanup an old key written again is neither claimed nor reported", async (t) => {
  const { notes, storage, setFromOtherTab } = await loadFrontend(t, [[LEGACY_V2, record([game("old")])]]);
  assert.equal(notes.resolveNotesImport("pending", true), true);
  assert.notEqual(notes.clearLegacyNotesCopies(), null);

  setFromOtherTab(LEGACY_V2, record([game("old"), game("from-an-old-tab")]));
  assert.equal(notes.getNotesSaveProblem(), "");
  assert.equal(notes.getLegacyNotesBackup(), null);
  assert.equal(notes.acknowledgeLegacyNotesChange(), false);
  assert.equal(notes.getNotesImportOptions().pending, 0);
  assert.equal(notes.getLegacyNotesCleanup(), null);

  // Reloading the space must not snapshot the rewritten old key all over again.
  assert.equal(notes.switchNotesSpace("a"), true);
  assert.equal(notes.switchNotesSpace(""), true);
  assert.equal(JSON.parse(storage.get(PENDING_KEY)).cleared, true);
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["old"]);
  assert.equal(notes.getNotesSaveProblem(), "");
});

test("a game that only an old copy holds keeps the copies, and can be exported back in first", async (t) => {
  const { notes, storage, load } = await loadFrontend(t, [
    [LEGACY_V2, record([game("kept")])],
    [LEGACY_V1, record([game("kept"), game("only-in-v1")])],
  ]);
  assert.equal(notes.resolveNotesImport("pending", true), true);

  const blocked = notes.getLegacyNotesCleanup();
  assert.deepEqual([blocked.missing, blocked.exportable, blocked.ready], [1, 1, false]);
  const { renderCloudPanel } = await load("notes/notes-cloud-render.js");
  assert.match(renderCloudPanel(), /再用「我的」页「对局备份」里的「导入备份」加回当前空间/);
  global.window.navigator = { userAgent: "MicroMessenger/8.0.60" };
  assert.match(renderCloudPanel(), /复制成文字），再粘贴到「我的」页的「对局备份」里，加回当前空间/);
  delete global.window.navigator;
  assert.equal(notes.clearLegacyNotesCopies(), null);
  assert.equal(storage.has(LEGACY_V1), true);

  const backup = notes.createLegacyCopiesBackup();
  assert.deepEqual(backup.games.map(({ id }) => id), ["only-in-v1"]);
  assert.equal(notes.importNotesBackup(backup), 1);

  const ready = notes.getLegacyNotesCleanup();
  assert.deepEqual([ready.games, ready.missing, ready.ready], [2, 0, true]);
  assert.notEqual(notes.clearLegacyNotesCopies(), null);
  assert.equal(storage.has(LEGACY_V1), false);
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id).sort(), ["kept", "only-in-v1"]);
});

test("a game deleted on purpose after claiming does not block the cleanup", async (t) => {
  const { notes, storage } = await loadFrontend(t, [[LEGACY_V2, record([game("stays"), game("deleted")])]]);
  assert.equal(notes.resolveNotesImport("pending", true), true);
  const notesState = notes.ensureNotesState();
  notesState.games = notesState.games.filter((item) => item.id !== "deleted");
  assert.equal(notes.saveNotesState({ immediate: true, touch: false }), true);
  assert.deepEqual([...notes.getNotesDeletedGameIds()], ["deleted"]);

  assert.equal(notes.getLegacyNotesCleanup().ready, true);
  assert.notEqual(notes.clearLegacyNotesCopies(), null);
  assert.equal(storage.has(LEGACY_V2), false);
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["stays"]);
});

test("the copies another account claimed are never offered to this space", async (t) => {
  const { notes, storage } = await loadFrontend(t, [[LEGACY_V2, record([game("old")])], [AUTH_KEY, session("a")]]);
  assert.equal(notes.resolveNotesImport("pending", true), true);
  assert.equal(notes.getLegacyNotesCleanup().ready, true);

  assert.equal(notes.switchNotesSpace("b"), true);
  assert.equal(notes.getLegacyNotesCleanup(), null);
  assert.equal(notes.clearLegacyNotesCopies(), null);
  assert.equal(notes.createLegacyCopiesBackup(), null);
  assert.equal(storage.has(LEGACY_V2), true);
});

test("the cleanup card names every copy, and goes away once they are gone", async (t) => {
  const { notes, load } = await loadFrontend(t, [
    [LEGACY_V2, record([game("old")])], [LEGACY_V1, record([game("old")])],
  ]);
  const { renderCloudPanel } = await load("notes/notes-cloud-render.js");

  assert.match(renderCloudPanel(), /待认领的旧版对局/);
  assert.doesNotMatch(renderCloudPanel(), /清理旧版副本/);
  assert.equal(notes.resolveNotesImport("pending", true), true);

  const offer = renderCloudPanel();
  assert.match(offer, /清理旧版副本/);
  assert.match(offer, /data-notes-action="clear-legacy-copies"/);
  for (const key of [PENDING_KEY, LEGACY_V2, LEGACY_V1]) assert.ok(offer.includes(key), `${key} should be named`);
  assert.match(offer, /删除后无法恢复/);

  assert.notEqual(notes.clearLegacyNotesCopies(), null);
  assert.doesNotMatch(renderCloudPanel(), /清理旧版副本/);
});

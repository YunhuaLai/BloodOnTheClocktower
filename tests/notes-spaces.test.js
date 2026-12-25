const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const GUEST_KEY = "botc-game-notes-v3:guest";
const PENDING_KEY = "botc-game-notes-v3:pending";
const LEGACY_KEY = "botc-game-notes-v2";
const AUTH_KEY = "botc-notes-cloud-session-v3";
const LEGACY_AUTH_KEY = "botc-notes-cloud-v1";

function accountKey(id) {
  return `botc-game-notes-v3:account:${id}`;
}

function game(id, title = id) {
  return { id, title, players: [], schemaVersion: 3 };
}

function record(games, extra = {}) {
  return JSON.stringify({ schemaVersion: 3, activeGameId: games[0]?.id, games, ...extra });
}

function session(id) {
  return JSON.stringify({ session: id ? { user: { id }, access_token: "test", refresh_token: "test" } : null });
}

async function loadFrontend(t, entries = [], app = null) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-spaces-"));
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const storage = new Map(entries);
  const blocked = new Set();
  const listeners = new Map();
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalWarn = console.warn;
  global.document = { title: "", querySelector: (selector) => (selector === "#app" ? app : null) };
  global.window = {
    setTimeout,
    clearTimeout,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (blocked.has(key)) throw new Error("Test storage quota exceeded");
        storage.set(key, String(value));
      },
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
    state: (await load("state.js")).state,
    load,
    storage,
    blocked,
    setFromOtherTab(key, newValue) {
      storage.set(key, newValue);
      for (const listener of listeners.get("storage") || []) listener({ key, newValue });
    },
  };
}

test("cached auth reads only its own games and every space restores only its own drafts", async (t) => {
  const { notes, storage } = await loadFrontend(t, [
    [GUEST_KEY, record([game("guest")])],
    [accountKey("a"), record([game("secret-a")])],
    [accountKey("b"), record([game("secret-b")])],
    [AUTH_KEY, session("a")],
  ]);
  assert.equal(notes.getNotesSpaceId(), "a");
  const a = notes.ensureNotesState();
  assert.equal(a.games[0].id, "secret-a");
  a.ui.setupDraft.title = "A 的开局草稿";
  notes.markNotesSetupDraftEdited();
  a.ui.timelineDraft = { type: "info", text: "A 的时间线草稿" };
  a.ui.timelineDraftGameId = "secret-a";
  const playerId = a.games[0].players[0].id;
  notes.setPlayerDraft(playerId, { name: "A 的玩家草稿" });
  a.ui.playerSheetOpen = true;
  const staleToken = notes.getNotesSpaceToken();
  const spaces = [];
  notes.onNotesSpaceChange((token, id) => spaces.push([token, id]));

  assert.equal(notes.switchNotesSpace(), true);
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["guest"]);
  assert.equal(notes.switchNotesSpace("b"), true);
  assert.equal(notes.ensureNotesState().games[0].id, "secret-b");
  assert.equal(notes.ensureNotesState().ui.setupDraft.title, "");
  assert.equal(notes.ensureNotesState().ui.timelineDraft.text, "");
  assert.equal(notes.getPlayerDraft(playerId), null);
  assert.equal(notes.switchNotesSpace("a"), true);
  const restored = notes.ensureNotesState();
  assert.equal(restored.ui.setupDraft.title, "A 的开局草稿");
  assert.equal(restored.ui.timelineDraft.text, "A 的时间线草稿");
  assert.equal(notes.getPlayerDraft(playerId).name, "A 的玩家草稿");
  assert.equal(restored.ui.playerSheetOpen, false);
  assert.deepEqual(spaces.map(([, id]) => id), ["", "b", "a"]);
  const earlier = storage.get(accountKey("a"));
  assert.equal(notes.commitNotesCloudChanges({ spaceToken: staleToken, games: [game("stale")] }), false);
  assert.equal(storage.get(accountKey("a")), earlier);
});

test("guest games require each account's explicit decision and stay available in the guest space", async (t) => {
  const { notes, storage } = await loadFrontend(t, [[GUEST_KEY, record([game("guest")])]]);
  notes.switchNotesSpace("a");
  assert.deepEqual(notes.ensureNotesState().games, []);
  assert.deepEqual(notes.getNotesImportOptions(), { guest: 1, pending: 0 });
  assert.equal(notes.resolveNotesImport("guest", false), true);
  assert.deepEqual(notes.ensureNotesState().games, []);
  assert.equal(notes.getNotesImportOptions().guest, 0);
  notes.switchNotesSpace("b");
  assert.equal(notes.getNotesImportOptions().guest, 1);
  assert.equal(notes.resolveNotesImport("guest", true), true);
  assert.equal(notes.resolveNotesImport("guest", true), false);
  assert.deepEqual(readStoredNotes(storage, accountKey("b")).games.map(({ id }) => id), ["guest"]);
  notes.switchNotesSpace("a");
  assert.equal(notes.getNotesImportOptions().guest, 0);
  notes.switchNotesSpace();
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["guest"]);
});

test("old auth is only an upgrade source and cannot replace the scoped session", async (t) => {
  const { notes, setFromOtherTab } = await loadFrontend(t, [
    [LEGACY_AUTH_KEY, session("a")], [accountKey("a"), record([game("a")])], [accountKey("b"), record([game("b")])],
  ]);
  assert.equal(notes.getNotesSpaceId(), "a");
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["a"]);
  setFromOtherTab(AUTH_KEY, session(null));
  setFromOtherTab(LEGACY_AUTH_KEY, session("b"));
  assert.equal(notes.getNotesSpaceId(), "");
  assert.deepEqual(notes.ensureNotesState().games, []);
  setFromOtherTab(AUTH_KEY, session("b"));
  assert.equal(notes.getNotesSpaceId(), "b");
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["b"]);
});

test("unclaimed legacy notes survive an old tab rewrite and only the chosen space claims them", async (t) => {
  const future = { ...game("future"), schemaVersion: 9000, newerField: { secret: true } };
  const legacy = record([game("old"), future]);
  const { notes, storage, setFromOtherTab } = await loadFrontend(t, [[LEGACY_KEY, legacy], [AUTH_KEY, session("a")]]);
  assert.deepEqual(notes.ensureNotesState().games, []);
  assert.equal(notes.getNotesSaveProblem(), "upgrade");
  assert.equal(JSON.parse(storage.get(PENDING_KEY)).raw, legacy);
  assert.deepEqual(notes.getNotesImportOptions(), { guest: 0, pending: 1 });

  const rewritten = record([game("later"), game("old"), future]);
  setFromOtherTab(LEGACY_KEY, rewritten);
  assert.equal(notes.getNotesSaveProblem(), "legacy-changed");
  assert.deepEqual(notes.getLegacyNotesBackup().games.map(({ id }) => id), ["later"]);
  assert.equal(notes.resolveNotesImport("pending", true), true);
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["old"]);
  assert.equal(notes.acknowledgeLegacyNotesChange(), true);
  assert.equal(notes.getNotesSaveProblem(), "upgrade");
  assert.equal(storage.get(LEGACY_KEY), rewritten);
  assert.equal(JSON.parse(storage.get(PENDING_KEY)).raw, legacy);
  notes.switchNotesSpace("b");
  assert.equal(notes.getNotesImportOptions().pending, 0);
  assert.equal(notes.getLegacyNotesBackup(), null);
});

test("a failed pending snapshot keeps the original and can retry independently of current-space saves", async (t) => {
  const legacy = record([game("old")]);
  const { notes, storage, blocked } = await loadFrontend(t, [[LEGACY_KEY, legacy]]);
  blocked.add(PENDING_KEY);
  const guest = notes.ensureNotesState();
  assert.deepEqual(guest.games, []);
  assert.equal(notes.getNotesSaveProblem(), "legacy-pending-blocked");
  guest.games.push(game("guest"));
  assert.equal(notes.saveNotesState({ immediate: true }), true);
  assert.equal(storage.get(LEGACY_KEY), legacy);
  assert.equal(storage.has(PENDING_KEY), false);
  blocked.delete(PENDING_KEY);
  assert.equal(notes.switchNotesSpace("a"), true);
  assert.equal(JSON.parse(storage.get(PENDING_KEY)).raw, legacy);
  assert.equal(notes.getNotesImportOptions().pending, 1);
});

test("a newer scoped envelope stays read-only and does not block other scopes", async (t) => {
  const future = record([game("future")], { schemaVersion: 9000, futureField: true });
  const { notes, storage } = await loadFrontend(t, [[accountKey("a"), future], [AUTH_KEY, session("a")]]);
  assert.deepEqual(notes.ensureNotesState().games, []);
  assert.equal(notes.getNotesSaveProblem(), "upgrade");
  assert.equal(notes.saveNotesState({ immediate: true }), false);
  assert.equal(storage.get(accountKey("a")), future);
  notes.switchNotesSpace("b");
  notes.ensureNotesState().games.push(game("b"));
  assert.equal(notes.saveNotesState({ immediate: true }), true);
});

test("a newer same-space write is fenced, and cross-tab auth clears the departing view", async (t) => {
  const { notes, storage, setFromOtherTab } = await loadFrontend(t, [
    [AUTH_KEY, session("a")], [accountKey("a"), record([game("old")])], [accountKey("b"), record([game("b")])],
  ]);
  const a = notes.ensureNotesState();
  const earlier = notes.getNotesSpaceToken();
  a.games[0].title = "unsaved edit";
  const otherTab = record([game("old", "other tab update")]);
  setFromOtherTab(accountKey("a"), otherTab);
  assert.equal(notes.saveNotesState({ immediate: true }), false);
  assert.equal(storage.get(accountKey("a")), otherTab);
  setFromOtherTab(AUTH_KEY, session("b"));
  assert.deepEqual(notes.ensureNotesState().games.map(({ id }) => id), ["b"]);
  assert.equal(notes.commitNotesCloudChanges({ spaceToken: earlier, games: [game("late-a")] }), false);
});

test("cloud data and base commit together, while only local saves record new deletions", async (t) => {
  const { notes, storage, blocked } = await loadFrontend(t, [[AUTH_KEY, session("a")], [accountKey("a"), record([game("remote"), game("local")])]]);
  notes.ensureNotesState();
  const sync = { bases: { remote: { revision: 2, digest: "test" } } };
  const spaceToken = notes.getNotesSpaceToken();
  const original = storage.get(accountKey("a"));
  const commit = { spaceToken, games: [game("remote", "updated remotely")], sync };
  blocked.add(accountKey("a"));
  assert.equal(notes.commitNotesCloudChanges(commit), false);
  assert.equal(storage.get(accountKey("a")), original);
  assert.equal(notes.ensureNotesState().games[0].title, "remote");
  assert.deepEqual(notes.getNotesSyncMetadata(), {});
  blocked.delete(accountKey("a"));
  assert.equal(notes.commitNotesCloudChanges(commit), true);
  assert.equal(notes.ensureNotesState().games[0].title, "updated remotely");
  assert.deepEqual(readStoredNotes(storage, accountKey("a")).sync, sync);
  notes.ensureNotesState().games.pop();
  assert.equal(notes.saveNotesState({ immediate: true, touch: false }), true);
  assert.deepEqual([...notes.getNotesDeletedGameIds()], ["local"]);
  assert.equal(notes.commitNotesCloudChanges({ spaceToken, removeIds: ["remote"], clearDeletedIds: ["local"] }), true);
  assert.deepEqual([...notes.getNotesDeletedGameIds()], []);
});

test("an in-flight manual backup read cannot add games to the next account", async (t) => {
  const { notes, load } = await loadFrontend(t, [[AUTH_KEY, session("a")]]);
  const { importNotesBackupFile } = await load("notes/notes-game-actions.js");
  let finishRead;
  const pending = importNotesBackupFile({ size: 50, text: () => new Promise((resolve) => { finishRead = resolve; }) });
  notes.switchNotesSpace("b");
  finishRead(record([game("private-a")]));
  assert.equal(await pending, false);
  assert.deepEqual(notes.ensureNotesState().games, []);
});

test("the room list says that games of the old app wait to be claimed instead of looking empty", async (t) => {
  const app = { innerHTML: "" };
  const { notes, load } = await loadFrontend(t, [[LEGACY_KEY, record([game("old-1"), game("old-2")])]], app);
  const { renderNotesPage } = await load("notes/notes-shell.js");
  renderNotesPage();
  assert.match(app.innerHTML, /有 2 局对局来自旧版应用[^<]*<a class="notes-pending-link" href="\/profile#account" data-link>/);
  assert.doesNotMatch(app.innerHTML, /暂无保存对局/);

  assert.equal(notes.resolveNotesImport("pending", true), true);
  renderNotesPage();
  assert.doesNotMatch(app.innerHTML, /来自旧版应用/);
  assert.match(app.innerHTML, /old-1/);
});

test("games of the old app are announced above the games that are already there, too", async (t) => {
  const app = { innerHTML: "" };
  const { load } = await loadFrontend(t, [[LEGACY_KEY, record([game("old-1")])], [GUEST_KEY, record([game("mine")])]], app);
  (await load("notes/notes-shell.js")).renderNotesPage();
  assert.match(app.innerHTML, /有 1 局对局来自旧版应用[^<]*<a class="notes-pending-link"[\s\S]*mine/);
});

test("a file that is no backup is refused in plain words, not with the parser's", async (t) => {
  const { load } = await loadFrontend(t);
  const alerts = [];
  global.window.alert = (text) => alerts.push(text);
  const { importNotesBackupFile } = await load("notes/notes-game-actions.js");
  assert.equal(await importNotesBackupFile({ size: 50, text: async () => '{"type":"botc-notes-backup","games":[{' }), false);
  assert.match(alerts[0], /不是有效的对局备份/);
  assert.doesNotMatch(alerts[0], /JSON|position/);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// Saving the notes to localStorage can fail (quota, private mode, storage disabled). The page must say
// so once, keep working from memory, and clear the warning when a save works again. Loading notes
// that cannot be read must not lead to an empty state being written over them.

const NOTES_KEY = "botc-game-notes-v3:guest";

// The markup between a slot's opening tag (ending at start) and its matching </div>.
function readSlotBody(html, start) {
  const tags = /<(\/?)div\b[^>]*>/g;
  tags.lastIndex = start;
  let depth = 1;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) {
      return html.slice(start, tag.index);
    }
  }
  throw new Error("unclosed save alert slot");
}

async function loadFrontend(t, { stored = null, patchNormalizeGame = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-save-failure-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  if (stored !== null) {
    storage.set(NOTES_KEY, stored);
  }
  const control = { failWrites: false, failKeys: null, writes: 0, warnings: [] };
  control.events = new EventTarget();
  global.window = {
    addEventListener: control.events.addEventListener.bind(control.events),
    removeEventListener: control.events.removeEventListener.bind(control.events),
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: () => {},
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => {
        control.writes += 1;
        if (control.failWrites || control.failKeys?.(key)) {
          const error = new Error("The quota has been exceeded.");
          error.name = "QuotaExceededError";
          throw error;
        }
        storage.set(key, String(value));
      },
      removeItem: (key) => storage.delete(key),
      get length() {
        return storage.size;
      },
      key: (index) => [...storage.keys()][index] ?? null,
    },
  };

  // A rendered banner slot, as the page's querySelectorAll would return it; counts its updates.
  let appHtml = "";
  const slots = [];
  const appStub = {
    get innerHTML() {
      return appHtml;
    },
    set innerHTML(value) {
      appHtml = value;
      slots.length = 0;
      for (const match of value.matchAll(/data-notes-save-alert="([^"]+)"[^>]*?(\s+hidden)?\s*>/g)) {
        let body = readSlotBody(value, match.index + match[0].length);
        const slot = {
          dataset: { notesSaveAlert: match[1] },
          hidden: Boolean(match[2]),
          updates: 0,
          get innerHTML() {
            return body;
          },
          set innerHTML(next) {
            body = next;
            slot.updates += 1;
          },
        };
        slots.push(slot);
      }
    },
    querySelectorAll: (selector) => (selector === "[data-notes-save-alert]" ? slots : []),
    querySelector: () => null,
  };
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  if (patchNormalizeGame) {
    // Stand-in for a load-time bug: normalizeGame throws on games marked __simulateLoadBug.
    const file = path.join(directory, "notes-state.js");
    const source = fs.readFileSync(file, "utf8");
    const patched = source.replace(
      "function normalizeGame(game, index, { share = false } = {}) {",
      'function normalizeGame(game, index, { share = false } = {}) {\n  if (game?.__simulateLoadBug) throw new Error("simulated load bug");',
    );
    assert.notEqual(patched, source);
    fs.writeFileSync(file, patched);
  }
  const originalWarn = console.warn;
  console.warn = (...args) => control.warnings.push(args.map(String).join(" "));

  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    load,
    app: appStub,
    slots,
    storage,
    control,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
  };
  t.after(async () => {
    control.failWrites = false;
    control.failKeys = null;
    modules.notes.flushNotesState();
    console.warn = originalWarn;
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.roles = [];
  modules.state.scripts = [];
  modules.notes.ensureNotesState();
  return modules;
}

function createGame(modules, title = "测试对局") {
  const game = modules.notes.createGameFromSetup({ title, scriptMode: "custom", playerCount: 5, selfSeat: 1, mode: "player" });
  modules.state.notes.games.unshift(game);
  modules.state.notes.activeGameId = game.id;
  return game;
}

function storedGames(modules) {
  return readStoredNotes(modules.storage, NOTES_KEY).games;
}

test("leaving flushes pending edits and requests confirmation only while a write fails", async (t) => {
  const modules = await loadFrontend(t);
  const { notes, control, storage } = modules;
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    // BeforeUnloadEvent overrides Event's read-only returnValue.
    Object.defineProperty(event, "returnValue", { writable: true, value: false });
    const allowed = control.events.dispatchEvent(event);
    assert.equal(event.returnValue, !allowed);
    return allowed;
  };
  const game = createGame(modules);
  notes.saveNotesState();
  assert.equal(leaving(), true);
  assert.equal(storedGames(modules)[0].title, game.title);

  game.title = "未保存";
  control.failWrites = true;
  notes.saveNotesState({ immediate: true });
  assert.equal(leaving(), false);
  control.failWrites = false;
  assert.equal(leaving(), true);
  assert.equal(storedGames(modules)[0].title, game.title);

  storage.set(NOTES_KEY, '{"games":[]}');
  assert.equal(leaving(), true);
  game.title = "另一个页面已写入";
  notes.saveNotesState();
  assert.equal(leaving(), false);
  assert.equal(notes.getNotesSaveProblem(), "other-tab");
  assert.deepEqual(storedGames(modules), []);
});

function render(modules, screen) {
  modules.state.notes.ui.screen = screen;
  modules.state.notes.ui.creatingGame = screen === "setup";
  modules.shell.renderNotesPage();
  return modules.slots;
}

test("a failed save shows the banner once, keeps the edits in memory, and clears on the next good save", async (t) => {
  const modules = await loadFrontend(t);
  const game = createGame(modules);
  modules.notes.saveNotesState({ immediate: true });
  assert.equal(modules.notes.getNotesSaveProblem(), "");

  const [slot] = render(modules, "game");
  assert.equal(modules.slots.length, 1);
  assert.equal(slot.hidden, true);
  assert.equal(slot.innerHTML, "");

  const changes = [];
  modules.notes.onNotesSaveProblemChange((problem) => changes.push(problem));

  modules.control.failWrites = true;
  game.title = "改过的标题";
  modules.notes.saveNotesState({ immediate: true });
  assert.equal(modules.notes.getNotesSaveProblem(), "write-failed");
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /最近的修改没有保存到本机/);
  assert.match(slot.innerHTML, /data-notes-action="export-all-games"/);
  assert.match(slot.innerHTML, /data-notes-action="go-home"/);

  // More failing saves, debounced and immediate: no new notice, no re-render of the banner.
  for (let round = 0; round < 5; round += 1) {
    game.players[0].name = `玩家${round}`;
    modules.notes.saveNotesState();
  }
  modules.notes.flushNotesState();
  modules.notes.saveNotesState({ immediate: true });
  assert.deepEqual(changes, ["write-failed"]);
  assert.equal(slot.updates, 1);
  assert.equal(modules.control.warnings.filter((line) => line.includes("Failed to save game notes")).length, 1);

  // The page keeps working from memory; storage still has the last good save.
  assert.equal(modules.notes.getActiveGame().title, "改过的标题");
  assert.equal(modules.notes.getActiveGame().players[0].name, "玩家4");
  assert.equal(storedGames(modules)[0].title, "测试对局");

  // A render while failing shows the banner straight away (another screen, say).
  const [homeSlot] = render(modules, "home");
  assert.equal(homeSlot.hidden, false);
  assert.match(homeSlot.innerHTML, /data-notes-action="view-saved"/);
  assert.match(modules.app.innerHTML, /role="alert"/);

  modules.control.failWrites = false;
  modules.notes.saveNotesState();
  modules.notes.flushNotesState();
  assert.equal(modules.notes.getNotesSaveProblem(), "");
  assert.deepEqual(changes, ["write-failed", ""]);
  assert.equal(homeSlot.hidden, true);
  assert.equal(homeSlot.innerHTML, "");
  assert.equal(storedGames(modules)[0].title, "改过的标题");
  assert.equal(storedGames(modules)[0].players[0].name, "玩家4");

  // Saving again while it works changes nothing.
  modules.notes.saveNotesState({ immediate: true });
  assert.deepEqual(changes, ["write-failed", ""]);
});

test("the banner slot is on the game page, the saved list and the setup page", async (t) => {
  const modules = await loadFrontend(t);
  createGame(modules);
  modules.control.failWrites = true;
  modules.notes.saveNotesState({ immediate: true });

  for (const screen of ["game", "home", "setup"]) {
    const slots = render(modules, screen);
    assert.equal(slots.length, 1, screen);
    assert.equal(slots[0].dataset.notesSaveAlert, screen);
    assert.equal(slots[0].hidden, false, screen);
    assert.match(modules.app.innerHTML, /最近的修改没有保存到本机/, screen);
    assert.match(modules.app.innerHTML, /data-notes-action="retry-save"/, screen);
  }
  // On the game page it is part of the bar that stays in sight, not a fixed overlay.
  render(modules, "game");
  assert.match(modules.app.innerHTML, /<header class="notes-game-bar">[\s\S]*data-notes-save-alert="game"[\s\S]*<\/header>/);
  // No inline styles (CSP style-src 'self').
  assert.doesNotMatch(modules.app.innerHTML, /\sstyle="/);
});

test("retry saves retained edits without touching timestamps or replaying rejected cloud changes", async (t) => {
  const modules = await loadFrontend(t);
  const { notes, actions, control, storage } = modules;
  const retry = () => actions.handleNotesAction({ dataset: { notesAction: "retry-save" } });
  const game = createGame(modules);
  const [slot] = render(modules, "home");
  control.failWrites = true;
  notes.saveNotesState({ immediate: true });
  const timestamp = game.updatedAt;
  let message = "";
  window.alert = (text) => { message = text; };
  retry();
  assert.match(message, /仍无法保存/);
  assert.equal(slot.hidden, false);
  control.failWrites = false;
  retry();
  assert.equal(slot.hidden, true);
  assert.equal(storedGames(modules)[0].updatedAt, timestamp);

  control.failWrites = true;
  assert.equal(notes.commitNotesCloudChanges({ spaceToken: notes.getNotesSpaceToken(), removeIds: [game.id] }), false);
  assert.match(slot.innerHTML, /重新执行原操作/);
  assert.doesNotMatch(slot.innerHTML, /retry-save/);
  control.failWrites = false;
  retry();
  assert.equal(notes.getNotesSaveProblem(), "apply-failed");
  assert.equal(storedGames(modules)[0].id, game.id);

  control.failWrites = true;
  game.title = "待保存";
  notes.saveNotesState({ immediate: true });
  control.failWrites = false;
  storage.set(NOTES_KEY, '{"games":[]}');
  retry();
  assert.equal(notes.getNotesSaveProblem(), "other-tab");
  assert.doesNotMatch(slot.innerHTML, /retry-save/);
  assert.deepEqual(storedGames(modules), []);
});

test("restoring a backup while storage is full fails out loud and changes nothing", async (t) => {
  const modules = await loadFrontend(t);
  const original = createGame(modules, "原有对局");
  modules.notes.saveNotesState({ immediate: true });
  const backup = JSON.parse(JSON.stringify(modules.notes.createAllGamesBackup()));
  backup.games[0].title = "备份里的版本";
  const stored = modules.storage.get(NOTES_KEY);
  const alerts = [];
  global.window.alert = (message) => alerts.push(message);
  const { importNotesBackupFile } = await modules.load("notes/notes-game-actions.js");
  const restore = () => importNotesBackupFile({ size: 50, text: async () => JSON.stringify(backup) }, () => {});

  modules.control.failWrites = true;
  assert.equal(await restore(), false);
  assert.match(alerts.pop(), /备份没有恢复/);
  assert.deepEqual(modules.state.notes.games.map((game) => game.title), ["原有对局"]);
  assert.equal(modules.state.notes.activeGameId, original.id);
  assert.equal(modules.storage.get(NOTES_KEY), stored);
  assert.equal(modules.notes.getNotesSaveProblem(), "apply-failed");

  modules.control.failWrites = false;
  assert.equal(await restore(), true);
  assert.match(alerts.pop(), /已恢复 1 个对局/);
  assert.deepEqual(storedGames(modules).map((game) => game.title), ["备份里的版本", "原有对局"]);
});

test("unreadable stored notes are copied aside before anything is saved over them", async (t) => {
  const raw = '{"schemaVersion":3,"games":[{"title":"坏掉的';
  const modules = await loadFrontend(t, { stored: raw });
  assert.equal(modules.state.notes.games.length, 0);
  const asideKeys = [...modules.storage.keys()].filter((key) => key.startsWith(modules.notes.unreadableNotesKeyPrefix));
  assert.equal(asideKeys.length, 1);
  assert.equal(modules.storage.get(asideKeys[0]), raw);
  assert.equal(modules.notes.getNotesSaveProblem(), "");

  // The page can be used and saves normally; the unreadable copy stays.
  createGame(modules, "新对局");
  modules.notes.saveNotesState({ immediate: true });
  assert.equal(storedGames(modules)[0].title, "新对局");
  assert.equal(modules.storage.get(asideKeys[0]), raw);
});

test("reloading the same unreadable notes keeps one copy; different unreadable notes get their own", async (t) => {
  const raw = '{"games":[{"title":"坏掉的';
  const modules = await loadFrontend(t, { stored: raw });
  const asideKeys = () => [...modules.storage.keys()].filter((key) => key.startsWith(modules.notes.unreadableNotesKeyPrefix));
  const reload = () => {
    modules.state.notes.loaded = false;
    modules.notes.ensureNotesState();
  };
  assert.equal(asideKeys().length, 1);

  // The page is reloaded several times without saving anything: the main key still holds the same blob.
  // (A pause between loads, so a copy per load would get its own timestamped key.)
  for (let round = 0; round < 4; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    reload();
  }
  assert.equal(modules.storage.get(NOTES_KEY), raw);
  assert.equal(asideKeys().length, 1);
  assert.equal(modules.storage.get(asideKeys()[0]), raw);

  // Other unreadable content is copied too (keys carry a timestamp: wait so they differ), once.
  const other = "not json at all";
  modules.storage.set(NOTES_KEY, other);
  await new Promise((resolve) => setTimeout(resolve, 5));
  reload();
  reload();
  const contents = asideKeys().map((key) => modules.storage.get(key)).sort();
  assert.deepEqual(contents, [raw, other].sort());
  assert.equal(modules.notes.getNotesSaveProblem(), "");
});

test("when unreadable notes cannot be copied aside, nothing is written over them", async (t) => {
  const raw = "not json at all";
  const modules = await loadFrontend(t, { stored: raw });
  // loadFrontend already loaded them (and the copy worked); load again with the copy failing.
  modules.storage.clear();
  modules.storage.set(NOTES_KEY, raw);
  modules.control.failKeys = (key) => key.startsWith(modules.notes.unreadableNotesKeyPrefix);
  modules.state.notes.loaded = false;
  modules.notes.ensureNotesState();

  assert.equal(modules.notes.getNotesSaveProblem(), "load-blocked");
  modules.control.failKeys = null;
  const game = createGame(modules, "新对局");
  modules.notes.saveNotesState({ immediate: true });
  modules.notes.saveNotesState();
  modules.notes.flushNotesState();
  assert.equal(modules.storage.get(NOTES_KEY), raw);
  assert.equal(modules.notes.getActiveGame().id, game.id);

  const [slot] = render(modules, "game");
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /本机原有的笔记读不出来/);
  assert.match(slot.innerHTML, /data-notes-action="export-all-games"/);
});

test("a stored game that fails to load is kept as stored and written back with the others", async (t) => {
  const broken = { id: "game-broken", title: "读不出来的对局", __simulateLoadBug: true, players: [{ seat: 1, name: "甲" }] };
  const stored = JSON.stringify({
    schemaVersion: 3,
    activeGameId: "game-ok",
    games: [{ id: "game-ok", title: "正常对局", playerCount: 5 }, broken],
  });
  const modules = await loadFrontend(t, { stored, patchNormalizeGame: true });

  assert.deepEqual(modules.state.notes.games.map((game) => game.title), ["正常对局"]);
  assert.ok(modules.control.warnings.some((line) => line.includes("Failed to load a saved game")));

  modules.state.notes.games[0].title = "正常对局（改）";
  modules.notes.saveNotesState({ immediate: true });
  const games = storedGames(modules);
  assert.equal(games.length, 2);
  assert.equal(games[0].title, "正常对局（改）");
  assert.deepEqual(games[1], broken);
});

test("an old single-key space is split on the first save, and its exact source is kept when it fits", async t => {
  const stored = JSON.stringify({ schemaVersion: 3, games: [{ id: "old", schemaVersion: 3, playerCount: 5 }] });
  const m = await loadFrontend(t, { stored });
  const backupKey = NOTES_KEY + ":before-storage-v4";
  assert.ok(m.notes.saveNotesState({ immediate: true }));
  assert.equal(window.localStorage.getItem(backupKey), stored);
  assert.equal(JSON.parse(window.localStorage.getItem(NOTES_KEY)).schemaVersion, 4);
  assert.equal(storedGames(m)[0].schemaVersion, 9);
  assert.ok(!storedGames(m)[0].archived);
});

test("a backup copy that cannot be written does not block saving the games", async t => {
  const stored = JSON.stringify({ schemaVersion: 3, games: [{ id: "old", schemaVersion: 3, playerCount: 5 }] });
  const m = await loadFrontend(t, { stored });
  m.control.failKeys = key => key.includes(":before-");
  m.state.notes.games[0].title = "改过的标题";
  assert.equal(m.notes.saveNotesState({ immediate: true }), true);
  assert.equal(m.notes.getNotesSaveProblem(), "");
  assert.equal(storedGames(m)[0].title, "改过的标题");
  assert.ok(![...m.storage.keys()].some(key => key.includes(":before-")));
});

test("v9 settlement survives normalization and preserves the exact v8 source", async t => {
  const stored = JSON.stringify({schemaVersion:3, games:[{id:"old", schemaVersion:8, playerCount:5}]});
  const m = await loadFrontend(t,{stored});
  m.notes.ensureNotesState();
  const game = m.state.notes.games[0];
  game.settlement = {winner:"good",players:[{seat:1,initialRole:"厨师"}]};
  assert.ok(m.notes.saveNotesState({immediate:true}));
  assert.equal(window.localStorage.getItem(NOTES_KEY + ":before-storage-v4"),stored);
  assert.deepEqual(m.notes.normalizeGame(storedGames(m)[0],0).settlement,game.settlement);
});

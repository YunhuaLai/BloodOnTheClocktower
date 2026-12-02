const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// Deleting a nomination can be undone: 撤销 puts it back as it was (id, place, seats, votes, createdAt)
// and the day's execution, statuses and ghost votes follow. Only the latest deletion is kept, in the
// page-session UI state, never in the saved notes.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-nomination-undo-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: () => {},
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const appStub = { innerHTML: "", focused: "" };
  // Enough of querySelectorAll for focus moves: one element per data-focus-key in the rendered HTML.
  appStub.querySelectorAll = (selector) =>
    selector !== "[data-focus-key]" ? [] : [...appStub.innerHTML.matchAll(/data-focus-key="([^"]+)"/g)].map((match) => ({
      dataset: { focusKey: match[1] },
      focus: () => {
        appStub.focused = match[1];
      },
    }));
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
    storage,
    state: (await load("state.js")).state,
    stateModule: await load("state.js"),
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
  };
  t.after(() => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  modules.state.roles = [];
  modules.notes.ensureNotesState();
  return modules;
}

function openGame(modules, mode = "player", phase = { phaseType: "day", phaseNumber: 1 }) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode });
  Object.assign(game, phase);
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "timeline";
  modules.shell.renderNotesPage();
  return game;
}

function button(action, dataset = {}) {
  return { dataset: { notesAction: action, ...dataset }, closest: () => null };
}

function control(selector, dataset, props) {
  const element = { dataset, ...props, closest: (wanted) => (wanted === selector ? element : null) };
  return element;
}

function addNomination(modules, game, dayNumber) {
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: String(dayNumber) }));
  const record = game.dayRecords.find((item) => item.dayNumber === dayNumber);
  return record.nominations[record.nominations.length - 1].id;
}

function pickSeat(modules, dayNumber, nominationId, nominationField, value) {
  modules.actions.handleNotesFieldChange(
    control(
      "[data-day-number][data-nomination-id][data-nomination-field]",
      { dayNumber: String(dayNumber), nominationId, nominationField },
      { value: String(value), type: "select-one" },
    ),
    true,
  );
}

function vote(modules, dayNumber, nominationId, seats, checked = true) {
  seats.forEach((seat) => {
    modules.actions.handleNotesFieldChange(
      control(
        "[data-day-number][data-nomination-id][data-voter-seat]",
        { dayNumber: String(dayNumber), nominationId, voterSeat: String(seat) },
        { type: "checkbox", checked, value: "on" },
      ),
      true,
    );
  });
}

function player(game, seat) {
  return game.players.find((item) => item.seat === seat);
}

// The player page's controls (status, 死亡时间, 死人票已用), the way the page sends them.
function setPlayerField(modules, seat, field, value) {
  const target = player(modules.notes.getActiveGame(), seat);
  modules.actions.handleNotesFieldChange(
    control(
      "[data-player-id][data-field]",
      { playerId: target.id, field },
      typeof value === "boolean" ? { type: "checkbox", checked: value, value: "on" } : { type: "select-one", value },
    ),
    true,
  );
}

// Seat 3 died on night 2 (before day 2's votes); the game is on day 2.
function openDayTwo(modules, mode = "player") {
  const game = openGame(modules, mode, { phaseType: "day", phaseNumber: 2 });
  setPlayerField(modules, 3, "status", "night-dead");
  setPlayerField(modules, 3, "deathPhase", "night-2");
  assert.deepEqual(player(game, 3).death, { phaseType: "night", phaseNumber: 2, cause: "night" });
  assert.equal(player(game, 3).ghostVoteUsed, false);
  return game;
}

function nominate(modules, game, dayNumber, nominee, voters = []) {
  const id = addNomination(modules, game, dayNumber);
  pickSeat(modules, dayNumber, id, "nomineeSeat", nominee);
  vote(modules, dayNumber, id, voters);
  return id;
}

function record(game, dayNumber) {
  return game.dayRecords.find((item) => item.dayNumber === dayNumber);
}

function remove(modules, dayNumber, nominationId) {
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: String(dayNumber), nominationId }));
}

function undo(modules, dayNumber) {
  modules.actions.handleNotesAction(button("undo-delete-nomination", { dayNumber: String(dayNumber) }));
}

function undoBar(html) {
  const at = html.indexOf('class="notes-nomination-undo"');
  return at < 0 ? "" : html.slice(at, html.indexOf("</div>", at));
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test("deleting a nomination offers 撤销 in its place, and 撤销 restores it exactly", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  const first = nominate(modules, game, 1, 4, [1]);
  const second = nominate(modules, game, 1, 5, [1, 2, 3, 6, 7]);
  pickSeat(modules, 1, second, "nominatorSeat", 3);
  const third = nominate(modules, game, 1, 6, [2]);
  // Fold them all so each has its one-line toggle.
  modules.state.notes.ui.nominationExpanded = {};
  const before = clone(record(game, 1).nominations);
  assert.equal(player(game, 5).status, "executed");

  remove(modules, 1, second);
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [first, third]);
  // The execution falls back with the votes.
  assert.equal(player(game, 5).status, "alive");
  const html = modules.app.innerHTML;
  const bar = undoBar(html);
  assert.ok(bar.includes('role="status"'));
  assert.ok(bar.includes("已删除提名 2（3号 → 5号，5 票）"));
  assert.ok(bar.includes('data-notes-action="undo-delete-nomination"'));
  assert.ok(bar.includes('data-focus-key="nomination-undo:1"'));
  // In the deleted card's place: after nomination 1, before what is now nomination 2.
  const at = html.indexOf('class="notes-nomination-undo"');
  assert.ok(html.indexOf(`nomination-toggle:${first}`) < at && at < html.indexOf(`nomination-toggle:${third}`));
  // Focus lands on 撤销, not the top of the page.
  assert.equal(modules.app.focused, "nomination-undo:1");

  undo(modules, 1);
  assert.deepEqual(record(game, 1).nominations, before);
  assert.equal(player(game, 5).status, "executed");
  assert.equal(undoBar(modules.app.innerHTML), "");
  assert.equal(modules.app.focused, `nomination-toggle:${second}`);
  // A second 撤销 does nothing (no duplicate).
  undo(modules, 1);
  assert.equal(record(game, 1).nominations.length, 3);
});

test("the ghost vote mark goes with the deleted nomination and comes back with 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const id = nominate(modules, game, 2, 5, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  remove(modules, 2, id);
  assert.equal(player(game, 3).ghostVoteUsed, false);
  undo(modules, 2);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  assert.equal(player(game, 3).ghostVoteSource, "auto");
});

test("a blank nomination is deleted without 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  remove(modules, 1, addNomination(modules, game, 1));
  assert.equal(record(game, 1).nominations.length, 0);
  assert.equal(undoBar(modules.app.innerHTML), "");
  assert.equal(modules.state.notes.ui.deletedNomination, null);
  assert.equal(modules.app.focused, "nomination-add:1");

  // After a real deletion, deleting a blank one leaves that deletion undoable.
  const kept = nominate(modules, game, 1, 4, [1]);
  remove(modules, 1, kept);
  remove(modules, 1, addNomination(modules, game, 1));
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除提名 1（提名人待补 → 4号，1 票）"));
});

test("a second deletion replaces the first one's 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const first = nominate(modules, game, 1, 4, [1]);
  const second = nominate(modules, game, 1, 5, [1, 2]);
  remove(modules, 1, first);
  remove(modules, 1, second);
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除提名 1（提名人待补 → 5号，2 票）"));
  undo(modules, 1);
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [second]);
  assert.equal(undoBar(modules.app.innerHTML), "");
});

test("撤销 never restores into another game or day", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  const id = nominate(modules, game, 1, 4, [1, 2]);
  remove(modules, 1, id);

  // Another day: no bar there, and an undo aimed at it does nothing.
  game.phaseNumber = 2;
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 2);
  assert.equal(record(game, 2)?.nominations.length || 0, 0);
  assert.equal(record(game, 1).nominations.length, 0);

  // Another game: same.
  const other = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode: "player" });
  Object.assign(other, { phaseType: "day", phaseNumber: 1 });
  modules.state.notes.games.push(other);
  modules.state.notes.activeGameId = other.id;
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 1);
  assert.equal(record(other, 1)?.nominations.length || 0, 0);

  // Back on the right game and day, it still restores there.
  modules.state.notes.activeGameId = game.id;
  game.phaseNumber = 1;
  modules.shell.renderNotesPage();
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除提名 1"));
  undo(modules, 1);
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [id]);
});

test("the deleted nomination is never saved", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 4, [1, 2]);
  remove(modules, 1, id);
  modules.notes.flushNotesState();
  const saved = [...modules.storage.values()].join("\n");
  assert.ok(saved.includes(game.id));
  assert.ok(!saved.includes(id));
  assert.ok(!saved.includes("deletedNomination"));
});

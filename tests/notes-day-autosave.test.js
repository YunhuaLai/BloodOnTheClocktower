const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// The day panel (提名、投票与处决) saves on every edit: no 保存到白天末尾 step.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-day-autosave-"));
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
    storage,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
    days: await load("notes/notes-day-records.js"),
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

function addNomination(modules, game, dayNumber = 1) {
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

function setOverride(modules, dayNumber, value) {
  modules.actions.handleNotesFieldChange(
    control("[data-day-execution-override]", { dayExecutionOverride: String(dayNumber) }, { value, type: "select-one" }),
    true,
  );
}

// The body of the timeline group for this day, or "" when the day has no group.
function dayGroup(html, dayNumber) {
  const chunk = html
    .split('<details class="notes-timeline-group"')
    .slice(1)
    .find((part) => part.includes(`:day-${dayNumber}"`));
  return chunk ? chunk.slice(0, chunk.indexOf("</details>")) : "";
}

function status(game, seat) {
  return game.players.find((player) => player.seat === seat).status;
}

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: nominations and votes show in the day's summary as they are made, and are stored`, async (t) => {
    const modules = await loadFrontend(t);
    const game = openGame(modules, mode);
    assert.ok(!modules.app.innerHTML.includes("保存到白天末尾"));
    assert.ok(modules.app.innerHTML.includes("改动自动保存"));

    const id = addNomination(modules, game);
    pickSeat(modules, 1, id, "nominatorSeat", 1);
    pickSeat(modules, 1, id, "nomineeSeat", 2);
    let group = dayGroup(modules.app.innerHTML, 1);
    assert.ok(group.includes("投票与处决"));
    assert.ok(group.includes("1号提名2号；无人投票（0票）；处决结果：无人处决"));

    vote(modules, 1, id, [1, 3, 4]);
    assert.equal(status(game, 2), "alive");
    vote(modules, 1, id, [5]);
    group = dayGroup(modules.app.innerHTML, 1);
    assert.ok(group.includes("1号提名2号；1号、3号、4号、5号（4票）；处决结果：2号（4 票）"));
    assert.equal(status(game, 2), "executed");
    assert.deepEqual(game.players[1].death, { phaseType: "day", phaseNumber: 1, cause: "execution" });
    assert.ok(game.dayRecords[0].publicRecordSavedAt);
    assert.ok(!modules.app.innerHTML.includes("保存到白天末尾"));
    assert.ok(!modules.app.innerHTML.includes("未保存"));

    // Stored: a fresh load from localStorage shows the same summary and the same execution.
    modules.notes.flushNotesState();
    modules.state.notes.loaded = false;
    modules.notes.ensureNotesState();
    modules.state.notes.ui.screen = "game";
    modules.state.notes.ui.activeTab = "timeline";
    modules.shell.renderNotesPage();
    const reloaded = modules.notes.getActiveGame();
    assert.notEqual(reloaded, game);
    assert.equal(status(reloaded, 2), "executed");
    assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：2号（4 票）"));
  });

  test(`${mode}: votes crossing and falling back under the threshold, a second nomination, a deletion`, async (t) => {
    const modules = await loadFrontend(t);
    const game = openGame(modules, mode);
    const first = addNomination(modules, game);
    pickSeat(modules, 1, first, "nomineeSeat", 2);
    vote(modules, 1, first, [1, 3, 4, 5]);
    assert.equal(status(game, 2), "executed");

    // Under the threshold (4 of 7) again: seat 2 comes back to life, and the summary says so.
    vote(modules, 1, first, [5], false);
    assert.equal(status(game, 2), "alive");
    assert.equal(game.players[1].death, null);
    assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：无人处决"));
    assert.deepEqual(game.autoExecutionApplied, []);

    vote(modules, 1, first, [5]);
    const second = addNomination(modules, game);
    pickSeat(modules, 1, second, "nomineeSeat", 6);
    vote(modules, 1, second, [1, 2, 3, 4, 5]);
    assert.equal(status(game, 2), "alive");
    assert.equal(status(game, 6), "executed");
    assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：6号（5 票）"));

    // Same count: a tie, nobody executed.
    vote(modules, 1, second, [5], false);
    assert.equal(status(game, 6), "alive");
    assert.equal(status(game, 2), "alive");
    assert.ok(dayGroup(modules.app.innerHTML, 1).includes("平票（4 票），无人处决"));

    // Changing the nominee moves the execution with it.
    vote(modules, 1, second, [5]);
    pickSeat(modules, 1, second, "nomineeSeat", 7);
    assert.equal(status(game, 6), "alive");
    assert.equal(status(game, 7), "executed");

    // Deleting the winning nomination hands the execution back to the first one.
    modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "1", nominationId: second }));
    assert.equal(status(game, 7), "alive");
    assert.equal(status(game, 2), "executed");

    // Deleting the last one leaves no summary and nobody executed.
    modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "1", nominationId: first }));
    assert.equal(status(game, 2), "alive");
    assert.equal(dayGroup(modules.app.innerHTML, 1), "");
    assert.equal(game.dayRecords[0].publicRecordSavedAt, "");
  });
}

test("the execution set by hand moves the status, and back to automatic restores it", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = addNomination(modules, game);
  pickSeat(modules, 1, id, "nomineeSeat", 2);
  vote(modules, 1, id, [1, 3, 4, 5]);

  setOverride(modules, 1, "5");
  assert.equal(status(game, 2), "alive");
  assert.equal(status(game, 5), "executed");
  assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：5号（手动）"));

  setOverride(modules, 1, "none");
  assert.equal(status(game, 5), "alive");
  assert.equal(status(game, 2), "alive");
  assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：无人处决"));

  setOverride(modules, 1, "");
  assert.equal(status(game, 2), "executed");
  assert.equal(status(game, 5), "alive");
});

test("an execution set by hand alone (no nomination) still gets a summary", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  setOverride(modules, 1, "3");
  assert.equal(status(game, 3), "executed");
  assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：3号（手动）"));
  setOverride(modules, 1, "");
  assert.equal(status(game, 3), "alive");
  assert.equal(dayGroup(modules.app.innerHTML, 1), "");
});

test("a death set by hand is left alone when the votes come and go", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  // Marked executed (day 1) and seat 6 dead at night by hand, before any votes were noted.
  Object.assign(game.players[1], { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } });
  Object.assign(game.players[5], { status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } });

  const id = addNomination(modules, game);
  pickSeat(modules, 1, id, "nomineeSeat", 2);
  vote(modules, 1, id, [1, 3, 4, 5]);
  assert.equal(status(game, 2), "executed");
  vote(modules, 1, id, [5], false);
  assert.equal(status(game, 2), "executed", "the hand-set execution stays");
  assert.deepEqual(game.players[1].death, { phaseType: "day", phaseNumber: 1, cause: "execution" });

  pickSeat(modules, 1, id, "nomineeSeat", 6);
  vote(modules, 1, id, [5]);
  vote(modules, 1, id, [5], false);
  assert.equal(status(game, 6), "night-dead");
  assert.deepEqual(game.players[5].death, { phaseType: "night", phaseNumber: 2, cause: "night" });
});

test("half-filled nominations make no summary; with a complete one they are counted as 待补全", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const empty = addNomination(modules, game);
  assert.equal(dayGroup(modules.app.innerHTML, 1), "");
  pickSeat(modules, 1, empty, "nominatorSeat", 3);
  vote(modules, 1, empty, [1, 2, 3, 4, 5]);
  // Nominator and votes but no nominee: still no summary, nobody executed, the row says what is missing.
  assert.equal(dayGroup(modules.app.innerHTML, 1), "");
  assert.ok(game.players.every((player) => player.status === "alive"));
  assert.ok(modules.app.innerHTML.includes("待选被提名人"));
  assert.equal(game.dayRecords[0].publicRecordSavedAt, "");
  assert.ok(!modules.app.innerHTML.includes("提名未填"));

  const other = addNomination(modules, game);
  pickSeat(modules, 1, other, "nomineeSeat", 4);
  const group = dayGroup(modules.app.innerHTML, 1);
  assert.ok(group.includes("（提名人待补）提名4号；无人投票（0票）；另有 1 次提名待补全；处决结果：无人处决"));
  assert.ok(!group.includes("未填"));
});

test("a past day edited from 补记 saves straight away too", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 2 });
  modules.actions.handleNotesAction(button("edit-day-record", { dayNumber: "1" }));
  assert.ok(modules.app.innerHTML.includes("第 1 天公开行动（补记）"));
  const id = addNomination(modules, game, 1);
  pickSeat(modules, 1, id, "nominatorSeat", 1);
  pickSeat(modules, 1, id, "nomineeSeat", 3);
  vote(modules, 1, id, [1, 2, 4, 5]);
  assert.equal(status(game, 3), "executed");
  assert.ok(dayGroup(modules.app.innerHTML, 1).includes("处决结果：3号（4 票）"));
  modules.notes.flushNotesState();
  const stored = JSON.parse(modules.storage.get("botc-game-notes-v1"));
  const storedDay = stored.games[0].dayRecords.find((record) => record.dayNumber === 1);
  assert.equal(storedDay.nominations[0].nomineeSeat, "3");
  assert.ok(storedDay.publicRecordSavedAt);
});

test("older saves: saved days still show, days noted but never saved now show too", async (t) => {
  const modules = await loadFrontend(t);
  const players = Array.from({ length: 7 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, status: "alive" }));
  const count = modules.notes.importNotesBackup({
    type: "botc-game-backup",
    schemaVersion: 3,
    game: {
      id: "old",
      playerCount: 7,
      phaseType: "night",
      phaseNumber: 4,
      players,
      dayRecords: [
        // (a) saved with the old button.
        { dayNumber: 1, nominations: [{ id: "a", nominatorSeat: "1", nomineeSeat: "2", voterSeats: ["1", "3", "4", "5"], createdAt: "2026-01-01T10:00:00.000Z" }], publicRecordSavedAt: "2026-01-01T11:00:00.000Z" },
        // (b) noted but never saved.
        { dayNumber: 2, nominations: [{ id: "b", nominatorSeat: "3", nomineeSeat: "6", voterSeats: ["1", "3", "4", "5"], createdAt: "2026-01-02T10:00:00.000Z" }], publicRecordSavedAt: "" },
        // Saved once, then emptied: nothing to show.
        { dayNumber: 3, nominations: [], publicRecordSavedAt: "2026-01-03T11:00:00.000Z" },
      ],
      // Written before changedStatus existed.
      autoExecutionApplied: [{ dayNumber: 1, seat: "2" }],
    },
  });
  assert.equal(count, 1);
  const game = modules.state.notes.games[0];
  modules.state.notes.ui.screen = "game";
  modules.state.notes.ui.activeTab = "timeline";
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  assert.ok(dayGroup(html, 1).includes("处决结果：2号（4 票）"));
  assert.ok(dayGroup(html, 2).includes("3号提名6号"));
  assert.ok(dayGroup(html, 2).includes("处决结果：6号（4 票）"));
  assert.equal(dayGroup(html, 3), "");
  assert.equal(status(game, 2), "executed");
  assert.equal(status(game, 6), "executed");

  // The old field keeps its old meaning, so an older copy of the app reading this export shows the
  // same days: stamped where there is a summary (the old stamp kept), empty where there is none.
  const [one, two, three] = game.dayRecords;
  assert.equal(one.publicRecordSavedAt, "2026-01-01T11:00:00.000Z");
  assert.equal(two.publicRecordSavedAt, "2026-01-02T10:00:00.000Z");
  assert.equal(three.publicRecordSavedAt, "");
  assert.deepEqual(
    game.autoExecutionApplied.map((entry) => [entry.dayNumber, entry.seat, entry.changedStatus]),
    [[1, "2", true], [2, "6", true]],
  );
});

test("a ghost vote marked on an executed player survives later edits and a reload", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = addNomination(modules, game);
  pickSeat(modules, 1, id, "nomineeSeat", 2);
  vote(modules, 1, id, [1, 3, 4, 5]);
  assert.equal(status(game, 2), "executed");
  game.players[1].ghostVoteUsed = true;

  // Day 2's panel being edited re-runs the sync for every day.
  game.phaseNumber = 2;
  addNomination(modules, game, 2);
  assert.equal(game.players[1].ghostVoteUsed, true);

  modules.notes.flushNotesState();
  modules.state.notes.loaded = false;
  modules.notes.ensureNotesState();
  assert.equal(modules.notes.getActiveGame().players[1].ghostVoteUsed, true);

  // Brought back to life by changing the votes: the ghost vote goes with the death.
  modules.state.notes.ui.screen = "game";
  vote(modules, 1, modules.notes.getActiveGame().dayRecords[0].nominations[0].id, [5], false);
  const reloaded = modules.notes.getActiveGame();
  assert.equal(status(reloaded, 2), "alive");
  assert.equal(reloaded.players[1].ghostVoteUsed, false);
});

test("an old autoExecutionApplied entry does not rewrite a death that was set by hand", async (t) => {
  const modules = await loadFrontend(t);
  const players = Array.from({ length: 7 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, status: "alive" }));
  // Seat 3 was marked executed on day 1 by hand; day 2's votes later went to seat 3 too, and older
  // versions logged an entry for that even though seat 3 was already dead.
  players[2] = { id: "p3", seat: 3, status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } };
  modules.notes.importNotesBackup({
    schemaVersion: 2,
    games: [
      {
        id: "old-entry",
        playerCount: 7,
        phaseType: "night",
        phaseNumber: 3,
        players,
        dayRecords: [{ dayNumber: 2, nominations: [{ id: "n", nomineeSeat: "3", voterSeats: ["1", "2", "4", "5"] }], publicRecordSavedAt: "2026-01-02T00:00:00.000Z" }],
        autoExecutionApplied: [{ dayNumber: 2, seat: "3" }],
      },
    ],
  });
  const game = modules.state.notes.games[0];
  assert.equal(status(game, 3), "executed");
  assert.deepEqual(game.players[2].death, { phaseType: "day", phaseNumber: 1, cause: "execution" });
  assert.deepEqual(game.autoExecutionApplied, [{ dayNumber: 2, seat: "3", changedStatus: false }]);
});

test("the day panel keeps focus on the control in use and the page where it was", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = addNomination(modules, game);
  pickSeat(modules, 1, id, "nomineeSeat", 2);

  // Minimal DOM: the chip the user tapped is focused, the page is scrolled down.
  const focused = [];
  const chip = { dataset: { focusKey: `vote:${id}:3` }, focus: (options) => focused.push(options) };
  const other = { dataset: { focusKey: `vote:${id}:4` }, focus: () => focused.push("wrong") };
  global.document.activeElement = { dataset: { focusKey: `vote:${id}:3` } };
  modules.app.querySelectorAll = (selector) => (selector === "[data-focus-key]" ? [other, chip] : []);
  const scrolls = [];
  global.window.scrollX = 0;
  global.window.scrollY = 640;
  global.window.scrollTo = (x, y) => scrolls.push([x, y]);
  // (loadFrontend's own cleanup puts the real globals back.)

  vote(modules, 1, id, [3]);
  assert.deepEqual(focused, [{ preventScroll: true }]);
  assert.deepEqual(scrolls, [], "nothing to restore while the page stayed put");
  // The browser moved the page during the re-render: it goes back.
  global.window.scrollTo = (x, y) => scrolls.push([x, y]);
  const originalInner = Object.getOwnPropertyDescriptor(modules.app, "innerHTML");
  let value = modules.app.innerHTML;
  Object.defineProperty(modules.app, "innerHTML", {
    configurable: true,
    get: () => value,
    set: (next) => {
      value = next;
      global.window.scrollY = 0;
    },
  });
  vote(modules, 1, id, [4]);
  Object.defineProperty(modules.app, "innerHTML", originalInner);
  modules.app.innerHTML = value;
  assert.deepEqual(scrolls, [[0, 640]]);
});

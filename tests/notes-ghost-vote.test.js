const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// Dead votes in the nomination vote grid: dead seats are marked, and a dead player ticked as a voter has
// their 死人票 marked used automatically (and unmarked again when that vote goes).

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-ghost-vote-"));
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
    stateModule: await load("state.js"),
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

// The vote grid chip of `seat` in nomination `id`, as rendered (the nomination opened first).
function chip(modules, id, seat) {
  modules.state.notes.ui.nominationExpanded = { ...(modules.state.notes.ui.nominationExpanded || {}), [id]: true };
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  const at = html.indexOf(`data-focus-key="vote:${id}:${seat}"`);
  assert.ok(at > 0, `chip ${seat} of ${id} is rendered`);
  return html.slice(html.lastIndexOf("<label", at), html.indexOf("</label>", at));
}

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: a dead player's vote marks the ghost vote used, and taking it back unmarks it`, async (t) => {
    const modules = await loadFrontend(t);
    const game = openDayTwo(modules, mode);
    const id = nominate(modules, game, 2, 5, [1, 3]);
    assert.equal(player(game, 3).ghostVoteUsed, true);
    assert.equal(player(game, 3).ghostVoteSource, "auto");
    // A living voter is untouched.
    assert.equal(player(game, 1).ghostVoteUsed, false);

    vote(modules, 2, id, [3], false);
    assert.equal(player(game, 3).ghostVoteUsed, false);
    assert.equal(player(game, 3).ghostVoteSource, "");
  });
}

test("a ghost vote marked by hand stays when the dead vote is taken back", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  setPlayerField(modules, 3, "ghostVoteUsed", true);
  assert.equal(player(game, 3).ghostVoteSource, "manual");
  const id = nominate(modules, game, 2, 5, [3]);
  vote(modules, 2, id, [3], false);
  assert.equal(player(game, 3).ghostVoteUsed, true);
});

test("switching the ghost vote off by hand sticks until a new dead vote is ticked", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const first = nominate(modules, game, 2, 5, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  // The player page says the dead vote is not spent (the record may be wrong): the sync leaves it.
  setPlayerField(modules, 3, "ghostVoteUsed", false);
  assert.equal(player(game, 3).ghostVoteUsed, false);
  pickSeat(modules, 2, first, "nominatorSeat", 1);
  assert.equal(player(game, 3).ghostVoteUsed, false);

  // A dead vote ticked afterwards marks it again.
  nominate(modules, game, 2, 6, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  assert.equal(player(game, 3).ghostVoteSource, "auto");
});

test("a dead vote in another nomination keeps the mark", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const dayTwo = nominate(modules, game, 2, 5, [3]);
  game.phaseNumber = 3;
  const dayThree = nominate(modules, game, 3, 6, [3]);
  vote(modules, 2, dayTwo, [3], false);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  vote(modules, 3, dayThree, [3], false);
  assert.equal(player(game, 3).ghostVoteUsed, false);
});

test("deleting the nomination with the dead vote unmarks it", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const id = nominate(modules, game, 2, 5, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "2", nominationId: id }));
  assert.equal(game.dayRecords.find((record) => record.dayNumber === 2).nominations.length, 0);
  assert.equal(player(game, 3).ghostVoteUsed, false);
});

test("moving the death after the vote makes it a living vote again", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  game.phaseNumber = 3;
  nominate(modules, game, 2, 5, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  setPlayerField(modules, 3, "deathPhase", "night-3");
  assert.equal(player(game, 3).ghostVoteUsed, false);
  setPlayerField(modules, 3, "deathPhase", "night-2");
  assert.equal(player(game, 3).ghostVoteUsed, true);
  // With no phase the death may have come after the vote: no automatic mark.
  setPlayerField(modules, 3, "deathPhase", "");
  assert.equal(player(game, 3).ghostVoteUsed, false);
  assert.equal(player(game, 3).ghostVoteSource, "");
});

test("a dead player with no death phase shows dead in the grid but gets no automatic mark", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 2 });
  setPlayerField(modules, 4, "status", "night-dead");
  setPlayerField(modules, 4, "deathPhase", "");
  const id = nominate(modules, game, 2, 5, [4]);
  assert.equal(player(game, 4).ghostVoteUsed, false);
  const ticked = chip(modules, id, 4);
  assert.ok(ticked.includes("is-dead"));
  assert.ok(ticked.includes(">亡</small>"));
});

test("an unclear status keeps the ghost vote, marked by hand or automatically", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  setPlayerField(modules, 3, "ghostVoteUsed", true);
  setPlayerField(modules, 3, "status", "unclear");
  assert.equal(player(game, 3).ghostVoteUsed, true);
  nominate(modules, game, 2, 5, []);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  setPlayerField(modules, 3, "status", "night-dead");
  assert.equal(player(game, 3).ghostVoteUsed, true);
  assert.equal(player(game, 3).ghostVoteSource, "manual");

  // Seat 4: an automatic mark, through ? and back.
  setPlayerField(modules, 4, "status", "night-dead");
  setPlayerField(modules, 4, "deathPhase", "night-2");
  nominate(modules, game, 2, 6, [4]);
  assert.equal(player(game, 4).ghostVoteSource, "auto");
  setPlayerField(modules, 4, "status", "unclear");
  assert.equal(player(game, 4).ghostVoteUsed, true);
  setPlayerField(modules, 4, "status", "night-dead");
  assert.equal(player(game, 4).ghostVoteUsed, true);
  assert.equal(player(game, 4).ghostVoteSource, "auto");
});

test("the player executed that day votes that day as a living player", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  nominate(modules, game, 1, 2, [1, 3, 4, 5]);
  assert.equal(player(game, 2).status, "executed");
  const second = nominate(modules, game, 1, 6, [2]);
  assert.equal(player(game, 2).ghostVoteUsed, false);
  assert.ok(!chip(modules, second, 2).includes("is-dead"));

  // On day 2 the same kind of vote is a dead vote.
  game.phaseNumber = 2;
  nominate(modules, game, 2, 6, [2]);
  assert.equal(player(game, 2).ghostVoteUsed, true);
});

test("saves without the source field keep a ghost vote marked there as marked by hand", async (t) => {
  const modules = await loadFrontend(t);
  const game = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode: "player" });
  const saved = JSON.parse(JSON.stringify(game));
  Object.assign(saved, { phaseType: "day", phaseNumber: 2 });
  saved.players.forEach((item) => delete item.ghostVoteSource);
  // Seat 3: marked, with no dead vote in the records. Seat 4: a dead vote in the records, no mark.
  Object.assign(saved.players[2], {
    status: "night-dead",
    death: { phaseType: "night", phaseNumber: 1, cause: "night" },
    ghostVoteUsed: true,
  });
  Object.assign(saved.players[3], { status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } });
  // Seat 5: dead from before death phases were stored, with a vote: it may have been cast alive.
  Object.assign(saved.players[4], { status: "night-dead" });
  // Seat 6: status ? with a mark, kept as it is.
  Object.assign(saved.players[5], { status: "unclear", ghostVoteUsed: true });
  saved.dayRecords = [
    { dayNumber: 1, nominations: [{ id: "n0", nomineeSeat: "2", voterSeats: ["5"] }] },
    { dayNumber: 2, nominations: [{ id: "n1", nomineeSeat: "5", voterSeats: ["4", "5"] }] },
  ];
  modules.storage.set(modules.stateModule.notesStorageKey, JSON.stringify({ activeGameId: saved.id, games: [saved] }));
  modules.state.notes.loaded = false;
  modules.notes.ensureNotesState();
  const loaded = modules.notes.getActiveGame();
  assert.equal(loaded.id, saved.id);
  assert.equal(loaded.players[2].ghostVoteUsed, true);
  assert.equal(loaded.players[2].ghostVoteSource, "manual");
  assert.equal(loaded.players[3].ghostVoteUsed, true);
  assert.equal(loaded.players[3].ghostVoteSource, "auto");
  assert.equal(loaded.players[4].ghostVoteUsed, false);
  assert.equal(loaded.players[4].ghostVoteSource, "");
  assert.equal(loaded.players[5].ghostVoteUsed, true);
  assert.equal(loaded.players[5].ghostVoteSource, "manual");

  // Editing the day leaves the hand-set mark alone.
  modules.state.notes.ui.screen = "game";
  addNomination(modules, loaded, 2);
  assert.equal(loaded.players[2].ghostVoteUsed, true);
  assert.equal(loaded.players[4].ghostVoteUsed, false);
  assert.equal(loaded.players[5].ghostVoteUsed, true);
});

test("the vote grid marks dead seats and a dead vote spent elsewhere", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const first = nominate(modules, game, 2, 5, [3]);
  const second = nominate(modules, game, 2, 6, []);

  const living = chip(modules, second, 1);
  assert.ok(!living.includes("is-dead"));
  assert.ok(living.includes('aria-label="1号"'));

  const usedElsewhere = chip(modules, second, 3);
  assert.ok(usedElsewhere.includes("is-dead"));
  assert.ok(usedElsewhere.includes("is-ghost-used"));
  assert.ok(usedElsewhere.includes('aria-label="3号，已死亡，死人票已用"'));
  assert.ok(usedElsewhere.includes(">已用</small>"));
  assert.ok(!usedElsewhere.includes("disabled"));

  const castHere = chip(modules, first, 3);
  assert.ok(castHere.includes("is-dead"));
  assert.ok(castHere.includes("is-checked"));
  assert.ok(!castHere.includes("is-ghost-used"));
  assert.ok(castHere.includes('aria-label="3号，已死亡，死人票用在此提名"'));
  assert.ok(castHere.includes(">亡</small>"));

  // Dead with no recorded phase counts as dead.
  setPlayerField(modules, 4, "status", "night-dead");
  setPlayerField(modules, 4, "deathPhase", "");
  const unknownPhase = chip(modules, second, 4);
  assert.ok(unknownPhase.includes("is-dead"));
  assert.ok(unknownPhase.includes('aria-label="4号，已死亡"'));
});

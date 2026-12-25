const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// A dead player's dead vote recorded in more than one nomination: getDeadVoteConflicts lists it, and
// the vote grid, the nomination head (folded and open) and the day's 投票与处决 summary say so. Only a
// hint: vote counts, executions and the ghost vote mark are not changed.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-ghost-conflict-"));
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
    dayRecords: await load("notes/notes-day-records.js"),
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

function render(modules, expanded = {}) {
  modules.state.notes.ui.nominationExpanded = { ...expanded };
  modules.shell.renderNotesPage();
  return modules.app.innerHTML;
}

// The nomination card of `id`, folded or open.
function card(modules, id, expanded) {
  const html = render(modules, { [id]: expanded });
  const at = html.indexOf(`data-focus-key="nomination-toggle:${id}"`);
  assert.ok(at > 0, `card ${id} is rendered`);
  return html.slice(html.lastIndexOf("<article", at), html.indexOf("</article>", at));
}

// The chip of `seat` in nomination `id` (the card opened).
function chip(modules, id, seat) {
  const html = render(modules, { [id]: true });
  const at = html.indexOf(`data-focus-key="vote:${id}:${seat}"`);
  assert.ok(at > 0, `chip ${seat} of ${id} is rendered`);
  return html.slice(html.lastIndexOf("<label", at), html.indexOf("</label>", at));
}

// The day's 投票与处决 summary in the timeline.
function summary(modules, dayNumber) {
  const html = render(modules);
  const at = html.indexOf(`aria-label="第 ${dayNumber} 天投票与处决"`);
  assert.ok(at > 0, `day ${dayNumber} summary is rendered`);
  return html.slice(at, html.indexOf("</ul>", at));
}

function conflicts(modules, game) {
  return modules.dayRecords.getDeadVoteConflicts(game);
}

const CONFLICT_TAG = '<span class="notes-nomination-conflict-text">死人票冲突</span>';

test("the same dead player in two nominations of one day: the second vote is the conflict", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const first = nominate(modules, game, 2, 5, [1, 3]);
  const second = nominate(modules, game, 2, 6, [3]);

  assert.deepEqual(conflicts(modules, game), [
    {
      seat: "3",
      votes: [
        { dayNumber: 2, nominationId: first, nominationIndex: 0, extra: false },
        { dayNumber: 2, nominationId: second, nominationIndex: 1, extra: true },
      ],
    },
  ]);
  const found = modules.dayRecords.findDeadVoteConflict(conflicts(modules, game), 3, second);
  assert.equal(found.vote.extra, true);
  assert.equal(found.first.nominationId, first);
  assert.equal(modules.dayRecords.findDeadVoteConflict(conflicts(modules, game), 1, first), null);

  // The repeated vote: badge 重复, an aria-label saying where the dead vote went, still clickable.
  const repeated = chip(modules, second, 3);
  assert.ok(repeated.includes("is-ghost-conflict"));
  assert.ok(repeated.includes(">重复</small>"));
  assert.ok(repeated.includes('aria-label="3号，已死亡，死人票已在第 2 天提名 1 用过，此票重复"'));
  assert.ok(!repeated.includes("disabled"));
  // The first one keeps 亡 and says another followed.
  const original = chip(modules, first, 3);
  assert.ok(!original.includes("is-ghost-conflict"));
  assert.ok(original.includes(">亡</small>"));
  assert.ok(original.includes('aria-label="3号，已死亡，死人票用在此提名，之后又记了 1 次"'));
  // A living voter is untouched.
  assert.ok(chip(modules, first, 1).includes('aria-label="1号"'));

  // Both cards say so, folded and open; the open one explains next to the grid.
  [first, second].forEach((id) => {
    assert.ok(card(modules, id, false).includes(CONFLICT_TAG), `folded ${id}`);
    assert.ok(card(modules, id, true).includes(CONFLICT_TAG), `open ${id}`);
  });
  assert.ok(card(modules, second, true).includes("<strong>死人票冲突：</strong>3号的死人票已在第 2 天提名 1 用过"));
  assert.ok(card(modules, first, true).includes("<strong>死人票冲突：</strong>3号的死人票之后又记在第 2 天提名 2"));

  // The day's summary has one more line.
  assert.ok(
    summary(modules, 2).includes(
      '<li class="timeline-day-conflict"><strong>死人票冲突：</strong>3号记了 2 张死人票（第 2 天提名 1、第 2 天提名 2）</li>',
    ),
  );

  // Only a hint: counts, the ghost vote mark and the execution stay as they were.
  const record = game.dayRecords.find((item) => item.dayNumber === 2);
  const statuses = modules.dayRecords.getNominationVoteStatuses(game, record);
  assert.equal(statuses.get(first).votes, 2);
  assert.equal(statuses.get(second).votes, 1);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  assert.equal(player(game, 3).ghostVoteSource, "auto");

  // Taking the second vote back clears every hint.
  vote(modules, 2, second, [3], false);
  assert.deepEqual(conflicts(modules, game), []);
  assert.ok(!card(modules, first, false).includes(CONFLICT_TAG));
  assert.ok(!card(modules, first, true).includes("notes-nomination-conflict-note"));
  assert.ok(!chip(modules, second, 3).includes("is-ghost-conflict"));
  assert.ok(!summary(modules, 2).includes("timeline-day-conflict"));
});

test("dead votes on two days: the later day's vote is the conflict and both days' summaries say so", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const dayTwo = nominate(modules, game, 2, 5, [3]);
  game.phaseNumber = 3;
  const dayThree = nominate(modules, game, 3, 6, [3]);

  const [conflict] = conflicts(modules, game);
  assert.deepEqual(
    conflict.votes.map((item) => [item.dayNumber, item.nominationId, item.extra]),
    [
      [2, dayTwo, false],
      [3, dayThree, true],
    ],
  );
  assert.ok(chip(modules, dayThree, 3).includes('aria-label="3号，已死亡，死人票已在第 2 天提名 1 用过，此票重复"'));
  assert.ok(card(modules, dayThree, false).includes(CONFLICT_TAG));
  assert.ok(card(modules, dayThree, true).includes("3号的死人票已在第 2 天提名 1 用过"));
  const line = "3号记了 2 张死人票（第 2 天提名 1、第 3 天提名 1）";
  assert.ok(summary(modules, 2).includes(line));
  assert.ok(summary(modules, 3).includes(line));

  // Deleting the earlier one makes the later one the only dead vote.
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "2", nominationId: dayTwo }));
  assert.deepEqual(conflicts(modules, game), []);
  assert.ok(!card(modules, dayThree, false).includes(CONFLICT_TAG));
});

test("the order is by day, then by nomination order on the day, not by when it was ticked", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  game.phaseNumber = 3;
  const later = nominate(modules, game, 3, 6, [3]);
  const firstOfDay = nominate(modules, game, 2, 5, []);
  const secondOfDay = nominate(modules, game, 2, 6, [3]);
  vote(modules, 2, firstOfDay, [3]);
  assert.deepEqual(
    conflicts(modules, game)[0].votes.map((item) => [item.nominationId, item.extra]),
    [
      [firstOfDay, false],
      [secondOfDay, true],
      [later, true],
    ],
  );
});

test("a single dead vote, and a living vote plus one dead vote, are no conflict", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  // Seat 3 votes alive on day 1, dies on night 2, and votes once dead on day 2.
  nominate(modules, game, 1, 5, [3]);
  game.phaseNumber = 2;
  setPlayerField(modules, 3, "status", "night-dead");
  setPlayerField(modules, 3, "deathPhase", "night-2");
  const dead = nominate(modules, game, 2, 6, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  assert.deepEqual(conflicts(modules, game), []);
  assert.ok(!card(modules, dead, false).includes(CONFLICT_TAG));
  assert.ok(!summary(modules, 1).includes("timeline-day-conflict"));
  assert.ok(chip(modules, dead, 3).includes('aria-label="3号，已死亡，死人票用在此提名"'));
  assert.ok(!summary(modules, 2).includes("timeline-day-conflict"));
});

test("votes of the player executed that day, cast that day, are living votes", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  nominate(modules, game, 1, 2, [1, 3, 4, 5]);
  assert.equal(player(game, 2).status, "executed");
  nominate(modules, game, 1, 6, [2]);
  const third = nominate(modules, game, 1, 7, [2]);
  assert.deepEqual(conflicts(modules, game), []);
  assert.ok(!card(modules, third, false).includes(CONFLICT_TAG));

  // One dead vote on day 2 is still no conflict; a second one is.
  game.phaseNumber = 2;
  nominate(modules, game, 2, 6, [2]);
  assert.deepEqual(conflicts(modules, game), []);
  nominate(modules, game, 2, 7, [2]);
  assert.equal(conflicts(modules, game)[0].votes.length, 2);
});

test("a death with no phase is not counted: it may have come after the votes", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 2 });
  setPlayerField(modules, 4, "status", "night-dead");
  setPlayerField(modules, 4, "deathPhase", "");
  nominate(modules, game, 2, 5, [4]);
  const second = nominate(modules, game, 2, 6, [4]);
  assert.deepEqual(conflicts(modules, game), []);
  assert.ok(!card(modules, second, false).includes(CONFLICT_TAG));
  assert.ok(!chip(modules, second, 4).includes("is-ghost-conflict"));
});

test("switching the ghost vote off by hand does not hide a conflict", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  nominate(modules, game, 2, 5, [3]);
  const second = nominate(modules, game, 2, 6, [3]);
  setPlayerField(modules, 3, "ghostVoteUsed", false);
  assert.equal(player(game, 3).ghostVoteUsed, false);
  assert.equal(conflicts(modules, game).length, 1);
  assert.ok(chip(modules, second, 3).includes(">重复</small>"));
  assert.ok(card(modules, second, false).includes(CONFLICT_TAG));
});

test("a nomination still waiting for its nominee shows the conflict in its head", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  nominate(modules, game, 2, 5, [3]);
  const pending = addNomination(modules, game, 2);
  vote(modules, 2, pending, [3]);
  const html = render(modules);
  const at = html.indexOf(`data-focus-key="vote:${pending}:3"`);
  const article = html.slice(html.lastIndexOf("<article", at), html.indexOf("</article>", at));
  assert.ok(article.includes("待选被提名人"));
  assert.ok(article.includes(CONFLICT_TAG));
  assert.ok(article.includes("3号的死人票已在第 2 天提名 1 用过"));
});


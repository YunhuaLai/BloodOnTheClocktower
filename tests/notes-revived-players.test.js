// 死后又复活的玩家：以前那一天的处决或流放记录还在，但不能再把他标死（notes-day-records.js 的 syncAutoExecutionStatuses）；
// 他死着的那几天照旧不算他活着，推理也一样（notes-replay.js 的 wasDeadOnDay）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-revived-"));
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
  const app = { innerHTML: "", querySelectorAll: () => [] };
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? app : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    merge: await load("notes/notes-cloud-merge.js"),
    shell: await load("notes/notes-shell.js"),
    game: await load("notes/notes-game-actions.js"),
    players: await load("notes/notes-player-actions.js"),
    days: await load("notes/notes-day-records.js"),
    replay: await load("notes/notes-replay.js"),
    deduction: await load("deduction/day-records.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    await removeTempDirectory(directory);
  });
  modules.state.roles = [{ id: "r-thief", name: "测试窃贼", englishName: "Test Thief", type: "traveller" }];
  modules.notes.ensureNotesState();
  return modules;
}

// 7 residents and `travellers` travellers (seats 8, 9 ...) on day 1, driven through the page's own actions.
async function openTable(t, { mode = "player", travellers = 0 } = {}) {
  const modules = await loadFrontend(t);
  const { notes, state } = modules;
  const created = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  Object.assign(created, { mode, phaseType: "day", phaseNumber: 1 });
  state.notes.games = [created];
  for (let index = 0; index < travellers; index += 1) modules.game.seatTraveller(created, state.roles[0], { joinedDay: 1 });
  state.notes.activeGameId = created.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "timeline";
  modules.shell.renderNotesPage();

  const table = {
    ...modules,
    current: () => notes.getActiveGame(),
    player: (seat) => table.current().players.find((item) => item.seat === seat),
    /** What the seat's status and death say: "alive", "executed day 1", "night-dead night 2" ... */
    state: (seat) => {
      const { status, death } = table.player(seat);
      return [status, death?.phaseType, death?.phaseNumber].filter(Boolean).join(" ");
    },
    day: (number) => modules.game.setGamePhase(table.current(), "day", number),
    night: (number) => modules.game.setGamePhase(table.current(), "night", number),
    nominate: (day, nominee, voters = []) => {
      modules.game.addNominationRecord(day, { nominatorSeat: "1", nomineeSeat: String(nominee), voterSeats: voters.map(String) });
      return table.current().dayRecords.find((item) => item.dayNumber === day).nominations.at(-1).id;
    },
    vote: (day, id, seat, checked = true) => modules.game.updateNominationVoter(day, id, seat, checked),
    set: (seat, field, value) => {
      modules.players.updatePlayerField(table.player(seat).id, field, value);
      modules.players.persistPlayerDraft(table.player(seat).id);
    },
    /** Taps the status chip until it says `status`. */
    cycleTo: (seat, status) => {
      for (let taps = 0; table.player(seat).status !== status; taps += 1) {
        assert.ok(taps < 6);
        modules.players.cyclePlayerFieldValue(table.player(seat).id, "status");
        modules.players.persistPlayerDraft(table.player(seat).id);
      }
    },
    reload: () => {
      notes.saveNotesState({ immediate: true });
      state.notes.loaded = false;
      notes.ensureNotesState();
    },
    digest: () => modules.merge.getGameDigest(table.current()),
    /** The deduction's input, of now or of an earlier phase. */
    input: (options) => modules.replay.buildDeductionInput(table.current(), options),
    /** Day by day: [alive, executed, died by it] on the notes page, and the same worked out from the deduction's input. */
    bothSides: (...days) => [[modules.days, table.current(), modules.days.getDayRecord], [modules.deduction, table.input(), modules.deduction.findDayRecord]]
      .map(([rules, game, find]) => days.map((day) =>
        [rules.getDayAliveCount(game, day, find(game, day)), rules.getDayExecutionSeat(game, day), rules.getDayExecutionDeathSeat(game, day)])),
  };
  return table;
}

const FOUR = [1, 3, 4, 5];

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: executed on day 1 and back at night, a nomination or a vote on day 2 leaves them alive`, async (t) => {
    const table = await openTable(t, { mode });
    table.nominate(1, 2, FOUR);
    assert.equal(table.state(2), "executed day 1");
    table.night(2);
    table.set(2, "status", "alive");
    table.day(2);
    const id = table.nominate(2, 6);
    assert.equal(table.state(2), "alive", "a nomination");
    table.vote(2, id, 1);
    table.vote(2, id, 2);
    assert.equal(table.state(2), "alive", "votes");
    assert.equal(table.player(2).ghostVoteUsed, false, "a living player's vote is no dead vote");
    assert.equal(table.days.getDayExecutionSeat(table.current(), 1), 2, "day 1 still says who was executed");
    assert.equal(table.days.countAliveForDay(table.current(), 2), 7);
  });

  test(`${mode}: a traveller exiled on day 1 and back at night stays alive too`, async (t) => {
    const table = await openTable(t, { mode, travellers: 1 });
    table.nominate(1, 8, FOUR);
    assert.equal(table.player(8).death.cause, "exile");
    table.night(2);
    table.set(8, "status", "alive");
    table.day(2);
    const id = table.nominate(2, 6);
    table.vote(2, id, 1);
    assert.equal(table.state(8), "alive");
  });
}

test("brought back by tapping the status chip round to 存", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.cycleTo(2, "alive");
  table.day(2);
  table.nominate(2, 6);
  assert.equal(table.state(2), "alive");
});

test("brought back in the storyteller's grimoire while the night guide is in use", async (t) => {
  const roles = ["r007", "r005", "r017", "r019", "r021", "r031"].map(readRole);
  const page = await openMarks(t, {
    roles,
    seats: { 1: roles[0].name, 2: roles[1].name, 3: roles[2].name, 4: roles[3].name, 5: roles[4].name, 6: roles[5].name, 7: roles[0].name },
  });
  const days = await page.load("notes/notes-day-records.js");
  const { addNominationRecord } = await page.load("notes/notes-game-actions.js");
  await toDay(page);
  addNominationRecord(2, { nominatorSeat: "1", nomineeSeat: "2", voterSeats: FOUR.map(String) });
  assert.equal(page.status(2), "executed");
  await toNight(page, 3);
  // 教授: his choice is written down in the guide, the grimoire is changed by hand.
  page.choose("教授", 2);
  await byHand(page, 2, "status", "alive");
  await toDay(page);
  addNominationRecord(3, { nominatorSeat: "1", nomineeSeat: "4" });
  assert.equal(page.status(2), "alive");
  assert.equal(days.getDayExecutionSeat(page.current(), 2), 2);
});

test("a reload leaves them alive, and the game does not look edited for it", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  // Loading fills in the traveller's claim history: once before, so that only the revival is compared.
  table.reload();
  table.nominate(1, 3, [1, 2, 4, 5]);
  table.night(2);
  table.day(2);
  table.nominate(2, 2, FOUR);
  table.nominate(2, 8, FOUR);
  table.night(3);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  const digest = table.digest();
  table.reload();
  assert.deepEqual([table.state(2), table.state(3), table.state(8)], ["alive", "executed day 1", "alive"]);
  assert.equal(table.digest(), digest, "the same content for the cloud sync");
  table.day(3);
  table.nominate(3, 6);
  table.reload();
  assert.deepEqual([table.state(2), table.state(3), table.state(8)], ["alive", "executed day 1", "alive"]);
});

test("correcting the votes of the day they were executed does not kill them again", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const execution = table.nominate(1, 2, FOUR);
  const exile = table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(2);
  // One vote off and another one on: in between, day 1 executes and exiles nobody.
  for (const id of [execution, exile]) {
    table.vote(1, id, 5, false);
    table.vote(1, id, 6);
  }
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
  table.reload();
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
});

test("looking back at day 1 and correcting its votes there does not kill them again", async (t) => {
  const table = await openTable(t);
  const id = table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.day(1);
  assert.deepEqual([table.current().phaseType, table.current().phaseNumber], ["day", 1]);
  table.vote(1, id, 6);
  assert.equal(table.state(2), "alive");
  table.reload();
  assert.equal(table.state(2), "alive");
});

// Night 2 begun by mistake, then 「上一阶段」: set alive now, nothing tells it from somebody brought back on night 2.
test("set alive back on day 1 after a night begun by mistake: they stay alive until marked executed by hand", async (t) => {
  const table = await openTable(t);
  const id = table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(1);
  table.set(2, "status", "alive");
  table.vote(1, id, 6);
  assert.equal(table.state(2), "alive");
  table.set(2, "status", "executed");
  assert.equal(table.state(2), "executed day 1");
  table.vote(1, id, 6, false);
  assert.equal(table.state(2), "executed day 1");
  table.vote(1, id, 5, false);
  assert.equal(table.state(2), "alive", "the votes decide again");
});

test("back in the daytime and executed on that same day: the later day stands at the next edit", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  table.set(2, "status", "alive");
  table.nominate(2, 2, FOUR);
  assert.equal(table.state(2), "executed day 2");
  table.nominate(2, 6);
  table.reload();
  assert.equal(table.state(2), "executed day 2");
});

test("said to be dead after all, by hand and since day 1: the votes of day 1 decide again", async (t) => {
  const table = await openTable(t);
  const id = table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.day(2);
  table.set(2, "status", "executed");
  table.set(2, "deathPhase", "day-1");
  table.nominate(2, 6);
  assert.equal(table.state(2), "executed day 1");
  table.vote(1, id, 5, false);
  assert.equal(table.state(2), "alive");
});

test("a second execution or exile counts, and taking it back leaves them alive", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, FOUR);
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(2);
  const execution = table.nominate(2, 2, FOUR);
  const exile = table.nominate(2, 8, FOUR);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 2", "night-dead day 2"]);
  assert.equal(table.player(8).death.cause, "exile");

  // The next edit works everything out again.
  table.nominate(2, 6);
  table.reload();
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 2", "night-dead day 2"]);

  table.vote(2, execution, 5, false);
  table.vote(2, exile, 5, false);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
  table.vote(2, execution, 5);
  table.vote(2, exile, 5);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 2", "night-dead day 2"]);

  // Back once more, on night 3.
  table.night(3);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(3);
  table.nominate(3, 6);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
});

test("a second death set by hand is not turned back into the first one", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, FOUR);
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(2);
  table.nominate(2, 6);
  table.night(3);
  table.day(3);
  table.set(2, "status", "executed");
  table.set(8, "deathCause", "exile");
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 3", "night-dead day 3"]);
  table.nominate(3, 6);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 3", "night-dead day 3"]);
  table.set(2, "status", "unclear");
  table.nominate(3, 7);
  assert.equal(table.player(2).status, "unclear");
});

for (const isSameDay of [true, false]) {
  test(`nor after they were set alive ${isSameDay ? "on the day itself" : "at night and changed seats since"}`, async (t) => {
    const table = await openTable(t, { travellers: 2 });
    table.nominate(1, 2, [...FOUR, 6]);
    table.nominate(1, 8, [...FOUR, 6]);
    assert.deepEqual([table.state(2), table.state(8)], ["executed day 1", "night-dead day 1"]);
    if (!isSameDay) table.night(2);
    table.set(2, "status", "alive");
    table.set(8, "status", "alive");
    table.night(2);
    let [resident, traveller, night] = [2, 8, 2];
    if (!isSameDay) {
      table.night(3);
      table.game.swapSeats(table.current(), 2, 5);
      table.game.swapSeats(table.current(), 8, 9);
      [resident, traveller, night] = [5, 9, 3];
    }
    table.set(resident, "status", "executed");
    table.set(traveller, "deathCause", "exile");
    for (const seat of [resident, traveller]) table.set(seat, "deathPhase", `night-${night}`);
    const expected = [`executed night ${night}`, `night-dead night ${night}`];
    assert.deepEqual([table.state(resident), table.state(traveller)], expected);
    table.nominate(1, 7);
    assert.deepEqual([table.state(resident), table.state(traveller)], expected);
  });
}

test("the days they were dead keep their threshold: whoever was executed then stays executed", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  // Six alive: three votes are enough.
  table.nominate(2, 3, [1, 4, 5]);
  assert.equal(table.state(3), "executed day 2");
  table.night(3);
  table.set(2, "status", "alive");
  table.day(3);
  table.nominate(3, 6);
  assert.deepEqual([table.state(2), table.state(3)], ["alive", "executed day 2"]);
  assert.deepEqual([1, 2, 3].map((day) => table.days.countAliveForDay(table.current(), day)), [7, 6, 6]);
  table.reload();
  assert.deepEqual([table.state(2), table.state(3)], ["alive", "executed day 2"]);
});

test("a vote for a player who was already dead does not kill them once they are back", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  table.night(3);
  table.set(2, "status", "alive");
  table.day(3);
  // Day 2 is written down late: its votes went to the dead.
  table.nominate(2, 2, FOUR);
  assert.equal(table.state(2), "alive");
  table.nominate(3, 6);
  assert.equal(table.state(2), "alive");
});

// Day 2 executes seat 6 with three votes: enough as long as seat 2, executed on day 1, is dead on that day.
async function openTwoExecutions(t) {
  const table = await openTable(t);
  const first = table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  table.nominate(2, 6, [1, 4, 5]);
  assert.deepEqual([table.state(2), table.state(6)], ["executed day 1", "executed day 2"]);
  table.night(3);
  table.alive = (day) => table.days.countAliveForDay(table.current(), day);
  return { ...table, first };
}

const CORRECTIONS = {
  "a vote taken off": (table) => table.vote(1, table.first, 5, false),
  "the nomination deleted": (table) => table.game.deleteNominationRecord(1, table.first),
  "another nominee": (table) => table.game.updateNominationRecordField(1, table.first, "nomineeSeat", "3"),
  "nobody executed, set by hand": (table) => table.game.updateDayExecutionOverride(1, "none"),
  "处决未死": (table) => table.game.updateDayExecutedSurvived(1, true),
};
for (const [name, correct] of Object.entries(CORRECTIONS)) {
  test(`an execution noted by mistake (${name}): it does not matter whether the status or the record is put right first`, async (t) => {
    for (const isStatusFirst of [true, false]) {
      const table = await openTwoExecutions(t);
      if (isStatusFirst) table.set(2, "status", "alive");
      correct(table);
      if (!isStatusFirst) table.set(2, "status", "alive");
      const third = name === "another nominee" ? "executed day 1" : "alive";
      const expected = name === "another nominee" ? [6, "executed day 2"] : [7, "alive"];
      assert.deepEqual([table.state(2), table.state(3)], ["alive", third]);
      assert.deepEqual([table.alive(2), table.state(6)], expected, `status first: ${isStatusFirst}`);
      table.reload();
      assert.deepEqual([table.alive(2), table.state(2), table.state(6)], [expected[0], "alive", expected[1]], "after a reload");
    }
  });
}

test("an exile noted by mistake is no death on the days after it either", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const exile = table.nominate(1, 8, FOUR);
  table.night(2);
  table.day(2);
  table.night(3);
  table.set(8, "status", "alive");
  assert.equal(table.days.countAliveForDay(table.current(), 2), 7, "back since, but dead on that day");
  table.vote(1, exile, 5, false);
  assert.equal(table.days.countAliveForDay(table.current(), 2), 8);
});

test("a later death that is moved to another night does not count on the days before it", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.day(2);
  table.night(3);
  table.set(2, "status", "night-dead");
  table.day(3);
  assert.equal(table.days.countAliveForDay(table.current(), 3), 6);
  table.night(4);
  table.set(2, "deathPhase", "night-4");
  table.nominate(3, 6);
  assert.deepEqual([2, 3].map((day) => table.days.countAliveForDay(table.current(), day)), [7, 7]);
});

test("a second execution taken back later is no death on the days after it", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.day(2);
  const second = table.nominate(2, 2, FOUR);
  table.night(3);
  table.day(3);
  table.nominate(3, 6, [1, 4, 5]);
  assert.deepEqual([table.state(2), table.state(6)], ["executed day 2", "executed day 3"]);
  table.night(4);
  table.vote(2, second, 5, false);
  assert.deepEqual([table.state(2), table.state(6)], ["alive", "alive"]);
  assert.equal(table.days.countAliveForDay(table.current(), 3), 7);
});

test("changing seats takes the record along", async (t) => {
  const table = await openTable(t, { travellers: 2 });
  table.nominate(1, 2, [1, 3, 4, 5, 6]);
  table.nominate(1, 9, [1, 3, 4, 5, 6]);
  table.night(2);
  table.set(2, "status", "alive");
  table.set(9, "status", "alive");
  const ids = [table.player(2).id, table.player(9).id];
  table.game.swapSeats(table.current(), 2, 5);
  table.day(2);
  table.nominate(2, 6);
  assert.deepEqual([table.player(5).id, table.state(5), table.state(2)], [ids[0], "alive", "alive"]);
  table.game.removeTravellerFromGame(table.player(8).id);
  assert.deepEqual([table.player(8).id, table.state(8)], [ids[1], "alive"]);
});

// Back and executed on that same day: only the later entry tells that they came back, also while the days in
// between are being worked out again.
test("back in the daytime and executed again: a day in between keeps its threshold when somebody else comes back", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  // Six alive: three votes are just enough.
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.day(3);
  table.set(2, "status", "alive");
  table.nominate(3, 2, FOUR);
  table.night(4);
  table.set(7, "status", "night-dead");
  table.day(4);
  // Four alive: two votes are just enough.
  table.nominate(4, 6, [1, 4]);
  assert.deepEqual([2, 3, 6].map(table.state), ["executed day 3", "executed day 2", "executed day 4"]);
  table.night(5);
  table.set(3, "status", "alive");
  table.nominate(4, 5);
  assert.deepEqual([2, 3, 6].map(table.state), ["executed day 3", "alive", "executed day 4"]);
  table.reload();
  assert.deepEqual([2, 3, 6].map(table.state), ["executed day 3", "alive", "executed day 4"]);
});

test("a traveller back in the daytime and exiled again: a day in between keeps its threshold", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(7, "status", "night-dead");
  table.day(2);
  // Six alive: three votes are just enough.
  table.nominate(2, 6, [1, 4, 5]);
  assert.deepEqual([8, 6].map(table.state), ["night-dead day 1", "executed day 2"]);
  table.night(3);
  table.day(3);
  table.set(8, "status", "alive");
  table.nominate(3, 8, FOUR);
  assert.deepEqual([8, 6].map(table.state), ["night-dead day 3", "executed day 2"]);
  table.nominate(3, 5);
  table.reload();
  assert.deepEqual([8, 6].map(table.state), ["night-dead day 3", "executed day 2"]);
});

test("changing seats leaves the thresholds of the days they were dead", async (t) => {
  const table = await openTwoExecutions(t);
  table.set(2, "status", "alive");
  const [back, executed] = [table.player(2).id, table.player(6).id];
  table.game.swapSeats(table.current(), 2, 5);
  table.game.swapSeats(table.current(), 1, 6);
  assert.deepEqual([table.player(5).id, table.player(1).id], [back, executed]);
  assert.deepEqual([table.alive(2), table.state(5), table.state(1)], [6, "alive", "executed day 2"]);
});

test("one step of undo and redo goes over the revival", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.notes.saveNotesState({ immediate: true });
  table.set(2, "status", "alive");
  table.notes.saveNotesState({ immediate: true });
  table.day(2);
  table.notes.saveNotesState({ immediate: true });
  const id = table.nominate(2, 6);
  table.game.deleteNominationRecord(2, id);
  assert.equal(table.state(2), "alive");
  table.game.undoNominationDelete(2);
  assert.equal(table.state(2), "alive");
  while (table.state(2) === "alive") assert.ok(table.game.moveHistory(table.current(), "undo"));
  assert.equal(table.state(2), "executed day 1");
  table.game.moveHistory(table.current(), "redo");
  assert.equal(table.state(2), "alive");
});

// 用户 2026-12-25 确认的规则：当天就改回存活、当天没有再动记录的，入夜以后算复活。
test("set alive on the day itself and left at that: from dusk on it counts as coming back", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, FOUR);
  table.nominate(1, 8, FOUR);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.night(2);
  table.reload();
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
  table.day(2);
  table.nominate(2, 6);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
});

test("back twice, or written down by hand: the records of both days stay over, however often it is worked out", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, FOUR);
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(2);
  table.game.updateDayExecutionOverride(2, "2");
  table.nominate(2, 8, FOUR);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 2", "night-dead day 2"]);
  table.night(3);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(3);
  table.nominate(3, 6);
  const applied = () => JSON.stringify([table.current().autoExecutionApplied, table.current().autoExileApplied]);
  const before = applied();
  assert.deepEqual(JSON.parse(before).map((entries) => entries.map((entry) => [entry.dayNumber, entry.seat])), [[[1, "2"], [2, "2"]], [[1, "8"], [2, "8"]]]);
  table.days.syncAutoExecutionStatuses(table.current());
  table.reload();
  assert.equal(applied(), before);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
});

// Deaths set by hand: at night, or by an ability. Whoever is set alive again after a day on which they were dead has come
// back; a death that was marked by mistake looks exactly the same, and its days get their alive count by hand.

const counts = (table, ...days) => days.map((day) => table.days.countAliveForDay(table.current(), day));

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: killed at night and back on night 3, whoever was executed on day 2 stays executed`, async (t) => {
    const table = await openTable(t, { mode });
    table.night(2);
    table.set(2, "status", "night-dead");
    table.day(2);
    // Six alive: three votes are enough.
    table.nominate(2, 3, [1, 4, 5]);
    table.night(3);
    table.set(2, "status", "alive");
    const digest = table.digest();
    table.reload();
    assert.equal(table.digest(), digest, "the same content for the cloud sync");
    table.day(3);
    table.nominate(3, 6);
    assert.deepEqual([table.state(2), table.state(3)], ["alive", "executed day 2"]);
    table.reload();
    assert.deepEqual([table.state(2), table.state(3)], ["alive", "executed day 2"]);
    assert.deepEqual(counts(table, 1, 2, 3), [7, 6, 6]);
    const [page, deduction] = table.bothSides(2, 3);
    assert.deepEqual(page, [[6, 3, 3], [6, 0, 0]]);
    assert.deepEqual(deduction, page);
  });
}

test("the same for a death by day, an execution set by hand and a death without a phase", async (t) => {
  const table = await openTable(t);
  table.set(5, "deathCause", "day");
  table.set(6, "status", "executed");
  table.set(7, "status", "night-dead");
  table.set(7, "deathPhase", "");
  assert.deepEqual([5, 6, 7].map(table.state), ["night-dead day 1", "executed day 1", "night-dead"]);
  table.night(2);
  table.day(2);
  // Four alive: two votes are enough.
  table.nominate(2, 3, [1, 4]);
  assert.deepEqual([counts(table, 2), table.state(3)], [[4], "executed day 2"]);
  table.night(3);
  for (const seat of [5, 6, 7]) table.set(seat, "status", "alive");
  table.day(3);
  table.nominate(3, 1);
  assert.deepEqual([counts(table, 2, 3), table.state(3)], [[4, 6], "executed day 2"]);
});

test("killed at night, back, and dead again: dead on the days of the first death, alive in between", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.set(2, "status", "alive");
  table.day(3);
  table.nominate(3, 6);
  table.night(4);
  table.set(2, "status", "night-dead");
  table.day(4);
  table.nominate(4, 6);
  assert.deepEqual([table.state(2), table.state(3)], ["night-dead night 4", "executed day 2"]);
  assert.deepEqual(counts(table, 1, 2, 3, 4), [7, 6, 6, 5]);
  const [page, deduction] = table.bothSides(2, 3, 4);
  assert.deepEqual(deduction, page);
});

test("back and executed on the same day: they were still dead on the days before it, also some phases later", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.day(3);
  table.set(2, "status", "alive");
  table.nominate(3, 2, FOUR);
  const days = [[6, 3, 3], [6, 2, 2]];
  for (const go of [() => {}, () => table.night(4), () => table.day(4)]) {
    go();
    assert.deepEqual(table.bothSides(2, 3), [days, days]);
    assert.deepEqual([table.state(2), table.state(3)], ["executed day 3", "executed day 2"]);
  }
});

for (const cause of ["night", "day", "unknown"]) {
  test(`back and executed on the same day, then the cause of death set to ${cause}: they were still dead on the days before`, async (t) => {
    const table = await openTable(t);
    table.nominate(1, 2, FOUR);
    table.night(2);
    table.day(2);
    table.nominate(2, 3, [1, 4, 5]);
    table.night(3);
    table.day(3);
    table.set(2, "status", "alive");
    table.nominate(3, 2, FOUR);
    table.night(4);
    table.set(2, "deathCause", cause);
    for (const edit of [() => {}, () => table.nominate(3, 5), () => table.nominate(3, 6), () => table.reload()]) {
      edit();
      assert.deepEqual(table.bothSides(1, 2), [[[7, 2, 2], [6, 3, 3]], [[7, 2, 2], [6, 3, 3]]]);
      assert.equal(table.state(3), "executed day 2");
    }
  });
}

test("a night death that was moved to a later night before they came back: the days before it had them alive", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.day(3);
  table.set(2, "deathPhase", "night-3");
  table.nominate(3, 6);
  assert.deepEqual([counts(table, 2, 3), table.state(3)], [[7, 6], "alive"]);
  table.night(4);
  table.set(2, "status", "alive");
  table.nominate(3, 7);
  assert.deepEqual([counts(table, 2, 3), table.state(3)], [[7, 6], "alive"]);
});

test("a death written down late counts on its days, also once they are back", async (t) => {
  for (const isByVotes of [false, true]) {
    const table = await openTable(t);
    table.night(2);
    table.day(2);
    table.nominate(2, 3, [1, 4, 5]);
    assert.equal(table.state(3), "alive", "four votes needed");
    // The snapshot of day 2 has seat 2 alive.
    table.night(3);
    if (isByVotes) {
      table.nominate(1, 2, FOUR);
    } else {
      table.set(2, "status", "night-dead");
      table.set(2, "deathPhase", "night-2");
    }
    table.day(3);
    table.nominate(3, 6);
    assert.deepEqual([counts(table, 1, 2, 3), table.state(3)], [[7, 6, 5], "executed day 2"], `by votes: ${isByVotes}`);
    table.night(4);
    table.set(2, "status", "alive");
    table.nominate(3, 7);
    assert.deepEqual([counts(table, 1, 2, 3), table.state(3)], [[7, 6, 5], "executed day 2"], `by votes: ${isByVotes}`);
    const [page, deduction] = table.bothSides(1, 2, 3);
    assert.deepEqual(deduction, page);
  }
});

test("a second death set by hand is no work of the votes: only the first one goes with them", async (t) => {
  const table = await openTable(t);
  const id = table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.day(2);
  table.night(3);
  table.day(3);
  table.set(2, "status", "executed");
  assert.equal(table.state(2), "executed day 3");
  table.night(4);
  table.day(4);
  table.nominate(4, 6);
  table.night(5);
  table.set(2, "status", "alive");
  assert.deepEqual(counts(table, 1, 2, 3, 4), [7, 7, 7, 6]);
  table.vote(1, id, 5, false);
  assert.deepEqual([counts(table, 1, 2, 3, 4), table.state(2)], [[7, 7, 7, 6], "alive"]);
});

test("the votes of a day they were dead on do not kill them once they are back", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 2, FOUR);
  assert.equal(table.state(2), "night-dead night 2");
  table.night(3);
  table.set(2, "status", "alive");
  table.day(3);
  table.nominate(3, 6);
  assert.equal(table.state(2), "alive");
  assert.equal(table.days.getDayExecutionDeathSeat(table.current(), 2), 0, "they were dead already");
});

test("working the votes out again is no revival: whoever they killed stays dead at every further edit", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 2, FOUR);
  table.night(3);
  // 「?」 says nothing about a revival: the votes of day 2 decide.
  table.cycleTo(2, "unclear");
  table.nominate(2, 6);
  assert.equal(table.state(2), "executed day 2");
  const digest = table.digest();
  for (let edits = 0; edits < 2; edits += 1) {
    table.days.syncAutoExecutionStatuses(table.current());
    assert.equal(table.state(2), "executed day 2");
  }
  assert.equal(table.digest(), digest);
});

test("marked by mistake: the alive count of the day set by hand is what counts", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.set(2, "status", "alive");
  assert.equal(table.state(3), "executed day 2");
  table.game.updateDayAliveCount(2, 7);
  assert.equal(table.state(3), "alive");
  assert.deepEqual(table.bothSides(2), [[[7, 0, 0]], [[7, 0, 0]]]);
});

// The deduction only gets the players as they are now, so the days they were dead come with their alive count.

const at = (phaseType, phaseNumber) => ({ at: { phaseType, phaseNumber } });
const aliveCounts = (input) => input.dayRecords.map((record) => record.aliveCount);

test("the deduction sees the same execution as the notes page on a day somebody back since was dead", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, [1, 3, 4, 5]);
  table.nominate(1, 8, [1, 3, 4, 5]);
  table.night(2);
  table.day(2);
  // Six alive.
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  assert.deepEqual(aliveCounts(table.input()), [null, null], "nobody is back yet");
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(3);
  // Seven alive: 3 is dead, 2 and 8 are back.
  table.nominate(3, 4, [1, 2, 5]);
  const [page, deduction] = table.bothSides(1, 2, 3);
  assert.deepEqual(page, [[8, 2, 2], [6, 3, 3], [7, 0, 0]]);
  assert.deepEqual(deduction, page);
  assert.deepEqual(aliveCounts(table.input()), [null, 6, null], "only the day it is needed for");
});

test("an analysis of an earlier phase gets the days as it had them then", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, FOUR);
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  const days = (options) => JSON.stringify(table.input(options).dayRecords);
  const before = days();
  table.night(3);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.day(3);
  table.nominate(3, 2, [1, 4, 5, 6]);
  const then = days();
  assert.match(then, /"aliveCount":6/);
  table.night(4);
  table.set(2, "status", "alive");
  table.day(4);
  table.nominate(4, 5);
  assert.equal(days(at("day", 2)), before);
  assert.equal(days(at("day", 3)), then);
  const [page, deduction] = table.bothSides(1, 2, 3, 4);
  assert.deepEqual(deduction, page);
  assert.deepEqual(aliveCounts(table.input(at("night", 4))), aliveCounts(table.input()).slice(0, 3));
});

test("an analysis of an earlier phase knows nothing of who came back or was exiled later", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const days = (options) => JSON.stringify(table.input(options).dayRecords);
  table.night(2);
  table.set(8, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.day(3);
  // By then only the night of the death was corrected: the traveller was alive on day 2.
  table.set(8, "deathPhase", "night-3");
  const then = days();
  assert.ok(aliveCounts(table.input()).every((count) => count === null));
  table.night(4);
  table.set(8, "status", "alive");
  table.day(4);
  table.nominate(4, 8, [1, 2, 4, 5]);
  assert.equal(table.player(8).death.cause, "exile");
  table.night(5);
  assert.equal(days(at("day", 3)), then);
});

test("nor of travellers who changed seats, or of votes corrected later", async (t) => {
  const table = await openTable(t, { travellers: 2 });
  const days = (options) => JSON.stringify(table.input(options).dayRecords);
  const exile = table.nominate(1, 8, [1, 2, 4, 5, 6]);
  table.night(2);
  table.day(2);
  // Eight alive: four votes are enough.
  table.nominate(2, 3, [1, 2, 4, 5]);
  table.night(3);
  table.set(8, "status", "alive");
  table.day(3);
  const then = days();
  assert.deepEqual(aliveCounts(table.input()).slice(0, 2), [null, 8]);
  table.night(4);
  table.game.swapSeats(table.current(), 8, 9);
  assert.equal(table.player(9).death, null);
  assert.equal(days(at("day", 3)), then, "seats");
  assert.deepEqual(aliveCounts(table.input()).slice(0, 2), [null, 8]);
  table.vote(1, exile, 6, false);
  assert.equal(days(at("day", 3)), then, "votes");
  const [page, deduction] = table.bothSides(1, 2, 3);
  assert.deepEqual([page[1], deduction], [[9, 0, 0], page], "never exiled, as far as the records say now");
});

for (const byHandCount of [null, 6]) {
  test(`executed while dead and back since: nobody died of that execution, for the deduction either (alive count ${byHandCount || "not set"})`, async (t) => {
    const table = await openTable(t);
    table.night(2);
    table.set(2, "status", "night-dead");
    table.day(2);
    table.nominate(2, 2, FOUR);
    if (byHandCount) table.game.updateDayAliveCount(2, byHandCount);
    table.night(3);
    const before = table.bothSides(2);
    assert.deepEqual(before, [[[6, 2, 0]], [[6, 2, 0]]]);
    table.set(2, "status", "alive");
    assert.deepEqual(table.bothSides(2), before);
    table.day(3);
    assert.deepEqual(table.bothSides(2), before);
    // Executed alive after all: that one does die of it.
    table.nominate(3, 2, FOUR);
    assert.deepEqual(table.bothSides(2, 3), [[[6, 2, 0], [7, 2, 2]], [[6, 2, 0], [7, 2, 2]]]);
    assert.equal(table.current().dayRecords[0].executedSurvived, false, "the game itself is left as it is");
  });
}

test("an alive count set by hand goes to the deduction as it is", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.game.updateDayAliveCount(2, 5);
  table.night(3);
  table.set(2, "status", "alive");
  assert.deepEqual(aliveCounts(table.input()), [null, 5]);
});

test("nobody back: the deduction's input has no alive counts, whatever was corrected", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const execution = table.nominate(1, 2, FOUR);
  const exile = table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(4, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 5]);
  table.night(3);
  table.set(4, "deathPhase", "night-3");
  table.set(5, "status", "unclear");
  table.day(3);
  // Day 1 executed and exiled nobody after all.
  table.vote(1, execution, 5, false);
  table.vote(1, exile, 5, false);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
  for (const options of [undefined, at("day", 2), at("night", 3)]) {
    assert.ok(aliveCounts(table.input(options)).every((count) => count === null));
  }
});

// What stays as it was.

test("nobody back: the execution and the exile follow the votes of a past day, there and back", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const execution = table.nominate(1, 2, FOUR);
  const exile = table.nominate(1, 8, FOUR);
  table.night(2);
  table.day(2);
  table.vote(1, execution, 5, false);
  table.vote(1, exile, 5, false);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
  table.vote(1, execution, 5);
  table.vote(1, exile, 5);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 1", "night-dead day 1"]);
  table.game.deleteNominationRecord(1, execution);
  assert.equal(table.state(2), "alive");
  table.game.undoNominationDelete(1);
  assert.equal(table.state(2), "executed day 1");
});

test("a night death taken back before its day is over never was: the day counts them as alive", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  assert.equal(table.state(3), "executed day 2");
  table.set(2, "status", "alive");
  table.nominate(2, 6);
  assert.deepEqual([counts(table, 2), table.state(3)], [[7], "alive"]);
  table.night(3);
  table.day(3);
  table.nominate(3, 6);
  assert.deepEqual([counts(table, 2), table.state(3)], [[7], "alive"]);
});

test("a night death moved to a later night: the days before it count them as alive", async (t) => {
  const table = await openTable(t);
  table.night(2);
  table.set(2, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  table.night(3);
  table.day(3);
  table.set(2, "deathPhase", "night-3");
  table.nominate(3, 6);
  assert.deepEqual([counts(table, 2, 3), table.state(3)], [[7, 6], "alive"]);
});

test("the votes of a past day corrected: whoever they no longer kill was alive on the days after it", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const execution = table.nominate(1, 2, FOUR);
  const exile = table.nominate(1, 8, FOUR);
  table.night(2);
  table.day(2);
  table.nominate(2, 3, [1, 4, 5]);
  assert.deepEqual([counts(table, 2), table.state(3)], [[6], "executed day 2"]);
  table.night(3);
  table.day(3);
  table.vote(1, execution, 5, false);
  assert.deepEqual([counts(table, 2), table.state(3)], [[7], "alive"]);
  table.vote(1, exile, 5, false);
  assert.deepEqual([counts(table, 2), table.state(2), table.state(8)], [[8], "alive", "alive"]);
  table.reload();
  assert.deepEqual(counts(table, 2, 3), [8, 8]);
});

// Day 1 is written down on day 2: the snapshot of night 2 still has seat 2 alive, but nobody ever came back.
async function openLateExecution(t) {
  const table = await openTable(t);
  table.night(2);
  table.day(2);
  const id = table.nominate(1, 2, FOUR);
  assert.equal(table.state(2), "executed day 1");
  return { ...table, id };
}
const DAY_ONE = [{ dayNumber: 1, seat: "2", changedStatus: true }];

test("an execution written down a day late is no revival: a date changed by hand follows the votes again", async (t) => {
  const table = await openLateExecution(t);
  table.set(2, "deathPhase", "day-2");
  assert.equal(table.state(2), "executed day 2");
  table.nominate(2, 6);
  assert.deepEqual([table.state(2), table.current().autoExecutionApplied], ["executed day 1", DAY_ONE]);
  assert.equal(table.days.countAliveForDay(table.current(), 2), 6);
});

test("nor is the status chip tapped all the way round, or left at 「?」", async (t) => {
  const table = await openLateExecution(t);
  table.cycleTo(2, "alive");
  table.cycleTo(2, "executed");
  assert.equal(table.state(2), "executed day 2");
  table.nominate(2, 6);
  assert.deepEqual([table.state(2), table.current().autoExecutionApplied], ["executed day 1", DAY_ONE]);
  assert.equal(table.days.countAliveForDay(table.current(), 2), 6);

  table.cycleTo(2, "unclear");
  table.nominate(2, 7);
  assert.equal(table.state(2), "executed day 1");
});

test("nor is an exile whose date was changed by hand", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const exile = table.nominate(1, 8, FOUR);
  const other = table.nominate(1, 3, [1]);
  table.night(2);
  table.set(8, "deathPhase", "night-1");
  table.day(2);
  // Any edit works the exiles out again, by the votes: day 1.
  table.game.deleteNominationRecord(1, other);
  assert.equal(table.state(8), "night-dead day 1");
  // Left at the changed date this time, and then the votes go.
  table.set(8, "deathPhase", "night-1");
  table.night(3);
  table.vote(1, exile, 5, false);
  assert.equal(table.state(8), "alive");
  const [page, deduction] = table.bothSides(1, 2);
  assert.deepEqual([page[1], deduction], [[8, 0, 0], page], "never exiled, as far as the records say now");
});

test("a death set by hand and corrected to the exile of a later day is no revival", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.night(2);
  table.set(8, "status", "night-dead");
  table.day(2);
  table.nominate(2, 3, [1]);
  table.night(3);
  table.day(3);
  // Dead already, so the votes change nothing: it is the user who writes the exile down.
  table.nominate(3, 8, [1, 2, 3, 4, 5]);
  assert.deepEqual(table.bothSides(2), [[[7, 0, 0]], [[7, 0, 0]]]);
  table.set(8, "deathCause", "exile");
  assert.equal(table.state(8), "night-dead day 3");
  for (const go of [() => {}, () => table.night(4), () => table.day(4), () => table.reload()]) {
    go();
    assert.deepEqual(table.bothSides(2), [[[8, 0, 0]], [[8, 0, 0]]]);
    assert.ok(aliveCounts(table.input()).every((count) => count === null));
  }
  assert.ok(aliveCounts(table.input(at("day", 3))).every((count) => count === null));
});

test("a traveller back and exiled on the same day, then the cause of death changed: still dead on the days before", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(7, "status", "night-dead");
  table.day(2);
  // Six alive: three votes are just enough.
  table.nominate(2, 6, [1, 4, 5]);
  table.night(3);
  table.day(3);
  table.set(8, "status", "alive");
  table.nominate(3, 8, FOUR);
  table.night(4);
  table.set(8, "deathCause", "unknown");
  for (const edit of [() => {}, () => table.nominate(3, 5), () => table.nominate(3, 4), () => table.reload()]) {
    edit();
    assert.deepEqual(table.bothSides(2), [[[6, 6, 6]], [[6, 6, 6]]]);
    assert.equal(table.state(6), "executed day 2");
  }
});

test("a traveller exiled twice whose cause of death was changed stays alive once they are back again", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 8, FOUR);
  table.night(2);
  table.set(8, "status", "alive");
  table.day(2);
  table.night(3);
  table.day(3);
  table.nominate(3, 8, FOUR);
  table.night(4);
  table.set(8, "deathCause", "unknown");
  table.nominate(3, 5);
  assert.equal(table.state(8), "night-dead day 3");
  table.set(8, "status", "alive");
  table.nominate(3, 4);
  assert.equal(table.state(8), "alive");
  table.reload();
  assert.equal(table.state(8), "alive");
});

test("an execution whose date was changed by hand is the work of the votes as well, also once they are back", async (t) => {
  const table = await openTable(t);
  const id = table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "deathPhase", "night-2");
  table.day(2);
  table.nominate(2, 6);
  table.set(2, "deathPhase", "night-2");
  table.night(3);
  table.set(2, "status", "alive");
  assert.deepEqual(table.bothSides(2), [[[6, 0, 0]], [[6, 0, 0]]]);
  table.day(3);
  table.vote(1, id, 5, false);
  table.vote(1, id, 4, false);
  assert.deepEqual(table.bothSides(1, 2), [[[7, 0, 0], [7, 0, 0]], [[7, 0, 0], [7, 0, 0]]], "never executed, as far as the records say now");
});

test("nor are votes taken back for a night and put on again", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  const execution = table.nominate(1, 2, FOUR);
  const exile = table.nominate(1, 8, FOUR);
  table.night(2);
  table.day(2);
  for (const id of [execution, exile]) table.vote(1, id, 5, false);
  assert.deepEqual([table.state(2), table.state(8)], ["alive", "alive"]);
  // The snapshots have them dead on night 2 and alive on day 2.
  table.night(3);
  for (const id of [execution, exile]) table.vote(1, id, 5);
  table.set(2, "deathPhase", "day-2");
  table.set(8, "deathPhase", "day-2");
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 2", "night-dead day 2"]);
  table.nominate(2, 6);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 1", "night-dead day 1"]);
});

test("an execution written down a day late goes when its votes do", async (t) => {
  const table = await openLateExecution(t);
  table.vote(1, table.id, 5, false);
  assert.deepEqual([table.state(2), table.current().autoExecutionApplied], ["alive", []]);
  table.vote(1, table.id, 5);
  assert.equal(table.state(2), "executed day 1");
});

test("set alive by hand on the day of the execution itself, the day's next edit executes them again", async (t) => {
  const table = await openTable(t, { travellers: 1 });
  table.nominate(1, 2, FOUR);
  table.nominate(1, 8, FOUR);
  table.set(2, "status", "alive");
  table.set(8, "status", "alive");
  table.nominate(1, 6);
  assert.deepEqual([table.state(2), table.state(8)], ["executed day 1", "night-dead day 1"]);
});

test("a dead vote cast by hand or by vote survives the edits of a player who stays dead", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.day(2);
  const id = table.nominate(2, 6, [2]);
  assert.deepEqual([table.player(2).ghostVoteUsed, table.player(2).ghostVoteSource], [true, "auto"]);
  table.nominate(2, 7);
  assert.equal(table.player(2).ghostVoteUsed, true);
  table.vote(2, id, 2, false);
  assert.equal(table.player(2).ghostVoteUsed, false);
  table.set(2, "ghostVoteUsed", true);
  table.nominate(2, 3);
  assert.deepEqual([table.state(2), table.player(2).ghostVoteUsed, table.player(2).ghostVoteSource], ["executed day 1", true, "manual"]);
});

test("a game already marked wrongly by an older version is left as it is, until it is put right by hand", async (t) => {
  const table = await openTable(t);
  table.nominate(1, 2, FOUR);
  table.night(2);
  table.set(2, "status", "alive");
  table.day(2);
  // As the older version left it.
  Object.assign(table.player(2), { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } });
  table.nominate(2, 6);
  table.reload();
  assert.equal(table.state(2), "executed day 1");
  table.set(2, "status", "alive");
  table.nominate(2, 7);
  assert.equal(table.state(2), "alive");
});

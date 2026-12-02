// The day execution rules have one implementation, frontend/scripts/deduction/day-records.js; the notes
// page re-exports it (notes/notes-day-records.js) with its own record lookup (which normalizes
// game.dayRecords in place) and its own alive-during-day rule (notes-death.js). These tests keep the
// two from drifting apart again: on well-formed and on most malformed games, both give the same
// answers. The inputs where they still differ are pinned at the end, each with both results.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-day-parity-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  global.window = { clearTimeout, localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
  } };
  global.document = { querySelector: () => null };
  t.after(() => {
    global.document = previousDocument;
    global.window = previousWindow;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  return { notes: await load("notes/notes-day-records.js"), shared: await load("deduction/day-records.js") };
}

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function players(count, overrides = {}) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    seat: index + 1,
    status: "alive",
    death: null,
    ...(overrides[index + 1] || {}),
  }));
}

function nomination(id, nominatorSeat, nomineeSeat, voterSeats) {
  return { id, nominatorSeat: String(nominatorSeat), nomineeSeat: String(nomineeSeat), voterSeats: voterSeats.map(String) };
}

const executedOn = (day) => ({ status: "executed", death: { phaseType: "day", phaseNumber: day, cause: "execution" } });
const killedOn = (night) => ({ status: "night-dead", death: { phaseType: "night", phaseNumber: night, cause: "night" } });

const cases = {
  "several nominations, one clear winner": {
    playerCount: 7,
    players: players(7),
    dayRecords: [{ dayNumber: 1, nominations: [
      nomination("a", 1, 2, [1, 3, 4, 5]),
      nomination("b", 3, 4, [1, 2, 3, 5, 6]),
      nomination("c", 5, 6, [1]),
    ] }],
  },
  "tie for the most votes": {
    playerCount: 7,
    players: players(7),
    dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3, 4, 5]), nomination("b", 2, 6, [1, 2, 3, 7])] }],
  },
  "same nominee twice at the top count": {
    playerCount: 7,
    players: players(7),
    dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3, 4, 5]), nomination("b", 3, 2, [4, 5, 6, 7])] }],
  },
  "manual execution and manual none": {
    playerCount: 8,
    players: players(8, { 3: executedOn(1) }),
    dayRecords: [
      { dayNumber: 1, executionOverride: "3", nominations: [nomination("a", 1, 2, [1, 3, 4, 5, 6])] },
      { dayNumber: 2, executionOverride: "none", nominations: [nomination("b", 1, 4, [1, 2, 4, 5, 6, 7])] },
    ],
    autoExecutionApplied: [{ dayNumber: 1, seat: "3", changedStatus: true }],
  },
  "alive count set by hand": {
    playerCount: 10,
    players: players(10, { 4: killedOn(1) }),
    dayRecords: [
      { dayNumber: 1, aliveCount: 4, nominations: [nomination("a", 1, 5, [1, 2])] },
      { dayNumber: 2, aliveCount: "abc", nominations: [nomination("b", 1, 6, [1, 2, 3])] },
    ],
  },
  "executed player survived, then later days": {
    playerCount: 7,
    players: players(7, { 2: killedOn(3), 5: executedOn(2) }),
    dayRecords: [
      { dayNumber: 1, executedSurvived: true, nominations: [nomination("a", 1, 2, [1, 3, 4, 5])] },
      { dayNumber: 2, nominations: [nomination("b", 1, 5, [1, 3, 4, 6])] },
      { dayNumber: 3, nominations: [nomination("c", 1, 5, [1, 3, 4])] },
    ],
    autoExecutionApplied: [{ dayNumber: 2, seat: "5", changedStatus: true }],
  },
  "deaths with no recorded phase": {
    playerCount: 7,
    players: players(7, {
      2: { status: "executed", death: { phaseType: "", phaseNumber: null, cause: "execution" } },
      3: { status: "executed", death: null },
      6: { status: "night-dead", death: { phaseType: "", phaseNumber: null, cause: "night" } },
      7: { status: "unclear" },
    }),
    dayRecords: [
      { dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3, 4, 5])] },
      { dayNumber: 2, nominations: [nomination("b", 1, 3, [1, 4, 5])] },
      { dayNumber: 3, nominations: [nomination("c", 1, 4, [1, 5])] },
    ],
    autoExecutionApplied: [{ dayNumber: 1, seat: "2" }, { dayNumber: 2, seat: 3 }],
  },
  "travellers seated past playerCount": {
    playerCount: 5,
    players: players(7),
    dayRecords: [{ dayNumber: 1, nominations: [nomination("a", 6, 7, [1, 2, 6, 7]), nomination("b", 7, 3, [1, 2, 3])] }],
  },
  "no records at all": { playerCount: 6, players: players(6) },
  "empty game": {},
  "malformed records": {
    playerCount: "7",
    players: players(7, { 4: { seat: "4", status: "night-dead", death: { phaseType: "night", phaseNumber: "2", cause: "night" } } }),
    dayRecords: [
      { dayNumber: "2", executionOverride: "99", aliveCount: 0, nominations: [
        { id: "a", nominatorSeat: "x", nomineeSeat: "3", voterSeats: ["1", "1", 2, "abc", 42, -1, "5"] },
        { id: "b", nomineeSeat: 0, voterSeats: "1,2,3" },
        { id: "c", nominatorSeat: 2.7, nomineeSeat: "6", voterSeats: [1, 2, 3, 5, 7] },
        {},
      ] },
      { dayNumber: 5, nominations: [{ id: "d", nominatorSeat: "", nomineeSeat: "", voterSeats: [] }] },
      { dayNumber: 3 },
      { dayNumber: 4, executionOverride: "none" },
    ],
    autoExecutionApplied: [{ dayNumber: "x", seat: "abc" }, null, { dayNumber: 200, seat: 4 }],
  },
};

// Everything the day rules answer about a game, the way each side is actually called: the notes page
// passes the records its getDayRecord returns, the deduction reads game.dayRecords as they are.
function answers(rules, getRecord, game) {
  const days = [1, 2, 3, 4, 5, "2", 120];
  return days.map((day) => {
    const record = getRecord(game, day);
    const dayNumber = record ? record.dayNumber : Number(day);
    return {
      day,
      countAlive: rules.countAliveForDay(game, dayNumber),
      aliveCount: rules.getDayAliveCount(game, dayNumber, record),
      threshold: rules.getDayExecutionThreshold(game, dayNumber, record),
      automatic: rules.resolveAutomaticDayExecution(game, record),
      final: rules.resolveDayExecution(game, record),
      executionSeat: rules.getDayExecutionSeat(game, day),
      executionDeathSeat: rules.getDayExecutionDeathSeat(game, day),
      votingSeats: rules.getDayVotingSeats(game, day),
      nominatorSeats: rules.getDayNominatorSeats(game, day),
      history: ["vote", "nomination", "other"].map((type) => rules.hasDayActionHistory(game, day, type)),
    };
  });
}

test("the notes page uses the shared day rules, not a copy", async (t) => {
  const { notes, shared } = await loadFrontend(t);
  assert.equal(notes.normalizeSeatValue, shared.normalizeSeatValue);
  assert.equal(notes.normalizeAliveCount, shared.normalizeAliveCount);
  assert.equal(notes.normalizeAutoExecutionApplied, shared.normalizeAutoExecutionApplied);
  const source = fs.readFileSync(path.resolve(__dirname, "../frontend/scripts/notes/notes-day-records.js"), "utf8");
  assert.match(source, /from "\.\.\/deduction\/day-records\.js"/);
  assert.doesNotMatch(
    source,
    /function (countAliveForDay|getDayAliveCount|getDayExecutionThreshold|resolveAutomaticDayExecution|resolveDayExecution|getDayExecutionSeat|getDayExecutionDeathSeat|getDayVotingSeats|getDayNominatorSeats|hasDayActionHistory|normalizeVoteSeats)\b/,
  );
});

test("the deduction never imports notes-page modules", () => {
  const directory = path.resolve(__dirname, "../frontend/scripts/deduction");
  fs.readdirSync(directory).filter((name) => name.endsWith(".js")).forEach((name) => {
    const source = fs.readFileSync(path.join(directory, name), "utf8");
    assert.doesNotMatch(source, /from\s+["']\.\.\//, name);
  });
});

for (const [name, game] of Object.entries(cases)) {
  test(`notes page and deduction agree: ${name}`, async (t) => {
    const { notes, shared } = await loadFrontend(t);
    const sharedGame = clone(game);
    const notesGame = clone(game);
    const sharedAnswers = answers(shared, shared.findDayRecord, sharedGame);
    const notesAnswers = answers(notes, (value, day) => notes.getDayRecord(value, day), notesGame);
    assert.deepEqual(notesAnswers, sharedAnswers);
    // The shared rules only read the game.
    assert.deepEqual(sharedGame, clone(game));
  });
}

// Inputs where the two sides still answer differently. Kept as they are on purpose (this refactor
// changes no behaviour); each test pins both results so changing either side is a visible decision.
test("known difference: two records for the same day", async (t) => {
  const { notes, shared } = await loadFrontend(t);
  const game = {
    playerCount: 7,
    players: players(7),
    dayRecords: [
      { dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3])] },
      { dayNumber: 1, nominations: [nomination("b", 1, 2, [4, 5])] },
    ],
  };
  // The notes page merges them (ensureDayRecords); the deduction reads only the first one.
  assert.deepEqual(notes.getDayVotingSeats(clone(game), 1), [1, 3, 4, 5]);
  assert.deepEqual(shared.getDayVotingSeats(clone(game), 1), [1, 3]);
});

test("known difference: records whose day number is missing or out of range", async (t) => {
  const { notes, shared } = await loadFrontend(t);
  // The notes page files them under a day (no or 0 -> day 1, 150 -> day 99); the deduction finds no
  // record for that day. With no record the threshold falls back to 1, with an empty one it is 4.
  [null, {}, { dayNumber: 0 }].forEach((entry) => {
    const game = { playerCount: 7, players: players(7), dayRecords: [entry] };
    assert.equal(notes.resolveDayExecution(clone(game), notes.getDayRecord(clone(game), 1)).threshold, 4);
    assert.equal(shared.resolveDayExecution(clone(game), shared.findDayRecord(clone(game), 1)).threshold, 1);
  });
  const late = { playerCount: 7, players: players(7), dayRecords: [{ dayNumber: 150, nominations: [nomination("a", 1, 2, [1, 3, 4, 5])] }] };
  assert.equal(notes.getDayExecutionSeat(clone(late), 99), 2);
  assert.equal(shared.getDayExecutionSeat(clone(late), 99), 0);
});

test("known difference: nominations that are not an array", async (t) => {
  const { notes, shared } = await loadFrontend(t);
  const game = { playerCount: 5, players: players(5), dayRecords: [{ dayNumber: 1, nominations: "x" }] };
  assert.equal(notes.getDayExecutionSeat(clone(game), 1), 0);
  assert.equal(notes.hasDayActionHistory(clone(game), 1, "vote"), false);
  assert.throws(() => shared.getDayExecutionSeat(clone(game), 1), TypeError);
  assert.throws(() => shared.hasDayActionHistory(clone(game), 1, "vote"), TypeError);
});

test("known difference: deaths outside the notes page's normal form", async (t) => {
  const { notes, shared } = await loadFrontend(t);
  const game = (death) => ({ playerCount: 3, players: players(3, { 1: death }) });

  // Death phase above 99: the notes page reads it as no phase (dead), the deduction as a late night.
  const phaseHundred = game({ status: "night-dead", death: { phaseType: "night", phaseNumber: 100, cause: "night" } });
  assert.equal(notes.countAliveForDay(clone(phaseHundred), 1), 2);
  assert.equal(shared.countAliveForDay(clone(phaseHundred), 1), 3);

  // Death phase 0: the notes page reads it as no phase (an execution not in autoExecutionApplied:
  // dead), the deduction as phase 1 (executed on day 1: alive for day 1's votes).
  const phaseZero = game({ status: "executed", death: { phaseType: "day", phaseNumber: 0, cause: "execution" } });
  assert.equal(notes.countAliveForDay(clone(phaseZero), 1), 2);
  assert.equal(shared.countAliveForDay(clone(phaseZero), 1), 3);

  // An unknown cause on an executed player: the notes page falls back to "execution" (alive for that
  // day's votes), the deduction keeps the unknown cause (dead).
  const oddCause = game({ status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "foo" } });
  assert.equal(notes.countAliveForDay(clone(oddCause), 1), 3);
  assert.equal(shared.countAliveForDay(clone(oddCause), 1), 2);

  // Day 0 asked directly: the notes page compares against 0, the deduction reads it as day 1.
  const nightOne = game(killedOn(1));
  assert.equal(notes.countAliveForDay(clone(nightOne), 0), 3);
  assert.equal(shared.countAliveForDay(clone(nightOne), 0), 2);
});

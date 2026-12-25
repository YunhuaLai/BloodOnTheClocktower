// Day records, deaths and the day execution rules have one implementation in the deduction core
// (frontend/scripts/deduction/day-records.js, deaths.js, timeline.js); the notes page re-exports it
// (notes/notes-day-records.js, notes/notes-death.js) and only normalizes game.dayRecords in place
// before reading them. These tests keep the two sides giving the same answers on any input: the
// hand-written cases below, the formerly different inputs, and a batch of generated malformed games.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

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
  t.after(async () => {
    global.document = previousDocument;
    global.window = previousWindow;
    await removeTempDirectory(directory);
  });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  return {
    notes: await load("notes/notes-day-records.js"),
    shared: await load("deduction/day-records.js"),
    notesDeath: await load("notes/notes-death.js"),
    sharedDeaths: await load("deduction/deaths.js"),
    timeline: await load("deduction/timeline.js"),
  };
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
  "exiles beside an execution, travellers dead and alive": {
    playerCount: 7,
    players: players(9, {
      2: killedOn(1),
      8: { isTraveller: true, seatType: "traveller", status: "night-dead", death: { phaseType: "day", phaseNumber: 1, cause: "exile" } },
      9: { seatType: "traveller" },
    }),
    dayRecords: [
      { dayNumber: 1, nominations: [nomination("a", 1, 8, [1, 2, 3, 4, 5, 6, 7, 8, 9]), nomination("b", 3, 4, [1, 3, 5, 6])] },
      { dayNumber: 2, aliveCount: 3, nominations: [
        nomination("c", 2, 9, [2, 3, 4, 5]),
        nomination("d", 9, 9, [1, 2, 3, 5, 6]),
        nomination("e", 1, 5, [1, 3, 9]),
        nomination("f", 4, 6, [1, 3, 9]),
      ] },
      { dayNumber: 3, nominations: [nomination("g", 8, 9, [1, 3, 4])] },
    ],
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
      exiles: rules.getDayExiles(game, day),
    };
  });
}

test("the notes page uses the shared day rules, not a copy", async (t) => {
  const { notes, shared } = await loadFrontend(t);
  assert.equal(notes.normalizeSeatValue, shared.normalizeSeatValue);
  assert.equal(notes.normalizeAliveCount, shared.normalizeAliveCount);
  assert.equal(notes.normalizeAutoExecutionApplied, shared.normalizeAutoExecutionApplied);
  assert.equal(notes.isExileNomination, shared.isExileNomination);
  assert.equal(notes.resolveDayExiles, shared.resolveDayExiles);
  assert.equal(notes.getExileThreshold, shared.getExileThreshold);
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

// Inputs where the two sides used to answer differently (before the normal form was shared). Each
// pins the one answer both now give.
async function bothSides(t) {
  const { notes, shared } = await loadFrontend(t);
  return [
    ["notes", notes, (game, day) => notes.getDayRecord(game, day)],
    ["deduction", shared, shared.findDayRecord],
  ];
}

test("formerly different: two records for the same day are merged", async (t) => {
  const game = {
    playerCount: 7,
    players: players(7),
    dayRecords: [
      { dayNumber: 1, nominations: [nomination("a", 1, 2, [1, 3])] },
      { dayNumber: 1, nominations: [nomination("b", 1, 2, [4, 5])] },
    ],
  };
  for (const [side, rules] of await bothSides(t)) {
    assert.deepEqual(rules.getDayVotingSeats(clone(game), 1), [1, 3, 4, 5], side);
  }
});

test("formerly different: a missing or out-of-range day number files the record under day 1 or 99", async (t) => {
  for (const [side, rules, getRecord] of await bothSides(t)) {
    [null, {}, { dayNumber: 0 }].forEach((entry) => {
      const game = { playerCount: 7, players: players(7), dayRecords: [entry] };
      // An (empty) record for day 1 exists, so the threshold comes from the 7 living players.
      assert.equal(rules.resolveDayExecution(clone(game), getRecord(clone(game), 1)).threshold, 4, side);
    });
    const late = { playerCount: 7, players: players(7), dayRecords: [{ dayNumber: 150, nominations: [nomination("a", 1, 2, [1, 3, 4, 5])] }] };
    assert.equal(rules.getDayExecutionSeat(clone(late), 99), 2, side);
  }
});

test("formerly different: nominations that are not an array read as none", async (t) => {
  const game = { playerCount: 5, players: players(5), dayRecords: [{ dayNumber: 1, nominations: "x" }] };
  for (const [side, rules] of await bothSides(t)) {
    assert.equal(rules.getDayExecutionSeat(clone(game), 1), 0, side);
    assert.equal(rules.hasDayActionHistory(clone(game), 1, "vote"), false, side);
    assert.deepEqual(rules.getDayVotingSeats(clone(game), 1), [], side);
  }
});

test("formerly different: deaths outside the normal form", async (t) => {
  const sides = await bothSides(t);
  const game = (death) => ({ playerCount: 3, players: players(3, { 1: death }) });
  const expectations = [
    // Death phase above 99: no recorded phase, so dead (not in autoExecutionApplied).
    [game({ status: "night-dead", death: { phaseType: "night", phaseNumber: 100, cause: "night" } }), 1, 2],
    // Death phase 0: no recorded phase; an execution not in autoExecutionApplied counts as dead.
    [game({ status: "executed", death: { phaseType: "day", phaseNumber: 0, cause: "execution" } }), 1, 2],
    // An unknown cause on an executed player is "execution": alive for that day's votes.
    [game({ status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "foo" } }), 1, 3],
    // Day 0 is read as day 1, like a day record's number: a night-1 death is dead on it.
    [game(killedOn(1)), 0, 2],
    // Past 99 is day 99.
    [game(killedOn(99)), 150, 2],
  ];
  for (const [side, rules] of sides) {
    expectations.forEach(([value, day, expected], index) => {
      assert.equal(rules.countAliveForDay(clone(value), day), expected, `${side} #${index}`);
    });
  }
});

test("one alive-during-day rule and one death normal form", async (t) => {
  const { notesDeath, sharedDeaths, timeline } = await loadFrontend(t);
  assert.equal(notesDeath.isAliveDuringDay, timeline.isAliveDuringDay);
  assert.equal(notesDeath.normalizeDeath, sharedDeaths.normalizeDeath);
  assert.equal(notesDeath.isDeadStatus, sharedDeaths.isDeadStatus);
  assert.deepEqual(notesDeath.deathCauseOptions.map((option) => option.value), [...sharedDeaths.DEATH_CAUSES]);
});

// Generated games: a seeded mix of well-formed and malformed players, deaths and day records.
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function generateGame(seed) {
  const next = random(seed);
  const pick = (items) => items[Math.floor(next() * items.length)];
  const count = pick([5, 7, 8, 10]);
  const seat = () => pick([1, 2, 3, count, count + 1, "3", " 4", 0, -1, "x", 2.5, null, undefined, 99]);
  const day = () => pick([1, 1, 2, 2, 3, "2", 0, null, undefined, 150, 99, -2, 2.5, "x"]);
  const phaseNumber = () => pick([1, 2, 3, "2", 0, 100, -1, null, "", 2.5, "x"]);
  const death = () =>
    pick([
      null,
      undefined,
      {},
      {
        phaseType: pick(["night", "day", "", "dusk"]),
        phaseNumber: phaseNumber(),
        cause: pick(["execution", "night", "day", "unknown", "", "foo", undefined]),
      },
    ]);
  const list = (make, max) => Array.from({ length: Math.floor(next() * (max + 1)) }, make);
  const voterSeats = () => pick([list(seat, count), list(seat, 4), "1,2,3", null, undefined, 3]);
  const nominationValue = () =>
    pick([
      { id: pick(["", undefined, `n${Math.floor(next() * 4)}`]), nominatorSeat: seat(), nomineeSeat: seat(), voterSeats: voterSeats() },
      {
        id: `m${Math.floor(next() * 1000)}`,
        nominatorSeat: seat(),
        nomineeSeat: seat(),
        voterSeats: list(() => pick([1, 2, 3, 4, 5, 6, 7]), count),
      },
      // Mostly well-formed, with enough votes to put someone on the block.
      {
        id: `v${Math.floor(next() * 1000)}`,
        nominatorSeat: 1 + Math.floor(next() * count),
        nomineeSeat: String(1 + Math.floor(next() * count)),
        voterSeats: Array.from({ length: count }, (_, index) => index + 1).filter(() => next() < 0.7),
      },
      {},
      null,
      "x",
    ]);
  const recordValue = () =>
    pick([
      null,
      "x",
      {
        dayNumber: pick([1, 2, 3]),
        nominations: list(nominationValue, 4),
      },
      {
        id: pick(["", undefined, `d${Math.floor(next() * 3)}`]),
        dayNumber: day(),
        nominations: pick([list(nominationValue, 5), list(nominationValue, 5), "x", null, undefined, {}]),
        executionOverride: pick(["", "", "none", seat(), seat(), undefined]),
        executedSurvived: pick([false, false, true, "yes", undefined]),
        aliveCount: pick([null, null, 0, 3, "4", 120, "abc", undefined]),
      },
    ]);

  return {
    playerCount: pick([count, String(count), undefined, count - 1]),
    players: Array.from({ length: count + pick([0, 0, 1]) }, (_, index) => ({
      id: `p${index + 1}`,
      seat: pick([index + 1, index + 1, String(index + 1)]),
      status: pick(["alive", "alive", "night-dead", "executed", "unclear", undefined]),
      death: death(),
      // Some travellers: their nominations are exiles.
      ...(next() < 0.2 ? { isTraveller: true, seatType: "traveller" } : {}),
    })),
    dayRecords: pick([list(recordValue, 5), list(recordValue, 5), list(recordValue, 5), "x", null, undefined, {}]),
    autoExecutionApplied: pick([
      undefined,
      "x",
      list(() => pick([null, { dayNumber: day(), seat: seat(), changedStatus: pick([true, false, undefined, "yes"]) }]), 3),
    ]),
  };
}

const generatedDays = [0, 1, 2, 3, 4, 5, "2", 2.5, 99, 120, -1, "x", undefined];

// Every shared rule, on every day, called the way each side calls it.
function answersOn(rules, getRecord, game) {
  return generatedDays.map((day) => {
    const record = getRecord(game, day);
    return {
      day,
      record: record && withoutStamps([record])[0],
      countAlive: rules.countAliveForDay(game, day),
      aliveCount: rules.getDayAliveCount(game, day, record),
      threshold: rules.getDayExecutionThreshold(game, day, record),
      automatic: rules.resolveAutomaticDayExecution(game, record),
      final: rules.resolveDayExecution(game, record),
      executionSeat: rules.getDayExecutionSeat(game, day),
      executionDeathSeat: rules.getDayExecutionDeathSeat(game, day),
      votingSeats: rules.getDayVotingSeats(game, day),
      nominatorSeats: rules.getDayNominatorSeats(game, day),
      history: ["vote", "nomination", "other"].map((type) => rules.hasDayActionHistory(game, day, type)),
      exiles: rules.getDayExiles(game, day),
    };
  });
}

// The notes page also stamps times (createdAt, publicRecordSavedAt); everything else must match.
function withoutStamps(records) {
  return records.map(({ publicRecordSavedAt, ...record }) => ({
    ...record,
    nominations: record.nominations.map(({ createdAt, ...item }) => item),
  }));
}

test("notes page and deduction agree on 1000 generated games", async (t) => {
  const { notes, shared, timeline } = await loadFrontend(t);
  for (let seed = 1; seed <= 1000; seed += 1) {
    const game = generateGame(seed);
    const label = `seed ${seed}: ${JSON.stringify(game)}`;
    const sharedGame = clone(game);
    const notesGame = clone(game);

    const sharedAnswers = answersOn(shared, shared.findDayRecord, sharedGame);
    const notesAnswers = answersOn(notes, (value, day) => notes.getDayRecord(value, day), notesGame);
    assert.deepEqual(notesAnswers, sharedAnswers, label);
    // The shared side only reads the game.
    assert.deepEqual(sharedGame, clone(game), label);

    // Both sides keep the same records, and normalizing them again changes nothing.
    const normalized = shared.normalizeGameRecords(clone(game));
    assert.deepEqual(withoutStamps(notesGame.dayRecords), withoutStamps(normalized.dayRecords), label);
    assert.deepEqual(notesGame.autoExecutionApplied, normalized.autoExecutionApplied, label);
    assert.deepEqual(shared.normalizeGameRecords(clone(normalized)), normalized, label);

    // The deduction's normalized copy gives the same answers as the raw game.
    assert.deepEqual(answersOn(shared, shared.findDayRecord, normalized), sharedAnswers, label);

    // The alive-during-day rule reads raw and normalized deaths alike.
    game.players.forEach((player, index) => {
      generatedDays.forEach((day) => {
        assert.equal(
          timeline.isAliveDuringDay(player, day),
          timeline.isAliveDuringDay(normalized.players[index], day),
          `${label} player ${index + 1} day ${day}`,
        );
      });
    });
  }
});

test("a normalized notes save reads back unchanged", async (t) => {
  const { notes } = await loadFrontend(t);
  for (let seed = 1; seed <= 100; seed += 1) {
    const game = generateGame(seed);
    notes.ensureDayRecords(game);
    const saved = clone(game.dayRecords);
    assert.deepEqual(notes.normalizeDayRecords(clone(saved), 99), saved, `seed ${seed}`);
  }
});

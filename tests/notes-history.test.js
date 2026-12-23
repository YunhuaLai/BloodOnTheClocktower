const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { playLargeGame } = require("./fixtures/large-game.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-history-"));
fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
test.after(() => removeTempDirectory(directory));
const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
const modulePromise = load("notes/notes-history.js");

const saved = { window: global.window, document: global.document };
global.document = { querySelector: () => null, querySelectorAll: () => [] };
global.window = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, addEventListener() {}, setTimeout, clearTimeout };
test.after(() => Object.assign(global, saved));

// How the history worked when every step was one JSON text of the whole game. What it does must stay the same.
function createPlainHistory(limit) {
  const rooms = new Map();
  let current, baseline, group, lastEdit;
  let changes = 0;
  const read = ({ updatedAt, favorite, ...game }) => JSON.stringify(game);
  const open = (game) => {
    if (current !== game) [current, baseline, group] = [game, game && read(game), null];
    const room = rooms.get(game);
    if (room) {
      rooms.delete(game);
      rooms.set(game, room);
    }
    return room;
  };
  const prune = (games) => {
    for (const game of rooms.keys()) if (!games.includes(game)) rooms.delete(game);
    if (!games.includes(current)) open(null);
  };
  const trim = () => {
    let bytes = 0;
    for (const { undo, redo } of rooms.values()) for (const value of [...undo, ...redo]) bytes += value.length * 2;
    for (const [game, { undo, redo }] of rooms) {
      while (undo.length + redo.length > 50 || (bytes > limit && (undo.length || redo.length))) {
        bytes -= (undo.length ? undo : redo).shift().length * 2;
      }
      if (!undo.length && !redo.length) rooms.delete(game);
    }
  };
  const record = (game, key, now) => {
    const room = open(game) || { undo: [], redo: [] };
    const next = read(game);
    if (next === baseline) return;
    changes += 1;
    rooms.set(game, room);
    if (!key || key !== group || (typeof key === "string" && now - lastEdit > 900)) room.undo.push(baseline);
    room.redo.length = 0;
    [group, lastEdit, baseline] = [key, now, next];
    trim();
  };
  const move = (game, direction) => {
    const value = open(game)?.[direction].pop();
    if (!value) return false;
    changes += 1;
    rooms.get(game)[direction === "undo" ? "redo" : "undo"].push(baseline);
    [baseline, group] = [value, null];
    const restored = JSON.parse(value);
    for (const key of Object.keys(game)) if (key !== "updatedAt" && key !== "favorite" && !(key in restored)) delete game[key];
    Object.assign(game, restored);
    trim();
    return true;
  };
  return { open, record, move, prune, changes: () => changes };
}

function randomSource(seed) {
  let value = seed;
  return (limit) => { // mulberry32
    value = (value + 0x6d2b79f5) | 0;
    let mixed = Math.imul(value ^ (value >>> 15), value | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}

async function sampleGames(count) {
  const [notes, replay] = [await load("notes-state.js"), await load("notes/notes-replay.js")];
  const games = Array.from({ length: count }, (_, index) => playLargeGame({ notes, replay }, { title: `第 ${index} 局`, players: 5, rounds: 2 }));
  for (const game of games) replay.rememberSeats(game, null);
  return { games, replay };
}

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(freeze);
  return value;
}

test("history caps steps, groups input, invalidates redo and isolates replacements", async () => {
  const h = (await modulePromise).createHistory();
  const g = { n: 0 };
  h.open(g);
  for (let n = 1; n <= 60; n++) {
    g.n = n;
    h.record(g);
  }
  assert.equal(h.move({ ...g }, "undo"), false);
  for (let i = 0; i < 50; i++) assert.ok(h.move(g, "undo"));
  assert.equal(g.n, 10);
  assert.equal(h.move(g, "undo"), false);
  g.n = 88;
  h.record(g, "name", 10);
  g.n = 89;
  h.record(g, "name", 20);
  h.record(g);
  assert.equal(h.move(g, "redo"), false);
  assert.ok(h.move(g, "undo"));
  assert.equal(g.n, 10);
  h.prune([]);
  assert.equal(h.move(g, "redo"), false);
});

test("budget includes redo and evicts the least recently used room first", async () => {
  const h = (await modulePromise).createHistory(28);
  const games = [{ n: 0 }, { n: 0 }, { n: 0 }];
  for (const g of games) {
    h.open(g);
    g.n++;
    h.record(g);
    h.move(g, "undo");
  }
  assert.deepEqual(games.map(g => g.n), [0, 0, 0]);
  assert.deepEqual(games.map(g => h.move(g, "redo")), [false, true, true]);
});

// Two copies of the same games go through the same steps, one with each history. Snapshots and seat records are
// frozen: the history relies on nothing changing them in place while somebody types.
for (const [name, limit] of [["the full budget", 16 * 1024 * 1024], ["a budget of a few steps", 700_000]]) {
  test(`random edits, undo, redo, switches and replacements do what they always did, with ${name}`, async () => {
    const { createHistory } = await modulePromise;
    const { games, replay } = await sampleGames(3);
    const sides = [createHistory(limit), createPlainHistory(limit)].map((history) => ({ history, games: structuredClone(games) }));
    const sheet = {}; // an open player sheet: one step however long it takes
    const pick = randomSource(5);
    let [now, active, key, moved, refused, corrected] = [0, 0, null, 0, 0, 0];
    const edits = [
      (game, n) => { game.players[n % 5].notes += "字"; },
      (game, n) => { game.players[n % 5].notes = `笔记${n % 3}`; },
      (game, n) => { game.title = `标题${n % 3}`; },
      (game, n) => { game.dayRecords[0].nominations[0].note = `互相${n % 3}`; },
      (game, n) => { game.updatedAt = `时间${n}`; },
      (game, n) => { game.favorite = n % 2 === 0; },
      (game, n) => { if (n % 2) game.extra = n % 3 ? "多出来的" : undefined; else delete game.extra; },
      (game, n) => { replay.advance(game, { phaseType: n % 2 ? "day" : "night", phaseNumber: 1 + n % 4 }, null); },
      (game, n) => {
        Object.assign(game, { phaseType: "day", phaseNumber: 1 + n % 2 });
        corrected += replay.savePhase(game, null, true);
      },
      (game, n) => { game.players[0].seat = 1 + n % 2; replay.rememberSeats(game, null); },
      (game, n) => { delete game.phaseSnapshots[Object.keys(game.phaseSnapshots)[n % 3]]; },
    ];
    for (let step = 0; step < 1500; step += 1) {
      const [kind, n] = [pick(20), pick(1000)];
      now += pick(4) ? 60 : 1000;
      const results = sides.map((side) => {
        const game = side.games[active];
        if (kind < 13) {
          // Mostly typing: the same field again and again, now and then with something else in between.
          if (kind > 8) key = [null, "名字", "备注", sheet][n % 4];
          edits[kind < 9 ? 0 : n % edits.length](game, n);
          for (const part of [...Object.values(game.phaseSnapshots), ...game.seatHistory]) freeze(part);
          return side.history.record(game, key, now);
        }
        if (kind < 17) return side.history.move(game, n % 3 ? "undo" : "redo");
        if (kind === 17) return side.history.open(side.games[n % 3]) && true;
        if (kind === 18) side.games[active] = structuredClone(game); // downloaded or imported again
        return side.history.prune(side.games);
      });
      if (kind === 17) active = n % 3;
      if (kind > 12 && kind < 17) results[0] ? moved += 1 : refused += 1;
      const what = `step ${step}, kind ${kind}, ${n}`;
      assert.equal(results[0], results[1], what);
      assert.equal(sides[0].history.changes(), sides[1].history.changes(), what);
      assert.equal(JSON.stringify(sides[0].games[active]), JSON.stringify(sides[1].games[active]), what);
    }
    assert.ok(moved > 60 && refused > 10 && corrected > 10, `all of it was tried (${moved}, ${refused}, ${corrected})`);
  });
}

test("a step counts as much as its JSON text, to the character", async () => {
  const { createHistory } = await modulePromise;
  const { games: [game] } = await sampleGames(1);
  const { updatedAt, favorite, ...rest } = { ...game, empty: [], none: null, skipped: undefined, seatHistory: [...game.seatHistory, null] };
  const bytes = JSON.stringify(rest).length * 2;
  for (const [limit, steps] of [[bytes * 3, 3], [bytes * 3 - 1, 2]]) {
    const live = structuredClone(rest);
    const history = createHistory(limit);
    history.open(live);
    for (const seat of [4, 5, 6]) {
      live.players[0].seat = seat;
      history.record(live);
    }
    let undone = 0;
    while (history.move(live, "undo")) undone += 1;
    assert.equal(undone, steps);
  }
});

test("a change that follows typing is taken together with the end of the text", async () => {
  const { games: [game], replay } = await sampleGames(1);
  const history = (await modulePromise).createHistory();
  const text = () => JSON.stringify(game);
  Object.assign(game, { phaseType: "day", phaseNumber: 1 }); // looking back at a phase that is over
  history.open(game);
  const before = text();
  for (const letters of ["占", "占卜", "占卜师"]) {
    game.players[0].notes = letters;
    history.record(game, "notes", 0);
  }
  const typed = text();
  // The snapshot of a phase that is corrected while the same field still has the focus.
  game.players[0].alignment = "evil";
  assert.equal(replay.savePhase(game, null, true), true);
  history.record(game, "notes", 100);
  const corrected = text();
  assert.notEqual(corrected, typed);
  replay.advance(game, { phaseType: "night", phaseNumber: 3 }, null);
  history.record(game, null, 200);
  assert.equal(history.move(game, "undo"), true);
  assert.equal(text(), corrected);
  assert.equal(history.move(game, "undo"), true);
  assert.equal(text(), before);
  history.move(game, "redo");
  assert.equal(text(), corrected);
});

test("correcting a phase makes a new snapshot and leaves the old one alone", async () => {
  const { games: [game], replay } = await sampleGames(1);
  Object.assign(game, { phaseType: "day", phaseNumber: 1 });
  const before = { ...game.phaseSnapshots };
  Object.values(before).forEach(freeze);
  const texts = JSON.stringify(before);
  game.players[0].alignment = "evil";
  assert.equal(replay.savePhase(game, null, true), true);
  assert.equal(Object.keys(before).filter((key) => before[key] !== game.phaseSnapshots[key]).length, 1);
  assert.equal(JSON.stringify(before), texts);
});

test("typing in a long game copies none of its snapshots", async () => {
  const { games: [game] } = await sampleGames(1);
  const history = (await modulePromise).createHistory();
  let reads = 0;
  for (const part of [...Object.values(game.phaseSnapshots), ...game.seatHistory]) {
    Object.defineProperty(part, "toJSON", { enumerable: false, value() { reads += 1; return { ...this }; } });
  }
  history.open(game);
  game.players[0].notes = "一";
  history.record(game, "notes", 0);
  reads = 0;
  for (let count = 0; count < 5; count += 1) {
    game.players[0].notes += "字";
    history.record(game, "notes", count);
  }
  assert.equal(reads, 0);
  history.record(game, null, 5);
  assert.ok(reads > 0, "any other edit reads them again");
});

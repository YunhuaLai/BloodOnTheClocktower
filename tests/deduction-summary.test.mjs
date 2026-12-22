import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { SUMMARY_TEMPERATURE } from "../frontend/scripts/deduction/costs.js";
import { analyzeAllWorlds, analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { approximationMatters, summarizeWorlds } from "../frontend/scripts/deduction/summary.js";
import games from "./fixtures/deduction/baseline-games.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const players = [1, 2, 3, 4].map((seat) => ({ seat }));
const observations = [{ id: "a" }, { id: "b" }, { id: "c" }];

function result(demonSeat, minionSeats, cost, trueIds, feasible = true) {
  return {
    world: { demonSeat, minionSeats, evilSeats: [demonSeat, ...minionSeats] },
    cost,
    feasible,
    trueObservations: observations.filter((observation) => trueIds.includes(observation.id)),
  };
}

test("seat shares weigh feasible worlds by exp(-(cost - best) / T) and skip infeasible ones", () => {
  const evaluated = [
    result(1, [2], 10, ["a", "b"]),
    result(3, [2], 10 + SUMMARY_TEMPERATURE, ["a"]),
    result(4, [1], 0, ["a", "b", "c"], false),
  ];
  const summary = summarizeWorlds(evaluated, players, observations);
  const weight = Math.exp(-1);
  const total = 1 + weight;
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

  assert.equal(summary.feasibleCount, 2);
  assert.equal(summary.infeasibleCount, 1);
  close(summary.seatSummary[1].evilShare, 1 / total);
  close(summary.seatSummary[1].demonShare, 1 / total);
  close(summary.seatSummary[2].evilShare, 1);
  close(summary.seatSummary[2].demonShare, 0);
  close(summary.seatSummary[3].evilShare, weight / total);
  close(summary.seatSummary[3].demonShare, weight / total);
  assert.deepEqual(summary.seatSummary[4], { evilShare: 0, demonShare: 0 }, "the infeasible world adds nothing");
});

test("signals are the observations closest to holding in half of the weighted worlds", () => {
  const evaluated = [
    result(1, [2], 0, ["a", "b"]),
    result(3, [2], 0, ["a"]),
    result(4, [2], 0, ["a", "b"]),
    result(4, [3], 30, []),
  ];
  const summary = summarizeWorlds(evaluated, players, observations);
  // a holds nearly everywhere (only the dear world misses it), c nowhere: neither splits the worlds.
  assert.deepEqual(summary.signals.map((signal) => signal.observation.id), ["b"]);
  const [signal] = summary.signals;
  assert.equal(signal.trueCount, 2);
  assert.equal(signal.falseCount, 2);
  assert.ok(Math.abs(signal.trueShare - 2 / 3) < 0.01);
});

test("a seat that is evil in some feasible world never reads as exactly 0", () => {
  // The second world is 60 behind: its weight is about e^-10, far below any rounding step.
  const summary = summarizeWorlds([result(1, [2], 0, []), result(3, [4], 60, [])], players, observations);
  assert.ok(summary.seatSummary[3].demonShare > 0);
  assert.ok(summary.seatSummary[3].demonShare < 0.001);
  assert.ok(summary.seatSummary[1].demonShare < 1);
});

test("in a succession world the current demon is the successor; the dead former demon stays evil", () => {
  const succession = {
    world: { demonSeat: 4, minionSeats: [1], evilSeats: [1, 4], succession: { fromSeat: 1, toSeat: 4 } },
    cost: 0,
    feasible: true,
    trueObservations: [],
  };
  const summary = summarizeWorlds([succession], players, observations);
  assert.equal(summary.seatSummary[4].demonShare, 1);
  assert.equal(summary.seatSummary[1].demonShare, 0);
  assert.equal(summary.seatSummary[1].evilShare, 1);
});

test("with no feasible world the summary is empty", () => {
  const summary = summarizeWorlds([result(1, [2], 0, ["a"], false)], players, observations);
  assert.deepEqual(summary.seatSummary, {});
  assert.deepEqual(summary.signals, []);
  assert.equal(summary.feasibleCount, 0);
  assert.equal(summary.infeasibleCount, 1);
});

test("analyzeWorlds reports seat shares over every feasible world, not only the shown ones", () => {
  const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
  const roles = fs
    .readdirSync(ROLE_DIR)
    .filter((name) => /^r0(0[1-9]|1\d|2[0-2])-/.test(name))
    .map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
  const catalog = { roles, scripts: [] };
  const fixture = games.find((item) => item.id === "clean-10");
  const analysis = analyzeWorlds(fixture.game, catalog);
  const all = analyzeAllWorlds(fixture.game, catalog);

  assert.equal(analysis.feasibleCount + analysis.infeasibleCount, analysis.worldsChecked);
  assert.equal(analysis.feasibleCount, all.filter((item) => item.feasible).length);
  assert.ok(analysis.feasibleCount > analysis.results.length, "more feasible worlds than shown");
  const seats = Object.keys(analysis.seatSummary).map(Number);
  assert.deepEqual(seats, fixture.game.players.map((player) => player.seat));

  // Evil shares add up to the number of evil seats, demon shares to one.
  const evilTotal = seats.reduce((sum, seat) => sum + analysis.seatSummary[seat].evilShare, 0);
  const demonTotal = seats.reduce((sum, seat) => sum + analysis.seatSummary[seat].demonShare, 0);
  assert.ok(Math.abs(evilTotal - (analysis.setup.minion + analysis.setup.demon)) < 0.01);
  assert.ok(Math.abs(demonTotal - 1) < 0.01);
  // The truth world (8 demon, 3 and 10 minions) carries the most demon weight on seat 8.
  const topDemon = seats.reduce((best, seat) =>
    analysis.seatSummary[seat].demonShare > analysis.seatSummary[best].demonShare ? seat : best,
  );
  assert.equal(topDemon, fixture.truth.demonSeat);
  analysis.signals.forEach((signal) => {
    assert.ok(signal.trueShare > 0 && signal.trueShare < 1);
  });
  // Still a relative score, not a probability.
  assert.equal("likelihood" in analysis.results[0], false);
});

// When the "approximate" notice is shown: only if the exact costs could change what the page shows, the
// first worlds or a visible part of a share.
const exact = (cost) => ({ cost, feasible: true, approximate: false, skipBound: cost });
const greedy = (cost, skipBound, feasible = true) => ({ cost, feasible, approximate: true, skipBound });

test("全部精确时不提示", () => {
  assert.equal(approximationMatters([exact(8), exact(12)], 1), false);
  assert.equal(approximationMatters([], 20), false);
});

test("展示的局势可能变化时提示", () => {
  // A shown world is approximate itself, or one below could belong among the shown ones, even in a tie.
  assert.equal(approximationMatters([exact(8), greedy(60, 50)], 2), true);
  assert.equal(approximationMatters([exact(8), exact(50), greedy(60, 50)], 2), true);
  assert.equal(approximationMatters([exact(8), exact(50), greedy(60, 51)], 2), false);
  // There is room for a world that is in conflict only as long as its cost is approximate.
  assert.equal(approximationMatters([exact(8), greedy(90, 80, false)], 2), true);
  assert.equal(approximationMatters([exact(8), greedy(90, 80, false)], 1), false);
  assert.equal(approximationMatters([greedy(60, 50, false)], 20), true);
});

test("占比可能看得出变化时提示", () => {
  // exp(-31 / 6) is 0.0057 of the best world's weight, exp(-32 / 6) is 0.0048.
  assert.equal(approximationMatters([exact(8), greedy(60, 39)], 1), true);
  assert.equal(approximationMatters([exact(8), greedy(60, 40)], 1), false);
  // Many small changes add up.
  assert.equal(approximationMatters([exact(8), greedy(60, 40), greedy(60, 40)], 1), true);
  // What the world already weighs is no change.
  assert.equal(approximationMatters([exact(8), greedy(39, 39)], 1), false);
  // An infeasible world weighs nothing now and could weigh something.
  assert.equal(approximationMatters([exact(8), greedy(39, 39, false)], 1), true);
});

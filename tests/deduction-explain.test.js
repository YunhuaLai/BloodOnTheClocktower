const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeWorlds } = require("../backend/deduction/scorer");
const { checkHardConstraints, findClaimGroups } = require("../backend/deduction/constraints");
const { COSTS } = require("../backend/deduction/costs");
const { buildSeatInfo, explainWorld } = require("../backend/deduction/explain");

const roles = {
  fortuneTeller: { id: "ft", name: "占卜师", type: "townsfolk" },
  butler: { id: "butler", name: "管家", type: "outsider" },
  poisoner: { id: "poisoner", name: "投毒者", type: "minion" },
};

function world(demonSeat, minionSeats) {
  const evilSeats = [demonSeat, ...minionSeats];
  return {
    demonSeat,
    minionSeats,
    evilSeats,
    evilSeatSet: new Set(evilSeats),
    minionSeatSet: new Set(minionSeats),
  };
}

function context(players, roleBySeat, { poison = true } = {}) {
  const seatInfo = buildSeatInfo(players, (player) => roleBySeat[player.seat] || null);
  return {
    seatInfo,
    claimGroups: findClaimGroups(seatInfo),
    malfunctionSources: poison ? [roles.poisoner] : [],
  };
}

function seats(count, extra = {}) {
  return Array.from({ length: count }, (_, index) => ({ seat: index + 1, ...(extra[index + 1] || {}) }));
}

function failure(seat, night, id = `${seat}:${night}`) {
  return { id, sourceSeat: seat, rowIndex: night, phase: night ? { type: "night", number: night } : null };
}

test("one drunk hypothesis covers every failure of the same source", () => {
  const ctx = context(seats(7), { 1: roles.fortuneTeller });
  const result = explainWorld(world(5, [6]), [failure(1, 1), failure(1, 2), failure(1, 3)], [], ctx);
  assert.equal(result.cost, COSTS.drunk);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["drunk"]);
  assert.deepEqual(
    [...result.explanations.values()].map((item) => item.cost),
    [COSTS.drunk, 0, 0],
  );
});

test("poisoning the same target on later nights costs less than the first night", () => {
  // An outsider claim cannot be the drunk, so only poisoning explains it.
  const ctx = context(seats(7), { 2: roles.butler });
  const result = explainWorld(world(5, [6]), [failure(2, 1), failure(2, 2), failure(2, 3)], [], ctx);
  assert.equal(result.cost, COSTS.poisonFirstNight + 2 * COSTS.poisonRepeatNight);
  assert.equal(result.hypotheses.length, 1);
  assert.equal(result.hypotheses[0].type, "poisoned");
  assert.deepEqual(result.hypotheses[0].nights, ["第1夜", "第2夜", "第3夜"]);
});

test("one poison source cannot poison two players on the same night", () => {
  const ctx = context(seats(7), { 1: roles.butler, 2: roles.butler });
  const result = explainWorld(world(5, [6]), [failure(1, 1), failure(2, 1)], [], ctx);
  const types = result.hypotheses.map((item) => item.type).sort();
  assert.deepEqual(types, ["poisoned", "unexplained"]);
  assert.equal(result.cost, COSTS.poisonFirstNight + COSTS.unexplained);
});

test("poisoning needs a minion seat when the only poison source is a minion", () => {
  const ctx = context(seats(5), { 2: roles.butler });
  const result = explainWorld(world(5, []), [failure(2, 1)], [], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["unexplained"]);
  assert.equal(result.cost, COSTS.unexplained);
});

test("manual marks: drunk/poisoned is cheapest, sober forbids malfunction", () => {
  const marked = context(seats(7, { 1: { condition: "poisoned" } }), { 1: roles.fortuneTeller });
  const markedResult = explainWorld(world(5, [6]), [failure(1, 1), failure(1, 2)], [], marked);
  assert.equal(markedResult.cost, COSTS.markedMalfunction);
  assert.equal(markedResult.hypotheses[0].type, "marked_poison");

  const sober = context(seats(7, { 1: { condition: "sober" } }), { 1: roles.fortuneTeller });
  const soberResult = explainWorld(world(5, [6]), [failure(1, 1)], [], sober);
  assert.deepEqual(soberResult.hypotheses.map((item) => item.type), ["unexplained"]);
});

test("an evil source's false information is charged once per source", () => {
  const ctx = context(seats(7), { 5: roles.fortuneTeller });
  const result = explainWorld(world(5, [6]), [failure(5, 1), failure(5, 2), failure(6, 1)], [], ctx);
  assert.equal(result.cost, 2 * COSTS.evilFalseInfo);
  assert.deepEqual(result.hypotheses.map((item) => `${item.type}:${item.seat}:${item.covers.length}`), [
    "evil_lie:5:2",
    "evil_lie:6:1",
  ]);
});

test("duplicate claims need a drunk, and are infeasible when no claimant can be the drunk", () => {
  const ctx = context(seats(7), { 1: roles.fortuneTeller, 2: roles.fortuneTeller });
  const { requirements, violations } = checkHardConstraints(world(5, [6]), ctx);
  assert.equal(violations.length, 0);
  assert.equal(requirements.length, 1);
  const result = explainWorld(world(5, [6]), [], requirements, ctx);
  assert.equal(result.cost, COSTS.drunk);
  assert.match(result.hypotheses[0].text, /重复声明占卜师/);

  // One claimant is evil: no duplicate to explain.
  assert.deepEqual(checkHardConstraints(world(1, [6]), ctx), { requirements: [], violations: [] });

  // Outsider claimants cannot be the drunk.
  const butlers = context(seats(7), { 1: roles.butler, 2: roles.butler });
  const blocked = checkHardConstraints(world(5, [6]), butlers);
  assert.equal(blocked.requirements.length, 0);
  assert.equal(blocked.violations.length, 1);
  assert.equal(blocked.violations[0].type, "duplicate_claim");
});

test("the solver stops at its node budget and keeps a complete cover", () => {
  // Eight townsfolk failing on the same nights: many drunk/poison combinations to search.
  const players = seats(12);
  const roleBySeat = Object.fromEntries(players.map((player) => [player.seat, roles.fortuneTeller]));
  const ctx = context(players, roleBySeat);
  const failures = [];
  for (let seat = 1; seat <= 8; seat += 1) {
    failures.push(failure(seat, 1), failure(seat, 2));
  }

  const exact = explainWorld(world(10, [11, 12]), failures, [], ctx);
  const capped = explainWorld(world(10, [11, 12]), failures, [], ctx, { nodeLimit: 2 });
  assert.equal(exact.fallback, false);
  assert.equal(capped.fallback, true);
  assert.equal(capped.explanations.size, failures.length);
  assert.ok(Number.isFinite(capped.cost));
  assert.ok(capped.cost >= exact.cost);
});

test("the exact search beats the greedy start when the greedy choice is wrong", () => {
  // Outsider claims (no drunk). Greedy, in order, poisons 1 on night 1, then cannot poison 2 on
  // night 1 (one target per night) and leaves it unexplained: 8 + 30 + 8 + 3.
  // Cheaper: leave 1's single failure unexplained and poison 2 on nights 1-3: 30 + 8 + 3 + 3.
  const ctx = context(seats(7), { 1: roles.butler, 2: roles.butler });
  const failures = [failure(1, 1), failure(2, 1), failure(2, 2), failure(2, 3)];
  const result = explainWorld(world(5, [6]), failures, [], ctx);
  assert.equal(result.cost, COSTS.unexplained + COSTS.poisonFirstNight + 2 * COSTS.poisonRepeatNight);
  assert.equal(result.fallback, false);
  const greedy = explainWorld(world(5, [6]), failures, [], ctx, { nodeLimit: 0 });
  assert.equal(greedy.cost, 2 * COSTS.poisonFirstNight + COSTS.unexplained + COSTS.poisonRepeatNight);
});

test("analyzeWorlds keeps infeasible worlds after the feasible ones and counts them", () => {
  const game = {
    playerCount: 5,
    timeline: [],
    dayRecords: [],
    players: Array.from({ length: 5 }, (_, index) => ({
      id: `p${index + 1}`,
      seat: index + 1,
      status: "alive",
      claim: index < 2 ? "管家" : "",
    })),
  };
  const analysis = analyzeWorlds(game, { roles: [roles.butler], scripts: [] });
  // 5 players: 1 demon + 1 minion, 20 worlds. Worlds where neither 1 nor 2 is evil: 3 seats -> 6.
  assert.equal(analysis.worldsChecked, 20);
  assert.equal(analysis.infeasibleCount, 6);
  const firstInfeasible = analysis.results.findIndex((result) => !result.feasible);
  assert.equal(firstInfeasible, 14);
  assert.ok(analysis.results.slice(firstInfeasible).every((result) => !result.feasible));
  assert.equal(analysis.results[firstInfeasible].classification, "infeasible");
  assert.equal(analysis.results[firstInfeasible].matchScore, 1);
  assert.match(analysis.results[firstInfeasible].violations[0].text, /管家/);
});

test("unphased (v2) rows of different players get separate poison slots", () => {
  const ctx = context(seats(7), { 1: roles.butler, 2: roles.butler });
  // Both are row 1 of their player, but different players' rows: both can be poisoned.
  const v2 = [
    { id: "a", sourceSeat: 1, rowIndex: 1, phase: null },
    { id: "b", sourceSeat: 2, rowIndex: 1, phase: null },
  ];
  const separate = explainWorld(world(5, [6]), v2, [], ctx);
  assert.equal(separate.cost, 2 * COSTS.poisonFirstNight);
  assert.deepEqual(separate.hypotheses.map((item) => item.type), ["poisoned", "poisoned"]);
});

test("at most one drunk per world", () => {
  const ctx = context(seats(7), { 1: roles.fortuneTeller, 2: roles.fortuneTeller, 3: roles.fortuneTeller });
  const result = explainWorld(world(5, [6]), [failure(1, 1), failure(2, 2), failure(3, 3)], [], ctx);
  const types = result.hypotheses.map((item) => item.type).sort();
  assert.deepEqual(types, ["drunk", "poisoned", "poisoned"]);
  assert.equal(result.cost, COSTS.drunk + 2 * COSTS.poisonFirstNight);
});

test("two duplicate claims cannot both be explained by the single drunk", () => {
  const ctx = context(seats(7), {
    1: roles.fortuneTeller,
    2: roles.fortuneTeller,
    3: { id: "chef", name: "厨师", type: "townsfolk" },
    4: { id: "chef", name: "厨师", type: "townsfolk" },
  });
  const { requirements, violations } = checkHardConstraints(world(5, [6]), ctx);
  assert.equal(violations.length, 0);
  assert.equal(requirements.length, 2);
  const result = explainWorld(world(5, [6]), [], requirements, ctx);
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].type, "duplicate_claim");
});

test("notes hinting at poison allow a per-seat malfunction but not a drunk", () => {
  const hinted = context(seats(7, { 2: { notes: "可能中毒" } }), { 2: roles.butler, 3: roles.butler }, { poison: false });
  const result = explainWorld(world(5, [6]), [failure(2, 1), failure(2, 2)], [], hinted);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["possible_poison"]);
  assert.equal(result.cost, COSTS.hintedMalfunction);
  assert.equal(hinted.seatInfo.get(2).canBeDrunk, false);
});

test("a demon claiming Vortox explains each townsfolk failure separately, as before", () => {
  const ctx = context(seats(7, { 5: { claim: "涡流" } }), {
    1: roles.fortuneTeller,
    5: { id: "vortox", name: "涡流", type: "demon" },
  }, { poison: false });
  const result = explainWorld(world(5, [6]), [failure(1, 1), failure(1, 2)], [], ctx, { maxDrunks: 0 });
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["global_false_info", "global_false_info"]);
  assert.equal(result.cost, 2 * COSTS.vortoxFalseInfo);
});

test("past the cutoff the greedy cover is kept and flagged approximate", () => {
  const ctx = context(seats(7), { 1: roles.butler, 2: roles.butler });
  const failures = [failure(1, 1), failure(2, 1), failure(2, 2), failure(2, 3)];
  const cut = explainWorld(world(5, [6]), failures, [], ctx, { cutoff: 0 });
  assert.equal(cut.approximate, true);
  assert.equal(cut.nodes, 0);
  assert.equal(cut.cost, 2 * COSTS.poisonFirstNight + COSTS.unexplained + COSTS.poisonRepeatNight);
  const exact = explainWorld(world(5, [6]), failures, [], ctx);
  assert.equal(exact.approximate, false);
});

test("analyzeWorlds reports how each world was solved", () => {
  const game = {
    playerCount: 5,
    timeline: [],
    dayRecords: [],
    players: Array.from({ length: 5 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, status: "alive" })),
  };
  const analysis = analyzeWorlds(game, { roles: [], scripts: [] });
  analysis.results.forEach((result) => {
    assert.equal(typeof result.solverFallback, "boolean");
    assert.equal(typeof result.approximate, "boolean");
    assert.ok(Array.isArray(result.hypotheses));
    assert.equal(result.feasible, true);
  });
});

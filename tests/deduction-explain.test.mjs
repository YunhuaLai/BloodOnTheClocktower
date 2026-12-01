import test from "node:test";
import assert from "node:assert/strict";
import { analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { checkHardConstraints, findClaimGroups } from "../frontend/scripts/deduction/constraints.js";
import { COSTS } from "../frontend/scripts/deduction/costs.js";
import { collectEffects } from "../frontend/scripts/deduction/effects.js";
import { buildSeatInfo, explainWorld } from "../frontend/scripts/deduction/explain.js";
import { generateWorlds, makeWorld } from "../frontend/scripts/deduction/worlds.js";

function effect(type, fields = {}) {
  return { type, ...fields };
}

function role(id, name, type, worldEffects = null) {
  return worldEffects
    ? { id, name, type, abilityData: { deduction: { status: "world_effect", worldEffects } } }
    : { id, name, type };
}

const roles = {
  fortuneTeller: role("ft", "占卜师", "townsfolk"),
  chef: role("chef", "厨师", "townsfolk"),
  butler: role("butler", "管家", "outsider"),
  poisoner: role("poisoner", "投毒者", "minion", [effect("malfunction_source", { scope: "one_player_per_night" })]),
  drunk: role("drunk", "酒鬼", "outsider", [effect("self_malfunction")]),
  baron: role("baron", "男爵", "minion", [effect("setup_modifier", { outsiderDelta: [2] })]),
  spy: role("spy", "间谍", "minion", [effect("misregistration", { registersAs: ["good", "townsfolk", "outsider"] })]),
  recluse: role("recluse", "陌客", "outsider", [effect("misregistration", { registersAs: ["evil", "minion", "demon"] })]),
  vortox: role("vortox", "涡流", "demon", [effect("global_info_rule", { rule: "townsfolk_info_false" })]),
};

const standardPool = [roles.poisoner, roles.drunk];

function world(demonSeat, minionSeats) {
  return makeWorld(demonSeat, minionSeats, [demonSeat, ...minionSeats]);
}

function context(players, roleBySeat, { pool = standardPool, playerCount = players.length } = {}) {
  const seatInfo = buildSeatInfo(players, (player) => roleBySeat[player.seat] || null);
  return {
    game: { playerCount },
    seatInfo,
    claimGroups: findClaimGroups(seatInfo),
    effects: collectEffects(pool),
  };
}

function seats(count, extra = {}) {
  return Array.from({ length: count }, (_, index) => ({ seat: index + 1, status: "alive", ...(extra[index + 1] || {}) }));
}

function failure(seat, night, id = `${seat}:${night}`) {
  return { id, sourceSeat: seat, rowIndex: night, phase: night ? { type: "night", number: night } : null };
}

// 8 players: 5 townsfolk and 1 outsider slot (free unless someone good claims an outsider).
const eight = (roleBySeat, options) => context(seats(8), roleBySeat, options);

test("one drunk hypothesis covers every failure of the same source", () => {
  const ctx = eight({ 1: roles.fortuneTeller });
  const result = explainWorld(world(7, [8]), [failure(1, 1), failure(1, 2), failure(1, 3)], ctx);
  assert.equal(result.cost, COSTS.drunk);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["drunk"]);
  assert.deepEqual(
    [...result.explanations.values()].map((item) => item.cost),
    [COSTS.drunk, 0, 0],
  );
});

test("poisoning the same target on later nights costs less than the first night", () => {
  // An outsider claim cannot be the drunk, so only poisoning explains it.
  const ctx = eight({ 2: roles.butler });
  const result = explainWorld(world(7, [8]), [failure(2, 1), failure(2, 2), failure(2, 3)], ctx);
  assert.equal(result.cost, COSTS.poisonFirstNight + 2 * COSTS.poisonRepeatNight);
  assert.equal(result.hypotheses.length, 1);
  assert.equal(result.hypotheses[0].type, "poisoned");
  assert.deepEqual(result.hypotheses[0].nights, ["第1夜", "第2夜", "第3夜"]);
  assert.match(result.hypotheses[0].text, /投毒者/);
});

test("one poison source cannot poison two players on the same night", () => {
  const ctx = eight({ 1: roles.butler, 2: roles.butler }, { pool: [roles.poisoner] });
  const result = explainWorld(world(7, [8]), [failure(1, 1), failure(2, 1)], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type).sort(), ["poisoned", "unexplained"]);
  assert.equal(result.cost, COSTS.poisonFirstNight + COSTS.unexplained);
});

test("unphased (v2) rows of different players get separate poison slots", () => {
  const ctx = eight({ 1: roles.butler, 2: roles.butler }, { pool: [roles.poisoner] });
  // Both are row 1 of their player, but different players' rows: both can be poisoned.
  const v2 = [
    { id: "a", sourceSeat: 1, rowIndex: 1, phase: null },
    { id: "b", sourceSeat: 2, rowIndex: 1, phase: null },
  ];
  const result = explainWorld(world(7, [8]), v2, ctx);
  assert.equal(result.cost, 2 * COSTS.poisonFirstNight);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["poisoned", "poisoned"]);
});

test("without a drunk-type role in the pool nobody can be the drunk", () => {
  const ctx = eight({ 1: roles.fortuneTeller }, { pool: [] });
  const result = explainWorld(world(7, [8]), [failure(1, 1)], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["unexplained"]);
  assert.equal(result.cost, COSTS.unexplained);
});

test("at most one drunk per drunk-type role and free outsider slot", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: roles.fortuneTeller, 3: roles.chef }, { pool: [roles.drunk] });
  const result = explainWorld(world(7, [8]), [failure(1, 1), failure(3, 3)], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type).sort(), ["drunk", "unexplained"]);

  // A good outsider claim fills the only outsider slot: no room for a drunk.
  const full = eight({ 1: roles.fortuneTeller, 2: roles.butler }, { pool: [roles.drunk] });
  const blocked = explainWorld(world(7, [8]), [failure(1, 1)], full);
  assert.deepEqual(blocked.hypotheses.map((item) => item.type), ["unexplained"]);
});

test("manual marks: drunk/poisoned is cheapest, sober forbids malfunction", () => {
  const marked = context(seats(8, { 1: { condition: "poisoned" } }), { 1: roles.fortuneTeller });
  const markedResult = explainWorld(world(7, [8]), [failure(1, 1), failure(1, 2)], marked);
  assert.equal(markedResult.cost, COSTS.markedMalfunction);
  assert.equal(markedResult.hypotheses[0].type, "marked_poison");

  const sober = context(seats(8, { 1: { condition: "sober" } }), { 1: roles.fortuneTeller });
  const soberResult = explainWorld(world(7, [8]), [failure(1, 1)], sober);
  assert.deepEqual(soberResult.hypotheses.map((item) => item.type), ["unexplained"]);
});

test("notes hinting at poison allow a per-seat malfunction but not a drunk", () => {
  const hinted = context(seats(8, { 2: { notes: "可能中毒" } }), { 2: roles.butler }, { pool: [] });
  const result = explainWorld(world(7, [8]), [failure(2, 1), failure(2, 2)], hinted);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["possible_poison"]);
  assert.equal(result.cost, COSTS.genericMalfunction);
  assert.equal(hinted.seatInfo.get(2).canBeDrunk, false);
});

test("a poison_drunk role without worldEffects allows the dearer generic malfunction", () => {
  const coarse = { id: "sailor", name: "水手", type: "townsfolk", abilityData: { deduction: { effectType: "poison_drunk" } } };
  assert.equal(collectEffects([coarse]).genericMalfunction, true);
  assert.equal(collectEffects([roles.poisoner]).genericMalfunction, false);
  const ctx = eight({ 2: roles.butler }, { pool: [coarse] });
  const result = explainWorld(world(7, [8]), [failure(2, 1)], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["possible_poison"]);
  assert.ok(COSTS.genericMalfunction > COSTS.poisonFirstNight);
});

test("an evil source's false information is charged once per source", () => {
  const ctx = eight({ 7: roles.fortuneTeller });
  const result = explainWorld(world(7, [8]), [failure(7, 1), failure(7, 2), failure(8, 1)], ctx);
  assert.equal(result.cost, 2 * COSTS.evilFalseInfo);
  assert.deepEqual(result.hypotheses.map((item) => `${item.type}:${item.seat}:${item.covers.length}`), [
    "evil_lie:7:2",
    "evil_lie:8:1",
  ]);
});

test("duplicate claims need the drunk, and are infeasible when there is no outsider slot for one", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: roles.fortuneTeller });
  const constraints = checkHardConstraints(world(7, [8]), ctx);
  assert.equal(constraints.violations.length, 0);
  assert.equal(constraints.requirements.length, 1);
  const result = explainWorld(world(7, [8]), [], ctx);
  assert.equal(result.cost, COSTS.drunk);
  assert.match(result.hypotheses[0].text, /重复声明占卜师/);

  // One claimant is evil: no duplicate to explain.
  assert.equal(checkHardConstraints(world(1, [8]), ctx).requirements.length, 0);

  // 7 players have no outsider slot, so neither claimant can be the drunk.
  const seven = context(seats(7), { 1: roles.fortuneTeller, 2: roles.fortuneTeller });
  const blocked = explainWorld(world(6, [7]), [], seven);
  assert.equal(blocked.violations.length, 1);
  assert.equal(blocked.violations[0].type, "duplicate_claim");
});

test("two duplicate claims cannot both be explained by the single drunk", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: roles.fortuneTeller, 3: roles.chef, 4: roles.chef });
  const result = explainWorld(world(7, [8]), [], ctx);
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].type, "duplicate_claim");
});

test("good outsider claims beyond the slots need a setup modifier, which takes a minion seat", () => {
  const claims = {
    1: roles.butler,
    2: role("saint", "圣徒", "outsider"),
    3: role("klutz", "呆瓜", "outsider"),
    4: roles.chef,
  };
  const withoutBaron = eight(claims, { pool: [roles.poisoner] });
  const blocked = explainWorld(world(7, [8]), [], withoutBaron);
  assert.equal(blocked.violations[0].type, "outsider_count");

  const withBaron = eight(claims, { pool: [roles.poisoner, roles.baron] });
  const explained = explainWorld(world(7, [8]), [failure(4, 1)], withBaron);
  assert.deepEqual(explained.violations, []);
  const types = explained.hypotheses.map((item) => item.type);
  assert.ok(types.includes("setup_modifier"));
  // The only minion is the Baron, so it cannot also be the Poisoner.
  assert.ok(!types.includes("poisoned"));
  assert.ok(types.includes("unexplained"));
});

test("good townsfolk claims beyond the slots require the drunk among them", () => {
  // 8 players: 6 good townsfolk claims for 5 townsfolk slots; the free outsider slot is the drunk.
  const claims = Object.fromEntries(
    [1, 2, 3, 4, 5, 6].map((seat) => [seat, role(`t${seat}`, `镇民${seat}`, "townsfolk")]),
  );
  const ctx = eight(claims);
  const constraints = checkHardConstraints(world(7, [8]), ctx);
  assert.equal(constraints.requirements[0].type, "townsfolk_count");
  const result = explainWorld(world(7, [8]), [], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["drunk"]);
  assert.match(result.hypotheses[0].text, /镇民的人数超过/);
});

test("a claimed Recluse may register as evil for a small per-observation cost", () => {
  const ctx = eight({ 1: roles.chef, 2: roles.recluse }, { pool: [roles.recluse] });
  // 1 says 2 and 7 are on the same team; 7 is the demon and 2 is a good Recluse.
  const observation = {
    id: "o1",
    sourceSeat: 1,
    rowIndex: 1,
    phase: { type: "night", number: 1 },
    kind: "team_relation",
    targets: [2, 7],
    value: true,
  };
  const result = explainWorld(world(7, [8]), [observation], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["misregister"]);
  assert.equal(result.cost, COSTS.misregisterClaimed);
});

test("a hidden Spy takes the only minion seat, so it cannot also poison", () => {
  // 1 is marked sober, so only a misregistration can explain 1's answer.
  const ctx = context(seats(8, { 1: { condition: "sober" } }), { 1: roles.chef, 2: roles.butler }, {
    pool: [roles.spy, roles.poisoner],
  });
  // 1's "8 is good" is wrong unless the Spy (8) registers as good.
  const spyObservation = {
    id: "o1",
    sourceSeat: 1,
    rowIndex: 1,
    phase: { type: "night", number: 1 },
    kind: "good_player",
    targetSeat: 8,
  };
  const alone = explainWorld(world(7, [8]), [spyObservation], ctx);
  assert.deepEqual(alone.hypotheses.map((item) => item.type), ["misregister"]);
  assert.equal(alone.cost, COSTS.misregisterHidden);

  // 2's wrong answer as well: one minion cannot be both the Spy and the Poisoner.
  const both = explainWorld(world(7, [8]), [spyObservation, failure(2, 1)], ctx);
  const types = both.hypotheses.map((item) => item.type);
  assert.ok(!(types.includes("misregister") && types.includes("poisoned")), types.join(","));
  assert.ok(types.includes("unexplained"));
});

test("a global information rule is charged once for every townsfolk failure", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: roles.chef }, { pool: [roles.vortox] });
  const result = explainWorld(world(7, [8]), [failure(1, 1), failure(1, 2), failure(2, 1)], ctx);
  assert.deepEqual(result.hypotheses.map((item) => item.type), ["global_info_rule"]);
  assert.equal(result.cost, COSTS.globalInfoRule);
});

test("the solver stops at its node budget and keeps a complete cover", () => {
  const players = seats(12);
  const roleBySeat = Object.fromEntries(players.map((player) => [player.seat, roles.butler]));
  const ctx = context(players, roleBySeat, { pool: [roles.poisoner, roles.baron] });
  const failures = [];
  for (let seat = 1; seat <= 8; seat += 1) {
    failures.push(failure(seat, 1), failure(seat, 2), failure(seat, 3));
  }

  const exact = explainWorld(world(10, [11, 12]), failures, ctx);
  const capped = explainWorld(world(10, [11, 12]), failures, ctx, { nodeLimit: 2 });
  assert.equal(capped.fallback, true);
  assert.equal(capped.approximate, true);
  assert.equal(capped.explanations.size, failures.length);
  assert.ok(Number.isFinite(capped.cost));
  assert.ok(capped.cost >= exact.cost);
});

test("the exact search beats the greedy start when the greedy choice is wrong", () => {
  // Outsider claims (no drunk). Greedy, in order, poisons 1 on night 1, then cannot poison 2 on
  // night 1 (one target per night) and leaves it unexplained: 8 + 30 + 8 + 3.
  // Cheaper: leave 1's single failure unexplained and poison 2 on nights 1-3: 30 + 8 + 3 + 3.
  const ctx = eight({ 1: roles.butler, 2: roles.butler }, { pool: [roles.poisoner] });
  const failures = [failure(1, 1), failure(2, 1), failure(2, 2), failure(2, 3)];
  const result = explainWorld(world(7, [8]), failures, ctx);
  assert.equal(result.cost, COSTS.unexplained + COSTS.poisonFirstNight + 2 * COSTS.poisonRepeatNight);
  assert.equal(result.fallback, false);
  const greedy = explainWorld(world(7, [8]), failures, ctx, { nodeLimit: 0 });
  assert.equal(greedy.cost, 2 * COSTS.poisonFirstNight + COSTS.unexplained + COSTS.poisonRepeatNight);

  const cut = explainWorld(world(7, [8]), failures, ctx, { cutoff: 0 });
  assert.equal(cut.approximate, true);
  assert.equal(cut.nodes, 0);
  assert.equal(cut.cost, greedy.cost);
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
  // 5 players have no outsider slot: a world with a good 管家 claimant breaks the count. Only the
  // 2 worlds where 1 and 2 are both evil are feasible.
  assert.equal(analysis.worldsChecked, 20);
  assert.equal(analysis.infeasibleCount, 18);
  const firstInfeasible = analysis.results.findIndex((result) => !result.feasible);
  assert.equal(firstInfeasible, 2);
  assert.ok(analysis.results.slice(firstInfeasible).every((result) => !result.feasible));
  assert.equal(analysis.results[firstInfeasible].classification, "infeasible");
  assert.equal(analysis.results[firstInfeasible].matchScore, 1);
  assert.match(analysis.results[firstInfeasible].violations[0].text, /外来者/);
  analysis.results.forEach((result) => {
    assert.equal(typeof result.solverFallback, "boolean");
    assert.equal(typeof result.approximate, "boolean");
    assert.ok(Array.isArray(result.hypotheses));
  });
});

test("after a star-pass the only minion is the demon and can no longer poison", () => {
  const imp = role("imp", "小恶魔", "demon", [
    effect("demon_succession", { trigger: "self_kill_at_night", successor: "any_minion" }),
  ]);
  const players = seats(8, { 3: { status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } } });
  const ctx = context(players, { 1: roles.butler }, { pool: [roles.poisoner, imp] });
  const variant = generateWorlds({ playerCount: 8 }, players, ctx.effects).worlds.find(
    (item) => item.succession?.fromSeat === 3 && item.succession.toSeat === 6 && item.minionSeats.length === 1,
  );
  const before = explainWorld(variant, [failure(1, 1)], ctx);
  assert.ok(before.hypotheses.some((item) => item.type === "poisoned"), "night 1: 6 is still the Poisoner");
  const after = explainWorld(variant, [failure(1, 3)], ctx);
  assert.ok(!after.hypotheses.some((item) => item.type === "poisoned"), "night 3: 6 is the Imp");
  assert.ok(after.hypotheses.some((item) => item.type === "unexplained"));
});

test("claim counts are not enforced when the pool has a setup role without a world effect", () => {
  const godfather = { id: "godfather", name: "教父", type: "minion", setup: true };
  const claims = { 1: roles.butler, 2: role("saint", "圣徒", "outsider") };
  assert.equal(collectEffects([roles.poisoner, godfather]).countsReliable, false);
  assert.equal(collectEffects([roles.poisoner, roles.baron, roles.drunk]).countsReliable, true);
  const strict = explainWorld(world(7, [8]), [], eight(claims, { pool: [roles.poisoner] }));
  assert.equal(strict.violations[0].type, "outsider_count");
  const lenient = explainWorld(world(7, [8]), [], eight(claims, { pool: [roles.poisoner, godfather] }));
  assert.deepEqual(lenient.violations, []);
});

test("the greedy start meets duplicate claims before spending the drunk on a failure", () => {
  // 3 and 4 both claim 占卜师; 3 also has a failure. Greedy must keep the drunk for the duplicate.
  const ctx = eight({ 3: roles.fortuneTeller, 4: roles.fortuneTeller, 5: roles.chef }, { pool: [roles.drunk] });
  const greedy = explainWorld(world(7, [8]), [failure(5, 1)], ctx, { nodeLimit: 0 });
  assert.deepEqual(greedy.violations, []);
  assert.deepEqual(greedy.hypotheses.map((item) => item.type).sort(), ["drunk", "unexplained"]);
});

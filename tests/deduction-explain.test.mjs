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

test("manual marks: drunk/poisoned is cheapest, sober makes every malfunction dearer, once", () => {
  const marked = context(seats(8, { 1: { condition: "poisoned" } }), { 1: roles.fortuneTeller });
  const markedResult = explainWorld(world(7, [8]), [failure(1, 1), failure(1, 2)], marked);
  assert.equal(markedResult.cost, COSTS.markedMalfunction);
  assert.equal(markedResult.hypotheses[0].type, "marked_poison");

  const sober = context(seats(8, { 1: { condition: "sober" } }), { 1: roles.fortuneTeller });
  const soberResult = explainWorld(world(7, [8]), [failure(1, 1)], sober);
  assert.deepEqual(soberResult.hypotheses.map((item) => item.type), ["drunk"]);
  assert.equal(soberResult.cost, COSTS.drunk + COSTS.markedSober);
  assert.equal(soberResult.hypotheses[0].cost, soberResult.cost);
  assert.match(soberResult.hypotheses[0].text, /（1号标了「清」，成本更高）$/);

  // Poisoned on two nights and marked sober since: one charge. The mark of another player costs nothing.
  const recovered = context(seats(8, { 2: { condition: "sober" }, 3: { condition: "sober" } }), { 2: roles.butler });
  const twice = explainWorld(world(7, [8]), [failure(2, 1), failure(2, 2)], recovered);
  assert.equal(twice.cost, COSTS.poisonFirstNight + COSTS.poisonRepeatNight + COSTS.markedSober);
  assert.deepEqual(twice.hypotheses.map(({ text }) => text), ["假设2号在第1夜、第2夜被投毒者下毒（2号标了「清」，成本更高）"]);
  // The duplicate claim makes one of them the drunk: the one not marked, at the usual price.
  const twins = context(seats(8, { 1: { condition: "sober" } }), { 1: roles.chef, 2: roles.chef });
  const twin = explainWorld(world(7, [8]), [], twins);
  assert.deepEqual(twin.hypotheses.map((item) => [item.type, item.seat, item.cost]), [["drunk", 2, COSTS.drunk]]);
});

test("what the user supposes goes before the sober mark", () => {
  const supposed = (rule) => {
    const ctx = context(seats(8, { 1: { condition: "sober" } }), { 1: roles.fortuneTeller });
    ctx.rules = [{ seats: [1], ...rule }];
    return explainWorld(world(7, [8]), [failure(1, 1)], ctx);
  };
  const drunk = supposed({ kind: "drunk" });
  assert.deepEqual(drunk.violations, []);
  assert.equal(drunk.cost, COSTS.drunk);
  const poisoned = supposed({ kind: "poison", value: 1 });
  assert.deepEqual(poisoned.violations, []);
  assert.equal(poisoned.cost, COSTS.poisonFirstNight);
  assert.doesNotMatch(poisoned.hypotheses[0].text, /「清」/);
  // Ruling one explanation out is not to suppose the other.
  assert.equal(supposed({ kind: "drunk", forbid: true }).cost, COSTS.poisonFirstNight + COSTS.markedSober);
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
  // 1 is marked sober, so a misregistration explains 1's answer for less than a poisoning.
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

// 8 players, 7 the demon, 8 the minion: "a and b are on the same team".
function sameTeam(id, source, targets, value) {
  return { id, sourceSeat: source, rowIndex: 1, phase: { type: "night", number: 1 }, kind: "team_relation", targets, value };
}

const vortoxOrPo = [roles.vortox, role("po", "珀", "demon")];
const typesOf = (result) => result.hypotheses.map((item) => item.type).sort();

test("a Vortox cannot explain a failure while other townsfolk information holds", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: roles.chef, 3: roles.butler }, { pool: vortoxOrPo });
  const wrong = sameTeam("wrong", 1, [3, 7], true);
  const right = sameTeam("right", 2, [3, 7], false);
  const alone = explainWorld(world(7, [8]), [wrong], ctx, { held: [] });
  assert.deepEqual(typesOf(alone), ["global_info_rule"]);

  // 2's answer cannot be false in this world: a Vortox would need that explained too.
  const contradicted = explainWorld(world(7, [8]), [wrong], ctx, { held: [right] });
  assert.deepEqual(typesOf(contradicted), ["unexplained"]);
  assert.equal(contradicted.cost, COSTS.unexplained);
  assert.deepEqual([...contradicted.contradictable], ["right"]);

  // The same answer from an outsider, or from an evil player, is no townsfolk information.
  const outsider = explainWorld(world(7, [8]), [wrong], ctx, { held: [{ ...right, sourceSeat: 3 }] });
  assert.deepEqual(typesOf(outsider), ["global_info_rule"]);
  const evil = explainWorld(world(2, [8]), [sameTeam("wrong", 1, [2, 3], true)], ctx, { held: [right] });
  assert.deepEqual(typesOf(evil), ["global_info_rule"]);
});

test("information that may as well be false does not contradict a Vortox", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: roles.chef, 3: roles.butler }, { pool: vortoxOrPo });
  const wrong = sameTeam("wrong", 1, [3, 7], true);
  const shown = (seat) => ({ ...sameTeam("shown", 2, [seat, 5]), kind: "role_in_group", role: roles.butler });
  // "4 or 5 is the 管家": both are good, but neither claims it. "3 or 5 is": 3 does.
  assert.deepEqual(typesOf(explainWorld(world(7, [8]), [wrong], ctx, { held: [shown(4)] })), ["global_info_rule"]);
  assert.deepEqual(typesOf(explainWorld(world(7, [8]), [wrong], ctx, { held: [shown(3)] })), ["unexplained"]);
});

test("what an ability did is no information: a Vortox neither explains nor contradicts it", () => {
  const ctx = eight({ 1: roles.fortuneTeller, 2: role("slayer", "猎手", "townsfolk") }, { pool: vortoxOrPo });
  const wrong = sameTeam("wrong", 1, [3, 7], true);
  const shot = (seat, value) => ({ ...sameTeam("shot", 2, [seat], value), kind: "demon_in_group", information: false });
  // "3 did not die" holds and cannot be false. As information it would rule the Vortox out.
  const held = explainWorld(world(7, [8]), [wrong], ctx, { held: [shot(3, false)] });
  assert.deepEqual(typesOf(held), ["global_info_rule"]);
  assert.equal(held.contradictable.size, 0);
  const told = explainWorld(world(7, [8]), [wrong], ctx, { held: [{ ...shot(3, false), information: undefined }] });
  assert.deepEqual(typesOf(told), ["unexplained"]);
  // "3 died" is false in this world, and a Vortox does not kill for the Slayer.
  assert.deepEqual(typesOf(explainWorld(world(7, [8]), [shot(3, true)], ctx)), ["unexplained"]);
});

test("a Vortox does not explain an answer that is true in spite of the ability's own error", () => {
  const ctx = eight({ 1: role("tiefling", "提夫林", "townsfolk") }, { pool: vortoxOrPo });
  // 1 chose the evil 8: the ability gives a wrong number. 7 is the one evil player in between.
  const count = (value) => ({
    ...sameTeam("count", 1, [2, 3, 4, 5, 6, 7], value), kind: "clockwise_evil_count", targetSeat: 8, wrongIfTargetEvil: true,
  });
  const wrong = sameTeam("wrong", 2, [3, 7], true);
  assert.deepEqual(typesOf(explainWorld(world(7, [8]), [count(1)], ctx)), ["unexplained"]);
  const both = eight({ 1: role("tiefling", "提夫林", "townsfolk"), 2: roles.chef }, { pool: vortoxOrPo });
  assert.deepEqual(typesOf(explainWorld(world(7, [8]), [wrong], both, { held: [count(2)] })), ["global_info_rule"]);
});

test("the drunk is no townsfolk: their information may hold under a Vortox", () => {
  const claims = { 1: roles.fortuneTeller, 2: roles.chef, 4: role("monk", "僧侣", "townsfolk") };
  const ctx = eight(claims, { pool: [...vortoxOrPo, roles.drunk] });
  const failures = [sameTeam("a", 1, [3, 7], true), sameTeam("b", 4, [3, 8], true)];
  const result = explainWorld(world(7, [8]), failures, ctx, { held: [sameTeam("right", 2, [3, 7], false)] });
  // The one drunk explains 2's true answer, the Vortox the two wrong ones.
  assert.deepEqual(typesOf(result), ["drunk", "global_info_rule"]);
  assert.equal(result.hypotheses.find((item) => item.type === "drunk").seat, 2);
  assert.equal(result.cost, COSTS.globalInfoRule + COSTS.drunk);
});

test("when the Vortox is the only demon, true townsfolk information needs an explanation", () => {
  const ctx = eight({ 2: roles.chef, 3: roles.butler }, { pool: [roles.vortox] });
  const right = sameTeam("right", 2, [3, 7], false);
  const result = explainWorld(world(7, [8]), [], ctx, { held: [right] });
  assert.deepEqual(typesOf(result), ["global_info_rule", "unexplained"]);
  assert.ok(result.explanations.has("right"));
  assert.deepEqual(typesOf(explainWorld(world(7, [8]), [], eight({}, { pool: vortoxOrPo }))), []);
});

const seer = role("seer", "占卜师", "townsfolk", [effect("red_herring", { registersAs: "demon" })]);
function reading(night, targets, value) {
  return { id: `n${night}`, sourceSeat: 1, rowIndex: night, phase: { type: "night", number: night }, kind: "demon_in_group", targets, value };
}

test("one good seat may be the red herring of a source, charged once", () => {
  const ctx = eight({ 1: seer }, { pool: [roles.poisoner] });
  const failures = [reading(1, [2, 3], true), reading(2, [2, 4], true), reading(3, [2, 5], true)];
  const result = explainWorld(world(7, [8]), failures, ctx);
  assert.deepEqual(result.hypotheses.map((item) => [item.type, item.seat, item.covers.length]), [["red_herring", 2, 3]]);
  assert.equal(result.cost, COSTS.redHerring);
  assert.match(result.hypotheses[0].text, /1号占卜师的红鲱鱼是2号/);

  // No single good seat is in both pairs of a source nobody can poison: only one can be the red herring.
  const sober = eight({ 1: seer }, { pool: [] });
  const apart = explainWorld(world(7, [8]), [reading(1, [2, 3], true), reading(2, [4, 5], true)], sober);
  assert.deepEqual(typesOf(apart), ["red_herring", "unexplained"]);
  // Evil players are never the red herring, and other roles have none.
  const evilOnly = explainWorld(world(7, [8]), [reading(1, [8, 8], true)], ctx);
  assert.deepEqual(typesOf(evilOnly), ["poisoned"]);
  const chef = explainWorld(world(7, [8]), failures, eight({ 1: roles.butler }, { pool: [roles.poisoner] }));
  assert.deepEqual(typesOf(chef), ["poisoned"]);
});

test("a red herring registers every night: an answer that denies it needs its own explanation", () => {
  const ctx = eight({ 1: seer }, { pool: [roles.poisoner] });
  const failures = [reading(1, [2, 3], true), reading(2, [2, 4], true)];
  // "No" about 2 on night 3: either 2 is the red herring and 1 was poisoned that night, or 1 was
  // poisoned on nights 1 and 2. The second is cheaper here.
  const denied = explainWorld(world(7, [8]), failures, ctx, { held: [reading(3, [2, 5], false)] });
  assert.equal(denied.cost, COSTS.poisonFirstNight + COSTS.poisonRepeatNight);
  assert.deepEqual([...denied.contradictable], ["n3"]);

  // With four wrong answers the red herring wins, and the denial is explained by a poisoning.
  const many = [1, 2, 3, 4].map((night) => reading(night, [2, night + 2], true));
  const result = explainWorld(world(7, [8]), many, ctx, { held: [reading(5, [2, 3], false)] });
  assert.equal(result.cost, COSTS.redHerring + COSTS.poisonFirstNight);
  assert.deepEqual(typesOf(result), ["poisoned", "red_herring"]);
  assert.equal(result.explanations.get("n5").type, "poisoned");
  // A denial about other seats changes nothing.
  assert.equal(explainWorld(world(7, [8]), many, ctx, { held: [reading(5, [3, 4], false)] }).cost, COSTS.redHerring);
});

test("a wrong guess about a claimed character may mean its claimant is the drunk", () => {
  // 1 guessed that 2 is the 厨师, was wrong, and 2 claims exactly that.
  const ctx = eight({ 1: roles.butler, 2: roles.chef }, { pool: [roles.drunk], playerCount: 9 });
  const wrongGuess = { id: "g", sourceSeat: 1, rowIndex: 1, phase: { type: "night", number: 2 }, kind: "role_guess", targetSeat: 2, role: roles.chef, value: false };
  const result = explainWorld(world(7, [8]), [wrongGuess], ctx);
  assert.deepEqual(result.hypotheses.map((item) => [item.type, item.seat]), [["drunk", 2]]);
  assert.equal(result.cost, COSTS.drunk);
});

// 7 the demon, 8 the minion, the drunk in the pool: 1 and 3 are supposed not to be the drunk, 2 claims the 厨师.
const washerwoman = role("washerwoman", "洗衣妇", "townsfolk");
const gambler = role("gambler", "赌徒", "townsfolk");
function character(id, source, kind, fields) {
  return { id, sourceSeat: source, rowIndex: 1, phase: { type: "night", number: 1 }, kind, ...fields };
}
function notDrunk(ctx, ...others) {
  return { ...ctx, rules: others.map((seat) => ({ kind: "drunk", seats: [seat], forbid: true })) };
}
function soberSources(pool) {
  return notDrunk(context(seats(9), { 1: gambler, 2: roles.chef, 3: washerwoman }, { pool }), 1, 3);
}

test("a target cannot be the drunk while other information shows the character they claim", () => {
  const ctx = soberSources([roles.drunk]);
  const wrongGuess = character("g", 1, "role_guess", { targetSeat: 2, role: roles.chef, value: false });
  const shown = (targets) => character("w", 3, "role_in_group", { targets, role: roles.chef });
  const explain = (held) => explainWorld(world(7, [8]), [wrongGuess], ctx, { held });

  // "2 or 7 is the 厨师": not 7, the demon, and not 2 either if 2 is the drunk.
  const denied = explain([shown([2, 7])]);
  assert.deepEqual(typesOf(denied), ["unexplained"]);
  assert.equal(denied.cost, COSTS.unexplained);
  assert.deepEqual([...denied.contradictable], ["w"]);
  // "2 or 4 is the 厨师" may be about 4.
  const other = explain([shown([2, 4])]);
  assert.deepEqual(typesOf(other), ["drunk"]);
  assert.equal(other.cost, COSTS.drunk);
});

test("a drunk needed for the claim counts contradicts what shows their character too", () => {
  // Two 厨师 claims: one of them is the drunk. 3 learnt that 2 or 7 is the 厨师, so it is 4.
  const ctx = notDrunk(context(seats(9), { 2: roles.chef, 3: washerwoman, 4: roles.chef }, { pool: [roles.drunk] }), 3);
  const shown = character("w", 3, "role_in_group", { targets: [2, 7], role: roles.chef });
  const result = explainWorld(world(7, [8]), [], ctx, { held: [shown] });
  assert.deepEqual(result.hypotheses.map((item) => [item.type, item.seat]), [["drunk", 4]]);
  assert.equal(result.cost, COSTS.drunk);
  assert.equal(result.contradicted.size, 0);
});

test("a grandmother who saw the claimed character contradicts a drunk target", () => {
  const ctx = soberSources([roles.drunk]);
  const wrongGuess = character("g", 1, "role_guess", { targetSeat: 2, role: roles.chef, value: false });
  const grandchild = character("c", 3, "good_player", { targetSeat: 2, role: roles.chef });
  const result = explainWorld(world(7, [8]), [wrongGuess], ctx, { held: [grandchild] });
  assert.deepEqual(typesOf(result), ["unexplained"]);
});

test("under a Vortox a drunk target must not make other information true", () => {
  // The Vortox is the only demon, so what the sober 1 learnt is false. 5 and 6 share a claim: one of
  // them is the drunk.
  const claims = { 1: gambler, 5: roles.fortuneTeller, 6: roles.fortuneTeller };
  const ctx = notDrunk(context(seats(9), claims, { pool: [roles.vortox, roles.drunk] }), 1);
  const about = (seat) => character("g", 1, "role_guess", { targetSeat: seat, role: claims[seat], value: false });
  const drunkOf = (result) => result.hypotheses.find((item) => item.type === "drunk")?.seat;

  // "5 is not the 占卜师" must be false: 5 is that, so 6 is the drunk.
  const result = explainWorld(world(7, [8]), [about(5)], ctx, { held: [] });
  assert.equal(drunkOf(result), 6);
  assert.equal(result.cost, COSTS.globalInfoRule + COSTS.drunk);
  const mirrored = explainWorld(world(7, [8]), [about(6)], ctx, { held: [] });
  assert.equal(drunkOf(mirrored), 5);
  assert.equal(mirrored.cost, COSTS.globalInfoRule + COSTS.drunk);
});

test("contradicted: held information that a chosen hypothesis makes false", () => {
  const ctx = eight({ 1: seer }, { pool: [roles.poisoner] });
  const many = [1, 2, 3, 4].map((night) => reading(night, [2, night + 2], true));
  const denied = explainWorld(world(7, [8]), many, ctx, { held: [reading(5, [2, 3], false)] });
  assert.deepEqual([...denied.contradicted], ["n5"]);
  // Possible, but not chosen: poisoning two nights is cheaper than the red herring.
  const poisoned = explainWorld(world(7, [8]), many.slice(0, 2), ctx, { held: [reading(5, [2, 3], false)] });
  assert.deepEqual([...poisoned.contradictable], ["n5"]);
  assert.equal(poisoned.contradicted.size, 0);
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

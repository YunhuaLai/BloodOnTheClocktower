// Roles that make others drunk or poisoned (malfunction_source): the ten of 黯月初升 and 梦殒春宵, read
// from their YAML, and what each can and cannot explain.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { findClaimGroups } from "../frontend/scripts/deduction/constraints.js";
import { COSTS } from "../frontend/scripts/deduction/costs.js";
import { collectEffects } from "../frontend/scripts/deduction/effects.js";
import { buildSeatInfo, explainWorld } from "../frontend/scripts/deduction/explain.js";
import { Problem, drunkDescriptor, hypothesisCost } from "../frontend/scripts/deduction/explain-problem.js";
import { solveCover } from "../frontend/scripts/deduction/explain-solver.js";
import { malfunctionsBy } from "../frontend/scripts/deduction/malfunction-sources.js";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { aliveEntering } from "../frontend/scripts/deduction/timeline.js";
import { makeWorld } from "../frontend/scripts/deduction/worlds.js";

const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../backend/data/library");
const load = (folder, id) => {
  const file = fs.readdirSync(path.join(LIBRARY, folder)).find((name) => name.startsWith(`${id}-`));
  return yaml.load(fs.readFileSync(path.join(LIBRARY, folder, file), "utf8"));
};
const role = (id) => load("roles", id);

const SAILOR = role("r024");
const INNKEEPER = role("r027");
const COURTIER = role("r030");
const MINSTREL = role("r032");
const GOON = role("r038");
const PUKKA = role("r045");
const PHILOSOPHER = role("r059");
const SWEETHEART = role("r068");
const VIGORMORTIS = role("r080");
const NO_DASHII = role("r082");
const VORTOX = role("r083");
const POISONER = role("r017");
const IMP = role("r021");
const BARON = role("r019");
const DRUNK = role("r015");

const townsfolk = { id: "t", name: "镇民", type: "townsfolk" };
const outsider = { id: "o", name: "外来者", type: "outsider" };

const night = (number) => ({ type: "night", number });
const day = (number) => ({ type: "day", number });
const executed = (number) => ({ status: "executed", death: { phaseType: "day", phaseNumber: number, cause: "execution" } });
const killed = (number) => ({ status: "night-dead", death: { phaseType: "night", phaseNumber: number, cause: "night" } });

function world(demonSeat, minionSeats, extra = {}) {
  return makeWorld(demonSeat, minionSeats, [demonSeat, ...minionSeats], extra);
}

// Nine players who claim townsfolk unless `claims` says otherwise (null: no claim), all alive unless `dead`.
function context(pool, { claims = {}, dead = {}, count = 9 } = {}) {
  const players = Array.from({ length: count }, (_, index) => ({
    seat: index + 1,
    status: "alive",
    ...(dead[index + 1] || {}),
  }));
  const seatInfo = buildSeatInfo(players, ({ seat }) => (seat in claims ? claims[seat] : { ...townsfolk, id: `t${seat}` }));
  return {
    game: { playerCount: count },
    seatInfo,
    claimGroups: findClaimGroups(seatInfo),
    effects: collectEffects(pool),
  };
}

function learnt(seat, phase, extra = {}) {
  return { id: `${seat}:${phase?.type}${phase?.number}`, sourceSeat: seat, rowIndex: 0, phase, ...extra };
}

// Whether the pool's only source can spoil what `seat` learnt in `phase`, everybody good being who they claim.
function spoils(ctx, inWorld, seat, phase, extra) {
  return malfunctionsBy(ctx.effects.malfunctionSources[0], learnt(seat, phase, extra), inWorld, ctx).some(({ liars }) => !liars.length);
}

const spoiltSeats = (ctx, inWorld, phase) =>
  Array.from(ctx.seatInfo.keys()).filter((seat) => !inWorld.evilSeatSet.has(seat) && spoils(ctx, inWorld, seat, phase));

const kinds = (explained) => explained.hypotheses.map(({ type }) => type);

test("黯月初升和梦殒春宵的醉毒来源都有结构化数据，不再使用通用的可能失能", () => {
  ["s002", "s003"].forEach((id) => {
    const script = load("scripts", id);
    const effects = collectEffects(script.roleIds.map(role));
    assert.equal(effects.genericMalfunction, false, script.name);
  });

  const sources = collectEffects([
    SAILOR, INNKEEPER, COURTIER, MINSTREL, GOON, PUKKA, PHILOSOPHER, SWEETHEART, VIGORMORTIS, NO_DASHII,
  ]).malfunctionSources;
  assert.deepEqual(
    sources.map((item) => [
      item.role.name, item.scope, item.victims, item.trigger, item.lasts, item.fromNight, item.victimDies, item.state,
    ]),
    [
      ["水手", "one_player_per_night", "anyone", null, "until_dusk", 1, null, "drunk"],
      ["旅店老板", "one_player_per_night", "anyone", null, "until_dusk", 2, null, "drunk"],
      ["侍臣", "one_player_per_game", "anyone", null, "three_nights", 1, null, "drunk"],
      ["吟游诗人", "every_victim", "anyone", "minion_executed", "until_tomorrow_dusk", 1, null, "drunk"],
      ["莽夫", "one_player_per_night", "choosers_of_source", null, "until_dusk", 1, null, "drunk"],
      ["普卡", "one_player_per_night", "anyone", null, "until_next_night", 1, "next_night", "poisoned"],
      ["哲学家", "one_player_per_game", "anyone", null, "while_source_alive", 1, null, "drunk"],
      ["心上人", "one_player_per_game", "anyone", "source_death", "rest_of_game", 1, null, "drunk"],
      ["亡骨魔", "one_player_per_trigger", "townsfolk_neighbours", "minion_killed_at_night", "while_source_alive", 1, null, "poisoned"],
      ["诺-达鲺", "every_victim", "townsfolk_neighbours", null, "while_source_alive", 1, null, "poisoned"],
    ],
  );
});

test("诺-达鲺：两侧最近的镇民中毒，跳过外来者和邪恶玩家，死者也算", () => {
  // Demon 6; 5 is an outsider, 7 a minion, 4 is dead.
  const ctx = context([NO_DASHII], { claims: { 5: outsider }, dead: { 4: killed(2) } });
  assert.deepEqual(spoiltSeats(ctx, world(6, [7]), night(2)), [4, 8]);
  // Around the end of the circle.
  assert.deepEqual(spoiltSeats(ctx, world(1, [9]), night(2)), [2, 8]);

  // 5 has no known claim: a townsfolk, or not, and then it is 4.
  const unknown = context([NO_DASHII], { claims: { 5: null } });
  assert.deepEqual(spoiltSeats(unknown, world(6, [2]), night(1)), [4, 5, 7]);
});

test("诺-达鲺：两名邻座合计只算一次，恶魔死后不再中毒", () => {
  const ctx = context([NO_DASHII]);
  const both = explainWorld(world(6, [2]), [learnt(5, night(1)), learnt(5, night(3)), learnt(7, day(2))], ctx);
  assert.equal(both.cost, COSTS.demonHitsNeighbours);
  assert.deepEqual(both.hypotheses.map(({ type, text }) => [type, text]), [
    ["poisoned", "假设恶魔是诺-达鲺，6号两侧最近的镇民都中毒"],
  ]);
  assert.equal(spoils(ctx, world(6, [2]), 4, night(1)), false);

  const dead = context([NO_DASHII], { dead: { 6: executed(2) } });
  assert.equal(spoils(dead, world(6, [2]), 5, day(2)), true);
  assert.equal(spoils(dead, world(6, [2]), 5, night(3)), false);
});

test("诺-达鲺：自称镇民的外来者可以跳过，每跳过一人加收一次，左右各算各的", () => {
  const inWorld = world(6, [2]);
  const explain = (seats, options) => {
    const ctx = context([NO_DASHII], options);
    const { cost, hypotheses } = explainWorld(inWorld, seats.map((seat) => learnt(seat, night(1))), { ...ctx, observations: seats.map((seat) => learnt(seat, night(1))) });
    return [cost, ...hypotheses.map(({ text }) => text)];
  };
  const lie = COSTS.concealedNeighbour;
  assert.deepEqual(explain([4]), [COSTS.demonHitsNeighbours + lie, "假设5号其实不是镇民；恶魔是诺-达鲺，6号两侧最近的镇民都中毒"]);
  assert.deepEqual(explain([3]), [COSTS.demonHitsNeighbours + 2 * lie, "假设5号、4号其实不是镇民；恶魔是诺-达鲺，6号两侧最近的镇民都中毒"]);
  // One truth about each side: 7 next to the demon and 4 behind a liar, or a liar on both sides.
  assert.deepEqual(explain([4, 7])[0], COSTS.demonHitsNeighbours + lie);
  assert.deepEqual(explain([4, 8]), [COSTS.demonHitsNeighbours + 2 * lie, "假设7号、5号其实不是镇民；恶魔是诺-达鲺，6号两侧最近的镇民都中毒"]);
  // 5 cannot be both poisoned as the nearest townsfolk and no townsfolk; nor 3 and 4 both the nearest.
  assert.equal(explain([4, 5])[0], COSTS.demonHitsNeighbours + COSTS.unexplained);
  assert.equal(explain([3, 4])[0], COSTS.demonHitsNeighbours + lie + COSTS.unexplained);
  // Three liars are too many, and so is one when both outsiders have come forward.
  assert.equal(explain([9], { claims: { 3: null } })[0], COSTS.demonHitsNeighbours + 2 * lie, "7 和 8");
  assert.equal(explain([1])[0], COSTS.unexplained);
  assert.equal(explain([4], { claims: { 1: outsider, 9: outsider } })[0], COSTS.unexplained);
  assert.equal(explain([4], { claims: { 9: outsider } })[0], COSTS.demonHitsNeighbours + lie);
});

test("酒鬼和被跳过的邻座共用外来者名额，同一个人只占一个", () => {
  const inWorld = world(6, [2]);
  const explain = (seats, options) => explainWorld(inWorld, seats.map((seat) => learnt(seat, night(1))), context([NO_DASHII, DRUNK], options));
  const skipOne = COSTS.demonHitsNeighbours + COSTS.concealedNeighbour;
  // Eight players have one outsider: 1 the drunk and 5 no townsfolk would be two.
  const eight = { count: 8, claims: { 8: null } };
  const one = explain([1, 4], eight);
  assert.equal(one.cost, COSTS.drunk + COSTS.unexplained);
  assert.deepEqual(kinds(one).sort(), ["drunk", "unexplained"]);
  // 5 the drunk is the liar between the demon and 4, who claims nothing and so is no drunk.
  assert.equal(explain([4, 5], { count: 8, claims: { 4: null, 8: null } }).cost, skipOne + COSTS.drunk);
  // Nine players have two: 3 the drunk and 7 the liar before 1.
  assert.equal(explain([1, 3], { claims: { 8: null, 9: null } }).cost, skipOne + COSTS.drunk);
});

test("标了「清」的邻座也中毒时，每人加收一次；只被跳过的不加收", () => {
  const explain = (seats, sober) => {
    const ctx = context([NO_DASHII]);
    sober.forEach((seat) => { ctx.seatInfo.get(seat).sober = true; });
    return explainWorld(world(6, [2]), seats.map((seat) => learnt(seat, night(1))), ctx);
  };
  const both = explain([5, 7], [5, 7]);
  assert.equal(both.cost, COSTS.demonHitsNeighbours + 2 * COSTS.markedSober);
  assert.deepEqual(both.hypotheses.map(({ text, cost }) => [text, cost]), [
    ["假设恶魔是诺-达鲺，6号两侧最近的镇民都中毒（5号、7号标了「清」，成本更高）", both.cost],
  ]);
  assert.equal(explain([5, 7], [5]).cost, COSTS.demonHitsNeighbours + COSTS.markedSober);
  assert.equal(explain([4], [5]).cost, COSTS.demonHitsNeighbours + COSTS.concealedNeighbour);
});

test("恶魔只有一个角色：诺-达鲺不能同时是涡流，也不能是传位的小恶魔", () => {
  const ctx = context([NO_DASHII, VORTOX]);
  // 5 is next to the demon, 3 is not: the Vortox explains both, never one each.
  const failures = [learnt(5, night(1)), learnt(3, night(1))];
  assert.deepEqual(kinds(explainWorld(world(6, [2]), failures, ctx)), ["global_info_rule"]);

  const starpassed = (demonRole) =>
    world(5, [], {
      evilSeats: [5, 6],
      evilSeatSet: new Set([5, 6]),
      initialDemonSeat: 6,
      initialMinionSeats: [5],
      succession: {
        fromSeat: 6, toSeat: 5, fromPlayer: { seat: 6, ...killed(2) }, phase: night(2), usesCurrentState: false,
        mechanisms: [{ role: demonRole, trigger: "self_kill_at_night", successor: "any_minion", minAlive: 0 }],
      },
    });
  const imps = context([NO_DASHII, IMP], { dead: { 6: killed(2) } });
  const passed = explainWorld(starpassed(IMP), [learnt(7, night(1))], imps);
  assert.deepEqual(kinds(passed).sort(), ["succession", "unexplained"]);
});

test("普卡：中毒到次夜为止，每夜换人；次夜死亡的受害者代价更低", () => {
  const ctx = context([PUKKA], { dead: { 3: killed(2), 4: killed(4) } });
  const price = (seat, phase) =>
    malfunctionsBy(ctx.effects.malfunctionSources[0], learnt(seat, phase), world(6, [2]), ctx).map((item) => [
      item.slot.key,
      hypothesisCost(item),
    ]);
  assert.deepEqual(price(3, night(1)), [["n1", COSTS.poisonVictimDied]]);
  assert.deepEqual(price(3, day(1)), [["n1", COSTS.poisonVictimDied]]);
  // Night 1's poison ends when the next victim is chosen: it does not reach into day 2.
  assert.deepEqual(price(5, day(2)), [["n2", COSTS.poisonFirstNight]]);
  // On night 2 the poison may be last night's or a new one.
  assert.deepEqual(price(5, night(2)), [["n2", COSTS.poisonFirstNight], ["n1", COSTS.poisonFirstNight]]);
  assert.deepEqual(price(4, night(3)), [["n3", COSTS.poisonVictimDied], ["n2", COSTS.poisonFirstNight]]);

  // Wrong night after night is a new victim every time, and one night has one victim.
  const twoNights = explainWorld(world(6, [2]), [learnt(5, night(1)), learnt(5, night(3))], ctx);
  assert.equal(twoNights.cost, 2 * COSTS.poisonFirstNight);
  const sameNight = explainWorld(world(6, [2]), [learnt(5, night(1)), learnt(7, night(1))], ctx);
  assert.deepEqual(kinds(sameNight).sort(), ["poisoned", "unexplained"]);
});

test("亡骨魔：每名夜里死去的爪牙让一侧的镇民邻座中毒", () => {
  // Demon 1; the minions 4 and 7 died, 4 at night.
  const ctx = context([VIGORMORTIS], { claims: { 5: outsider }, dead: { 4: killed(2), 7: executed(1) } });
  const inWorld = world(1, [4, 7]);
  assert.deepEqual(spoiltSeats(ctx, inWorld, night(2)), [3, 6]);
  assert.deepEqual(spoiltSeats(ctx, inWorld, day(1)), []);
  const explained = explainWorld(inWorld, [learnt(3, night(2)), learnt(3, night(4)), learnt(6, night(3))], ctx);
  assert.deepEqual(kinds(explained).sort(), ["poisoned", "unexplained"]);
  assert.match(explained.hypotheses.find(({ type }) => type === "poisoned").text, /4号爪牙死亡后，亡骨魔让3号中毒/);

  const dead = context([VIGORMORTIS], { dead: { 4: killed(2), 1: executed(3) } });
  assert.equal(spoils(dead, world(1, [4]), 3, day(3)), true);
  assert.equal(spoils(dead, world(1, [4]), 3, night(4)), false);
});

test("亡骨魔：受害者前面隔着自称镇民的人时，按撒谎人数少的一侧加收", () => {
  const ctx = context([VIGORMORTIS], { dead: { 4: killed(2) } });
  const { cost, hypotheses } = explainWorld(world(1, [4]), [learnt(6, night(2)), learnt(6, night(3))], ctx);
  assert.equal(cost, COSTS.poisonFirstNight + COSTS.concealedNeighbour);
  assert.deepEqual(hypotheses.map(({ text }) => text), ["假设5号其实不是镇民；4号爪牙死亡后，亡骨魔让6号中毒"]);
});

test("水手和旅店老板：每夜一人醉酒，旅店老板首夜不行动，死后不再生效", () => {
  const sailor = context([SAILOR], { claims: { 4: SAILOR }, dead: { 4: killed(3) } });
  const inWorld = world(6, [2]);
  assert.deepEqual([1, 2, 3, 4].map((number) => spoils(sailor, inWorld, 5, night(number))), [true, true, true, false]);
  // They may pick themself.
  assert.equal(spoils(sailor, inWorld, 4, night(1)), true);
  const two = explainWorld(inWorld, [learnt(5, night(1)), learnt(7, night(1))], sailor);
  assert.deepEqual(kinds(two).sort(), ["poisoned", "unexplained"]);
  const again = explainWorld(inWorld, [learnt(5, night(1)), learnt(5, night(2))], sailor);
  assert.equal(again.cost, COSTS.poisonFirstNight + COSTS.poisonRepeatNight);
  assert.equal(again.hypotheses[0].text, "假设5号在第1夜、第2夜因水手醉酒");

  const innkeeper = context([INNKEEPER], { claims: { 4: INNKEEPER } });
  assert.deepEqual([night(1), day(1), night(2)].map((phase) => spoils(innkeeper, inWorld, 5, phase)), [false, false, true]);
});

test("侍臣：整局一次，让一名玩家醉三天三夜", () => {
  const ctx = context([COURTIER], { claims: { 4: COURTIER } });
  const inWorld = world(6, [2]);
  const nights = (...numbers) => numbers.map((number) => learnt(5, night(number)));
  assert.equal(explainWorld(inWorld, [...nights(2, 3, 4), learnt(5, day(4))], ctx).cost, COSTS.poisonFirstNight);
  assert.equal(explainWorld(inWorld, nights(1, 4), ctx).cost, COSTS.poisonFirstNight + COSTS.unexplained);
  assert.equal(
    explainWorld(inWorld, [learnt(5, night(1)), learnt(7, night(4))], ctx).cost,
    COSTS.poisonFirstNight + COSTS.unexplained,
  );
  assert.match(explainWorld(inWorld, nights(2, 3), ctx).hypotheses[0].text, /^假设5号从第[12]夜起三天三夜因侍臣醉酒$/);

  // It ends when the Courtier dies; what was learnt that very night may have come first.
  const after = (death) => {
    const dead = context([COURTIER], { claims: { 4: COURTIER }, dead: { 4: death } });
    return [night(2), day(2), night(3), day(3), night(4)].map((phase) => spoils(dead, inWorld, 5, phase));
  };
  assert.deepEqual(after(killed(3)), [true, true, true, false, false]);
  assert.deepEqual(after(executed(2)), [true, true, false, false, false]);
  assert.deepEqual(after({ status: "night-dead" }), [true, true, true, true, true]);
});

test("来源死亡后，他造成的醉毒立刻结束：当夜死亡的来源不再影响次日白天", () => {
  const phases = [night(1), day(1), night(2), day(2), night(3)];
  const spoilt = (ctx, inWorld, seat = 5) => phases.map((phase) => spoils(ctx, inWorld, seat, phase));

  // What was learnt in the night of the death may have come first; by day it is over.
  const sailor = (death) => context([SAILOR], { claims: { 4: SAILOR }, dead: { 4: death } });
  assert.deepEqual(spoilt(sailor(killed(2)), world(6, [2])), [true, true, true, false, false]);
  assert.deepEqual(spoilt(sailor(executed(2)), world(6, [2])), [true, true, true, true, false]);
  assert.deepEqual(spoilt(sailor({ status: "night-dead" }), world(6, [2])), [true, true, true, true, true]);

  const poisoner = (pool) => context(pool, { claims: { 2: null }, dead: { 2: killed(2) } });
  assert.deepEqual(spoilt(poisoner([POISONER]), world(6, [2])), [true, true, true, false, false]);
  // 亡骨魔 leaves the minions it kills their ability.
  assert.deepEqual(spoilt(poisoner([POISONER, VIGORMORTIS]), world(6, [2])).slice(0, 4), [true, true, true, true]);
  const byDay = context([POISONER, VIGORMORTIS], { claims: { 2: null }, dead: { 2: executed(1) } });
  assert.deepEqual(spoilt(byDay, world(6, [2])), [true, true, false, false, false]);

  // One minion left alive is enough: nobody knows which of them it is.
  assert.deepEqual(spoilt(poisoner([POISONER]), world(6, [2, 3])), [true, true, true, true, true]);
  // The only minion has become the demon, or is dead: nobody is left to poison.
  const passed = world(2, [], {
    initialDemonSeat: 6, initialMinionSeats: [2], evilSeats: [2, 6], evilSeatSet: new Set([2, 6]),
    succession: { fromSeat: 6, toSeat: 2, fromPlayer: { seat: 6, ...killed(2) }, phase: night(2), usesCurrentState: false, mechanisms: [] },
  });
  assert.equal(spoils(context([POISONER], { dead: { 6: killed(2) } }), passed, 5, night(3)), false);

  const minstrel = context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: executed(1), 4: killed(2) } });
  assert.deepEqual(spoilt(minstrel, world(6, [2])), [false, false, true, false, false]);
});

test("状态标成「?」的来源可能还活着，照样能让人中毒或醉酒", () => {
  const unclear = { status: "unclear" };
  const inWorld = world(6, [2]);
  const at = (ctx) => [night(1), day(1), night(2), day(2)].map((phase) => spoils(ctx, inWorld, 5, phase));
  const always = [true, true, true, true];
  assert.deepEqual(at(context([POISONER], { claims: { 2: null }, dead: { 2: unclear } })), always);
  [SAILOR, COURTIER, PHILOSOPHER].forEach((source) => {
    assert.deepEqual(at(context([source], { claims: { 4: source }, dead: { 4: unclear } })), always, source.name);
  });
  const minstrel = context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: executed(1), 4: unclear } });
  assert.deepEqual(at(minstrel), [false, false, true, true]);
});

test("来源的死亡写了阶段、信息没写阶段时按当前状态判断，不会出错", () => {
  const courtier = context([COURTIER], { claims: { 4: COURTIER }, dead: { 4: killed(2) } });
  assert.doesNotThrow(() => explainWorld(world(6, [2]), [learnt(5, undefined)], courtier));
});

test("哲学家生前、心上人死后才能让一名玩家醉酒", () => {
  const inWorld = world(6, [2]);
  const philosopher = context([PHILOSOPHER], { claims: { 4: PHILOSOPHER }, dead: { 4: executed(2) } });
  assert.deepEqual([night(1), day(2), night(3)].map((phase) => spoils(philosopher, inWorld, 5, phase)), [true, true, false]);
  assert.equal(spoils(philosopher, inWorld, 4, night(1)), false);

  const sweetheart = context([SWEETHEART], { claims: { 4: SWEETHEART }, dead: { 4: executed(2) } });
  assert.deepEqual([night(1), night(2), night(3), day(5)].map((phase) => spoils(sweetheart, inWorld, 5, phase)), [
    false, false, true, true,
  ]);
  const alive = context([SWEETHEART], { claims: { 4: SWEETHEART } });
  assert.equal(spoils(alive, inWorld, 5, night(3)), false);
  const all = explainWorld(inWorld, [learnt(5, night(3)), learnt(5, night(4)), learnt(7, night(4))], sweetheart);
  assert.equal(all.cost, COSTS.poisonFirstNight + COSTS.unexplained);
});

test("吟游诗人：爪牙被处决后其他人醉到次日黄昏，只算一次", () => {
  const inWorld = world(6, [2]);
  const ctx = context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: executed(2) } });
  assert.deepEqual([night(2), day(2), night(3), day(3), night(4)].map((phase) => spoils(ctx, inWorld, 5, phase)), [
    false, false, true, true, false,
  ]);
  assert.equal(spoils(ctx, inWorld, 4, night(3)), false);
  // Someone claims it and the minion was executed: hardly a guess.
  const failures = [1, 3, 5, 7].map((seat) => learnt(seat, night(3)));
  const explained = explainWorld(inWorld, failures, ctx);
  assert.equal(explained.cost, COSTS.claimedHitsEveryone);
  assert.deepEqual(explained.hypotheses.map(({ text }) => text), ["假设2号爪牙死亡后，吟游诗人让其他所有玩家都醉酒"]);

  const hidden = context([MINSTREL], { claims: { 4: null }, dead: { 2: executed(2) } });
  assert.equal(explainWorld(inWorld, failures, hidden).cost, COSTS.poisonFirstNight);
  // The Minstrel has to be alive when the minion is executed.
  const atExecution = (death) => context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: executed(2), 4: death } });
  assert.deepEqual([executed(1), killed(2), killed(3)].map((death) => spoils(atExecution(death), inWorld, 5, night(3))), [
    false, false, true,
  ]);
  // Executing the demon, or a minion dying at night, does nothing.
  assert.equal(spoils(context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 6: executed(2) } }), inWorld, 5, night(3)), false);
  assert.equal(spoils(context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: killed(2) } }), inWorld, 5, night(3)), false);
});

test("吟游诗人：处决日期没有记录时，同一次处决只能算在一天", () => {
  const inWorld = world(6, [2]);
  const undated = context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: { status: "executed" } } });
  const cost = (...failures) => explainWorld(inWorld, failures, undated).cost;
  // Night 2 and the day after it are one occasion, for everybody.
  assert.equal(cost(learnt(5, night(2)), learnt(5, day(2)), learnt(7, night(2))), COSTS.poisonFirstNight);
  assert.equal(cost(learnt(5, night(2)), learnt(5, night(5))), COSTS.poisonFirstNight + COSTS.unexplained);
  assert.equal(cost(learnt(5, night(2)), learnt(7, night(5))), COSTS.poisonFirstNight + COSTS.unexplained);

  // Two executed minions are two occasions.
  const two = context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: { status: "executed" }, 3: { status: "executed" } } });
  const both = explainWorld(world(6, [2, 3]), [learnt(5, night(2)), learnt(5, night(5))], two);
  assert.equal(both.cost, 2 * COSTS.poisonFirstNight);
});

// What a source can do to one observation, in worlds of one analysis looked at in either order: the answers
// are kept between them, by observation object, and must not leak from one world to another.
test("同一次分析里先算过的世界不影响后面的世界", () => {
  const answer = (ctx, observation, inWorld) =>
    JSON.stringify(
      malfunctionsBy(ctx.effects.malfunctionSources[0], observation, inWorld, ctx).map(({ effect, ...item }) => item),
    );
  // 7, a minion still alive, may be the poisoner in both of the worlds below.
  const starpassed = world(5, [7], {
    evilSeats: [5, 6, 7],
    evilSeatSet: new Set([5, 6, 7]),
    initialDemonSeat: 6,
    initialMinionSeats: [5, 7],
    succession: { fromSeat: 6, toSeat: 5, fromPlayer: { seat: 6, ...killed(2) }, phase: night(2), usesCurrentState: false, mechanisms: [] },
  });
  const cases = {
    "善良来源由谁自称": [
      () => context([MINSTREL], { claims: { 4: MINSTREL, 8: null }, dead: { 2: { status: "executed" } } }),
      learnt(5, night(3)), world(6, [2]), world(4, [2]),
    ],
    "没人自称时谁是善良的": [
      () => context([GOON]), learnt(5, night(3), { chosenSeats: [4] }), world(6, [2]), world(4, [2]),
    ],
    "死去的是不是爪牙": [
      () => context([MINSTREL], { claims: { 4: MINSTREL }, dead: { 2: executed(2) } }),
      learnt(5, night(3)), world(6, [2]), world(6, [3]),
    ],
    "恶魔是谁": [
      () => context([PUKKA], { dead: { 6: executed(1) } }), learnt(5, night(3)), world(6, [2]), world(7, [2]),
    ],
    "传位后毒是不是由另一名爪牙下的": [
      () => context([POISONER], { dead: { 6: killed(2) } }), learnt(4, night(3)), starpassed, world(5, [6, 7]),
    ],
    "还有没有爪牙活着": [
      () => context([POISONER], { dead: { 2: executed(1) } }), learnt(5, night(3)), world(6, [2]), world(6, [3]),
    ],
    "两侧最近的镇民": [
      () => context([NO_DASHII], { claims: { 5: outsider } }), learnt(4, night(1)), world(6, [2]), world(8, [2]),
    ],
    // 5 is a neighbour in both. On the other side the first who may be no townsfolk is 7, or 8 when 7 is evil.
    "被跳过的邻座是谁": [
      () => context([NO_DASHII]), learnt(5, night(1)), world(6, [2]), world(6, [7]),
    ],
  };
  Object.entries(cases).forEach(([name, [make, observation, first, second]]) => {
    const alone = [first, second].map((inWorld) => answer(make(), observation, inWorld));
    assert.notEqual(alone[0], alone[1], `${name}：两个世界的答案本来就不同`);
    const [forwards, backwards] = [make(), make()];
    assert.deepEqual([first, second].map((inWorld) => answer(forwards, observation, inWorld)), alone, name);
    assert.deepEqual([second, first].map((inWorld) => answer(backwards, observation, inWorld)).reverse(), alone, name);
  });
});

// No such character yet, but the data allows it: 3 and 5 both claim one who makes a neighbour drunk while alive.
test("影响两侧邻座的善良来源：一名自称者死后，只能是另一人造成的", () => {
  const worldEffects = [
    { type: "malfunction_source", scope: "one_player_per_game", victims: "townsfolk_neighbours", lasts: "while_source_alive" },
  ];
  const tea = { id: "tea", name: "自制", type: "townsfolk", abilityData: { deduction: { effectType: "poison_drunk", worldEffects } } };
  const ctx = context([tea], { claims: { 3: tea, 5: tea }, dead: { 3: killed(2) } });
  const holdersOn = (number) =>
    malfunctionsBy(ctx.effects.malfunctionSources[0], learnt(4, night(number)), world(9, [8]), ctx).map(({ holders }) => holders);
  assert.deepEqual([1, 3].map(holdersOn), [[(1 << 3) | (1 << 5)], [1 << 5]]);
});

test("莽夫：只有当夜选择了莽夫的玩家醉酒", () => {
  const ctx = context([GOON], { claims: { 4: GOON } });
  const inWorld = world(6, [2]);
  assert.equal(spoils(ctx, inWorld, 5, night(2), { chosenSeats: [4] }), true);
  assert.equal(spoils(ctx, inWorld, 5, night(2), { chosenSeats: [3] }), false);
  assert.equal(spoils(ctx, inWorld, 5, night(2)), false);
  assert.equal(spoils(ctx, inWorld, 5, day(2), { chosenSeats: [4] }), false);
});

test("补上数据的来源：一局一人、直到换目标、当晚到黄昏，和原文一致", () => {
  const ids = ["r078", "r141", "r411", "r736", "r726", "r119", "r227", "r544", "r253", "r426", "r514", "r536", "r718", "r451", "r532"];
  assert.deepEqual(
    collectEffects(ids.map(role)).malfunctionSources.map((item) => [item.role.name, item.scope, item.victims, item.trigger, item.lasts, item.fromNight, item.state]),
    [
      ["寡妇", "one_player_per_game", "anyone", null, "while_source_alive", 1, "poisoned"],
      ["痢蛭", "one_player_per_game", "anyone", null, "while_source_alive", 1, "poisoned"],
      ["小迷雾", "one_player_per_game", "anyone", null, "while_source_alive", 1, "poisoned"],
      ["六六六", "one_player_per_game", "anyone", null, "while_source_alive", 1, "drunk"],
      ["面包师", "one_player_per_game", "anyone", null, "while_source_alive", 2, "drunk"],
      ["解谜大师", "one_player_per_game", "anyone", null, "rest_of_game", 1, "drunk"],
      ["店小二", "one_player_per_game", "anyone", null, "rest_of_game", 1, "drunk"],
      ["戏子（改）", "every_victim", "anyone", null, "rest_of_game", 1, "drunk"],
      ["史莱姆", "one_player_per_game", "townsfolk_neighbours", "source_death", "rest_of_game", 1, "drunk"],
      ["麻醉师", "one_player_per_night", "anyone", null, "until_changed", 1, "poisoned"],
      ["笔仙", "one_player_per_night", "anyone", null, "until_changed", 1, "poisoned"],
      ["毒舞者", "one_player_per_night", "anyone", null, "until_changed", 1, "poisoned"],
      ["影子侍从", "one_player_per_night", "anyone", null, "until_changed", 1, "poisoned"],
      ["妖猫", "one_player_per_night", "anyone", null, "until_dusk", 1, "poisoned"],
      ["大雪怪", "one_player_per_night", "anyone", null, "until_dusk", 1, "drunk"],
    ],
  );
  // 宿脑谜团, 乐园诡逝录: every source on the board has its data now.
  ["s022", "s051"].forEach((id) => {
    const script = load("scripts", id);
    assert.equal(collectEffects(script.roleIds.map(role)).genericMalfunction, false, script.name);
  });
});

test("寡妇：整局只毒一名玩家，她活着期间一直中毒，死后结束", () => {
  const WIDOW = role("r078");
  const ctx = context([WIDOW]);
  const inWorld = world(6, [2]);
  const all = [learnt(5, night(1)), learnt(5, day(2)), learnt(5, night(4))];
  assert.equal(explainWorld(inWorld, all, ctx).cost, COSTS.poisonFirstNight);
  assert.deepEqual(kinds(explainWorld(inWorld, [...all, learnt(7, night(3))], ctx)).sort(), ["poisoned", "unexplained"]);
  const dead = context([WIDOW], { dead: { 2: executed(2) } });
  assert.deepEqual([night(1), day(2), night(3)].map((phase) => spoils(dead, inWorld, 5, phase)), [true, true, false]);
});

test("麻醉师：一直中毒到换目标为止，逐夜计算，再选同一人只加收重复的代价", () => {
  const ANAESTHETIST = role("r426");
  const ctx = context([ANAESTHETIST]);
  const inWorld = world(6, [2]);
  const cost = (...observations) => explainWorld(inWorld, observations, ctx).cost;
  // What is learnt on night 2 may come before he chooses anew: one choice covers both nights, but not the day after.
  assert.equal(cost(learnt(5, night(1)), learnt(5, day(1)), learnt(5, night(2))), COSTS.poisonFirstNight);
  assert.equal(cost(learnt(5, night(1)), learnt(5, day(2))), COSTS.poisonFirstNight + COSTS.poisonRepeatNight);
  // Somebody else each night, never two on one day.
  assert.equal(cost(learnt(5, day(1)), learnt(7, day(2))), 2 * COSTS.poisonFirstNight);
  assert.equal(cost(learnt(5, day(2)), learnt(7, day(2))), COSTS.poisonFirstNight + COSTS.unexplained);
  // The last victim of night 1 and the new one, both on night 2.
  assert.equal(cost(learnt(5, night(2)), learnt(7, night(2))), 2 * COSTS.poisonFirstNight);
  const dead = context([ANAESTHETIST], { dead: { 2: executed(2) } });
  assert.deepEqual([day(1), day(2), night(3)].map((phase) => spoils(dead, inWorld, 5, phase)), [true, true, false]);
});

test("店小二和解谜大师：写明「即使你已死亡」，死后仍然醉酒", () => {
  ["r227", "r119"].forEach((id) => {
    const source = role(id);
    const ctx = context([source], { claims: { 4: source }, dead: { 4: killed(2) } });
    const inWorld = world(6, [2]);
    assert.equal(explainWorld(inWorld, [learnt(5, night(1)), learnt(5, night(4))], ctx).cost, COSTS.poisonFirstNight, source.name);
    assert.equal(spoils(ctx, inWorld, 4, night(1)), false, "not himself");
    assert.match(explainWorld(inWorld, [learnt(5, night(1))], ctx).hypotheses[0].text, new RegExp(`5号整局因${source.name}醉酒`));
  });
});

test("戏子（改）：其他善良玩家整局都醉酒", () => {
  const ACTOR = role("r544");
  const ctx = context([ACTOR], { claims: { 4: ACTOR } });
  const explained = explainWorld(world(6, [2]), [learnt(5, night(1)), learnt(7, night(1)), learnt(1, night(3))], ctx);
  assert.deepEqual(kinds(explained), ["poisoned"]);
  assert.equal(explained.cost, COSTS.claimedHitsEveryone);
});

test("史莱姆：死后邻近的一名镇民醉酒", () => {
  const SLIME = role("r253");
  const alive = context([SLIME], { claims: { 4: SLIME } });
  assert.deepEqual(spoiltSeats(alive, world(1, [8]), night(3)), []);
  const dead = context([SLIME], { claims: { 4: SLIME, 5: outsider }, dead: { 4: executed(1) } });
  assert.deepEqual(spoiltSeats(dead, world(1, [8]), night(2)), [3, 6]);
  assert.deepEqual(kinds(explainWorld(world(1, [8]), [learnt(3, night(2)), learnt(6, night(2))], dead)).sort(), ["poisoned", "unexplained"]);
});

test("受害者按记录为准（recorded）的来源只给夜间向导用，推理照旧用通用的可能失能", () => {
  ["r609", "r381", "r503", "r259", "r403", "r667", "r606"].forEach((id) => {
    const effects = collectEffects([POISONER, role(id)]);
    assert.equal(effects.genericMalfunction, true, role(id).name);
    assert.deepEqual(effects.malfunctionSources.map((item) => item.role.name), ["投毒者"]);
  });
});

test("观察只带上来源自己选择的座位", () => {
  const roles = [role("r028"), role("r029"), SAILOR];
  const player = (seat, claim, row) => ({
    id: `p${seat}`, seat, claim, status: "alive", ...(row ? { roleInfo: { version: 3, records: [row] } } : {}),
  });
  const game = {
    playerCount: 5, scriptMode: "custom", customRoleIds: roles.map(({ id }) => id),
    players: [
      player(1, "赌徒", { phaseType: "night", phaseNumber: 2, targetEntries: [{ seat: "3", role: "水手" }], resultEntries: [{ correct: "no" }] }),
      player(2, "祖母"), player(3, "水手"), player(4, ""), player(5, ""),
    ],
  };
  const { observations } = extractObservations(game, { roles, scripts: [] });
  assert.deepEqual(observations.map(({ sourceSeat, chosenSeats }) => [sourceSeat, chosenSeats]), [[1, [3]]]);
});

test("善良来源要由善良玩家持有：邪恶玩家自称的不算，空位不够时要有人隐瞒", () => {
  const claimed = context([SAILOR], { claims: { 4: SAILOR } });
  assert.equal(spoils(claimed, world(6, [2]), 5, night(1)), true);
  assert.equal(spoils(claimed, world(4, [2]), 5, night(1)), false);

  // One good player without a claim may be the Sailor or the Courtier, not both.
  const failures = [learnt(5, night(1)), learnt(7, night(1))];
  const two = context([SAILOR, COURTIER], { claims: { 3: null, 4: null } });
  assert.equal(explainWorld(world(6, [2]), failures, two).cost, 2 * COSTS.poisonFirstNight);
  const one = context([SAILOR, COURTIER], { claims: { 4: null } });
  const explained = explainWorld(world(6, [2]), failures, one);
  assert.deepEqual(kinds(explained), ["poisoned", "poisoned"]);
  assert.equal(explained.cost, 2 * COSTS.poisonFirstNight + COSTS.concealedSource);
});

// The claims of a standard game of nine: 8 and 9 are the outsiders.
const nineClaims = (claims = {}) => ({ 8: outsider, 9: { ...outsider, id: "o2" }, ...claims });

test("没有人自称来源角色：当作某名善良玩家隐瞒了身份，每个来源只加收一次", () => {
  const inWorld = world(6, [2]);
  const nights = [learnt(5, night(1)), learnt(7, night(2)), learnt(5, night(3))];
  const sailor = (claims) => explainWorld(inWorld, nights, context([SAILOR], { claims: nineClaims(claims) }));
  const poisonings = 2 * COSTS.poisonFirstNight + COSTS.poisonRepeatNight;
  assert.equal(sailor({ 4: SAILOR }).cost, poisonings);
  assert.equal(sailor({ 4: null }).cost, poisonings);

  const concealed = sailor({});
  assert.equal(concealed.cost, poisonings + COSTS.concealedSource);
  assert.equal(concealed.hypotheses.reduce((sum, { cost }) => sum + cost, 0), concealed.cost);
  assert.deepEqual(concealed.hypotheses.map(({ text }) => text), [
    "假设有善良玩家隐瞒了自己是水手；5号在第1夜、第3夜因水手醉酒",
    "假设7号在第2夜因水手醉酒",
  ]);

  // A little dearer than the generic hypothesis, which stands for an unknown source where it applies.
  const single = explainWorld(inWorld, [learnt(5, night(1))], context([SAILOR], { claims: nineClaims() }));
  assert.ok(single.cost > COSTS.genericMalfunction && single.cost < COSTS.unexplained, `${single.cost}`);
  const unmodelled = { id: "x", name: "自制", type: "townsfolk", abilityData: { deduction: { effectType: "poison_drunk" } } };
  const both = context([SAILOR, unmodelled], { claims: nineClaims() });
  assert.deepEqual(kinds(explainWorld(inWorld, [learnt(5, night(1))], both)), ["possible_poison"]);
  assert.equal(spoils(both, inWorld, 5, night(1)), false);

  // An evil player claims it, so it is their bluff.
  assert.deepEqual(kinds(explainWorld(world(4, [2]), [learnt(5, night(1))], context([SAILOR], { claims: nineClaims({ 4: SAILOR }) }))), [
    "unexplained",
  ]);
});

test("自称外来者的人不够时，隐瞒身份的外来者不再加收", () => {
  const failures = [learnt(5, night(3)), learnt(5, night(4))];
  const dead = { 4: executed(2) };
  const cost = (pool, claims, inWorld = world(6, [2])) => explainWorld(inWorld, failures, context(pool, { claims, dead })).cost;
  const missing = { 9: outsider };
  assert.equal(cost([SWEETHEART], missing), COSTS.poisonFirstNight);
  assert.equal(cost([SWEETHEART], nineClaims()), COSTS.poisonFirstNight + COSTS.concealedSource);
  // Somebody without a claim may be the missing outsider, and calling an outsider evil does not make one missing.
  assert.equal(cost([SWEETHEART], { ...missing, 3: null }), COSTS.poisonFirstNight + COSTS.concealedSource);
  assert.equal(cost([SWEETHEART], nineClaims(), world(6, [9])), COSTS.poisonFirstNight + COSTS.concealedSource);
  // It says nothing about townsfolk.
  assert.equal(cost([PHILOSOPHER], missing), COSTS.poisonFirstNight + COSTS.concealedSource);

  // 4 is the only one who died, so it was them.
  const { hypotheses } = explainWorld(world(6, [2]), failures, context([SWEETHEART], { claims: missing, dead }));
  assert.deepEqual(hypotheses.map(({ text }) => text), ["假设4号隐瞒了自己是心上人；心上人死后，5号一直醉酒"]);
});

test("剧本里有酒鬼时，少报的外来者当作酒鬼，隐瞒身份的外来者照样加收", () => {
  // 5 is the only one who claims an outsider: one is missing. As an outsider 5 cannot be the drunk.
  const cost = (pool) =>
    explainWorld(world(6, [2]), [learnt(5, night(3))], context(pool, { claims: { 5: outsider }, dead: { 4: executed(2) } })).cost;
  assert.equal(cost([SWEETHEART]), COSTS.poisonFirstNight);
  // Six good players say they are one of five townsfolk, so one of them is the drunk: the missing outsider.
  assert.equal(cost([SWEETHEART, DRUNK]), COSTS.drunk + COSTS.poisonFirstNight + COSTS.concealedSource);
});

test("一名玩家不能同时隐瞒成几个来源，一个来源也不能换人", () => {
  const inWorld = world(6, [2]);
  // Both work only once their holder is dead.
  const pool = [SWEETHEART, { ...SWEETHEART, id: "s2", name: "另一个心上人" }];
  const failures = [learnt(5, night(3)), learnt(7, night(3))];
  const explain = (dead) => explainWorld(inWorld, failures, context(pool, { claims: nineClaims(), dead }));
  assert.deepEqual(kinds(explain({ 4: executed(1) })).sort(), ["poisoned", "unexplained"]);
  assert.equal(explain({ 3: executed(2), 4: executed(1) }).cost, 2 * (COSTS.poisonFirstNight + COSTS.concealedSource));

  // The Goon was chosen both times, or 5 and 7 chose two different players.
  const goon = (...chosen) =>
    explainWorld(
      inWorld,
      [learnt(5, night(2), { chosenSeats: [chosen[0]] }), learnt(7, night(3), { chosenSeats: [chosen[1]] })],
      context([GOON], { claims: nineClaims() }),
    );
  assert.equal(goon(4, 4).cost, 2 * COSTS.poisonFirstNight + COSTS.concealedSource);
  assert.deepEqual(kinds(goon(4, 3)).sort(), ["poisoned", "unexplained"]);
});

test("aliveEntering：当夜死亡的玩家在那一夜开始时还活着", () => {
  assert.equal(aliveEntering({ status: "alive" }, night(5)), true);
  assert.deepEqual([night(2), night(3), day(3)].map((phase) => aliveEntering(killed(3), phase)), [true, true, false]);
  assert.deepEqual([day(3), night(4)].map((phase) => aliveEntering(executed(3), phase)), [true, false]);
  assert.equal(aliveEntering({ status: "night-dead" }, night(2)), null);
});

test("真实剧本里不再出现通用的可能失能", () => {
  ["s002", "s003"].forEach((id) => {
    const script = load("scripts", id);
    const roles = script.roleIds.map(role);
    const row = (number, target, result) => ({
      phaseType: "night", phaseNumber: number, targetEntries: [target], resultEntries: [result],
    });
    // Wrong in every world where both are good: nobody is dead; the 教授 is who they say.
    const [claims, records] =
      id === "s003"
        ? [["神谕者", "数学家"], [row(2, {}, { count: "2" }), row(3, {}, { count: "1" })]]
        : [["赌徒", "教授"], [row(2, { seat: "2", role: "教授" }, { correct: "no" })]];
    const game = {
      playerCount: 7, scriptMode: "script", scriptId: id,
      players: Array.from({ length: 7 }, (_, index) => ({
        id: `p${index + 1}`, seat: index + 1, status: "alive", claim: claims[index] || "",
        ...(index === 0 ? { roleInfo: { version: 3, records } } : {}),
      })),
    };
    const { results } = analyzeWorlds(game, { roles, scripts: [script] });
    assert.ok(results.some(({ hypotheses }) => hypotheses.some(({ type }) => type === "poisoned")), script.name);
    results.forEach(({ hypotheses }) => assert.ok(!hypotheses.some(({ type }) => type === "possible_poison"), script.name));
  });
});

// The fewest unexpected lies over every way to give the chosen good sources to different players; Infinity
// when there is none.
function liesByHand({ goodSeats, claimedSeats, hiddenOutsiders }, chosen) {
  const sources = [...new Set(chosen.map(({ goodRole }) => goodRole).filter(Boolean))];
  const has = (mask, seat) => Boolean(mask & (1 << seat));
  let fewest = Infinity;
  const give = (position, used, lies, outsiders) => {
    if (position === sources.length) {
      fewest = Math.min(fewest, lies + Math.max(0, outsiders - hiddenOutsiders));
      return;
    }
    const own = chosen.filter(({ goodRole }) => goodRole === sources[position]);
    for (let seat = 1; seat <= 6; seat += 1) {
      if (!used.includes(seat) && has(goodSeats, seat) && own.every(({ holders }) => has(holders, seat))) {
        const lies1 = own[0].hidden && has(claimedSeats, seat) ? 1 : 0;
        give(position + 1, [...used, seat], lies + (own[0].outsider ? 0 : lies1), outsiders + (own[0].outsider ? lies1 : 0));
      }
    }
  };
  give(0, [], 0, 0);
  return fewest;
}

// Whether the minions there are can be all these characters: one each, and where a character is pinned to a
// seat, that one.
function fitsMinions(chosen, capacity) {
  const taken = chosen.map(({ minionRole }) => minionRole).filter(Boolean);
  const pinned = taken.filter(({ pin }) => pin);
  const pairs = new Set(pinned.map(({ roleId, pin }) => `${roleId}@${pin}`)).size;
  return (
    new Set(taken.map(({ roleId }) => roleId)).size <= capacity &&
    new Set(pinned.map(({ roleId }) => roleId)).size === pairs &&
    new Set(pinned.map(({ pin }) => pin)).size === pairs
  );
}

// Every subset of the hypotheses, checked against the rules one by one: slow, and with no bounds.
function cheapestByHand(problem) {
  let best = Infinity;
  const count = problem.hypotheses.length;
  for (let mask = 0; mask < 1 << count; mask += 1) {
    const chosen = problem.hypotheses.filter((_, index) => mask & (1 << index));
    const has = (index) => Boolean(mask & (1 << index));
    const distinct = (key) => new Set(chosen.map((item) => item[key]).filter(Boolean)).size;
    const limits = chosen.map(({ limit }) => limit).filter(Boolean);
    if (
      distinct("demonRole") > 1 ||
      !fitsMinions(chosen, problem.minionCapacity) ||
      new Set(limits).size < limits.length ||
      !problem.fixed.every(has) ||
      chosen.filter(({ kind }) => kind === "drunk").length > problem.maxDrunks ||
      chosen.filter(({ kind, isDrunk }) => kind === "drunk" || isDrunk).length > problem.drunkRoles ||
      new Set(chosen.flatMap(({ kind, seat, liars }) => (kind === "drunk" ? [seat] : liars || []))).size > problem.outsiderRoom ||
      !problem.items.every(
        ({ candidates, when, need }) => (when && !when.every(has)) || candidates.filter(has).length >= need,
      )
    ) {
      continue;
    }

    const doubted = new Set(chosen.flatMap((item) => {
      if (!["drunk", "poison"].includes(item.kind)) return [];
      const index = problem.hypotheses.indexOf(item);
      return item.shared ? problem.items.filter(({ candidates }) => candidates.includes(index)).map(({ seat }) => seat) : [item.seat];
    }).filter((seat) => problem.soberSeats & (1 << seat)));
    const lies = liesByHand(problem, chosen);
    const targets = new Set();
    const cost = chosen.reduce((sum, item) => {
      const target = item.repeats && `${item.source}|${item.seat}`;
      const repeated = target && targets.has(target);
      targets.add(target);
      return sum + (repeated ? COSTS.poisonRepeatNight : hypothesisCost(item));
    }, (lies === Infinity ? Infinity : lies * COSTS.concealedSource) + doubted.size * COSTS.markedSober);
    best = Math.min(best, cost);
  }
  return best;
}

test("搜索的下界不会漏掉更便宜的解释（随机小问题与穷举一致）", () => {
  let state = 20240501;
  const random = (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % limit;
  };
  const poison = (fields) => ({ kind: "poison", slot: {}, price: COSTS.poisonFirstNight, limit: null, ...fields });

  let checked = 0;
  let named = 0;
  for (let round = 0; round < 13000; round += 1) {
    // In every third round some information names a character: whom it takes to be it.
    const names = round % 3 === 0;
    // Bits 1 to 6: who is good, who claims something, who may hold a source.
    const seats = () => (random(64) | random(64)) << 1;
    const goodSeats = seats();
    const claimedSeats = random(4) ? goodSeats : goodSeats & seats();
    const outsiderRoom = random(3) ? random(4) : Infinity;
    const problem = new Problem({ maxDrunks: Math.min(random(3), outsiderRoom), outsiderRoom, minionCapacity: 1 + (names ? random(2) : 0), goodSeats, claimedSeats, hiddenOutsiders: random(2), soberSeats: random(2) ? seats() : 0, drunkRoles: 1 + random(2) });
    const source = (goodRole, hidden, outsider) => ({ goodRole, hidden, outsider, holders: seats() });
    const claimed = random(4) === 0;
    const seatCount = 2 + random(3);
    const density = 1 + random(4);
    // A good player who claims another character, and which minion somebody is: free, or for a price.
    const concealed = (seat, number) =>
      ({ id: `holder:${number}:${seat}`, kind: "holder", seat, role: {}, price: COSTS.concealedCharacter, limit: `character:${seat}`, liars: number ? [seat] : [], isDrunk: number === 2 });
    const minion = (roleId, pin, dear) =>
      ({ id: `holder:${roleId}:${pin}`, kind: "holder", seat: pin, role: {}, price: dear ? 0 : COSTS.concealedCharacter, minionRole: { roleId, pin } });
    // Hypotheses that reach several seats: two demon roles, a good role, the drunk among the targets.
    const shared = [
      poison({ id: "nd", seat: null, shared: true, wide: true, demonRole: "nd", limit: "nd|" }),
      // The same past one or two who only claim to be townsfolk.
      poison({ id: "nd:liars", seat: null, shared: true, wide: true, demonRole: "nd", limit: "nd|", price: 12, liars: [...new Set([1 + random(6), 1 + random(6)])] }),
      { id: "rule", kind: "rule", seat: null, demonRole: "vortox" },
      // Somebody, whoever it is, who does not say who they are.
      ...(names && random(3) === 0 ? [{ id: `liar:${1 + random(2)}`, kind: "liar", seat: null, price: COSTS.concealedCharacter }] : []),
      poison({ id: "minstrel", seat: null, shared: true, wide: true, price: 2 + random(8), ...source("minstrel", !claimed) }),
    ];
    for (let seat = 1; seat <= seatCount; seat += 1) {
      const failures = 1 + random(2);
      for (let number = 1; number <= failures; number += 1) {
        const pool = [
          poison({ id: `poisoner:${seat}:${number}`, seat, source: "p", repeats: true, limit: `p|n${number}`, minionRole: { roleId: "p", pin: null } }),
          poison({ id: `sweetheart:${seat}`, seat, source: "s", wide: true, limit: "s|", ...source("s", true, true) }),
          poison({ id: `sailor:${seat}:${number}`, seat, source: "w", repeats: true, limit: `w|n${number}`, ...source("w", true) }),
          // One choice that lasts until the next one: it may spoil what was learnt on two nights.
          ...[number, 1].slice(0, random(4) ? 0 : 2).map((chosen) =>
            poison({ id: `changer:${seat}:${chosen}`, seat, source: "c", wide: true, repeats: true, limit: `c|n${chosen}` })),
          { id: `drunk:${seat}`, kind: "drunk", seat },
          { id: `drunk:${1 + random(seatCount)}`, kind: "drunk" },
          { id: `misregister:${seat}:${number}`, kind: "misregister", seat },
          ...shared,
          ...(names ? [concealed(1 + random(seatCount), random(3)), minion(["p", "q", "r"][random(3)], 5 + random(2), random(4))] : []),
          ...(names && random(5) === 0 ? [{ id: `lie:${seat}`, kind: "lie", seat, price: seat % 2 ? COSTS.evilFalseInfo : 0 }] : []),
        ].filter(() => random(5) < density);
        const candidates = pool.map((item) =>
          problem.hypothesis(item.kind === "drunk" ? drunkDescriptor(Number(item.id.split(":")[1])) : item),
        );
        candidates.push(problem.hypothesis({ id: `unexplained:${seat}:${number}`, kind: "unexplained", seat }));
        problem.addItem({ observation: {}, seat, need: 1, candidates: [...new Set(candidates)] });
      }
    }
    // What the global rule, somebody who is not who they claim, or both together contradict.
    const conditions = [...problem.indexById].filter(([id]) => /^(rule|drunk|holder)/.test(id)).map(([, index]) => index);
    const failures = [...problem.items];
    if (problem.indexById.has("rule") && random(3) === 0) {
      problem.fixed.push(problem.indexById.get("rule"));
    }
    for (let count = random(4); count > 0 && conditions.length; count -= 1) {
      // Something that held, or a failure that is contradicted as well.
      const failure = random(2) ? failures[random(failures.length)] : null;
      const seat = failure ? failure.seat : 1 + random(seatCount);
      const when = new Set([conditions[random(conditions.length)], conditions[random(random(2) ? conditions.length : 1)]]);
      const candidates = failure
        ? failure.candidates.filter((index) => problem.hypotheses[index].kind !== "rule")
        : [
            problem.hypothesis(drunkDescriptor(seat)),
            problem.hypothesis({ id: `unexplained:held${count}`, kind: "unexplained", seat }),
          ];
      problem.addItem({ observation: failure?.observation || {}, seat, need: 1, when: [...when], candidates });
    }
    // Players who claim the character that a holder has, who must be somebody else then: one or two holders for each.
    const holders = [...problem.indexById].filter(([id]) => /^holder:[0-2]:/.test(id)).map(([, index]) => index);
    for (const holder of random(3) ? [] : holders) {
      const seat = 1 + random(seatCount);
      const candidates = [drunkDescriptor(seat), { id: `unexplained:claim:${seat}`, kind: "unexplained", seat }];
      problem.addItem({ claimant: seat, seat, need: 1, when: [holder], candidates: candidates.map((item) => problem.hypothesis(item)) });
    }
    if (problem.hypotheses.length > 13) {
      continue;
    }
    checked += 1;
    named += problem.hypotheses.some(({ kind }) => kind === "holder") ? 1 : 0;

    const solution = solveCover(problem);
    const cheapest = cheapestByHand(problem);
    assert.equal(solution.approximate, false, `round ${round}`);
    assert.equal(solution.cost, cheapest, `round ${round}`);
    assert.ok(problem.greedy.rootCost <= cheapest, `round ${round}: bound ${problem.greedy.rootCost}, cost ${cheapest}`);
  }
  assert.ok(checked > 2000, `${checked} problems small enough to check`);
  assert.ok(named > 300, `${named} of them with a holder`);
});

// Two who are said to be what one player claims: what that player is instead is asked, and charged for, once.
test("下界：两个人都被说成同一名玩家自称的角色，那人只解释一次", () => {
  const problem = new Problem({ maxDrunks: 0 });
  [2, 3].forEach((seat) => {
    const holder = problem.hypothesis({
      id: `holder:r${seat}:${seat}`, kind: "holder", seat, role: {}, price: COSTS.concealedCharacter, limit: `character:${seat}`,
    });
    const open = problem.hypothesis({ id: "unexplained:claim:1", kind: "unexplained", seat: 1 });
    problem.fixed.push(holder);
    problem.addItem({ claimant: 1, seat: 1, need: 1, when: [holder], candidates: [open] });
  });
  const cost = 2 * COSTS.concealedCharacter + COSTS.unexplained;
  assert.equal(solveCover(problem).cost, cost);
  assert.ok(problem.greedy.rootCost <= cost, `${problem.greedy.rootCost} > ${cost}`);
});

// A concealed source is charged once: no bound may count it for each hypothesis that needs it.
test("下界：几名受害者共用一次隐瞒身份的加收", () => {
  const claimed = 0b1111110;
  const sailor = (problem, seat, number) =>
    problem.hypothesis({
      id: `sailor:${seat}:${number}`, kind: "poison", seat, source: "w", slot: {}, price: COSTS.poisonFirstNight,
      limit: `w|n${number}`, repeats: true, goodRole: "w", hidden: true, holders: claimed,
    });
  const add = (problem, seat, name, candidates, when) =>
    problem.addItem({
      observation: {}, seat, need: 1, ...(when ? { when } : {}),
      candidates: [...candidates, problem.hypothesis({ id: `unexplained:${name}`, kind: "unexplained", seat })],
    });
  const check = (problem, cost) => {
    assert.equal(solveCover(problem).cost, cost);
    assert.ok(problem.greedy.rootCost <= cost, `${problem.greedy.rootCost} > ${cost}`);
  };
  const make = (fields) => new Problem({ maxDrunks: 0, minionCapacity: 1, goodSeats: claimed, claimedSeats: claimed, ...fields });

  // One night's victim each.
  const nights = make();
  [1, 2, 3].forEach((seat) => add(nights, seat, seat, [sailor(nights, seat, seat)]));
  check(nights, 3 * COSTS.poisonFirstNight + COSTS.concealedSource);

  // What a fixed rule contradicts, at two seats.
  const contradicted = make();
  const rule = contradicted.hypothesis({ id: "rule", kind: "rule", seat: null, demonRole: "vortox" });
  [1, 2].forEach((seat) => add(contradicted, seat, seat, [rule]));
  [3, 4].forEach((seat) => add(contradicted, seat, seat, [sailor(contradicted, seat, seat)], [rule]));
  check(contradicted, COSTS.globalInfoRule + 2 * COSTS.poisonFirstNight + COSTS.concealedSource);

  // A source that hits everybody, next to one of its own poisonings.
  const shared = make();
  const minstrel = shared.hypothesis({
    id: "all", kind: "poison", seat: null, shared: true, wide: true, slot: {}, price: COSTS.poisonFirstNight, limit: null,
    goodRole: "w", hidden: true, holders: claimed,
  });
  [1, 2].forEach((seat) => add(shared, seat, seat, [minstrel]));
  add(shared, 3, 3, [sailor(shared, 3, 1)]);
  check(shared, 2 * COSTS.poisonFirstNight + COSTS.concealedSource);

  // The same source hitting everybody twice.
  const twice = make();
  [[1, 2], [3, 4]].forEach((seats, time) => {
    const everybody = twice.hypothesis({
      id: `all:${time}`, kind: "poison", seat: null, shared: true, wide: true, slot: {}, price: COSTS.poisonFirstNight,
      limit: null, goodRole: "w", hidden: true, holders: claimed,
    });
    seats.forEach((seat) => add(twice, seat, seat, [everybody]));
  });
  check(twice, 2 * COSTS.poisonFirstNight + COSTS.concealedSource);
});

// One source, held by 1 or by 2: the cheapest explanation of the second item needs player 1, those of the
// third and fourth need player 2. Items with fewer candidates come first, so the search starts with player 1
// and has to give that up again.
test("搜索放弃一个假设后，来源又可以由别人持有", () => {
  const problem = new Problem({ maxDrunks: 0, minionCapacity: 1, goodSeats: 0b110, claimedSeats: 0b110 });
  const poison = (id, price, goodRole = null, holders = 0) =>
    problem.hypothesis({ id, kind: "poison", seat: null, source: id, slot: {}, price, limit: null, goodRole, hidden: false, holders });
  const items = [
    [poison("either", 2, "w", 0b110)],
    [poison("player 1", 3, "w", 0b010), poison("another source", 9)],
    [poison("player 2", 4, "w", 0b100), poison("dear 1", 28), poison("dear 2", 29)],
    [poison("player 2 again", 4, "w", 0b100), poison("dear 3", 28), poison("dear 4", 29), poison("dear 5", 29)],
  ];
  items.forEach((candidates, index) =>
    problem.addItem({
      observation: {}, seat: index + 1, need: 1,
      candidates: [...candidates, problem.hypothesis({ id: `unexplained:${index}`, kind: "unexplained", seat: index + 1 })],
    }),
  );
  assert.equal(solveCover(problem).cost, 2 + 9 + 4 + 4);
  assert.ok(problem.greedy.cost > 2 + 9 + 4 + 4, "the greedy cover starts with player 1");
});

test("下界：全局规则与某座位自己的失败可以共用同一个酒鬼假设", () => {
  const problem = new Problem({ maxDrunks: 1, minionCapacity: 1 });
  const rule = problem.hypothesis({ id: "rule", kind: "rule", seat: null, demonRole: "vortox" });
  const drunk = problem.hypothesis({ id: "drunk:4", kind: "drunk", seat: 4 });
  const unexplained = (seat, name) => problem.hypothesis({ id: `unexplained:${name}`, kind: "unexplained", seat });
  [1, 2, 3].forEach((seat) =>
    problem.addItem({ observation: {}, seat, need: 1, candidates: [rule, unexplained(seat, seat)] }),
  );
  problem.addItem({ observation: {}, seat: 4, need: 1, candidates: [drunk, unexplained(4, 4)] });
  problem.addItem({ observation: {}, seat: 4, need: 1, when: [rule], candidates: [drunk, unexplained(4, "held")] });
  const solution = solveCover(problem);
  assert.equal(solution.cost, COSTS.globalInfoRule + COSTS.drunk);
  assert.ok(problem.greedy.rootCost <= solution.cost);
});

test("下界：两名酒鬼推翻同一座位的信息时，一个假设可以同时解释", () => {
  const problem = new Problem({ maxDrunks: 2, minionCapacity: 1 });
  const drunks = [1, 2].map((seat) => problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat }));
  const marked = problem.hypothesis({ id: "malfunction:7", kind: "malfunction", seat: 7 });
  const add = (seat, name, candidate, when) => {
    const unexplained = problem.hypothesis({ id: `unexplained:${name}`, kind: "unexplained", seat });
    problem.addItem({ observation: {}, seat, need: 1, candidates: [candidate, unexplained], ...(when ? { when } : {}) });
  };
  [[3, 0], [4, 0], [5, 1], [6, 1]].forEach(([seat, drunk]) => add(seat, seat, drunks[drunk]));
  drunks.forEach((drunk, index) => add(7, `held${index}`, marked, [drunk]));
  const solution = solveCover(problem);
  assert.equal(solution.cost, 2 * COSTS.drunk + COSTS.genericMalfunction);
  assert.ok(problem.greedy.rootCost <= solution.cost, `${problem.greedy.rootCost}`);
});

test("下界：同一条信息占两个条目时，一个假设可以同时解释", () => {
  // Under a Vortox (fixed here) a failure that cannot be false is also contradicted information.
  const problem = new Problem({ maxDrunks: 0, minionCapacity: 1 });
  const rule = problem.hypothesis({ id: "rule", kind: "rule", seat: null, demonRole: "vortox" });
  problem.fixed.push(rule);
  const observation = {};
  const spy = problem.hypothesis({ id: "misregister:2:a", kind: "misregister", seat: 1, minionRole: { roleId: "spy", pin: 2 } });
  const unexplained = problem.hypothesis({ id: "unexplained:a", kind: "unexplained", seat: 1 });
  problem.addItem({ observation, seat: 1, need: 1, candidates: [spy, unexplained] });
  problem.addItem({ observation, seat: 1, need: 1, candidates: [spy, unexplained], when: [rule] });
  assert.equal(solveCover(problem).cost, COSTS.globalInfoRule + COSTS.misregisterHidden);
  assert.equal(problem.greedy.rootCost, COSTS.globalInfoRule + COSTS.misregisterHidden);
});

test("建好的问题不带只在建立时用的索引", () => {
  const cache = {};
  const claims = { 1: outsider, 2: { ...outsider, id: "o2" }, 3: { ...outsider, id: "o3" } };
  const ctx = context([BARON, SAILOR], { claims, count: 8 });
  explainWorld(world(7, [8]), [], ctx, { cache, held: [] });
  assert.equal(cache.setups.length, 2);
  cache.setups.forEach(({ problem }) => {
    const { indexById, malfunctions, deniable } = problem;
    assert.deepEqual([indexById, malfunctions, deniable], [null, null, null]);
  });
});

test("后面的开局方案可能更便宜却没搜完时，结果标为近似", () => {
  // Two outsider claims beyond the slots: only the Baron's setup, the second one, is feasible.
  const claims = { 1: outsider, 2: { ...outsider, id: "o2" }, 3: { ...outsider, id: "o3" } };
  const ctx = context([BARON, SAILOR], { claims, count: 8 });
  const cache = {};
  const explain = (options) => explainWorld(world(7, [8]), [], ctx, { cache, held: [], ...options });
  assert.deepEqual([explain({}).violations, explain({}).approximate], [[], false]);
  // The same choice, with a cheaper first setup the budget did not reach.
  cache.setups[0].constraints = { ...cache.setups[0].constraints, violations: [] };
  cache.setups[0].problem.greedy = { ...cache.setups[0].problem.greedy, cost: 5, rootCost: -1 };
  assert.equal(explain({ nodeLimit: 0 }).approximate, true);
});

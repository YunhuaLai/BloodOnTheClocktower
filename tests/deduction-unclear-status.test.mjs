// A player whose status is 「?」 (unclear) may be alive or dead: the deduction allows both, so what is true
// is never called false because of them, and what is wrong either way still is.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { canBeFalse, checkObservation } from "../frontend/scripts/deduction/checkers.js";
import { checkHardConstraints } from "../frontend/scripts/deduction/constraints.js";
import { collectEffects } from "../frontend/scripts/deduction/effects.js";
import { buildSeatInfo } from "../frontend/scripts/deduction/explain-seats.js";
import { extractObservations, getPlayerRole } from "../frontend/scripts/deduction/observations.js";
import { analyzeAllWorlds } from "../frontend/scripts/deduction/scorer.js";
import { generateWorlds, makeWorld } from "../frontend/scripts/deduction/worlds.js";

const ROLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../backend/data/library/roles");
// 共情者 占卜师 士兵 镇长 管家 投毒者 红唇女郎 小恶魔 神谕者 提夫林 植物学家
const ids = ["r005", "r006", "r011", "r012", "r013", "r017", "r020", "r021", "r056", "r197", "r1965"];
const load = (wanted) => fs.readdirSync(ROLES).filter((name) => wanted.includes(name.split("-")[0]))
  .map((name) => yaml.load(fs.readFileSync(path.join(ROLES, name), "utf8")));
const roles = [...load(ids), { id: "t1", name: "替罪羊", type: "traveller" }];
// 间谍 诺-达鲺: only for the games that name them.
const catalog = { roles: [...roles, ...load(["r018", "r082"])], scripts: [] };

const night = (phaseNumber) => ({ phaseType: "night", phaseNumber });
const killed = (number) => ({ status: "night-dead", death: { ...night(number), cause: "night" } });
const alive = { status: "alive", death: null };
const unclear = { status: "unclear", death: null };
const learnt = (number, result, target = {}) => ({ ...night(number), targetEntries: [target], resultEntries: [result] });

// `about`: seat -> what differs from a living player without a claim. Seats past `playerCount` are travellers.
function gameOf(about, playerCount = 7) {
  const seats = Math.max(playerCount, ...Object.keys(about).map(Number));
  return {
    mode: "player", scriptMode: "custom", customRoleIds: ids, travellerRoleIds: ["t1"], playerCount, timeline: [], dayRecords: [],
    players: Array.from({ length: seats }, (_, index) => {
      const { records, ...player } = about[index + 1] || {};
      return {
        id: `p${index + 1}`, seat: index + 1, claim: "", alignment: "unknown", condition: "unknown", ...alive,
        ...(index >= playerCount ? { isTraveller: true, seatType: "traveller", claim: "替罪羊" } : {}),
        ...player, ...(records ? { roleInfo: { version: 3, records } } : {}),
      };
    }),
  };
}

const worldOf = (demon, ...minions) => makeWorld(demon, minions, [demon, ...minions]);

// Every observation of the game with how to judge it: can it be true, can it be false in this world?
function judging(game) {
  const { players, seating, observations } = extractObservations(game, catalog);
  const seatInfo = buildSeatInfo(players, (item) => getPlayerRole(item, game, catalog));
  const context = { game, players, seating, seatInfo, effects: collectEffects(roles) };
  const judge = (item, world) => [checkObservation(item, world, context), canBeFalse(item, world, context)];
  return { observations, judge };
}

// Which counts 0-3 `claim` on seat 1 could have learnt on night 3 in a world with demon 3 and minion 6.
function possibleCounts(claim, others, target) {
  return [0, 1, 2, 3].filter((count) => {
    const { observations: [item], judge } = judging(gameOf({ ...others, 1: { claim, records: [learnt(3, { count: String(count) }, target)] } }));
    return item && judge(item, worldOf(3, 6))[0];
  });
}

test("共情者：邻座标「?」时，他和他后面那一位都算可能的邻座", () => {
  const empath = (others) => possibleCounts("共情者", others);
  assert.deepEqual(empath({}), [0], "7 and 2");
  assert.deepEqual(empath({ 2: killed(2) }), [1], "7 and 3");
  assert.deepEqual(empath({ 2: unclear }), [0, 1], "7 and 2, or 7 and 3");
  assert.deepEqual(empath({ 2: unclear, 7: unclear }), [0, 1, 2]);
  // An evil 「?」, and a dead one on the way.
  assert.deepEqual(empath({ 2: killed(2), 3: unclear }), [0, 1], "3, or 4 past him");
  assert.deepEqual(empath({ 4: unclear, 5: unclear }), [0], "nobody asks about those further away");

  const { observations: [item] } = judging(gameOf({ 1: { claim: "共情者", records: [learnt(3, { count: "1" })] }, 2: unclear }));
  assert.deepEqual(item.targetOptions, [[7, 2], [7, 3]]);
  assert.match(item.label, /可能是/);
  assert.equal(item.usesCurrentState, false);
});

test("神谕者：标「?」的邪恶玩家可算可不算，善良的不影响", () => {
  const oracle = (others) => possibleCounts("神谕者", others);
  assert.deepEqual(oracle({ 3: unclear }), [0, 1]);
  assert.deepEqual(oracle({ 3: unclear, 6: killed(2) }), [1, 2]);
  assert.deepEqual(oracle({ 3: unclear, 6: unclear }), [0, 1, 2]);
  assert.deepEqual(oracle({ 2: unclear, 6: killed(2) }), [1]);
  // Travellers: 8 is evil.
  assert.deepEqual(oracle({ 8: { ...unclear, alignment: "evil" } }), [0, 1]);
  assert.deepEqual(oracle({ 8: { ...unclear, alignment: "good" } }), [0]);
});

test("植物学家和提夫林：目标或目标的邻座标「?」", () => {
  assert.deepEqual(possibleCounts("植物学家", {}, { seat: "4" }), [1], "3 and 5");
  assert.deepEqual(possibleCounts("植物学家", { 3: unclear }, { seat: "4" }), [0, 1], "3 and 5, or 2 and 5");
  assert.deepEqual(possibleCounts("植物学家", { 5: unclear }, { seat: "4" }), [1, 2]);
  assert.deepEqual(possibleCounts("植物学家", { 4: unclear }, { seat: "4" }), [1], "the target's own state never matters");

  // 提夫林 chooses a living player: one known to be dead says nothing, a 「?」 may well have been alive.
  assert.deepEqual(possibleCounts("提夫林", { 4: killed(2) }, { seat: "4" }), []);
  assert.deepEqual(possibleCounts("提夫林", { 4: unclear }, { seat: "4" }), [1]);
});

test("没写阶段的信息也一样：「?」不是现在已死", () => {
  const { observations: [item], judge } = judging(gameOf({
    1: { claim: "共情者", roleInfo: { version: 2, targetEntries: [], resultEntries: [{ count: "0" }] } }, 2: unclear,
  }));
  assert.equal(item.phase, null);
  assert.deepEqual(judge(item, worldOf(3, 6)), [true, true]);
});

test("恶魔标「?」：可能还活着，不算没有恶魔；确实死了的照旧", () => {
  const violations = (about) => {
    const seatInfo = buildSeatInfo(gameOf(about).players, () => null);
    return checkHardConstraints(worldOf(3, 6), { game: { playerCount: 7 }, seatInfo, effects: collectEffects(roles) }).violations;
  };
  assert.deepEqual(violations({ 3: unclear }), []);
  assert.deepEqual(violations({ 3: killed(2) }).map(({ type }) => type), ["dead_demon"]);
});

test("传位：继任者或其他人标「?」时可能还活着；原恶魔标「?」时两种都留着", () => {
  const successors = (about, pool = roles) => {
    const { players } = gameOf(about);
    return generateWorlds({ playerCount: 7 }, players, collectEffects(pool)).worlds
      .filter((world) => world.succession?.fromSeat === 3).map((world) => world.demonSeat).sort();
  };
  assert.deepEqual(successors({ 3: killed(3), 6: killed(2) }), [1, 2, 4, 5, 7]);
  assert.deepEqual(successors({ 3: killed(3), 6: unclear }), [1, 2, 4, 5, 6, 7]);
  assert.deepEqual(successors({ 3: unclear }), [1, 2, 4, 5, 6, 7]);

  // 红唇女郎 needs 5 alive: 1, 2, 3 and two who may be.
  const scarletWoman = roles.filter((role) => role.name === "红唇女郎");
  const others = { 3: { status: "executed", death: { phaseType: "day", phaseNumber: 3, cause: "execution" } }, 6: killed(2), 7: killed(3) };
  assert.deepEqual(successors({ ...others, 4: unclear, 5: unclear }, scarletWoman), [1, 2, 4, 5]);
  assert.deepEqual(successors({ ...others, 4: unclear, 5: killed(2) }, scarletWoman), []);
});

test("原恶魔标「?」又传了位：不知道何时传的，之前和之后得到的信息都成立", () => {
  const asked = (has_demon) => learnt(2, { has_demon }, { seat1: "6", seat2: "7" });
  const variant = (status, answer) => {
    const game = gameOf({ 1: { claim: "占卜师", records: [asked(answer)] }, 3: status });
    const { observations: [item], judge } = judging(game);
    const world = generateWorlds(game, game.players, collectEffects(roles)).worlds
      .find((each) => each.succession?.fromSeat === 3 && each.succession.toSeat === 6);
    return judge(item, world);
  };
  assert.deepEqual([variant(unclear, "no"), variant(unclear, "yes")], [[true, true], [true, true]]);
  // Recorded deaths keep their answer: before it 6 was a minion, from it on the demon.
  assert.deepEqual([variant(killed(3), "no"), variant(killed(2), "no")], [[true, false], [false, true]]);
  assert.deepEqual(variant({ status: "night-dead", death: null }, "no"), [false, true], "no recorded phase: the current state");
});

// Demon 3, dead on night or day 3, and the minion who took over. Every wrong answer has its cause in the
// time before, when the successor was still a minion.
test("原恶魔标「?」又传了位：传位之前的错误信息照样能解释，代价和死亡有记录时一样", () => {
  const roleId = (name) => catalog.roles.find((role) => role.name === name).id;
  const asked = (number, seat1, seat2, has_demon) => learnt(number, { has_demon }, { seat1, seat2 });
  const executed = { status: "executed", death: { phaseType: "day", phaseNumber: 3, cause: "execution" } };
  const cases = [
    ["继任者原来是投毒者", "poisoned", ["共情者", "士兵", "投毒者", "小恶魔"], 6, killed(3), {
      1: { claim: "共情者", records: [learnt(1, { count: "1" })] },
    }],
    ["继任者原来是间谍", "misregister", ["共情者", "士兵", "间谍", "小恶魔"], 2, killed(3), {
      1: { claim: "共情者", records: [learnt(1, { count: "0" })] },
    }],
    ["恶魔自己让人中毒", "poisoned", ["共情者", "占卜师", "镇长", "士兵", "红唇女郎", "诺-达鲺"], 6, executed, {
      2: { claim: "共情者", records: [learnt(1, { count: "2" })] }, 4: { claim: "占卜师" }, 5: { claim: "镇长" }, 7: { claim: "士兵" },
    }],
    ["红鲱鱼不牵连传位之前查过继任者的那一夜", "red_herring", ["占卜师", "士兵", "投毒者", "小恶魔"], 6, killed(3), {
      1: { claim: "占卜师", records: [asked(1, "6", "7", "no"), asked(2, "4", "5", "yes")] },
    }],
  ];
  cases.forEach(([name, type, pool, successor, death, about]) => {
    const variant = (status) => {
      const game = { ...gameOf({ ...about, 3: status }), customRoleIds: pool.map(roleId) };
      return analyzeAllWorlds(game, catalog)
        .find(({ world }) => world.demonSeat === successor && world.initialDemonSeat === 3 && world.evilSeats.length === 2);
    };
    const [dated, open] = [variant(death), variant(unclear)];
    [dated, open].forEach((result) => {
      assert.equal(result.unexplainedCount, 0, name);
      assert.ok(result.hypotheses.some((item) => item.type === type), `${name}：${result.hypotheses.map((item) => item.type)}`);
    });
    assert.equal(open.cost, dated.cost, name);
    // The page says that both sides of the succession count; the output of other games has no such field.
    assert.deepEqual([open.world.succession.anyTime, "anyTime" in dated.world.succession], [true, false]);
  });
});

test("整局分析：给几名玩家标「?」，真相仍然可行，好人的真信息一条都不判假", () => {
  // Demon 3, minion 6; 2 died on night 2, 5 on night 3.
  const about = {
    1: { claim: "共情者", records: [learnt(1, { count: "0" }), learnt(2, { count: "1" }), learnt(3, { count: "1" })] },
    2: killed(2),
    3: { claim: "士兵" },
    4: { claim: "神谕者", records: [learnt(2, { count: "0" }), learnt(3, { count: "0" })] },
    5: { claim: "镇长", ...killed(3) },
    6: { claim: "占卜师" },
    7: { claim: "植物学家", records: [learnt(3, { count: "2" }, { seat: "4" })] },
  };
  const truth = (marked) => {
    const game = gameOf(Object.fromEntries(Object.entries(about).map(([seat, item]) => [seat, marked.includes(Number(seat)) ? { ...item, ...unclear } : item])));
    return analyzeAllWorlds(game, catalog).find(({ world }) => !world.succession && world.demonSeat === 3 && String(world.minionSeats) === "6");
  };
  const plain = truth([]);
  assert.deepEqual([plain.feasible, plain.falseObservations.length], [true, 0]);
  [[2], [3], [6], [2, 5], [2, 3], [3, 6], [2, 3, 7], [1, 4, 7]].forEach((marked) => {
    const world = truth(marked);
    assert.deepEqual([world.feasible, world.falseObservations.map(({ observation }) => observation.label)], [true, []], `${marked} 标「?」`);
    assert.equal(world.cost, plain.cost, `${marked} 标「?」`);
  });
});

// 「?」 is exactly "alive or dead": the answer is what the two give together, no looser and no tighter.
test("随机对局：标「?」的判断等于逐一当成活着和已死的判断合起来", () => {
  let state = 20261223;
  const int = (n) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % n;
  };
  const claims = ["共情者", "神谕者", "植物学家", "提夫林"];
  let differs = 0;
  for (let round = 0; round < 60; round += 1) {
    const playerCount = 5 + int(5);
    const total = playerCount + int(3);
    const about = {};
    for (let seat = 1; seat <= total; seat += 1) {
      const target = String(((seat + int(total - 1)) % total) + 1);
      about[seat] = {
        ...(int(3) ? alive : killed(1 + int(3))),
        ...(seat > playerCount ? { alignment: ["good", "evil", "unknown"][int(3)] } : {}),
        ...(seat <= playerCount && int(2) ? { claim: claims[int(4)], records: [1, 2, 3].map((number) => learnt(number, { count: String(int(3)) }, { seat: target })) } : {}),
      };
    }
    const marked = [...new Set([1 + int(total), 1 + int(total), 1 + int(total)])];
    const withStatus = (statusOf) => judging(gameOf({ ...about, ...Object.fromEntries(marked.map((seat, index) => [seat, { ...about[seat], ...statusOf(index) }])) }, playerCount));
    const open = withStatus(() => unclear);
    const ways = Array.from({ length: 1 << marked.length }, (_, bits) => withStatus((index) => ((bits >> index) & 1 ? killed(1) : alive)));
    const worlds = Array.from({ length: 6 }, () => {
      const demon = 1 + int(playerCount);
      return worldOf(demon, ((demon + int(playerCount - 1)) % playerCount) + 1);
    });
    open.observations.forEach((item) => {
      const same = (other) => other.sourceSeat === item.sourceSeat && other.rowIndex === item.rowIndex;
      // Everybody else dead leaves an 共情者 without neighbours, which is not read as an observation.
      if (item.targetOptions?.some((group) => !group.length)) {
        return;
      }
      worlds.forEach((world) => {
        const answers = ways.flatMap((way) => way.observations.filter(same).map((other) => way.judge(other, world)));
        const expected = [0, 1].map((side) => answers.some((answer) => answer[side]));
        assert.deepEqual(open.judge(item, world), expected, `第${round}局 ${marked} 标「?」：${item.label}`);
        differs += expected[0] && expected[1] ? 1 : 0;
      });
    });
  }
  assert.ok(differs > 200, "「?」 left enough of the answers open to compare");
});

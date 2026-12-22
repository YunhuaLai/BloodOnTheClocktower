// Travellers in the deduction (frontend/scripts/deduction/seating.js): they count as neighbours, as
// distance and as evil players, but are never part of a world. Their team is open unless marked.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { canBeFalse, checkObservation } from "../frontend/scripts/deduction/checkers.js";
import { collectEffects } from "../frontend/scripts/deduction/effects.js";
import { buildSeatInfo } from "../frontend/scripts/deduction/explain-seats.js";
import { malfunctionsBy } from "../frontend/scripts/deduction/malfunction-sources.js";
import { extractObservations, getPlayerRole } from "../frontend/scripts/deduction/observations.js";
import { analyzeAllWorlds, analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { MAX_DEPARTURES, validateDeductionGame } from "../frontend/scripts/deduction/validation.js";
import { makeWorld } from "../frontend/scripts/deduction/worlds.js";

const ROLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../backend/data/library/roles");
const ids = [
  "r001", "r004", "r005", "r006", "r011", "r013", "r016", "r017", "r021", // 洗衣妇 厨师 共情者 占卜师 士兵 管家 陌客 投毒者 小恶魔
  "r028", "r048", "r049", "r051", "r056", "r058", // 赌徒 钟表匠 贵族 筑梦师 神谕者 女裁缝
  "r082", "r084", "r100", "r197", // 诺-达鲺 事务官 修行者 提夫林
];
const files = fs.readdirSync(ROLES).filter((name) => ids.includes(name.split("-")[0]));
const roles = [
  ...files.map((name) => yaml.load(fs.readFileSync(path.join(ROLES, name), "utf8"))),
  { id: "t1", name: "替罪羊", type: "traveller" },
  { id: "t2", name: "枪手", type: "traveller" },
];
const catalog = { roles, scripts: [] };
const idOf = (name) => roles.find((role) => role.name === name).id;

const night = (phaseNumber) => ({ phaseType: "night", phaseNumber });
const day = (phaseNumber) => ({ phaseType: "day", phaseNumber });
const exiled = (phaseNumber) => ({ status: "night-dead", death: { ...day(phaseNumber), cause: "exile" } });
const player = (seat, extra = {}) => ({ id: `p${seat}`, seat, claim: "", status: "alive", alignment: "unknown", ...extra });
const traveller = (seat, extra = {}) => player(seat, { isTraveller: true, seatType: "traveller", claim: "替罪羊", ...extra });
const learnt = (phase, result, target = {}) => ({
  version: 3,
  records: [{ ...phase, targetEntries: [target], resultEntries: [result] }],
});

// 7 residents: 1 has the information, 3 is the demon and 7, next to the travellers, the minion.
function gameOf(claim, roleInfo, travellers = [], extra = {}) {
  const players = Array.from({ length: 7 }, (_, index) => player(index + 1));
  Object.assign(players[0], { claim, roleInfo });
  return { mode: "player", scriptMode: "free", playerCount: 7, timeline: [], dayRecords: [], players: [...players, ...travellers], ...extra };
}

const world = makeWorld(3, [7], [3, 7]);

function judge(game, inWorld = world) {
  const { players, seating, observations, unsupported } = extractObservations(game, catalog);
  const context = { game, players, seating, seatInfo: buildSeatInfo(players, (item) => getPlayerRole(item, game, catalog)), effects: collectEffects(roles) };
  return {
    unsupported,
    observations,
    answer: observations.map((item) => (checkObservation(item, inWorld, context) ? "真" : "") + (canBeFalse(item, inWorld, context) ? "假" : "")).join(),
  };
}

const answers = (claim, results, travellers, phase = night(2), target = {}) =>
  results.map((result) => judge(gameOf(claim, learnt(phase, result, target), travellers)).answer);
const counts = (key, ...values) => values.map((value) => ({ [key]: String(value) }));

test("共情者的存活邻座包括旅行者：标了阵营按标注，没标就两种都可能", () => {
  const empath = (...travellers) => answers("共情者", counts("count", 0, 1, 2), travellers);
  assert.deepEqual(empath(), ["假", "真", "假"], "7 号是爪牙");
  assert.deepEqual(empath(traveller(8, { alignment: "good" })), ["真", "假", "假"]);
  assert.deepEqual(empath(traveller(8, { alignment: "evil" })), ["假", "真", "假"]);
  assert.deepEqual(empath(traveller(8)), ["真假", "真假", "假"]);
  assert.deepEqual(empath(traveller(8, { alignment: "suspect" })), ["真假", "真假", "假"], "怀疑不是标注");
  // Dead ones are passed over like anybody else, from the night after their exile.
  const gone = traveller(9, { alignment: "good", ...exiled(1) });
  assert.deepEqual(empath(traveller(8, { alignment: "evil" }), gone), ["假", "真", "假"]);
  assert.deepEqual(answers("共情者", counts("count", 0, 1), [traveller(8, { alignment: "evil" }), gone], night(1)), ["真", "假"]);
});

test("旅行者加入前和离开后不算在场，说不准时两种座位都算", () => {
  const empath = (phase, extra) => answers("共情者", counts("count", 0, 1), [traveller(8, { alignment: "good", ...extra })], phase);
  assert.deepEqual(empath(night(2), { joinedDay: 3 }), ["假", "真"]);
  assert.deepEqual(empath(night(4), { joinedDay: 3 }), ["真", "假"]);
  // Night 3 comes before day 3: only the phase they were added in tells.
  assert.deepEqual(empath(night(3), { joinedDay: 3 }), ["真假", "真假"]);
  assert.deepEqual(empath(night(3), { joinedDay: 3, joinedPhase: day(3) }), ["假", "真"]);
  assert.deepEqual(empath(night(3), { joinedDay: 3, joinedPhase: night(3) }), ["真", "假"]);
  assert.deepEqual(empath(night(1), {}), ["真", "假"], "没有加入记录的旧数据：开局就在");
  assert.deepEqual(empath(night(1), { joinedDay: 1, joinedPhase: day(1) }), ["真假", "真假"]);

  const unsure = judge(gameOf("共情者", learnt(night(3), { count: "0" }), [traveller(8, { joinedDay: 3 })])).observations[0];
  assert.deepEqual([unsure.targets, unsure.targetOptions], [[8, 2, 7], [[8, 2], [7, 2]]]);
  assert.match(unsure.label, /存活邻座（可能是8号、2号、7号）/);

  const left = { departures: [{ before: 0, alignment: "good", joinedDay: 1, joinedPhase: night(1), leftPhase: day(2), status: "alive" }] };
  const after = (number, count) => judge(gameOf("共情者", learnt(night(number), { count }), [], left)).answer;
  assert.deepEqual([after(2, "0"), after(2, "1"), after(3, "0"), after(3, "1")], ["真", "假", "假", "真"]);
  assert.match(judge(gameOf("共情者", learnt(night(2), { count: "0" }), [], left)).observations[0].label, /2号、已离场的旅行者中有0红/);
  // `before`: whoever left sat on the far side of the one still there, so out of reach of 1.
  const both = { departures: [{ ...left.departures[0], alignment: "evil" }] };
  assert.equal(judge(gameOf("共情者", learnt(night(2), { count: "0" }), [traveller(8, { alignment: "good" })], both)).answer, "真");
});

test("厨师：只有旅行者凑得出来的对数才可能", () => {
  const chef = (travellers, ...values) => answers("厨师", counts("count", ...values), travellers, night(1));
  assert.deepEqual(chef([], 0, 1), ["真", "假"]);
  assert.deepEqual(chef([traveller(8, { alignment: "evil" })], 0, 1), ["假", "真"]);
  assert.deepEqual(chef([traveller(8)], 0, 1, 2), ["真假", "真假", "假"]);
  // 1 and 7 evil around one traveller: both pairs or neither, never one.
  const around = makeWorld(1, [7], [1, 7]);
  const game = (count) => {
    const result = gameOf("", undefined, [traveller(8)]);
    Object.assign(result.players[1], { claim: "厨师", roleInfo: learnt(night(1), { count }) });
    return judge(result, around).answer;
  };
  assert.deepEqual(["0", "1", "2"].map(game), ["真假", "假", "真假"]);
});

test("距离、方向、死亡人数都算上旅行者", () => {
  // From 3 to 7: four steps up, or 3-2-1-(travellers)-7.
  const clock = (travellers) => answers("钟表匠", counts("distance", 3, 4), travellers, night(1));
  assert.deepEqual(clock([]), ["真", "假"]);
  assert.deepEqual(clock([traveller(8)]), ["假", "真"]);
  assert.deepEqual(clock([traveller(8, { joinedDay: 1, joinedPhase: day(1) })]), ["真假", "真假"]);
  assert.deepEqual(clock([traveller(8, { joinedDay: 2 })]), ["真", "假"]);

  const monk = (travellers) => answers("修行者", [{ direction: "clockwise" }, { direction: "counterclockwise" }], travellers);
  assert.deepEqual(monk([]), ["假", "真"], "7 号一步，3 号两步");
  assert.deepEqual(monk([traveller(8, { alignment: "good" }), traveller(9, { alignment: "good" })]), ["真", "假"]);
  assert.deepEqual(monk([traveller(8, { alignment: "good" }), traveller(9, { alignment: "evil" })]), ["假", "真"]);
  assert.deepEqual(monk([traveller(8, { alignment: "good" }), traveller(9)]), ["真假", "真假"]);

  const oracle = (extra, phase) => answers("神谕者", counts("count", 0, 1), [traveller(8, { ...exiled(2), ...extra })], phase);
  assert.deepEqual(oracle({ alignment: "evil" }, night(3)), ["假", "真"]);
  assert.deepEqual(oracle({ alignment: "evil" }, night(2)), ["真", "假"], "当时还没被流放");
  assert.deepEqual(oracle({ alignment: "good" }, night(3)), ["真", "假"]);
  assert.deepEqual(oracle({}, night(3)), ["真假", "真假"]);
});

test("人数写成文字时按数字算", () => {
  const cases = [
    ["钟表匠", learnt(night(1), { distance: "3" }), []],
    ["钟表匠", learnt(night(1), { distance: "3" }), [traveller(8, { joinedDay: 1, joinedPhase: night(1) })]],
    ["共情者", learnt(night(1), { count: "1" }), []],
  ];
  cases.forEach(([claim, roleInfo, travellers]) => {
    const game = gameOf(claim, roleInfo, travellers);
    const text = { ...game, playerCount: String(game.playerCount) };
    assert.deepEqual(validateDeductionGame(text), []);
    assert.deepEqual(analyzeWorlds(text, catalog), analyzeWorlds(game, catalog), claim);
  });
});

test("以旅行者为目标的信息", () => {
  const about = (claim, results, extra, target) => answers(claim, results, [traveller(8, extra)], night(2), target);
  // Same team as 2, who is good.
  const team = [{ same_team: "yes" }, { same_team: "no" }];
  assert.deepEqual(about("女裁缝", team, { alignment: "good" }, { seat1: "2", seat2: "8" }), ["真", "假"]);
  assert.deepEqual(about("女裁缝", team, { alignment: "evil" }, { seat1: "2", seat2: "8" }), ["假", "真"]);
  assert.deepEqual(about("女裁缝", team, {}, { seat1: "2", seat2: "8" }), ["真假", "真假"]);
  // The demon is never a traveller.
  const demon = [{ has_demon: "yes" }, { has_demon: "no" }];
  assert.deepEqual(about("占卜师", demon, {}, { seat1: "2", seat2: "8" }), ["假", "真"]);
  // Their character is public: a guess is right or wrong, and no townsfolk's.
  const guess = (role) => about("赌徒", [{ correct: "yes" }, { correct: "no" }], {}, { seat: "8", role });
  assert.deepEqual(guess("替罪羊"), ["真", "假"]);
  assert.deepEqual(guess("枪手"), ["假", "真"]);
  assert.deepEqual(guess("士兵"), ["假", "真"]);
  assert.deepEqual(about("洗衣妇", [{ seat1: "8", seat2: "3", role: "士兵" }], {}), ["假"]);
  // 贵族: exactly one of three is evil. 事务官: a good player.
  const noble = [{ seat1: "2", seat2: "4", seat3: "8" }];
  assert.deepEqual(about("贵族", noble, { alignment: "evil" }), ["真"]);
  assert.deepEqual(about("贵族", noble, { alignment: "good" }), ["假"]);
  assert.deepEqual(about("贵族", noble, {}), ["真假"]);
  const steward = [{ seat: "8" }];
  assert.deepEqual([{ alignment: "evil" }, { alignment: "good" }, {}].map((extra) => about("事务官", steward, extra)[0]), ["假", "真", "真假"]);
  // The Dreamer may not choose a traveller.
  const dream = judge(gameOf("筑梦师", learnt(night(2), { good_role: "士兵", evil_role: "小恶魔" }, { seat: "8" }), [traveller(8)]));
  assert.deepEqual([dream.observations.length, dream.unsupported.map((item) => item.status)], [0, ["incomplete"]]);
});

test("提夫林数到旅行者：目标阵营未知时，对错两种情况都算", () => {
  // Between 1 and 8, clockwise: 2 to 7, two evil. An evil target makes the number wrong.
  const tiefling = (extra) => answers("提夫林", counts("count", 1, 2), [traveller(8, extra), traveller(9, { alignment: "good" })], night(2), { seat: "8" });
  assert.deepEqual(tiefling({ alignment: "good" }), ["假", "真"]);
  assert.deepEqual(tiefling({ alignment: "evil" }), ["真假", ""]);
  assert.deepEqual(tiefling({}), ["真假", "真"]);
  // The last in the circle sits next to 1: not a legal target.
  assert.equal(judge(gameOf("提夫林", learnt(night(2), { count: "2" }, { seat: "8" }), [traveller(8)])).observations.length, 0);
});

test("占卜师的红鲱鱼可以是没有标为邪恶的旅行者", () => {
  const costs = (extra) => {
    const records = [night(1), night(2)].map((phase) => learnt(phase, { has_demon: "yes" }, { seat1: "2", seat2: "8" }).records[0]);
    const game = { ...gameOf("占卜师", { version: 3, records }, [traveller(8, extra)]), scriptMode: "custom", customRoleIds: ["r006", "r011", "r021", "r017"] };
    const found = analyzeAllWorlds(game, catalog).find((item) => item.world.demonSeat === 3 && item.world.minionSeats[0] === 7);
    return found.hypotheses.map((item) => [item.type, item.seat]);
  };
  // Both seats could be it: the solver takes the first it finds.
  assert.deepEqual(costs({ alignment: "evil" }), [["red_herring", 2]]);
  const twice = (seat2) => ({ version: 3, records: [1, 2].map((number) => learnt(night(number), { has_demon: "yes" }, { seat1: seat2 === "8" && number === 2 ? "4" : "2", seat2 }).records[0]) });
  const game = { ...gameOf("占卜师", twice("8"), [traveller(8)]), scriptMode: "custom", customRoleIds: ["r006", "r011", "r021", "r017"] };
  const found = analyzeAllWorlds(game, catalog).find((item) => item.world.demonSeat === 3 && item.world.minionSeats[0] === 7);
  assert.deepEqual(found.hypotheses.map((item) => [item.type, item.seat]), [["red_herring", 8]], "两夜共同的只有 8 号");
});

test("旅行者不进入世界枚举，也不占诺-达鲺的邻座", () => {
  const travellers = [traveller(8, { alignment: "evil" }), traveller(9)];
  const info = learnt(night(1), { count: "1" });
  const before = analyzeWorlds(gameOf("厨师", info), catalog);
  const after = analyzeWorlds(gameOf("厨师", info, travellers), catalog);
  assert.equal(after.worldsChecked, before.worldsChecked);
  assert.deepEqual(after.setup, before.setup);
  assert.deepEqual(after.players.map((item) => item.seat), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(Object.keys(after.seatSummary), Object.keys(before.seatSummary));
  assert.ok(after.results.every(({ world: item }) => item.evilSeats.every((seat) => seat <= 7)));

  // The demon at 7: past both travellers, the nearest townsfolk is 1.
  const game = gameOf("共情者", learnt(night(2), { count: "2" }), travellers);
  const { players, seating, observations } = extractObservations(game, catalog);
  const context = { game, players, seating, seatInfo: buildSeatInfo(players, (item) => getPlayerRole(item, game, catalog)), effects: collectEffects(roles) };
  const source = context.effects.malfunctionSources.find((item) => item.victims === "townsfolk_neighbours");
  assert.equal(malfunctionsBy(source, observations[0], makeWorld(7, [4], [4, 7]), context).length, 1);
});

test("座位无效或重复的旅行者不算数", () => {
  const odd = [traveller(3, { alignment: "evil" }), traveller("", { alignment: "evil" }), traveller(8, { alignment: "good" }), traveller(8, { alignment: "evil" })];
  assert.deepEqual(answers("共情者", counts("count", 0, 1), odd), ["真", "假"]);
});

test("离场的旅行者最多带 10 名", () => {
  const withGone = (departures) => validateDeductionGame({ ...gameOf("", undefined), departures });
  assert.deepEqual(withGone(Array(MAX_DEPARTURES).fill({})), []);
  assert.match(withGone(Array(MAX_DEPARTURES + 1).fill({})).join(), /departures/);
  assert.match(withGone({}).join(), /departures/);
});

// The unknowns taken one by one: an answer is possible exactly when it is in one of the settled cases.
test("阵营和在场未知时的判断，等于把每种可能逐一算过再合并", () => {
  let seed = 20261222;
  const random = (count) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) % count;
  };
  const kinds = [
    ["厨师", "count"], ["共情者", "count"], ["钟表匠", "distance"], ["神谕者", "count"], ["修行者", "direction"], ["提夫林", "count"], ["女裁缝", "same_team"],
  ];
  const settle = (list) =>
    list.reduce(
      (cases, item) => {
        const teams = ["good", "evil"].includes(item.alignment) ? [item] : ["good", "evil"].map((alignment) => ({ ...item, alignment }));
        const all = teams.flatMap((one) => (one.joinedDay === 2 && !one.joinedPhase ? [night(2), day(2)].map((joinedPhase) => ({ ...one, joinedPhase })) : [one]));
        return cases.flatMap((done) => all.map((one) => [...done, one]));
      },
      [[]],
    );
  let open = 0;
  for (let round = 0; round < 400; round += 1) {
    const [claim, key] = kinds[round % kinds.length];
    const travellers = Array.from({ length: 1 + random(4) }, (_, index) =>
      traveller(8 + index, {
        alignment: ["good", "evil", "unknown", "unknown"][random(4)],
        ...(random(3) ? {} : { joinedDay: 2 }),
        ...(random(4) ? {} : exiled(1)),
      }),
    );
    const evil = [2 + random(6), 2 + random(6)];
    if (evil[0] === evil[1]) {
      continue;
    }
    const value = key === "direction" ? ["clockwise", "counterclockwise"][random(2)] : key === "same_team" ? ["yes", "no"][random(2)] : String(random(5));
    const target = { seat: String(3 + random(4 + travellers.length)), seat1: String(2 + random(3)), seat2: String(5 + random(3 + travellers.length)) };
    const ask = (list) => judge(gameOf(claim, learnt(night(2), { [key]: value }, target), list), makeWorld(evil[0], [evil[1]], evil)).answer;
    const cases = settle(travellers).map(ask).filter(Boolean);
    const union = (cases.some((item) => item.includes("真")) ? "真" : "") + (cases.some((item) => item.includes("假")) ? "假" : "");
    const answer = ask(travellers);
    // A target who may be next to the source: the settled case without anybody between them is no legal choice.
    assert.equal(answer, union, `${round} ${claim} ${value} ${JSON.stringify([evil, target, travellers])}`);
    open += answer === "真假" ? 1 : 0;
  }
  assert.ok(open > 50, `${open}`);
});

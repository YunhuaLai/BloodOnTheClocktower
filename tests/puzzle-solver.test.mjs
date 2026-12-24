// 每日推理的规则、题库和出题脚本。求解器决定一道题是不是只有一个答案，所以另有一份又慢又直白的
// 求解器（fixtures/puzzle-brute-force.mjs）来核对它。
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import yaml from "js-yaml";

import { PUZZLES } from "../frontend/scripts/puzzle/puzzle-bank.js";
import { FIRST_DAY, describeDay, starsOf } from "../frontend/scripts/puzzle/puzzle-days.js";
import { readPuzzle, writePuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { ROLES, SETUP } from "../frontend/scripts/puzzle/puzzle-roles.js";
import { evilNeighbours, evilPairs, judge, livingNeighbours, readTimeline, setups, solve } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { WEEKDAYS, choose, planFor, shortlist } from "../scripts/generate-daily-puzzles.mjs";
import { dealStory, randomFrom, tellStory } from "../scripts/lib/puzzle-story.mjs";
import { bruteForce, stands } from "./fixtures/puzzle-brute-force.mjs";

const answersOf = (puzzle) => solve(puzzle).map((world) => [world.demon, world.minion, world.minionRole, world.drunk].join("-")).sort();
// 假设：恶魔-爪牙-爪牙角色-酒鬼（0 是没有）。返回对不上的地方：「种类 座位」。
function problemsOf(line, assumed) {
  const [demon, minion, role, drunk] = assumed.split(" ");
  const minionRole = Object.keys(ROLES).find((key) => ROLES[key].code === role);
  return judge(readPuzzle(line), { demon: +demon, minion: +minion, minionRole, drunk: +drunk })
    .problems.map(({ kind, seat, seats }) => `${kind} ${seat ?? seats.join()}`);
}

test("角色名、类型和编号跟资料库一致，正好是暗流涌动的 22 个", () => {
  // 只读用得着的几个文件，不解析整个资料库。
  const library = new URL("../backend/data/library/", import.meta.url);
  const read = (folder, id) => {
    const name = fs.readdirSync(new URL(folder, library)).find((file) => file.startsWith(`${id}-`));
    return yaml.load(fs.readFileSync(new URL(folder + encodeURIComponent(name), library), "utf8"));
  };
  for (const [key, { id, name, type }] of Object.entries(ROLES)) {
    const role = read("roles/", id);
    assert.deepEqual([role.id, role.englishName, role.name, role.type], [id, key, name, type]);
  }
  assert.deepEqual(Object.values(ROLES).map(({ id }) => id).sort(), read("scripts/", "s001").roleIds.sort());
  assert.equal(new Set(Object.values(ROLES).map(({ code }) => code)).size, 22, "一个字母一个角色");
  for (const [size, { townsfolk, outsider }] of Object.entries(SETUP)) assert.equal(townsfolk + outsider + 2, Number(size));
});

test("题库：整周、不重复，难度跟着星期几走，每道题只有一个真相", () => {
  assert.equal(describeDay(FIRST_DAY).weekday, "周一");
  assert.ok(PUZZLES.length >= 364);
  assert.equal(PUZZLES.length % 7, 0, "用完从头再来时，星期几要对得上");
  assert.equal(new Set(PUZZLES).size, PUZZLES.length);
  PUZZLES.forEach((line, index) => {
    const puzzle = readPuzzle(line);
    const plan = planFor(index);
    assert.equal(writePuzzle(puzzle), line);
    assert.deepEqual([puzzle.size, puzzle.day, puzzle.minions], [plan.size, plan.day, plan.minions], `第 ${index + 1} 题`);
    assert.equal(puzzle.claims.length, puzzle.size);
    const worlds = solve(puzzle);
    assert.equal(worlds.length, 1, `第 ${index + 1} 题：${line}`);
    // 求解器从宽，只剩一个；最严的判法下它也成立。所以规则怎么判，答案都是它。
    assert.ok(stands(puzzle, worlds[0], { strict: true }), `第 ${index + 1} 题要靠有争议的判法才成立：${line}`);
  });
  assert.deepEqual(WEEKDAYS.map((_, weekday) => starsOf(`2026-12-${21 + weekday}`)), [1, 1, 2, 2, 2, 3, 3]);
});

test("没有信息的人里也有坏人，不然做几天就能猜", () => {
  let silent = 0;
  let evil = 0;
  PUZZLES.forEach((line) => {
    const puzzle = readPuzzle(line);
    const [{ demon, minion }] = solve(puzzle);
    puzzle.claims.forEach(({ info }, index) => {
      if (info.length) return;
      silent += 1;
      if (index + 1 === demon || index + 1 === minion) evil += 1;
    });
  });
  assert.ok(evil / silent > 0.15 && evil / silent < 0.35, `${evil} / ${silent}`);
});

test("求解器和暴力枚举的结果一样：题库里的题，和改掉一两处的题", () => {
  const random = randomFrom(7);
  const all = [];
  for (let index = 0; index < PUZZLES.length; index += 19) {
    const puzzle = readPuzzle(PUZZLES[index]);
    assert.deepEqual(bruteForce(puzzle), answersOf(puzzle), PUZZLES[index]);
    // 换掉两个人自称的角色和说的话，多半就有好几种真相，或者一种也没有。
    const changed = { ...puzzle, claims: [...puzzle.claims] };
    const donor = readPuzzle(PUZZLES[(index + 7) % PUZZLES.length]);
    for (const seat of random.shuffle(puzzle.claims.map((_, at) => at)).slice(0, 2)) {
      changed.claims[seat] = { ...donor.claims[seat], info: donor.claims[seat].info.filter(({ type }) => type !== "role" && type !== "guard") };
    }
    const expected = bruteForce(changed);
    assert.deepEqual(answersOf(changed), expected, writePuzzle(changed));
    all.push(expected.length);
  }
  assert.ok(all.some((count) => count > 1) && all.some((count) => count === 0), all.join());
});

test("座位首尾相邻；共情者跳过死人，恶魔当晚杀的也算死了", () => {
  const timeline = readTimeline(readPuzzle("73w E V S K Y W L / x12 d27 x23"));
  assert.deepEqual(livingNeighbours(timeline, 1, 1), [7, 2]);
  assert.deepEqual(livingNeighbours(timeline, 1, 2), [6, 3]);
  assert.deepEqual(livingNeighbours(timeline, 1, 3), [6, 4]);
  assert.deepEqual(timeline.alive, [1, 4, 5, 6]);
  assert.deepEqual(evilNeighbours(timeline, ["empath", "virgin", "imp", "soldier", "mayor", "spy", "librarian"], 1, 2), [1, 2], "间谍可能不算");
  assert.deepEqual(evilPairs(["imp", "chef", "virgin", "recluse", "mayor", "slayer", "poisoner"]), [1, 1]);
  assert.deepEqual(evilPairs(["imp", "recluse", "poisoner", "chef", "mayor", "slayer", "virgin"]), [0, 2], "陌客可能算");
});

test("身份和人数：死人不是恶魔，好人不撞角色，外来者的人数，提名后处决只能是真的贞洁者", () => {
  assert.deepEqual(problemsOf("71w W R V K S Y M / x11", "1 2 w 0"), ["dead-demon 1"]);
  assert.deepEqual(problemsOf("71w W W V K S Y M", "6 7 w 0"), ["same-role 1,2"]);
  assert.deepEqual(problemsOf("71w W W V K S Y M", "6 2 w 0"), []);
  assert.deepEqual(problemsOf("71wn W b V K S Y M", "6 7 w 0"), ["outsiders 2"], "七人局没有外来者");
  assert.deepEqual(problemsOf("71wn W b t K S Y M", "6 7 n 0"), [], "男爵多两名外来者");
  assert.deepEqual(problemsOf("71wn W b V K S Y M", "6 7 n 1"), [], "酒鬼也是外来者");
  assert.deepEqual(problemsOf("71w W R V K S Y M / v113+", "3 7 w 0"), ["no-virgin 3"]);
  assert.deepEqual(problemsOf("71w W R V K S Y M / v113+", "1 7 w 0"), ["dead-demon 1", "virgin 3"], "恶魔提名不会触发");
  assert.deepEqual(problemsOf("71s W R V K S Y M / v113+", "7 1 s 0"), [], "间谍可能被当作镇民");
  assert.deepEqual(problemsOf("71w W R V K S Y M / v113-", "6 7 w 0"), ["virgin 3"], "镇民提名却无事发生");
});

test("先列身份和人数对得上的假设：说同一个角色的两个人里，至少有一个是坏人", () => {
  const pairs = [...setups(readPuzzle("71w W W V K S Y M"))].map(({ demon, minion }) => [demon, minion]);
  assert.equal(pairs.length, 22, "有 1 号或 2 号的 2 × 5 × 2 种，加上两个都是的 2 种");
  assert.ok(pairs.every((pair) => pair.includes(1) || pair.includes(2)));
});

test("首夜信息：两人之一、没有外来者、相邻的邪恶玩家有几对", () => {
  assert.deepEqual(problemsOf("71w W123S R S K C10 Y M", "6 4 w 0"), []);
  assert.deepEqual(problemsOf("71w W124S R S K C10 Y M", "6 4 w 0"), ["info 1"]);
  assert.deepEqual(problemsOf("71s W124S R S K C10 Y M", "6 4 s 0"), [], "间谍可能被看成猎手");
  assert.deepEqual(problemsOf("71w I123w R S K C11 Y M", "6 7 w 0"), ["info 1"]);
  assert.deepEqual(problemsOf("81w I123w r S K C11 Y M V", "6 7 w 0"), [], "陌客可能被看成爪牙");
  assert.deepEqual(problemsOf("71wn L100- b t K S Y M", "6 7 n 0"), ["info 1"]);
  assert.deepEqual(problemsOf("71w L100- R V K S Y M", "6 7 w 0"), []);
  assert.deepEqual(problemsOf("71w C11 R V K S Y M", "3 6 w 0"), ["info 1"]);
  assert.deepEqual(problemsOf("71w R C11 V K S Y M", "1 7 w 0"), [], "7 号和 1 号相邻");
});

test("判法有争议的，求解器都算说得通；最严的判法（测试用的那份）不算", () => {
  const readings = (line, assumed) => {
    const [demon, minion, role, drunk] = assumed.split(" ");
    const world = { demon: +demon, minion: +minion, minionRole: Object.keys(ROLES).find((key) => ROLES[key].code === role), drunk: +drunk };
    return [problemsOf(line, assumed).length === 0, stands(readPuzzle(line), world, { strict: true })];
  };
  const chef = (value) => `81w S r K C1${value} Y M V W`;
  assert.deepEqual([0, 1, 2].map((value) => readings(chef(value), "1 3 w 0")), [[true, true], [true, false], [true, true]], "陌客坐在恶魔和爪牙中间");
  assert.deepEqual(readings("81w L100- r S K Y M V W", "3 4 w 0"), [true, false], "只有陌客在场，图书管理员得知没有外来者");
  assert.deepEqual(readings("71s F123+ R S K V Y M", "7 2 s 0"), [true, true], "红鲱鱼可以是 3 号");
  assert.deepEqual(readings("72s F123+224+ R S K V Y M", "7 2 s 0"), [true, false], "红鲱鱼只能是间谍");
  assert.deepEqual(readings("71s W123S R Y S K V M", "7 2 s 0"), [true, false], "间谍被看成在场的猎手");
});

test("占卜师：同一个红鲱鱼要说得通每一夜", () => {
  assert.deepEqual(problemsOf("72w F123+224+ R S K V Y M", "6 7 w 0"), [], "2 号是红鲱鱼");
  assert.deepEqual(problemsOf("72w F123+245+ R S K V Y M", "6 7 w 0"), ["info 1"], "两夜要两个红鲱鱼");
  assert.deepEqual(problemsOf("72w F123+223- R S K V Y M", "6 7 w 0"), ["info 1"], "前后矛盾");
  assert.deepEqual(problemsOf("72w F123+ R S K V Y M", "6 2 w 0"), [], "爪牙不会是红鲱鱼，3 号可以是");
  assert.deepEqual(problemsOf("72w F126- R S K V Y M", "6 7 w 0"), ["info 1"], "查到恶魔一定是有");
  assert.deepEqual(problemsOf("82w F123+245+ R S K r Y M V", "6 7 w 0"), [], "一次是红鲱鱼，一次是陌客");
  const { poisoned, herring } = judge(readPuzzle("71p F123+ R S K V Y M"), { demon: 6, minion: 7, minionRole: "poisoner", drunk: 0 });
  assert.deepEqual([poisoned, herring], [{}, 2], "红鲱鱼就能解释的，不说成中毒");
});

test("夜里和白天的能力：送葬者、守鸦人、僧侣、士兵、猎手、圣徒", () => {
  assert.deepEqual(problemsOf("72w U25K R S V K Y M / x15", "6 7 w 0"), []);
  assert.deepEqual(problemsOf("72w U25w R S V K Y M / x15", "6 7 w 0"), ["info 1"]);
  assert.deepEqual(problemsOf("72w W R26Y S V K Y M / d22", "6 7 w 0"), ["info 2"]);
  assert.deepEqual(problemsOf("72w W R26Y S V K Y M / d22", "7 6 w 0"), ["info 2"]);
  assert.deepEqual(problemsOf("72w M22 R S V K Y W / d22", "6 7 w 0"), ["guard 1"]);
  assert.deepEqual(problemsOf("72w W R S V K Y M / d25", "6 7 w 0"), ["soldier 5"]);
  assert.deepEqual(problemsOf("71w W R S V K Y M / s136", "6 7 w 0"), ["slayer 3"]);
  assert.deepEqual(problemsOf("71w W R S V K Y M / s136", "7 6 w 0"), []);
  assert.deepEqual(problemsOf("81w W R S V t K Y M / x15", "6 7 w 0"), ["saint 5"]);
});

test("酒鬼什么都可能错；投毒者每晚只毒一个人，管到第二天白天，他死后就没有毒了", () => {
  assert.deepEqual(problemsOf("81w E12 C11 S V K Y M W", "5 7 w 1"), ["info 2"], "酒鬼说错不算，别人说错要算");
  assert.deepEqual(problemsOf("81w E12 S V K Y M W R", "4 6 w 1"), []);
  assert.deepEqual(problemsOf("71p E12 S V K Y M W", "4 6 p 0"), []);
  assert.deepEqual(problemsOf("71p E12 C11 V K Y M W", "4 6 p 0").length, 1, "两个人都错，只能怪一个中毒");
  assert.deepEqual(problemsOf("72p E1222 S V K Y M W", "4 6 p 0"), [], "两夜毒同一个人");
  assert.deepEqual(problemsOf("72p E1222 S V K Y M W / x16", "4 6 p 0"), ["info 1"], "投毒者第 1 天就死了");
  assert.deepEqual(problemsOf("71p W R S V K Y M / s136", "6 7 p 0"), [], "猎手第 1 夜中毒，第 1 天开枪没有用");
  assert.deepEqual(problemsOf("72p W R S V K Y M / s236 d21 ", "6 7 p 0"), []);
  assert.deepEqual(problemsOf("71p W R V K S Y M / v163+", "7 6 p 0"), ["virgin 3"], "有人被处决，说明贞洁者没有中毒，提名的只能是镇民");
  const { poisoned } = judge(readPuzzle("72p E1222 S V K Y M W"), { demon: 4, minion: 6, minionRole: "poisoner", drunk: 0 });
  assert.deepEqual(poisoned, { 1: 1, 2: 1 });
});

test("题库里不认识的角色要报错，不能悄悄画成空白", () => {
  assert.throws(() => readPuzzle("71w Z V S K Y W L"), /不认识的角色：Z/);
});

test("出题：真相总在求解器找到的答案里；同一道题每次出的都一样", () => {
  const random = randomFrom(20261225);
  for (let count = 0; count < 400; count += 1) {
    const { puzzle, truth } = tellStory(dealStory(planFor(count), random));
    const line = writePuzzle(puzzle);
    assert.deepEqual(readPuzzle(line), puzzle, line);
    assert.ok(answersOf(puzzle).includes([truth.demon, truth.minion, truth.minionRole, truth.drunk].join("-")), `${line}：${JSON.stringify(truth)}`);
    assert.ok(stands(puzzle, truth, { strict: true }), `${line} 靠有争议的判法才成立：${JSON.stringify(truth)}`);
  }
  const first = shortlist(0, 3);
  assert.deepEqual(first, shortlist(0, 3));
  first.forEach(({ line }) => assert.equal(solve(readPuzzle(line)).length, 1, line));
  assert.notEqual(choose(first, [first[0].line]), first[0].line, "昨天刚出过的样子往后排");
});

#!/usr/bin/env node
// 给「每日推理」出题：frontend/scripts/puzzle/puzzle-bank.js 里一行一道，第一行是周一。
//
//   node scripts/generate-daily-puzzles.mjs                     # 检查题库，列出每个星期几的题是什么样子
//   node scripts/generate-daily-puzzles.mjs --weeks 104         # 补到 104 周，只看会加哪些题
//   node scripts/generate-daily-puzzles.mjs --weeks 104 --write # 写进题库
//
// 只往后加，不改已有的题：题号对着日期，改了，做过的人会看到另一道题。
// 出一道题：编一局（scripts/lib/puzzle-story.mjs），一处一处地改到只剩一个真相；攒一批这样的题，挑好的。
// 每道题用自己的随机种子，同一份代码出的题总是一样的。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import { OUTSIDERS, ROLES, SETUP, TOWNSFOLK, isEvilRole, roleName } from "../frontend/scripts/puzzle/puzzle-roles.js";
import { judge, readTimeline, solve } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { surveyClaims } from "../frontend/scripts/puzzle/puzzle-explain.js";
import { readPuzzle, writePuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { dealStory, pickBluff, randomFrom, tellStory } from "./lib/puzzle-story.mjs";

const FILE = fileURLToPath(import.meta.url);
const BANK = path.resolve(path.dirname(FILE), "../frontend/scripts/puzzle/puzzle-bank.js");
const WEEK = 7;
const YEAR = 52; // 周
const ROUNDS = 80; // 每道题从多少道合格的题里挑
const SHORTLIST = 10; // 再留下几道，和前几天的比过以后定一道

/**
 * 一周越来越难：周一只有说谎的人，周二多了中毒或间谍，周三起爪牙的角色不止一种可能、会有酒鬼，周五起过不止一夜。
 * minions 是爪牙可能是谁，每周轮着用；blanks 是最多几个人什么信息也没有。
 * 名单里的每个角色都要能推出来：有投毒者的名单不放红唇女郎，她和「毒了人却看不出来的投毒者」几乎分不开。
 */
export const WEEKDAYS = [
  { size: 7, day: 1, blanks: 2, minions: [["scarlet-woman"]] },
  { size: 7, day: 1, blanks: 2, minions: [["poisoner"], ["spy"]] },
  { size: 7, day: 1, blanks: 2, minions: [["poisoner", "spy"], ["scarlet-woman", "baron"], ["poisoner", "baron"], ["spy", "baron"]] },
  { size: 8, day: 1, blanks: 2, minions: [["poisoner", "spy", "baron"]] },
  { size: 8, day: 2, blanks: 2, minions: [["poisoner", "spy", "baron"]] },
  { size: 8, day: 3, blanks: 3, minions: [["poisoner", "spy", "baron"]] },
  { size: 9, day: 3, blanks: 3, minions: [["poisoner", "spy", "baron"]] },
];

/**
 * 第 index 道题（0 是第一周的周一）该是什么样子。minionRole 是答案里爪牙的角色：同一份名单一年里每个角色一样多，顺序打乱。
 * 要先定好再出题；光挑好题的话，有的角色从来不是答案，看名单就能猜。
 */
export function planFor(index) {
  const week = Math.floor(index / WEEK);
  const { size, day, blanks, minions: lists } = WEEKDAYS[index % WEEK];
  const minions = lists[week % lists.length];
  const times = YEAR / lists.length; // 这份名单一年用几次
  const turn = Math.floor(week / lists.length); // 以前用过几次
  const seed = [Math.floor(turn / times), index % WEEK, week % lists.length].reduce((sum, part) => sum * 10 + part, 0);
  const roles = randomFrom(seed).shuffle(Array.from({ length: times }, (_, each) => minions[each % minions.length]));
  return { size, day, blanks, minions, minionRole: roles[turn % times] };
}

const seatsOf = (puzzle) => puzzle.claims.map((_, index) => index + 1);
const rolesOf = (puzzle) => puzzle.claims.map(({ role }) => role);
const repeatsIn = (puzzle) => puzzle.size - new Set(rolesOf(puzzle)).size;
// 说了等于没说的人：没有信息，也没有因为能力出过事。
const blanksIn = (puzzle) => seatsOf(puzzle).filter((seat) => !puzzle.claims[seat - 1].info.length
  && !puzzle.events.some((event) => (event.type === "virgin" && event.seat === seat) || (event.type === "slayer" && event.by === seat))).length;

// 不用算就知道不要的：太多人没信息、太多人撞角色、外来者多到不可能。
function flaws(puzzle, plan) {
  const outsiders = rolesOf(puzzle).filter((role) => ROLES[role].type === "outsider").length;
  const most = SETUP[puzzle.size].outsider + (puzzle.minions.includes("baron") ? 2 : 0);
  return Math.max(0, blanksIn(puzzle) - plan.blanks) + Math.max(0, repeatsIn(puzzle) - 1) + Math.max(0, outsiders - most);
}

// 随便改一处：谁怎么说、发生了什么、两个人换座位、某个人换一个角色。
function change(story, random) {
  const next = { ...story, roles: [...story.roles], claims: [...story.claims], seeds: [...story.seeds] };
  const { roles, claims, seeds } = next;
  const index = random.int(roles.length);
  const kind = random.next();
  if (kind < 0.35) seeds[index] = random.seed();
  else if (kind < 0.5) next.eventSeed = random.seed();
  else if (kind < 0.62) {
    const other = random.int(roles.length);
    for (const list of [roles, claims, seeds]) [list[index], list[other]] = [list[other], list[index]];
  } else if (isEvilRole(roles[index])) claims[index] = pickBluff(next, index + 1, random);
  else {
    const taken = claims.filter((_, other) => !isEvilRole(roles[other]));
    const pool = ROLES[claims[index]].type === "outsider" ? OUTSIDERS : TOWNSFOLK;
    const free = pool.filter((role) => role !== "drunk" && !taken.includes(role));
    if (free.length) {
      claims[index] = random.pick(free);
      if (roles[index] !== "drunk") roles[index] = claims[index];
    }
  }
  return next;
}

/** 从随机的一局开始，一处一处地改，改到只剩一个真相：{ puzzle, truth }。改不动就放弃，返回 null。 */
export function search(plan, random, steps = 160) {
  let story = dealStory(plan, random);
  let best = null;
  for (let step = 0; step < steps; step += 1) {
    const candidate = step ? change(story, random) : story;
    const { puzzle, truth } = tellStory(candidate);
    const penalty = flaws(puzzle, plan) * 10;
    if (best && penalty > best.cost) continue;
    const worlds = solve(puzzle, best ? best.cost - penalty + 2 : Infinity);
    const cost = worlds.length - 1 + penalty;
    if (best && cost > best.cost) continue;
    story = candidate;
    best = { puzzle, truth, cost };
    // 谁中了毒也只能有一种说法，不然揭晓时说不准。
    if (!cost) return worlds[0].settled ? { puzzle, truth } : null;
  }
  return null;
}

/** 一道合格的题好不好，越高越好。 */
export function grade(puzzle, truth) {
  const answers = (changed) => new Set(solve(changed).map(({ demon, minion }) => `${demon}-${minion}`)).size;
  const mute = (seat) => ({ ...puzzle, claims: puzzle.claims.map((claim, index) => (index + 1 === seat ? { ...claim, info: [] } : claim)) });
  // 去掉谁的信息答案还是只有一个，那个人的话就是多余的。
  const talkers = seatsOf(puzzle).filter((seat) => puzzle.claims[seat - 1].info.length);
  const needed = talkers.filter((seat) => answers(mute(seat)) > 1).length;
  // 善良玩家的信息真的不能照单全收：有人中毒，间谍被看成了好人。
  // 酒鬼得知的不对不加分：加了，外来者多半就是酒鬼，唯一自称外来者的人几乎都在撒谎，做几周就会发现。
  const { poisoned } = judge(puzzle, truth).world;
  const spyIsHidden = truth.minionRole === "spy" && judge(puzzle, { ...truth, minionRole: "scarlet-woman" }).problems.length > 0;
  const misled = Object.keys(poisoned).length + (spyIsHidden ? 1 : 0);
  // 不管谁是恶魔都不可能是真的：一眼看穿，有一个能入手，多了没意思。
  const { sound } = surveyClaims(puzzle);
  const obvious = seatsOf(puzzle).filter((seat) => !sound[seat]).length;
  // 守鸦人直接看到了恶魔：答案等于写在题面上。
  const given = puzzle.claims.some(({ info }) => info.some(({ seat, role }) => role === "imp" && seat === truth.demon));
  // 坏人有没有编信息不算分：偏爱编了的，做几天就会发现「没信息的人都是好人」。
  return (needed / talkers.length) * 4 + needed * 0.5 + Math.min(misled, 2) * 1.2
    - blanksIn(puzzle) * 0.8 - repeatsIn(puzzle) * 1.2 - obvious * 1.2 - (given ? 2 : 0);
}

/** 第 index 道题的候选，好的在前：[{ line, score }]。 */
export function shortlist(index, rounds = ROUNDS) {
  const plan = planFor(index);
  const random = randomFrom(index * 1000003 + 20261221);
  const found = new Map();
  for (let count = 0; count < rounds;) {
    const result = search(plan, random);
    if (!result) continue;
    count += 1;
    found.set(writePuzzle(result.puzzle), grade(result.puzzle, result.truth));
  }
  return [...found].map(([line, score]) => ({ line, score })).sort((a, b) => b.score - a.score).slice(0, SHORTLIST);
}

/** 前几天刚出过的样子（同一对座位、同样的角色）往后排。bank 是已经定下来的题。 */
export function choose(candidates, bank) {
  const recent = bank.slice(-WEEK).map(describe);
  const penalty = (line) => {
    const { demon, minion, roles } = describe(line);
    const [yesterday] = recent.slice(-1);
    return recent.filter((each) => each.demon === demon && each.minion === minion).length * 4
      + (yesterday?.demon === demon ? 1.5 : 0)
      + recent.reduce((sum, each) => sum + each.roles.filter((role) => roles.includes(role)).length, 0) * 0.12;
  };
  return candidates.map(({ line, score }) => ({ line, score: score - penalty(line) })).sort((a, b) => b.score - a.score)[0].line;
}

function describe(line) {
  const puzzle = readPuzzle(line);
  const [{ demon, minion }] = solve(puzzle);
  return { demon, minion, roles: rolesOf(puzzle) };
}

async function readBank() {
  if (!fs.existsSync(BANK)) return [];
  return (await import(`file://${BANK.replaceAll("\\", "/")}`)).PUZZLES;
}

function bankSource(lines) {
  return `// 每日推理的题库，一行一道，写法见 puzzle-format.js。由 scripts/generate-daily-puzzles.mjs 生成，不要手改。
// 第一行是 puzzle-days.js 里写的第一天（周一），一天一道，用完从头再来。只能往后加：改了旧题，做过的人会看到另一道。
export const PUZZLES = \`
${lines.join("\n")}
\`.trim().split("\\n");
`;
}

function runWorkers(indexes, jobs) {
  const results = new Map();
  const queue = [...indexes];
  return new Promise((resolve, reject) => {
    const spawn = () => {
      const worker = new Worker(FILE, { workerData: { rounds: ROUNDS } });
      const next = () => (queue.length ? worker.postMessage(queue.shift()) : worker.terminate());
      worker.on("error", reject);
      worker.on("message", ({ index, candidates }) => {
        results.set(index, candidates);
        process.stderr.write(`\r${results.size} / ${indexes.length}`);
        if (results.size === indexes.length) {
          process.stderr.write("\n");
          resolve(results);
        }
        next();
      });
      next();
    };
    for (let count = 0; count < Math.min(jobs, queue.length || 1); count += 1) spawn();
  });
}

// 每个星期几、每份爪牙名单的题是什么样子。同一份名单里各个角色当答案的次数要差不多，死了的人和活着的人里爪牙也要差不多多。
function report(lines) {
  const rows = new Map();
  const dead = { count: 0, minions: 0 };
  const alive = { count: 0, minions: 0 };
  lines.forEach((line, index) => {
    const puzzle = readPuzzle(line);
    const [{ minion, minionRole }] = solve(puzzle);
    const key = [index % WEEK, ...puzzle.minions].join();
    if (!rows.has(key)) rows.set(key, { weekday: index % WEEK, minions: puzzle.minions, cases: [], answers: [] });
    rows.get(key).cases.push(surveyClaims(puzzle).cases);
    rows.get(key).answers.push(minionRole);
    if (puzzle.day === 1) return;
    const living = readTimeline(puzzle).alive;
    dead.count += puzzle.size - living.length;
    alive.count += living.length - 1; // 恶魔一定活着
    (living.includes(minion) ? alive : dead).minions += 1;
  });
  for (const { weekday, minions, cases, answers } of [...rows.values()].sort((a, b) => a.weekday - b.weekday)) {
    cases.sort((a, b) => a - b);
    const counted = minions.map((role) => `${roleName(role)} ${answers.filter((each) => each === role).length}`);
    console.log(`周${"一二三四五六日"[weekday]}：要考虑的情况 ${cases[0]}–${cases[Math.floor(cases.length / 2)]}–${cases[cases.length - 1]} 种；爪牙：${counted.join("、")}`);
  }
  const share = ({ count, minions }) => `${count} 人里有 ${minions} 个（${Math.round((minions / count) * 100)}%）`;
  console.log(`爪牙：死了的 ${share(dead)}，活着的 ${share(alive)}`);
}

async function main() {
  const args = process.argv.slice(2);
  const valueOf = (name) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : 0);
  const bank = await readBank();
  const wrong = bank.flatMap((line, index) => {
    const puzzle = readPuzzle(line);
    const plan = planFor(index);
    const fits = puzzle.size === plan.size && puzzle.day === plan.day && puzzle.minions.join() === plan.minions.join();
    const worlds = solve(puzzle);
    return fits && worlds.length === 1 && worlds[0].settled && worlds[0].minionRole === plan.minionRole ? [] : [index + 1];
  });
  if (wrong.length) {
    console.error(`这些题有问题（不止一个答案，或难度对不上星期几）：第 ${wrong.join("、")} 题`);
    process.exitCode = 1;
  }
  report(bank);
  const target = valueOf("--weeks") * WEEK;
  if (target <= bank.length) return;

  const indexes = Array.from({ length: target - bank.length }, (_, offset) => bank.length + offset);
  const jobs = valueOf("--jobs") || Math.max(1, Math.floor(os.cpus().length / 2));
  console.log(`出 ${indexes.length} 道题，用 ${jobs} 个线程……`);
  const candidates = await runWorkers(indexes, jobs);
  const lines = [...bank];
  indexes.forEach((index) => lines.push(choose(candidates.get(index), lines)));
  report(lines);
  if (args.includes("--write")) {
    fs.writeFileSync(BANK, bankSource(lines));
    console.log(`已写入 ${path.relative(process.cwd(), BANK)}，共 ${lines.length} 道。`);
  } else {
    console.log(lines.slice(bank.length).join("\n"));
    console.log("加 --write 写进题库。");
  }
}

if (!isMainThread) {
  parentPort.on("message", (index) => parentPort.postMessage({ index, candidates: shortlist(index, workerData.rounds) }));
} else if (process.argv[1] && path.resolve(process.argv[1]) === FILE) {
  await main();
}

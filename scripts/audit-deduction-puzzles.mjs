// 用每日推理的题考世界线推理：每道题只有一个答案，看推理把它排在第几。只出报告。
// 改 frontend/scripts/deduction/ 的规则或 costs.js 前后各跑一次，比较总分；分数变低不一定是错，
// 题目里的好人从不说谎，真实对局里会。基准对局（tests/deduction-baseline.test.mjs）仍然必须全部通过。
// 报告只写题号和名次，不写答案。
//
//   node scripts/audit-deduction-puzzles.mjs            汇总
//   node scripts/audit-deduction-puzzles.mjs --worst    另外列出排得最靠后的 20 题

import { createRequire } from "node:module";
import { analyzeAllWorlds, analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import { PUZZLES } from "../frontend/scripts/puzzle/puzzle-bank.js";
import { readPuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { ROLES } from "../frontend/scripts/puzzle/puzzle-roles.js";
import { solve } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { puzzleToGame } from "./lib/puzzle-game.mjs";

const { ROLES_DIR, readYamlCollection } = createRequire(import.meta.url)("./lib/library-io.js");
const roleIds = new Set(Object.values(ROLES).map(({ id }) => id));
const catalog = { roles: readYamlCollection(ROLES_DIR).map(({ data }) => data).filter(({ id }) => roleIds.has(id)), scripts: [] };
// 缺了角色，推理照样会给出排名，只是没有意义。
if (catalog.roles.length !== roleIds.size) throw new Error("暗流涌动的角色资料没有读全");

// 引擎只记录、不当证据的线索。没有它们，有些题的答案本来就定不下来。
const usesIgnoredClue = (puzzle) =>
  puzzle.claims.some(({ info }) => info.some(({ type }) => type === "guard" || type === "none")) ||
  puzzle.events.some(({ type }) => type === "virgin");

function examine(line, index) {
  const puzzle = readPuzzle(line);
  const [truth] = solve(puzzle);
  const game = puzzleToGame(puzzle);
  // 题目里没有传位：恶魔死后由别人接任的局势和真相座位一样时，也不是答案。
  const worlds = analyzeAllWorlds(game, catalog).filter(({ world }) => !world.succession);
  const isTruth = ({ world }) => world.demonSeat === truth.demon && world.minionSeats[0] === truth.minion;
  const { cost, feasible } = worlds.find(isTruth);
  const others = worlds.filter((result) => result.feasible && !isTruth(result));
  const suspects = Object.entries(analyzeWorlds(game, catalog).seatSummary).sort(([, a], [, b]) => b.demonShare - a.demonShare);
  return {
    number: index + 1,
    weekday: index % 7,
    conflict: !feasible,
    rank: 1 + others.filter((other) => !feasible || other.cost < cost).length,
    tied: others.filter((other) => feasible && other.cost === cost).length,
    demonFirst: Number(suspects[0][0]) === truth.demon,
    ignoredClue: usesIgnoredClue(puzzle),
  };
}

function report(label, results) {
  const share = (accepts) => `${Math.round((100 * results.filter(accepts).length) / results.length)}%`;
  console.log(
    [
      `${label}（${results.length} 题）`,
      `独占第一 ${share(({ rank, tied }) => rank === 1 && !tied)}`,
      `含并列第一 ${share(({ rank }) => rank === 1)}`,
      `前三 ${share(({ rank }) => rank <= 3)}`,
      `最可疑的就是恶魔 ${share(({ demonFirst }) => demonFirst)}`,
    ].join("  "),
  );
}

const results = PUZZLES.map(examine);
report("全部", results);
[..."一二三四五六日"].forEach((name, weekday) => report(`周${name}`, results.filter((result) => result.weekday === weekday)));
report("线索推理都用得上的", results.filter(({ ignoredClue }) => !ignoredClue));
report("有推理用不上的线索的", results.filter(({ ignoredClue }) => ignoredClue));
console.log(`真相被判成有冲突：${results.filter(({ conflict }) => conflict).length} 题`);

if (process.argv.includes("--worst")) {
  const worst = [...results].sort((a, b) => b.rank - a.rank).slice(0, 20);
  console.log(`排得最靠后的：${worst.map(({ number, rank }) => `第 ${number} 题第 ${rank} 名`).join("、")}`);
}

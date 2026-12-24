// 每日推理的提示和讲解：都从求解器算出来，不是写死的，所以和题目永远对得上。返回纯文字，不带 HTML。

import { SETUP, isEvilRole, roleName } from "./puzzle-roles.js";
import { bestCase, judge, readTimeline, setups, wrongIfSober } from "./puzzle-solver.js";
import { listSeats, tellMistake, tellProblem } from "./puzzle-text.js";

/**
 * 只看身份和人数，还有很多种可能。数一数每个人的话在几种里是真的、哪些人的话能同时是真的：
 * { cases, sound: { 座位: 几种 }, together(a, b) }
 */
export function surveyClaims(puzzle) {
  const timeline = readTimeline(puzzle);
  const sound = Object.fromEntries(timeline.everyone.map((seat) => [seat, 0]));
  const pairs = new Set();
  let cases = 0;
  for (const assumed of setups(puzzle, timeline)) {
    cases += 1;
    const { problems, poisoned } = judge(puzzle, assumed, timeline);
    const off = new Set([assumed.demon, assumed.minion, assumed.drunk, ...problems.map(({ seat }) => seat), ...Object.values(poisoned)]);
    const honest = timeline.everyone.filter((seat) => !off.has(seat));
    honest.forEach((seat) => { sound[seat] += 1; });
    honest.forEach((a) => honest.forEach((b) => { if (a < b) pairs.add(`${a}-${b}`); }));
  }
  return { cases, sound, together: (a, b) => pairs.has(`${Math.min(a, b)}-${Math.max(a, b)}`) };
}

/** 三条提示，一条比一条直接：从哪里入手、谁说的是真话、爪牙是谁。 */
export function giveHints(puzzle, world) {
  const survey = surveyClaims(puzzle);
  const honest = verdicts(puzzle, world).filter(({ kind }) => kind === "good").map(({ seat }) => seat);
  // 说了真话、又最能排除别的可能的那个人。
  const [witness] = honest.sort((a, b) => survey.sound[a] - survey.sound[b]);
  return [
    whereToStart(puzzle, survey),
    `${witness} 号是善良玩家，说的是真话。`,
    `${world.minion} 号是爪牙${puzzle.minions.length > 1 ? `，角色是${roleName(world.minionRole)}` : ""}。`,
  ];
}

function whereToStart(puzzle, survey) {
  const seats = puzzle.claims.map((_, index) => index + 1);
  const claimed = (seat) => puzzle.claims[seat - 1].role;
  // 话不对的人，除了邪恶玩家还可能是谁。
  const excuses = [
    puzzle.minions.includes("poisoner") && "中了毒",
    (puzzle.minions.includes("baron") || SETUP[puzzle.size].outsider > 0) && "是酒鬼",
  ].filter(Boolean);
  const liar = seats.find((seat) => !survey.sound[seat]);
  if (liar) {
    const cannot = puzzle.claims[liar - 1].info.length ? "说的都不可能是真的" : `都不可能是能力正常的${roleName(claimed(liar))}`;
    return `先看 ${liar} 号：不管谁是恶魔，${liar} 号${cannot}。${excuses.length
      ? `${liar} 号要么是邪恶玩家，要么${excuses.join("或")}` : `${liar} 号一定是邪恶玩家`}。`;
  }
  const clashes = seats.flatMap((a) => seats.filter((b) => a < b && !survey.together(a, b)).map((b) => [a, b]));
  const clash = clashes.find(([a, b]) => claimed(a) !== claimed(b));
  if (clash) {
    return `先看 ${clash.join(" 号和 ")} 号：两个人说的不可能都是真的。${excuses.length
      ? `要么有人说谎，要么有人${excuses.join("或")}` : "其中一定有邪恶玩家"}。`;
  }
  if (clashes.length) return `先看 ${clashes[0].join(" 号和 ")} 号：同一个角色不会发给两个人，其中一定有邪恶玩家。`;
  const [key] = seats.sort((a, b) => survey.sound[a] - survey.sound[b]);
  return `先看 ${key} 号：如果 ${key} 号说的是真话，能排除的情况最多。`;
}

/** 揭晓每个人的身份：[{ seat, kind, role, text }]，kind 是 demon / minion / drunk / poisoned / good。 */
export function verdicts(puzzle, world) {
  return puzzle.claims.map((claim, index) => {
    const seat = index + 1;
    const role = world.roles[index];
    if (seat === world.demon) return { seat, role, kind: "demon", text: `假扮${roleName(claim.role)}。` };
    if (seat === world.minion) return { seat, role, kind: "minion", text: `假扮${roleName(claim.role)}。` };
    const mistakes = wrongIfSober(puzzle, world, seat).map((problem) => `${tellMistake(problem, puzzle, world)}。`).join("");
    if (seat === world.drunk) return { seat, role, kind: "drunk", text: `以为自己是${roleName(claim.role)}。${mistakes}` };
    const nights = Object.keys(world.poisoned).filter((night) => world.poisoned[night] === seat);
    if (nights.length) return { seat, role, kind: "poisoned", text: `第 ${nights.join("、")} 夜中毒。${mistakes}` };
    return { seat, role, kind: "good", text: `${claim.info.length ? "说的是真话。" : "身份是真的。"}${disguises(puzzle, world, seat).join("")}` };
  });
}

// 真话听起来却不对的地方：间谍被看成好人，陌客被看成坏人，占卜师有一个红鲱鱼。
function disguises(puzzle, world, seat) {
  const at = (each) => world.roles[each - 1];
  const spy = world.roles.indexOf("spy") + 1;
  const recluse = world.roles.indexOf("recluse") + 1;
  const notes = puzzle.claims[seat - 1].info.map((info) => {
    if (info.type === "pair" || info.type === "role") {
      const seen = info.type === "role" ? [info.seat] : info.seats;
      if (seen.some((each) => at(each) === info.role)) return "";
      const disguised = seen.find((each) => each === (isEvilRole(info.role) ? recluse : spy));
      return `${disguised} 号是${roleName(at(disguised))}，被看成了${roleName(info.role)}。`;
    }
    if (info.type === "demon" && info.yes && !info.seats.includes(world.demon)) {
      return info.seats.includes(recluse)
        ? `${recluse} 号是陌客，可能被当作恶魔。`
        : `${listSeats(info.seats)}都不是恶魔，其中一个是红鲱鱼。`;
    }
    if (info.type === "count") return miscount(puzzle, world, seat, info);
    return "";
  });
  return [...new Set(notes.filter(Boolean))];
}

// 数出来的邪恶玩家比实际多，是陌客被算进去了；比实际少，是间谍没被算进去。
function miscount(puzzle, world, seat, info) {
  const without = (role) => ({ ...world, roles: world.roles.map((each) => (each === role ? "washerwoman" : each)) });
  const plain = { ...without("recluse"), roles: without("recluse").roles.map((each) => (each === "spy" ? "scarlet-woman" : each)) };
  const isWrong = wrongIfSober(puzzle, plain, seat).some((problem) => problem.info === info);
  if (!isWrong) return "";
  const names = [["recluse", "陌客", "当作了邪恶玩家"], ["spy", "间谍", "当作了善良玩家"]]
    .filter(([role]) => world.roles.includes(role))
    .map(([role, name, seen]) => `${world.roles.indexOf(role) + 1} 号是${name}，可能被${seen}。`);
  return names.join("");
}

/** 假设恶魔是 demon、爪牙是 minion，最说得通的情况和对不上的地方：{ setting, problems }。 */
export function rebut(puzzle, demon, minion) {
  const { world, problems, poisoned } = bestCase(puzzle, demon, minion);
  const setting = [];
  if (puzzle.minions.length > 1) setting.push(`${minion} 号是${roleName(world.minionRole)}`);
  if (world.drunk) setting.push(`${world.drunk} 号是酒鬼`);
  Object.entries(poisoned).forEach(([night, seat]) => setting.push(`第 ${night} 夜 ${seat} 号中毒`));
  return { demon, minion, setting: setting.join("，"), problems: problems.map((problem) => tellProblem(problem, puzzle, world)) };
}

/** 为什么不是别人：每个活着的人当恶魔时最接近的情况，和恶魔没错、爪牙换人时最接近的情况。 */
export function rebutOthers(puzzle, world) {
  const seats = puzzle.claims.map((_, index) => index + 1);
  const closest = (demon, minions) => minions
    .map((minion) => rebut(puzzle, demon, minion))
    .reduce((best, each) => (each.problems.length < best.problems.length ? each : best));
  return readTimeline(puzzle).alive.map((demon) =>
    closest(demon, seats.filter((seat) => seat !== demon && (demon !== world.demon || seat !== world.minion))));
}

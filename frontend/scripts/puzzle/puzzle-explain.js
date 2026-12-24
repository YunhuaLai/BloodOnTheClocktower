// 每日推理的提示和讲解：都从求解器算出来，不是写死的，所以和题目永远对得上。返回纯文字，不带 HTML。

import { isEvilRole, roleName } from "./puzzle-roles.js";
import { bestCase, evilNeighbours, evilPairs, judge, readTimeline, setups, wrongIfSober } from "./puzzle-solver.js";
import { listOr, listSeats, tellMistake, tellProblem, whenTold } from "./puzzle-text.js";

/**
 * 只看身份和人数，还有很多种可能。数一数每个人的话在几种里是真的、哪些人的话能同时是真的；
 * excuses 是话不对的好人可能怎么了："中了毒"、"是酒鬼"。
 * { cases, sound: { 座位: 几种 }, together(a, b), excuses(...座位) }
 */
export function surveyClaims(puzzle) {
  const timeline = readTimeline(puzzle);
  const sound = Object.fromEntries(timeline.everyone.map((seat) => [seat, 0]));
  const pairs = new Set();
  const poisonable = new Set();
  const drunks = new Set();
  let cases = 0;
  for (const assumed of setups(puzzle, timeline)) {
    cases += 1;
    const { world, problems } = judge(puzzle, assumed, timeline);
    const { demon, minion, minionRole, drunk } = assumed;
    drunks.add(drunk);
    const sober = timeline.everyone.filter((seat) => ![demon, minion, drunk].includes(seat));
    if (minionRole === "poisoner") sober.forEach((seat) => poisonable.add(seat));
    const off = [...problems.map(({ seat }) => seat), ...Object.values(world.poisoned)];
    const honest = sober.filter((seat) => !off.includes(seat));
    honest.forEach((seat) => { sound[seat] += 1; });
    honest.forEach((a) => honest.forEach((b) => { if (a < b) pairs.add(`${a}-${b}`); }));
  }
  return {
    cases,
    sound,
    together: (a, b) => pairs.has(`${Math.min(a, b)}-${Math.max(a, b)}`),
    excuses: (...seats) => [
      seats.some((seat) => poisonable.has(seat)) && "中了毒",
      seats.some((seat) => drunks.has(seat)) && "是酒鬼",
    ].filter(Boolean),
  };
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
  const liar = seats.find((seat) => !survey.sound[seat]);
  if (liar) {
    const excuses = survey.excuses(liar);
    const cannot = puzzle.claims[liar - 1].info.length ? "说的都不可能是真的" : `都不可能是能力正常的${roleName(claimed(liar))}`;
    return `先看 ${liar} 号：不管谁是恶魔，${liar} 号${cannot}。${excuses.length
      ? `${liar} 号要么是邪恶玩家，要么${excuses.join("或")}` : `${liar} 号一定是邪恶玩家`}。`;
  }
  const clashes = seats.flatMap((a) => seats.filter((b) => a < b && !survey.together(a, b)).map((b) => [a, b]));
  const clash = clashes.find(([a, b]) => claimed(a) !== claimed(b));
  if (clash) {
    const excuses = survey.excuses(...clash);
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
    if (seat === world.minion) {
      const passed = puzzle.events.some(({ type, by, hit }) => type === "virgin" && hit && by === seat);
      return { seat, role, kind: "minion", text: `假扮${roleName(claim.role)}。${passed ? "提名贞洁者时被当作了镇民，所以立刻被处决。" : ""}` };
    }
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
        : `${listSeats(info.seats)}都不是恶魔，${world.herrings.length > 1 ? "其中一个" : `${world.herrings[0]} 号`}是红鲱鱼。`;
    }
    if (info.type === "count") {
      const actual = countEvil(puzzle, world, seat, info.night);
      if (info.value > actual) return `${recluse} 号是陌客，${whenTold(info, puzzle)}被当作了邪恶玩家。`;
      if (info.value < actual) return `${spy} 号是间谍，${whenTold(info, puzzle)}被当作了善良玩家。`;
    }
    return "";
  });
  return [...new Set(notes.filter(Boolean))];
}

// 实际有几个：陌客不算，间谍算（当作普通的爪牙，就是至少会数出来的那个数）。
function countEvil(puzzle, world, seat, night) {
  const plain = world.roles.map((role) => (role === "spy" ? "poisoner" : role));
  const [actual] = puzzle.claims[seat - 1].role === "chef" ? evilPairs(plain) : evilNeighbours(readTimeline(puzzle), plain, seat, night);
  return actual;
}

/** 假设恶魔是 demon、爪牙是 minion，最说得通的情况和对不上的地方：{ setting, problems }。 */
export function rebut(puzzle, demon, minion) {
  const { world, problems } = bestCase(puzzle, demon, minion);
  const setting = [];
  if (puzzle.minions.length > 1) setting.push(`${minion} 号是${roleName(world.minionRole)}`);
  if (world.drunk) setting.push(`${world.drunk} 号是酒鬼`);
  if (world.herrings.length) setting.push(world.herrings.includes(minion) ? "间谍被当成了红鲱鱼" : `${listOr(world.herrings)}是红鲱鱼`);
  Object.entries(world.poisoned).forEach(([night, seat]) => setting.push(`第 ${night} 夜 ${seat} 号中毒`));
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

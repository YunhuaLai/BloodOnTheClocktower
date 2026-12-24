// 每日推理的求解器：给定大家说的话和公开发生的事，找出所有说得通的真相。
// 页面（提示、讲解、答错时的理由）、出题脚本和测试都用它。纯计算，不碰 DOM。
//
// 题目（一行文字的写法见 puzzle-format.js）：
//   size     人数
//   day      现在是第几天：过了 day 个夜晚，当天的事也可能已经发生
//   minions  爪牙可能是哪几个角色（题目上写明）
//   claims   按座位，claims[0] 是 1 号：{ role, info: [...] }，info 里每条带 night
//              pair   { seats: [a, b], role }   洗衣妇 / 图书管理员 / 调查员：两人里有一个是
//              none   {}                         图书管理员：没有外来者在场
//              count  { value }                  厨师 / 共情者
//              demon  { seats: [a, b], yes }     占卜师
//              role   { seat, role }             送葬者 / 守鸦人
//              guard  { seat }                   僧侣守护了谁
//   events   公开发生的事，按时间：
//              execution { day, seat }           被处决
//              death     { night, seat }         夜里死亡
//              virgin    { day, by, seat, hit }  by 第一个提名自称贞洁者的 seat；hit：by 立刻被处决
//              slayer    { day, by, seat }       by 自称猎手，对 seat 开枪，没有人死
//   座位号都从 1 开始，首尾相邻。
//
// 规则（页面上「怎么玩」写的就是这些）：
// - 善良玩家说真话：自己以为的角色和得到的信息。邪恶玩家什么都可能说。
// - 同一个角色不会发给两个人；酒鬼以为的那个镇民角色也不会在场。
// - 开局的小恶魔还活着，没有传位。
// - 酒鬼的信息可能是错的。投毒者每晚毒一个人，管当晚和第二天白天；他死后就不再下毒。
//
// 判法有分歧的地方一律从宽：只要有一种讲得通的判法，就算说得通（例如间谍能不能是占卜师的红鲱鱼）。
// 出题脚本（scripts/generate-daily-puzzles.mjs）写真相时只用没有分歧的情况。所以不管怎么判，答案都只有一个。

import { ROLES, SETUP, isEvilRole } from "./puzzle-roles.js";

const isTownsfolk = (role) => ROLES[role].type === "townsfolk";
const isOutsider = (role) => ROLES[role].type === "outsider";
// 陌客可能被当作邪恶，间谍可能被当作善良。
const mayLookEvil = (role) => isEvilRole(role) || role === "recluse";
const mustLookEvil = (role) => isEvilRole(role) && role !== "spy";

/** 得知「这名玩家是 seen」，而他其实是 actual：说得通吗。 */
export function mayAppearAs(actual, seen) {
  if (actual === seen) return true;
  if (actual === "recluse") return isEvilRole(seen);
  return actual === "spy" && !isEvilRole(seen);
}

/** 按时间整理公开发生的事：每天处决了谁、每晚谁死了、每晚谁还活着。 */
export function readTimeline(puzzle) {
  const executed = {}; // 第几天 → 座位
  const killed = {}; // 第几夜 → 座位
  for (const event of puzzle.events) {
    if (event.type === "execution") executed[event.day] = event.seat;
    if (event.type === "virgin" && event.hit) executed[event.day] = event.by;
    if (event.type === "death") killed[event.night] = event.seat;
  }
  const everyone = puzzle.claims.map((_, index) => index + 1);
  const aliveBefore = {}; // 第几夜开始时
  const aliveAfter = {}; // 第几夜恶魔杀人之后，也是第二天白天开始时
  let alive = everyone;
  for (let night = 1; night <= puzzle.day; night += 1) {
    aliveBefore[night] = alive;
    alive = alive.filter((seat) => seat !== killed[night]);
    aliveAfter[night] = alive;
    alive = alive.filter((seat) => seat !== executed[night]);
  }
  return { everyone, executed, killed, aliveBefore, aliveAfter, alive };
}

/** 第 night 夜（恶魔杀人之后）seat 两边最近的存活玩家。 */
export function livingNeighbours(timeline, seat, night) {
  const size = timeline.everyone.length;
  const find = (step) => {
    let other = seat;
    do other = ((other - 1 + step + size) % size) + 1;
    while (other !== seat && !timeline.aliveAfter[night].includes(other));
    return other;
  };
  return [find(-1), find(1)];
}

/** 厨师至少、至多得知几：相邻的邪恶玩家有几对。 */
export function evilPairs(roles) {
  const count = (looksEvil) =>
    roles.filter((role, index) => looksEvil(role) && looksEvil(roles[(index + 1) % roles.length])).length;
  return [count(mustLookEvil), count(mayLookEvil)];
}

/** 共情者第 night 夜至少、至多得知几。 */
export function evilNeighbours(timeline, roles, seat, night) {
  const around = livingNeighbours(timeline, seat, night).map((each) => roles[each - 1]);
  return [around.filter(mustLookEvil).length, around.filter(mayLookEvil).length];
}

// 当 seat 就是他自称的角色、能力也正常：他说的话、和他能力有关的事，哪些对不上。
// night 是哪一夜的毒能解释；hard 是中毒也解释不了（能力不可能凭空触发）。
function troubles(puzzle, timeline, world, seat) {
  const at = (each) => world.roles[each - 1];
  const { role, info: told } = puzzle.claims[seat - 1];
  const found = [];
  const report = (kind, night, detail) => found.push({ kind, seat, night, ...detail });

  for (const info of told) {
    if (info.type === "guard") {
      if (timeline.killed[info.night] === info.seat) report("guard", info.night, { info });
    } else if (info.type !== "demon" && !mayHaveLearned(info)) { // 占卜师要连红鲱鱼一起看，见 readFortunes
      report("info", info.night, { info });
    }
  }
  for (const event of puzzle.events) {
    if (event.type === "virgin" && event.seat === seat && role === "virgin") {
      const by = at(event.by);
      if (event.hit && !isTownsfolk(by) && by !== "spy") report("virgin", event.day, { event, hard: true });
      if (!event.hit && isTownsfolk(by)) report("virgin", event.day, { event });
    }
    if (event.type === "slayer" && event.by === seat && role === "slayer" && at(event.seat) === "imp") report("slayer", event.day, { event });
    if (event.type === "execution" && event.seat === seat && role === "saint") report("saint", event.day, { event });
    if (event.type === "death" && event.seat === seat && role === "soldier") report("soldier", event.night, { event });
  }
  return found;

  function mayHaveLearned(info) {
    if (info.type === "pair") return info.seats.some((each) => mayAppearAs(at(each), info.role));
    if (info.type === "none") return world.roles.every((each) => !isOutsider(each) || each === "recluse");
    if (info.type === "role") return mayAppearAs(at(info.seat), info.role);
    const [least, most] = role === "chef" ? evilPairs(world.roles) : evilNeighbours(timeline, world.roles, seat, info.night);
    return info.value >= least && info.value <= most;
  }
}

// 占卜师：有一名善良玩家（红鲱鱼）整局都被当作恶魔。每种红鲱鱼下有哪几夜对不上，一样的只留一种。
function readFortunes(puzzle, world, seat) {
  const infos = puzzle.claims[seat - 1].info;
  const options = new Map();
  world.roles.forEach((role, index) => {
    if (isEvilRole(role) && role !== "spy") return;
    const herring = index + 1;
    const wrong = infos.filter(({ seats, yes }) => {
      const mustBeYes = seats.includes(world.demon) || seats.includes(herring);
      return yes ? !mustBeYes && !seats.some((each) => world.roles[each - 1] === "recluse") : mustBeYes;
    });
    const key = wrong.map((info) => info.night).join();
    if (!options.has(key)) options.set(key, { herring, found: wrong.map((info) => ({ kind: "info", seat, night: info.night, info })) });
  });
  return [...options.values()];
}

// 用中毒解释：每晚只能毒一个人，挑对不上的地方最多的那个。返回解释不了的，和每晚毒了谁。
function excuse(found, canPoison) {
  const left = found.filter((trouble) => trouble.hard);
  const poisoned = {};
  const bySeat = new Map(); // "夜-座位" → 对不上的地方
  for (const trouble of found) {
    if (trouble.hard) continue;
    const key = `${trouble.night}-${trouble.seat}`;
    bySeat.set(key, [...(bySeat.get(key) || []), trouble]);
  }
  for (const list of [...bySeat.values()].sort((a, b) => b.length - a.length)) {
    const [{ night, seat }] = list;
    if (canPoison(night) && !poisoned[night]) poisoned[night] = seat;
    else left.push(...list);
  }
  return { left, poisoned };
}

const outsiderCount = (puzzle, minionRole) => SETUP[puzzle.size].outsider + (minionRole === "baron" ? 2 : 0);

/**
 * 按这个假设，哪些地方对不上：{ world, problems, poisoned, herring }。problems 空着就是说得通。
 * assumed：{ demon, minion, minionRole, drunk }，drunk 为 0 表示没有酒鬼。
 */
export function judge(puzzle, assumed, timeline = readTimeline(puzzle)) {
  const { demon, minion, minionRole, drunk } = assumed;
  const roles = puzzle.claims.map(({ role }, index) => {
    if (index + 1 === demon) return "imp";
    if (index + 1 === minion) return minionRole;
    return index + 1 === drunk ? "drunk" : role;
  });
  const world = { ...assumed, roles };
  const good = timeline.everyone.filter((seat) => seat !== demon && seat !== minion);
  const setup = [];

  if (!timeline.alive.includes(demon)) setup.push({ kind: "dead-demon", seat: demon });
  for (const seat of good) {
    const { role } = puzzle.claims[seat - 1];
    const twin = good.find((each) => each < seat && puzzle.claims[each - 1].role === role);
    if (twin) setup.push({ kind: "same-role", seats: [twin, seat], role });
  }
  const need = outsiderCount(puzzle, minionRole);
  const outsiders = good.filter((seat) => isOutsider(roles[seat - 1]));
  if (outsiders.length !== need) setup.push({ kind: "outsiders", need, seats: outsiders });
  for (const event of puzzle.events) {
    if (event.type === "virgin" && event.hit && roles[event.seat - 1] !== "virgin") setup.push({ kind: "no-virgin", seat: event.seat, event });
  }

  const found = good.flatMap((seat) => (seat === drunk ? [] : troubles(puzzle, timeline, world, seat)));
  const teller = good.find((seat) => roles[seat - 1] === "fortune-teller");
  const canPoison = (night) => minionRole === "poisoner" && timeline.aliveBefore[night].includes(minion);
  let best = null;
  for (const fortune of teller ? readFortunes(puzzle, world, teller) : [{ herring: 0, found: [] }]) {
    const { left, poisoned } = excuse([...found, ...fortune.found], canPoison);
    // 换一个红鲱鱼就说得通的，不用说成中毒。
    const cost = left.length * 10 + Object.keys(poisoned).length;
    if (!best || cost < best.cost) best = { left, poisoned, cost, herring: fortune.herring };
  }
  return { world, problems: [...setup, ...best.left], poisoned: best.poisoned, herring: best.herring };
}

// 恶魔和爪牙定下来以后还可以怎么假设：爪牙是哪个角色，谁是酒鬼（0 是没有）。
function assumptions(puzzle, demon, minion) {
  const drunks = puzzle.claims.map((_, index) => index + 1)
    .filter((seat) => seat !== demon && seat !== minion && isTownsfolk(puzzle.claims[seat - 1].role));
  return puzzle.minions.flatMap((minionRole) => [0, ...drunks].map((drunk) => ({ demon, minion, minionRole, drunk })));
}

/** 身份和人数都对得上的假设，还没看大家的信息。judge 也查这些，这里先挡掉大半，省得一种一种算。 */
export function* setups(puzzle, timeline = readTimeline(puzzle)) {
  for (const demon of timeline.alive) {
    for (const minion of timeline.everyone) {
      if (minion === demon) continue;
      const told = puzzle.claims.filter((_, index) => index + 1 !== demon && index + 1 !== minion).map(({ role }) => role);
      if (new Set(told).size < told.length) continue;
      const outsiders = told.filter(isOutsider).length;
      for (const assumed of assumptions(puzzle, demon, minion)) {
        if (outsiders + (assumed.drunk ? 1 : 0) === outsiderCount(puzzle, assumed.minionRole)) yield assumed;
      }
    }
  }
}

/**
 * 所有说得通的真相：[{ demon, minion, minionRole, drunk, roles, poisoned, herring }]。
 * poisoned 是每晚毒了谁，只写看得出来的；herring 是一个说得通的红鲱鱼，没有占卜师时是 0。
 * 找到 limit 种就停（出题时用来尽早放弃）。
 */
export function solve(puzzle, limit = Infinity) {
  const timeline = readTimeline(puzzle);
  const worlds = [];
  for (const assumed of setups(puzzle, timeline)) {
    const { world, problems, poisoned, herring } = judge(puzzle, assumed, timeline);
    if (problems.length) continue;
    worlds.push({ ...world, poisoned, herring });
    if (worlds.length >= limit) break;
  }
  return worlds;
}

/** seat 自称的角色如果是真的、能力也正常，他有哪些地方对不上。用来说明中毒的人和酒鬼错在哪里。world 是 solve 的结果。 */
export function wrongIfSober(puzzle, world, seat) {
  const found = troubles(puzzle, readTimeline(puzzle), world, seat);
  if (puzzle.claims[seat - 1].role !== "fortune-teller") return found;
  const fortunes = readFortunes(puzzle, world, seat);
  // 真的占卜师，红鲱鱼已经定了；酒鬼没有红鲱鱼，挑最说得通的那个来比。
  const { found: wrong } = fortunes.find(({ herring }) => herring === world.herring)
    || fortunes.reduce((best, each) => (each.found.length < best.found.length ? each : best));
  return wrong;
}

/**
 * 假设 demon 是恶魔、minion 是爪牙，最说得通的那种情况：judge 的结果。problems 空着就是这个答案成立。
 */
export function bestCase(puzzle, demon, minion, timeline = readTimeline(puzzle)) {
  let best = null;
  let least = Infinity;
  for (const assumed of assumptions(puzzle, demon, minion)) {
    const result = judge(puzzle, assumed, timeline);
    const cost = costOf(result);
    if (cost < least) [best, least] = [result, cost];
  }
  return best;
}

// 先比有几处对不上，再比要不要另外假设有人中毒、有人是酒鬼。
function costOf({ world, problems, poisoned }) {
  const gaps = problems.map((problem) => {
    if (problem.kind === "outsiders") return Math.abs(problem.need - problem.seats.length);
    return problem.hard || problem.kind === "no-virgin" ? 2 : 1;
  });
  return gaps.reduce((sum, gap) => sum + gap, 0) * 10 + Object.keys(poisoned).length + (world.drunk ? 1 : 0);
}

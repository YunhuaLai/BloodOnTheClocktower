// 每日推理的讲解里说到的事实，拿假设的身份逐句核对。人数、邻座、谁还活着都在这里另算，不用求解器的。
import { ROLES, SETUP, roleName } from "../../frontend/scripts/puzzle/puzzle-roles.js";
import { tellInfo } from "../../frontend/scripts/puzzle/puzzle-text.js";

const NAMES = Object.values(ROLES).map(({ name }) => name).join("|");
const numbers = (text) => [...text.matchAll(/\d/g)].map(Number);
const sorted = (seats) => [...seats].sort((a, b) => a - b).join();

// 第 night 夜恶魔杀人以后已经死了的人。
const deadBy = ({ events }, night) => events.flatMap((event) => {
  if (event.type === "death") return event.night <= night ? [event.seat] : [];
  if (event.day >= night) return [];
  return event.type === "execution" ? [event.seat] : event.type === "virgin" && event.hit ? [event.by] : [];
});

// 第 night 夜两边最近的活人。
function livingAround(puzzle, seat, night) {
  const dead = deadBy(puzzle, night);
  const others = puzzle.claims.map((_, index) => index + 1).filter((each) => each !== seat && !dead.includes(each));
  return [others.filter((each) => each < seat).pop() || others[others.length - 1], others.find((each) => each > seat) || others[0]];
}

/**
 * 返回说错的那几处。text 是一句或几句讲解，world 是它假设的身份，speaker 是它在解释谁的话。
 * used 记下核对过哪几种说法，免得讲解换了说法以后这里悄悄什么也不查。
 */
export function wrongFacts(text, puzzle, world, speaker, used = new Set()) {
  const { size, claims, events } = puzzle;
  const seats = claims.map((_, index) => index + 1);
  const next = (seat) => (seat % size) + 1;
  const role = (seat) => world.roles[seat - 1];
  const evil = (seat) => ["minion", "demon"].includes(ROLES[role(seat)].type);
  const mayLookEvil = (seat) => evil(seat) || role(seat) === "recluse";
  const outsiders = seats.filter((seat) => ROLES[role(seat)].type === "outsider");
  const together = next(world.demon) === world.minion || next(world.minion) === world.demon;
  const speaks = claims[speaker - 1]?.role;
  const around = (night) => livingAround(puzzle, speaker, night);
  const happened = (wanted) => events.some((event) => Object.entries(wanted).every(([key, value]) => event[key] === value));
  const guarded = (seat, night, target) => claims[seat - 1].info.some((info) => info.type === "guard" && info.night === night && info.seat === target);
  // 陌客、间谍影响了这个数：共情者看两边的活人，厨师看的是全场，挨着坏人就算。
  const counted = (seat, night) => (speaks === "chef"
    ? seats.some((each) => mayLookEvil(each) && (next(each) === seat || next(seat) === each))
    : around(night).includes(seat));

  const wrong = [];
  const checkIn = (said) => (name, pattern, isTrue) => {
    for (const [phrase, ...parts] of said.matchAll(pattern)) {
      used.add(name);
      if (!isTrue(...parts)) wrong.push(phrase);
    }
  };
  for (const sentence of text.split(/[。；]/)) {
    const full = checkIn(sentence);
    // 引用的话：他那一夜真的这么说过。只过了一夜的题不写第几夜。
    full("引用的话", /(第 \d 夜)?(?:说|得知)「([^」]*)」/g, (when, quote) => claims[speaker - 1].info.some((info) =>
      tellInfo(info, speaks) === quote && when === (puzzle.day > 1 ? `第 ${info.night} 夜` : undefined)));
    full("两个都不是那个角色", /「(\d)、(\d) 号里有一个是([^」]+)」，(?:可是|其实)两个都不是/g, (a, b, name) => [+a, +b].every((seat) => roleName(role(seat)) !== name));
    full("两个都不是恶魔", /「查 (\d)、(\d) 号：有恶魔」，(?:可是|其实)两个都不是恶魔(，也都不是红鲱鱼)?/g, (a, b, herring) =>
      [+a, +b].every((seat) => seat !== world.demon && !world.herrings.includes(seat)) && Boolean(herring) === (speaker !== world.drunk));

    const said = sentence.replace(/「[^」]*」/g, "");
    const check = checkIn(said);
    const night = Number(/第 (\d) 夜/.exec(said)?.[1] || 1);
    check("谁是什么身份", new RegExp(`(\\d) 号是(${NAMES})`, "g"), (seat, name) => roleName(role(+seat)) === name);
    check("哪个角色几号", new RegExp(`(${NAMES}) (\\d) 号`, "g"), (name, seat) => roleName(role(+seat)) === name);
    check("就是恶魔", /(\d) 号就是恶魔/g, (seat) => +seat === world.demon);
    check("打中恶魔", /恶魔 (\d) 号/g, (seat) => +seat === world.demon && happened({ type: "slayer", by: speaker, seat: +seat }));
    check("已经死了", /(\d) 号已经死了/g, (seat) => deadBy(puzzle, puzzle.day + 1).includes(+seat));
    check("谁在第几夜死了", /(\d) 号却在第 (\d) 夜死了/g, (seat, when) => happened({ type: "death", seat: +seat, night: +when }));
    check("第几夜被杀", /第 (\d) 夜被恶魔杀死了/g, (when) => happened({ type: "death", seat: speaker, night: +when }));
    check("第几夜守护了谁", /第 (\d) 夜守护了 (\d) 号，(\d) 号却在那一夜死了/g, (when, target, died) =>
      target === died && guarded(speaker, +when, +target) && happened({ type: "death", seat: +died, night: +when }));
    check("被处决", /被处决，.*游戏却没有结束/g, () => speaks === "saint" && happened({ type: "execution", seat: speaker }));
    check("谁提名谁", /(\d) 号提名(?:贞洁者 )?(\d) 号，(?:应该立刻被处决，)?却无事发生/g, (by, seat) =>
      happened({ type: "virgin", by: +by, seat: +seat, hit: false }) && ROLES[role(+by)].type === "townsfolk");
    check("间谍提名就被处决", /提名贞洁者时被当作了镇民，所以立刻被处决/g, () => role(speaker) === "spy" && happened({ type: "virgin", by: speaker, hit: true }));
    check("提名就被处决", /(\d) 号提名贞洁者就被处决/g, (by) => happened({ type: "virgin", by: +by, hit: true }) && ROLES[role(+by)].type !== "townsfolk" && role(+by) !== "spy");
    check("只能是真的贞洁者", /提名 (\d) 号的人立刻被处决，(\d) 号只能是/g, (seat, same) => seat === same && happened({ type: "virgin", seat: +seat, hit: true }) && role(+seat) !== "virgin");
    check("撞了角色", new RegExp(`(\\d) 号和 (\\d) 号都是善良玩家，却都说自己是(${NAMES})`, "g"), (a, b, name) => [+a, +b].every((seat) => roleName(claims[seat - 1].role) === name));
    check("都是善良玩家", /([\d、]+|\d 号和 \d) 号都是善良玩家/g, (list) => numbers(list).every((seat) => !evil(seat)));
    check("是邪恶玩家", /([\d、]+) 号都?是邪恶玩家/g, (list) => numbers(list).every(evil));
    check("是外来者", /([\d、]+) 号是外来者/g, (list) => numbers(list).join() === outsiders.join());
    check("外来者人数", /(?:应该有 (\d) 名|这一局没有)外来者，善良玩家里却有 (\d) 名（(.+)）/g, (need = 0, have, list) =>
      +need === SETUP[size].outsider + (world.minionRole === "baron" ? 2 : 0) && +have !== +need && +have === outsiders.length && numbers(list).join() === outsiders.join());
    check("没有外来者", /应该有 (\d) 名外来者，善良玩家里却一名也没有/g, (need) =>
      +need === SETUP[size].outsider + (world.minionRole === "baron" ? 2 : 0) && +need > 0 && !outsiders.length);
    check("坐在一起", /恶魔和爪牙坐在一起/g, () => together);
    check("没有坐在一起", /恶魔和爪牙没有坐在一起/g, () => !together);
    check("最多几对", /最多只有 (\d) 对/g, (most) => +most === seats.filter((seat) => mayLookEvil(seat) && mayLookEvil(next(seat))).length);
    check("最多几个", /最多只有 (\d) 个/g, (most) => +most === around(night).filter(mayLookEvil).length);
    check("被看错的人", /(\d) 号是(?:陌客|间谍)，(?:第 \d 夜)?被当作了/g, (seat) => counted(+seat, night));
    check("谁是红鲱鱼", /((?:\d 号或 )*\d) 号是红鲱鱼/g, (list) => sorted(numbers(list)) === sorted(world.herrings));
    check("间谍是红鲱鱼", /间谍被当成了红鲱鱼/g, () => world.herrings.length === 1 && role(world.herrings[0]) === "spy");
    check("其中一个是红鲱鱼", /([\d、]+) 号都不是恶魔，(?:其中一个|\d 号)是红鲱鱼/g, (list) =>
      !numbers(list).includes(world.demon) && world.herrings.length > 0 && world.herrings.every((seat) => numbers(list).includes(seat)));
    check("谁中了毒", /第 (\d) 夜 (\d) 号中毒/g, (when, seat) => world.poisoned[when] === +seat);
    check("第几夜中毒", /第 ([\d、]+) 夜中毒/g, (nights) => numbers(nights).join() === Object.keys(world.poisoned).filter((when) => world.poisoned[when] === speaker).join());
    if (speaks === "empath") {
      check("两边的人", /([\d、]+) 号都是善良玩家/g, (list) => sorted(numbers(list)) === sorted(around(night)));
      check("两边的坏人", /([\d、]+) 号都?是邪恶玩家/g, (list) => numbers(list).every((seat) => around(night).includes(seat)));
    }
  }
  return wrong;
}

/** 好人说的是真话，听起来却和真实身份不符：陌客被当成坏人、间谍被当成好人，或者红鲱鱼。 */
export function soundsWrong(puzzle, world, seat) {
  const { role, info: told } = puzzle.claims[seat - 1];
  return told.some((info) => {
    if (info.type === "pair") return !info.seats.some((each) => world.roles[each - 1] === info.role);
    if (info.type === "none") return world.roles.some((each) => ROLES[each].type === "outsider");
    if (info.type === "role") return world.roles[info.seat - 1] !== info.role;
    if (info.type === "demon") return info.yes && !info.seats.includes(world.demon);
    if (info.type !== "count") return false;
    const next = (each) => (each % puzzle.size) + 1;
    const team = [world.demon, world.minion];
    return info.value !== (role === "chef" ? Number(next(team[0]) === team[1] || next(team[1]) === team[0])
      : livingAround(puzzle, seat, info.night).filter((each) => team.includes(each)).length);
  });
}

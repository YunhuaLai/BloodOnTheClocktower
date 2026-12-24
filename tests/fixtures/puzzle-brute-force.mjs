// 每日推理的另一份求解器，只给测试用：把爪牙、酒鬼、每晚毒了谁、红鲱鱼全部列出来，一条一条照规则核对。
// 又慢又直白，故意不用 puzzle-solver.js 里的任何东西，用来核对它。
import { ROLES, SETUP } from "../../frontend/scripts/puzzle/puzzle-roles.js";

const GOOD_ROLES = Object.keys(ROLES).filter((key) => ["townsfolk", "outsider"].includes(ROLES[key].type));
const EVIL_ROLES = Object.keys(ROLES).filter((key) => ["minion", "demon"].includes(ROLES[key].type));

const sums = (choices) => choices.reduce((totals, options) =>
  new Set([...totals].flatMap((total) => options.map((option) => total + Number(option)))), new Set([0]));

function* poisonings(nights, seats) {
  if (!nights.length) {
    yield {};
    return;
  }
  const [night, ...rest] = nights;
  for (const others of poisonings(rest, seats)) {
    for (const seat of seats) yield { ...others, [night]: seat };
  }
}

/** 所有说得通的「恶魔-爪牙-爪牙角色-酒鬼」，按字典序。 */
export function bruteForce(puzzle) {
  const seats = puzzle.claims.map((_, index) => index + 1);
  const found = [];
  for (const demon of seats) for (const minion of seats) for (const minionRole of puzzle.minions) for (const drunk of [0, ...seats]) {
    if (stands(puzzle, { demon, minion, minionRole, drunk })) found.push([demon, minion, minionRole, drunk].join("-"));
  }
  return found.sort();
}

/**
 * 这一种真相说得通吗。strict 是最严的判法：红鲱鱼不能是间谍，也不能是占卜师自己；间谍只会被看成不在场的角色；
 * 「没有外来者」时连陌客也没有；厨师数一遍的时候，陌客和间谍各算哪一边是定下来的；镇长不会让士兵、被守护的人替他死；
 * 夜里没有人死，一定说得出为什么。
 */
export function stands(puzzle, { demon, minion, minionRole, drunk }, { strict = false } = {}) {
  const seats = puzzle.claims.map((_, index) => index + 1);
  const claim = (seat) => puzzle.claims[seat - 1];
  const deaths = puzzle.events.flatMap((event) => {
    if (event.type === "death") return [{ seat: event.seat, time: event.night * 2 }]; // 第 n 夜 = 2n，第 n 天 = 2n + 1
    if (event.type === "execution") return [{ seat: event.seat, time: event.day * 2 + 1 }];
    return event.type === "virgin" && event.hit ? [{ seat: event.by, time: event.day * 2 + 1 }] : [];
  });
  const deadBy = (seat, time) => deaths.some((death) => death.seat === seat && death.time <= time);

  if (demon === minion || drunk === demon || drunk === minion) return false;
  if (deadBy(demon, puzzle.day * 2 + 1)) return false;
  if (drunk && ROLES[claim(drunk).role].type !== "townsfolk") return false;
  const role = (seat) => {
    if (seat === demon) return "imp";
    if (seat === minion) return minionRole;
    return seat === drunk ? "drunk" : claim(seat).role;
  };
  const good = seats.filter((seat) => seat !== demon && seat !== minion);
  // 发出去的角色标记各只有一个：酒鬼拿到的是他以为的那个。
  if (good.some((a) => good.some((b) => a < b && claim(a).role === claim(b).role))) return false;
  const townsfolk = good.filter((seat) => ROLES[role(seat)].type === "townsfolk").length;
  const baron = minionRole === "baron" ? 2 : 0;
  if (townsfolk !== SETUP[puzzle.size].townsfolk - baron) return false;
  if (good.length - townsfolk !== SETUP[puzzle.size].outsider + baron) return false;

  // 一名玩家可能被看成哪些角色，和被看成邪恶（true）还是善良（false）。
  const inPlay = seats.map(role);
  const faces = (seat) => {
    if (role(seat) === "recluse") return ["recluse", ...EVIL_ROLES];
    if (role(seat) === "spy") return ["spy", ...GOOD_ROLES.filter((each) => !strict || !inPlay.includes(each))];
    return [role(seat)];
  };
  const sides = (seat) => (["recluse", "spy"].includes(role(seat)) ? [true, false] : [EVIL_ROLES.includes(role(seat))]);

  const nights = seats.slice(0, puzzle.day).filter((night) => minionRole === "poisoner" && !deadBy(minion, night * 2 - 1));
  const herrings = seats.filter((seat) => seat !== demon
    && (seat !== minion || (minionRole === "spy" && !strict)) && !(strict && role(seat) === "fortune-teller"));
  return [...poisonings(nights, seats)].some((poisoned) => herrings.some((herring) => holds(poisoned, herring)));

  function holds(poisoned, herring) {
    // 投毒者夜里死了，毒马上解除：恶魔杀人时（dying）还中着毒的人，过后得知信息时已经好了。
    const sober = (seat, night, dying = false) => seat !== drunk && (poisoned[night] !== seat || (!dying && deadBy(minion, night * 2)));
    // 恶魔每晚都要选人。没有人死，只能是他选了死人，选中的人杀不死，或者他自己中了毒。
    const missed = (night) => deaths.some(({ time }) => time < night * 2) || !sober(demon, night, true)
      || good.some((seat) => ["monk", "soldier"].includes(role(seat)) && !deadBy(seat, night * 2) && sober(seat, night, true));
    const nobodyDied = (night) => !deaths.some(({ time }) => time === night * 2);
    if (strict && seats.slice(1, puzzle.day).some((night) => nobodyDied(night) && !missed(night))) return false;
    const mayorSaved = (night) => !strict && seats.some((seat) => role(seat) === "mayor" && !deadBy(seat, night * 2) && sober(seat, night, true));
    return good.every((seat) => claim(seat).info.every((info) => {
      if (info.type !== "guard") return !sober(seat, info.night) || learned(seat, info, herring);
      const died = deaths.some((death) => death.seat === info.seat && death.time === info.night * 2);
      return !died || !sober(seat, info.night, true) || mayorSaved(info.night);
    }))
      && puzzle.events.every((event) => {
        if (event.type === "virgin") {
          const works = role(event.seat) === "virgin" && sober(event.seat, event.day);
          const looks = faces(event.by).map((face) => ROLES[face].type === "townsfolk");
          return event.hit ? works && looks.includes(true) : !works || looks.includes(false);
        }
        if (event.type === "slayer") return !(role(event.by) === "slayer" && sober(event.by, event.day) && event.seat === demon);
        if (event.type === "execution") return !(role(event.seat) === "saint" && sober(event.seat, event.day));
        return !(role(event.seat) === "soldier" && sober(event.seat, event.night, true)) || mayorSaved(event.night);
      });
  }

  function learned(seat, info, herring) {
    if (info.type === "none") return !inPlay.some((each) => ROLES[each].type === "outsider" && (strict || each !== "recluse"));
    if (info.type === "pair") return info.seats.some((each) => faces(each).includes(info.role));
    if (info.type === "role") return faces(info.seat).includes(info.role);
    if (info.type === "demon") {
      if (info.seats.includes(demon) || info.seats.includes(herring)) return info.yes;
      return !info.yes || info.seats.some((each) => role(each) === "recluse");
    }
    if (claim(seat).role === "chef") {
      const next = (each) => (each % seats.length) + 1;
      if (!strict) return sums(seats.map((each) => sides(each).flatMap((x) => sides(next(each)).map((y) => x && y)))).has(info.value);
      return [true, false].some((recluse) => [true, false].some((spy) => {
        const evil = (each) => ({ recluse, spy })[role(each)] ?? EVIL_ROLES.includes(role(each));
        return seats.filter((each) => evil(each) && evil(next(each))).length === info.value;
      }));
    }
    const living = seats.filter((each) => each === seat || !deadBy(each, info.night * 2));
    const at = living.indexOf(seat);
    return sums([living[(at + living.length - 1) % living.length], living[(at + 1) % living.length]].map(sides)).has(info.value);
  }
}

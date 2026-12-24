// 每日推理的真相：先编一局真实发生过的暗流涌动，再让每个人照规则开口，得到一道题。
// 只用没有分歧的判法（分歧的那些求解器从宽算，见 frontend/scripts/puzzle/puzzle-solver.js）：
// - 占卜师的红鲱鱼不会是间谍，也不会是他自己；图书管理员得知「没有外来者」时真的一个都没有
// - 间谍被看成镇民、外来者时，看到的是不在场的角色；中毒的不会是陌客
// - 投毒者死在夜里的那一晚没有毒过谁；没有人替镇长死
// - 厨师数邪恶玩家的时候，陌客和间谍各算哪一边是定下来的，不会对左边算邪恶、对右边算善良
// - 恶魔不会死，也不传位；真的圣徒不会在正常状态下被处决
//
// 真相里的每个座位各有一个随机种子，决定他那部分怎么说。改一个座位的种子，别人说的话基本不变，
// 出题时就能一处一处地改，改到只剩一个答案（见 scripts/generate-daily-puzzles.mjs）。

import { MINIONS, OUTSIDERS, ROLES, SETUP, TOWNSFOLK, isEvilRole } from "../../frontend/scripts/puzzle/puzzle-roles.js";
import { evilNeighbours, evilPairs, readTimeline } from "../../frontend/scripts/puzzle/puzzle-solver.js";

/** 可重复的随机数（mulberry32）。 */
export function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const int = (count) => Math.floor(next() * count);
  const shuffle = (list) => {
    const items = [...list];
    for (let index = items.length - 1; index > 0; index -= 1) {
      const other = int(index + 1);
      [items[index], items[other]] = [items[other], items[index]];
    }
    return items;
  };
  return { next, int, shuffle, chance: (odds) => next() < odds, pick: (list) => list[int(list.length)], seed: () => int(4294967296) };
}

const without = (list, ...items) => list.filter((item) => !items.includes(item));
const ascending = (seats) => [...seats].sort((a, b) => a - b);

/** 随机编一局：谁是什么角色、谁自称什么、每个座位和「发生了什么」的种子。 */
export function dealStory({ size, day, minions, minionRole }, random) {
  const seats = Array.from({ length: size }, (_, index) => index + 1);
  const baron = minionRole === "baron" ? 2 : 0;
  const outsiders = random.shuffle(OUTSIDERS).slice(0, SETUP[size].outsider + baron);
  const townsfolk = random.shuffle(TOWNSFOLK);
  const inPlay = ["imp", minionRole, ...outsiders, ...townsfolk.slice(0, size - 2 - outsiders.length)];
  const roles = random.shuffle(inPlay);
  const claims = roles.map((role) => (role === "drunk" ? random.pick(without(TOWNSFOLK, ...inPlay)) : role));
  const story = {
    size, day, minions, roles, claims,
    seeds: seats.map(() => random.seed()),
    eventSeed: random.seed(),
  };
  seats.filter((seat) => isEvilRole(roles[seat - 1])).forEach((seat) => {
    story.claims[seat - 1] = pickBluff(story, seat, random);
  });
  return story;
}

/** 邪恶玩家自称什么：多半是不在场的角色，有时和别人撞上。 */
export function pickBluff(story, seat, random) {
  const others = story.claims.filter((_, index) => index + 1 !== seat);
  const free = without(TOWNSFOLK, ...others);
  if (random.chance(0.3)) return random.pick(without(TOWNSFOLK, ...free));
  return random.chance(0.7) ? random.pick(free) : random.pick(without(OUTSIDERS, "drunk"));
}

// 公开发生了什么，顺便定下每晚毒了谁。
function playOut(story) {
  const random = randomFrom(story.eventSeed);
  const { day, roles, claims, seeds } = story;
  const at = (seat) => roles[seat - 1];
  const seats = roles.map((_, index) => index + 1);
  const demon = roles.indexOf("imp") + 1;
  const minion = roles.findIndex((role) => MINIONS.includes(role)) + 1;
  const drunk = roles.indexOf("drunk") + 1;
  const claimer = (role, alive) => alive.find((seat) => claims[seat - 1] === role);
  const events = [];
  const poisoned = {};
  let alive = seats;
  let nominated = false;
  let shot = false;
  const sober = (seat, night) => seat !== drunk && poisoned[night] !== seat;
  const kill = (seat) => { alive = without(alive, seat); };

  for (let night = 1; night <= day; night += 1) {
    // 恶魔每晚都要选人：有人死了以后才能去选死人，那一夜就没有人死。
    const kills = night > 1 && (alive.length === seats.length || random.chance(0.88));
    // 恶魔有时杀自己的爪牙，不然死在夜里的人就一定不是爪牙。自称守鸦人的更容易死，真假都一样：他死在夜里才有话说。
    const betrays = kills && alive.includes(minion)
      && (random.int(alive.length - 1) === 0 || (claims[minion - 1] === "ravenkeeper" && random.chance(0.5)));
    if (at(minion) === "poisoner" && alive.includes(minion) && !betrays) {
      // 挑一个这一晚或第二天用得上能力的人，毒才看得出来。
      const useful = alive.filter((seat) => !isEvilRole(at(seat)) && speaksAt(at(seat), night, events));
      const target = random.chance(0.85) && useful.length ? random.pick(useful) : 0;
      if (target) poisoned[night] = target;
    }
    if (kills) {
      const monk = alive.find((seat) => at(seat) === "monk" && sober(seat, night));
      const guarded = monk ? guardedBy(story, monk, night, alive) : 0;
      const safe = (seat) => seat === guarded || (at(seat) === "soldier" && sober(seat, night));
      const victims = alive.filter((seat) => !isEvilRole(at(seat)) && !safe(seat));
      const raven = claimer("ravenkeeper", victims);
      const victim = betrays ? minion : raven && random.chance(0.5) ? raven : random.pick(victims);
      if (victim !== guarded) {
        events.push({ type: "death", night, seat: victim });
        kill(victim);
      }
    }

    const slayer = claimer("slayer", alive);
    if (slayer && !shot && random.chance(0.75)) {
      const real = at(slayer) === "slayer" && sober(slayer, night);
      events.push({ type: "slayer", day: night, by: slayer, seat: random.pick(without(alive, slayer, real ? demon : 0)) });
      shot = true;
    }
    const virgin = claimer("virgin", alive);
    let over = false;
    if (virgin && !nominated && random.chance(0.75)) {
      const by = random.pick(without(alive, virgin));
      const works = at(virgin) === "virgin" && sober(virgin, night);
      const hit = works && (ROLES[at(by)].type === "townsfolk" || (at(by) === "spy" && random.chance(0.6)));
      events.push({ type: "virgin", day: night, by, seat: virgin, hit });
      nominated = true;
      if (hit) kill(by);
      over = hit;
    }
    // 今天还没过完，多半还没处决人；人太少就不再处决。
    if (!over && alive.length > 4 && random.chance(night === day ? 0.25 : 0.8)) {
      const seat = random.pick(alive.filter((each) => each !== demon && !(at(each) === "saint" && sober(each, night))));
      events.push({ type: "execution", day: night, seat });
      kill(seat);
    }
  }
  return { events, poisoned, demon, minion, drunk, sober };
}

// 自称僧侣的人说自己第 night 夜守护了谁：那时还活着的别人。
function guardedBy({ seeds }, monk, night, alive) {
  return randomFrom(seeds[monk - 1] + night).pick(without(alive, monk));
}

function speaksAt(role, night, events) {
  if (["empath", "fortune-teller", "slayer", "virgin"].includes(role)) return true;
  if (["washerwoman", "librarian", "investigator", "chef"].includes(role)) return night === 1;
  if (role === "undertaker") return events.some((event) => event.day === night - 1 && (event.type === "execution" || event.hit));
  return night > 1 && ["monk", "soldier", "ravenkeeper", "saint"].includes(role);
}

/** 让每个人开口：返回题目，和藏在后面的真相。 */
export function tellStory(story) {
  const { size, day, minions, roles, claims, seeds } = story;
  const { events, poisoned, demon, minion, drunk, sober } = playOut(story);
  const puzzle = { size, day, minions, claims: claims.map((role) => ({ role, info: [] })), events };
  const timeline = readTimeline(puzzle);
  const seats = timeline.everyone;
  const at = (seat) => roles[seat - 1];
  const notInPlay = (list) => without(list, ...roles, ...(drunk ? [claims[drunk - 1]] : []));
  const herring = randomFrom(story.eventSeed + (seeds[claims.indexOf("fortune-teller")] || 0))
    .pick(seats.filter((seat) => !isEvilRole(at(seat)) && at(seat) !== "fortune-teller"));

  seats.forEach((seat) => {
    const claim = claims[seat - 1];
    const random = randomFrom(seeds[seat - 1]);
    const info = puzzle.claims[seat - 1].info;
    const lying = isEvilRole(at(seat));
    const others = without(seats, seat);
    const say = (night, detail) => info.push({ night, ...detail });
    // 说真话、被蒙骗、瞎编，三选一；被蒙骗的偶尔也会碰巧是真的。
    const answer = (night, honest, wrong) => (lying || (!sober(seat, night) && random.chance(0.92)) ? wrong(lying) : honest());

    if (claim === "washerwoman" || claim === "librarian" || claim === "investigator") {
      say(1, answer(1, () => honestPair(claim), (bluffing) => wrongPair(claim, bluffing)));
    }
    if (claim === "chef") {
      // 只有两个邪恶玩家，没有陌客时说 2 对，一听就是假的。
      const values = claims.includes("recluse") ? [0, 1, 1, 2] : [0, 1];
      say(1, { type: "count", value: answer(1, honestPairs, () => outside(evilPairs(roles), values)) });
    }
    for (let night = 1; night <= day; night += 1) {
      const living = timeline.aliveBefore[night];
      if (claim === "monk" && night > 1 && living.includes(seat)) say(night, { type: "guard", seat: guardedBy(story, seat, night, living) });
      if (claim === "ravenkeeper" && timeline.killed[night] === seat) say(night, look(random.pick(without(living, seat)), night));
      if (!timeline.aliveAfter[night].includes(seat)) continue;
      if (claim === "empath") {
        const range = evilNeighbours(timeline, roles, seat, night);
        say(night, { type: "count", value: answer(night, () => within(range), () => outside(range, [0, 0, 1, 1, 2])) });
      }
      if (claim === "fortune-teller") {
        const chosen = ascending(random.shuffle(random.chance(0.15) ? living : without(living, seat)).slice(0, 2));
        const yes = chosen.includes(demon) || chosen.includes(herring);
        const recluse = chosen.some((each) => at(each) === "recluse") && random.chance(0.5);
        say(night, { type: "demon", seats: chosen, yes: answer(night, () => yes || recluse, (bluffing) => (bluffing ? random.chance(0.4) : !yes)) });
      }
      const executed = timeline.executed[night - 1];
      if (claim === "undertaker" && executed) say(night, look(executed, night));
    }

    function honestPairs() {
      const value = within(evilPairs(roles));
      // 陌客坐在恶魔和爪牙中间：两边都算，或者都不算。
      const recluse = roles.indexOf("recluse");
      const between = recluse >= 0 && at(minion) !== "spy"
        && [recluse + size - 1, recluse + 1].every((index) => isEvilRole(roles[index % size]));
      return between && value === 1 ? 2 : value;
    }
    function within([least, most]) {
      return least + random.int(most - least + 1);
    }
    function outside([least, most], values) {
      const wrong = values.filter((value) => value < least || value > most);
      return random.pick((lying && random.chance(0.3)) || !wrong.length ? values : wrong);
    }
    function look(target, night) {
      const honest = () => {
        if (at(target) === "spy" && random.chance(0.6)) return random.pick(notInPlay(TOWNSFOLK));
        if (at(target) === "recluse" && random.chance(0.6)) return random.pick([...minions, "imp"]);
        return at(target);
      };
      const wrong = () => {
        // 被处决的不会是恶魔，除非他是被当成恶魔的陌客。
        const evil = claim === "ravenkeeper" || claims[target - 1] === "recluse" ? [...minions, "imp"] : minions;
        const pool = without(random.chance(0.4) ? [claims[target - 1]] : [...evil, random.pick(TOWNSFOLK), random.pick(OUTSIDERS)], claim, lying ? "" : at(target));
        return random.pick(pool.length ? pool : minions);
      };
      return { type: "role", seat: target, role: answer(night, honest, wrong) };
    }
    function pairOf(target, role) {
      return { type: "pair", seats: ascending([target, random.pick(without(others, target))]), role };
    }
    function honestPair(role) {
      const pool = { washerwoman: TOWNSFOLK, librarian: OUTSIDERS, investigator: MINIONS }[role];
      const targets = others.filter((each) => pool.includes(at(each)));
      if (role === "investigator") {
        const recluse = roles.indexOf("recluse") + 1;
        if (recluse && random.chance(0.5)) return pairOf(recluse, random.pick(minions));
      } else if (at(minion) === "spy" && random.chance(0.5)) {
        const seen = without(notInPlay(pool), "drunk");
        if (seen.length) return pairOf(minion, random.pick(seen));
      }
      if (!targets.length) return { type: "none" };
      const target = random.pick(targets);
      return pairOf(target, at(target));
    }
    function wrongPair(role, bluffing) {
      const pool = { washerwoman: without(TOWNSFOLK, role), librarian: OUTSIDERS, investigator: minions }[role];
      // 只有陌客的话，「没有外来者」也可能是真话，讲解里说不清。
      const none = bluffing || roles.some((each) => OUTSIDERS.includes(each) && each !== "recluse");
      if (role === "librarian" && random.chance(0.3) && none) return { type: "none" };
      for (;;) {
        const chosen = ascending(random.shuffle(others).slice(0, 2));
        const told = chosen.map((each) => claims[each - 1]).filter((each) => pool.includes(each));
        const seen = told.length && random.chance(0.7) ? random.pick(told) : random.pick(pool);
        if (bluffing || !chosen.some((each) => at(each) === seen || at(each) === "recluse" || at(each) === "spy")) {
          return { type: "pair", seats: chosen, role: seen };
        }
      }
    }
  });
  return { puzzle, truth: { demon, minion, minionRole: at(minion), drunk, poisoned, herring } };
}

// 每日推理里的每一句话：大家说了什么、发生了什么、某个假设哪里对不上。返回纯文字，不带 HTML。

import { ROLES, isEvilRole, roleName } from "./puzzle-roles.js";
import { evilNeighbours, evilPairs, livingNeighbours, readTimeline } from "./puzzle-solver.js";

export const listSeats = (seats) => `${seats.join("、")} 号`;
export const listOr = (seats) => `${seats.join(" 号或 ")} 号`;
// 汉字后面接数字时空一格。
const then = (word, text) => (/^\d/.test(text) ? `${word} ${text}` : word + text);

/** 一条信息，用说话的人的口气；role 是他自称的角色。 */
export function tellInfo(info, role) {
  switch (info.type) {
    case "pair": return `${listSeats(info.seats)}里有一个是${roleName(info.role)}`;
    case "none": return "没有外来者在场";
    case "count":
      if (role === "chef") return info.value ? `有 ${info.value} 对邪恶玩家坐在一起` : "没有邪恶玩家坐在一起";
      return `存活的邻座里有 ${info.value} 个邪恶玩家`;
    case "demon": return `查 ${listSeats(info.seats)}：${info.yes ? "有" : "没有"}恶魔`;
    case "role": return role === "undertaker"
      ? `被处决的 ${info.seat} 号是${roleName(info.role)}`
      : `查看 ${info.seat} 号：是${roleName(info.role)}`;
    case "guard": return `守护了 ${info.seat} 号`;
    default: return "";
  }
}

export function tellEvent(event) {
  switch (event.type) {
    case "execution": return `${event.seat} 号被处决`;
    case "death": return `${event.seat} 号死亡`;
    case "virgin": return `${event.by} 号提名自称贞洁者的 ${event.seat} 号，${event.hit ? `${event.by} 号立刻被处决` : "无事发生"}`;
    case "slayer": return `自称猎手的 ${event.by} 号对 ${event.seat} 号开枪，没有人死`;
    case "no-death": return "没有人死亡";
    case "no-execution": return "没有人被处决";
    default: return "";
  }
}

/** 同一件事写短一点：谁自称什么，圆桌上看得到。前后两半用逗号隔开。 */
export function tellBriefly(event) {
  switch (event.type) {
    case "virgin": return `${event.by} 号提名 ${event.seat} 号，${event.hit ? `${event.by} 号被处决` : "无事发生"}`;
    case "slayer": return `${event.by} 号枪击 ${event.seat} 号，没有人死`;
    case "execution": return `${event.seat} 号处决`;
    case "no-death": return "无人死亡";
    case "no-execution": return "无人处决";
    default: return tellEvent(event);
  }
}

/** 公开发生的事，按时间分段：[{ when: "第 1 天", events: ["…"] }]。没有死人的夜晚也写明。tell 是一件事怎么写。 */
export function tellTimeline(puzzle, tell = tellEvent) {
  const parts = [];
  for (let day = 1; day <= puzzle.day; day += 1) {
    if (day > 1) {
      const deaths = puzzle.events.filter((event) => event.type === "death" && event.night === day);
      parts.push({ when: `第 ${day} 夜`, events: (deaths.length ? deaths : [{ type: "no-death" }]).map(tell) });
    }
    const events = puzzle.events.filter((event) => event.day === day);
    if (events.length) parts.push({ when: `第 ${day} 天`, events: events.map(tell) });
    else if (day < puzzle.day) parts.push({ when: `第 ${day} 天`, events: [tell({ type: "no-execution" })] });
  }
  return parts;
}

/** judge 报出来的一处对不上，写成「谁怎么说，可是……」。 */
export function tellProblem(problem, puzzle, world) {
  const named = (seat) => `${roleName(world.roles[seat - 1])} ${seat} 号`;
  const { seat, event, info } = problem;
  switch (problem.kind) {
    case "dead-demon": return `${seat} 号已经死了，恶魔还活着`;
    case "same-role": return `${problem.seats.join(" 号和 ")} 号都是善良玩家，却都说自己是${roleName(problem.role)}`;
    case "outsiders": {
      const { need, seats } = problem;
      return `${need ? `应该有 ${need} 名外来者` : "这一局没有外来者"}，善良玩家里却${seats.length ? `有 ${seats.length} 名（${listSeats(seats)}）` : "一名也没有"}`;
    }
    case "no-virgin": return `提名 ${seat} 号的人立刻被处决，${seat} 号只能是真的贞洁者`;
    case "virgin": return event.hit
      ? `${event.by} 号提名贞洁者就被处决，只能是镇民或间谍`
      : `${named(event.by)}提名${named(seat)}，应该立刻被处决，却无事发生`;
    case "slayer": return `${named(seat)}打中了恶魔 ${event.seat} 号，恶魔却没有死`;
    case "saint": return `${named(seat)}被处决，邪恶阵营应该获胜，游戏却没有结束`;
    case "soldier": return `恶魔杀不死士兵，${named(seat)}却在第 ${event.night} 夜死了`;
    case "guard": return `${named(seat)}第 ${info.night} 夜守护了 ${info.seat} 号，${info.seat} 号却在那一夜死了`;
    default: return `${named(seat)}${whenTold(info, puzzle)}说「${tellInfo(info, world.roles[seat - 1])}」，${then("可是", whyWrong(problem, puzzle, world))}`;
  }
}

/** 哪一夜得知的；只过了一夜的题不用写。 */
export const whenTold = (info, puzzle) => (puzzle.day > 1 ? `第 ${info.night} 夜` : "");

/** 中毒的人和酒鬼错在哪里：他的能力没有起作用，所以只说发生了什么，不说本来应该怎样。 */
export function tellMistake(problem, puzzle, world) {
  const { seat, event, info } = problem;
  switch (problem.kind) {
    case "virgin": return `${roleName(world.roles[event.by - 1])} ${event.by} 号提名 ${seat} 号，却无事发生`;
    case "slayer": return `对恶魔 ${event.seat} 号开枪，恶魔却没有死`;
    case "saint": return "被处决，游戏却没有结束";
    case "soldier": return `第 ${event.night} 夜被恶魔杀死了`;
    case "guard": return `第 ${info.night} 夜守护了 ${info.seat} 号，${info.seat} 号却在那一夜死了`;
    default: return `${whenTold(info, puzzle)}得知「${tellInfo(info, puzzle.claims[seat - 1].role)}」，${then("其实", whyWrong(problem, puzzle, world))}`;
  }
}

function whyWrong({ seat, info }, puzzle, world) {
  const at = (each) => world.roles[each - 1];
  const seats = puzzle.claims.map((_, index) => index + 1);
  if (info.type === "pair") return "两个都不是";
  if (info.type === "role") return `${info.seat} 号是${roleName(at(info.seat))}`;
  if (info.type === "none") return `${listSeats(seats.filter((each) => ROLES[at(each)].type === "outsider"))}是外来者`;
  if (info.type === "demon") {
    if (info.seats.includes(world.demon)) return `${world.demon} 号就是恶魔`;
    if (!info.yes) return `${listOr(world.herrings)}是红鲱鱼`;
    return seat === world.drunk ? "两个都不是恶魔" : "两个都不是恶魔，也都不是红鲱鱼";
  }
  if (puzzle.claims[seat - 1].role === "chef") {
    const [least, most] = evilPairs(world.roles);
    if (info.value < least) return "恶魔和爪牙坐在一起";
    return most ? `最多只有 ${most} 对` : "恶魔和爪牙没有坐在一起";
  }
  const timeline = readTimeline(puzzle);
  const around = livingNeighbours(timeline, seat, info.night).sort((a, b) => a - b);
  const [, most] = evilNeighbours(timeline, world.roles, seat, info.night);
  if (info.value > most) return most ? `最多只有 ${most} 个` : `${listSeats(around)}都是善良玩家`;
  const evil = around.filter((each) => isEvilRole(at(each)));
  return `${listSeats(evil)}${evil.length > 1 ? "都" : ""}是邪恶玩家`;
}

// 题库里一行是一道题。例如
//   72pw E1021 S I112p F123-245+ M24 b W135C / s214 x15 d23
// 7 人，过了 2 个夜晚，爪牙是投毒者（p）或红唇女郎（w）；然后是 1 号到 7 号说的话，斜杠后面是公开发生的事。
//
// 说的话：一个字母是自称的角色（puzzle-roles.js 的 code），后面是一段段定长的信息，每段第一位是第几夜：
//   洗衣妇 / 图书管理员 / 调查员   135I  3、5 号里有一个是 I；100- 没有外来者在场
//   厨师 / 共情者                  11    第 1 夜得知 1
//   占卜师                         123+  第 1 夜查 2、3 号，有恶魔；- 没有
//   送葬者 / 守鸦人                24x   第 2 夜得知 4 号是 x
//   僧侣                           24    第 2 夜守护 4 号
// 事情（按时间）：
//   x15 第 1 天处决 5 号；d23 第 2 夜 3 号死亡；
//   v124+ 第 1 天 2 号提名自称贞洁者的 4 号并立刻被处决，- 是无事发生；
//   s214 第 2 天自称猎手的 1 号对 4 号开枪，没有人死
//
// 解出来的样子见 puzzle-solver.js 开头。

import { ROLES } from "./puzzle-roles.js";

const KEY_BY_CODE = new Map(Object.entries(ROLES).map(([key, { code }]) => [code, key]));
const roleOf = (code) => {
  const key = KEY_BY_CODE.get(code);
  if (!key) throw new Error(`题库里有不认识的角色：${code}`);
  return key;
};

const PAIR = {
  length: 4,
  read: ([night, a, b, code]) => (code === "-"
    ? { type: "none", night: +night }
    : { type: "pair", night: +night, seats: [+a, +b], role: roleOf(code) }),
  write: (info) => (info.type === "none" ? `${info.night}00-` : `${info.night}${info.seats.join("")}${ROLES[info.role].code}`),
};
const COUNT = {
  length: 2,
  read: ([night, value]) => ({ type: "count", night: +night, value: +value }),
  write: (info) => `${info.night}${info.value}`,
};
const DEMON = {
  length: 4,
  read: ([night, a, b, sign]) => ({ type: "demon", night: +night, seats: [+a, +b], yes: sign === "+" }),
  write: (info) => `${info.night}${info.seats.join("")}${info.yes ? "+" : "-"}`,
};
const ROLE = {
  length: 3,
  read: ([night, seat, code]) => ({ type: "role", night: +night, seat: +seat, role: roleOf(code) }),
  write: (info) => `${info.night}${info.seat}${ROLES[info.role].code}`,
};
const GUARD = {
  length: 2,
  read: ([night, seat]) => ({ type: "guard", night: +night, seat: +seat }),
  write: (info) => `${info.night}${info.seat}`,
};
const INFO = {
  washerwoman: PAIR, librarian: PAIR, investigator: PAIR,
  chef: COUNT, empath: COUNT, "fortune-teller": DEMON,
  undertaker: ROLE, ravenkeeper: ROLE, monk: GUARD,
};

const EVENTS = {
  x: ([day, seat]) => ({ type: "execution", day: +day, seat: +seat }),
  d: ([night, seat]) => ({ type: "death", night: +night, seat: +seat }),
  v: ([day, by, seat, sign]) => ({ type: "virgin", day: +day, by: +by, seat: +seat, hit: sign === "+" }),
  s: ([day, by, seat]) => ({ type: "slayer", day: +day, by: +by, seat: +seat }),
};
const EVENT_TEXT = {
  execution: ({ day, seat }) => `x${day}${seat}`,
  death: ({ night, seat }) => `d${night}${seat}`,
  virgin: ({ day, by, seat, hit }) => `v${day}${by}${seat}${hit ? "+" : "-"}`,
  slayer: ({ day, by, seat }) => `s${day}${by}${seat}`,
};

function readClaim(text) {
  const role = roleOf(text[0]);
  const rest = text.slice(1);
  if (!rest) return { role, info: [] };
  const { length, read } = INFO[role];
  const info = [];
  for (let start = 0; start < rest.length; start += length) info.push(read([...rest.slice(start, start + length)]));
  return { role, info };
}

/** 题库里的一行 → 题目。 */
export function readPuzzle(line) {
  const [told, happened = ""] = line.split(" / ");
  const [head, ...claims] = told.split(" ");
  return {
    size: +head[0],
    day: +head[1],
    minions: [...head.slice(2)].map(roleOf),
    claims: claims.map(readClaim),
    events: happened.split(" ").filter(Boolean).map((text) => EVENTS[text[0]]([...text.slice(1)])),
  };
}

/** 题目 → 题库里的一行。 */
export function writePuzzle({ size, day, minions, claims, events }) {
  const told = claims.map(({ role, info }) => ROLES[role].code + info.map((each) => INFO[role].write(each)).join(""));
  const happened = events.map((event) => EVENT_TEXT[event.type](event));
  return [
    `${size}${day}${minions.map((role) => ROLES[role].code).join("")}`,
    ...told,
    ...(happened.length ? ["/", ...happened] : []),
  ].join(" ");
}

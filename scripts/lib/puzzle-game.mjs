// 每日推理的一道题写成笔记页的对局记录，用来考世界线推理（scripts/audit-deduction-puzzles.mjs）。
// 只写玩家看得到的：每个人自称的角色和得到的信息、公开发生的事。真相不在里面。
// 角色范围用自定义板子写明：爪牙只有题目列出的那几个。

import { ROLES } from "../../frontend/scripts/puzzle/puzzle-roles.js";

const nameOf = (role) => ROLES[role].name;
const seatFields = ([seat1, seat2]) => ({ seat1: String(seat1), seat2: String(seat2) });
const yesNo = (value) => (value ? "yes" : "no");
const toRow = (phaseType, phaseNumber, target, result) => ({
  phaseType,
  phaseNumber,
  targetEntries: [target],
  resultEntries: [result],
});

// 题目里的一条信息，填进这个角色在笔记页的表格是什么样。
const INFO_ROWS = {
  pair: ({ seats, role }) => [{}, { ...seatFields(seats), role: nameOf(role) }],
  none: () => [{}, { no_outsider: "yes" }],
  count: ({ value }) => [{}, { count: String(value) }],
  demon: ({ seats, yes }) => [seatFields(seats), { has_demon: yesNo(yes) }],
  // 送葬者的表格里没有座位：那一夜说的就是前一天被处决的人。
  role: ({ seat, role }, claimed) => [claimed === "undertaker" ? {} : { seat: String(seat) }, { role: nameOf(role) }],
  guard: ({ seat }) => [{ seat: String(seat) }, {}],
};

/** puzzle 是 readPuzzle 的结果。返回的对局可以直接交给 analyzeWorlds。 */
export function puzzleToGame(puzzle) {
  const players = puzzle.claims.map(({ role, info }, index) => ({
    id: `p${index + 1}`,
    seat: index + 1,
    claim: nameOf(role),
    status: "alive",
    alignment: "unknown",
    condition: "unknown",
    roleInfo: { version: 3, records: info.map((each) => toRow("night", each.night, ...INFO_ROWS[each.type](each, role))) },
  }));
  const days = Array.from({ length: puzzle.day }, (_, index) => ({ dayNumber: index + 1, nominations: [], executionOverride: "none" }));
  const playerAt = (seat) => players[seat - 1];
  const useAbility = (seat, day, target, result) => playerAt(seat).roleInfo.records.push(toRow("day", day, target, result));
  const execute = (seat, day) => {
    Object.assign(playerAt(seat), { status: "executed", death: { phaseType: "day", phaseNumber: day, cause: "execution" } });
    days[day - 1].executionOverride = String(seat);
  };
  // 最后一天还没过完：没有人被处决不等于这一天没有处决。
  days.at(-1).executionOverride = "";

  for (const event of puzzle.events) {
    if (event.type === "execution") execute(event.seat, event.day);
    if (event.type === "death") {
      Object.assign(playerAt(event.seat), { status: "night-dead", death: { phaseType: "night", phaseNumber: event.night, cause: "night" } });
    }
    if (event.type === "virgin") {
      days[event.day - 1].nominations.push({ nominatorSeat: String(event.by), nomineeSeat: String(event.seat), voterSeats: [] });
      useAbility(event.seat, event.day, { nominator: String(event.by) }, { triggered: yesNo(event.hit) });
      if (event.hit) execute(event.by, event.day);
    }
    if (event.type === "slayer") useAbility(event.by, event.day, { seat: String(event.seat) }, { hit_demon: "no" });
  }

  return {
    mode: "player",
    playerCount: puzzle.size,
    scriptMode: "custom",
    customRoleIds: Object.entries(ROLES)
      .filter(([role, { type }]) => type !== "minion" || puzzle.minions.includes(role))
      .map(([, { id }]) => id),
    timeline: [],
    dayRecords: days,
    players,
  };
}

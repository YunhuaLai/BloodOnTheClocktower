// The heaviest kind of game the notes page can send: 15 players with four nights of contradicting
// information and many deaths, plus travellers. About 13,000 worlds.
const CLAIMS = ["洗衣妇", "厨师", "共情者", "占卜师", "调查员", "图书管理员", "僧侣", "守鸦人", "贞洁者", "猎手", "士兵",
  "镇长", "掘墓人", "隐士", "酒鬼"];

const night = (phaseNumber, target, result) => (
  { phaseType: "night", phaseNumber, targetEntries: [target], resultEntries: [result] });

const RECORDS = {
  洗衣妇: [night(1, {}, { seat1: "3", seat2: "5", role: "共情者" })],
  厨师: [night(1, {}, { count: "1" })],
  共情者: ["1", "0", "2", "1"].map((count, index) => night(index + 1, {}, { count })),
  占卜师: [["6", "7", "yes"], ["8", "9", "yes"], ["1", "2", "yes"], ["10", "11", "no"]].map(
    ([seat1, seat2, answer], index) => night(index + 1, { seat1, seat2 }, { has_demon: answer })),
  调查员: [night(1, {}, { seat1: "9", seat2: "10", role: "投毒者" })],
  图书管理员: [night(1, {}, { seat1: "14", seat2: "12", role: "隐士" })],
};

module.exports = function largeGame({ travellers = 5, deaths = 14 } = {}) {
  const base = { status: "alive", alignment: "unknown", condition: "unknown" };
  const players = CLAIMS.map((claim, index) => {
    const seat = index + 1;
    const diedOn = seat - (CLAIMS.length - deaths) + 1;
    return {
      ...base,
      id: `p${seat}`,
      seat,
      claim,
      ...(RECORDS[claim] ? { roleInfo: { version: 3, records: RECORDS[claim] } } : {}),
      ...(diedOn > 1 ? { status: "night-dead", death: { phaseType: "night", phaseNumber: diedOn, cause: "night" } } : {}),
    };
  });
  for (let index = 0; index < travellers; index += 1) {
    const seat = CLAIMS.length + 1 + index;
    players.push({ ...base, id: `p${seat}`, seat, claim: "", isTraveller: true, seatType: "traveller" });
  }
  return { mode: "player", scriptId: "s001", scriptMode: "script", playerCount: 15, timeline: [], dayRecords: [], players };
};

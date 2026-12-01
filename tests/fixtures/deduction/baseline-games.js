// Hand-built benchmark games for backend/deduction (暗流涌动 roles only).
// Each game is rule-consistent from the storyteller's grimoire: `truth` is what the
// storyteller knows, `game` is only what the players recorded on the notes page.
//
// truth.demonSeat / truth.minionSeats describe the world the analysis should rank
// (for a starpass this is the *current* demon and the remaining evil seats).
// expect.maxRank: the truth world should rank at least this high (1 = first).
// expect.unique: no other world may share the truth world's cost.
// expect.chargeOncePerSource: seat whose wrong answers all come from one cause (poison),
//   so the truth world should charge that seat's failures as a single assumption.
// expect.duplicateClaimPenalty: worlds where every claimant of the same role is good
//   should carry an explicit assumption about the duplicate claim.
// todo: set when the current engine cannot meet `expect`; the reason says why, and
//   `current` records what the engine did when the fixture was written.
// floor: a weaker guard the current engine already meets for a todo game, so a rewrite
//   cannot silently make it worse.

function player(seat, claim, extra = {}) {
  return {
    id: `p${seat}`,
    seat,
    claim,
    status: "alive",
    alignment: "unknown",
    condition: "unknown",
    ...extra,
  };
}

function night(phaseNumber, target, result) {
  return { phaseType: "night", phaseNumber, targetEntries: [target], resultEntries: [result] };
}

function info(...records) {
  return { version: 3, records };
}

function game(playerCount, players, extra = {}) {
  return { mode: "player", playerCount, timeline: [], dayRecords: [], players, ...extra };
}

const nightDeath = (phaseNumber) => ({
  status: "night-dead",
  death: { phaseType: "night", phaseNumber, cause: "night" },
});

module.exports = [
  {
    id: "clean-7",
    title: "7 人干净局：信息全真，唯一锁定",
    truth: { demonSeat: 4, minionSeats: [6], roles: { 4: "小恶魔", 6: "红唇女郎" } },
    expect: { maxRank: 1, unique: true },
    game: game(7, [
      player(1, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "3", seat2: "5", role: "共情者" })) }),
      player(2, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(3, "共情者", { roleInfo: info(night(1, {}, { count: "1" })) }),
      player(4, "士兵"),
      player(5, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "4", seat2: "1" }, { has_demon: "yes" }),
          night(2, { seat1: "6", seat2: "7" }, { has_demon: "no" }),
          night(3, { seat1: "2", seat2: "3" }, { has_demon: "no" }),
        ),
      }),
      player(6, "镇长"),
      player(7, "调查员", { roleInfo: info(night(1, {}, { seat1: "6", seat2: "2", role: "红唇女郎" })) }),
    ]),
  },
  {
    id: "clean-10",
    title: "10 人干净局：信息全真，守鸦人夜死后验人",
    truth: { demonSeat: 8, minionSeats: [3, 10], roles: { 3: "投毒者", 8: "小恶魔", 10: "红唇女郎" } },
    expect: { maxRank: 1, unique: true },
    game: game(10, [
      player(1, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "7", role: "共情者" })) }),
      player(2, "调查员", { roleInfo: info(night(1, {}, { seat1: "10", seat2: "4", role: "红唇女郎" })) }),
      player(3, "僧侣"),
      player(4, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(5, "共情者", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(6, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "8", seat2: "1" }, { has_demon: "yes" }),
          night(2, { seat1: "3", seat2: "9" }, { has_demon: "no" }),
          night(3, { seat1: "2", seat2: "7" }, { has_demon: "no" }),
        ),
      }),
      player(7, "士兵"),
      player(8, "贞洁者"),
      player(9, "守鸦人", { ...nightDeath(2), roleInfo: info(night(2, { seat: "3" }, { role: "投毒者" })) }),
      player(10, "猎手"),
    ]),
  },
  {
    id: "evil-false-info",
    title: "邪恶假报：红唇女郎假冒送葬者，诬陷被处决的 7 号是小恶魔",
    // Same grimoire as clean-10, plus a day-1 execution of 7 (a good 士兵).
    truth: { demonSeat: 8, minionSeats: [3, 10], roles: { 3: "投毒者", 8: "小恶魔", 10: "红唇女郎" } },
    expect: { maxRank: 1, unique: true },
    game: game(
      10,
      [
        player(1, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "7", role: "共情者" })) }),
        player(2, "调查员", { roleInfo: info(night(1, {}, { seat1: "10", seat2: "4", role: "红唇女郎" })) }),
        player(3, "僧侣"),
        player(4, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
        player(5, "共情者", { roleInfo: info(night(1, {}, { count: "0" })) }),
        player(6, "占卜师", {
          roleInfo: info(
            night(1, { seat1: "8", seat2: "1" }, { has_demon: "yes" }),
            night(2, { seat1: "3", seat2: "9" }, { has_demon: "no" }),
            night(3, { seat1: "2", seat2: "4" }, { has_demon: "no" }),
          ),
        }),
        player(7, "士兵", { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } }),
        player(8, "贞洁者"),
        player(9, "守鸦人", { ...nightDeath(2), roleInfo: info(night(2, { seat: "3" }, { role: "投毒者" })) }),
        // Lie: 7 was a good 士兵.
        player(10, "送葬者", { roleInfo: info(night(2, {}, { role: "小恶魔" })) }),
      ],
      { dayRecords: [{ dayNumber: 1, nominations: [], executionOverride: "7" }] },
    ),
  },
  {
    id: "poisoned-repeat",
    title: "好人每晚中毒：占卜师连报 3 条错误信息（都指向 2 号）",
    truth: { demonSeat: 6, minionSeats: [3], roles: { 3: "投毒者", 6: "小恶魔" }, poisoned: [4] },
    // With 3 wrong answers that agree with each other, the honest-FT worlds need two
    // other good players to be wrong; the truth needs only "4 was poisoned".
    expect: { maxRank: 3, unique: false, chargeOncePerSource: 4 },
    todo: "每条错误信息单独按醉/毒计费（explainers.js），同一中毒源的 3 条错误被罚 3 次",
    current: "真相未进前 20（最优 24）",
    game: game(8, [
      player(1, "共情者", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(2, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(3, "士兵"),
      // Poisoned every night: all three answers are wrong.
      player(4, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "2", seat2: "1" }, { has_demon: "yes" }),
          night(2, { seat1: "2", seat2: "5" }, { has_demon: "yes" }),
          night(3, { seat1: "6", seat2: "7" }, { has_demon: "no" }),
        ),
      }),
      player(5, "守鸦人", { ...nightDeath(2), roleInfo: info(night(2, { seat: "2" }, { role: "厨师" })) }),
      player(6, "镇长"),
      player(7, "调查员", { roleInfo: info(night(1, {}, { seat1: "3", seat2: "8", role: "投毒者" })) }),
      player(8, "管家"),
    ]),
  },
  {
    id: "imp-starpass",
    title: "小恶魔传位：3 号自刀，6 号红唇女郎变成恶魔",
    truth: {
      demonSeat: 6,
      minionSeats: [3],
      note: "3 号是已死的原恶魔；当前模型只能把他算作爪牙位",
      roles: { 3: "小恶魔（已传位）", 6: "红唇女郎→小恶魔" },
    },
    expect: { maxRank: 1, unique: true },
    todo: "世界只有一个恶魔座位、没有时间维度，无法表示传位；首夜对 3 号的占卜和对 6 号的调查都被当成错误",
    current: "真相第 12，与 6 个世界并列（代价 40，最优 24）",
    floor: null,
    game: game(8, [
      player(1, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "3", seat2: "5" }, { has_demon: "yes" }),
          // The imp acts before the fortune teller, so 6 is already the demon on night 2.
          night(2, { seat1: "6", seat2: "8" }, { has_demon: "yes" }),
          night(3, { seat1: "2", seat2: "7" }, { has_demon: "no" }),
        ),
      }),
      player(2, "调查员", { roleInfo: info(night(1, {}, { seat1: "6", seat2: "4", role: "红唇女郎" })) }),
      player(3, "士兵", nightDeath(2)),
      player(4, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(5, "管家"),
      player(6, "僧侣"),
      player(7, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "8", role: "送葬者" })) }),
      player(8, "送葬者"),
    ]),
  },
  {
    id: "baron-outsiders",
    title: "男爵局：8 人 3 外来者，男爵假冒僧侣",
    truth: { demonSeat: 6, minionSeats: [3], roles: { 3: "男爵", 6: "小恶魔" } },
    // 2/4/8 all claim outsiders: 3 outsiders in an 8-player game needs a Baron.
    // If 8 (a claimed outsider) were the Baron there would be only 2 outsiders.
    expect: { maxRank: 1, unique: true },
    todo: "只用标准配置表（setup.js），不看外来者声明数量，无法用男爵 +2 外来者排除 8 号是爪牙",
    current: "真相与 6|8 并列第 1（代价 8）",
    floor: { maxRank: 1, unique: false },
    game: game(8, [
      player(1, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "7", role: "占卜师" })) }),
      player(2, "陌客"),
      player(3, "僧侣"),
      player(4, "圣徒"),
      player(5, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "6", seat2: "1" }, { has_demon: "yes" }),
          night(2, { seat1: "1", seat2: "4" }, { has_demon: "no" }),
          night(3, { seat1: "2", seat2: "8" }, { has_demon: "no" }),
        ),
      }),
      player(6, "士兵"),
      player(7, "调查员", { roleInfo: info(night(1, {}, { seat1: "3", seat2: "8", role: "男爵" })) }),
      player(8, "管家"),
    ]),
  },
  {
    id: "spy-recluse-registration",
    title: "错误登记：陌客登记为恶魔/爪牙/邪恶",
    truth: { demonSeat: 8, minionSeats: [5], roles: { 2: "陌客", 5: "间谍", 8: "小恶魔" } },
    // Ideal is still top 3: registration makes 2 look evil to every info role.
    expect: { maxRank: 3, unique: false },
    todo: "没有间谍/陌客错误登记模型，陌客被看作恶魔/爪牙/邪恶的三条信息都按醉/毒计费",
    current: "真相未进前 20（最优 24）",
    floor: null,
    game: game(8, [
      player(1, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "2", seat2: "7" }, { has_demon: "yes" }), // recluse registers as demon
          night(2, { seat1: "8", seat2: "3" }, { has_demon: "yes" }),
          night(3, { seat1: "4", seat2: "6" }, { has_demon: "no" }),
        ),
      }),
      player(2, "陌客"),
      player(3, "共情者", { roleInfo: info(night(1, {}, { count: "1" })) }), // recluse registers evil
      player(4, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(5, "僧侣"),
      player(6, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "7", role: "送葬者" })) }), // spy registers as 送葬者
      player(7, "调查员", { roleInfo: info(night(1, {}, { seat1: "2", seat2: "6", role: "投毒者" })) }), // recluse registers as minion
      player(8, "士兵"),
    ]),
  },
  {
    id: "empath-neighbor-dies-later",
    title: "共情者首夜报 1，邻座 4 号次夜死亡",
    truth: { demonSeat: 5, minionSeats: [2], roles: { 2: "投毒者", 5: "小恶魔" } },
    expect: { maxRank: 1, unique: true },
    game: game(7, [
      player(1, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "6", seat2: "7", role: "占卜师" })) }),
      player(2, "士兵"),
      // Night 1 neighbours were 2 (evil) and 4 (good): count 1 is true.
      player(3, "共情者", { roleInfo: info(night(1, {}, { count: "1" })) }),
      player(4, "厨师", { ...nightDeath(2), roleInfo: info(night(1, {}, { count: "0" })) }),
      player(5, "僧侣"),
      player(6, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "5", seat2: "1" }, { has_demon: "yes" }),
          night(2, { seat1: "2", seat2: "7" }, { has_demon: "no" }),
          // Rules out 1 as the demon: without it, demon 1 + minion 4 fits every record too.
          night(3, { seat1: "1", seat2: "3" }, { has_demon: "no" }),
        ),
      }),
      player(7, "镇长"),
    ]),
  },
  {
    id: "duplicate-claim",
    title: "重复声明：恶魔与真占卜师同报占卜师",
    truth: { demonSeat: 3, minionSeats: [5], roles: { 3: "小恶魔", 5: "红唇女郎", 6: "占卜师" } },
    expect: { maxRank: 1, unique: true, duplicateClaimPenalty: true },
    duplicateClaim: { role: "占卜师", seats: [3, 6] },
    duplicateTodo: "没有处理重复声明：两名占卜师声明者都是好人的世界不额外计任何假设",
    game: game(7, [
      player(1, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(2, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "6", seat2: "3", role: "占卜师" })) }),
      // Fake fortune teller: frames 6.
      player(3, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "6", seat2: "7" }, { has_demon: "yes" }),
          night(2, { seat1: "4", seat2: "5" }, { has_demon: "no" }),
        ),
      }),
      player(4, "共情者", { roleInfo: info(night(1, {}, { count: "2" })) }),
      player(5, "士兵"),
      player(6, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "3", seat2: "7" }, { has_demon: "yes" }),
          night(2, { seat1: "1", seat2: "2" }, { has_demon: "no" }),
        ),
      }),
      player(7, "调查员", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "1", role: "红唇女郎" })) }),
    ]),
  },
];

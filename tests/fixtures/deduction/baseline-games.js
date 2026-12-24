// Hand-built benchmark games for the deduction core (frontend/scripts/deduction).
// Games without a scriptId use 暗流涌动 roles; the others name their script (s001/s002/s003) or list
// customRoleIds, and those roles are the role pool.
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
// expect.overall: rank the truth over every world instead of the 20 shown ones. For games with so
//   little information that dozens of worlds tie for the best cost.
// expect.lessEvil: [seat, otherSeat] pairs: the first seat's evil share must not exceed the second's.
// expect.moreDemon: [seat, otherSeat] pairs: the first seat's demon share must exceed the second's.
// expect.hypotheses / expect.noHypotheses: hypothesis types the truth world must / must not use.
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

function day(phaseNumber, target, result) {
  return { phaseType: "day", phaseNumber, targetEntries: [target], resultEntries: [result] };
}

function info(...records) {
  return { version: 3, records };
}

function game(playerCount, players, extra = {}) {
  return { mode: "player", playerCount, timeline: [], dayRecords: [], players, ...extra };
}

// Travellers sit after the residents. Their character is public and their alignment is not, unless the
// user marked it. truth.travellers says what they were.
function traveller(seat, claim, extra = {}) {
  return player(seat, claim, { isTraveller: true, seatType: "traveller", ...extra });
}

const nightDeath = (phaseNumber) => ({
  status: "night-dead",
  death: { phaseType: "night", phaseNumber, cause: "night" },
});
const executed = (phaseNumber) => ({
  status: "executed",
  death: { phaseType: "day", phaseNumber, cause: "execution" },
});
const executions = (...seats) =>
  seats.map((seat, index) => ({ dayNumber: index + 1, nominations: [], executionOverride: String(seat) }));

// A custom script with the 普卡 as its only source of poison. 士兵 厨师 共情者 送葬者 钟表匠 神谕者 贤者 /
// 管家 圣徒 / 魔鬼代言人 刺客 / 普卡 沙巴洛斯 珀.
const PUKKA_SCRIPT = [
  "r011", "r004", "r005", "r007", "r048", "r056", "r063",
  "r013", "r014",
  "r041", "r042",
  "r045", "r046", "r047",
];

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
  {
    id: "bmr-gambler-wrong-guess",
    title: "黯月初升 7 人：赌徒猜错 3 号的身份，3 号其实是善良水手",
    truth: { demonSeat: 6, minionSeats: [7], roles: { 1: "赌徒", 3: "水手", 6: "珀", 7: "刺客" } },
    // The only record: "3 is not the 祖母". It says nothing about 3's team, so the truth ties for
    // first and 3 looks no more evil than 4, about whom nothing was learnt.
    expect: { maxRank: 1, unique: false, overall: true, lessEvil: [[3, 4]], noHypotheses: ["possible_poison"] },
    game: game(
      7,
      [
        player(1, "赌徒", {
          ...nightDeath(2),
          roleInfo: info(night(2, { seat: "3", role: "祖母" }, { correct: "no" })),
        }),
        player(2, "祖母"),
        player(3, "水手"),
        player(4, "侍臣"),
        player(5, "旅店老板"),
        player(6, "驱魔人"),
        player(7, "教授"),
      ],
      { scriptId: "s002", scriptMode: "script" },
    ),
  },
  {
    id: "bmr-gambler-12",
    title: "黯月初升 12 人：赌徒两次猜对、一次猜错，祖母验出善良玩家",
    truth: {
      demonSeat: 9,
      minionSeats: [4, 11],
      roles: { 1: "赌徒", 2: "祖母", 4: "魔鬼代言人", 6: "弄臣", 7: "茶艺师", 9: "沙巴洛斯", 11: "刺客" },
    },
    expect: { maxRank: 1, unique: false, overall: true, lessEvil: [[6, 5], [7, 5], [8, 4]], noHypotheses: ["possible_poison"] },
    game: game(
      12,
      [
        player(1, "赌徒", {
          ...nightDeath(4),
          roleInfo: info(
            night(2, { seat: "7", role: "茶艺师" }, { correct: "yes" }),
            night(3, { seat: "2", role: "祖母" }, { correct: "yes" }),
            // Wrong: 6 is the 弄臣. The gambler dies for it.
            night(4, { seat: "6", role: "和平主义者" }, { correct: "no" }),
          ),
        }),
        player(2, "祖母", { roleInfo: info(night(1, {}, { seat: "8", role: "水手" })) }),
        player(3, "修补匠"),
        player(4, "造谣者"),
        player(5, "旅店老板"),
        player(6, "弄臣"),
        player(7, "茶艺师"),
        player(8, "水手"),
        player(9, "驱魔人"),
        player(10, "月之子"),
        player(11, "教授"),
        player(12, "吟游诗人"),
      ],
      { scriptId: "s002", scriptMode: "script" },
    ),
  },
  {
    id: "snv-juggler",
    title: "梦殒春宵 7 人：杂耍艺人猜两人中一人，猜错的 3 号是善良女裁缝",
    truth: { demonSeat: 6, minionSeats: [7], roles: { 1: "杂耍艺人", 2: "钟表匠", 3: "女裁缝", 6: "诺-达鲺", 7: "女巫" } },
    expect: { maxRank: 1, unique: false, overall: true, noHypotheses: ["global_info_rule", "possible_poison"] },
    game: game(
      7,
      [
        player(1, "杂耍艺人", {
          roleInfo: info({
            phaseType: "night",
            phaseNumber: 2,
            targetEntries: [
              { seat: "2", role: "钟表匠" },
              { seat: "3", role: "卖花女孩" },
            ],
            resultEntries: [{ correct_count: "1" }],
          }),
        }),
        player(2, "钟表匠"),
        player(3, "女裁缝"),
        player(4, "贤者"),
        player(5, "神谕者"),
        player(6, "筑梦师"),
        player(7, "城镇公告员"),
      ],
      { scriptId: "s003", scriptMode: "script" },
    ),
  },
  {
    id: "snv-one-poisoned-source",
    title: "梦殒春宵 9 人：诺-达鲺让神谕者中毒，其他镇民信息都是真的",
    truth: { demonSeat: 6, minionSeats: [3], roles: { 3: "女巫", 6: "诺-达鲺", 7: "神谕者" }, poisoned: [5, 7] },
    // Three townsfolk learnt true things, so the demon cannot be the 涡流: 7 alone was wrong.
    expect: { maxRank: 1, unique: false, hypotheses: ["poisoned"], noHypotheses: ["possible_poison", "global_info_rule"] },
    game: game(
      9,
      [
        player(1, "钟表匠", { roleInfo: info(night(1, {}, { distance: "3" })) }),
        player(2, "女裁缝", { roleInfo: info(night(1, { seat1: "6", seat2: "8" }, { same_team: "no" })) }),
        player(3, "艺术家"),
        player(4, "呆瓜", nightDeath(2)),
        player(5, "舞蛇人"),
        player(6, "博学者"),
        // Poisoned by its neighbour, the demon at 6: the dead 4 is good.
        player(7, "神谕者", { roleInfo: info(night(2, {}, { count: "1" })) }),
        player(8, "筑梦师", {
          roleInfo: info(
            night(1, { seat: "3" }, { good_role: "艺术家", evil_role: "女巫" }),
            night(2, { seat: "1" }, { good_role: "钟表匠", evil_role: "方古" }),
          ),
        }),
        player(9, "心上人"),
      ],
      { scriptId: "s003", scriptMode: "script" },
    ),
  },
  {
    id: "snv-vortox",
    title: "梦殒春宵 9 人：恶魔就是涡流，四名镇民的信息全错",
    truth: { demonSeat: 6, minionSeats: [7], roles: { 6: "涡流", 7: "洗脑师" } },
    expect: { maxRank: 3, unique: false, hypotheses: ["global_info_rule"] },
    game: game(
      9,
      [
        player(1, "钟表匠", { roleInfo: info(night(1, {}, { distance: "3" })) }), // 1
        player(2, "女裁缝", { roleInfo: info(night(1, { seat1: "1", seat2: "8" }, { same_team: "no" })) }), // both good
        player(3, "贤者"),
        player(4, "神谕者", { roleInfo: info(night(2, {}, { count: "1" })) }), // 9 is good
        player(5, "筑梦师", { roleInfo: info(night(2, { seat: "6" }, { good_role: "博学者", evil_role: "女巫" })) }), // 6 is the 涡流
        player(6, "博学者"),
        player(7, "艺术家"),
        player(8, "呆瓜"),
        player(9, "心上人", nightDeath(2)),
      ],
      { scriptId: "s003", scriptMode: "script" },
    ),
  },
  {
    id: "vortox-ability-effects",
    title: "自制剧本 7 人：恶魔是涡流，猎手和赌徒的结果是能力效果，不必为假",
    truth: { demonSeat: 6, minionSeats: [7], roles: { 6: "涡流", 7: "投毒者" } },
    // No information here is true, so a few worlds without a Vortox are cheaper than the truth.
    expect: { maxRank: 5, unique: false, overall: true, hypotheses: ["global_info_rule"], noHypotheses: ["unexplained", "poisoned"] },
    game: game(
      7,
      [
        player(1, "猎手", { roleInfo: info(day(1, { seat: "4" }, { hit_demon: "no" })) }), // 4 is good: no death
        player(2, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }), // 1
        player(3, "女裁缝", { roleInfo: info(night(1, { seat1: "1", seat2: "4" }, { same_team: "no" })) }), // both good
        player(4, "赌徒", { roleInfo: info(night(2, { seat: "3", role: "女裁缝" }, { correct: "yes" })) }), // right: survived
        player(5, "共情者", { roleInfo: info(night(1, {}, { count: "0" })) }), // 1
        player(6, "祖母"),
        player(7, "士兵"),
      ],
      { scriptId: "s194", scriptMode: "script" },
    ),
  },
  {
    id: "red-herring-10",
    title: "暗流涌动 10 人：2 号是占卜师的红鲱鱼，连续三夜报「是」",
    truth: { demonSeat: 9, minionSeats: [5, 7], roles: { 1: "占卜师", 2: "厨师（红鲱鱼）", 5: "投毒者", 7: "红唇女郎", 9: "小恶魔" } },
    // From the fortune teller alone "2 is the demon, 9 the red herring" fits just as well; the
    // empath next to 9 tells them apart.
    expect: { maxRank: 1, unique: false, overall: true, moreDemon: [[9, 2]], hypotheses: ["red_herring"], noHypotheses: ["poisoned"] },
    game: game(
      10,
      [
        player(1, "占卜师", {
          roleInfo: info(
            night(1, { seat1: "2", seat2: "3" }, { has_demon: "yes" }),
            night(2, { seat1: "2", seat2: "4" }, { has_demon: "yes" }),
            night(3, { seat1: "2", seat2: "6" }, { has_demon: "yes" }),
            night(4, { seat1: "9", seat2: "8" }, { has_demon: "yes" }),
          ),
        }),
        player(2, "厨师"),
        player(3, "洗衣妇"),
        player(4, "调查员"),
        player(5, "僧侣"),
        player(6, "士兵"),
        player(7, "镇长"),
        player(8, "守鸦人"),
        player(9, "送葬者"),
        player(10, "共情者", { roleInfo: info(night(1, {}, { count: "1" })) }),
      ],
      { scriptId: "s001", scriptMode: "script" },
    ),
  },
  {
    id: "snv-no-dashii-neighbours",
    title: "梦殒春宵 9 人：诺-达鲺让左右最近的两名镇民都中毒（中间隔着一名外来者）",
    truth: { demonSeat: 6, minionSeats: [2], roles: { 2: "洗脑师", 6: "诺-达鲺" }, poisoned: [4, 7] },
    // 5 is an outsider, so the nearest townsfolk of the demon at 6 are 4 and 7: both were wrong, for one
    // reason. With demon 2 and minion 7 only 4 was wrong, but 4 is not next to that demon.
    expect: { maxRank: 1, unique: false, hypotheses: ["poisoned"], noHypotheses: ["possible_poison", "global_info_rule"] },
    game: game(
      9,
      [
        player(1, "卖花女孩", { roleInfo: info(night(2, {}, { voted: "yes" })) }),
        player(2, "艺术家"),
        player(3, "钟表匠", { roleInfo: info(night(1, {}, { distance: "4" })) }),
        // Poisoned: the executed 5 is good.
        player(4, "神谕者", { roleInfo: info(night(2, {}, { count: "1" })) }),
        player(5, "呆瓜", { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } }),
        player(6, "博学者"),
        // Poisoned: 6 is the demon, not a minion; 2 is a minion, not a demon.
        player(7, "筑梦师", {
          roleInfo: info(
            night(1, { seat: "6" }, { good_role: "博学者", evil_role: "女巫" }),
            night(2, { seat: "2" }, { good_role: "艺术家", evil_role: "方古" }),
          ),
        }),
        player(8, "心上人"),
        player(9, "城镇公告员", { roleInfo: info(night(2, {}, { nominated: "yes" })) }),
      ],
      {
        scriptId: "s003",
        scriptMode: "script",
        dayRecords: [
          {
            dayNumber: 1,
            nominations: [
              { id: "d1a", nominatorSeat: "2", nomineeSeat: "7", voterSeats: ["2", "6"] },
              { id: "d1b", nominatorSeat: "7", nomineeSeat: "2", voterSeats: ["3", "9"] },
              { id: "d1c", nominatorSeat: "3", nomineeSeat: "5", voterSeats: ["2", "3", "6", "7", "9"] },
            ],
          },
        ],
      },
    ),
  },
  {
    id: "snv-concealed-sweetheart",
    title: "梦殒春宵 9 人：2 号心上人自称数学家，被处决后神谕者一直醉酒",
    truth: { demonSeat: 6, minionSeats: [3], roles: { 2: "心上人", 3: "女巫", 6: "诺-达鲺" }, drunk: [4], poisoned: [5, 7] },
    // Nobody claims the Sweetheart and nobody left their claim open, but only one of the two outsiders says
    // they are one. The demon's neighbours recorded nothing.
    expect: { maxRank: 3, unique: false, hypotheses: ["poisoned"], noHypotheses: ["possible_poison", "unexplained"] },
    game: game(
      9,
      [
        player(1, "钟表匠", { ...nightDeath(3), roleInfo: info(night(1, {}, { distance: "3" })) }),
        player(2, "数学家", { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } }),
        player(3, "女裁缝"),
        // Drunk since day 1: everybody dead so far is good.
        player(4, "神谕者", { roleInfo: info(night(2, {}, { count: "1" }), night(3, {}, { count: "1" })) }),
        player(5, "艺术家", nightDeath(2)),
        player(6, "贤者"),
        player(7, "博学者"),
        player(8, "呆瓜"),
        player(9, "筑梦师", {
          roleInfo: info(
            night(1, { seat: "3" }, { good_role: "女裁缝", evil_role: "女巫" }),
            night(2, { seat: "1" }, { good_role: "钟表匠", evil_role: "涡流" }),
            night(3, { seat: "6" }, { good_role: "贤者", evil_role: "诺-达鲺" }),
          ),
        }),
      ],
      { scriptId: "s003", scriptMode: "script", dayRecords: [{ dayNumber: 1, nominations: [], executionOverride: "2" }] },
    ),
  },
  {
    id: "pukka-chain",
    title: "自定义剧本 9 人：普卡每夜毒一人，中毒者次夜死亡",
    truth: { demonSeat: 4, minionSeats: [8], roles: { 4: "普卡", 8: "刺客" }, poisoned: [1, 6] },
    // 1 was poisoned on night 1 and died on night 2, 6 on night 2 and died on night 3. A long-lived
    // player who was wrong night after night is no Pukka victim.
    expect: { maxRank: 1, unique: true, hypotheses: ["poisoned"], noHypotheses: ["possible_poison"] },
    game: game(
      9,
      [
        // Poisoned on night 1: 4 and 8 are not adjacent.
        player(1, "厨师", { ...nightDeath(2), roleInfo: info(night(1, {}, { count: "1" })) }),
        player(2, "管家"),
        player(3, "共情者", {
          roleInfo: info(
            night(1, {}, { count: "1" }),
            night(2, {}, { count: "1" }),
            night(3, {}, { count: "1" }),
          ),
        }),
        player(4, "贤者"),
        player(5, "神谕者", { roleInfo: info(night(2, {}, { count: "1" }), night(3, {}, { count: "1" })) }),
        // Poisoned on night 2: 8 was the 刺客.
        player(6, "送葬者", { ...nightDeath(3), roleInfo: info(night(2, {}, { role: "士兵" })) }),
        player(7, "圣徒"),
        player(8, "士兵", { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } }),
        player(9, "钟表匠", { roleInfo: info(night(1, {}, { distance: "4" })) }),
      ],
      {
        scriptMode: "custom",
        customRoleIds: PUKKA_SCRIPT,
        dayRecords: [{ dayNumber: 1, nominations: [], executionOverride: "8" }],
      },
    ),
  },
  {
    id: "traveller-empath",
    title: "8 人加 1 名旅行者：9 号邪恶旅行者坐在共情者旁边，共情者报 1",
    truth: { demonSeat: 5, minionSeats: [3], roles: { 3: "投毒者", 5: "小恶魔" }, travellers: { 9: "evil" } },
    // Skipping the traveller makes 8 the neighbour, and the empath's 1 an accusation of 8 or 2.
    expect: { maxRank: 1, unique: true, noHypotheses: ["poisoned", "drunk"] },
    game: game(8, [
      player(1, "共情者", { roleInfo: info(night(1, {}, { count: "1" }), night(2, {}, { count: "1" })) }),
      player(2, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "1", seat2: "6", role: "共情者" })) }),
      player(3, "僧侣"),
      player(4, "厨师", { roleInfo: info(night(1, {}, { count: "0" })) }),
      player(5, "士兵"),
      player(6, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "5", seat2: "7" }, { has_demon: "yes" }),
          night(2, { seat1: "8", seat2: "2" }, { has_demon: "no" }),
          night(3, { seat1: "7", seat2: "1" }, { has_demon: "no" }),
        ),
      }),
      player(7, "调查员", { roleInfo: info(night(1, {}, { seat1: "3", seat2: "6", role: "投毒者" })) }),
      player(8, "管家"),
      traveller(9, "替罪羊"),
    ]),
  },
  {
    id: "traveller-marked-evil",
    title: "7 人加 2 名旅行者：已标为邪恶的 8 号旅行者紧挨着恶魔，厨师报 1",
    truth: { demonSeat: 7, minionSeats: [4], roles: { 4: "投毒者", 7: "小恶魔" }, travellers: { 8: "evil", 9: "good" } },
    // 7 and 8 are the pair. The traveller marked good keeps 7 and 1 apart.
    expect: { maxRank: 1, unique: true, noHypotheses: ["poisoned", "drunk"] },
    game: game(7, [
      player(1, "厨师", { roleInfo: info(night(1, {}, { count: "1" })) }),
      player(2, "占卜师", {
        roleInfo: info(
          night(1, { seat1: "7", seat2: "5" }, { has_demon: "yes" }),
          night(2, { seat1: "3", seat2: "6" }, { has_demon: "no" }),
          night(3, { seat1: "5", seat2: "6" }, { has_demon: "no" }),
        ),
      }),
      player(3, "共情者", { roleInfo: info(night(1, {}, { count: "1" }), night(2, {}, { count: "1" })) }),
      player(4, "士兵"),
      player(5, "镇长"),
      player(6, "调查员", { roleInfo: info(night(1, {}, { seat1: "4", seat2: "1", role: "投毒者" })) }),
      player(7, "僧侣"),
      traveller(8, "窃贼", { alignment: "evil" }),
      traveller(9, "乞丐", { alignment: "good" }),
    ]),
  },
  {
    id: "traveller-seats-count",
    title: "梦殒春宵 9 人加 2 名旅行者：钟表匠的距离数座位，死去的邪恶旅行者算进神谕者的数字",
    truth: { demonSeat: 9, minionSeats: [2], roles: { 2: "女巫", 9: "方古" }, travellers: { 10: "evil", 11: "unknown" } },
    // From 9 to 2: 10, 11, 1, 2 is four steps, two without the travellers. 10 was exiled on day 1.
    expect: { maxRank: 1, unique: false, noHypotheses: ["poisoned", "possible_poison", "global_info_rule"] },
    game: game(
      9,
      [
        player(1, "女裁缝", { roleInfo: info(night(1, { seat1: "9", seat2: "4" }, { same_team: "no" })) }),
        player(2, "艺术家"),
        player(3, "钟表匠", { roleInfo: info(night(1, {}, { distance: "4" })) }),
        player(4, "神谕者", { roleInfo: info(night(2, {}, { count: "1" }), night(3, {}, { count: "1" })) }),
        player(5, "筑梦师", {
          roleInfo: info(
            night(1, { seat: "2" }, { good_role: "艺术家", evil_role: "女巫" }),
            night(2, { seat: "9" }, { good_role: "数学家", evil_role: "方古" }),
          ),
        }),
        player(6, "呆瓜", nightDeath(2)),
        player(7, "贤者"),
        player(8, "心上人"),
        player(9, "博学者"),
        traveller(10, "怪人", { status: "night-dead", death: { phaseType: "day", phaseNumber: 1, cause: "exile" } }),
        traveller(11, "集骨者"),
      ],
      { scriptId: "s003", scriptMode: "script" },
    ),
  },
  {
    id: "traveller-comes-and-goes",
    title: "7 人加 1 名中途加入的旅行者：第 2 天加入，第 3 天被流放，共情者的邻座跟着变",
    truth: { demonSeat: 7, minionSeats: [4], roles: { 4: "投毒者", 7: "小恶魔" }, travellers: { 8: "good" } },
    // Neighbours of 1: 7 and 2 on nights 1 and 2, the traveller and 2 on night 3, 7 and 2 again on night 4.
    expect: { maxRank: 1, unique: true, noHypotheses: ["poisoned", "drunk"] },
    game: game(7, [
      player(1, "共情者", {
        roleInfo: info(
          night(1, {}, { count: "1" }),
          night(2, {}, { count: "1" }),
          night(3, {}, { count: "0" }),
          night(4, {}, { count: "1" }),
        ),
      }),
      player(2, "镇长"),
      player(3, "厨师", { ...nightDeath(2), roleInfo: info(night(1, {}, { count: "0" })) }),
      player(4, "士兵"),
      player(5, "守鸦人", { ...nightDeath(3), roleInfo: info(night(3, { seat: "4" }, { role: "投毒者" })) }),
      player(6, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "2", seat2: "7", role: "镇长" })) }),
      player(7, "僧侣"),
      traveller(8, "枪手", {
        alignment: "good",
        joinedDay: 2,
        status: "night-dead",
        death: { phaseType: "day", phaseNumber: 3, cause: "exile" },
      }),
    ]),
  },
  {
    id: "no-dashii-hidden-outsider",
    title: "自定义板子 9 人：诺-达鲺旁边的 1 号理发师自称艺术家，中毒的是再往外的 2 号",
    truth: { demonSeat: 8, minionSeats: [4], roles: { 1: "理发师", 4: "女巫", 8: "诺-达鲺" }, poisoned: [2, 7] },
    // 1 is an outsider, so the nearest townsfolk past the demon at 8 is 2, not the 艺术家 that 1 claims to be.
    // No other role here makes anyone drunk or poisoned.
    // 3 as the demon needs no assumption at all: their own answers are the lie.
    expect: { maxRank: 3, unique: true, hypotheses: ["poisoned"], noHypotheses: ["unexplained"] },
    game: game(
      9,
      [
        player(1, "艺术家"),
        // 2 and 7 are poisoned: from 8 to 4 is four steps, and 4 is evil while 3 is not.
        player(2, "钟表匠", { roleInfo: info(night(1, {}, { distance: "1" })) }),
        player(3, "神谕者", { roleInfo: info(night(2, {}, { count: "1" }), night(3, {}, { count: "1" })) }),
        player(4, "数学家", { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } }),
        player(5, "筑梦师", {
          roleInfo: info(
            night(1, { seat: "4" }, { good_role: "数学家", evil_role: "女巫" }),
            night(2, { seat: "8" }, { good_role: "博学者", evil_role: "诺-达鲺" }),
            night(3, { seat: "3" }, { good_role: "神谕者", evil_role: "方古" }),
          ),
        }),
        player(6, "贤者", { ...nightDeath(3), roleInfo: info(night(3, {}, { seat1: "8", seat2: "3" })) }),
        player(7, "女裁缝", { roleInfo: info(night(1, { seat1: "4", seat2: "3" }, { same_team: "yes" })) }),
        player(8, "博学者"),
        player(9, "呆瓜"),
      ],
      {
        scriptMode: "custom",
        // 钟表匠 筑梦师 数学家 神谕者 博学者 女裁缝 艺术家 贤者 / 理发师 呆瓜 / 女巫 / 方古 诺-达鲺.
        customRoleIds: [
          "r048", "r051", "r053", "r056", "r057", "r058", "r060", "r063",
          "r070", "r072", "r074", "r079", "r082",
        ],
      },
    ),
  },
  {
    id: "claims-contradict-information",
    title: "8 人局：洗衣妇、图书管理员说的角色没人自称，间谍被点名",
    truth: { demonSeat: 1, minionSeats: [7], roles: { 1: "小恶魔", 2: "酒鬼", 7: "间谍" } },
    // 7 shows as a 共情者 to the 洗衣妇, and the drunk was told of a 陌客 nobody is. Worlds where a good 5 would
    // have to be that 共情者, or 3 or 4 the 陌客, while claiming something else are no better than this one.
    expect: { maxRank: 1, unique: true, hypotheses: ["drunk", "misregister"], noHypotheses: ["unexplained", "concealed_character"] },
    game: game(
      8,
      [
        player(1, "猎手", { roleInfo: info(day(1, { seat: "7" }, { hit_demon: "no" })) }),
        player(2, "图书管理员", {
          ...executed(2),
          roleInfo: info(night(1, {}, { seat1: "3", seat2: "4", role: "陌客" })),
        }),
        player(3, "守鸦人"),
        player(4, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "5", seat2: "7", role: "共情者" })) }),
        player(5, "调查员", { roleInfo: info(night(1, {}, { seat1: "1", seat2: "7", role: "间谍" })) }),
        player(6, "镇长", executed(1)),
        player(7, "圣徒"),
        player(8, "猎手", nightDeath(2)),
      ],
      { dayRecords: executions(6, 2) },
    ),
  },
  {
    id: "two-minions-one-named",
    title: "11 人局：两个爪牙，调查员点名间谍",
    truth: { demonSeat: 9, minionSeats: [8, 10], roles: { 8: "红唇女郎", 9: "小恶魔", 10: "间谍" } },
    // 10 is the 间谍: he shows as a 陌客 to 4 and as good to 11 on the first night.
    expect: { maxRank: 1, unique: true, noHypotheses: ["unexplained", "concealed_character"] },
    game: game(
      11,
      [
        player(1, "士兵", executed(1)),
        player(2, "调查员", { ...nightDeath(4), roleInfo: info(night(1, {}, { seat1: "4", seat2: "10", role: "间谍" })) }),
        player(3, "圣徒", nightDeath(3)),
        player(4, "图书管理员", { ...executed(3), roleInfo: info(night(1, {}, { seat1: "9", seat2: "10", role: "陌客" })) }),
        player(5, "守鸦人", { ...nightDeath(2), roleInfo: info(night(2, { seat: "3" }, { role: "圣徒" })) }),
        player(6, "镇长", executed(2)),
        player(7, "厨师", { roleInfo: info(night(1, {}, { count: "2" })) }),
        player(8, "图书管理员", { ...executed(4), roleInfo: info(night(1, {}, { seat1: "5", seat2: "10", role: "圣徒" })) }),
        player(9, "洗衣妇", { roleInfo: info(night(1, {}, { seat1: "1", seat2: "11", role: "调查员" })) }),
        player(10, "图书管理员"),
        player(11, "共情者", {
          roleInfo: info(
            night(1, {}, { count: "0" }),
            night(2, {}, { count: "1" }),
            night(3, {}, { count: "1" }),
            night(4, {}, { count: "1" }),
          ),
        }),
      ],
      { dayRecords: executions(1, 6, 4, 8) },
    ),
  },
];

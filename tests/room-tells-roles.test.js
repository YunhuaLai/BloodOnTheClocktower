// 「发到他手机」配上真实的角色资料：哪些步骤的话是给别人看的，要说书人自己选人；被瞒着的人和真有这个能力的人没有任何不同。
// 流程本身由 tests/room-tells.test.js 检查。
const test = require("node:test");
const assert = require("node:assert/strict");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { openHost } = require("./fixtures/room-host");

const library = getEncyclopediaData().roles;
const find = (id, name) => {
  const role = library.find((item) => item.id === id);
  assert.equal(role?.name, name, id);
  return role;
};
const FIRST = "firstNightReminder", OTHER = "otherNightReminder";

test("真实资料的夜间提醒：话是给别人看的都认得出，只跟他自己有关的不多问", async (t) => {
  const { isForOthers } = await (await openHost(t)).load("rooms/host-tells.js");
  // 资料改了措辞、认不出来了，这里会失败：先看新的提醒是要给谁看，再改 isForOthers 或这张表。
  const others = {
    [FIRST]: { r064: "巡山人", r071: "落难少女", r098: "告密者", r149: "咖啡师", r389: "雅典娜", r426: "麻醉师", r449: "皮影", r451: "妖猫", r516: "幸福", r683: "堤丰之首", r4128: "守夜人（很多）",
      r061: "工程师", r095: "卡扎力", r200: "地外生命★", r328: "穿越者", r339: "议", r722: "盟主", r2484: "执旗手", r2486: "吹笛手",
      r1348: "冷杉老人", r1403: "女王", r1870: "▲传教士", r2629: "噩兆双子", r2901: "流浪者", r3279: "宣传部部长", r3334: "生化人", r3495: "纵火狂", r815: "克苏鲁" },
    [OTHER]: { r064: "巡山人", r132: "流莺", r149: "咖啡师", r171: "瘟疫医生 & 暗杀者", r426: "麻醉师", r451: "妖猫", r458: "游侠", r505: "碾骨魔", r626: "恶之花", r4128: "守夜人（很多）",
      r061: "工程师", r113: "召唤师", r165: "贡品", r166: "烟囱幽灵", r200: "地外生命★", r328: "穿越者", r335: "雕刻家", r339: "议", r394: "邮差", r431: "海德拉",
      r2343: "修士", r2354: "连环杀手", r2484: "执旗手", r2486: "吹笛手", r2683: "“至高母神”莎布-尼古拉丝", r3327: "木乃伊", r4033: "徊影",
      r901: "寂", r1332: "心理医生", r1591: "灵媒", r1875: "▲农夫", r2159: "武陵君", r2181: "鬼乘菩萨", r2468: "白莲教众", r2624: "振听雀士", r3414: "抑郁", r3446: "吞噬者", r4101: "蠕行恐惧 " },
  };
  const own = {
    [FIRST]: { r001: "洗衣妇", r005: "共情者", r007: "送葬者", r023: "祖母", r025: "侍女", r040: "教父", r051: "筑梦师", r142: "异教领袖", r702: "巡林客",
      r013: "管家", r113: "召唤师", r148: "学徒", r170: "窃皮者", r608: "枯木教徒", r610: "画皮", r2080: "丹东", r2208: "双子※姬丝",
      r1585: "狐媚", r1586: "索命", r2616: "赛事解说", r3215: "学士", r3266: "自由工作者", r3604: "女猎手", r3942: "少妇" },
    [OTHER]: { r005: "共情者", r007: "送葬者", r009: "守鸦人", r020: "红唇女郎", r025: "侍女", r062: "杂耍艺人", r232: "提刑官", r731: "红衣主教",
      r095: "卡扎力", r112: "入殓师", r148: "学徒", r170: "窃皮者", r382: "骇浪使徒", r485: "邪教徒", r555: "恶魔遗子", r557: "亚瑟王", r608: "枯木教徒", r610: "画皮", r1180: "问道人", r2080: "丹东",
      r1313: "玻璃坊主", r1582: "草鬼婆", r1585: "狐媚", r2619: "业余黑客", r3157: "瘟疫骑士", r3344: "偷猎者", r3728: "体育生" },
  };
  for (const [table, expected] of [[others, true], [own, false]]) {
    for (const [night, names] of Object.entries(table)) for (const [id, name] of Object.entries(names)) {
      const role = find(id, name);
      // 没写提醒、或者只写了夜序数字的，向导里显示的是能力。
      const reminder = /\p{L}/u.test(role[night] || "") ? role[night] : role.ability;
      assert.equal(isForOthers({ role }, reminder), expected, `${name}：${reminder}`);
    }
  }
});

test("被瞒着的角色全部走一遍：以为自己是谁，那一步就和真的那个角色一字不差", async (t) => {
  const covers = library.filter((role) => role.setupMeta?.identityOverlay?.enabled);
  assert.ok(covers.length >= 97, "少了：标记的写法改过？");
  const believed = Object.entries({ r001: "洗衣妇", r005: "共情者", r006: "占卜师", r007: "送葬者", r009: "守鸦人", r023: "祖母", r025: "侍女", r051: "筑梦师", r064: "巡山人", r071: "落难少女" })
    .map(([id, name]) => find(id, name));
  for (const name of ["国王", "士兵", "投毒者", "小恶魔"]) believed.push(library.find((role) => role.name === name));
  const page = await openHost(t, { letters: true, tells: true, roles: [...new Set([...covers, ...believed])], seats: { 1: "洗衣妇", 2: "小恶魔", 3: "士兵" } });
  page.server.seats.forEach((seat) => { seat.claim = "claim-" + seat.seat; });
  await page.press();
  page.dialogs[0].close();
  const { planTell } = await page.load("rooms/host-tells.js");
  const { getNightOrderRoles } = await page.load("notes/notes-storyteller-night-order.js");
  const { buildNightRecord, formatToldMessage } = await page.load("notes/notes-storyteller-guide.js");
  const [game, player, seats] = [page.current(), page.player(1), page.server.seats];
  const claims = new Map(seats.map(({ claim }) => [claim, { sure: true, known: false, tells: new Map() }]));

  /** 他以为的那一步：提醒、填好之后自动带出的话、默认发给谁、向导里那一行。没有这一步就是空的。 */
  const look = (role, cover = null) => {
    const isEvil = ["minion", "demon"].includes((cover || role).type);
    Object.assign(player, { trueRole: role.name, trueAlignment: isEvil ? "evil" : "good", storytellerNotes: cover ? "是" + cover.name : "", roleInfo: undefined });
    return getNightOrderRoles(game).filter((item) => item.player === player && !item.isReal).map((item) => {
      assert.equal(item.realRole?.id, cover?.id, "认出的是另一个角色");
      const { form } = buildNightRecord(item, game);
      form.rows.flatMap(({ cells }) => cells).filter(({ field }) => field.told === true).forEach((cell) => { cell.value = "1"; });
      const reminder = (item.useFirstNightAction && item.firstReminder) || item.otherReminder || item.role.ability;
      const step = { item, reminder, text: formatToldMessage(form), isRewritten: false, isChanged: false };
      return JSON.stringify([item.role.id, item.dormantReason, reminder, step.text, planTell(step, seats, claims, null), page.status.renderPhoneLine(game, step)]);
    });
  };
  let compared = 0;
  for (const night of [1, 2]) {
    game.phaseNumber = night;
    for (const role of believed) {
      const real = look(role);
      for (const cover of covers.filter(({ name }) => name !== role.name)) {
        assert.deepEqual(look(role, cover), real, `第 ${night} 夜，${cover.name}以为自己是${role.name}`);
        compared += real.length;
      }
    }
  }
  assert.ok(compared > 97 * 14, "真的有步骤可比：" + compared);
});

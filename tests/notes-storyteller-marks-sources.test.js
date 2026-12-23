// 每个会让人中毒或醉酒的角色，在夜间向导里标得上、按原文到期、来源死亡后该恢复的恢复（资料里的 malfunction_source）。
const test = require("node:test");
const assert = require("node:assert/strict");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");

const BASE = ["r001", "r004", "r005", "r006", "r007", "r013", "r017", "r021"].map(readRole);
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };

/** A game with `role` in it: the demon on seat 4, anybody else on seat 6. `order`: a board on which the role has a step. */
async function openWith(t, role, { night = 1, seats = {}, order = false } = {}) {
  const roles = [...BASE, role];
  const nightOrder = { first: [role.id], other: [role.id] };
  return openMarks(t, {
    roles,
    seats: { ...SEATS, [role.type === "demon" ? 4 : 6]: role.name, ...seats },
    phase: { phaseType: "night", phaseNumber: night },
    ...(order ? {
      scripts: [{ id: "s001", name: "测试", roleIds: roles.map(({ id }) => id), nightOrder }],
      setup: { scriptMode: "script", scriptId: "s001", playerCount: 7 },
    } : {}),
  });
}

const LASTS = {
  // Still poisoned on: the day after, the next night, two nights later; after the source has died on the first day.
  dusk: [true, false, false, false],
  source: [true, true, true, false],
  forever: [true, true, true, true],
};
const conditions = (page, seats) => Object.fromEntries(seats.map((seat) => [seat, page.condition(seat)]));

// pick: the seats tapped, field by field. role: the character written down. rows: who is asked about, death: for his death.
const CASES = [
  { id: "r078", pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 寡妇
  { id: "r141", pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 痢蛭: the host
  { id: "r411", role: "共情者", rows: ["1号 共情者"], lasts: "source" }, // 小迷雾
  { id: "r736", pick: [1], rows: ["1号 共情者"], state: "drunk", lasts: "source" }, // 六六六
  { id: "r227", pick: [1, 2], rows: ["1号 共情者", "2号 厨师"], state: "drunk", lasts: "forever" }, // 店小二
  { id: "r544", pick: [1, 2], rows: ["1号 共情者", "2号 厨师"], state: "drunk", lasts: "forever", isAll: true }, // 戏子（改）
  { id: "r426", pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 麻醉师
  { id: "r514", pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 笔仙
  { id: "r536", pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 毒舞者
  { id: "r718", pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 影子侍从
  { id: "r451", pick: [1], rows: ["1号 共情者"], lasts: "dusk" }, // 妖猫
  { id: "r532", pick: [1], rows: ["1号 共情者"], state: "drunk", lasts: "dusk" }, // 大雪怪
  { id: "r726", night: 2, pick: [1], rows: ["1号 共情者"], state: "drunk", lasts: "source" }, // 面包师
  // By a rule that is not modelled: whoever is written down.
  { id: "r609", role: "共情者", rows: ["1号 共情者"], lasts: "dusk" }, // 蛊雕
  { id: "r381", night: 2, pick: [1], rows: ["1号 共情者"], lasts: "source" }, // 飞头蛮
  { id: "r503", night: 2, pick: [2, 1], rows: ["2号 厨师", "1号 共情者"], death: 2, lasts: "dusk" }, // 毒涎虫
  { id: "r259", night: 2, pick: [2, 1], rows: ["2号 厨师", "1号 共情者"], death: 2, lasts: "source" }, // 蚀疫魔
  { id: "r403", night: 2, pick: [2, 1], rows: ["2号 厨师", "1号 共情者"], death: 2, lasts: "source" }, // 奥喇剌
  { id: "r667", pick: [1], rows: ["1号 共情者"], lasts: "dusk", isAll: true }, // 玫瑰
  { id: "r606", night: 2, role: "共情者", rows: ["1号 共情者"], state: "drunk", lasts: "source" }, // 鸩
];

for (const { id, night = 1, pick = [], role: named, rows, state = "poisoned", lasts, isAll, death } of CASES) {
  const role = readRole(id);
  const label = state === "drunk" ? "醉酒" : "中毒";
  const source = role.type === "demon" ? 4 : 6;

  const mark = async (t) => {
    const page = await openWith(t, role, { night });
    page.goTo(role.name);
    if (pick.length) page.choose(role.name, ...pick);
    if (named) page.type('data-roleinfo-field="role"', named);
    page.render();
    assert.doesNotMatch(page.step(), /请在魔典里手动标记|保留，不自动恢复/);
    const victims = page.rows().filter((row) => row.includes(label));
    assert.deepEqual(page.rows().map((row) => row.split(":")[0]).sort(), [...rows].sort());
    assert.equal(victims.length, death ? 1 : rows.length, victims.join("; "));
    page.mark(1, label);
    return page;
  };

  test(`${role.name}：标${label}，到期${lasts === "dusk" ? "恢复" : "前一直保持"}`, async (t) => {
    const page = await mark(t);
    const [day, next, later] = LASTS[lasts].map((stays) => (stays ? state : "sober"));
    assert.equal(page.condition(1), state);
    if (rows.length === 2 && !death) {
      // One of the two (店小二), or everybody (戏子（改）).
      page.goTo(role.name);
      page.mark(2, label);
      assert.deepEqual(conditions(page, [1, 2]), { 1: isAll ? state : "sober", 2: state });
      if (!isAll) page.mark(1, label);
    }
    await toDay(page);
    assert.equal(page.condition(1), day, "the day after");
    await toNight(page, night + 1);
    assert.equal(page.condition(1), next, "the next night");
    await toNight(page, night + 3);
    assert.equal(page.condition(1), later, "two nights later");
  });

  test(`${role.name}：死亡后${LASTS[lasts][3] ? `${label}仍然保持` : "立刻恢复"}`, async (t) => {
    const page = await mark(t);
    await toDay(page);
    await byHand(page, source, "status", "executed");
    assert.equal(page.condition(1), LASTS[lasts][3] ? state : "sober");
    await toNight(page, night + 1);
    assert.equal(page.condition(1), LASTS[lasts][3] ? state : "sober");
  });
}

test("寡妇和投毒者毒同一个人：各算各的，投毒者的到期后仍然中毒，寡妇死亡才恢复", async (t) => {
  const page = await openWith(t, readRole("r078"));
  page.choose("寡妇", 1);
  page.mark(1, "中毒");
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  assert.equal(page.condition(1), "poisoned", "投毒者's is over");
  assert.equal(page.current().storyteller.marks.length, 1);
  await byHand(page, 6, "status", "executed");
  assert.equal(page.condition(1), "sober");
});

test("痢蛭：第一夜毒宿主，之后选的是攻击对象，不会再标中毒", async (t) => {
  const page = await openWith(t, readRole("r141"));
  page.choose("痢蛭", 1);
  assert.deepEqual(page.rows(), ["1号 共情者: 中毒 没有中毒"]);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("痢蛭", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 夜里死亡 没有死亡"]);
  page.mark(2, "夜里死亡");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "poisoned", 2: "sober" });
});

test("六六六：第一夜的醉酒对象和攻击对象分开标", async (t) => {
  const page = await openWith(t, readRole("r736"));
  page.choose("六六六", 1, 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 夜里死亡 没有死亡", "1号 共情者: 醉酒 没有醉酒"]);
  page.mark(1, "醉酒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("六六六", 3);
  assert.deepEqual(page.rows(), ["3号 占卜师: 夜里死亡 没有死亡"]);
  assert.equal(page.condition(1), "drunk");
});

test("麻醉师：换了目标，上一个恢复；撤回这个标记，上一个继续中毒", async (t) => {
  const page = await openWith(t, readRole("r426"));
  page.choose("麻醉师", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("麻醉师", 1);
  assert.deepEqual(page.rows(), [], "the same target again: nothing to mark, he stays poisoned");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "2");
  assert.deepEqual(page.rows(), ["2号 厨师: 中毒 没有中毒"]);
  assert.match(page.step(), /换了目标，标完后1号恢复/);
  page.mark(2, "中毒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "poisoned" });
  page.mark(2, "中毒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "poisoned", 2: "sober" });
  page.mark(2, "没有中毒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "sober" }, "he has changed his target all the same");
  page.mark(2, "中毒");

  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "poisoned" });
  page.choose("麻醉师", 1);
  page.mark(1, "中毒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "poisoned", 2: "sober" });
});

test("麻醉师换目标：上一个还被别人毒着时，不说他会恢复，也不恢复", async (t) => {
  const page = await openWith(t, readRole("r426"));
  page.choose("麻醉师", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("麻醉师", 2);
  assert.doesNotMatch(page.step(), /1号恢复/);
  page.mark(2, "中毒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "poisoned", 2: "poisoned" });
});

test("麻醉师换到已经中毒或已经死亡的人：照样能标，上一个恢复", async (t) => {
  const changeTo = async (field, value) => {
    const page = await openWith(t, readRole("r426"));
    page.choose("麻醉师", 1);
    page.mark(1, "中毒");
    await byHand(page, 2, field, value);
    await toDay(page);
    await toNight(page, 2);
    page.choose("麻醉师", 2);
    assert.deepEqual(page.rows(), ["2号 厨师: 中毒 没有中毒"]);
    return page;
  };
  const poisoned = await changeTo("condition", "poisoned");
  poisoned.mark(2, "中毒");
  assert.deepEqual(conditions(poisoned, [1, 2]), { 1: "sober", 2: "poisoned" });
  await byHand(poisoned, 6, "status", "executed");
  assert.equal(poisoned.condition(2), "poisoned", "still, by hand");

  const dead = await changeTo("status", "executed");
  dead.mark(2, "没有中毒");
  assert.deepEqual(conditions(dead, [1, 2]), { 1: "sober", 2: "sober" });
});

test("麻醉师换目标：上一个还被别人毒着，新目标本来就中毒，也要能标，否则上一个以后不会恢复", async (t) => {
  const page = await openWith(t, readRole("r426"));
  page.choose("麻醉师", 1);
  page.mark(1, "中毒");
  await byHand(page, 2, "condition", "poisoned");
  await toDay(page);
  await toNight(page, 2);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("麻醉师", 2);
  page.mark(2, "中毒");
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "poisoned" });
});

test("面包师：整局只有一人醉酒，之后写了别人也不会再标第二个；先在魔典里改回清醒，就能改标", async (t) => {
  const page = await openWith(t, readRole("r726"), { night: 2 });
  page.choose("面包师", 1);
  page.mark(1, "醉酒");
  await toDay(page);
  await toNight(page, 3);
  page.choose("面包师", 2);
  assert.deepEqual(page.rows(), []);
  assert.deepEqual(conditions(page, [1, 2]), { 1: "drunk", 2: "sober" });
  await byHand(page, 1, "condition", "sober");
  page.goTo("面包师");
  page.mark(2, "醉酒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "drunk" });
});

test("飞头蛮：头颅换了身体，上一个恢复", async (t) => {
  const page = await openWith(t, readRole("r381"), { night: 2 });
  page.choose("飞头蛮", 7);
  page.mark(7, "中毒");
  await toDay(page);
  await toNight(page, 3);
  page.choose("飞头蛮", 1);
  page.mark(1, "中毒");
  assert.deepEqual(conditions(page, [1, 7]), { 1: "poisoned", 7: "sober" });
});

test("蚀疫魔：每晚多一个中毒的，之前的不恢复，死亡后一起恢复", async (t) => {
  const page = await openWith(t, readRole("r259"), { night: 2 });
  page.choose("蚀疫魔", 2, 3);
  page.mark(3, "中毒");
  await toDay(page);
  await toNight(page, 3);
  page.choose("蚀疫魔", 7, 1);
  page.mark(1, "中毒");
  assert.deepEqual(conditions(page, [1, 3]), { 1: "poisoned", 3: "poisoned" });
  await toDay(page);
  await byHand(page, 4, "status", "executed");
  assert.deepEqual(conditions(page, [1, 3]), { 1: "sober", 3: "sober" });
});

test("解谜大师：谁醉酒没有地方记，仍然提示在魔典里手动标记，手标的不会自动恢复", async (t) => {
  const page = await openWith(t, readRole("r119"), { order: true });
  page.goTo("解谜大师");
  assert.match(page.step(), /请在魔典里手动标记/);
  assert.match(page.step(), /他自己醉酒或中毒时，受影响的玩家暂时恢复/);
  // 「得知的恶魔」 is what he is told, not who is drunk.
  page.choose("解谜大师", 1, 4);
  assert.deepEqual(page.rows(), []);
  await byHand(page, 1, "condition", "drunk");
  await toDay(page);
  await byHand(page, 6, "status", "executed");
  await toNight(page, 2);
  assert.equal(page.condition(1), "drunk");
});

test("史莱姆死亡：邻近的两名镇民之一醉酒，只标一次，一直到对局结束", async (t) => {
  const page = await openWith(t, readRole("r253"), { night: 2, order: true });
  await byHand(page, 6, "status", "night-dead");
  page.goTo("史莱姆");
  assert.deepEqual(page.rows(), ["7号 送葬者: 醉酒", "3号 占卜师: 醉酒"]);
  page.mark(3, "醉酒");
  assert.equal(page.condition(3), "drunk");
  page.mark(7, "醉酒");
  assert.deepEqual(conditions(page, [3, 7]), { 3: "sober", 7: "drunk" }, "one of them");
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(7), "drunk");
  if (page.buttons().some((button) => button.dataset.notesAction === "guide-jump" && button.textContent.includes("史莱姆"))) {
    page.goTo("史莱姆");
    assert.deepEqual(page.rows(), [], "not a second one");
  }
});

test("来源自己中毒：寡妇、店小二和死后的史莱姆都不再影响别人，戏子（改）「即使你失去能力」照旧", async (t) => {
  for (const [id, state, isStill, night, ...pick] of [
    ["r078", "poisoned", false, 1, 1], ["r227", "drunk", false, 1, 1, 2], ["r544", "drunk", true, 1, 1, 2], ["r253", "drunk", false, 2],
  ]) {
    const role = readRole(id);
    const page = await openWith(t, role, { night, order: true });
    if (id === "r253") await byHand(page, 6, "status", "night-dead");
    page.goTo(role.name);
    if (pick.length) page.choose(role.name, ...pick);
    const victim = pick[0] || 3;
    page.mark(victim, state === "drunk" ? "醉酒" : "中毒");
    assert.equal(page.condition(victim), state, role.name);
    await byHand(page, 6, "condition", "poisoned");
    assert.equal(page.condition(victim), isStill ? state : "sober", role.name);
    await byHand(page, 6, "condition", "sober");
    assert.equal(page.condition(victim), state, `${role.name}: a slip`);
  }
});

test("店小二先中了毒：这次不会让人醉酒，也不来问；投毒者选他时说明谁会恢复", async (t) => {
  const page = await openWith(t, readRole("r227"));
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  page.choose("店小二", 1, 2);
  assert.deepEqual(page.rows(), ["6号 店小二: "]);
  assert.match(page.step(), /已中毒，这次不会让人醉酒/);

  const later = await openWith(t, readRole("r227"));
  later.choose("店小二", 1, 2);
  later.mark(1, "醉酒");
  await toDay(later);
  await toNight(later, 2);
  later.choose("小恶魔", 6);
  assert.doesNotMatch(later.step(), /他死亡时/);
  later.choose("投毒者", 6);
  assert.match(later.step(), /他中毒时，1号同时恢复/);
  later.mark(6, "中毒");
  assert.equal(later.condition(1), "sober");
});

// 来源只是一时没有能力（醉毒、失去能力）：恢复后，没到期的继续（wiki: States, Widow, Courtier）。
const WIDOW = { 5: "投毒者", 7: "旅店老板" };
const openWidow = async (t, seats = {}) => {
  const page = await openMarks(t, {
    roles: [...BASE, ...["r027", "r030", "r078", "r426"].map(readRole)], seats: { ...SEATS, ...WIDOW, 6: "寡妇", ...seats },
    phase: { phaseType: "night", phaseNumber: 1 },
  });
  return page;
};

test("寡妇醉酒：共情者恢复；到黄昏寡妇清醒，共情者重新中毒，入夜前写明（官方的例子）", async (t) => {
  const page = await openWidow(t);
  const { describePhaseMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  page.choose("寡妇", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("旅店老板", 6, 2);
  assert.match(page.step(), /他醉酒时，1号同时恢复/);
  page.mark(6, "醉酒");
  assert.deepEqual(conditions(page, [1, 6]), { 1: "sober", 6: "drunk" });
  assert.deepEqual(describePhaseMarks(page.current()), { ended: "", begun: "" });
  await toDay(page);
  assert.deepEqual(conditions(page, [1, 6]), { 1: "sober", 6: "drunk" });
  assert.deepEqual(describePhaseMarks(page.current()), { ended: "6号 醉酒（旅店老板）", begun: "1号 中毒（寡妇）" });
  const { renderNightfallBar } = await page.load("notes/notes-storyteller-phase-bar.js");
  assert.match(renderNightfallBar(page.current(), describePhaseMarks(page.current())), /入夜时恢复：6号 醉酒（旅店老板）.*入夜时重新生效：1号 中毒（寡妇）/);
  assert.deepEqual(conditions(page, [1, 6]), { 1: "sober", 6: "drunk" }, "only said, not done");
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 6]), { 1: "poisoned", 6: "sober" });

  // The innkeeper dies the night he does it: at once.
  page.choose("旅店老板", 6, 2);
  page.mark(6, "醉酒");
  assert.equal(page.condition(1), "sober");
  page.choose("小恶魔", 7);
  assert.match(page.step(), /他死亡时，6号同时恢复，1号重新中毒/);
  page.mark(7, "夜里死亡");
  assert.deepEqual(conditions(page, [1, 6]), { 1: "poisoned", 6: "sober" });
  page.mark(7, "夜里死亡");
  assert.deepEqual(conditions(page, [1, 6]), { 1: "sober", 6: "drunk" });
});

test("侍臣醉毒后恢复：三夜三天从选择那夜算起，过了就不再继续", async (t) => {
  const start = async () => {
    const page = await openWidow(t, { 6: "侍臣" });
    page.goTo("侍臣");
    page.type('data-roleinfo-field="role"', "共情者");
    page.render();
    page.mark(1, "醉酒");
    await toDay(page);
    await byHand(page, 6, "condition", "poisoned");
    assert.equal(page.condition(1), "sober");
    await toNight(page, 2);
    await toDay(page);
    await toNight(page, 3);
    return page;
  };
  const early = await start();
  await byHand(early, 6, "condition", "sober");
  assert.equal(early.condition(1), "drunk");
  await toDay(early);
  assert.equal(early.condition(1), "drunk");
  await toNight(early, 4);
  assert.equal(early.condition(1), "sober");

  const late = await start();
  await toDay(late);
  await toNight(late, 4);
  await byHand(late, 6, "condition", "sober");
  assert.equal(late.condition(1), "sober");
  assert.equal(late.current().storyteller.marks, undefined);
});

test("来源醉毒期间死亡或换了角色：就算以后复活、变回来也不再继续；同一夜里改回去的继续", async (t) => {
  for (const [field, value, back] of [["status", "executed", "alive"], ["trueRole", "投毒者", "寡妇"]]) {
    const page = await openWidow(t);
    page.choose("寡妇", 1);
    page.mark(1, "中毒");
    await byHand(page, 6, "condition", "poisoned");
    await toDay(page);
    await byHand(page, 6, field, value);
    await byHand(page, 6, field, back);
    await byHand(page, 6, "condition", "sober");
    assert.equal(page.condition(1), "poisoned", `${field}: a slip`);

    await byHand(page, 6, "condition", "poisoned");
    await byHand(page, 6, field, value);
    await toNight(page, 2);
    await byHand(page, 6, field, back);
    await byHand(page, 6, "condition", "sober");
    assert.equal(page.condition(1), "sober", field);
  }
});

test("店小二死后中毒，恢复后继续醉酒；醉酒的人被手动改过，就不再动他", async (t) => {
  const page = await openWith(t, readRole("r227"));
  page.choose("店小二", 1, 2);
  page.mark(1, "醉酒");
  await toDay(page);
  await byHand(page, 6, "status", "executed");
  await byHand(page, 6, "condition", "poisoned");
  assert.equal(page.condition(1), "sober");
  await toNight(page, 2);
  await byHand(page, 6, "condition", "sober");
  assert.equal(page.condition(1), "drunk");

  await byHand(page, 6, "condition", "poisoned");
  await toDay(page);
  await byHand(page, 1, "condition", "poisoned");
  await byHand(page, 1, "condition", "sober");
  await byHand(page, 6, "condition", "sober");
  assert.equal(page.condition(1), "sober");
});

test("麻醉师醉酒后恢复：继续中毒的是最后选的那个，换掉的不再回来", async (t) => {
  const page = await openWidow(t, { 6: "麻醉师" });
  page.choose("麻醉师", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("麻醉师", 2);
  page.mark(2, "中毒");
  page.choose("旅店老板", 6, 3);
  page.mark(6, "醉酒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "sober" });
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "poisoned" });
  page.choose("麻醉师", 3);
  assert.match(page.step(), /换了目标，标完后2号恢复/);

  // Set sober by hand while he waits: nobody else comes back in his place.
  await byHand(page, 6, "condition", "drunk");
  await byHand(page, 2, "condition", "poisoned");
  await byHand(page, 2, "condition", "sober");
  await byHand(page, 6, "condition", "sober");
  assert.deepEqual(conditions(page, [1, 2, 3]), { 1: "sober", 2: "sober", 3: "sober" });
});

test("三个来源连成一圈：能停下来，再存一次结果不变；断开后照常", async (t) => {
  const page = await openWidow(t, { 7: "侍臣" });
  const id = (seat) => page.player(seat).id;
  // 投毒者 -> 寡妇 -> 侍臣 -> 投毒者
  page.current().storyteller.marks = [[5, "r017", 6, "poisoned"], [6, "r078", 7, "poisoned"], [7, "r030", 5, "drunk"]].map(([from, role, to, kind]) => {
    page.player(to).condition = kind;
    return { kind, playerId: id(to), by: JSON.stringify([id(from), role]), night: 1, before: "sober" };
  });
  await byHand(page, 1, "extraInfo", "x");
  const rest = conditions(page, [5, 6, 7]);
  await byHand(page, 1, "extraInfo", "y");
  assert.deepEqual(conditions(page, [5, 6, 7]), rest);
  await byHand(page, 7, "status", "executed");
  assert.deepEqual(conditions(page, [5, 6, 7]), { 5: "sober", 6: "poisoned", 7: "sober" });
});

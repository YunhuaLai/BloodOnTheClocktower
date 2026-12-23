// 选中特定的人才让人中毒、醉酒的角色，和毒自己的角色（malfunction_source 的 when、victims: source、lasts: permanent）：
// 舞蛇人、堇菜、忍者、地外生命★，以及每触发一次多一人的上帝信徒。
const test = require("node:test");
const assert = require("node:assert/strict");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");

const conditions = (page, seats) => Object.fromEntries(seats.map((seat) => [seat, page.condition(seat)]));
const names = (page) => page.buttons().filter((button) => button.dataset.notesAction === "guide-jump").map((button) => button.textContent);

const NIGHT_ORDER = ["r017", "r052", "r653", "r616", "r200", "r027", "r021", "r045", "r604"];
const ROLES = [...NIGHT_ORDER, "r001", "r004", "r005", "r006", "r013", "r016", "r018"].map(readRole);
const openBoard = (t, changes = {}, { night = 2 } = {}) => openMarks(t, {
  roles: ROLES,
  seats: { 1: "舞蛇人", 2: "厨师", 3: "陌客", 4: "小恶魔", 5: "投毒者", 6: "共情者", 7: "旅店老板", ...changes },
  scripts: [{ id: "s001", name: "测试", roleIds: ROLES.map(({ id }) => id), nightOrder: { first: NIGHT_ORDER, other: NIGHT_ORDER } }],
  setup: { scriptMode: "script", scriptId: "s001", playerCount: 7 },
  phase: { phaseType: "night", phaseNumber: night },
});
const change = (page, role, seat) => {
  page.goTo(role);
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", String(seat));
};
const swap = async (page, order = [1, 4]) => {
  const roles = { 1: ["小恶魔", "evil"], 4: ["舞蛇人", "good"] };
  for (const seat of order) {
    await byHand(page, seat, "trueRole", roles[seat][0]);
    await byHand(page, seat, "trueAlignment", roles[seat][1]);
  }
};

test("舞蛇人：选中的不是恶魔，没有中毒按钮，写明这次不会中毒；可能被当作恶魔的由说书人决定", async (t) => {
  const page = await openBoard(t);
  page.choose("舞蛇人", 2);
  assert.deepEqual(page.rows(), ["1号 舞蛇人: "]);
  assert.match(page.step(), /2号 厨师不是恶魔，这次不会让人中毒/);
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /还没标记中毒/);

  change(page, "舞蛇人", 3);
  assert.deepEqual(page.rows(), ["3号 陌客: 中毒 没有中毒"]);
  assert.match(page.step(), /他可能被当作恶魔，那样才标/);
  assert.doesNotMatch(page.html(), /3号还没标记中毒/, "it need not be so");

  change(page, "舞蛇人", 4);
  assert.deepEqual(page.rows(), ["4号 小恶魔: 中毒 没有中毒"]);
  assert.match(page.step(), /他是恶魔；整局中毒，不会自动恢复；先标好，再到魔典里手动交换两人的角色和阵营/);
  assert.match(page.html(), /4号还没标记中毒/);

  await byHand(page, 2, "trueRole", "");
  change(page, "舞蛇人", 2);
  assert.deepEqual(page.rows(), ["2号: 中毒 没有中毒"], "nobody knows who he is");
});

test("舞蛇人换位后：原恶魔一直中毒，和原舞蛇人换角色、死亡、醉毒都无关", async (t) => {
  for (const order of [[1, 4], [4, 1]]) {
    const page = await openBoard(t);
    page.choose("舞蛇人", 4);
    page.mark(4, "中毒");
    await byHand(page, order[0], "trueRole", order[0] === 1 ? "小恶魔" : "舞蛇人");
    assert.equal(page.condition(4), "poisoned", "half way through the swap");
    if (order[0] === 4) {
      page.goTo("1号 舞蛇人");
      assert.deepEqual(page.rows(), ["4号 舞蛇人: 中毒* 没有中毒"], "still the one who was chosen");
    }
    await swap(page, order);
    assert.equal(page.condition(4), "poisoned");

    // The demon is on seat 1 now, and acts tonight. 舞蛇人 on seat 4 is poisoned: nothing comes of what he chooses.
    assert.ok(names(page).some((name) => name.includes("1号 小恶魔")) && !names(page).some((name) => name.includes("1号 舞蛇人")));
    page.choose("4号 舞蛇人", 1);
    assert.deepEqual(page.rows(), ["4号 舞蛇人: "]);
    assert.match(page.step(), /已中毒，这次不会让人中毒/);

    page.choose("旅店老板", 1);
    page.mark(1, "醉酒");
    assert.deepEqual(conditions(page, [1, 4]), { 1: "drunk", 4: "poisoned" });
    await toDay(page);
    await byHand(page, 1, "status", "executed");
    assert.equal(page.condition(4), "poisoned");
    for (const night of [3, 4, 5]) {
      await toNight(page, night);
      assert.equal(page.condition(4), "poisoned", `night ${night}`);
      await toDay(page);
    }
    // By hand he can still be healed, and stays so.
    await byHand(page, 4, "condition", "sober");
    await toNight(page, 6);
    assert.equal(page.condition(4), "sober");
  }
});

test("舞蛇人行动前就醉毒了：不会让恶魔中毒，晚点才标也一样；投毒者毒过的恶魔，到期后仍然中毒", async (t) => {
  const early = await openBoard(t);
  early.choose("投毒者", 1);
  early.mark(1, "中毒");
  early.choose("舞蛇人", 4);
  assert.deepEqual(early.rows(), ["1号 舞蛇人: "]);
  assert.match(early.step(), /已中毒，这次不会让人中毒/);

  const late = await openBoard(t);
  late.choose("舞蛇人", 4);
  late.mark(4, "中毒");
  late.choose("投毒者", 1);
  assert.match(late.step(), /他中毒时，4号同时恢复/);
  late.mark(1, "中毒");
  assert.deepEqual(conditions(late, [1, 4]), { 1: "poisoned", 4: "sober" });
  await toDay(late);
  await toNight(late, 3);
  assert.deepEqual(conditions(late, [1, 4]), { 1: "sober", 4: "sober" }, "it came to nothing for good");

  const both = await openBoard(t);
  both.choose("投毒者", 4);
  both.mark(4, "中毒");
  both.choose("舞蛇人", 4);
  both.mark(4, "中毒");
  await swap(both);
  await toDay(both);
  await toNight(both, 3);
  assert.equal(both.condition(4), "poisoned");
});

test("舞蛇人之后醉毒不影响已经中毒的恶魔；同一夜可以取消", async (t) => {
  const page = await openBoard(t);
  page.choose("舞蛇人", 4);
  page.mark(4, "中毒");
  page.choose("旅店老板", 1);
  assert.doesNotMatch(page.step(), /恢复/);
  page.mark(1, "醉酒");
  assert.deepEqual(conditions(page, [1, 4]), { 1: "drunk", 4: "poisoned" });
  page.goTo("舞蛇人");
  page.mark(4, "中毒");
  assert.equal(page.condition(4), "sober");
});

test("忍者：选中的不是镇民时自己中毒到下个黄昏，不会因为自己中毒而作废", async (t) => {
  const page = await openBoard(t, { 1: "忍者" });
  page.goTo("忍者");
  assert.deepEqual(page.rows(), [], "nobody chosen");
  page.choose("忍者", 2);
  assert.deepEqual(page.rows(), ["1号 忍者: "]);
  assert.match(page.step(), /2号 厨师是镇民，他自己不会中毒/);

  change(page, "忍者", 3);
  assert.deepEqual(page.rows(), ["自己 1号 忍者: 中毒 没有中毒"]);
  assert.match(page.step(), /3号 陌客不是镇民/);
  page.tap("guide-done");
  assert.match(page.html(), /1号还没标记中毒/);
  page.goTo("忍者");
  page.mark(1, "中毒");
  assert.equal(page.condition(1), "poisoned");
  assert.deepEqual(page.rows(), ["自己 1号 忍者: 中毒* 没有中毒"]);

  // Another choice, and he is not poisoned after all.
  change(page, "忍者", 2);
  assert.deepEqual(page.rows(), ["1号 忍者: ", "自己 1号 忍者: 恢复健康"]);
  assert.match(page.step(), /标了中毒，但现在选的人不会让他这样/);
  change(page, "忍者", 3);
  assert.deepEqual(page.rows(), ["自己 1号 忍者: 中毒* 没有中毒"]);

  await toDay(page);
  assert.equal(page.condition(1), "poisoned");
  await toNight(page, 3);
  assert.equal(page.condition(1), "sober");
});

test("忍者：首夜没有按钮；行动前已经醉毒的不算；选中间谍由说书人决定；死后恢复", async (t) => {
  const first = await openBoard(t, { 1: "忍者" }, { night: 1 });
  first.choose("忍者", 3);
  assert.deepEqual(first.rows(), []);

  const poisoned = await openBoard(t, { 1: "忍者" });
  poisoned.choose("投毒者", 1);
  poisoned.mark(1, "中毒");
  poisoned.choose("忍者", 3);
  assert.deepEqual(poisoned.rows(), ["1号 忍者: "]);
  assert.match(poisoned.step(), /已中毒，这次不会让人中毒/);

  const spy = await openBoard(t, { 1: "忍者", 3: "间谍" });
  spy.choose("忍者", 3);
  assert.deepEqual(spy.rows(), ["自己 1号 忍者: 中毒 没有中毒"]);
  assert.match(spy.step(), /3号 间谍可能被当作镇民，那样就不标/);
  spy.tap("guide-done");
  assert.doesNotMatch(spy.html(), /1号还没标记中毒/);

  const dead = await openBoard(t, { 1: "忍者" });
  dead.choose("忍者", 3);
  dead.mark(1, "中毒");
  dead.choose("小恶魔", 1);
  dead.mark(1, "夜里死亡");
  assert.equal(dead.condition(1), "sober");
});

test("堇菜：选中的人醉酒到下个黄昏；选中邪恶玩家时自己也中毒，两样各标各的，互不取消", async (t) => {
  const page = await openBoard(t, { 1: "堇菜" });
  page.choose("堇菜", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 醉酒 没有醉酒"]);
  page.mark(2, "醉酒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "sober", 2: "drunk" });

  change(page, "堇菜", 4);
  assert.deepEqual(page.rows(), ["4号 小恶魔: 醉酒 没有醉酒", "自己 1号 堇菜: 中毒 没有中毒", "2号 厨师: 恢复清醒"]);
  assert.match(page.step(), /4号 小恶魔是邪恶玩家/);
  page.mark(4, "醉酒");
  page.mark(1, "中毒");
  assert.deepEqual(conditions(page, [1, 2, 4]), { 1: "poisoned", 2: "sober", 4: "drunk" });
  assert.deepEqual(page.rows(), ["4号 小恶魔: 醉酒* 没有醉酒", "自己 1号 堇菜: 中毒* 没有中毒"]);
  page.mark(4, "没有醉酒");
  assert.deepEqual(conditions(page, [1, 4]), { 1: "poisoned", 4: "sober" }, "grown: nobody gets drunk");
  page.mark(1, "没有中毒");
  assert.deepEqual(page.rows(), ["4号 小恶魔: 醉酒 没有醉酒*", "自己 1号 堇菜: 中毒 没有中毒*"]);
  page.mark(4, "醉酒");
  page.mark(1, "中毒");
  await toDay(page);
  assert.deepEqual(conditions(page, [1, 4]), { 1: "poisoned", 4: "drunk" });
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 4]), { 1: "sober", 4: "sober" });
});

test("堇菜：按真实阵营判断；自己先醉毒了两样都没有；之后被投毒，醉酒的人恢复", async (t) => {
  const turned = await openBoard(t, { 1: "堇菜" });
  await byHand(turned, 2, "trueAlignment", "evil");
  turned.choose("堇菜", 2);
  assert.deepEqual(turned.rows(), ["2号 厨师: 醉酒 没有醉酒", "自己 1号 堇菜: 中毒 没有中毒"]);

  const poisoned = await openBoard(t, { 1: "堇菜" });
  poisoned.choose("投毒者", 1);
  poisoned.mark(1, "中毒");
  poisoned.choose("堇菜", 4);
  assert.deepEqual(poisoned.rows(), ["1号 堇菜: "]);
  assert.match(poisoned.step(), /已中毒，这次不会让人醉酒、中毒/);

  const after = await openBoard(t, { 1: "堇菜" });
  after.choose("堇菜", 4);
  after.mark(4, "醉酒");
  after.mark(1, "中毒");
  after.choose("旅店老板", 1);
  assert.match(after.step(), /他醉酒时，4号同时恢复/);
  after.mark(1, "醉酒");
  assert.equal(after.condition(4), "sober");
});

const writeRoles = (page, good, minion) => {
  page.goTo("地外生命★");
  page.type('data-roleinfo-field="good_role"', good);
  page.type('data-roleinfo-field="role"', minion);
  page.render();
};

test("地外生命★：两个角色都在场才醉酒，到地外生命死亡；他醉毒时暂时恢复", async (t) => {
  const page = await openBoard(t, { 1: "地外生命★" }, { night: 1 });
  writeRoles(page, "厨师", "");
  assert.deepEqual(page.rows(), [], "only one of the two written down");
  writeRoles(page, "厨师", "间谍");
  assert.deepEqual(page.rows(), ["1号 地外生命★: "]);
  assert.match(page.step(), /间谍不在场，这次不会让人醉酒/);

  writeRoles(page, "厨师", "投毒者");
  assert.deepEqual(page.rows(), ["2号 厨师: 醉酒 没有醉酒", "5号 投毒者: 醉酒 没有醉酒"]);
  page.mark(2, "醉酒");
  page.mark(5, "醉酒");
  assert.deepEqual(conditions(page, [2, 5]), { 2: "drunk", 5: "drunk" });
  await toDay(page);
  await toNight(page, 2);
  page.goTo("地外生命★");
  assert.deepEqual(page.rows(), []);
  page.choose("旅店老板", 1);
  assert.match(page.step(), /他醉酒时，2号、5号同时恢复/);
  page.mark(1, "醉酒");
  assert.deepEqual(conditions(page, [2, 5]), { 2: "sober", 5: "sober" });
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [2, 5]), { 2: "drunk", 5: "drunk" });
  await toDay(page);
  await byHand(page, 1, "status", "executed");
  assert.deepEqual(conditions(page, [2, 5]), { 2: "sober", 5: "sober" });
});

test("上帝信徒：每触发一次多一名镇民醉酒，到上帝信徒死亡", async (t) => {
  const first = await openBoard(t, { 1: "上帝信徒" }, { night: 2 });
  first.choose("上帝信徒", 2);
  assert.deepEqual(first.rows(), ["2号 厨师: 醉酒 没有醉酒"]);
  first.mark(2, "醉酒");
  await toDay(first);
  await toNight(first, 3);
  assert.equal(first.condition(2), "drunk");
  first.choose("上帝信徒", 6);
  assert.deepEqual(first.rows(), ["6号 共情者: 醉酒 没有醉酒"]);
  first.mark(6, "醉酒");
  assert.deepEqual(conditions(first, [2, 6]), { 2: "drunk", 6: "drunk" }, "one more, not another one");
  await toDay(first);
  await byHand(first, 1, "status", "executed");
  assert.deepEqual(conditions(first, [2, 6]), { 2: "sober", 6: "sober" });
});

test("New Edition 没有夜序：上帝信徒从第二夜起有步骤", async (t) => {
  const open = (night) => openMarks(t, {
    roles: ROLES, seats: { 1: "上帝信徒", 2: "厨师", 3: "陌客", 4: "小恶魔", 5: "投毒者", 6: "共情者", 7: "洗衣妇" },
    phase: { phaseType: "night", phaseNumber: night },
  });
  assert.ok(!names(await open(1)).some((name) => name.includes("上帝信徒")));
  assert.ok(names(await open(2)).some((name) => name.includes("上帝信徒")));
});

// 夜间向导的中毒、醉酒按夜序算，不按点按钮的先后：晚点标、改选、改回，来源恢复后继续（notes-storyteller-guide-marks.js 的 replayNight、settle）。
const test = require("node:test");
const assert = require("node:assert/strict");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");

const conditions = (page, seats) => Object.fromEntries(seats.map((seat) => [seat, page.condition(seat)]));

// 一块有夜序的板子：按钮可以晚点、改点，算数的是夜里谁先行动。
const NIGHT_ORDER = ["r024", "r017", "r027", "r030", "r426", "r514", "r078", "r021", "r045", "r068"];
const ROLES = [...NIGHT_ORDER, "r001", "r004", "r005", "r006", "r007", "r038"].map(readRole);
const openBoard = (t, changes = {}, { night = 1, other = NIGHT_ORDER } = {}) => {
  const seats = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "寡妇", 7: "旅店老板", ...changes };
  return openMarks(t, {
    roles: ROLES, seats,
    scripts: [{ id: "s001", name: "测试", roleIds: ROLES.map(({ id }) => id), nightOrder: { first: NIGHT_ORDER, other } }],
    setup: { scriptMode: "script", scriptId: "s001", playerCount: Object.keys(seats).length },
    phase: { phaseType: "night", phaseNumber: night },
  });
};
const change = (page, role, seat) => {
  page.goTo(role);
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", String(seat));
};

test("醉毒时才选的不算：晚点标、改选、晚决定，都按夜序，第二夜不会冒出来", async (t) => {
  const nextNight = async (page) => {
    await toDay(page);
    await toNight(page, 2);
    return page;
  };
  // The poison forgotten, and marked after her step.
  const forgotten = await openBoard(t);
  forgotten.choose("投毒者", 6);
  forgotten.choose("寡妇", 1);
  forgotten.mark(1, "中毒");
  forgotten.goTo("投毒者");
  assert.match(forgotten.step(), /他中毒时，1号同时恢复/);
  forgotten.mark(6, "中毒");
  assert.deepEqual(conditions(forgotten, [1, 6]), { 1: "sober", 6: "poisoned" });
  forgotten.goTo("寡妇");
  assert.deepEqual(forgotten.rows(), ["6号 寡妇: "]);
  assert.match(forgotten.step(), /已中毒，这次不会让人中毒/);
  forgotten.goTo("投毒者");
  forgotten.mark(6, "中毒");
  assert.equal(forgotten.condition(1), "poisoned", "taken back tonight, it was never so");
  forgotten.mark(6, "中毒");
  await nextNight(forgotten);
  assert.deepEqual(conditions(forgotten, [1, 6]), { 1: "sober", 6: "sober" });

  // 投毒者 changes his choice to her.
  const changed = await openBoard(t);
  changed.choose("投毒者", 2);
  changed.mark(2, "中毒");
  changed.choose("寡妇", 1);
  changed.mark(1, "中毒");
  change(changed, "投毒者", 6);
  changed.mark(6, "中毒");
  await nextNight(changed);
  assert.deepEqual(conditions(changed, [1, 2, 6]), { 1: "sober", 2: "sober", 6: "sober" });

  // 水手 or 侍臣: decided after 侍臣 has chosen.
  const decided = await openBoard(t, { 5: "水手", 6: "侍臣" });
  decided.choose("水手", 6);
  decided.goTo("侍臣");
  decided.type('data-roleinfo-field="role"', "占卜师");
  decided.render();
  decided.mark(3, "醉酒");
  decided.goTo("水手");
  decided.mark(6, "醉酒");
  await nextNight(decided);
  assert.deepEqual(conditions(decided, [3, 6]), { 3: "sober", 6: "sober" });

  // Poisoned after her step: that is a pause.
  const later = await openBoard(t, { 4: "普卡" });
  later.choose("寡妇", 1);
  later.mark(1, "中毒");
  later.choose("普卡", 6);
  later.mark(6, "中毒");
  assert.equal(later.condition(1), "sober");
  await nextNight(later);
  later.goTo("普卡");
  later.mark(6, "没有死亡");
  assert.deepEqual(conditions(later, [1, 6]), { 1: "poisoned", 6: "sober" });
});

test("轮到寡妇时她还中着毒，投毒者后来才死：她的选择仍然浪费；选了莽夫的人也一样", async (t) => {
  const page = await openBoard(t);
  page.choose("寡妇", 1);
  page.mark(1, "中毒");
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  page.choose("小恶魔", 5);
  page.mark(5, "夜里死亡");
  assert.deepEqual(conditions(page, [1, 6]), { 1: "sober", 6: "sober" });
  page.goTo("寡妇");
  assert.deepEqual(page.rows(), ["6号 寡妇: "], "no button, for all that she is sober now");

  const goon = await openBoard(t, { 3: "莽夫" });
  goon.choose("寡妇", 3);
  goon.mark(3, "中毒");
  goon.mark(6, "醉酒");
  assert.deepEqual(conditions(goon, [3, 6]), { 3: "sober", 6: "drunk" });
  await toDay(goon);
  await toNight(goon, 2);
  assert.deepEqual(conditions(goon, [3, 6]), { 3: "sober", 6: "sober" });
});

test("普卡醉酒的那夜不杀人；他清醒后中毒继续，当晚才死（官方的例子）", async (t) => {
  const page = await openBoard(t, { 4: "普卡" });
  const { describePhaseMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  page.choose("普卡", 1);
  page.mark(1, "中毒");
  for (const night of [2, 3]) {
    await toDay(page);
    await toNight(page, night);
    page.choose("旅店老板", 4, 3);
    page.mark(4, "醉酒");
    assert.deepEqual(conditions(page, [1, 4]), { 1: "sober", 4: "drunk" });
    page.choose("普卡", 2);
    assert.deepEqual(page.rows(), ["4号 普卡: "]);
    assert.match(page.step(), /已醉酒，这次不会让人中毒；1号暂时恢复，等他好了会重新中毒/);
    assert.deepEqual(describePhaseMarks(page.current()), { ended: "", begun: "" });
  }
  await toDay(page);
  assert.deepEqual(describePhaseMarks(page.current()), { ended: "4号 醉酒（旅店老板）", begun: "1号 中毒（普卡）" });
  await toNight(page, 4);
  assert.equal(page.condition(1), "poisoned");
  page.choose("普卡", 2);
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡 没有死亡", "2号 厨师: 中毒 没有中毒"]);
  page.mark(2, "中毒");
  page.mark(1, "夜里死亡");
  assert.deepEqual([page.status(1), ...[1, 2].map(page.condition)], ["night-dead", "sober", "poisoned"]);
});

test("普卡能行动的那夜之后，上一个中毒照旧结束；他行动后才醉酒也一样，回到那夜改了再算", async (t) => {
  const start = async (order) => {
    const page = await openBoard(t, { 4: "普卡", 5: "洗衣妇" }, order);
    page.choose("普卡", 1);
    page.mark(1, "中毒");
    await toDay(page);
    await toNight(page, 2);
    return page;
  };
  const page = await start();
  page.choose("旅店老板", 4, 3);
  page.mark(4, "醉酒");
  await toDay(page);
  assert.equal(page.current().storyteller.marks.some((mark) => mark.held === 2), true);
  // It was 3 who got drunk after all.
  const { setGamePhase } = await page.load("notes/notes-game-actions.js");
  setGamePhase(page.current(), "night", 2);
  page.render();
  page.goTo("旅店老板");
  page.mark(3, "醉酒");
  assert.equal(page.condition(1), "poisoned");
  await toDay(page);
  assert.equal(page.condition(1), "sober");
  await toNight(page, 3);
  assert.equal(page.condition(1), "sober");

  // Drunk of a step after his own.
  const later = await start({ other: [...NIGHT_ORDER.filter((id) => id !== "r027"), "r027"] });
  later.choose("旅店老板", 4, 3);
  later.mark(4, "醉酒");
  assert.equal(later.condition(1), "sober");
  await toDay(later);
  await toNight(later, 3);
  assert.equal(later.condition(1), "sober", "he could have killed him");
});

test("普卡行动时醉酒，之后旅店老板才死：当晚不问上一个死没死，他毒到下一夜再死", async (t) => {
  const page = await openBoard(t, { 3: "小恶魔", 4: "普卡" }, { other: [...NIGHT_ORDER.filter((id) => id !== "r021"), "r021"] });
  page.choose("普卡", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("旅店老板", 4, 2);
  page.mark(4, "醉酒");
  page.choose("小恶魔", 7);
  assert.match(page.step(), /他死亡时，4号同时恢复，1号重新中毒/);
  page.mark(7, "夜里死亡");
  assert.deepEqual(conditions(page, [1, 4]), { 1: "poisoned", 4: "sober" });
  page.goTo("普卡");
  assert.deepEqual(page.rows(), []);
  await toDay(page);
  assert.equal(page.condition(1), "poisoned");
  await toNight(page, 3);
  page.goTo("普卡");
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡 没有死亡"]);
});

test("普卡先标了「夜里死亡」，才标投毒者毒了他：死亡不自动撤回，取消以后中毒照样顺延", async (t) => {
  const page = await openBoard(t, { 4: "普卡" });
  page.choose("普卡", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.goTo("普卡");
  page.mark(1, "夜里死亡");
  page.choose("投毒者", 4);
  page.mark(4, "中毒");
  page.goTo("普卡");
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡* 没有死亡"]);
  assert.notEqual(page.player(1).status, "alive");

  page.mark(1, "夜里死亡");
  assert.equal(page.player(1).status, "alive");
  assert.match(page.step(), /已中毒：1号暂时恢复，等他好了会重新中毒/);
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 4]), { 1: "poisoned", 4: "sober" });
});

test("标了「没有死亡」「没有中毒」才发现来源早就醉了：这个回答不算，之前的等他好了继续", async (t) => {
  for (const [role, seat, answer] of [["普卡", 4, "没有死亡"], ["麻醉师", 6, "没有中毒"]]) {
    const page = await openBoard(t, { [seat]: role });
    page.choose(role, 1);
    page.mark(1, "中毒");
    await toDay(page);
    await toNight(page, 2);
    page.choose(role, 2);
    page.mark(role === "普卡" ? 1 : 2, answer);
    assert.equal(page.condition(1), "sober", role);
    page.choose("旅店老板", seat, 3);
    page.mark(seat, "醉酒");
    await toDay(page);
    await toNight(page, 3);
    assert.deepEqual(conditions(page, [1, 2, seat]), { 1: "poisoned", 2: "sober", [seat]: "sober" }, role);
  }
});

test("漏标的水手选中的人当晚已经死了：还能补，因为他死前毒过寡妇", async (t) => {
  const page = await openBoard(t, { 3: "水手" }, { night: 1 });
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  page.choose("寡妇", 1);
  assert.match(page.step(), /已中毒，这次不会让人中毒/);
  page.choose("小恶魔", 5);
  page.mark(5, "夜里死亡");
  page.choose("水手", 5);
  assert.deepEqual(page.rows(), ["自己 3号 水手: 醉酒"], "it would change nobody");
  page.goTo("小恶魔");
  page.mark(5, "夜里死亡");
  page.goTo("投毒者");
  page.mark(6, "中毒");
  page.goTo("寡妇");
  page.mark(1, "中毒");
  page.goTo("投毒者");
  page.mark(6, "中毒");
  page.goTo("小恶魔");
  page.mark(5, "夜里死亡");
  assert.deepEqual(conditions(page, [1, 6]), { 1: "sober", 6: "sober" });
  page.goTo("水手");
  assert.deepEqual(page.rows(), ["5号 投毒者: 醉酒", "自己 3号 水手: 醉酒"]);
  assert.match(page.step(), /他醉酒时，1号重新中毒/);
  page.mark(5, "醉酒");
  assert.equal(page.condition(1), "poisoned");
});

test("寡妇漏标，之后普卡毒了她：她那步照样能补，写明要等她好了", async (t) => {
  const page = await openBoard(t, { 4: "普卡" });
  page.choose("寡妇", 1);
  page.tap("guide-done");
  page.choose("普卡", 6);
  page.mark(6, "中毒");
  assert.match(page.html(), /1号还没标记中毒/);
  page.goTo("寡妇");
  assert.deepEqual(page.rows(), ["1号 共情者: 中毒 没有中毒"]);
  assert.match(page.step(), /寡妇已中毒：标了以后，等寡妇好了他才会中毒/);
  page.mark(1, "中毒");
  assert.deepEqual(page.rows(), ["1号 共情者: 中毒* 没有中毒"]);
  assert.match(page.step(), /寡妇已中毒：他暂时恢复，等寡妇好了会重新中毒/);
  assert.equal(page.condition(1), "sober");

  // Pressed again, it is taken back.
  page.mark(1, "中毒");
  assert.equal(page.current().storyteller.marks.length, 1);
  page.mark(1, "中毒");

  // Changed while she is poisoned: the first is not to come back.
  change(page, "寡妇", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 中毒 没有中毒", "1号 共情者: 恢复健康"]);
  page.mark(2, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.goTo("普卡");
  page.mark(6, "没有死亡");
  assert.deepEqual(conditions(page, [1, 2, 6]), { 1: "sober", 2: "poisoned", 6: "sober" });
});

test("「会重新中毒」只在真的可能时才说：同到黄昏为止的不说，还有时间的写「到期前」", async (t) => {
  const page = await openBoard(t, {}, { night: 2 });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("旅店老板", 5, 2);
  page.mark(5, "醉酒");
  page.goTo("投毒者");
  assert.match(page.step(), /投毒者已醉酒：他已恢复/);
  assert.doesNotMatch(page.step(), /重新中毒/);

  const courtier = await openBoard(t, { 4: "普卡", 6: "侍臣" });
  courtier.goTo("侍臣");
  courtier.type('data-roleinfo-field="role"', "占卜师");
  courtier.render();
  courtier.mark(3, "醉酒");
  courtier.choose("普卡", 6);
  courtier.mark(6, "中毒");
  courtier.goTo("侍臣");
  assert.match(courtier.step(), /侍臣已中毒：他暂时恢复，到期前侍臣好了会重新醉酒/);

  // 寡妇 may die any time tonight.
  const poisoner = await openBoard(t);
  poisoner.choose("投毒者", 1);
  poisoner.mark(1, "中毒");
  poisoner.choose("寡妇", 5);
  poisoner.mark(5, "中毒");
  poisoner.goTo("投毒者");
  assert.match(poisoner.step(), /投毒者已中毒：他暂时恢复，到期前投毒者好了会重新中毒/);
});

test("误标死亡再改回：中间又中了毒，或死亡是向导标的，同一阶段里都接得上", async (t) => {
  const start = async () => {
    const page = await openBoard(t);
    page.choose("寡妇", 1);
    page.mark(1, "中毒");
    return page;
  };
  const executed = await start();
  await toDay(executed);
  await byHand(executed, 6, "status", "executed");
  await byHand(executed, 6, "condition", "poisoned");
  await byHand(executed, 6, "status", "alive");
  assert.equal(executed.condition(1), "sober");
  await toNight(executed, 2);
  await toDay(executed);
  await byHand(executed, 6, "condition", "sober");
  assert.equal(executed.condition(1), "poisoned");

  const killed = await start();
  await toDay(killed);
  await toNight(killed, 2);
  killed.choose("小恶魔", 6);
  killed.mark(6, "夜里死亡");
  assert.equal(killed.condition(1), "sober");
  await byHand(killed, 6, "status", "alive");
  assert.equal(killed.condition(1), "poisoned");

  // The next day it is no slip any more.
  killed.goTo("小恶魔");
  killed.mark(6, "夜里死亡");
  await toDay(killed);
  await byHand(killed, 6, "status", "alive");
  assert.equal(killed.condition(1), "sober");
});

test("点过「保留，不自动恢复」的人，麻醉师换目标时也不恢复，也不说他会恢复", async (t) => {
  const page = await openBoard(t, { 6: "麻醉师" }, { night: 2 });
  // Marked while the role had no data yet.
  page.player(1).condition = "poisoned";
  page.current().storyteller.marks = [{ kind: "poisoned", playerId: page.player(1).id, by: JSON.stringify([page.player(6).id, "r426"]), night: 1, before: "sober", kept: true }];
  page.choose("麻醉师", 2);
  assert.doesNotMatch(page.step(), /恢复/);
  page.mark(2, "中毒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "poisoned", 2: "poisoned" });
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual(conditions(page, [1, 2]), { 1: "poisoned", 2: "poisoned" });
});

test("一串来源同时在黄昏恢复：入夜时就停在对的状态，和标记存放的先后无关", async (t) => {
  const page = await openBoard(t, { 2: "水手", 3: "投毒者", 4: "麻醉师", 5: "笔仙" }, { night: 2 });
  const { endMarks, settleMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  const id = (seat) => page.player(seat).id;
  const toMark = ([from, role, to, kind, night], more) =>
    ({ kind, playerId: id(to), by: JSON.stringify([id(from), role]), night, before: "sober", ...more });
  // 寡妇 -> 笔仙 -> 麻醉师 -> 1, each of them drunk or poisoned until dusk.
  const chain = [[6, "r078", 5, "poisoned", 1], [5, "r514", 4, "poisoned", 1], [4, "r426", 1, "poisoned", 1]]
    .map((item) => toMark(item, { off: 2, lost: "night", paused: true }));
  const causes = [[7, "r027", 6, "drunk", 2], [3, "r017", 5, "poisoned", 2], [2, "r024", 4, "drunk", 2]].map((item) => toMark(item));
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const game = structuredClone(page.current());
    const states = () => game.players.map(({ condition }) => condition);
    game.storyteller.marks = structuredClone([...order.map((at) => chain[at]), ...causes]);
    causes.forEach((mark) => { game.players.find((player) => player.id === mark.playerId).condition = mark.kind; });
    Object.assign(game, { phaseType: "night", phaseNumber: 3 });
    endMarks(game);
    assert.deepEqual(states(), ["poisoned", "sober", "sober", "sober", "poisoned", "sober", "sober"], order.join());
    settleMarks(game);
    assert.deepEqual(states(), ["poisoned", "sober", "sober", "sober", "poisoned", "sober", "sober"]);
  }
});

test("写提示时只在副本上试做：没保存的玩家草稿不动", async (t) => {
  const page = await openBoard(t, {}, { night: 2 });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  const { getPlayerDraft } = await page.load("notes-state.js");
  const { updatePlayerField } = await page.load("notes/notes-player-actions.js");
  updatePlayerField(page.player(1).id, "extraInfo", "还没保存");
  updatePlayerField(page.player(5).id, "extraInfo", "还没保存");
  const drafts = () => [1, 5].map((seat) => structuredClone(getPlayerDraft(page.player(seat).id)));
  const before = drafts();
  assert.equal(before.every(Boolean), true);
  page.choose("小恶魔", 5);
  assert.match(page.step(), /他死亡时，1号同时恢复/);
  assert.deepEqual(drafts(), before);
});

test("随机重发：旅行者之间的中毒，等的是居民造成的醉酒，那个没了就继续", async (t) => {
  const page = await openBoard(t, { 8: "投毒者", 9: "寡妇" }, { night: 1 });
  [8, 9].forEach((seat) => Object.assign(page.player(seat), { isTraveller: true, seatType: "traveller" }));
  page.player(5).trueRole = "洗衣妇";
  page.player(6).trueRole = "送葬者";
  page.render();
  const { endDealtMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  page.choose("寡妇", 8);
  page.mark(8, "中毒");
  await toDay(page);
  await toNight(page, 2);
  page.choose("旅店老板", 9, 2);
  page.mark(9, "醉酒");
  assert.deepEqual(conditions(page, [8, 9]), { 8: "sober", 9: "drunk" });
  endDealtMarks(page.current());
  assert.deepEqual(conditions(page, [8, 9]), { 8: "poisoned", 9: "sober" });
});

test("心上人复活后再死一次：又有一名玩家醉酒，不受「整局只有一人」的限制", async (t) => {
  const page = await openBoard(t, { 6: "心上人" }, { night: 2 });
  await byHand(page, 6, "status", "night-dead");
  page.choose("心上人", 1);
  page.mark(1, "醉酒");
  await toDay(page);
  await byHand(page, 6, "status", "alive");
  await toNight(page, 3);
  await byHand(page, 6, "status", "night-dead");
  page.choose("心上人", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 醉酒 没有醉酒"]);
  page.mark(2, "醉酒");
  assert.deepEqual(conditions(page, [1, 2]), { 1: "drunk", 2: "drunk" });
});

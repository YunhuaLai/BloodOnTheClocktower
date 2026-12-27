// 夜间向导把死亡和醉毒落到魔典（notes-storyteller-guide-marks.js）：按钮在渲染出来的页面上点（fixtures/guide-page.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");

const roles = ["r001", "r004", "r005", "r006", "r007", "r008", "r009", "r011", "r015", "r017", "r019", "r021", "r024", "r027", "r028", "r030", "r037", "r038", "r039", "r045", "r059", "r068", "r074", "r078", "r079", "r080", "r082", "r087", "r114", "r192", "r316", "r329", "r337", "r541", "r610", "r652"].map(readRole);

const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };

// A board, for the steps to come in the order of the night.
const SCRIPT = {
  scripts: [{ id: "s001", name: "暗流涌动", roleIds: roles.map((role) => role.id), nightOrder: { first: ["r017", "r005"], other: ["r017", "r021", "r009", "r005", "r006", "r007"] } }],
  setup: { scriptMode: "script", scriptId: "s001", playerCount: 7 },
};

const open = (t, seats = SEATS, game = {}) => openMarks(t, { roles, seats, ...game });
const skipAll = (page) => { while (!/都处理完了/.test(page.title())) page.tap("guide-skip"); };
const confirmAll = (page) => { while (!/都处理完了/.test(page.title())) page.tap("guide-done"); };

test("the demon's choice: one tap marks the death, the answers for the living follow, one undo takes it back", async (t) => {
  const page = await open(t, { ...SEATS, 2: "投毒者", 5: "厨师" });
  page.goTo("小恶魔");
  assert.deepEqual(page.rows(), [], "nobody chosen, nothing to mark");
  page.choose("小恶魔", 2);
  assert.deepEqual(page.rows(), ["2号 投毒者: 夜里死亡 没有死亡"]);
  assert.equal(page.status(2), "alive", "choosing alone changes nobody");

  page.mark(2, "夜里死亡");
  assert.equal(page.status(2), "night-dead");
  assert.deepEqual(page.player(2).death, { phaseType: "night", phaseNumber: 2, cause: "night" });
  assert.deepEqual(page.rows(), ["2号 投毒者: 夜里死亡* 没有死亡"]);
  assert.match(page.title(), /小恶魔/, "still the same step");

  page.tap("undo");
  assert.equal(page.status(2), "alive");
  assert.equal(page.player(2).death ?? null, null);
  assert.equal(page.current().storyteller.marks, undefined);

  const answers = () => page.buttons().filter((item) => item.dataset.notesAction === "apply-roleinfo-suggestion").map((item) => item.textContent);
  page.goTo("共情者");
  assert.deepEqual(answers(), ["1"]);
  page.goTo("小恶魔");
  page.mark(2, "夜里死亡");
  page.goTo("共情者");
  assert.deepEqual(answers(), ["0"], "投毒者 on seat 2 is dead: the living neighbours are 7 and 3");
});

test("pressing again, or 没有死亡, brings the player back", async (t) => {
  const page = await open(t);
  page.choose("小恶魔", 3);
  page.mark(3, "夜里死亡");
  page.mark(3, "夜里死亡", 100);
  assert.equal(page.status(3), "night-dead", "the second tap of a double tap does not count");
  page.mark(3, "夜里死亡");
  assert.equal(page.status(3), "alive");
  assert.equal(page.current().storyteller.marks, undefined, "nothing marked, nothing stored");

  page.mark(3, "夜里死亡");
  page.mark(3, "没有死亡");
  assert.equal(page.status(3), "alive");
  assert.deepEqual(page.rows(), ["3号 占卜师: 夜里死亡 没有死亡*"]);
});

test("a target changed after the mark: the first one is pointed out until it is put right", async (t) => {
  const page = await open(t);
  page.choose("小恶魔", 3);
  page.mark(3, "夜里死亡");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "6");
  assert.deepEqual(page.rows(), ["6号 洗衣妇: 夜里死亡 没有死亡", "3号 占卜师: 恢复存活"]);
  assert.match(page.step(), /标了夜里死亡，但不再是这一步的目标/);
  page.mark(3, "恢复存活");
  page.mark(6, "夜里死亡");
  assert.deepEqual([page.status(3), page.status(6)], ["alive", "night-dead"]);
  assert.deepEqual(page.rows(), ["6号 洗衣妇: 夜里死亡* 没有死亡"]);
});

test("天亮前核对 asks for the death that was not marked, with the buttons there, and 没有死亡 is an answer", async (t) => {
  const page = await open(t);
  page.choose("小恶魔", 3);
  page.tap("guide-done");
  assert.match(page.html(), /4号 小恶魔 · 3号还没标记死亡/, "in the folded review while the night goes on");
  skipAll(page);
  assert.deepEqual(page.rows(), ["3号 占卜师: 夜里死亡 没有死亡"]);
  assert.match(page.html(), /这些和魔典对不上/);
  page.dialogs.answer = false;
  page.tap("guide-finish");
  assert.match(page.dialogs.confirm.at(-1), /3号还没标记死亡/);
  assert.equal(page.current().phaseType, "night");

  page.mark(3, "没有死亡");
  assert.deepEqual(page.rows(), []);
  assert.match(page.title(), /都处理完了/, "still at the end of the night");
  page.tap("guide-finish");
  assert.doesNotMatch(page.dialogs.confirm.at(-1), /标记/);
});

test("a skipped step, a poisoned demon and a death that depends are not asked about", async (t) => {
  const page = await open(t, { ...SEATS, 4: { trueRole: "小恶魔", condition: "poisoned" }, 7: "赌徒" });
  page.choose("小恶魔", 3);
  assert.deepEqual(page.rows(), ["3号 占卜师: 夜里死亡 没有死亡"], "the storyteller may know better");
  page.choose("赌徒", 1);
  assert.deepEqual(page.rows(), ["自己 7号 赌徒: 夜里死亡 没有死亡"], "whoever guesses wrong dies");
  confirmAll(page);
  assert.deepEqual(page.rows(), []);
  assert.doesNotMatch(page.html(), /还没标记/);
});

test("whoever acted before being killed is not asked about again, and 守鸦人 gets the step of the night", async (t) => {
  const page = await open(t, { ...SEATS, 6: "守鸦人" }, SCRIPT);
  page.goTo("投毒者");
  page.tap("pick-seat", "1");
  page.mark(1, "中毒");
  page.tap("guide-done");
  page.choose("小恶魔", 5);
  assert.match(page.step(), /他死亡时，1号同时恢复/, "what the death will end is said beforehand");
  page.mark(5, "夜里死亡");
  assert.equal(page.condition(1), "sober", "a dead 投毒者 poisons nobody");
  assert.doesNotMatch(page.html(), /已行动，请核对已死亡/);
  page.mark(5, "夜里死亡");
  assert.equal(page.condition(1), "poisoned", "the death taken back, so is the recovery");

  page.mark(5, "没有死亡");
  assert.equal(page.condition(1), "poisoned");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "6");
  page.mark(6, "夜里死亡");
  assert.match(page.title(), /小恶魔/, "the guide stays where it is");
  page.tap("guide-done");
  assert.match(page.title(), /守鸦人/);
  assert.doesNotMatch(page.step(), /死亡当晚才唤醒/);
});

test("投毒者: one tap, the next target frees the last, and 入夜 heals", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  assert.deepEqual(page.rows(), ["1号 共情者: 中毒 没有中毒"]);
  page.mark(1, "中毒");
  assert.equal(page.condition(1), "poisoned");
  page.goTo("共情者");
  assert.match(page.step(), /中毒/);

  page.goTo("投毒者");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "3");
  assert.deepEqual(page.rows(), ["3号 占卜师: 中毒 没有中毒", "1号 共情者: 恢复健康"]);
  page.mark(3, "中毒");
  assert.deepEqual([page.condition(1), page.condition(3)], ["sober", "poisoned"]);

  confirmAll(page);
  page.tap("guide-finish");
  assert.equal(page.condition(3), "poisoned", "all of the next day");
  assert.match(page.app.innerHTML, /入夜时恢复：3号 中毒（投毒者）/);
  page.tap("begin-night");
  assert.equal(page.current().phaseNumber, 3);
  assert.equal(page.condition(3), "sober");
  assert.equal(page.current().storyteller.marks, undefined);
  page.tap("undo");
  assert.deepEqual([page.current().phaseType, page.condition(3)], ["day", "poisoned"], "one undo takes back both");
});

test("a condition set by hand is left alone", async (t) => {
  const page = await open(t, { ...SEATS, 3: { trueRole: "占卜师", condition: "drunk" } });
  page.choose("投毒者", 3);
  page.mark(3, "中毒");
  page.mark(3, "中毒");
  assert.equal(page.condition(3), "drunk", "back to what it was");
  page.mark(3, "中毒");
  page.player(3).condition = "drunk";
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(3), "drunk", "changed since by the storyteller");
  assert.equal(page.current().storyteller.marks, undefined);

  // The same of somebody who was sober: at dusk he would be sober again if the mark still counted.
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  page.player(6).condition = "drunk";
  await toDay(page);
  await toNight(page, 4);
  assert.equal(page.condition(6), "drunk");

  // Whoever is poisoned already has nothing to be marked.
  page.player(1).condition = "poisoned";
  page.choose("投毒者", 1);
  assert.deepEqual(page.rows(), []);
});

test("a mark undone by hand does not take a later poison, set by hand, for its own", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await byHand(page, 1, "condition", "sober");
  assert.equal(page.current().storyteller.marks, undefined, "gone with the change, not only overlooked");
  await byHand(page, 1, "condition", "poisoned");
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(1), "poisoned");
});

test("a mark that ended does not come back over what was set by hand since", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await byHand(page, 5, "condition", "drunk");
  assert.equal(page.condition(1), "sober", "投毒者 is drunk");
  await byHand(page, 1, "condition", "poisoned");
  await byHand(page, 5, "condition", "sober");
  assert.equal(page.condition(1), "poisoned");
  await byHand(page, 1, "condition", "sober");
  assert.equal(page.condition(1), "sober", "stays as set");
  assert.equal(page.current().storyteller.marks, undefined);
});

test("set sober by hand: neither the other source, lost before, nor a death taken back later brings the poison back", async (t) => {
  // Two sources of one player, one of them lost: voiding the other's mark takes both.
  const page = await open(t, { ...SEATS, 7: "旅店老板" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("旅店老板", 1, 2);
  page.mark(1, "醉酒");
  await byHand(page, 5, "condition", "drunk");
  assert.equal(page.condition(1), "drunk", "of 旅店老板");
  await byHand(page, 1, "condition", "sober");
  assert.equal(page.current().storyteller.marks, undefined);
  await byHand(page, 5, "condition", "sober");
  assert.equal(page.condition(1), "sober");

  // Changed while the source was dead, and set sober before the death is taken back once more.
  const other = await open(t);
  other.choose("投毒者", 1);
  other.mark(1, "中毒");
  other.choose("小恶魔", 5);
  other.mark(5, "夜里死亡");
  await byHand(other, 1, "condition", "drunk");
  other.goTo("小恶魔");
  other.mark(5, "夜里死亡");
  assert.equal(other.condition(1), "drunk");
  await byHand(other, 1, "condition", "sober");
  other.goTo("小恶魔");
  other.mark(5, "夜里死亡");
  other.mark(5, "夜里死亡");
  assert.deepEqual([other.status(5), other.condition(1)], ["alive", "sober"]);
});

test("a player whose sheet is still being edited: saving it does not write the state from before the mark back", async (t) => {
  const page = await open(t);
  const { updatePlayerField, persistPlayerDraft } = await page.load("notes/notes-player-actions.js");
  const { getPlayerDraft } = page.notes;
  page.choose("投毒者", 1);
  updatePlayerField(page.player(1).id, "extraInfo", "写到一半");
  assert.ok(getPlayerDraft(page.player(1).id), "not saved yet");
  page.mark(1, "中毒");
  persistPlayerDraft(page.player(1).id);
  assert.deepEqual([page.condition(1), page.player(1).extraInfo], ["poisoned", "写到一半"]);
});

test("蓬莱蕉 keeps somebody drunk: kept as drunk", async (t) => {
  const page = await open(t, { ...SEATS, 6: "蓬莱蕉", 7: "水手" });
  page.choose("水手", 1);
  page.mark(1, "醉酒");
  page.choose("蓬莱蕉", 1);
  assert.match(page.step(), /醉酒会随水手恢复/);
  page.mark(1, "保留，不自动恢复");
  assert.equal(page.current().storyteller.marks.at(-1).kind, "drunk");
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(1), "drunk");
  assert.equal(page.current().storyteller.marks.length, 1);
});

test("保留 is only offered for whom the ability itself poisons", async (t) => {
  // 狸猫, 街头风琴手: himself. 村夫: one of them, at the setup.
  for (const role of ["狸猫", "街头风琴手", "村夫"]) {
    const page = await open(t, { ...SEATS, 6: role });
    page.choose("投毒者", 1);
    page.mark(1, "中毒");
    page.goTo(role);
    if (page.buttons().some((button) => button.dataset.notesAction === "pick-seat")) page.tap("pick-seat", "1");
    assert.doesNotMatch(page.rows().join(), /保留/, role);
    assert.match(page.step(), /请在魔典里手动标记/, role);
  }
  // 天龙教: a neighbour of the one he chose, whoever that is.
  const page = await open(t, { ...SEATS, 6: "天龙教" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.goTo("天龙教");
  assert.match(page.rows().join(), /1号 共情者: 保留，不自动恢复/);
});

test("蓬莱蕉 and 投毒者 on the same player: 保留 keeps the poison when 投毒者's is over", async (t) => {
  const page = await open(t, { ...SEATS, 6: "蓬莱蕉" });
  page.choose("蓬莱蕉", 1);
  assert.deepEqual(page.rows(), [], "nobody has poisoned him yet: by hand, as the step says");
  assert.match(page.step(), /请在魔典里手动标记/);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.goTo("蓬莱蕉");
  assert.deepEqual(page.rows(), ["1号 共情者: 保留，不自动恢复"]);
  assert.match(page.step(), /中毒会随投毒者恢复/);

  page.mark(1, "保留，不自动恢复");
  assert.deepEqual(page.rows(), ["1号 共情者: 保留，不自动恢复*"]);
  const kept = page.current().storyteller.marks.at(-1);
  assert.deepEqual(kept, { kind: "poisoned", playerId: page.player(1).id, by: JSON.stringify([page.player(6).id, "r652"]), night: 2, before: "sober", kept: true });
  assert.deepEqual(page.notes.normalizeGame(structuredClone(page.current()), 0).storyteller.marks.at(-1), kept);
  page.mark(1, "保留，不自动恢复");
  assert.equal(page.condition(1), "poisoned", "投毒者's is still there");
  assert.deepEqual(page.rows(), ["1号 共情者: 保留，不自动恢复"]);
  page.mark(1, "保留，不自动恢复");

  await toDay(page);
  await byHand(page, 5, "status", "executed");
  assert.equal(page.condition(1), "poisoned", "投毒者 is executed");
  await toNight(page, 3);
  await byHand(page, 6, "status", "executed");
  await toNight(page, 4);
  assert.equal(page.condition(1), "poisoned", "nothing but the storyteller ends it");
  await byHand(page, 1, "condition", "sober");
  assert.equal(page.current().storyteller.marks, undefined);
});

test("保留: 入夜 is not announced to heal, and another choice of 投毒者 leaves the poison", async (t) => {
  const page = await open(t, { ...SEATS, 6: "蓬莱蕉" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("蓬莱蕉", 1);
  const { describePhaseMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  const atDusk = async () => {
    await toDay(page);
    const text = describePhaseMarks(page.current()).ended;
    page.current().phaseType = "night";
    page.render();
    return text;
  };
  assert.equal(await atDusk(), "1号 中毒（投毒者）");
  page.mark(1, "保留，不自动恢复");
  assert.equal(await atDusk(), "");

  page.goTo("投毒者");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "2");
  page.mark(2, "中毒");
  assert.deepEqual([page.condition(1), page.condition(2)], ["poisoned", "poisoned"]);
  // 蓬莱蕉 has chosen somebody else after all.
  page.goTo("蓬莱蕉");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "3");
  assert.deepEqual(page.rows(), ["1号 共情者: 取消保留"]);
  page.mark(1, "取消保留");
  assert.equal(page.condition(1), "sober");
});

test("保留: where the step does not say whom it poisons, everybody poisoned by another step is asked about", async (t) => {
  const page = await open(t, { ...SEATS, 4: "混沌" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("混沌", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 夜里死亡 没有死亡", "1号 共情者: 保留，不自动恢复"]);
  await byHand(page, 4, "condition", "drunk");
  page.goTo("混沌");
  assert.deepEqual(page.rows(), ["2号 厨师: 夜里死亡 没有死亡"], "a drunk 混沌 poisons nobody");
});

test("入夜时恢复 says what will be seen: not a drunkenness under a poison that goes on", async (t) => {
  const page = await open(t, { 1: "共情者", 2: "投毒者", 3: "占卜师", 4: "诺-达鲺", 5: "水手", 6: "洗衣妇", 7: "送葬者" });
  const { describePhaseMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  page.choose("水手", 3);
  page.mark(3, "醉酒");
  page.goTo("诺-达鲺");
  page.mark(3, "中毒");
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await toDay(page);
  assert.equal(describePhaseMarks(page.current()).ended, "1号 中毒（投毒者）");
  await toNight(page, 3);
  assert.deepEqual([page.condition(1), page.condition(3)], ["sober", "poisoned"]);
});

test("the button for a death does not promise to heal whom somebody else holds as well", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣" });
  page.goTo("侍臣");
  page.type('data-roleinfo-field="role"', "共情者");
  page.render();
  page.mark(1, "醉酒");
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("小恶魔", 5);
  assert.doesNotMatch(page.step(), /同时恢复/, "侍臣 has made 1号 drunk");
  page.mark(5, "夜里死亡");
  assert.equal(page.condition(1), "drunk");
  page.mark(5, "夜里死亡");
  await byHand(page, 6, "status", "executed");
  page.goTo("小恶魔");
  assert.match(page.step(), /他死亡时，1号同时恢复/);
});

test("两种醉毒叠在一个人身上，先到期的不带走另一个", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣", 7: "旅店老板" });
  page.goTo("侍臣");
  page.type('data-roleinfo-field="role"', "共情者");
  page.render();
  assert.deepEqual(page.rows(), ["1号 共情者: 醉酒 没有醉酒"]);
  page.mark(1, "醉酒");
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  assert.equal(page.condition(1), "poisoned");
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(1), "drunk", "three nights and days");
  await toDay(page);
  await toNight(page, 4);
  assert.equal(page.condition(1), "drunk");
  await toDay(page);
  await toNight(page, 5);
  assert.equal(page.condition(1), "sober");
});

test("侍臣 dies: whoever he made drunk is sober at once", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣" });
  page.goTo("侍臣");
  page.type('data-roleinfo-field="role"', "占卜师");
  page.render();
  page.mark(3, "醉酒");
  page.choose("小恶魔", 6);
  page.mark(6, "夜里死亡");
  assert.equal(page.condition(3), "sober");

  // Marked in the grimoire instead: said at the end of the night, done with 天亮.
  page.mark(6, "夜里死亡");
  assert.equal(page.condition(3), "drunk");
  page.player(6).status = "executed";
  confirmAll(page);
  assert.match(page.html(), /天亮时恢复：3号 醉酒（侍臣）/);
  await toDay(page);
  assert.equal(page.condition(3), "sober");
});

test("a source poisoned itself poisons nobody any more, and taking that back brings the poison back", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣", 7: "旅店老板" });
  page.goTo("侍臣");
  page.type('data-roleinfo-field="role"', "共情者");
  page.render();
  page.mark(1, "醉酒");
  page.choose("投毒者", 6);
  assert.match(page.step(), /他中毒时，1号同时恢复/);
  page.mark(6, "中毒");
  assert.deepEqual([page.condition(1), page.condition(6)], ["sober", "poisoned"]);

  page.mark(6, "中毒");
  assert.deepEqual([page.condition(1), page.condition(6)], ["drunk", "sober"], "a slip");
  page.mark(6, "中毒");

  // The one after it: 投毒者 gets drunk, 侍臣 recovers, and what 侍臣 had done goes on.
  page.choose("旅店老板", 5, 2);
  assert.match(page.step(), /他醉酒时，6号同时恢复，1号重新醉酒/);
  page.mark(5, "醉酒");
  assert.deepEqual([1, 5, 6].map(page.condition), ["drunk", "drunk", "sober"]);
  page.goTo("投毒者");
  assert.deepEqual(page.rows(), ["6号 侍臣: 中毒* 没有中毒"], "still his choice, to be taken back or changed");
  assert.match(page.step(), /投毒者已醉酒：他已恢复/);
  assert.doesNotMatch(page.step(), /重新中毒/, "both are over at dusk");
  page.goTo("侍臣");
  assert.deepEqual(page.rows(), ["1号 共情者: 醉酒* 没有醉酒"]);

  // Taking the first of the chain back brings back what it had ended, and that ends nothing of its own.
  page.goTo("旅店老板");
  page.mark(5, "醉酒");
  assert.deepEqual([1, 5, 6].map(page.condition), ["sober", "sober", "poisoned"]);
  page.tap("undo");
  assert.deepEqual([1, 5, 6].map(page.condition), ["drunk", "drunk", "sober"], "one undo");
});

test("chosen anew after the ability came back: only the new choice is brought back with it", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣", 7: "旅店老板" });
  const pickRole = (name) => {
    page.goTo("侍臣");
    page.type('data-roleinfo-field="role"', name);
    page.render();
  };
  pickRole("共情者");
  page.mark(1, "醉酒");
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  page.choose("旅店老板", 5, 3);
  page.mark(5, "醉酒");
  pickRole("厨师");
  page.mark(2, "醉酒");
  assert.deepEqual([1, 2, 5, 6].map(page.condition), ["sober", "drunk", "drunk", "sober"]);

  page.goTo("旅店老板");
  page.mark(5, "醉酒");
  assert.deepEqual([1, 2, 5, 6].map(page.condition), ["sober", "sober", "sober", "poisoned"]);
  page.goTo("投毒者");
  page.mark(6, "中毒");
  assert.deepEqual([1, 2, 5, 6].map(page.condition), ["sober", "drunk", "sober", "sober"]);
});

test("two who poison each other come to rest: the later one stays", async (t) => {
  const page = await open(t, { ...SEATS, 6: "莽夫" });
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  assert.deepEqual(page.rows(), ["6号 莽夫: 中毒* 没有中毒", "自己 5号 投毒者: 醉酒 没有醉酒"]);
  page.mark(5, "醉酒");
  assert.deepEqual([page.condition(5), page.condition(6)], ["drunk", "sober"]);

  // Stored from both sides at once, as no tap would leave it.
  const id = (seat) => page.player(seat).id;
  Object.assign(page.player(5), { condition: "drunk" });
  Object.assign(page.player(6), { condition: "poisoned" });
  page.current().storyteller.marks = [
    { kind: "poisoned", playerId: id(6), by: JSON.stringify([id(5), "r017"]), night: 2, before: "sober" },
    { kind: "drunk", playerId: id(5), by: JSON.stringify([id(6), "r038"]), night: 2, before: "sober" },
  ];
  await byHand(page, 1, "extraInfo", "x");
  assert.deepEqual([page.condition(5), page.condition(6)], ["drunk", "sober"]);
});

test("水手 drunk of his own choice still has done it, until somebody else gets at him", async (t) => {
  const page = await open(t, { ...SEATS, 6: "水手" });
  page.choose("水手", 2);
  page.mark(6, "醉酒");
  assert.equal(page.condition(6), "drunk");
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  assert.equal(page.condition(6), "poisoned");
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(6), "sober", "of either");
});

// The last: whether the ability is only gone for a while, and comes back at any time.
for (const [field, value, back, passes] of [
  ["condition", "poisoned", "sober", true], ["condition", "drunk", "sober", true], ["status", "executed", "alive", false],
  ["trueRole", "男爵", "投毒者", false], ["storytellerNotes", "失去能力", "", true],
]) {
  test(`投毒者's ${field} (${value}) changed by hand counts at once; put back in the same phase, it was a slip`, async (t) => {
    const page = await open(t);
    page.choose("投毒者", 1);
    page.mark(1, "中毒");
    await byHand(page, 5, field, value);
    assert.equal(page.condition(1), "sober");
    await byHand(page, 5, field, back);
    assert.equal(page.condition(1), "poisoned");

    await byHand(page, 5, field, value);
    await toDay(page);
    await byHand(page, 5, field, back);
    assert.equal(page.condition(1), passes ? "poisoned" : "sober", "back the next day");
    await toNight(page, 3);
    assert.equal(page.condition(1), "sober", "worn off");
  });
}

test("a condition marked by hand has no source: nothing ends it", async (t) => {
  const page = await open(t);
  await byHand(page, 1, "condition", "poisoned");
  page.choose("投毒者", 2);
  page.mark(2, "中毒");
  await byHand(page, 5, "condition", "drunk");
  assert.deepEqual([page.condition(1), page.condition(2), page.condition(5)], ["poisoned", "sober", "drunk"]);
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual([page.condition(1), page.condition(5)], ["poisoned", "drunk"]);
});

test("one of two sources loses the ability: the other's stays in force", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣" });
  page.goTo("侍臣");
  page.type('data-roleinfo-field="role"', "共情者");
  page.render();
  page.mark(1, "醉酒");
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await byHand(page, 5, "condition", "drunk");
  assert.equal(page.condition(1), "drunk", "of 侍臣");
  await byHand(page, 6, "status", "executed");
  assert.equal(page.condition(1), "sober");
});

test("失去能力 next to 侍臣 says that his one use is gone, 心上人's effect outlives him, not his ability", async (t) => {
  const page = await open(t, { ...SEATS, 6: "侍臣", 7: "心上人" });
  page.goTo("侍臣");
  page.type('data-roleinfo-field="role"', "共情者");
  page.render();
  page.mark(1, "醉酒");
  await byHand(page, 6, "storytellerNotes", "失去能力");
  assert.equal(page.condition(1), "drunk");

  page.current().storyteller.marks.push({ kind: "drunk", playerId: page.player(2).id, by: JSON.stringify([page.player(7).id, "r068"]), night: 2, before: "sober" });
  page.player(2).condition = "drunk";
  await byHand(page, 7, "status", "executed");
  assert.equal(page.condition(2), "drunk");
  await byHand(page, 7, "condition", "poisoned");
  assert.equal(page.condition(2), "sober");
});

test("心上人 is dead when somebody gets drunk of it: asked for all the same", async (t) => {
  const page = await open(t, { ...SEATS, 7: "心上人" });
  page.choose("小恶魔", 7);
  page.mark(7, "夜里死亡");
  page.choose("心上人", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 醉酒 没有醉酒"]);
  page.tap("guide-done");
  assert.match(page.html(), /2号还没标记醉酒/);
});

test("the ability gained (获得能力) of the character one no longer is still counts", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.player(5).acquiredAbilities = [{ id: "a", source: "storyteller", ownerRole: "男爵", role: "投毒者", kind: "continuous", status: "active", certainty: "known", startPhaseType: "night", startPhaseNumber: 1, endPhaseType: "night", endPhaseNumber: null, sourceSeat: "", note: "", records: [] }];
  await byHand(page, 5, "trueRole", "男爵");
  assert.equal(page.condition(1), "poisoned");
});

test("votes that execute 投毒者 heal whom he poisoned; corrected, they poison him again", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await toDay(page);
  const { settleMarks } = await page.load("notes/notes-storyteller-guide-marks.js");
  const { syncAutoExecutionStatuses, getDayRecord, createNominationRecord } = await page.load("notes/notes-day-records.js");
  getDayRecord(page.current(), 2, true).nominations.push({ ...createNominationRecord(), nominatorSeat: "1", nomineeSeat: "5", voterSeats: ["1", "2", "3", "4"] });
  syncAutoExecutionStatuses(page.current());
  settleMarks(page.current());
  assert.deepEqual([page.status(5), page.condition(1)], ["executed", "sober"]);
  getDayRecord(page.current(), 2).nominations.pop();
  syncAutoExecutionStatuses(page.current());
  settleMarks(page.current());
  assert.deepEqual([page.status(5), page.condition(1)], ["alive", "poisoned"]);
});

test("水手 and 旅店老板: either of two, whichever is tapped last", async (t) => {
  const page = await open(t, { ...SEATS, 6: "水手", 7: "旅店老板" });
  page.choose("水手", 2);
  assert.deepEqual(page.rows(), ["2号 厨师: 醉酒", "自己 6号 水手: 醉酒"]);
  page.mark(2, "醉酒");
  page.mark(6, "醉酒");
  assert.deepEqual([page.condition(2), page.condition(6)], ["sober", "drunk"]);

  page.choose("旅店老板", 1, 3);
  assert.deepEqual(page.rows(), ["1号 共情者: 醉酒", "3号 占卜师: 醉酒"]);
  page.tap("guide-done");
  assert.match(page.html(), /旅店老板 · 1号、3号还没标记醉酒/);
  page.goTo("旅店老板");
  page.mark(3, "醉酒");
  assert.doesNotMatch(page.html(), /还没标记醉酒/);

  page.choose("小恶魔", 1);
  assert.match(page.step(), /7号 旅店老板今晚也选了他/);
});

test("普卡: the last one poisoned dies and recovers when the next is chosen", async (t) => {
  const page = await open(t, { ...SEATS, 4: "普卡", 5: "投毒者" });
  page.choose("普卡", 1);
  assert.deepEqual(page.rows(), ["1号 共情者: 中毒 没有中毒"], "nobody dies of it tonight");
  page.mark(1, "中毒");
  await toDay(page);
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /入夜时恢复/);
  await toNight(page, 3);
  assert.equal(page.condition(1), "poisoned", "until 普卡 acts again");

  page.choose("普卡", 2);
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡 没有死亡", "2号 厨师: 中毒 没有中毒"]);
  page.mark(2, "中毒");
  page.mark(1, "夜里死亡");
  assert.deepEqual([page.status(1), page.condition(1), page.condition(2)], ["night-dead", "sober", "poisoned"]);
  page.mark(1, "没有死亡");
  assert.deepEqual([page.status(1), page.condition(1)], ["alive", "sober"], "kept alive, he recovers all the same");
  page.mark(1, "没有死亡");
  assert.equal(page.condition(1), "poisoned", "undecided again");

  // The answer stays on the step, to be taken back, even when his condition is the storyteller's own by then.
  page.mark(1, "没有死亡");
  await byHand(page, 1, "condition", "drunk");
  page.goTo("普卡");
  assert.equal(page.rows()[0], "1号 共情者: 夜里死亡 没有死亡*");
  page.mark(1, "没有死亡");
  assert.deepEqual([page.status(1), page.condition(1)], ["alive", "drunk"]);
  assert.equal(page.current().storyteller.marks.some((mark) => mark.playerId === page.player(1).id), false);
});

test("普卡's poison is over the next morning, even when its victim was executed before he could die of it", async (t) => {
  const page = await open(t, { ...SEATS, 4: "普卡", 5: "士兵" });
  page.choose("普卡", 1);
  page.mark(1, "中毒");
  await toDay(page);
  page.player(1).status = "executed";
  await toNight(page, 3);
  page.goTo("普卡");
  assert.deepEqual(page.rows(), [], "dead already");
  skipAll(page);
  assert.match(page.html(), /天亮时恢复：1号 中毒（普卡）/);
  await toDay(page);
  assert.equal(page.condition(1), "sober");
});

test("a condition changed by hand after its source died is not touched when the death is taken back", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("小恶魔", 5);
  page.mark(5, "夜里死亡");
  assert.equal(page.condition(1), "sober");
  page.player(1).condition = "drunk";
  page.render();
  page.mark(5, "夜里死亡");
  assert.deepEqual([page.status(5), page.condition(1)], ["alive", "drunk"]);
});

test("亡骨魔: a minion killed poisons one of the townsfolk next to him", async (t) => {
  const page = await open(t, { ...SEATS, 4: "亡骨魔" });
  page.choose("亡骨魔", 5);
  assert.deepEqual(page.rows(), ["5号 投毒者: 夜里死亡 没有死亡"]);
  page.mark(5, "夜里死亡");
  assert.deepEqual(page.rows(), ["5号 投毒者: 夜里死亡* 没有死亡", "6号 洗衣妇: 中毒", "3号 占卜师: 中毒"]);
});

test("亡骨魔: the minion he kills keeps the ability, so whom it poisoned stays poisoned until dusk", async (t) => {
  const page = await open(t, { ...SEATS, 4: "亡骨魔" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("亡骨魔", 5);
  assert.doesNotMatch(page.step(), /同时恢复/);
  page.mark(5, "夜里死亡");
  assert.equal(page.condition(1), "poisoned");
  await toDay(page);
  assert.equal(page.condition(1), "poisoned");
  await toNight(page, 3);
  assert.equal(page.condition(1), "sober");
});

test("亡骨魔 dies himself: the minion he killed no longer keeps the ability", async (t) => {
  const page = await open(t, { ...SEATS, 4: "亡骨魔", 7: "赌徒" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("亡骨魔", 5);
  page.mark(5, "夜里死亡");
  page.player(4).status = "executed";
  confirmAll(page);
  assert.match(page.html(), /天亮时恢复：1号 中毒（投毒者）/);
  await toDay(page);
  assert.equal(page.condition(1), "sober");
});

test("亡骨魔 poisoned: the minion he killed has no ability either, and neither do the neighbours stay poisoned", async (t) => {
  const page = await open(t, { ...SEATS, 4: "亡骨魔", 7: "旅店老板" });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.choose("亡骨魔", 5);
  page.mark(5, "夜里死亡");
  page.mark(6, "中毒");
  assert.deepEqual([page.condition(1), page.condition(6)], ["poisoned", "poisoned"]);
  page.choose("旅店老板", 4, 2);
  assert.match(page.step(), /他醉酒时，1号、6号同时恢复/);
  page.mark(4, "醉酒");
  assert.deepEqual([page.condition(1), page.condition(6), page.status(5)], ["sober", "sober", "night-dead"]);
  page.mark(4, "醉酒");
  assert.deepEqual([page.condition(1), page.condition(6)], ["poisoned", "poisoned"]);

  // Drunk until dusk: 投毒者's poison of the night has worn off by then, 亡骨魔's own goes on.
  page.mark(4, "醉酒");
  await toDay(page);
  assert.deepEqual([page.condition(1), page.condition(6)], ["sober", "sober"]);
  await toNight(page, 3);
  assert.deepEqual([page.condition(1), page.condition(6), page.condition(4)], ["sober", "poisoned", "sober"]);
});

test("普卡 poisoned after his choice: his last victim recovers and has nothing to die of", async (t) => {
  const page = await open(t, { ...SEATS, 4: "普卡" });
  page.choose("普卡", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 3);
  page.choose("投毒者", 4);
  page.mark(4, "中毒");
  assert.equal(page.condition(1), "sober");
  page.goTo("普卡");
  assert.deepEqual(page.rows(), ["4号 普卡: "]);
  assert.match(page.step(), /已中毒：1号暂时恢复，等他好了会重新中毒/);
});

test("方古 on an outsider: 方古 dies instead, so nobody is asked to mark the outsider", async (t) => {
  const page = await open(t, { ...SEATS, 2: "酒鬼", 4: "方古" });
  page.choose("方古", 2);
  assert.deepEqual(page.rows(), ["2号 酒鬼: 夜里死亡 没有死亡"], "it works once a game: the second one dies");
  assert.match(page.step(), /他是外来者：成功时由别人代替他死亡/);
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /还没标记死亡/);

  page.goTo("方古");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "3");
  assert.doesNotMatch(page.step(), /代替他死亡，请/);
  page.tap("guide-done");
  assert.match(page.html(), /3号还没标记死亡/);
});

test("铠甲骑士: the first player dies, the minion next to the second may, the second does not", async (t) => {
  const page = await open(t, { ...SEATS, 4: "铠甲骑士" });
  const field = page.state.roles.find((role) => role.id === "r192").abilityData.interactionSchema.target.fields;
  const record = () => page.player(4).roleInfo.records[0].targetEntries;
  // As recorded before there was a place for the minion.
  const [added] = field.splice(2);
  assert.deepEqual([added.key, added.required], ["minion_seat", false]);
  page.choose("铠甲骑士", 1, 6);
  page.tap("guide-done");
  const before = structuredClone(record());
  assert.deepEqual([before[0].seat1, before[0].seat2], ["1", "6"]);
  field.push(added);
  page.render();
  assert.deepEqual(page.notes.normalizeGame(structuredClone(page.current()), 0).players[3].roleInfo.records[0].targetEntries, before);

  assert.match(page.html(), /4号 铠甲骑士 · 1号还没标记死亡/);
  page.goTo("铠甲骑士");
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡 没有死亡"]);
  page.mark(1, "夜里死亡");
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /4号 铠甲骑士 · /, "no minion next to him: 天亮前核对 misses nothing");
  assert.deepEqual(record().map(({ seat1, seat2, minion_seat = "" }) => [seat1, seat2, minion_seat])[0], ["1", "6", ""]);

  // 投毒者 sits next to 6号.
  page.goTo("铠甲骑士");
  page.tap("toggle-seat-picker", "—");
  page.tap("pick-seat", "5");
  assert.deepEqual(record().map(({ seat1, seat2, minion_seat }) => [seat1, seat2, minion_seat])[0], ["1", "6", "5"]);
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡* 没有死亡", "5号 投毒者: 夜里死亡 没有死亡"]);
  page.tap("guide-done");
  assert.match(page.html(), /铠甲骑士 · 5号还没标记死亡/);
  page.goTo("铠甲骑士");
  page.mark(5, "夜里死亡");
  assert.deepEqual([1, 5, 6].map(page.status), ["night-dead", "night-dead", "alive"]);
});

test("画皮: no button for a death that nobody is to see", async (t) => {
  const page = await open(t, { ...SEATS, 6: "画皮" }, { phase: { phaseType: "night", phaseNumber: 1 } });
  page.choose("画皮", 1);
  assert.deepEqual(page.rows(), []);
  assert.match(page.step(), /不要在魔典标死亡/);
  assert.doesNotMatch(page.step(), /让人中毒或醉酒/);
});

test("turning back to an earlier phase neither heals nor poisons again", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  await toDay(page);
  await toNight(page, 2);
  assert.equal(page.condition(1), "poisoned");
  await toDay(page);
  await toNight(page, 3);
  assert.equal(page.condition(1), "sober");
  await toNight(page, 2);
  assert.equal(page.condition(1), "sober", "for the storyteller to set by hand");
});

test("a look back and forth leaves tonight's marks where they were", async (t) => {
  const page = await open(t);
  await toDay(page);
  await toNight(page, 3);
  page.choose("小恶魔", 3);
  page.mark(3, "夜里死亡");
  const { setGamePhase } = await page.load("notes/notes-game-actions.js");
  setGamePhase(page.current(), "day", 2);
  assert.equal(page.current().storyteller.marks.length, 1, "turning back ends nothing");
  await toNight(page, 3);
  page.goTo("小恶魔");
  assert.deepEqual(page.rows(), ["3号 占卜师: 夜里死亡* 没有死亡"]);
  page.mark(3, "夜里死亡");
  assert.equal(page.status(3), "alive");
});

test("a death corrected in the grimoire is no longer the guide's to take back", async (t) => {
  const page = await open(t);
  page.choose("小恶魔", 3);
  page.mark(3, "夜里死亡");
  Object.assign(page.player(3), { status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } });
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "1");
  assert.deepEqual(page.rows(), ["1号 共情者: 夜里死亡 没有死亡"]);
  page.mark(1, "夜里死亡");
  assert.deepEqual([page.status(3), page.player(3).death.cause], ["executed", "execution"]);
});

test("莽夫: whoever chose somebody else after all can be sobered, and the next to choose him gets drunk", async (t) => {
  const page = await open(t, { ...SEATS, 6: "莽夫" });
  page.choose("投毒者", 6);
  page.mark(5, "醉酒");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "1");
  assert.deepEqual(page.rows(), ["5号 投毒者: ", "自己 5号 投毒者: 恢复清醒"]);
  assert.match(page.step(), /标了醉酒，但没有选中 6号 莽夫/);
  page.mark(5, "恢复清醒");
  assert.equal(page.condition(5), "sober");
  assert.deepEqual(page.rows(), ["1号 共情者: 中毒 没有中毒"]);
  page.choose("小恶魔", 6);
  assert.deepEqual(page.rows().filter((row) => /自己/.test(row)), ["自己 4号 小恶魔: 醉酒 没有醉酒"]);
});

test("诺-达鲺 poisons the nearest townsfolk, 莽夫 whoever chose him first", async (t) => {
  const page = await open(t, { 1: "共情者", 2: "投毒者", 3: "占卜师", 4: "诺-达鲺", 5: "莽夫", 6: "洗衣妇", 7: "送葬者" });
  page.choose("诺-达鲺");
  assert.deepEqual(page.rows(), ["6号 洗衣妇: 中毒 没有中毒", "3号 占卜师: 中毒 没有中毒"]);
  page.mark(3, "中毒");
  page.mark(6, "中毒");
  page.choose("占卜师", 5, 1);
  assert.deepEqual(page.rows(), ["自己 3号 占卜师: 醉酒 没有醉酒"]);
  page.mark(3, "醉酒");
  assert.equal(page.condition(3), "drunk");
  await toDay(page);
  await toNight(page, 3);
  assert.deepEqual([page.condition(3), page.condition(6)], ["poisoned", "poisoned"], "the poison lasts as long as the demon");
  page.goTo("诺-达鲺");
  assert.deepEqual(page.rows(), [], "nothing new to mark");

});

test("whoever only acts out an ability marks nobody", async (t) => {
  const page = await open(t, { ...SEATS, 7: { trueRole: "小恶魔", storytellerNotes: "是疯子" } });
  page.goTo("7号 小恶魔");
  page.tap("pick-seat", "3");
  assert.deepEqual(page.rows(), []);
});

test("behind the shield nothing is said and nothing is marked", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  const button = page.buttons().find((item) => item.dataset.notesAction === "guide-mark" && item.textContent === "中毒");
  const { toggleStoryShield } = await page.load("notes/notes-story-shield.js");
  toggleStoryShield(page.current());
  // A button still on the screen when the shield came down: it would take the poison back.
  page.wait(1000);
  page.actions.handleNotesAction(button);
  assert.equal(page.condition(1), "poisoned");
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /guide-mark/);
  await toDay(page);
  page.render();
  // Every role is among the suggestions of a field, whoever is in play.
  assert.doesNotMatch(page.app.innerHTML.replace(/<option[^>]*>/g, ""), /入夜时恢复|guide-mark|共情者|投毒者/);
  toggleStoryShield(page.current());
  page.render();
  assert.match(page.app.innerHTML, /入夜时恢复/);
  // 时间线 is looked at with the players: its 入夜 bar never says who was poisoned.
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.match(page.app.innerHTML, /begin-night/);
  assert.doesNotMatch(page.app.innerHTML, /入夜时恢复/);
});

test("the marks are stored when there are some, cleaned when read, and never published", async (t) => {
  const page = await open(t);
  const { normalizeGame } = page.notes;
  assert.equal("marks" in normalizeGame(structuredClone(page.current()), 0).storyteller, false);
  page.choose("小恶魔", 3);
  page.mark(3, "夜里死亡");
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  const stored = structuredClone(page.current());
  const [dead, poisoned] = stored.storyteller.marks;
  assert.deepEqual(dead, { kind: "dead", playerId: page.player(3).id, by: JSON.stringify([page.player(4).id, "r021"]), night: 2 });
  assert.deepEqual(poisoned, { kind: "poisoned", playerId: page.player(1).id, by: JSON.stringify([page.player(5).id, "r017"]), night: 2, before: "sober" });
  assert.deepEqual(normalizeGame(stored, 0).storyteller.marks, [dead, poisoned]);

  stored.storyteller.marks = [null, { kind: "gone" }, { ...poisoned, before: "?", extra: 1 }, { ...dead, night: "2" }, dead];
  assert.deepEqual(normalizeGame(stored, 0).storyteller.marks, [poisoned, dead].map((mark) => ({ ...mark })));
  assert.equal("marks" in normalizeGame({ ...stored, storyteller: { marks: "x" } }, 0).storyteller, false);
  // Waiting for its source to recover: only what has ended, and only a poisoning, can.
  stored.storyteller.marks = [{ ...poisoned, off: 2, paused: true }, { ...poisoned, paused: true }, { ...poisoned, off: 2, paused: 1 }, { ...dead, off: 2, paused: true }];
  assert.deepEqual(normalizeGame(stored, 0).storyteller.marks, [{ ...poisoned, off: 2, paused: true }, poisoned, { ...poisoned, off: 2 }, { ...dead, off: 2 }]);
  assert.doesNotThrow(() => normalizeGame({ ...stored, storyteller: null }, 0));

  const { createSharePayload } = await page.load("notes/notes-share.js");
  const { projectBoard } = await page.load("notes/notes-board.js");
  for (const text of [JSON.stringify(createSharePayload(page.current())), JSON.stringify(projectBoard(page.current()))]) {
    // As a word: the ids are random, and one may have these letters in it.
    assert.doesNotMatch(text, /"marks"|poisoned|\br017\b|小恶魔/);
  }
});

test("a new deal forgets the marks", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.tap("random-assign-roles");
  assert.equal(page.current().storyteller.marks, undefined);
  assert.ok(page.current().players.every((player) => player.condition === "sober"));
});

test("the others are dealt again: whom the old 投毒者 had poisoned among the travellers recovers", async (t) => {
  const page = await open(t, SEATS, { setup: { scriptMode: "free", playerCount: 8 } });
  Object.assign(page.player(8), { isTraveller: true, seatType: "traveller", condition: "sober" });
  page.render();
  page.choose("投毒者", 8);
  page.mark(8, "中毒");
  page.tap("random-assign-roles");
  assert.equal(page.condition(8), "sober");
  assert.equal(page.current().storyteller.marks, undefined);
});

/** What the row of a seat says beside its buttons. */
const noteOf = (page, seat) => page.html().split('<div class="story-guide-mark"').slice(1)
  .map((row) => row.split("</div>")[0]).find((row) => row.includes(`<strong>${seat}号`))?.match(/<\/strong><span>([^<]*)/)?.[1] || "";

test("恶魔选中的人自己的能力可能让他不死：写在按钮旁边，不替说书人决定", async (t) => {
  const page = await open(t, { ...SEATS, 1: "士兵", 2: "镇长", 3: "水手" }, { roles: [...roles, readRole("r012")] });
  page.choose("小恶魔", 1);
  assert.equal(noteOf(page, 1), "士兵：恶魔的负面能力对他无效");
  assert.deepEqual(page.rows(), ["1号 士兵: 夜里死亡 没有死亡"], "both buttons are there, neither is pressed");
  page.tap("guide-done");
  assert.match(page.html(), /1号还没标记死亡/, "and it is still asked for");
  page.goTo("小恶魔");
  page.mark(1, "夜里死亡");
  assert.equal(page.status(1), "night-dead");
  assert.equal(noteOf(page, 1), "", "decided: nothing more to say");
  page.mark(1, "没有死亡");

  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "2");
  assert.equal(noteOf(page, 2), "镇长：如果他在夜晚即将死亡，可能会有一名其他玩家代替他死亡");
  await byHand(page, 3, "condition", "drunk");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "3");
  assert.equal(noteOf(page, 3), "水手：他不会死亡，但他已醉酒，能力可能无效");
  await byHand(page, 3, "condition", "sober");
  await byHand(page, 3, "storytellerNotes", "失去能力");
  assert.equal(noteOf(page, 3), "水手：他不会死亡，但标了失去能力，可能无效");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "7");
  assert.equal(noteOf(page, 7), "", "送葬者 has nothing of the kind");
});

test("只对恶魔有效的，别人选他时不提；只是以为自己是士兵的也不提；恶魔下毒时提", async (t) => {
  const page = await open(t, { 1: "士兵", 2: { trueRole: "士兵", storytellerNotes: "是酒鬼" }, 3: "占卜师", 4: "普卡", 5: "投毒者", 6: "刺客", 7: "水手" },
    { roles: [...roles, ...["r015", "r042"].map(readRole)] });
  page.choose("普卡", 1);
  assert.deepEqual(page.rows(), ["1号 士兵: 中毒 没有中毒"]);
  assert.equal(noteOf(page, 1), "士兵：恶魔的负面能力对他无效");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "2");
  assert.equal(noteOf(page, 2), "");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "7");
  assert.equal(noteOf(page, 7), "", "水手 can be poisoned");
  page.choose("投毒者", 1);
  assert.equal(noteOf(page, 1), "");
  page.choose("刺客", 7);
  assert.equal(noteOf(page, 7), "", "dies whatever keeps him from dying");
});

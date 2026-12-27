// 夜间向导（notes-storyteller-guide.js）和一键天亮 / 入夜，按钮在渲染出来的页面上点（fixtures/guide-page.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const readRole = (id) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8"));
const roles = ["r001", "r002", "r004", "r005", "r006", "r007", "r009", "r017", "r018", "r021", "r024", "r026", "r036", "r053", "r139", "r182", "r188", "r248", "r254", "r258", "r212", "r319", "r370", "r374", "r396", "r425", "r477", "r506", "r509", "r524", "r533", "r536", "r579", "r608", "r645", "r656", "r700", "r1965"].map(readRole);

const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };

const loadGuide = (t, seats = SEATS, phase = undefined) => openGuide(t, { roles, seats, phase });

const entry = (player, section) => player.roleInfo.records.find((record) => record.phaseNumber === 2)[`${section}Entries`][0];
const stepOf = (page, seat, roleId) => JSON.stringify([page.player(seat).id, roleId]);
const skipAll = (page) => { while (!/都处理完了/.test(page.title())) page.tap("guide-skip"); };

test("a step shows the ability's own fields, and what is tapped goes into the player's ability record", async (t) => {
  const page = await loadGuide(t);
  page.goTo("占卜师");
  assert.match(page.step(), /data-notes-action="toggle-seat-picker"/);
  assert.match(page.step(), /data-notes-action="pick-seat"/, "the seats of the first empty field are open");
  assert.doesNotMatch(page.step(), /data-target-seat/, "no second, written target");

  page.tap("pick-seat", "4");
  page.tap("pick-seat", "6");
  assert.deepEqual(entry(page.player(3), "target"), { seat1: "4", seat2: "6" });
  assert.equal(page.message(), "", "nothing to tell before there is an answer");

  page.tap("apply-roleinfo-suggestion", "是");
  assert.equal(entry(page.player(3), "result").has_demon, "yes");
  assert.equal(page.message(), "是", "实际告知 follows the record");
  assert.deepEqual(page.nights()[2]?.steps?.[stepOf(page, 3, "r006")]?.message, undefined);

  page.tap("guide-show");
  assert.equal(page.dialogs.shown[0].children[0].textContent, "是");
  page.wait(1000);
  page.tap("guide-done");
  assert.notEqual(page.title(), "");
  assert.ok(!page.title().includes("占卜师"));
  assert.deepEqual(page.nights()[2].steps[stepOf(page, 3, "r006")], { status: "done" }, "the words of the record are not kept as rewritten");
});

test("a placeholder reminder (1, 。, Text, 无) shows the ability text, a real one stays", async (t) => {
  const page = await loadGuide(t);
  const empath = page.state.roles.find((role) => role.name === "共情者");
  for (const placeholder of ["1", "。", "Text", "无"]) {
    empath.otherNightReminder = placeholder;
    page.render();
    page.goTo("共情者");
    assert.ok(page.step().includes(`<p class="story-guide-reminder">${empath.ability}</p>`), placeholder);
  }
  empath.otherNightReminder = "给他看手势。";
  page.render();
  assert.match(page.step(), /<p class="story-guide-reminder">给他看手势。<\/p>/);
});

test("实际告知: rewritten by hand it stays, and can go back to what the record says", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  assert.equal(page.message(), "0");
  page.type("data-message-text", "比 1");
  page.render();
  assert.equal(page.message(), "比 1");
  assert.match(page.step(), /已手改/);

  page.tap("guide-done");
  page.goTo("共情者");
  assert.equal(page.message(), "比 1", "confirming keeps the words");
  page.tap("guide-auto", "改回按记录：0");
  assert.equal(page.message(), "0");
  assert.ok(page.title().includes("共情者"), "stays on the step");
  assert.doesNotMatch(page.step(), /已手改/);
  assert.equal(entry(page.player(1), "result").count, "0", "the record itself was never changed");
});

test("typed back to what the record says, the words count as the record's own; skipping keeps what was written", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  page.type("data-message-text", "0");
  page.tap("guide-done");
  assert.deepEqual(page.nights()[2].steps[stepOf(page, 1, "r005")], { status: "done" });

  page.goTo("占卜师");
  page.type("data-message-text", "再选一次");
  page.tap("guide-skip");
  assert.deepEqual(page.nights()[2].steps[stepOf(page, 3, "r006")], { status: "skip", message: "再选一次" });
  page.goTo("占卜师");
  assert.equal(page.message(), "再选一次");
});

test("typing in an ability field is not redrawn: 实际告知 follows along, unless rewritten by hand", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 2: "数学家" });
  page.goTo("数学家");
  assert.equal(page.type("data-roleinfo-field", "2"), "2", "the field on the page has it at once");
  assert.equal(entry(page.player(2), "result").count, "2");
  page.type("data-message-text", "看手势");
  page.render();
  assert.equal(page.type("data-roleinfo-field", "3"), "看手势");
});

test("what the player never learns is recorded, not told", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "驱魔人", 7: "水手" });
  page.goTo("驱魔人");
  page.tap("pick-seat", "4");
  page.tap("set-roleinfo-field", "是");
  assert.equal(entry(page.player(6), "result").hit_demon, "yes");
  assert.equal(page.message(), "");
  assert.match(page.step(), /<summary>告知玩家（可选）<\/summary>/);
  page.tap("guide-show");
  assert.equal(page.dialogs.shown.length, 0);
  assert.equal(page.dialogs.alert.length, 1);
  page.goTo("水手");
  page.tap("pick-seat", "4");
  page.tap("set-roleinfo-field", "自己");
  assert.equal(page.message(), "");

  // Nobody has decided about this field: it is not brought in either, but the place to write is open.
  delete page.state.roles.find((role) => role.name === "共情者").abilityData.interactionSchema.result.fields[0].told;
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  assert.equal(page.message(), "");
  assert.doesNotMatch(page.step(), /告知玩家（可选）/);
  assert.match(page.step(), /写下要给玩家看的话/);
});

test("half an answer is not told, and an unfinished record is pointed out before dawn", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 1 });
  page.goTo("洗衣妇");
  page.tap("apply-roleinfo-suggestion", "7号");
  assert.equal(page.message(), "", "one seat with its role says who it is");
  page.tap("guide-done");
  page.goTo("共情者");
  page.tap("guide-done");
  page.goTo("厨师");
  page.type("data-message-text", "1");
  page.tap("guide-done");
  skipAll(page);
  assert.match(page.html(), /6号 洗衣妇 · 结果没有填齐/);
  assert.match(page.html(), /1号 共情者 · 没有记录结果/);
  assert.doesNotMatch(page.html(), /2号 厨师 · /, "told in words, as games from before did");

  page.goTo("洗衣妇");
  page.tap("toggle-seat-picker", "—");
  page.tap("pick-seat", "3");
  assert.equal(page.message(), "3号、7号\n送葬者", "by seat number, not the true one first");
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /洗衣妇 · /);
});

test("应给 fills the first seat and opens the next empty one", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 1 });
  page.goTo("洗衣妇");
  page.tap("apply-roleinfo-suggestion", "7号");
  page.tap("pick-seat", "3");
  const { seat1, seat2 } = page.player(6).roleInfo.records[0].resultEntries[0];
  assert.deepEqual([seat1, seat2], ["7", "3"]);
});

/** Writes the names into 真实身份 one after the other, as one edit of the seat. */
async function roleChanger(page) {
  const players = await page.load("notes/notes-player-actions.js");
  return (seat, names, field = "trueRole") => {
    const { id } = page.player(seat);
    players.beginPlayerEdit(id);
    for (const name of [names].flat()) {
      players.updatePlayerField(id, field, name);
      players.persistPlayerDraft(id);
    }
    players.finishPlayerEdit();
    page.render();
  };
}

test("a role that comes in on a later night is asked for its first night, before and after dawn", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 3 });
  const change = await roleChanger(page);
  change(1, "勒西弗");
  assert.deepEqual([page.player(1).newRoleFirstNight, page.player(1).newRoleNight], [true, 3]);
  page.goTo("勒西弗");
  assert.match(page.step(), /赌徒1/);
  assert.match(page.step(), /攻击对象/);

  ["4", "5", "6"].forEach((seat) => page.tap("pick-seat", seat));
  const [record] = page.player(1).roleInfo.records;
  assert.deepEqual([record.phaseNumber, record.resultEntries[0]], [3, { seat1: "4", seat2: "5", seat3: "6" }], "the gamblers are asked for first, not the attack");
  assert.equal(page.message(), "4号、5号、6号", "the attack that was left out holds nothing back");
  page.tap("guide-done");
  assert.doesNotMatch(page.app.innerHTML, /勒西弗[^<]*没有记录目标/);

  // Saved and read again after dawn, the night is still known; a role that leaves takes it along.
  page.player(1).newRoleFirstNight = false;
  const saved = page.notes.normalizeGame ? page.notes.normalizeGame(structuredClone(page.current())) : page.current();
  assert.equal(saved.players.find((player) => player.seat === 1).newRoleNight, 3);
  change(1, "");
  assert.ok(!page.player(1).newRoleNight);
  assert.ok(!("newRoleNight" in page.notes.createDefaultPlayer(9)), "nothing new in a player who never changed");

  // By day it is the coming night. On day 1 only a role that replaces another one is new: the seats may still be filled in.
  Object.assign(page.current(), { phaseType: "day", phaseNumber: 1 });
  change(1, ["共情者", "勒西弗"]);
  assert.ok(!page.player(1).newRoleFirstNight);
  // Typed letter by letter, the old name is gone before the new one is a role.
  change(2, ["", "勒", "勒西", "勒西弗"]);
  assert.deepEqual([page.player(2).newRoleFirstNight, page.player(2).newRoleNight], [true, 2]);
});

test("a role that comes in on a later night stands where the other nights have it", async (t) => {
  const id = (name) => roles.find((role) => role.name === name).id;
  const script = {
    id: "s900", name: "夜序测试", roleIds: roles.map((role) => role.id),
    nightOrder: {
      first: ["勒西弗", "投毒者", "洗衣妇", "占卜师"].map(id),
      other: ["投毒者", "小恶魔", "勒西弗", "送葬者", "占卜师"].map(id),
    },
  };
  const page = await openGuide(t, {
    roles, scripts: [script], setup: { scriptMode: "script", scriptId: "s900", playerCount: 7 },
    seats: { 1: "占卜师", 2: "投毒者", 3: "送葬者", 4: "小恶魔" },
  });
  const { getNightOrderRoles } = await page.load("notes/notes-storyteller-night-order.js");
  const order = (phaseNumber, comesIn = "") => {
    Object.assign(page.current(), { phaseNumber });
    Object.assign(page.player(6), { trueRole: comesIn, newRoleFirstNight: Boolean(comesIn) });
    return getNightOrderRoles(page.current()).map((item) => item.role.name + (item.useFirstNightAction ? "（首夜）" : "")).join(" ");
  };
  assert.equal(order(3), "投毒者 小恶魔 送葬者 占卜师");
  assert.equal(order(3, "勒西弗"), "投毒者 小恶魔 勒西弗（首夜） 送葬者 占卜师", "does its first night, in its usual place");
  assert.equal(order(3, "洗衣妇"), "洗衣妇（首夜） 投毒者 小恶魔 送葬者 占卜师", "only the first night has a place for it");
  assert.equal(order(3, "小恶魔"), "投毒者 小恶魔 小恶魔 送葬者 占卜师", "「每个夜晚*」");
  assert.equal(order(3, "共情者"), "投毒者 小恶魔 送葬者 占卜师", "in neither order");
  assert.equal(order(1, "勒西弗"), "勒西弗（首夜） 投毒者（首夜） 占卜师（首夜）", "the first night has its own order");
});

// 自选角色、自由模式 and boards without 夜序 have only the roles themselves to go by.
const withNightOrderRoles = [...roles, ...["r008", "r029", "r042", "r095", "r114", "r4161", "r569"].map(readRole).filter((role) => !roles.some(({ id }) => id === role.id))];
const tonight = async (page, change = {}) => {
  const { getNightOrderRoles } = await page.load("notes/notes-storyteller-night-order.js");
  Object.assign(page.current(), change);
  return getNightOrderRoles(page.current());
};
const names = (items) => items.map((item) => item.role.name).join(" ");

test("without a night order: who does not act on the first night has no step in it", async (t) => {
  const page = await openGuide(t, {
    roles: withNightOrderRoles, phase: { phaseType: "night", phaseNumber: 1 }, setup: { scriptMode: "free", playerCount: 9 },
    seats: { 1: "小恶魔", 2: "僧侣", 3: "刺客", 4: "混沌", 5: "半兽人（逆天）", 6: "守鸦人", 7: "共情者", 8: "洗衣妇", 9: "投毒者" },
  });
  // 混沌 has 「0」 for a first-night reminder, 半兽人（逆天） 「1」: neither says that a 「每个夜晚*」 role acts.
  assert.equal(names(await tonight(page)), "共情者 洗衣妇 投毒者");
  assert.doesNotMatch(page.app.innerHTML, /攻击一名玩家|选择除自己以外的一名玩家/);
  assert.equal(names(await tonight(page, { phaseNumber: 2 })), "小恶魔 僧侣 刺客 混沌 半兽人（逆天） 守鸦人 共情者 投毒者", "the other nights are as before");
});

test("without a night order: a 「每个夜晚*」 role with something of its own on the first night has a step for it", async (t) => {
  const page = await openGuide(t, {
    roles: withNightOrderRoles, phase: { phaseType: "night", phaseNumber: 1 },
    seats: { 1: "卡扎力", 2: "桑芙寂", 3: "小恶魔" },
  });
  assert.equal(names(await tonight(page)), "卡扎力 桑芙寂");
  page.goTo("卡扎力");
  assert.match(page.step(), /让他选择玩家变成邪恶爪牙/);
  page.goTo("桑芙寂");
  assert.match(page.step(), /今晚他不攻击/);
  assert.doesNotMatch(page.step(), /让他攻击一名玩家/);
});

test("without a night order: a role that comes in later acts as on any other night, or has its first night", async (t) => {
  const page = await openGuide(t, {
    roles: withNightOrderRoles, phase: { phaseType: "night", phaseNumber: 3 },
    seats: Object.fromEntries(["小恶魔", "混沌", "刺客", "守鸦人", "洗衣妇", "卡扎力", "共情者"].map((trueRole, index) => [index + 1, { trueRole, newRoleFirstNight: true }])),
  });
  assert.equal((await tonight(page)).map((item) => item.role.name + (item.useFirstNightAction ? "（首夜）" : "")).join(" "),
    "小恶魔 混沌 刺客 守鸦人 洗衣妇（首夜） 卡扎力（首夜） 共情者（首夜）");
  page.goTo("小恶魔");
  assert.match(page.step(), /攻击一名玩家/);
  page.goTo("混沌");
  assert.ok(page.step().includes(withNightOrderRoles.find((role) => role.name === "混沌").otherNightReminder.slice(0, 12)), "not the text that stands in for 「0」");
});

test("without a night order: on the first night a death sets off what it does; by day abilities in use stay listed", async (t) => {
  const page = await openGuide(t, {
    roles: withNightOrderRoles, phase: { phaseType: "night", phaseNumber: 1 },
    seats: { 1: "守鸦人", 2: "造谣者", 3: "小恶魔", 4: "共情者" },
  });
  assert.equal(names(await tonight(page)), "共情者");
  page.player(1).status = "night-dead";
  const [raven] = await tonight(page);
  assert.deepEqual([raven.role.name, raven.dormantReason], ["守鸦人", ""]);
  page.player(1).status = "alive";
  assert.equal(names(await tonight(page, { phaseType: "day" })), "守鸦人 造谣者 共情者", "造谣者 speaks on the first day");
});

// Roles whose text tells of something that happens after a death, an execution, a nomination, or on a later night only.
const laterRoles = ["r237", "r338", "r363", "r394", "r662", "r688", "r233"].map(readRole);

test("without a night order: a role set off by a death, an execution or a nomination waits for it", async (t) => {
  const page = await openGuide(t, {
    roles: [...withNightOrderRoles, ...laterRoles], phase: { phaseType: "night", phaseNumber: 1 }, setup: { scriptMode: "free", playerCount: 9 },
    seats: { 1: "共情者", ...Object.fromEntries(laterRoles.map((role, index) => [index + 2, role.name])) },
  });
  assert.equal(names(await tonight(page)), "共情者");
  assert.doesNotMatch(page.app.innerHTML, /如果煞星死亡|如果恶魔杀死了报丧女妖/);
  const second = await tonight(page, { phaseNumber: 2 });
  assert.equal(names(second), "共情者 养蛊人 磁感实验员 煞星 邮差 落叶 清洁工 报丧女妖");
  assert.deepEqual(second.filter((item) => item.dormantReason).map((item) => `${item.role.name}${item.dormantReason}`),
    ["磁感实验员", "煞星", "报丧女妖"].map((name) => `${name}死亡当晚才唤醒`));

  // 磁感实验员 acts on the very night after the execution, 养蛊人 / 邮差 / 落叶 「即使你已死亡」.
  for (const seat of [2, 3, 5, 6]) page.player(seat).status = "executed";
  Object.assign(page.player(4), { status: "night-dead" });
  Object.assign(page.player(8), { status: "night-dead" });
  assert.deepEqual((await tonight(page)).filter((item) => item.dormantReason), []);
  page.render();
  page.goTo("报丧女妖");
  assert.match(page.step(), /报丧女妖觉醒了/, "the reminder is one of the other nights");

  // A death on the first night already sets it off.
  for (const seat of [2, 3, 5, 6, 8]) page.player(seat).status = "alive";
  assert.equal(names(await tonight(page, { phaseNumber: 1 })), "共情者 煞星");
});

test("梅花, 妖狐, 无常…: the night their own death sets something off, the step is not greyed as 已死亡", async (t) => {
  const setOffByDeath = ["r646", "r430", "r634", "r235", "r066"].map(readRole);
  const page = await openGuide(t, {
    roles: [...roles, ...setOffByDeath],
    seats: { ...Object.fromEntries(setOffByDeath.map((role, index) => [index + 1, { trueRole: role.name, status: index ? "executed" : "night-dead" }])), 6: { trueRole: "共情者", status: "night-dead" }, 7: "小恶魔" },
  });
  const steps = await tonight(page);
  assert.deepEqual(steps.filter((item) => item.dormantReason).map((item) => `${item.role.name}${item.dormantReason}`), ["共情者已死亡"]);
  for (const { name, otherNightReminder } of setOffByDeath) {
    page.goTo(name);
    assert.ok(page.step().includes(otherNightReminder), name);
    assert.doesNotMatch(page.step(), /story-night-dormant">已死亡/, name);
    page.tap("guide-done");
  }
  page.goTo("共情者");
  page.tap("guide-done");
  assert.deepEqual([...new Set(page.app.innerHTML.match(/[^>]*已行动，请核对已死亡/g))].map((text) => text.trim().split(" ")[1]), ["共情者"]);
});

test("异教徒: who knows of him on the first night, the side he joins on a later one, and he is told", async (t) => {
  const heretic = readRole("r715");
  const page = await openGuide(t, { roles: [...roles, heretic], phase: { phaseType: "night", phaseNumber: 1 }, seats: { 1: "异教徒", 2: "小恶魔", 3: "投毒者" } });
  page.goTo("异教徒");
  assert.match(page.step(), /得知他是异教徒的邪恶玩家/);
  assert.doesNotMatch(page.step(), /加入的阵营/);
  page.current().phaseNumber = 2;
  page.render();
  page.goTo("异教徒");
  assert.doesNotMatch(page.step(), /得知他是异教徒的邪恶玩家/);
  page.tap("set-roleinfo-field", "坏");
  assert.deepEqual(entry(page.player(1), "result"), { team: "evil" });
  assert.match(page.message(), /你现在的阵营：邪恶/);
});

test("煞星, 磁感实验员 and 养蛊人: who dies of it goes into the record, and an empty night is not missing", async (t) => {
  const page = await openGuide(t, {
    roles: [...roles, ...laterRoles],
    seats: { 1: { trueRole: "煞星", status: "executed" }, 2: { trueRole: "磁感实验员", status: "executed" }, 3: { trueRole: "养蛊人", status: "executed" }, 4: "小恶魔" },
  });
  for (const [seat, name] of [[1, "煞星"], [2, "磁感实验员"], [3, "养蛊人"]]) {
    page.goTo(name);
    page.tap("guide-done");
    assert.doesNotMatch(page.app.innerHTML, new RegExp(`${name}[^<]*没有记录`));
    page.goTo(name);
    if (!/data-notes-action="pick-seat"/.test(page.step())) page.tap("toggle-seat-picker");
    page.tap("pick-seat", "5");
    assert.deepEqual(entry(page.player(seat), "result"), { seat: "5" }, name);
    assert.equal(page.message(), "", "the player is not told");
  }
});

test("邮差 is asked for from the first day on; what was noted in a phase that has no place for it now stays in sight", async (t) => {
  const page = await openGuide(t, {
    roles: [...roles, ...laterRoles], phase: { phaseType: "day", phaseNumber: 1 }, seats: { 1: "邮差", 2: "落叶" },
  });
  const { buildRoleInfoForm } = await page.load("notes/notes-role-info-form.js");
  const { getRoleInfoSummary } = await page.load("notes/notes-role-info.js");
  const rows = (name, records, phase) => buildRoleInfoForm({
    abilityData: laterRoles.find((role) => role.name === name).abilityData, roleInfo: { records }, player: { status: "alive" }, game: phase,
  }).rows.map((row) => `${row.phaseType}${row.phaseNumber} ${row.cells.map((cell) => cell.value).filter(Boolean).join()}`.trim());
  const day = (phaseNumber) => ({ phaseType: "day", phaseNumber });
  assert.deepEqual(rows("邮差", [], day(1)), ["day1"]);
  assert.deepEqual(rows("落叶", [], day(1)), [], "grown on the fourth night at the earliest");
  assert.deepEqual(rows("落叶", [], day(2)), ["night2"]);

  // Saved when both were listed on every night.
  const night1 = (targetEntry) => [{ phaseType: "night", phaseNumber: 1, targetEntries: [targetEntry], resultEntries: [{}] }];
  assert.deepEqual(rows("邮差", night1({ seat: "3", request: "谁是恶魔" }), day(3)), ["night1 3,谁是恶魔", "day3"]);
  assert.deepEqual(rows("落叶", night1({ growth: "yes" }), day(3)), ["night1 yes"]);
  Object.assign(page.player(1), { claim: "邮差", roleInfo: { version: 3, roleId: "r394", records: night1({ seat: "3", request: "谁是恶魔" }) } });
  assert.match(getRoleInfoSummary(page.player(1), page.current()), /N1 3,谁是恶魔/);
});

test("a demon with something of its own on the first night is not asked for its attack then", async (t) => {
  const demonIds = { 卡扎力: "r095", 堤丰之首: "r683", 孺蚀公: "r839", 丧尸: "r3326" };
  const demons = Object.values(demonIds).map(readRole);
  const page = await openGuide(t, {
    roles: [...roles.filter(({ id }) => !Object.values(demonIds).includes(id)), ...demons, readRole("r2729")], phase: { phaseType: "night", phaseNumber: 1 },
    seats: { ...Object.fromEntries(Object.keys(demonIds).map((name, index) => [index + 1, name])), 5: "顺直大帝" },
  });
  const reminders = { 卡扎力: /变成邪恶爪牙/, 堤丰之首: /变成邪恶的爪牙/, 孺蚀公: /可以选择一种状态/, 丧尸: /展示两个伪装/ };
  for (const name of Object.keys(demonIds)) {
    page.goTo(name);
    assert.match(page.step(), reminders[name]);
    assert.doesNotMatch(page.step(), /攻击对象|选择对象|data-notes-action="pick-seat"/, name);
    page.tap("guide-done");
    assert.doesNotMatch(page.app.innerHTML, new RegExp(`${name}[^<]*没有记录目标`));
  }
  page.goTo("顺直大帝");
  assert.match(page.step(), /所有外来者玩家/);

  page.current().phaseNumber = 2;
  page.render();
  page.goTo("卡扎力");
  assert.match(page.step(), /攻击对象[\s\S]*data-notes-action="pick-seat"/, "from the second night on as before");

  // An attack noted on the first night of an older game stays.
  page.player(1).roleInfo = { version: 3, roleId: "r095", records: [{ phaseType: "night", phaseNumber: 1, targetEntries: [{ seat: "6" }], resultEntries: [{}] }] };
  page.current().phaseNumber = 1;
  page.render();
  page.goTo("卡扎力");
  assert.match(page.step(), /攻击对象[\s\S]*6/);
});

test("the first night without assigned roles: a night order decides, else the roles that act in it", async (t) => {
  const id = (name) => withNightOrderRoles.find((role) => role.name === name).id;
  const roleIds = ["小恶魔", "僧侣", "投毒者", "守鸦人"].map(id);
  const script = { id: "s900", name: "没有夜序", roleIds };
  const ordered = { id: "s901", name: "有夜序", roleIds, nightOrder: { first: ["小恶魔", "投毒者"].map(id), other: ["投毒者", "僧侣", "小恶魔"].map(id) } };
  const page = await openGuide(t, {
    roles: withNightOrderRoles, scripts: [script, ordered], phase: { phaseType: "night", phaseNumber: 1 }, seats: {},
    setup: { scriptMode: "script", scriptId: "s900", playerCount: 7 },
  });
  assert.equal(names(await tonight(page)), "投毒者");
  assert.equal(names(await tonight(page, { scriptId: "s901" })), "小恶魔 投毒者");
  Object.assign(page.player(1), { trueRole: "小恶魔" });
  Object.assign(page.player(2), { trueRole: "僧侣" });
  assert.equal(names(await tonight(page)), "小恶魔", "whoever the board puts in its first night stays there");
});

test("新入场: put back to the role it was, dealt or cleared again, a seat is as before; a traveller has a first night", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 3 });
  const change = await roleChanger(page);
  const mark = (seat) => [page.player(seat).newRoleFirstNight, page.player(seat).newRoleNight];
  const before = page.current().timeline.length;
  for (const names of [["勒西弗", "洗衣妇"], ["", "洗", "洗衣妇"]]) {
    change(6, names);
    assert.deepEqual(mark(6), [false, undefined]);
  }
  assert.equal(page.current().timeline.length, before, "changed and changed back is not an update");
  // In two edits, and with another seat changed in between; a role that is new itself stays new.
  change(6, "勒西弗");
  change(7, "共情者");
  assert.deepEqual([mark(6), mark(7)], [[true, 3], [true, 3]]);
  change(6, "洗衣妇");
  assert.deepEqual([mark(6), mark(7)], [[false, undefined], [true, 3]]);
  page.current().phaseType = "day";
  change(7, ["勒西弗", "共情者"]);
  assert.deepEqual(mark(7), [true, 3]);

  const storyteller = await page.load("notes/notes-storyteller-actions.js");
  storyteller.assignRandomStorytellerRoles();
  page.current().players.forEach((player) => assert.ok(player.trueRole && !player.newRoleFirstNight && !player.newRoleNight));
  const dealt = page.player(1).trueRole;
  change(1, dealt === "勒西弗" ? "共情者" : "勒西弗");
  assert.deepEqual(mark(1), [true, 4]);
  storyteller.clearStorytellerAssignments();
  assert.ok(!page.player(1).newRoleNight);
  change(1, dealt);
  assert.deepEqual(mark(1), [true, 4], "cleared since, so it is not the role that was there");

  page.state.roles.push({ id: "r-thief", name: "测试窃贼", type: "traveller" });
  const { addTravellerToGame } = await page.load("notes/notes-game-actions.js");
  assert.equal(addTravellerToGame("测试窃贼"), true);
  assert.deepEqual(mark(8), [true, 4], "by day: the coming night");
});

test("a true role filled in by hand leaves a game that reads back the same, so cloud sync sees no change", async (t) => {
  const cases = {
    "filled in on the first night": [1, (change) => change(1, "勒西弗")],
    "changed on a later night": [3, (change) => change(1, "勒西弗")],
    "cleared": [3, (change) => { change(1, "勒西弗"); change(1, ""); }],
    "the mark taken off": [3, (change) => { change(1, "勒西弗"); change(1, false, "newRoleFirstNight"); }],
  };
  for (const [name, [phaseNumber, edit]] of Object.entries(cases)) {
    // One page per test: loadGuide puts the globals back when its test ends.
    await t.test(name, async (t) => {
      const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber });
      const { getGameDigest } = await page.load("notes/notes-cloud-merge.js");
      const read = () => page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
      Object.assign(page.current(), read());
      edit(await roleChanger(page));
      const expected = getGameDigest(read());
      assert.equal(getGameDigest(page.current()), expected);
      // Written as null for a while.
      const [player] = page.current().players;
      if (!player.newRoleNight) {
        player.newRoleNight = null;
        assert.equal(getGameDigest(read()), expected);
      }
    });
  }
});

test("枯木教徒: after the third night a blank choice is not pointed out", async (t) => {
  const page = await loadGuide(t, { 1: "枯木教徒", 2: "占卜师" }, { phaseType: "night", phaseNumber: 4 });
  page.goTo("枯木教徒");
  assert.match(page.step(), /祭品（前三夜）/);
  assert.doesNotMatch(page.step(), /伪装/);
  page.tap("guide-done");
  page.goTo("占卜师");
  page.tap("guide-done");
  const review = page.html();
  assert.match(review, /占卜师[^<]*没有记录目标/);
  assert.doesNotMatch(review, /枯木教徒[^<]*没有记录目标/);
});

test("点指兵兵: choosing nobody, as it may, is not pointed out", async (t) => {
  const page = await loadGuide(t, { 1: "点指兵兵", 2: "占卜师" }, { phaseType: "night", phaseNumber: 3 });
  page.player(1).roleInfo.records = [{ phaseType: "night", phaseNumber: 3, targetEntries: [], resultEntries: [{ count: "0" }] }];
  for (const name of ["点指兵兵", "占卜师"]) {
    page.goTo(name);
    page.tap("guide-done");
  }
  assert.match(page.html(), /占卜师[^<]*没有记录目标/);
  assert.doesNotMatch(page.html(), /点指兵兵[^<]*没有/);
});

test("三叶草: more than three deaths can be guessed in one night, each player once", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "三叶草" });
  page.goTo("三叶草");
  ["1", "2", "3"].forEach((seat) => page.tap("pick-seat", seat));
  page.tap("add-roleinfo-row");
  page.tap("toggle-seat-picker", "—");
  ["4", "5"].forEach((seat) => page.tap("pick-seat", seat));
  const record = page.player(6).roleInfo.records.find((item) => item.phaseNumber === 2);
  assert.deepEqual(record.targetEntries.flatMap((item) => Object.values(item)).filter(Boolean), ["1", "2", "3", "4", "5"]);
  const open = page.step().slice(page.step().indexOf('data-notes-action="pick-seat"') - 200);
  const option = (seat) => open.match(new RegExp(`<button[^>]*data-notes-action="pick-seat"[^>]*value="${seat}"[^>]*>`))[0];
  assert.match(option(1), /\bdisabled\b/, "a player guessed on the first row cannot be guessed again on the second");
  assert.doesNotMatch(option(7), /\bdisabled\b/);
});

test("空中飞人 is told which player is of which type; a type nobody has is left out", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "空中飞人" });
  page.goTo("空中飞人");
  assert.equal(page.message(), "");
  if (!page.buttons().some((button) => button.dataset.notesAction === "pick-seat")) page.tap("toggle-seat-picker", "—");
  ["7", "1", "5"].forEach((seat) => page.tap("pick-seat", seat));
  assert.equal(page.message(), "", "not before the demon is filled in too");
  page.tap("pick-seat", "4");
  assert.equal(page.message(), "镇民：7号\n外来者：1号\n爪牙：5号\n恶魔：4号", "by type, not by seat");

  const { fields } = roles.find((role) => role.id === "r370").abilityData.interactionSchema.result;
  const told = (values) => page.guide.formatToldMessage({ rows: [{ cells: fields.map((field) => ({ field, section: "result", value: values[field.key] || "" })) }] });
  assert.equal(told({ townsfolk: "7", minion: "5", demon: "4" }), "镇民：7号\n爪牙：5号\n恶魔：4号");
  assert.equal(told({ townsfolk: "7", outsider: "1", demon: "4" }), "", "a minion is always in play");
  assert.equal(told({}), "");
});

test("巫师学徒: any of the four character types, or none of them", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "巫师学徒" });
  page.goTo("巫师学徒");
  const types = page.buttons().filter((button) => button.dataset.roleinfoField === "character_type");
  assert.deepEqual(types.map((button) => button.value), ["townsfolk", "outsider", "minion", "demon"], "标记 is no character type");
  assert.equal(page.step().match(/notes-roleinfo-field--wide/g).length, 4, "the names do not fit in half a row");

  page.tap("set-roleinfo-field", "爪牙");
  assert.equal(page.message(), "爪牙", "one type is enough");
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /巫师学徒[^<]*没有填齐/, "nor is the rest pointed out at dawn");
  page.goTo("巫师学徒");
  page.tap("set-roleinfo-field", "都没有");
  assert.equal(page.message(), "都没有");
  page.tap("set-roleinfo-field", "都没有");
  assert.equal(page.message(), "");
  page.tap("guide-done");
  assert.match(page.html(), /巫师学徒[^<]*没有记录结果/, "no answer at all is");
});

test("毒舞者: told the role each time somebody else is poisoned, never the seat; a night without a change is fine", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 5: "毒舞者" });
  page.goTo("毒舞者");
  assert.match(page.step(), /没有换人，不用唤醒他/);
  page.tap("guide-done");
  skipAll(page);
  assert.doesNotMatch(page.html(), /毒舞者[^<]*没有/);

  const record = { phaseType: "night", phaseNumber: 2, targetEntries: [], resultEntries: [{ role: "厨师", seat: "2" }, { role: "占卜师", seat: "3" }] };
  page.player(5).roleInfo.records = [record];
  page.goTo("毒舞者");
  assert.equal(page.message(), "厨师\n占卜师", "two changes in one night, in their order");
});

test("赝品: told whose ability it has, or chooses a minion when there is no other", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 5: "赝品" }, { phaseType: "night", phaseNumber: 1 });
  const records = (target, result) => {
    page.player(5).roleInfo.records = [{ phaseType: "night", phaseNumber: 1, targetEntries: [target], resultEntries: [result] }];
    page.render();
    page.goTo("赝品");
    const message = page.message();
    page.tap("guide-done");
    return message;
  };
  page.goTo("赝品");
  assert.match(page.step(), /如果没有其他爪牙在场/);
  assert.equal(records({}, { ability_role: "投毒者" }), "投毒者");
  assert.doesNotMatch(page.html(), /赝品[^<]*没有/);
  assert.equal(records({ role: "男爵" }, {}), "", "its own choice is not news");
  assert.doesNotMatch(page.html(), /赝品[^<]*没有/);
});

test("讲师: who it was and what they did wrong are told together", async (t) => {
  const page = await loadGuide(t);
  const { fields } = roles.find((role) => role.id === "r182").abilityData.interactionSchema.result;
  const told = (values) => page.guide.formatToldMessage({ rows: [{ cells: fields.map((field) => ({ field, section: "result", value: values[field.key] || "" })) }] });
  assert.equal(told({ seat: "3", note: "投错了票" }), "3号\n投错了票");
  assert.equal(told({ seat: "3" }), "");
  assert.equal(told({ note: "投错了票" }), "");
});

test("怀璧者: the demon may choose any character, though the label says 恶魔", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: { trueRole: "怀璧者", status: "executed" } });
  page.goTo("怀璧者");
  assert.match(page.step(), /恶魔选择的角色/);
  const { getRoleFieldCandidates } = await page.load("notes/notes-role-info-fields.js");
  const [field] = page.state.roles.find((role) => role.name === "怀璧者").abilityData.interactionSchema.target.fields;
  const types = getRoleFieldCandidates(field, page.state.roles).map((role) => role.type);
  assert.deepEqual([...new Set(types)].sort(), ["demon", "minion", "outsider", "townsfolk"]);
});

test("雏菊: the first player chosen in a game from before the form was checked is still there", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: {
    trueRole: "雏菊",
    roleInfo: { version: 3, roleId: "r645", records: [{ phaseType: "night", phaseNumber: 1, targetEntries: [{ seat: "4", seat2: "2", seat3: "3" }], resultEntries: [{ role: "厨师" }] }] },
  } }, { phaseType: "night", phaseNumber: 1 });
  page.goTo("雏菊");
  const first = page.buttons().find((button) => button.dataset.notesAction === "toggle-seat-picker");
  assert.match(first.textContent, /^4/);
  assert.match(page.step(), /<option value="厨师" selected>/);
});

test("an ability that need not have told anything tonight is not pointed out at dawn", async (t) => {
  const page = await loadGuide(t);
  const review = (roleName, phaseNumber, result = {}, target = {}) => {
    const roleId = page.state.roles.find((role) => role.name === roleName).id;
    const records = [{ phaseType: "night", phaseNumber, targetEntries: [target], resultEntries: [result] }];
    Object.assign(page.current(), { phaseNumber, storyteller: {} });
    Object.assign(page.player(6), { trueRole: roleName, roleInfo: { version: 3, roleId, records } });
    page.render();
    page.goTo(roleName);
    page.tap("guide-done");
    skipAll(page);
    return page.html().match(new RegExp(`${roleName} · ([^<]*)<`))?.[1] || "";
  };
  // 赏金猎人 always learns somebody on his first night, afterwards only when that player died.
  assert.equal(review("赏金猎人", 1), "没有记录结果");
  assert.equal(review("赏金猎人", 2), "");
  page.player(6).newRoleFirstNight = true;
  assert.equal(review("赏金猎人", 2), "没有记录结果", "on the night he comes in");
  page.player(6).newRoleFirstNight = false;
  // 植物学家, once per game: whoever was chosen says that it was used.
  assert.doesNotMatch(review("植物学家", 2), /结果/);
  assert.equal(review("植物学家", 2, {}, { seat: "3" }), "没有记录结果");
  assert.equal(review("共情者", 2), "没有记录结果", "one that acts every night is");
  for (const [roleName, half] of [["守秘人", { seat: "2" }], ["护火贞女", { good_role: "厨师" }], ["画家"]]) {
    assert.equal(review(roleName, 1), "没有记录结果", roleName);
    assert.equal(review(roleName, 2), "", roleName);
    if (half) assert.equal(review(roleName, 2, half), "结果没有填齐", roleName);
  }
  assert.equal(review("画家", 2, {}, { seat: "3" }), "", "a guess that was wrong");
  for (const roleName of ["船长", "大主教", "幽灵猎人"]) assert.equal(review(roleName, 2), "", roleName);
  assert.equal(review("船长", 2, {}, { seat: "3" }), "没有记录结果");
});

test("画家: his guesses begin on the first day, so the first night asks for no seat", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "画家" }, { phaseType: "night", phaseNumber: 1 });
  page.goTo("画家");
  assert.doesNotMatch(page.step(), /白天猜测的玩家|data-notes-action="pick-seat"/);
  page.current().phaseNumber = 2;
  page.render();
  page.goTo("画家");
  assert.match(page.step(), /白天猜测的玩家/);
});

test("忏悔者: both players the changed demon chooses are written down on every night after the death", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: { trueRole: "忏悔者", status: "night-dead", death: { phaseType: "night", phaseNumber: 2 } } }, { phaseType: "night", phaseNumber: 3 });
  page.goTo("忏悔者");
  page.tap("pick-seat", "1");
  page.tap("pick-seat", "2");
  assert.deepEqual(page.player(6).roleInfo.records.map((record) => [record.phaseNumber, record.targetEntries]), [[3, [{ seat1: "1", seat2: "2" }]]]);
  page.tap("guide-done");
  skipAll(page);
  assert.doesNotMatch(page.html(), /忏悔者 · /);
});

test("the player page after a death: 雏菊 still has the first night, 魔女 the night at hand", async (t) => {
  const page = await loadGuide(t);
  const { buildRoleInfoForm } = await page.load("notes/notes-role-info-form.js");
  const rows = (id, status) => {
    const { abilityData } = roles.find((role) => role.id === id);
    return buildRoleInfoForm({ abilityData, roleInfo: { records: [] }, player: { status }, game: { phaseType: "night", phaseNumber: 3 } }).rows.map((row) => row.label);
  };
  assert.deepEqual(rows("r645", "night-dead"), ["第 1 夜"]);
  assert.deepEqual(rows("r645", "alive"), ["第 1 夜"]);
  assert.deepEqual(rows("r258", "executed"), ["第 3 夜"]);
});

test("或者没有: the one switch is a whole answer", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "图书管理员" }, { phaseType: "night", phaseNumber: 1 });
  page.goTo("图书管理员");
  page.tap("apply-roleinfo-suggestion");
  assert.equal(page.message(), "无外来者");
  page.tap("guide-done");
  skipAll(page);
  assert.doesNotMatch(page.html(), /图书管理员 · /);
});

test("the second tap of a double tap does nothing on the screen the first one has opened", async (t) => {
  const page = await loadGuide(t);
  const done = () => Object.values(page.nights()[2]?.steps || {}).filter((step) => step.status).length;
  for (const gap of [60, 150, 300]) {
    const before = done();
    page.tap("guide-done");
    const title = page.title();
    page.tap("guide-done", "", gap);
    assert.equal(done(), before + 1, `${gap} ms`);
    assert.equal(page.title(), title);
  }
  const before = done();
  page.tap("guide-skip", "", 400);
  page.tap("guide-skip", "", 400);
  assert.equal(done(), before + 2, "a tap meant for the new step counts");

  // 上一步 can be tapped as fast as one likes.
  page.tap("guide-jump", "上一步");
  const title = page.title();
  page.tap("guide-jump", "上一步", 100);
  assert.notEqual(page.title(), title);

  // Within a step nothing is held back.
  page.goTo("占卜师");
  page.tap("toggle-seat-picker", "—");
  page.tap("pick-seat", "4", 80);
  page.tap("pick-seat", "6", 80);
  assert.deepEqual(entry(page.player(3), "target"), { seat1: "4", seat2: "6" });
});

test("大字展示: a double tap does not answer for the player", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  page.tap("guide-show");
  const [, answers] = page.dialogs.shown[0].children;
  let closed = 0;
  page.dialogs.shown[0].close = () => { closed += 1; };
  page.wait(100);
  answers.children.forEach((button) => button.onclick());
  assert.equal(closed, 0);
  page.wait(400);
  answers.children[0].onclick();
  assert.equal(closed, 1);
});

test("a double tap on 入夜 stays in the night, with roles and without", async (t) => {
  const day = { phaseType: "day", phaseNumber: 2 };
  const bare = await loadGuide(t, {}, day);
  bare.tap("begin-night");
  assert.match(bare.app.innerHTML, /data-notes-action="begin-day"/, "天亮 has taken the place of 入夜");
  bare.tap("begin-day", "", 150);
  assert.deepEqual([bare.current().phaseType, bare.current().phaseNumber], ["night", 3]);
  bare.tap("begin-day", "", 1000);
  assert.deepEqual([bare.current().phaseType, bare.current().phaseNumber], ["day", 3]);
});

test("a double tap on 入夜 picks no seat in the guide", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 1: "投毒者", 5: "共情者" }, { phaseType: "day", phaseNumber: 1 });
  page.tap("begin-night");
  assert.ok(page.title().includes("投毒者"));
  page.tap("pick-seat", "3", 150);
  assert.equal(page.player(1).roleInfo?.records?.length || 0, 0);
  page.tap("pick-seat", "3");
  assert.equal(entry(page.player(1), "target").seat, "3");
});

test("formatToldMessage: seats, roles, answers and the 没有 option as the player reads them", async (t) => {
  const { guide: { formatToldMessage } } = await loadGuide(t);
  const cell = (type, value, extra = {}) => ({ section: "result", value, field: { key: type + value, type, told: true, label: extra.label || "", ...extra } });
  const tell = (...cells) => formatToldMessage({ rows: [{ cells }] });
  assert.equal(tell(cell("seat", "2"), cell("seat", "8"), cell("role", "共情者")), "2号、8号\n共情者");
  assert.equal(tell(cell("seat", "11"), cell("seat", "3"), cell("role", "送葬者")), "3号、11号\n送葬者");
  assert.equal(tell(cell("role", "厨师"), cell("role", "共情者")), tell(cell("role", "共情者"), cell("role", "厨师")));
  assert.equal(tell(cell("seat", "2"), cell("seat", ""), cell("role", "共情者")), "", "not before it is complete");
  assert.equal(tell(cell("role", "祈求者"), cell("team", "", { told: false })), "祈求者", "a note of the storyteller's own does not hold it back");
  assert.equal(tell(cell("number", "0", { label: "邪恶数" })), "0");
  assert.equal(tell(cell("team", "evil")), "邪恶");
  assert.equal(tell({ ...cell("seat", "3"), section: "target" }), "", "what the player chose is not told");
});

test("an optional answer next to a required one can wait; half of a required answer cannot", async (t) => {
  const { guide } = await loadGuide(t);
  const row = (...cells) => ({ rows: [{ cells: cells.map(([key, type, required, value]) => ({ section: "result", field: { key, type, required, told: true, label: key }, value })) }] });
  assert.equal(guide.formatToldMessage(row(["seat", "seat", true, "3"], ["类型", "character_type", false, ""])), "3号");
  assert.equal(guide.formatToldMessage(row(["seat", "seat", true, ""], ["类型", "character_type", false, "minion"])), "");
  assert.equal(guide.formatToldMessage(row(["seat1", "seat", false, "3"], ["role", "role", false, ""])), "");
});

test("skip, back and the list of steps; the guide ends on what still needs a look", async (t) => {
  const page = await loadGuide(t);
  const first = page.title();
  assert.ok(!page.buttons().some((item) => item.textContent === "上一步"), "nothing before the first step");
  page.tap("guide-skip");
  const second = page.title();
  assert.notEqual(second, first);
  page.tap("guide-jump", "上一步");
  assert.equal(page.title(), first);
  assert.match(page.step(), /已跳过/);

  // Confirmed without the target it asks for: pointed out before dawn.
  page.goTo("投毒者");
  page.tap("guide-done");
  skipAll(page);
  assert.match(page.html(), /5号 投毒者 · 没有记录目标/);
  assert.match(page.html(), /3号 占卜师 · 已跳过/);
  page.goTo("投毒者");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "3");
  page.tap("guide-done");
  assert.match(page.title(), /都处理完了/);
  assert.doesNotMatch(page.html(), /没有记录目标/);
});

test("dead and not-tonight roles are said on their step, without opening seats", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 7: "守鸦人" });
  page.goTo("守鸦人");
  assert.match(page.step(), /死亡当晚才唤醒/);
  assert.doesNotMatch(page.step(), /data-notes-action="pick-seat"/);
  page.player(3).status = "executed";
  page.goTo("占卜师");
  assert.match(page.step(), /已死亡/);
  assert.doesNotMatch(page.step(), /data-notes-action="pick-seat"/);
});

test("an ability set off by death is asked for on the night it works, not on the ones after", async (t) => {
  const seats = { 1: "巴隆-撒麦迪", 2: "亡语师", 3: "守鸦人", 4: "小恶魔" };
  const page = await loadGuide(t, seats);
  const lacking = (night, status) => {
    page.current().phaseNumber = night;
    [1, 2, 3].forEach((seat) => { page.player(seat).status = status; });
    delete page.current().storyteller?.nights?.[night];
    page.render();
    Object.values(seats).slice(0, 3).forEach((name) => { page.goTo(name); page.tap("guide-done"); });
    return [...page.app.innerHTML.matchAll(/(\d)号 [^<]*没有记录/g)].map(([, seat]) => Number(seat));
  };
  assert.deepEqual(lacking(2, "alive"), []);
  assert.deepEqual(lacking(2, "executed"), [2], "巴隆-撒麦迪 only when the demon kills him, 守鸦人 only at night");
  assert.deepEqual(lacking(2, "night-dead"), [1, 2, 3]);

  const tell = (name, role) => { page.goTo(name); return page.type("data-roleinfo-field", role); };
  assert.deepEqual([tell("巴隆-撒麦迪", "共情者"), tell("亡语师", "投毒者")], ["你获得的能力：共情者", "你获得的能力：投毒者"]);
  assert.deepEqual(lacking(3, "night-dead"), [3], "nothing was ever recorded for the 守鸦人");
});

test("变脸师 is told which ability he gained; a night without one tells nothing and asks for nothing", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 1: "变脸师", 2: "共情者" });
  const field = (key) => `data-roleinfo-field="${key}"`;
  const tonight = () => entry(page.player(1), "result");
  const lacking = () => { page.tap("guide-done"); return /1号 [^<]*(?:没有记录|没有填齐)/.test(page.app.innerHTML); };

  page.goTo("变脸师");
  assert.match(page.step(), /获得时，唤醒变脸师，对他展示是哪个角色的能力/);
  assert.doesNotMatch(page.step(), /当晚获得了那个能力/, "the yes / no of older games is not asked for");
  assert.equal(lacking(), false, "nothing written at all");

  page.goTo("变脸师");
  assert.equal(page.type(field("role"), "共情者"), "", "who he was mad about is not told");
  page.render();
  assert.equal(page.message(), "");
  assert.equal(lacking(), false, "mad about a role, but he did not gain it");

  page.goTo("变脸师");
  assert.equal(page.type(field("gained_role"), "共情者"), "你获得的能力：共情者");
  assert.deepEqual([tonight().role, tonight().gained_role], ["共情者", "共情者"]);
  page.render();
  page.tap("guide-show");
  assert.equal(page.dialogs.shown[0].children[0].textContent, "你获得的能力：共情者");
  assert.equal(lacking(), false);

  // A game from before: the yes stays on the page and in the record, and does not reach the player as 「是」.
  delete tonight().gained_role;
  tonight().gained = "yes";
  page.goTo("变脸师");
  page.render();
  assert.match(page.step(), /当晚获得了那个能力/);
  assert.equal(page.message(), "");
  assert.deepEqual([tonight().role, tonight().gained], ["共情者", "yes"]);
  assert.equal(lacking(), false);
});

test("天亮: asks once with what is left, then moves to the day through the usual phase step", async (t) => {
  const page = await loadGuide(t);
  skipAll(page);
  const before = JSON.stringify(page.nights());

  page.dialogs.answer = false;
  page.tap("guide-finish", "天亮 · 进入白天 2");
  assert.equal(page.dialogs.confirm.length, 1);
  assert.match(page.dialogs.confirm[0], /已跳过/);
  assert.match(page.dialogs.confirm[0], /已核对状态到期，结束本夜并进入白天 2？$/);
  assert.equal(page.current().phaseType, "night", "answering no changes nothing");
  assert.equal(JSON.stringify(page.nights()), before);

  page.dialogs.answer = true;
  page.tap("guide-finish");
  const game = page.current();
  assert.deepEqual([game.phaseType, game.phaseNumber], ["day", 2]);
  assert.equal(game.storyteller.nights[2].finished, true);
  assert.equal(Object.keys(game.phaseSnapshots || {}).length, 1, "the ended night is saved as it is with +");
  assert.equal(page.html(), "");
  assert.match(page.app.innerHTML, /data-notes-action="begin-night"/);
});

test("提前天亮 from the middle of the night marks what was left as skipped", async (t) => {
  const page = await loadGuide(t);
  page.goTo("投毒者");
  page.tap("pick-seat", "3");
  page.tap("guide-done");
  page.tap("guide-finish", "提前天亮");
  assert.equal(page.current().phaseType, "day");
  const statuses = Object.values(page.nights()[2].steps).map((step) => step.status);
  assert.equal(statuses.filter((status) => status === "done").length, 1);
  assert.ok(statuses.length > 1 && statuses.every(Boolean));
});

test("入夜: on the 说书人 and the 时间线 page of a storyteller's day only, and lands in the guide", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "day", phaseNumber: 1 });
  assert.match(page.app.innerHTML, /今天还没有记提名和处决/);
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("begin-night", "入夜 · 进入夜晚 2");
  const game = page.current();
  assert.deepEqual([game.phaseType, game.phaseNumber], ["night", 2]);
  assert.equal(Object.keys(game.phaseSnapshots || {}).length, 1);
  assert.equal(page.state.notes.ui.activeTab, "storyteller");
  assert.match(page.title(), /^第 1 步/);

  // A second tap that was already on its way does not skip the night.
  page.actions.handleNotesAction({ dataset: { notesAction: "begin-night" }, closest: () => null });
  assert.deepEqual([game.phaseType, game.phaseNumber], ["night", 2]);
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /begin-night/);

  Object.assign(game, { mode: "player", phaseType: "day" });
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /begin-night/);
});

test("a role without fields: seats are tapped into the written target, several of them", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "修补匠" });
  page.goTo("修补匠");
  assert.match(page.step(), /data-target-seat value=""/);
  page.tap("toggle-seat-picker", "点选座位");
  page.tap("pick-seat", "3");
  page.tap("pick-seat", "5");
  const saved = () => page.nights()[2].steps[JSON.stringify([page.player(6).id, "r036"])].target;
  assert.equal(saved(), "3、5");
  assert.match(page.step(), /data-target-seat value="3、5"/);
  page.tap("pick-seat", "3");
  assert.equal(saved(), "5", "tapping a chosen seat takes it out");
  page.type("data-target-seat", "3号，5");
  page.render();
  page.tap("pick-seat", "3");
  assert.equal(saved(), "5", "3号 written by hand is the same seat");
});

test("nights written by the older guide still show their target, words and skipped steps", async (t) => {
  const page = await loadGuide(t);
  const key = (seat, roleId) => JSON.stringify([page.player(seat).id, roleId]);
  const older = {
    steps: {
      [key(5, "r017")]: { status: "done", target: "3号，换到4号", message: "" },
      [key(1, "r005")]: { status: "done", message: "你得知 1" },
      [key(3, "r006")]: { status: "skip" },
    },
    cursor: key(1, "r005"),
    finished: false,
  };
  page.current().storyteller.nights = { 2: structuredClone(older) };
  page.render();
  assert.ok(page.title().includes("共情者"), "comes back to the step it was left on");
  assert.equal(page.message(), "你得知 1");
  assert.match(page.html(), /3号，换到4号/, "listed with the steps");
  page.goTo("投毒者");
  assert.match(page.step(), /早先手写的行动目标/);
  assert.match(page.step(), /data-target-seat value="3号，换到4号"/);
  page.goTo("占卜师");
  assert.match(page.step(), /已跳过/);
  assert.deepEqual(page.nights()[2].steps, older.steps, "looking at it changes nothing");

  // Reading a backup back keeps the nights as they are.
  const copy = page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
  assert.deepEqual(copy.storyteller.nights[2].steps, older.steps);
});

test("privacy: nothing of the guide under the shield, and nothing of it in a shared game", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  page.type("data-message-text", "只给共情者看的话");
  page.goTo("投毒者");
  page.tap("pick-seat", "3");

  const { createSharePayload } = await page.load("notes/notes-share.js");
  const shared = JSON.stringify(createSharePayload(structuredClone(page.current())));
  assert.doesNotMatch(shared, /只给共情者看的话|"nights"|r017|投毒者|targetEntries":\[\{/);

  (await page.load("notes/notes-story-shield.js")).toggleStoryShield(page.current());
  page.render();
  assert.equal(page.html(), "");
  assert.doesNotMatch(page.app.innerHTML, /只给共情者看的话|data-guide/);
  Object.assign(page.current(), { phaseType: "day", phaseNumber: 1 });
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("begin-night");
  assert.equal(page.current().phaseType, "night");
  assert.equal(page.html(), "", "入夜 does not lift the shield");
});

test("tapping a button of the guide does not take the focus from a field first (router)", async (t) => {
  const page = await loadGuide(t);
  const listeners = {};
  Object.assign(global.document, {
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    querySelectorAll: () => [], body: { ...global.document.body, classList: { toggle: () => {} } },
  });
  Object.assign(global.window, {
    addEventListener: () => {}, scrollTo: () => {}, requestIdleCallback: () => {},
    history: { replaceState: () => {}, pushState: () => {} }, location: { pathname: "/", search: "", hash: "" },
  });
  await page.load("router.js");
  const focus = (tag) => { global.document.activeElement = { matches: (query) => query.split(", ").includes(tag) }; };
  const press = (inside) => {
    let kept = false;
    const target = { closest: (query) => query.split(",").map((part) => part.trim()).includes(inside) };
    listeners.mousedown.forEach((listener) => listener({ target, preventDefault: () => { kept = true; } }));
    return kept;
  };
  focus("input");
  assert.equal(press("[data-guide] button"), true);
  assert.equal(press("[data-guide] input"), false);
  focus("button");
  assert.equal(press("[data-guide] button"), false, "nothing is typed in");
});

test("role data: every result of the three official scripts is decided, and an effect is never told", () => {
  const library = path.resolve(__dirname, "../backend/data/library");
  const load = (folder, id) => {
    const file = fs.readdirSync(path.join(library, folder)).find((name) => name.startsWith(`${id}-`));
    return yaml.load(fs.readFileSync(path.join(library, folder, file), "utf8"));
  };
  const results = (role) => role.abilityData?.interactionSchema?.result?.fields || [];
  for (const id of ["s001", "s002", "s003"]) {
    for (const role of load("scripts", id).roleIds.map((roleId) => load("roles", roleId))) {
      results(role).forEach((field) => assert.equal(typeof field.told, "boolean", `${role.name} ${field.label}`));
    }
  }
  // 驱魔人 水手 赌徒 教授 月之子 理发师 心上人 舞蛇人 猎手 魔像 道士
  for (const id of ["r026", "r024", "r028", "r031", "r037", "r070", "r068", "r052", "r022", "r069", "r109"]) {
    const role = load("roles", id);
    results(role).forEach((field) => assert.equal(field.told, false, role.name));
  }
  assert.deepEqual(results(load("roles", "r040")).map((field) => field.told), [true], "教父 learns the outsiders");
});

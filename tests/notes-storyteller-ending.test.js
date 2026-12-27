// 说书人页：可能分出胜负时的提示、结束后的去向、赛后结算按魔典预填的内容。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openMarks, byHand, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs.readdirSync(ROLE_DIR).filter((name) => /^r0(0\d|1\d|2[0-2])-/.test(name)).map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const byName = (name) => readRole(fs.readdirSync(ROLE_DIR).find((file) => file.endsWith(`-${name}.yaml`)).split("-")[0]);
const withRoles = (...names) => [...roles, ...names.map(byName)];

const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };
const DAY_2 = { phaseType: "day", phaseNumber: 2 };
const NIGHT_1 = { phaseType: "night", phaseNumber: 1 };
const ENDED = "2026-12-24T01:00:00.000Z";

const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const section = (page, mark) => page.app.innerHTML.match(new RegExp(`<section[^>]*${mark}>([\\s\\S]*?)</section>`))?.[1];
/** What the hint says, "" without one. */
const hint = (page) => text(section(page, "data-story-ending") || "");
const die = (page, ...seats) => {
  seats.forEach((seat) => Object.assign(page.player(seat), { status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } }));
  page.render();
};
const execute = (page, seat) => {
  Object.assign(page.player(seat), { status: "executed", death: { ...DAY_2, cause: "execution" } });
  page.render();
};
/** Taps a button of the hint or of the storyteller's bar, not the one of the same name in 更多. */
const tapBar = (page, action, after = 1000) => {
  page.wait(after);
  const button = page.buttons().find((item) => item.inBar && item.dataset.notesAction === action);
  assert.ok(button, `${action} is in a bar of the page`);
  page.actions.handleNotesAction(button);
};
/** The storyteller's page itself, without the game's bar above it. */
const consoleOf = (page) => page.app.innerHTML.slice(page.app.innerHTML.indexOf('<div class="story-console"')).split("<datalist")[0];

test("the demon executed: a hint above the day, which stays as it was", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  assert.equal(hint(page), "");
  execute(page, 5);
  assert.equal(hint(page), "", "a minion");
  execute(page, 4);
  assert.match(hint(page), /^没有恶魔存活：善良阵营可能获胜 如果有人接任恶魔/);
  assert.ok(page.app.innerHTML.indexOf("data-story-ending") < page.app.innerHTML.indexOf("data-story-day"));
  assert.equal(page.current().endedAt, undefined, "only a hint");

  tapBar(page, "begin-night");
  assert.deepEqual([page.current().phaseType, page.current().phaseNumber], ["night", 3], "入夜 is not held up");
  assert.match(hint(page), /没有恶魔存活/);
  assert.ok(page.app.innerHTML.indexOf("data-story-ending") < page.app.innerHTML.indexOf("data-guide"), "by night above the guide");

  // 时间线 is looked at with the players.
  Object.assign(page.current(), DAY_2);
  page.render();
  page.tap("switch-tab", "时间线");
  assert.doesNotMatch(page.app.innerHTML, /data-story-ending|可能获胜/);
});

test("the demon dies at night and somebody takes over: no hint once the new demon is in the grimoire", async (t) => {
  const page = await openMarks(t, { roles, seats: SEATS, phase: { phaseType: "night", phaseNumber: 2 } });
  page.choose("小恶魔", 4);
  page.mark(4, "夜里死亡");
  assert.match(hint(page), /没有恶魔存活.*小恶魔死亡时可能传位：有人接任就先在下面把他的真实身份改成小恶魔。/);
  await byHand(page, 5, "trueRole", "小恶魔");
  assert.equal(hint(page), "");
  await byHand(page, 5, "status", "night-dead");
  assert.match(hint(page), /没有恶魔存活/, "the new one as well");
});

test("a demon alive with one other resident: a hint, whatever travellers are left", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  Object.assign(page.player(7), { isTraveller: true, seatType: "traveller" });
  die(page, 1, 2, 3);
  assert.equal(hint(page), "", "three residents: 4, 5 and 6");
  die(page, 6);
  assert.match(hint(page), /^恶魔存活，只剩 2 名玩家存活：邪恶阵营可能获胜 /);
  assert.doesNotMatch(hint(page), /接任/);
  execute(page, 4);
  assert.match(hint(page), /没有恶魔存活/);
});

test("who is a demon goes by the 是X marker, not by the character they believe in", async (t) => {
  const page = await openGuide(t, { roles: withRoles("疯子"), seats: { ...SEATS, 2: { trueRole: "小恶魔", storytellerNotes: "是疯子" } }, phase: DAY_2 });
  execute(page, 4);
  assert.match(hint(page), /没有恶魔存活/, "the lunatic is alive");
});

test("no hint without a demon from the start, nor while characters are missing or not known", async (t) => {
  const seats = { ...SEATS, 4: "无神论者", 5: "士兵" };
  const page = await openGuide(t, { roles: withRoles("无神论者"), seats, phase: DAY_2 });
  die(page, 1, 2, 3, 6, 7);
  assert.equal(hint(page), "", "nobody ever was the demon");

  Object.assign(page.player(4), { trueRole: "小恶魔" });
  Object.assign(page.player(5), { trueRole: "" });
  execute(page, 4);
  assert.equal(hint(page), "", "a seat without a character");
  page.player(5).trueRole = "自制角色";
  page.render();
  assert.equal(hint(page), "", "it may be the demon");
  page.player(5).trueRole = "士兵";
  page.render();
  assert.match(hint(page), /没有恶魔存活/);
});

test("the demon turned into somebody else counts as none left: the guide has recorded him", async (t) => {
  const page = await openMarks(t, { roles, seats: SEATS, phase: { phaseType: "night", phaseNumber: 2 } });
  page.choose("小恶魔", 1);
  page.tap("guide-done");
  await byHand(page, 4, "trueRole", "士兵");
  assert.match(hint(page), /没有恶魔存活/);
});

test("the shield hides the hint and the way to the settlement", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  execute(page, 4);
  page.tap("toggle-story-privacy");
  assert.doesNotMatch(page.app.innerHTML, /data-story-ending|可能获胜|ignore-ending/);
  page.tapMore("game-end", "结束对局");
  assert.doesNotMatch(page.app.innerHTML, /data-story-ended|data-notes-action="settlement"/);
  page.tap("toggle-story-privacy");
  assert.match(page.app.innerHTML, /data-story-ended/);
});

test("忽略 puts the hint away until the grimoire says something else, and nothing of it is saved", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  execute(page, 4);
  const before = JSON.stringify(page.current());
  tapBar(page, "ignore-ending");
  assert.equal(hint(page), "");
  assert.equal(JSON.stringify(page.current()), before);
  tapBar(page, "begin-night");
  assert.equal(hint(page), "", "nor on the next night");

  page.player(5).trueRole = "小恶魔";
  page.render();
  die(page, 5);
  assert.match(hint(page), /没有恶魔存活/, "another demon has died");
});

for (const [from, tab, tapEnd] of [
  ["the hint", "storyteller", (page) => tapBar(page, "game-end")],
  ["更多, on 时间线", "timeline", (page) => page.tapMore("game-end", "结束对局")],
]) {
  test(`ended from ${from}: the settlement comes first and no way into the next phase; 继续对局 brings all back`, async (t) => {
    const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
    execute(page, 4);
    page.state.notes.ui.activeTab = "storyteller";
    page.render();
    const before = consoleOf(page);
    page.state.notes.ui.activeTab = tab;
    page.render();
    tapEnd(page);
    assert.ok(page.current().endedAt);
    assert.equal(page.state.notes.ui.activeTab, "storyteller");
    assert.match(text(section(page, "data-story-ended")), /^对局已结束 在赛后结算里核对/);
    assert.match(page.app.innerHTML, /class="notes-dock-button is-main" data-notes-action="settlement"/);
    assert.equal(hint(page), "");
    assert.doesNotMatch(page.app.innerHTML, /data-notes-action="begin-(?:night|day)"/);

    tapBar(page, "game-end", 100);
    assert.ok(page.current().endedAt, "the second tap of a double tap does not take it back");
    tapBar(page, "game-end");
    assert.equal(page.current().endedAt, undefined);
    assert.equal(consoleOf(page), before);
  });
}

test("a night that is over has neither the guide nor 天亮; what was recorded stays in the list", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: { phaseType: "night", phaseNumber: 2 } });
  die(page, 4);
  assert.match(page.html(), /data-guide/);
  tapBar(page, "game-end");
  assert.equal(page.html(), "");
  assert.doesNotMatch(page.app.innerHTML, /data-notes-action="(?:begin-day|guide-finish)"/);
  assert.match(page.app.innerHTML, /夜晚的顺序/);
  tapBar(page, "game-end");
  assert.match(page.html(), /data-guide/);
});

test("a player's game: no hint, no bar, and 结束对局 stays on the page it is on", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  Object.assign(page.current(), { mode: "player" });
  page.state.notes.ui.activeTab = "timeline";
  execute(page, 4);
  assert.doesNotMatch(page.app.innerHTML, /data-story-/);
  page.tapMore("game-end", "结束对局");
  assert.ok(page.current().endedAt);
  assert.equal(page.state.notes.ui.activeTab, "timeline");
  assert.doesNotMatch(page.app.innerHTML, /data-story-/);
});

// ---- 赛后结算 ----

/** Opens the settlement of the page's game: what each field holds, and `save`. The window itself is not there. */
async function settle(page) {
  const { openSettlement } = await page.load("replay/settlement.js");
  const readForm = (html) => Object.fromEntries([...html.matchAll(/<(select|textarea) name="(\w+)"[^>]*>([\s\S]*?)<\/\1>/g)]
    .map(([, tag, name, body]) => [name, { value: tag === "select" ? body.match(/value="(\w*)" selected/)?.[1] || "" : body, before() {} }]).reverse());
  const made = [];
  global.window.setTimeout = () => 0;
  global.document.createElement = () => {
    let html = "", own = {}, seats = [];
    const nodes = {};
    const node = (fields) => ({ querySelector: (selector) => fields[selector.match(/^\[name="(\w+)"\]$/)?.[1]] || { dataset: {} } });
    const self = {
      setAttribute() {}, append(...items) { self.children = [...(self.children || []), ...items]; }, remove() {}, showModal() {}, close() {}, addEventListener() {},
      get innerHTML() { return html; },
      set innerHTML(value) {
        html = value;
        own = readForm(value);
        seats = [...value.matchAll(/<details>([\s\S]*?)<\/details>/g)].map(([, part]) => readForm(part));
        self.sections = seats.map(node);
      },
      querySelector: (selector) => own[selector.match(/^\[name="(\w+)"\]$/)?.[1]] || (nodes[selector] ||= { textContent: "", querySelector: () => ({}) }),
      querySelectorAll: (selector) => (selector === "details" ? self.sections : []),
      field: (name, seat) => (seat ? seats[seat - 1] : own)[name],
    };
    made.push(self);
    return self;
  };
  global.document.body = { append() {}, querySelector: () => null };
  openSettlement(page.current());
  const main = made[0].children[2];
  return {
    read: (name, seat) => main.field(name, seat).value,
    type: (name, value, seat) => { main.field(name, seat).value = value; main.oninput(); },
    save: () => main.querySelector("[data-save]").onclick(),
    initial: (seat) => [main.field("initialRole", seat).value, main.field("initialAlignment", seat).value],
    final: (seat) => [main.field("finalRole", seat).value, main.field("finalAlignment", seat).value],
    isRestored: () => main.querySelector("[data-restored]").hidden === false,
  };
}
const label = async (page) => (await page.load("replay/settlement-draft.js")).getSettlementLabel(page.current());
const end = (page) => { page.current().endedAt = ENDED; page.render(); };

test("the settlement has the winner and who everybody was, as nothing unsaved; only opening it changes nothing", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  execute(page, 4);
  end(page);
  const before = JSON.stringify(page.current());
  const form = await settle(page);
  assert.equal(form.read("winner"), "good");
  assert.deepEqual([1, 4, 5].map(form.initial), [["共情者", "good"], ["小恶魔", "evil"], ["投毒者", "evil"]]);
  for (const seat of [1, 2, 3, 4, 5, 6, 7]) assert.deepEqual(form.initial(seat), form.final(seat));
  assert.equal(form.isRestored(), false);
  assert.equal(await label(page), "赛后结算", "not taken for something unsaved");
  assert.equal(JSON.stringify(page.current()), before);

  const { summarize } = await page.load("statistics/summary.js");
  assert.equal(summarize([page.current()], page.state.roles, true).count, 0);
  form.save();
  assert.equal(page.current().settlement.winner, "good");
  assert.equal(page.current().settlement.players[0].initialRole, "共情者");
  assert.equal(summarize([page.current()], page.state.roles, true).count, 1);
});

test("the winner is left open unless one of the two endings is plain to see", async (t) => {
  const page = await openGuide(t, { roles: withRoles("僵怖", "画皮"), seats: SEATS, phase: DAY_2 });
  end(page);
  assert.equal((await settle(page)).read("winner"), "", "five and the demon are alive");
  die(page, 1, 2, 3, 6, 7);
  assert.equal((await settle(page)).read("winner"), "evil");

  // 僵怖 lives on after the first death, though the grimoire shows it; 画皮's victim is dead, though it does not.
  for (const [seat, role] of [[4, "僵怖"], [5, "画皮"]]) {
    Object.assign(page.player(4), { trueRole: "小恶魔", status: "executed" });
    page.player(5).trueRole = "投毒者";
    page.player(seat).trueRole = role;
    delete page.current().endedAt;
    page.render();
    assert.match(hint(page), new RegExp(`没有恶魔存活.* ${role}在场：魔典上的存活和死亡不一定是真的。`));
    end(page);
    assert.equal((await settle(page)).read("winner"), "", role);
  }
});

test("with somebody in play who may turn the result, the hint names the role and the winner stays open", async (t) => {
  const names = ["异端分子", "戏子", "镜像双子", "主谋", "乩童", "镇长", "圣徒", "落难少女", "渔夫", "酒鬼"];
  const page = await openGuide(t, { roles: withRoles(...names), seats: SEATS, phase: DAY_2 });
  const settled = async () => {
    delete page.current().endedAt;
    page.render();
    const said = hint(page);
    end(page);
    return [said.match(/(\S+)在场：能力可能改变胜负。/)?.[1] || "", (await settle(page)).read("winner")];
  };
  execute(page, 4);
  for (const role of ["异端分子", "戏子", "镜像双子", "主谋", "乩童"]) {
    page.player(6).trueRole = role;
    assert.deepEqual(await settled(), [role, ""]);
  }
  // Whether it still works is not judged here.
  page.player(6).trueRole = "异端分子";
  for (const fields of [{ condition: "drunk" }, { condition: "poisoned" }, { condition: "sober", status: "night-dead" }]) {
    Object.assign(page.player(6), fields);
    assert.deepEqual(await settled(), ["异端分子", ""], JSON.stringify(fields));
  }
  Object.assign(page.player(4), { status: "alive" });
  die(page, 1, 2, 3, 7);
  assert.match(hint(page), /^$/, "an ended game has no hint");
  assert.deepEqual(await settled(), ["异端分子", ""], "the demon and one more are alive");
  page.player(7).trueRole = "主谋";
  assert.deepEqual(await settled(), ["异端分子、主谋", ""]);

  // Another way to win or lose takes nothing from the two.
  page.player(7).trueRole = "送葬者";
  for (const role of ["镇长", "圣徒", "落难少女", "渔夫"]) {
    page.player(6).trueRole = role;
    assert.deepEqual(await settled(), ["", "evil"], role);
  }
});

test("a gained ability, a traveller and a fabled role may turn the result as well; what 酒鬼 believes may not", async (t) => {
  const seats = { ...SEATS, 6: { trueRole: "乩童", storytellerNotes: "是酒鬼" } };
  const page = await openGuide(t, { roles: withRoles("异端分子", "乩童", "不可思议", "生生不息"), seats, phase: DAY_2 });
  const changing = async () => {
    const { getLikelyEnding } = await page.load("notes/notes-storyteller-ending.js");
    const { note, isSure } = getLikelyEnding(page.current());
    assert.equal(isSure, !note);
    return note;
  };
  execute(page, 4);
  assert.equal(await changing(), "", "the drunk only believes to be 乩童");

  const ability = { id: "gained", source: "storyteller", ownerRole: "共情者", role: "异端分子", kind: "other", status: "active", startPhaseType: "night", startPhaseNumber: 1 };
  page.player(1).acquiredAbilities = [ability];
  assert.equal(await changing(), "异端分子在场：能力可能改变胜负。");
  page.player(1).acquiredAbilities = [{ ...ability, status: "pending" }];
  assert.equal(await changing(), "", "not gained yet");
  page.player(1).acquiredAbilities = [];

  Object.assign(page.player(7), { trueRole: "生生不息", isTraveller: true, seatType: "traveller" });
  assert.equal(await changing(), "生生不息在场：能力可能改变胜负。");
  page.player(7).trueRole = "送葬者";
  page.current().fabledRoleIds = [byName("不可思议").id];
  assert.equal(await changing(), "不可思议在场：能力可能改变胜负。");
});

test("方古 dies in the place of an outsider: the hint asks for the new 方古, and no winner before he is there", async (t) => {
  const page = await openMarks(t, { roles: withRoles("方古", "管家"), seats: { ...SEATS, 4: "方古", 6: "圣徒", 7: "管家" }, phase: NIGHT_1 });
  page.tap("guide-finish", "提前天亮");
  await toNight(page, 2);
  const { getLikelyEnding } = await page.load("notes/notes-storyteller-ending.js");
  const isSure = () => getLikelyEnding(page.current())?.isSure;
  page.choose("方古", 7);
  assert.equal(hint(page), "");
  await byHand(page, 4, "status", "night-dead");
  assert.match(hint(page), /没有恶魔存活：善良阵营可能获胜 方古死亡时可能传位：有人接任就先在下面把他的真实身份改成方古。/);
  end(page);
  assert.equal((await settle(page)).read("winner"), "");
  delete page.current().endedAt;

  await byHand(page, 7, "trueRole", "方古");
  assert.equal(hint(page), "", "the new one is alive");
  await toDay(page);
  execute(page, 7);
  assert.match(hint(page), /没有恶魔存活：善良阵营可能获胜 如果有人接任恶魔/);
  end(page);
  let form = await settle(page);
  assert.equal(form.read("winner"), "good");
  assert.deepEqual([form.initial(4), form.initial(7), form.final(7)], [["方古", "evil"], ["管家", "good"], ["方古", "evil"]]);

  // It works once in a game, so a second death in the night is the last; and with no outsider left there is nobody.
  await byHand(page, 7, "status", "night-dead");
  assert.equal(isSure(), true);
  await byHand(page, 7, "trueRole", "管家");
  assert.equal(isSure(), false, "圣徒 is alive");
  execute(page, 6);
  assert.equal(isSure(), true);
  // Executed he hands nothing on.
  await byHand(page, 6, "status", "alive");
  await byHand(page, 4, "status", "executed");
  assert.equal(isSure(), true);
});

test("a saved settlement and what was typed and not saved go before what the grimoire says", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  execute(page, 4);
  end(page);
  let form = await settle(page);
  form.type("winner", "");
  form.type("initialRole", "圣徒", 1);
  assert.equal(await label(page), "赛后结算（未保存）");
  form = await settle(page);
  assert.deepEqual([form.read("winner"), form.read("initialRole", 1), form.read("initialRole", 2)], ["", "圣徒", "厨师"]);
  assert.equal(form.isRestored(), true);
  form.type("initialRole", "", 2);
  form.save();
  assert.equal(await label(page), "赛后结算");

  form = await settle(page);
  assert.deepEqual([form.read("winner"), form.read("initialRole", 1), form.read("initialRole", 2)], ["", "圣徒", ""], "未知 was saved, too");
});

test("a player's game: neither the winner nor who anybody was is filled in", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  execute(page, 4);
  Object.assign(page.current(), { mode: "player" });
  end(page);
  const form = await settle(page);
  assert.equal(form.read("winner"), "");
  for (const seat of [1, 2, 3, 4, 5, 6, 7]) assert.deepEqual(form.initial(seat), ["", ""]);
  assert.deepEqual(form.final(4), ["小恶魔", "evil"], "as before");
});

test("who may be taken for the type the demon hands himself on to counts as one of them: 陌客 as 爪牙, 间谍 as 外来者", async (t) => {
  const page = await openGuide(t, { roles: withRoles("方古", "陌客", "间谍", "代理人"), seats: SEATS, phase: DAY_2 });
  const { getSettlementPrefill } = await page.load("replay/settlement-prefill.js");
  // The demon, and who else is there in the place of 投毒者; nobody else is a minion or an outsider.
  for (const [demon, other, isOpen] of [
    ["小恶魔", "投毒者", true], ["小恶魔", "陌客", true], ["小恶魔", "士兵", false],
    ["方古", "陌客", true], ["方古", "间谍", true], ["方古", "投毒者", false], ["方古", "代理人", false],
  ]) {
    Object.assign(page.player(4), { trueRole: demon });
    Object.assign(page.player(5), { trueRole: other, status: "alive", death: null });
    die(page, 4);
    assert.match(hint(page), isOpen ? new RegExp(`${demon}死亡时可能传位`) : /如果有人接任恶魔/, `${demon}, ${other}`);
    assert.equal(getSettlementPrefill(page.current()).winner, isOpen ? "" : "good", `${demon}, ${other}`);
    die(page, 5);
    assert.match(hint(page), /如果有人接任恶魔/, `${other} is dead`);
  }
});

test("somebody who changed characters began as the one the first night was recorded with, or it stays open", async (t) => {
  const page = await openMarks(t, { roles: withRoles("红唇女郎"), seats: { ...SEATS, 6: "红唇女郎" }, phase: NIGHT_1 });
  page.tap("guide-finish", "提前天亮");
  await toNight(page, 2);
  await byHand(page, 4, "status", "night-dead");
  await byHand(page, 5, "trueRole", "小恶魔");
  await byHand(page, 6, "trueRole", "小恶魔");
  end(page);
  const form = await settle(page);
  assert.equal(form.read("winner"), "", "two demons are alive");
  assert.deepEqual([form.initial(5), form.final(5)], [["投毒者", "evil"], ["小恶魔", "evil"]], "投毒者 had a step on the first night");
  assert.deepEqual([form.initial(6), form.final(6)], [["", ""], ["小恶魔", "evil"]], "红唇女郎 had none");
  assert.deepEqual([1, 2, 3, 4, 7].map((seat) => form.initial(seat)[0]), ["共情者", "厨师", "占卜师", "小恶魔", "送葬者"]);
});

test("a change on the first night leaves nothing to go by, for either of the two", async (t) => {
  const page = await openMarks(t, { roles: withRoles("舞蛇人"), seats: { ...SEATS, 1: "舞蛇人" }, phase: NIGHT_1 });
  page.choose("舞蛇人", 4);
  page.tap("guide-done");
  await byHand(page, 1, "trueRole", "小恶魔");
  await byHand(page, 4, "trueRole", "舞蛇人");
  page.tap("guide-finish", "提前天亮");
  end(page);
  const form = await settle(page);
  assert.deepEqual([form.initial(1), form.initial(4)], [["", ""], ["", ""]]);
  assert.deepEqual(form.initial(5), ["投毒者", "evil"], "the others are not in doubt");
});

test("somebody who became X later on began as the first night says, or it stays open", async (t) => {
  const seats = { ...SEATS, 3: { trueRole: "小恶魔", storytellerNotes: "是疯子" }, 7: { trueRole: "士兵", storytellerNotes: "是酒鬼" } };
  const page = await openMarks(t, { roles: withRoles("疯子", "涡流"), seats, phase: NIGHT_1 });
  page.tap("guide-finish", "提前天亮");
  await toNight(page, 2);
  // 1 (共情者) and 6 (洗衣妇) had a step on the first night, 镇长 had none.
  page.player(2).trueRole = "镇长";
  delete page.current().storyteller.nights[1].steps[JSON.stringify([page.player(2).id, byName("厨师").id])];
  for (const [seat, believed, marker] of [[1, "小恶魔", "是疯子"], [2, "小恶魔", "是疯子"], [6, "厨师", "是酒鬼"]]) {
    await byHand(page, seat, "trueRole", believed);
    await byHand(page, seat, "storytellerNotes", marker);
    assert.equal(page.player(seat).newRoleNight, 2);
  }
  // Was 疯子 all along: only the demon he believes to be is another one.
  await byHand(page, 3, "trueRole", "涡流");
  assert.equal(page.player(3).newRoleNight, 2);

  end(page);
  const form = await settle(page);
  assert.deepEqual([form.initial(1), form.final(1)], [["共情者", "good"], ["疯子", "good"]]);
  assert.deepEqual([form.initial(2), form.final(2)], [["", ""], ["疯子", "good"]], "no record of the first night");
  assert.deepEqual([form.initial(6), form.final(6)], [["洗衣妇", "good"], ["酒鬼", "good"]]);
  assert.deepEqual(form.initial(3), ["疯子", "good"]);
  assert.deepEqual(form.initial(7), ["酒鬼", "good"], "the drunk from the start");
});

test("是X is filled in as X; an alignment set by hand says nothing of the first one", async (t) => {
  const page = await openGuide(t, { roles, seats: { ...SEATS, 1: { trueRole: "共情者", storytellerNotes: "是酒鬼" } }, phase: DAY_2 });
  await byHand(page, 2, "trueAlignment", "evil");
  await toDay(page);
  end(page);
  const form = await settle(page);
  assert.deepEqual(form.initial(1), ["酒鬼", "good"]);
  assert.deepEqual([form.initial(2), form.final(2)], [["厨师", ""], ["厨师", "evil"]]);
});

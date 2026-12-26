// 恶魔死后由谁接任（notes-storyteller-succession.js）：小恶魔自杀那一步的按钮，和「没有恶魔存活」提示里红唇女郎的按钮。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const script = yaml.load(fs.readFileSync(path.join(LIBRARY, "scripts/s001-暗流涌动.yaml"), "utf8"));
const extra = fs.readdirSync(path.join(LIBRARY, "roles")).find((name) => name.endsWith("-提线木偶.yaml")).split("-")[0];
const roles = [...script.roleIds, extra].map(readRole);
const setup = { scriptMode: "script", scriptId: script.id, scriptName: script.name, playerCount: 9 };
// 其他夜晚的顺序：投毒者、僧侣、小恶魔、守鸦人、共情者。
const SEATS = { 1: "共情者", 2: "僧侣", 3: "守鸦人", 4: "小恶魔", 5: "投毒者", 6: "士兵", 7: "贞洁者", 8: "间谍", 9: "厨师" };
const open = (t, seats = SEATS, options = {}) => openMarks(t, { roles, scripts: [script], setup, seats, phase: { phaseType: "night", phaseNumber: 2 }, ...options });

const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const buttonsOf = (page, action) => page.buttons().filter((item) => item.dataset.notesAction === action);
/** The buttons of the row, as "5号 投毒者*" (* pressed). */
const heirs = (page) => buttonsOf(page, "guide-succeed").map((button) =>
  button.textContent + (page.html().includes(`data-successor="${button.dataset.successor}" data-succession-by="${button.dataset.successionBy.replaceAll('"', "&quot;")}" aria-pressed="true"`) ? "*" : ""));
const row = (page) => text(page.html().match(/story-guide-succession"[^>]*>([\s\S]*?)<\/p>/)?.[1] || "");
const hint = (page) => text(page.app.innerHTML.match(/<section[^>]*data-story-ending>([\s\S]*?)<\/section>/)?.[1] || "");
const heirBar = (page) => text(page.app.innerHTML.match(/<section[^>]*data-story-heir>([\s\S]*?)<\/section>/)?.[1] || "");
const list = (page) => [...page.html().matchAll(/<button type="button" class="story-guide-step[\s\S]*?<strong>(\d+号 [^<（]*)[\s\S]*?<span>([^<]*)<\/span>\s*<small>([^<]*)<\/small>/g)].map(([, name, what, label]) => `${name} ${label} ${what}`.trim());
const review = (page) => text(page.html().match(/<div class="story-guide-jumps">([\s\S]*?)<\/div>/)?.[1] || "");
/** The game as it is saved, without the times at which its records were written. */
const saved = (page) => JSON.parse(JSON.stringify(page.current(), (key, value) => (["updatedAt", "nights"].includes(key) || (key === "acquiredAbilityId" && !value) ? undefined : value)));
const identity = async (page, seat) => (await page.load("notes/notes-storyteller-identity.js")).getInitialIdentities(page.current()).get(page.player(seat).id);
/** The hint while the demon may have handed himself on. */
const HANDED_ON = /没有恶魔存活.*小恶魔死亡时可能传位：有人接任就先在下面把他的真实身份改成小恶魔。/;
const selfKill = (page, seat = 4) => {
  page.choose("小恶魔", seat);
  page.mark(seat, "夜里死亡");
};

test("小恶魔 chose himself, recorded under an id the library no longer gives his name: still his choice", async (t) => {
  const page = await open(t);
  selfKill(page);
  const offered = heirs(page);
  assert.deepEqual(offered, ["5号 投毒者", "8号 间谍"]);
  page.player(4).roleInfo.roleId = "r9999";
  page.render();
  assert.deepEqual(heirs(page), offered);
});

test("小恶魔 kills himself: the living minions stand in his step, one tap makes one of them the new one", async (t) => {
  const page = await open(t, { ...SEATS, 8: { trueRole: "间谍", status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } }, 9: "男爵" });
  page.choose("小恶魔", 3);
  assert.equal(row(page), "", "somebody else");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "4");
  assert.equal(row(page), "", "chosen, but not dead");
  page.mark(4, "夜里死亡");
  assert.match(row(page), /^谁接任小恶魔？ 点一名爪牙/);
  assert.deepEqual(heirs(page), ["5号 投毒者", "9号 男爵"], "not the dead one");
  assert.match(hint(page), HANDED_ON);

  page.tap("guide-succeed", "9号");
  assert.deepEqual([page.player(9).trueRole, page.player(9).trueAlignment, page.player(9).newRoleNight, page.player(9).newRoleFirstNight], ["小恶魔", "evil", 2, true]);
  assert.match(page.title(), /4号 小恶魔/, "the guide stays where it is");
  assert.match(row(page), /^9号 接任小恶魔 .*再点一次撤回/);
  assert.deepEqual(heirs(page), ["5号 投毒者", "9号 男爵*"]);
  assert.equal(hint(page), "");

  // Another one instead: the first is who he was.
  page.tap("guide-succeed", "5号");
  assert.deepEqual([page.player(9).trueRole, page.player(5).trueRole], ["男爵", "小恶魔"]);
  assert.deepEqual([page.player(9).newRoleNight ?? null, Boolean(page.player(9).newRoleFirstNight)], [null, false]);
  assert.deepEqual(heirs(page), ["5号 投毒者*", "9号 男爵"]);
});

test("taking it back leaves the game as it was, records and alignment included", async (t) => {
  const page = await open(t, { ...SEATS, 5: { trueRole: "投毒者", trueAlignment: "good", trueAlignmentManual: true } });
  page.choose("投毒者", 1);
  page.mark(1, "中毒");
  page.tap("guide-done");
  selfKill(page);
  const before = saved(page);
  const nights = structuredClone(page.nights());
  assert.equal(page.condition(1), "poisoned");

  page.tap("guide-succeed", "5号");
  assert.deepEqual([page.player(5).trueRole, page.player(5).trueAlignment, page.player(5).trueAlignmentManual], ["小恶魔", "good", true], "a new character, the same alignment");
  assert.equal(page.condition(1), "sober", "投毒者 is no more: whom he poisoned recovers");
  const records = () => page.current().dayRecords.flatMap((day) => day.abilityRecords).filter((item) => item.playerId === page.player(5).id).map((item) => `${item.roleName} ${item.text}`);
  assert.equal(records().length, 1, "what he did tonight stays in 时间线");
  assert.match(records()[0], /^投毒者/);

  page.tap("guide-succeed", "5号");
  assert.deepEqual(saved(page), before);
  assert.deepEqual(page.nights(), nights);
  assert.equal(page.condition(1), "poisoned");
  assert.match(row(page), /^谁接任小恶魔？/);

  // One step for 撤销 of the page as well.
  page.tap("guide-succeed", "8号");
  assert.equal(page.player(8).trueRole, "小恶魔");
  page.tap("undo");
  assert.equal(page.player(8).trueRole, "间谍");
  assert.deepEqual(heirs(page), ["5号 投毒者", "8号 间谍"]);
});

test("the rest of the night: the new demon does not act until the next one, the old one is not asked about again", async (t) => {
  const page = await open(t);
  page.choose("投毒者", 6);
  page.mark(6, "中毒");
  page.tap("guide-done");
  selfKill(page);
  page.tap("guide-done");
  assert.match(review(page), /4号 小恶魔 · 还没选谁接任小恶魔/);
  assert.match(hint(page), HANDED_ON);
  page.goTo("4号 小恶魔");
  page.tap("guide-succeed", "5号");
  assert.equal(hint(page), "");
  assert.doesNotMatch(review(page), /小恶魔/);
  assert.ok(list(page).some((item) => /^5号 小恶魔 不用处理 今晚刚接任，下一晚才行动$/.test(item)), list(page).join("\n"));
  assert.ok(list(page).some((item) => /^4号 小恶魔 ✓/.test(item)));

  await toDay(page);
  await toNight(page, 3);
  assert.ok(list(page).some((item) => /^5号 小恶魔 待办/.test(item)), list(page).join("\n"));
  assert.ok(list(page).some((item) => /^4号 小恶魔 不用处理/.test(item)));
  assert.equal(hint(page), "");
  // And he may do the same.
  page.goTo("5号 小恶魔");
  page.tap("pick-seat", "5");
  page.mark(5, "夜里死亡");
  assert.deepEqual(heirs(page), ["8号 间谍"]);
  page.tap("guide-succeed", "8号");
  assert.equal(page.player(8).trueRole, "小恶魔");
  assert.match(row(page), /^8号 接任小恶魔/);
});

test("the settlement still knows who the new demon was at the start, with or without a step on the first night", async (t) => {
  // 间谍 and 红唇女郎 may have nothing recorded of the first night.
  const page = await open(t, { ...SEATS, 9: "红唇女郎" });
  selfKill(page);
  for (const [seat, name] of [[9, "红唇女郎"], [8, "间谍"], [5, "投毒者"]]) {
    const nights = structuredClone(page.nights());
    page.tap("guide-succeed", `${seat}号`);
    assert.deepEqual(await identity(page, seat), { role: name, alignment: "evil" });
    assert.deepEqual(await identity(page, 4), { role: "小恶魔", alignment: "evil" });
    const { getSettlementPrefill } = await page.load("replay/settlement-prefill.js");
    assert.equal(getSettlementPrefill(page.current()).winner, "", "nobody has won");
    page.tap("guide-succeed", `${seat}号`);
    assert.deepEqual(page.nights(), nights, "and nothing is left behind");
  }
  // It is read back from the store as it was written.
  page.tap("guide-succeed", "9号");
  const again = page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
  const { getInitialIdentities } = await page.load("notes/notes-storyteller-identity.js");
  assert.equal(getInitialIdentities(again).get(page.player(9).id).role, "红唇女郎");
});

test("the hint that the game may be over goes as somebody takes over, and is back when that is taken back", async (t) => {
  const page = await open(t, { ...SEATS, 8: "红唇女郎" });
  selfKill(page);
  for (const seat of [5, 8, 5]) {
    const before = hint(page);
    assert.match(before, HANDED_ON);
    assert.equal(heirButton(page).length, 0, "红唇女郎 stands in the step, not here as well");
    page.tap("guide-succeed", `${seat}号`);
    assert.equal(hint(page), "");
    page.tap("guide-succeed", `${seat}号`);
    assert.equal(hint(page), before);
  }
  // Nor by day, when it is changed in the grimoire.
  await toDay(page);
  assert.match(hint(page), HANDED_ON);
  await byHand(page, 5, "trueRole", "小恶魔");
  assert.equal(hint(page), "");
});

test("only 陌客 may be taken for a minion: a button, taken back by the same tap, and nobody has to take over", async (t) => {
  const page = await open(t, { ...SEATS, 5: "占卜师", 8: "占卜师", 9: "陌客" });
  const { getSettlementPrefill } = await page.load("replay/settlement-prefill.js");
  const getWinner = () => getSettlementPrefill(page.current()).winner;
  selfKill(page);
  assert.match(row(page), /^有人接任小恶魔吗？ 没有存活的爪牙可以接任；9号 陌客：可能被当作爪牙，由你决定；点他就改真实身份，阵营不变$/);
  assert.deepEqual(heirs(page), ["9号 陌客"]);
  assert.match(hint(page), HANDED_ON);
  assert.equal(getWinner(), "", "not certain that it is over");
  page.tap("guide-done");
  assert.doesNotMatch(review(page), /小恶魔/, "not a step left out");
  page.goTo("4号 小恶魔");
  const before = saved(page);
  const nights = structuredClone(page.nights());

  page.tap("guide-succeed", "9号");
  assert.deepEqual([page.player(9).trueRole, page.player(9).trueAlignment, page.player(9).newRoleNight], ["小恶魔", "good", 2]);
  assert.match(row(page), /^9号 接任小恶魔 .*他的阵营仍是善良，请在魔典核对；再点一次撤回$/);
  assert.deepEqual(heirs(page), ["9号 陌客*"]);
  assert.equal(hint(page), "");
  assert.equal(getWinner(), "");
  assert.deepEqual(await identity(page, 9), { role: "陌客", alignment: "good" });
  assert.ok(list(page).some((item) => /^9号 小恶魔 不用处理 今晚刚接任，下一晚才行动$/.test(item)), list(page).join("\n"));

  page.tap("guide-succeed", "9号");
  assert.deepEqual(saved(page), before);
  assert.deepEqual(page.nights(), nights);
  assert.match(hint(page), HANDED_ON);

  // By day as well, and not once he is dead: then nobody is left to take over.
  await toDay(page);
  assert.match(hint(page), HANDED_ON);
  assert.equal(getWinner(), "");
  await byHand(page, 9, "status", "executed");
  assert.match(hint(page), /没有恶魔存活.*如果有人接任恶魔/);
  assert.equal(getWinner(), "good");
});

test("minions and 陌客: both stand there, the minions first, and somebody has to take over", async (t) => {
  const page = await open(t, { ...SEATS, 1: { trueRole: "陌客", condition: "drunk" }, 8: "占卜师" });
  selfKill(page);
  assert.match(row(page), /^谁接任小恶魔？ 点一名爪牙，他的真实身份就改过去，阵营不变；1号 陌客：可能被当作爪牙，由你决定，但他已醉酒，能力可能无效$/);
  assert.deepEqual(heirs(page), ["5号 投毒者", "1号 陌客"]);
  assert.match(review(page), /还没选谁接任小恶魔/);
  page.tap("guide-succeed", "1号");
  assert.deepEqual(heirs(page), ["5号 投毒者", "1号 陌客*"], "in the same places");
  page.tap("guide-succeed", "5号");
  assert.deepEqual([page.player(1).trueRole, page.player(1).trueAlignment, page.player(5).trueRole], ["陌客", "good", "小恶魔"]);
  assert.deepEqual(heirs(page), ["5号 投毒者*", "1号 陌客"]);
  assert.doesNotMatch(row(page), /请在魔典核对/, "evil as before");
});

test("who took over began as nobody knows whom, when the first night does not say", async (t) => {
  const page = await open(t);
  // Changed on night 2 already, with nothing recorded of the first night.
  await byHand(page, 5, "trueRole", "男爵");
  assert.equal((await identity(page, 5)).role, "");
  selfKill(page);
  const nights = structuredClone(page.nights());
  page.tap("guide-succeed", "5号");
  assert.equal(page.player(5).trueRole, "小恶魔");
  assert.deepEqual(await identity(page, 5), { role: "", alignment: "" });
  assert.deepEqual(page.nights(), nights, "and nothing is made up");
});

test("demon_succession and what the hint reads from the ability say the same", async (t) => {
  const page = await open(t);
  const { getHandover } = await page.load("notes/night-effects.js");
  const found = fs.readdirSync(path.join(LIBRARY, "roles")).filter((name) => fs.readFileSync(path.join(LIBRARY, "roles", name), "utf8").includes("demon_succession"))
    .map((name) => readRole(name.split("-")[0]))
    .flatMap((role) => role.abilityData.deduction.worldEffects.filter(({ type }) => type === "demon_succession").map((effect) => ({ role, effect })));
  assert.ok(found.some(({ role }) => role.name === "小恶魔"));
  for (const { role, effect } of found) {
    const expected = { "self_kill_at_night any_minion": { status: "night-dead", type: "minion", isOnce: false }, "demon_death self": null };
    const kind = `${effect.trigger} ${effect.successor}`;
    assert.ok(kind in expected, `${role.name}: ${kind} has no buttons yet`);
    assert.deepEqual(getHandover(role), expected[kind], role.name);
  }
});

test("the death or the choice taken back after somebody took over: pointed out until he is changed back", async (t) => {
  const page = await open(t);
  selfKill(page);
  page.tap("guide-succeed", "5号");
  page.mark(4, "夜里死亡");
  assert.equal(page.status(4), "alive");
  assert.match(row(page), /小恶魔现在不是死于自己：请撤回接任/);
  assert.deepEqual(heirs(page), ["5号 投毒者*"]);
  page.tap("guide-done");
  assert.match(review(page), /4号 小恶魔 · .*5号接任了，但小恶魔没有自杀/);
  page.goTo("4号 小恶魔");
  page.tap("guide-succeed", "5号");
  assert.equal(page.player(5).trueRole, "投毒者");
  assert.equal(row(page), "");
});

test("who cannot be changed here: 是X, nobody alive, and whoever took over before the page was reloaded", async (t) => {
  let page = await open(t, { ...SEATS, 5: { trueRole: "占卜师", storytellerNotes: "是提线木偶" }, 8: "占卜师" });
  selfKill(page);
  assert.deepEqual(heirs(page), []);
  assert.match(row(page), /5号 提线木偶的真实身份要在魔典里改/);
  page.tap("select-story-player", "5号 去改身份");
  assert.equal(page.state.notes.ui.selectedPlayerId, page.player(5).id);

  page = await open(t, { ...SEATS, 5: "占卜师", 8: "占卜师" });
  selfKill(page);
  assert.match(row(page), /没有存活的爪牙可以接任/);
  assert.match(hint(page), /没有恶魔存活.*如果有人接任恶魔/, "now it may be over");
  assert.equal((await page.load("replay/settlement-prefill.js")).getSettlementPrefill(page.current()).winner, "good");
  page.tap("guide-done");
  assert.doesNotMatch(review(page), /接任/);

  page = await open(t);
  selfKill(page);
  await byHand(page, 5, "trueRole", "小恶魔");
  assert.deepEqual(heirs(page), [], "changed in the grimoire: nothing to put him back to");
  assert.match(row(page), /^5号 接任小恶魔 .*要撤回时，去魔典改他的真实身份/);
  assert.ok(buttonsOf(page, "select-story-player").some((button) => button.textContent === "去改身份"));
  page.tap("guide-done");
  assert.doesNotMatch(review(page), /小恶魔/);
});

test("a copy of what he was does not outlive the night, nor the change it belongs to", async (t) => {
  const page = await open(t);
  selfKill(page);
  page.tap("guide-succeed", "5号");
  const button = buttonsOf(page, "guide-succeed").find((item) => item.textContent.startsWith("5号"));
  await toDay(page);
  await toNight(page, 3);
  page.goTo("5号 小恶魔");
  page.wait(1000);
  page.actions.handleNotesAction({ ...button, closest: buttonsOf(page, "guide-done")[0].closest });
  assert.equal(page.player(5).trueRole, "小恶魔", "a button left from last night does nothing");
});

test("only a demon who really has the ability, and who really dies of it", async (t) => {
  const page = await open(t, { ...SEATS, 4: "小恶魔", 7: { trueRole: "小恶魔", storytellerNotes: "是酒鬼" } });
  page.goTo("7号 小恶魔");
  page.tap("pick-seat", "7");
  await byHand(page, 7, "status", "night-dead");
  assert.equal(row(page), "", "酒鬼 who believes it");
  page.goTo("4号 小恶魔");
  page.tap("pick-seat", "4");
  page.mark(4, "没有死亡");
  assert.equal(row(page), "");
  await byHand(page, 4, "status", "executed");
  assert.equal(row(page), "", "executed");
  await byHand(page, 4, "status", "night-dead");
  assert.match(row(page), /谁接任小恶魔/, "marked in the grimoire instead of here");
});

const heirButton = (page) => buttonsOf(page, "heir-succeed");

test("红唇女郎: the demon executed with enough alive, she takes over from the hint, and back", async (t) => {
  const DAY_2 = { phaseType: "day", phaseNumber: 2 };
  const page = await open(t, { ...SEATS, 8: "红唇女郎" }, { phase: DAY_2 });
  await byHand(page, 4, "status", "executed");
  assert.match(hint(page), /没有恶魔存活.* 8号 红唇女郎：恶魔死亡时有 9 名玩家存活，由他接任。/);
  assert.doesNotMatch(hint(page), /如果有人接任恶魔/);
  assert.deepEqual(heirButton(page).map((button) => button.textContent), ["8号 接任小恶魔"]);
  const { getSettlementPrefill } = await page.load("replay/settlement-prefill.js");
  const getWinner = () => getSettlementPrefill(page.current()).winner;
  assert.equal(getWinner(), "", "not certain while she should have taken over");
  const before = saved(page);
  const nights = structuredClone(page.nights());
  page.tap("heir-succeed", "8号");
  assert.equal(getWinner(), "");
  assert.deepEqual([page.player(8).trueRole, page.player(8).newRoleNight], ["小恶魔", 3]);
  assert.equal(hint(page), "");
  assert.match(heirBar(page), /^8号 红唇女郎接任小恶魔/);
  assert.deepEqual(await identity(page, 8), { role: "红唇女郎", alignment: "evil" });
  page.tap("heir-succeed", "撤回");
  assert.deepEqual(saved(page), before);
  assert.deepEqual(page.nights(), nights);
  assert.match(hint(page), /由他接任/);

  // She acts on the very next night.
  page.tap("heir-succeed", "8号");
  await toNight(page, 3);
  assert.equal(heirBar(page), "", "only on the day itself");
  assert.ok(list(page).some((item) => /^8号 小恶魔 待办/.test(item)), list(page).join("\n"));
});

test("红唇女郎: too few alive, drunk, or not certain how many", async (t) => {
  const dead = (phaseType, phaseNumber) => ({ status: "night-dead", death: { phaseType, phaseNumber, cause: "night" } });
  const seats = (...others) => ({
    ...SEATS, 8: "红唇女郎", 4: { trueRole: "小恶魔", ...dead("night", 2) },
    ...Object.fromEntries(others.map((death, index) => [[1, 2, 3, 6, 7][index], { trueRole: SEATS[[1, 2, 3, 6, 7][index]], ...death }])),
  });
  const early = dead("night", 1);
  let page = await open(t, seats(early, early, early, early, early), { phase: { phaseType: "day", phaseNumber: 2 } });
  assert.match(hint(page), /没有恶魔存活.*小恶魔死亡时可能传位/);
  assert.equal(heirButton(page).length, 0, "four were alive");

  page = await open(t, seats(early, early, early, early, dead("night", 2)), { phase: { phaseType: "day", phaseNumber: 2 } });
  assert.match(hint(page), /可能不到 5 名玩家存活，请核对，够了才由他接任/, "whoever else died that night may have been first");
  assert.equal(heirButton(page).length, 1);

  page = await open(t, seats(early, early, early, early, dead("night", 3)), { phase: { phaseType: "day", phaseNumber: 3 } });
  assert.match(hint(page), /有 5 名玩家存活，由他接任/, "dead since");
  await byHand(page, 8, "condition", "drunk");
  assert.match(hint(page), /由他接任，但他已醉酒，能力可能无效/);
  await byHand(page, 8, "status", "executed");
  assert.equal(heirButton(page).length, 0);
});

test("小恶魔 kills himself with 红唇女郎 in play: her line stands in the same row", async (t) => {
  const page = await open(t, { ...SEATS, 8: "红唇女郎" });
  selfKill(page);
  assert.match(row(page), /8号 红唇女郎：恶魔死亡时有 9 名玩家存活，由他接任/);
  assert.deepEqual(heirs(page), ["5号 投毒者", "8号 红唇女郎"]);
});

test("whoever takes over before the demon's step came acts in his stead tonight", async (t) => {
  const page = await open(t, { ...SEATS, 8: "红唇女郎" });
  await byHand(page, 4, "status", "night-dead");
  assert.match(hint(page), /由他接任/, "killed by somebody else");
  page.tap("heir-succeed", "8号");
  assert.ok(list(page).some((item) => /^8号 小恶魔 待办/.test(item)), list(page).join("\n"));
});

test("behind the shield nothing of it is shown, and no button works", async (t) => {
  const page = await open(t, { ...SEATS, 8: "红唇女郎" }, { phase: { phaseType: "day", phaseNumber: 2 } });
  await byHand(page, 4, "status", "executed");
  const [button] = heirButton(page);
  page.tap("toggle-story-privacy");
  assert.equal(heirButton(page).length, 0);
  assert.doesNotMatch(page.app.innerHTML.replace(/<datalist[\s\S]*?<\/datalist>/g, ""), /接任|红唇女郎/);
  page.wait(1000);
  page.actions.handleNotesAction(button);
  assert.equal(page.player(8).trueRole, "红唇女郎");
});

test("every succession in the library is one of the two that have buttons", () => {
  const known = [["self_kill_at_night", "any_minion"], ["demon_death", "self"]].map(String);
  fs.readdirSync(path.join(LIBRARY, "roles")).filter((name) => fs.readFileSync(path.join(LIBRARY, "roles", name), "utf8").includes("demon_succession"))
    .map((name) => readRole(name.split("-")[0])).forEach((role) => role.abilityData.deduction.worldEffects.filter((effect) => effect.type === "demon_succession")
      .forEach((effect) => assert.ok(known.includes(String([effect.trigger, effect.successor])), role.name)));
});

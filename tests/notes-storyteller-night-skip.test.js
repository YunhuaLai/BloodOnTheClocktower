// 夜间向导自己越过今晚不行动的人（已死亡、死亡当晚才唤醒），和顶栏「+」离开夜晚前的核对。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { byHand, openMarks, readRole, toDay, toNight } = require("./fixtures/guide-marks-page");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const script = yaml.load(fs.readFileSync(path.join(LIBRARY, "scripts/s001-暗流涌动.yaml"), "utf8"));
const roles = script.roleIds.map(readRole);
const setup = { scriptMode: "script", scriptId: script.id, scriptName: script.name, playerCount: 7 };
// 其他夜晚的顺序：投毒者、僧侣、小恶魔、守鸦人、共情者。
const SEATS = { 1: "共情者", 2: "僧侣", 3: "守鸦人", 4: "小恶魔", 5: "投毒者", 6: "士兵", 7: "贞洁者" };
const NIGHT_2 = { phaseType: "night", phaseNumber: 2 };

const open = (t, seats = SEATS, options = {}) => openMarks(t, { roles, scripts: [script], setup, seats, phase: NIGHT_2, ...options });
const executed = (trueRole) => ({ trueRole, status: "executed", death: { phaseType: "day", phaseNumber: 1, cause: "execution" } });
const key = (page, seat, roleId) => JSON.stringify([page.player(seat).id, roleId]);
const steps = (page, night = 2) => page.nights()[night]?.steps || {};
const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
/** The steps in the list, as "守鸦人 不用处理". */
const list = (page) => [...page.html().matchAll(/<button type="button" class="story-guide-step[\s\S]*?<strong>\d+号 ([^<（]*)[\s\S]*?<small>([^<]*)<\/small>/g)].map(([, name, label]) => `${name} ${label}`);
/** What 天亮前核对 lists, without 「未发现待核对项」. */
const review = (page) => text(page.html().match(/<div class="story-guide-jumps">([\s\S]*?)<\/div>/)?.[1] || "").replace("未发现待核对项", "");
/** The steps the guide stops at by itself, each of them skipped. */
const walk = (page) => {
  const names = [];
  while (!/都处理完了/.test(page.title())) {
    names.push(page.title().split("号 ")[1]);
    page.tap("guide-skip");
  }
  return names;
};

test("the guide goes past the dead and those who wake only when they die; they stay in the list", async (t) => {
  const page = await open(t, { ...SEATS, 5: executed("投毒者") });
  assert.match(page.title(), /僧侣/, "not the executed 投毒者, who comes first");
  assert.match(page.html(), /已确认 0\/3/);
  assert.match(page.html(), /<strong>全部步骤<\/strong><span>共 5 步，2 步今晚不用处理/);
  assert.deepEqual(list(page), ["投毒者 不用处理", "僧侣 待办", "小恶魔 待办", "守鸦人 不用处理", "共情者 待办"]);
  assert.ok(!page.buttons().some((item) => item.textContent === "上一步"), "nor back to him");
  assert.doesNotMatch(review(page), /投毒者|守鸦人/);

  assert.deepEqual(walk(page), ["僧侣", "小恶魔", "共情者"]);
  assert.equal(review(page), "2号 僧侣 · 已跳过 4号 小恶魔 · 已跳过 1号 共情者 · 已跳过");
  assert.deepEqual(Object.keys(steps(page)).sort(), [key(page, 1, "r005"), key(page, 2, "r008"), key(page, 4, "r021")].sort(), "nothing is written of the others");
  page.tap("guide-jump", "上一步");
  assert.match(page.title(), /共情者/);
});

test("whoever is killed tonight while it is still to come is asked for, or no longer", async (t) => {
  const page = await open(t);
  page.goTo("小恶魔");
  page.tap("pick-seat", "3");
  page.mark(3, "夜里死亡");
  assert.match(page.title(), /小恶魔/, "the guide stays where it is");
  assert.ok(list(page).includes("守鸦人 待办"));
  page.tap("guide-done");
  assert.match(page.title(), /守鸦人/);

  // He did not die after all, but 共情者 did, whose step comes later.
  page.goTo("小恶魔");
  page.mark(3, "夜里死亡");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "1");
  page.mark(1, "夜里死亡");
  assert.deepEqual(list(page).slice(-2), ["守鸦人 不用处理", "共情者 不用处理"]);
  page.tap("guide-done");
  assert.deepEqual(walk(page), ["投毒者", "僧侣"]);
});

test("a night that is over opens again for 守鸦人 when he turns out to have died in it", async (t) => {
  const page = await open(t);
  walk(page);
  page.tap("guide-finish");
  assert.equal(page.current().phaseType, "day");
  page.tap("advance-phase", "上一阶段");
  assert.match(page.title(), /本夜已结束/);
  await byHand(page, 3, "status", "night-dead");
  assert.match(page.title(), /守鸦人/);
  assert.equal(steps(page)[key(page, 3, "r009")], undefined, "it was not written down as skipped");
});

test("a step that rests can be opened and filled in later; then it is looked at again", async (t) => {
  const page = await open(t, { ...SEATS, 5: executed("投毒者") });
  page.goTo("投毒者");
  assert.match(page.step(), /已死亡/);
  page.render();
  assert.match(page.title(), /投毒者/, "opened on purpose, it stays");
  page.tap("guide-skip");
  assert.match(page.title(), /僧侣/);
  assert.equal(steps(page)[key(page, 5, "r017")], undefined, "nothing to skip");

  page.goTo("投毒者");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "1");
  assert.ok(list(page).includes("投毒者 待办"));
  assert.match(review(page), /投毒者 · 尚未确认/);
  page.tap("guide-done");
  assert.match(review(page), /投毒者 · 已行动，请核对已死亡/);
  // Confirmed with nothing on it as well.
  page.goTo("守鸦人");
  page.tap("guide-done");
  assert.match(review(page), /守鸦人 · 已行动，请核对死亡当晚才唤醒/);
});

test("凶星 the other way round: only the dead one is asked for", async (t) => {
  const page = await openMarks(t, { roles: [...roles, readRole("r365")], seats: { 1: "小恶魔", 4: "凶星" }, phase: NIGHT_2 });
  assert.deepEqual(list(page), ["小恶魔 待办", "凶星 不用处理"]);
  page.goTo("小恶魔");
  page.tap("pick-seat", "4");
  page.mark(4, "夜里死亡");
  assert.deepEqual(list(page), ["小恶魔 待办", "凶星 待办"]);
  page.tap("guide-done");
  assert.match(page.title(), /凶星/);
  await byHand(page, 4, "status", "alive");
  assert.match(page.title(), /都处理完了/, "back to life, there is nothing to stay for");
});

test("守鸦人 executed by day, or done on the night he died, has nothing left to do", async (t) => {
  const page = await open(t, { ...SEATS, 3: executed("守鸦人") });
  assert.ok(list(page).includes("守鸦人 不用处理"));
  Object.assign(page.player(3), { status: "night-dead", death: { ...NIGHT_2, cause: "night" } });
  page.render();
  page.goTo("守鸦人");
  page.tap("pick-seat", "4");
  page.tap("guide-done");
  assert.ok(list(page).includes("守鸦人 ✓"));
  await toNight(page, 3);
  assert.ok(list(page).includes("守鸦人 不用处理"));
});

test("守鸦人 brought back to life and killed again is asked once more", async (t) => {
  const page = await open(t, { ...SEATS, 3: { trueRole: "守鸦人", status: "night-dead", death: { phaseType: "night", phaseNumber: 2, cause: "night" } } });
  page.goTo("守鸦人");
  page.tap("pick-seat", "4");
  page.tap("guide-done");
  await toDay(page);
  await byHand(page, 3, "status", "alive");
  await toNight(page, 3);
  assert.ok(list(page).includes("守鸦人 不用处理"));
  await byHand(page, 3, "status", "night-dead");
  assert.ok(list(page).includes("守鸦人 待办"));
});

test("a game from before: the place the guide had taken on a dead player is given up, his old steps read as they were", async (t) => {
  const page = await open(t, { ...SEATS, 5: executed("投毒者"), 1: executed("共情者") });
  const older = {
    steps: { [key(page, 1, "r005")]: { status: "skip" }, [key(page, 2, "r008")]: { status: "done" } },
    cursor: key(page, 5, "r017"), finished: false,
  };
  page.current().storyteller.nights = { 2: structuredClone(older) };
  page.render();
  assert.match(page.title(), /小恶魔/);
  assert.ok(list(page).includes("共情者 已跳过"));
  assert.doesNotMatch(review(page), /共情者|投毒者/);
  assert.deepEqual(page.nights()[2], older, "looking at it changes nothing");
});

test("a player who only acts out a role, or acts before the demon kills them, is not passed over", async (t) => {
  const page = await open(t);
  page.goTo("小恶魔");
  page.tap("pick-seat", "2");
  page.mark(2, "夜里死亡");
  // 僧侣 comes before 小恶魔: he still chooses, though he is dead by now.
  assert.ok(list(page).includes("僧侣 待办"));
  assert.match(review(page), /僧侣 · 尚未确认/);
});

// 顶栏的「下一阶段」。
const isDay = (page) => page.current().phaseType === "day";

test("下一阶段 ends a storyteller's night as 提前天亮 does: what is left is listed and asked about, then marked as skipped", async (t) => {
  const asked = [];
  for (const [action, label] of [["advance-phase", "下一阶段"], ["guide-finish", "提前天亮"]]) {
    const page = await open(t, { ...SEATS, 5: executed("投毒者") });
    page.goTo("僧侣");
    page.tap("pick-seat", "6");
    page.tap("guide-done");
    page.dialogs.answer = false;
    const before = JSON.stringify(page.nights());
    page.tap(action, label);
    assert.equal(isDay(page), false, "no is no");
    assert.equal(JSON.stringify(page.nights()), before);
    page.dialogs.answer = true;
    page.tap(action, label);
    assert.equal(isDay(page), true);
    asked.push(page.dialogs.confirm[1]);
    assert.equal(page.nights()[2].finished, true);
    assert.deepEqual(Object.entries(steps(page)).map(([id, { status }]) => `${JSON.parse(id)[1]} ${status}`).sort(), ["r005 skip", "r008 done", "r021 skip"]);
  }
  assert.equal(asked[0], "4号 小恶魔 · 尚未确认\n1号 共情者 · 尚未确认\n已核对状态到期，结束本夜并进入白天 2？");
  assert.equal(asked[0], asked[1]);
});

test("下一阶段 asks nothing when nothing is left, and the night is over all the same", async (t) => {
  const page = await open(t, { 4: executed("小恶魔"), 6: "士兵" });
  page.tap("advance-phase", "下一阶段");
  assert.deepEqual([page.dialogs.confirm.length, isDay(page), page.nights()[2].finished], [0, true, true]);

  // By day, back again, and to a phase picked in the list: as before.
  page.tap("advance-phase", "下一阶段");
  assert.equal(page.current().phaseType, "night");
  await byHand(page, 5, "trueRole", "投毒者");
  page.tap("advance-phase", "上一阶段");
  assert.deepEqual([page.current().phaseType, page.current().phaseNumber], ["day", 2]);
  page.tap("advance-phase", "下一阶段");
  page.actions.handleNotesAction({ dataset: { notesAction: "set-phase", phaseType: "day", phaseNumber: "3" }, closest: () => null });
  assert.deepEqual([page.current().phaseType, page.current().phaseNumber], ["day", 3]);
  assert.equal(page.dialogs.confirm.length, 0);
});

test("下一阶段 in a player's own game, or once the game is over, asks nothing", async (t) => {
  for (const change of [{ mode: "player" }, { endedAt: "2026-12-24T01:00:00.000Z" }]) {
    const page = await open(t);
    Object.assign(page.current(), change);
    page.render();
    page.tap("advance-phase", "下一阶段");
    assert.deepEqual([page.dialogs.confirm.length, isDay(page)], [0, true]);
    assert.equal(page.nights()[2], undefined);
  }
});

test("下一阶段 while the private information is hidden says only how much is left", async (t) => {
  const page = await open(t);
  page.tap("toggle-story-privacy");
  page.tap("advance-phase", "下一阶段");
  assert.deepEqual(page.dialogs.confirm, ["夜间向导还有 4 步没处理或没核对。结束本夜并进入白天 2？"]);
  assert.equal(isDay(page), true);
});

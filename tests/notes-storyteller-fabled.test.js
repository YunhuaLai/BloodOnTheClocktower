// 夜间向导里的传奇角色：没有玩家、只有提醒的步骤（notes-storyteller-night-order.js 的 getFabledSteps，notes-storyteller-guide.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const roleFiles = new Map(fs.readdirSync(path.join(LIBRARY, "roles")).map((name) => [name.split("-")[0], name]));
const readRole = (id) => yaml.load(fs.readFileSync(path.join(LIBRARY, "roles", roleFiles.get(id)), "utf8"));
const fabled = (id, name, firstNightReminder, otherNightReminder) =>
  ({ id, name, en: name, type: "fabled", ability: `${name}的能力。`, firstNightReminder, otherNightReminder });

// 共情者、厨师、占卜师、小恶魔、投毒者、洗衣妇、僧侣
const people = ["r005", "r004", "r006", "r021", "r017", "r001", "r008"].map(readRole);
const rules = [
  // With data for it, so 爪牙信息 and 恶魔信息 come after its step.
  { ...fabled("r9001", "春风", "不要让爪牙和恶魔互相认识。", "今晚决定降临哪一种。"), notesRules: { evilInfo: { note: "按春风处理。" } } },
  fabled("r9002", "夏雨", "", "如果降临的是夏雨：<死>一人。"),
  fabled("r9003", "秋霜", "", "如果降临的是秋霜：唤醒恶魔。"),
  fabled("r9004", "冬雪", "1", "宣布天气。"),
  fabled("r9005", "没用上", "没有用上的提醒。", "没有用上的提醒。"),
  fabled("r9006", "不在夜里", "", ""),
];
const roles = [...people, ...rules];
const id = (name) => roles.find((role) => role.name === name).id;
const ids = (text) => text.split(" ").map(id);

const board = {
  id: "s900", name: "传奇板子", roleIds: people.map((role) => role.id),
  fabledIds: ids("春风 夏雨 秋霜 冬雪 不在夜里"),
  nightOrder: {
    first: ids("春风 投毒者 没用上 洗衣妇 共情者 占卜师"),
    other: ids("春风 投毒者 僧侣 夏雨 秋霜 冬雪 没用上 小恶魔 共情者 占卜师"),
  },
};
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "僧侣" };
const openBoard = (t, { seats = SEATS, phase = { phaseType: "night", phaseNumber: 2 } } = {}) => openGuide(t, {
  roles, scripts: [board], seats, phase, setup: { scriptMode: "script", scriptId: "s900", playerCount: 7 },
});

/** The steps as the guide lists them: 「春风」, 「5号 投毒者」. */
const listed = (page) => [...page.html().matchAll(/class="story-guide-step[ "][\s\S]*?<strong>([^<]*)<\/strong>/g)].map((match) => match[1]);
const reviewed = (page) => page.html().slice(page.html().lastIndexOf('<div class="story-guide-jumps">')).match(/^[\s\S]*?<\/div>/)[0];
const counted = (page) => page.html().match(/已确认 (\d+\/\d+)/)[1];
const keyOf = (name) => JSON.stringify([null, id(name)]);

test("fabled roles in play stand in the night order, neighbours on one screen, only as reminders", async (t) => {
  const page = await openBoard(t);
  assert.deepEqual(listed(page), ["春风", "5号 投毒者", "7号 僧侣", "夏雨、秋霜、冬雪", "4号 小恶魔", "1号 共情者", "3号 占卜师"]);

  assert.equal(page.title(), "第 1 步 · 春风");
  assert.match(page.step(), /传奇角色/);
  assert.match(page.step(), /今晚决定降临哪一种。/);
  assert.doesNotMatch(page.step(), /都用不上就跳过/, "nothing to choose from");

  page.goTo("夏雨");
  assert.match(page.step(), /都用不上就跳过/);
  assert.match(page.step(), /<strong>夏雨<\/strong>如果降临的是夏雨：&lt;死&gt;一人。/);
  assert.match(page.step(), /<strong>秋霜<\/strong>如果降临的是秋霜：唤醒恶魔。/);
  assert.match(page.step(), /<strong>冬雪<\/strong>宣布天气。/);
  const step = page.step().replace(/<button[^>]*"toggle-story-privacy"[\s\S]*?<\/button>/, "");
  assert.doesNotMatch(step, /<(?:input|textarea|select)|data-notes-action|undefined|null号/, "nothing to fill in, nothing to tell");
  assert.match(page.html(), /data-player-id="" data-role-id="r9002"/);
});

test("the first night has its own fabled roles, and a role between them keeps their screens apart", async (t) => {
  const page = await openBoard(t, { phase: { phaseType: "night", phaseNumber: 1 } });
  assert.deepEqual(listed(page), ["春风", "爪牙信息", "恶魔信息", "5号 投毒者", "6号 洗衣妇", "1号 共情者", "3号 占卜师"]);
  assert.match(page.step(), /不要让爪牙和恶魔互相认识。/);

  // Which screens there are depends on the board, not on who is in play: the key of a step stays the same.
  page.state.scripts[0].nightOrder.first = ids("春风 投毒者 夏雨 冬雪 共情者");
  page.player(5).trueRole = "";
  page.render();
  assert.deepEqual(listed(page), ["春风", "恶魔信息", "夏雨、冬雪", "1号 共情者"]);
});

test("a number written twice in the night order counts where it stands first", async (t) => {
  const page = await openBoard(t);
  page.state.scripts[0].nightOrder.other = ids("春风 投毒者 夏雨 春风 秋霜 投毒者 夏雨 小恶魔");
  page.render();
  assert.deepEqual(listed(page), ["春风", "5号 投毒者", "夏雨、秋霜", "4号 小恶魔"]);
  assert.match(page.html(), /已确认 0\/4/);
});

// One place in the night order is one role, so a player could only share it by being the fabled role themselves.
test("nobody shares the place of a fabled step: its name is no character of a player", async (t) => {
  const page = await openBoard(t, { seats: { ...SEATS, 1: "春风", 2: "冬雪" } });
  assert.deepEqual(listed(page), ["春风", "5号 投毒者", "7号 僧侣", "夏雨、秋霜、冬雪", "4号 小恶魔", "3号 占卜师"]);
});

test("a fabled step is confirmed or skipped, and is never one without a record", async (t) => {
  const page = await openBoard(t);
  page.tap("guide-done");
  assert.equal(page.title(), "第 2 步 · 5号 投毒者");
  assert.match(page.step(), /data-notes-action="pick-seat"/, "the next player's first seat field is open");
  page.goTo("夏雨");
  page.tap("guide-skip");
  assert.equal(page.title(), "第 5 步 · 4号 小恶魔");
  assert.deepEqual(page.nights()[2].steps, { [keyOf("春风")]: { status: "done" }, [keyOf("夏雨")]: { status: "skip" } }, "one entry for the screen, status only");
  assert.equal(counted(page), "1/7");

  assert.doesNotMatch(reviewed(page), /春风/);
  assert.match(reviewed(page), />夏雨、秋霜、冬雪 · 已跳过</);
  page.goTo("夏雨");
  assert.match(page.step(), /已跳过/);
  page.tap("guide-done");
  assert.doesNotMatch(reviewed(page), /夏雨|没有记录[^<]*春风/);

  page.goTo("春风");
  assert.match(page.step(), /已确认/);
  while (!/都处理完了/.test(page.title())) page.tap("guide-done");
  assert.equal(counted(page), "7/7");
  page.tap("guide-jump", "上一步");
  assert.equal(page.title(), "第 7 步 · 3号 占卜师");
});

test("roles dealt again: a confirmed fabled step has to be done again with the new characters", async (t) => {
  const page = await openBoard(t, { phase: { phaseType: "night", phaseNumber: 1 } });
  page.tap("guide-done");
  assert.match(page.title(), /^第 2 步/);
  page.tap("random-assign-roles");
  assert.equal(page.dialogs.confirm.length, 1);
  assert.equal(page.title(), "第 1 步 · 春风");
  assert.match(reviewed(page), />春风 · 尚未确认</);
  assert.match(counted(page), /^0\//);
});

test("nobody looked at a fabled step: it is named before dawn, and the ended night stays ended", async (t) => {
  const page = await openBoard(t);
  assert.match(reviewed(page), />春风 · 尚未确认</);
  page.tap("guide-finish");
  assert.match(page.dialogs.confirm[0], /春风 · 尚未确认/);
  assert.match(page.dialogs.confirm[0], /夏雨、秋霜、冬雪 · 尚未确认/);
  assert.equal(page.current().phaseType, "day");
  assert.equal(page.nights()[2].steps[keyOf("夏雨")].status, "skip");

  Object.assign(page.current(), { phaseType: "night", phaseNumber: 2 });
  page.render();
  assert.equal(page.title(), "本夜已结束");
  assert.equal(listed(page).length, 7);
});

test("a game from before: an ended night is as it was, a night under way gets the steps", async (t) => {
  const page = await openBoard(t);
  const stepOf = (seat) => JSON.stringify([page.player(seat).id, id(page.player(seat).trueRole)]);
  const done = Object.fromEntries([5, 7, 4, 1, 3].map((seat) => [stepOf(seat), { status: "done" }]));
  const open = (night) => {
    const saved = JSON.parse(JSON.stringify({ ...page.current(), storyteller: { ...page.current().storyteller, nights: { 2: night } } }));
    page.state.notes.games = [page.notes.normalizeGame(saved, 0)];
    page.render();
  };

  open({ steps: done, cursor: "", finished: true });
  assert.equal(page.title(), "本夜已结束");
  assert.equal(counted(page), "5/5");
  assert.deepEqual(listed(page), ["5号 投毒者", "7号 僧侣", "4号 小恶魔", "1号 共情者", "3号 占卜师"]);
  assert.doesNotMatch(page.html(), /春风|夏雨/);
  assert.deepEqual(page.nights()[2], { steps: done, cursor: "", finished: true }, "opening it changes nothing");

  open({ steps: { [stepOf(5)]: { status: "done" } }, cursor: stepOf(7) });
  assert.equal(page.title(), "第 3 步 · 7号 僧侣", "stays where it was");
  assert.equal(counted(page), "1/7");
  assert.match(reviewed(page), />春风 · 尚未确认</);
});

test("by day the list has them one by one; without assigned roles it is as before", async (t) => {
  const page = await openBoard(t, { phase: { phaseType: "day", phaseNumber: 2 } });
  const items = () => [...page.app.innerHTML.matchAll(/<details class="story-night-item[\s\S]*?<strong>([^<]*)<\/strong>\s*<span>([^<]*)/g)].map((match) => `${match[1]}｜${match[2].trim()}`);
  assert.deepEqual(items().filter((text) => text.endsWith("传奇角色")), ["春风｜传奇角色", "夏雨｜传奇角色", "秋霜｜传奇角色", "冬雪｜传奇角色"]);
  assert.equal(items().length, 9);

  Object.assign(page.current(), { phaseType: "night" });
  page.current().players.forEach((player) => { player.trueRole = ""; });
  page.render();
  assert.equal(page.html(), "", "a preview, no guide");
  assert.equal(items().length, board.nightOrder.other.length);

  // One role is assigned, but only the fabled ones have something to do tonight.
  page.player(2).trueRole = "厨师";
  page.render();
  assert.deepEqual(listed(page), ["春风", "夏雨、秋霜、冬雪"]);
});

test("without a night order the chosen fabled roles that have a reminder for tonight come first", async (t) => {
  const page = await openGuide(t, {
    roles, seats: { 1: "共情者", 4: "小恶魔", 7: "僧侣" }, phase: { phaseType: "night", phaseNumber: 1 },
    setup: { scriptMode: "custom", customRoleIds: people.map((role) => role.id), fabledRoleIds: ids("春风 冬雪 不在夜里"), playerCount: 7 },
  });
  assert.deepEqual(listed(page), ["春风", "恶魔信息", "1号 共情者"], "「1」 is not a reminder");
  Object.assign(page.current(), { phaseNumber: 2 });
  page.render();
  assert.deepEqual(listed(page).length, 4);
  assert.ok(["春风、冬雪", "冬雪、春风"].includes(listed(page)[0]));

  Object.assign(page.current(), { fabledRoleIds: [] });
  page.render();
  assert.deepEqual(listed(page), ["1号 共情者", "4号 小恶魔", "7号 僧侣"]);
});

test("published boards: a fabled role in the night order is also in fabledIds, or its step would be missing", () => {
  const directory = path.join(LIBRARY, "scripts");
  const missing = fs.readdirSync(directory)
    .map((name) => fs.readFileSync(path.join(directory, name), "utf8"))
    .filter((text) => !/^status: draft\s*$/m.test(text))
    .flatMap((text) => {
      const { id: scriptId, name, nightOrder = {}, fabledIds = [] } = yaml.load(text);
      return [...new Set([...(nightOrder?.first || []), ...(nightOrder?.other || [])])]
        .filter((roleId) => !fabledIds.includes(roleId) && roleFiles.has(roleId))
        .filter((roleId) => /^type: fabled\s*$/m.test(fs.readFileSync(path.join(LIBRARY, "roles", roleFiles.get(roleId)), "utf8")))
        .map((roleId) => `${scriptId} ${name} ${roleId}`);
    });
  assert.deepEqual(missing, []);
});

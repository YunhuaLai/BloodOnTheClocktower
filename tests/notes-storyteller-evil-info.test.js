// 首夜的「爪牙信息」「恶魔信息」两步（notes-storyteller-evil-info.js）：谁醒来、大字给他们看什么。用真实角色资料。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const readRole = (id) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8"));
const people = ["r001", "r004", "r005", "r006", "r007", "r011", "r015", "r017", "r020", "r021", "r039", "r059", "r065", "r066", "r095", "r099", "r103", "r113", "r115", "r121", "r335", "r364", "r365", "r491"].map(readRole);
const rules = ["r288", "r414"].map(readRole);
// Not in the library: an ability that says it changes the info, without data for it.
const loner = { id: "r9001", name: "独行者", en: "Loner", type: "minion", ability: "每个夜晚，你会得知一个数字。你与其他邪恶玩家互相不认识。" };
const roles = [...people, ...rules, loner];
const BLUFFS = ["士兵", "送葬者", "洗衣妇"];
const NINE = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "共情者", 7: "厨师", 8: "占卜师", 9: "红唇女郎" };

async function open(t, seats = NINE, { bluffs = BLUFFS, count = 9, first = ["r059", "r066", "r095", "r115", "r017", "r121", "r039", "r005"], fabled = [], phaseNumber = 1 } = {}) {
  const page = await openGuide(t, {
    roles,
    scripts: [{ id: "s900", name: "互认测试", roleIds: [...people, loner].map((role) => role.id), fabledIds: fabled, nightOrder: { first: [...fabled, ...first], other: ["r017", "r021"] } }],
    seats: Object.fromEntries(Object.entries(seats).map(([seat, value]) => [seat, { condition: "sober", ...(typeof value === "string" ? { trueRole: value } : value) }])),
    phase: { phaseType: "night", phaseNumber },
    setup: { scriptMode: "script", scriptId: "s900", playerCount: count },
  });
  page.current().storyteller.bluffs = [...bluffs];
  page.render();
  return page;
}
const listed = (page) => [...page.html().matchAll(/class="story-guide-step[ "][\s\S]*?<strong>([^<]*)<\/strong>/g)].map((match) => match[1]);
const hints = (page) => [...page.step().matchAll(/<p class="story-step-hint">([^<]*)/g)].map((match) => match[1]);
const read = (page, name) => { page.goTo(name); return page.message(); };
const has = (page) => ["爪牙信息", "恶魔信息"].filter((name) => listed(page).includes(name));

test("the minions learn each other and the demon, the demon the minions and three bluffs, nobody a character", async (t) => {
  const page = await open(t);
  assert.deepEqual(listed(page).slice(0, 3), ["爪牙信息", "恶魔信息", "5号 投毒者"]);
  assert.equal(page.title(), "第 1 步 · 爪牙信息");
  assert.equal(page.message(), "恶魔：4号\n爪牙：5号、9号");
  assert.match(page.step(), /叫醒5号 投毒者、9号 红唇女郎。让他们互相认识，指出恶魔是谁。/);
  assert.doesNotMatch(page.step(), /data-storyteller-bluff|士兵/, "the minions' screen has nothing of the bluffs");
  assert.deepEqual(hints(page), []);

  page.tap("guide-show");
  assert.equal(page.dialogs.shown[0].children[0].textContent, "恶魔：4号\n爪牙：5号、9号");
  page.wait(1000);
  page.tap("guide-done");
  assert.equal(page.title(), "第 2 步 · 恶魔信息");
  assert.equal(page.message(), "你的爪牙：5号、9号\n不在场：士兵、送葬者、洗衣妇");
  page.tap("guide-done");
  assert.equal(page.title(), "第 3 步 · 5号 投毒者");
  assert.deepEqual(page.nights()[1].steps, {
    [JSON.stringify([null, "minion-info"])]: { status: "done" }, [JSON.stringify([null, "demon-info"])]: { status: "done" },
  }, "only that they are done: what was shown follows from the grimoire");
});

test("only on the first night, with seven players or more besides the travellers", async (t) => {
  const six = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "士兵" };
  assert.deepEqual(has(await open(t, six, { count: 6 })), []);
  const seven = await open(t, { ...six, 7: "送葬者" }, { count: 7 });
  assert.deepEqual(has(seven), ["爪牙信息", "恶魔信息"]);
  assert.equal(seven.message(), "恶魔：4号", "one minion has nobody else to learn");
  Object.assign(seven.player(7), { isTraveller: true, seatType: "traveller" });
  seven.render();
  assert.deepEqual(has(seven), []);
  assert.deepEqual(has(await open(t, NINE, { phaseNumber: 2 })), []);
  assert.deepEqual(has(await open(t, { ...NINE, 4: "无神论者", 5: "士兵", 9: "士兵" })), [], "nobody evil is in play");
});

test("missing bluffs are asked for in the step, and the demon is not shown half of it", async (t) => {
  const page = await open(t, NINE, { bluffs: ["士兵"] });
  assert.equal(read(page, "恶魔信息"), "");
  assert.match(page.step(), /还差 2 个伪装/);
  page.tap("guide-show");
  assert.equal(page.dialogs.shown.length, 0);
  assert.match(page.dialogs.alert[0], /请先填写/);
  page.tap("guide-done");
  while (!/都处理完了/.test(page.title())) page.tap("guide-skip");
  assert.match(page.html(), /恶魔信息 · 结果没有填齐/);

  page.goTo("恶魔信息");
  page.type('data-storyteller-bluff="1"', "厨师");
  assert.deepEqual(page.current().storyteller.bluffs, ["士兵", "厨师"]);
  assert.equal(page.type('data-storyteller-bluff="2"', "投毒者"), "你的爪牙：5号、9号\n不在场：士兵、厨师、投毒者", "实际告知 follows while typing");
  page.render();
  assert.match(page.step(), /厨师在场（2号）；投毒者不是善良角色/);
  page.type("data-message-text", "只给两个伪装");
  page.tap("guide-done");
  assert.equal(read(page, "恶魔信息"), "只给两个伪装", "rewritten by hand it stays");
});

test("a seat without a character, or no demon at all, is said", async (t) => {
  const page = await open(t, { ...NINE, 4: "", 8: "" });
  assert.deepEqual(has(page), ["爪牙信息"]);
  assert.equal(page.message(), "爪牙：5号、9号");
  assert.deepEqual(hints(page), ["4号、8号还没填真实身份，名单可能不全。", "场上没有恶魔，只让爪牙互相认识。"]);
});

test("罂粟种植者: strangers, the demon still gets the bluffs; not while he is poisoned or only believed", async (t) => {
  const page = await open(t, { ...NINE, 3: "罂粟种植者" });
  assert.deepEqual(listed(page).slice(0, 2), ["3号 罂粟种植者", "恶魔信息"]);
  assert.equal(read(page, "恶魔信息"), "不在场：士兵、送葬者、洗衣妇");
  assert.deepEqual(hints(page), ["3号 罂粟种植者：爪牙和恶魔互不相识。"]);
  assert.doesNotMatch(page.step(), /5号|9号|指出爪牙/);

  page.player(3).condition = "poisoned";
  page.render();
  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、9号");
  assert.deepEqual(hints(page), ["3号 罂粟种植者中毒：照常互认。"]);

  Object.assign(page.player(3), { condition: "sober", storytellerNotes: "是酒鬼" });
  page.render();
  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、9号");
  assert.deepEqual(hints(page), ["3号 罂粟种植者其实是酒鬼：照常互认。"]);
});

test("罂粟园 leaves both out, 假面狂欢 only the names", async (t) => {
  assert.deepEqual(has(await open(t, NINE, { fabled: ["r414"] })), []);
  const page = await open(t, NINE, { fabled: ["r288"] });
  assert.deepEqual(listed(page).slice(0, 2), ["假面狂欢", "恶魔信息"]);
  assert.equal(read(page, "恶魔信息"), "不在场：士兵、送葬者、洗衣妇");
  assert.match(hints(page)[0], /接头暗号/);
});

test("魔术师 is a demon to the minions and a minion to the demon, in the order of the seats", async (t) => {
  const page = await open(t, { ...NINE, 3: "魔术师" });
  assert.equal(read(page, "爪牙信息"), "恶魔：3号、4号\n爪牙：5号、9号");
  assert.deepEqual(hints(page), ["3号 魔术师会被爪牙当成恶魔，已写进恶魔里。"]);
  assert.match(read(page, "恶魔信息"), /^你的爪牙：3号、5号、9号\n/);
});

test("who takes himself for somebody else is not woken as a demon or minion", async (t) => {
  // 疯子 thinks that he is the demon, 提线木偶 that he is good: 「恶魔会知道你是提线木偶」 is a step of his own.
  const page = await open(t, { ...NINE, 3: { trueRole: "小恶魔", storytellerNotes: "是疯子" }, 9: { trueRole: "占卜师", storytellerNotes: "是提线木偶" }, 8: "红唇女郎" });
  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、8号");
  assert.deepEqual(hints(page), ["9号 提线木偶以为自己是善良角色：不要叫醒，也没写进这段话。"]);
  assert.match(read(page, "恶魔信息"), /^你的爪牙：5号、8号\n/);
  assert.match(page.step(), /叫醒4号 小恶魔。/);
  assert.deepEqual(hints(page), ["3号 疯子没写进这段话，轮到他那一步再告诉恶魔。", "9号 提线木偶没写进这段话，轮到他那一步再告诉恶魔。"]);

  page.state.scripts[0].nightOrder.first = ["r017"];
  Object.assign(page.player(8), { trueRole: "共情者", storytellerNotes: "是雕刻家" });
  page.render();
  assert.match(read(page, "恶魔信息"), /^你的爪牙：5号\n/);
  assert.deepEqual(hints(page), ["另外告诉恶魔：3号是疯子。", "另外告诉恶魔：9号是提线木偶。", "8号 雕刻家以为自己是善良角色，没写进这段话：恶魔是否得知，由你裁定。"]);
});

test("a demon who takes himself for a good player gets nothing; 超新星's minions get the bluffs for him", async (t) => {
  const star = { trueRole: "占卜师", storytellerNotes: "是凶星" };
  assert.deepEqual(has(await open(t, { ...NINE, 4: { trueRole: "士兵", storytellerNotes: "是绮月" }, 5: star, 9: star })), []);
  const page = await open(t, { ...NINE, 4: { trueRole: "共情者", storytellerNotes: "是超新星" } });
  assert.deepEqual(has(page), ["爪牙信息"]);
  assert.equal(page.message(), "恶魔：4号\n爪牙：5号、9号\n不在场：士兵、送葬者、洗衣妇");
  assert.deepEqual(hints(page), ["4号 超新星以为自己是善良角色，不要叫醒。"]);
});

test("军团, 召唤师, 小怪宝, 卡扎力", async (t) => {
  const legion = await open(t, { ...NINE, 4: "军团", 5: "军团", 6: "军团", 7: "军团", 8: "军团", 9: "军团" });
  assert.deepEqual(has(legion), ["恶魔信息"]);
  assert.match(read(legion, "恶魔信息"), /^恶魔：4号、5号、6号、7号、8号、9号\n不在场/);
  assert.match(legion.step(), /叫醒4号、5号、6号、7号、8号、9号 军团。/);
  assert.deepEqual(hints(legion), [
    "军团：军团彼此认识；伪装给几个由你决定，不给满三个时手写要给他们看的话。", "场上有 6 名恶魔，这段话会让他们互相认识。", "场上没有爪牙。",
  ]);

  const summoner = await open(t, { ...NINE, 4: "士兵", 9: "召唤师" });
  assert.deepEqual(has(summoner), ["爪牙信息"]);
  assert.equal(summoner.message(), "爪牙：5号、9号");
  assert.deepEqual(has(await open(t, { ...NINE, 4: "小怪宝" })), []);

  // He chooses his minions first; they are in the grimoire once the storyteller has written them there.
  const kazali = await open(t, { ...NINE, 4: "卡扎力", 5: "士兵", 9: "士兵" });
  assert.deepEqual(listed(kazali).slice(0, 2), ["4号 卡扎力", "恶魔信息"]);
  read(kazali, "恶魔信息");
  assert.deepEqual(hints(kazali), ["4号 卡扎力：先按他选的玩家改好魔典里的爪牙，再做这一步。", "场上没有爪牙。"]);
  Object.assign(kazali.player(5), { trueRole: "投毒者" });
  kazali.render();
  assert.deepEqual(listed(kazali).slice(0, 3), ["4号 卡扎力", "爪牙信息", "恶魔信息"]);
});

test("what no data covers is quoted for the storyteller to decide; 哲学家 may gain such an ability", async (t) => {
  const page = await open(t, { ...NINE, 1: "哲学家", 9: "独行者" });
  assert.equal(listed(page)[0], "1号 哲学家");
  read(page, "爪牙信息");
  assert.deepEqual(hints(page), [
    "1号 哲学家：如果他今晚获得了罂粟种植者或魔术师的能力，互认按那个能力改。",
    "9号 独行者会改变互认，请按能力裁定：你与其他邪恶玩家互相不认识。",
  ]);
});

test("behind the shield neither step is on the page, and a button left on the screen shows nothing", async (t) => {
  const page = await open(t);
  page.goTo("恶魔信息");
  const button = page.buttons().find((item) => item.dataset.notesAction === "guide-show");
  assert.ok(button);
  (await page.load("notes/notes-story-shield.js")).toggleStoryShield(page.current());
  page.wait(1000);
  page.actions.handleNotesAction(button);
  assert.deepEqual(page.dialogs.shown, []);
  for (const tab of ["storyteller", "timeline"]) {
    page.state.notes.ui.activeTab = tab;
    page.render();
    // Every role is among the suggestions of a field, whoever is in play.
    assert.doesNotMatch(page.app.innerHTML.replace(/<option[^>]*>/g, ""), /爪牙信息|恶魔信息|恶魔伪装 1|恶魔：4号|红唇女郎|士兵|data-guide/, tab);
  }
});

test("a night that has ended without these steps stays ended", async (t) => {
  const page = await open(t);
  const steps = {};
  page.current().storyteller.nights = { 1: { steps, cursor: "", finished: true } };
  [[5, "r017"], [1, "r005"], [6, "r005"]].forEach(([seat, role]) => { steps[JSON.stringify([page.player(seat).id, role])] = { status: "done" }; });
  page.render();
  assert.deepEqual(has(page), []);
  assert.match(page.title(), /已结束/);
});

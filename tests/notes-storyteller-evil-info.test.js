// 首夜的「爪牙信息」「恶魔信息」两步（notes-storyteller-evil-info.js）：谁醒来、大字给他们看什么。用真实角色资料。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const SCRIPT_DIR = path.resolve(__dirname, "../backend/data/library/scripts");
const roleFiles = fs.readdirSync(ROLE_DIR);
const readRole = (id) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8"));
const people = ["r001", "r004", "r005", "r006", "r007", "r011", "r015", "r017", "r020", "r021", "r039", "r059", "r065", "r066", "r095", "r099", "r103", "r113", "r115", "r121", "r325", "r335", "r364", "r365", "r491"].map(readRole);
const rules = ["r288", "r414"].map(readRole);
// Not in the library: an ability that says it changes the info, without data for it.
const loner = { id: "r9001", name: "独行者", en: "Loner", type: "minion", ability: "每个夜晚，你会得知一个数字。你与其他邪恶玩家互相不认识。" };
// Not of the board.
const outsiders = [{ id: "r9002", name: "旅人", en: "Wanderer", type: "traveller", ability: "" }, { id: "r9003", name: "女巫后人", en: "Heir", type: "townsfolk", ability: "" }];
const roles = [...people, ...rules, loner, ...outsiders];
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
const keyOf = (id) => JSON.stringify([null, `${id}-info`]);
const mark = (page, step, seat, label) => {
  page.goTo(step);
  page.tap("pick-seat", String(seat));
  page.tap("guide-mark", label);
  page.tap("guide-done");
};
/** The step as the list shows it: 「你的爪牙：… ✓」. */
const line = (page, name) => page.html().split('class="story-guide-step').find((item) => item.includes(`<strong>${name}</strong>`))
  ?.replace(/^[\s\S]*?<\/strong>/, "").replace(/<[^>]*>/g, " ").split("</button")[0].trim().split(/\s+/).slice(0, 2).join(" ");
const toReview = (page) => { while (!/都处理完了|已结束/.test(page.title())) page.tap("guide-skip"); };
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
  assert.deepEqual(page.nights()[1], {
    steps: {
      [keyOf("minion")]: { status: "done", told: "恶魔：4号\n爪牙：5号、9号" },
      [keyOf("demon")]: { status: "done", told: "你的爪牙：5号、9号\n不在场：士兵、送葬者、洗衣妇" },
    },
    cursor: JSON.stringify([page.player(5).id, "r017"]), finished: false,
  }, "what has been shown is kept; with no ability that changes it, not who is poisoned");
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
  toReview(page);
  assert.match(page.html(), /恶魔信息 · 已跳过、厨师在场（2号）、投毒者不是善良角色/);
  page.goTo("恶魔信息");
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
    "军团：伪装给几个由你决定，不给满三个时手写要给他们看的话。", "场上有 6 名恶魔，这段话会让他们互相认识。", "场上没有爪牙。",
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

test("bluffs that cannot be bluffs are pointed out, in the step and in the review", async (t) => {
  const page = await open(t);
  const note = (...bluffs) => {
    page.current().storyteller.bluffs = bluffs;
    page.render();
    page.goTo("恶魔信息");
    return page.step().match(/data-bluff-note>([^<]*)/)[1];
  };
  assert.equal(note("士兵", "送葬者", "洗衣妇"), "");
  assert.equal(note("士兵", "士兵", "洗衣妇"), "有重复的伪装");
  assert.equal(note("士兵", "soldier", "洗衣妇"), "有重复的伪装", "by whichever name");
  assert.equal(note("士兵", "送葬人", "洗衣妇"), "没有叫「送葬人」的角色");
  assert.equal(note("士兵", "女巫后人", "假面狂欢"), "女巫后人不在这个板子里；假面狂欢是传奇角色");
  assert.equal(note("士兵", "旅人"), "旅人是旅行者；还差 1 个伪装");
  note("士兵", "送葬人", "洗衣妇");
  page.tap("guide-done");
  toReview(page);
  assert.match(page.html(), /恶魔信息 · 没有叫「送葬人」的角色/);
});

test("an evil traveller is to be told the demon apart from the others", async (t) => {
  const page = await open(t, NINE, { count: 9 });
  const travellers = [
    { ...structuredClone(page.player(1)), id: "t1", seat: 10, trueRole: "旅人", trueAlignment: "evil", isTraveller: true, seatType: "traveller" },
    { ...structuredClone(page.player(1)), id: "t2", seat: 11, trueRole: "旅人", trueAlignment: "good", isTraveller: true, seatType: "traveller" },
  ];
  page.current().players.push(...travellers);
  page.render();
  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、9号");
  assert.deepEqual(hints(page), ["10号是邪恶的旅行者：另外单独告诉他谁是恶魔，不告诉他爪牙是谁。"]);
  read(page, "恶魔信息");
  assert.deepEqual(hints(page), [], "said once");
  page.player(11).trueAlignment = "evil";
  page.render();
  read(page, "爪牙信息");
  assert.match(hints(page)[0], /^10号、11号是邪恶的旅行者：另外单独告诉他们谁是恶魔，不告诉他们爪牙是谁。$/);
});

test("罂粟种植者 poisoned after the demon has been shown the bluffs: nobody is told anything more", async (t) => {
  const page = await open(t, { ...NINE, 1: "罂粟种植者" });
  page.tap("guide-done");
  assert.equal(page.message(), "不在场：士兵、送葬者、洗衣妇");
  page.tap("guide-done");
  mark(page, "投毒者", 1, "中毒");
  assert.equal(page.player(1).condition, "poisoned");
  assert.deepEqual(has(page), ["恶魔信息"]);
  assert.deepEqual(page.nights()[1].evilInfo, { impaired: {} });
  // Not even when 恶魔信息 is confirmed once more.
  page.goTo("恶魔信息");
  page.tap("guide-done");
  assert.deepEqual(has(page), ["恶魔信息"]);
  assert.doesNotMatch(page.html(), /还多出一步/);
  toReview(page);
  assert.equal(line(page, "恶魔信息"), "不在场：士兵、送葬者、洗衣妇 ✓");
  assert.doesNotMatch(page.html(), /爪牙信息|(?:恶魔信息) · /);
  assert.equal(read(page, "恶魔信息"), "不在场：士兵、送葬者、洗衣妇");
  assert.deepEqual(hints(page), ["1号 罂粟种植者：爪牙和恶魔互不相识。互认之后才中毒，这两步仍按他没中毒算。"]);
});

test("so it is when the poisoner's step was done first by jumping there, and for whoever recovers afterwards", async (t) => {
  const page = await open(t, { ...NINE, 1: "罂粟种植者" });
  mark(page, "投毒者", 1, "中毒");
  assert.deepEqual(has(page), ["恶魔信息"], "the demon is still to be shown his bluffs");
  assert.equal(read(page, "恶魔信息"), "不在场：士兵、送葬者、洗衣妇");

  const other = await open(t, { ...NINE, 1: { trueRole: "罂粟种植者", condition: "drunk" } });
  other.goTo("爪牙信息");
  other.tap("guide-done");
  assert.deepEqual(other.nights()[1].evilInfo, { impaired: { [other.player(1).id]: "drunk" } });
  other.player(1).condition = "sober";
  other.render();
  assert.deepEqual(has(other), ["爪牙信息", "恶魔信息"]);
  assert.equal(read(other, "恶魔信息"), "你的爪牙：5号、9号\n不在场：士兵、送葬者、洗衣妇", "the minions know him already");
});

test("魔术师 poisoned later in the night stays in what has been shown", async (t) => {
  const page = await open(t, { ...NINE, 1: "魔术师" });
  read(page, "爪牙信息");
  page.tap("guide-done");
  page.tap("guide-done");
  mark(page, "投毒者", 1, "中毒");
  toReview(page);
  assert.equal(line(page, "爪牙信息"), "恶魔：1号、4号；爪牙：5号、9号 ✓");
  assert.equal(line(page, "恶魔信息"), "你的爪牙：1号、5号、9号；不在场：士兵、送葬者、洗衣妇 ✓");
  assert.doesNotMatch(page.html(), /和确认时不同/);
});

test("the grimoire changed after a step was confirmed: what was shown stays, and is to be looked at again", async (t) => {
  const page = await open(t);
  page.tap("guide-done");
  page.tap("guide-done");
  page.player(9).trueRole = "共情者";
  page.player(8).trueRole = "红唇女郎";
  page.current().storyteller.bluffs = ["士兵", "送葬者", "酒鬼"];
  page.render();
  toReview(page);
  assert.equal(line(page, "爪牙信息"), "恶魔：4号；爪牙：5号、9号 ✓");
  assert.equal(line(page, "恶魔信息"), "你的爪牙：5号、9号；不在场：士兵、送葬者、洗衣妇 ✓");
  assert.match(page.html(), /爪牙信息 · 和确认时不同/);
  assert.match(page.html(), /恶魔信息 · 和确认时不同/);

  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、9号");
  assert.deepEqual(hints(page), ["和确认时不同：魔典改过，现在算出来是「恶魔：4号；爪牙：5号、8号」。下面仍是给他们看过的内容。"]);
  page.tap("guide-show");
  assert.equal(page.dialogs.shown[0].children[0].textContent, "恶魔：4号\n爪牙：5号、9号");
  page.wait(1000);
  // Confirmed once more as it is: the storyteller knows, and what was shown is still there.
  page.tap("guide-done");
  toReview(page);
  assert.doesNotMatch(page.html(), /爪牙信息 · /);
  assert.equal(line(page, "爪牙信息"), "恶魔：4号；爪牙：5号、9号 ✓");

  // Told anew it is a step to be done, from what the grimoire says now.
  page.goTo("恶魔信息");
  page.tap("guide-auto", "按现在的魔典重新告知");
  assert.equal(page.message(), "你的爪牙：5号、8号\n不在场：士兵、送葬者、酒鬼");
  assert.deepEqual(hints(page), []);
  assert.equal(page.nights()[1].steps[keyOf("demon")].status, undefined);
  page.tap("guide-done");
  toReview(page);
  assert.equal(line(page, "恶魔信息"), "你的爪牙：5号、8号；不在场：士兵、送葬者、酒鬼 ✓");
  assert.doesNotMatch(page.html(), /和确认时不同/);
});

test("a step that has been done neither goes nor comes when the characters change", async (t) => {
  // The demon passes on: the first night is still as it was.
  const page = await open(t);
  page.tap("guide-done");
  page.tap("guide-done");
  page.player(9).trueRole = "小恶魔";
  page.render();
  assert.equal(read(page, "恶魔信息"), "你的爪牙：5号、9号\n不在场：士兵、送葬者、洗衣妇");
  // 罂粟种植者 put in afterwards: 爪牙信息 has been shown all the same.
  page.player(9).trueRole = "红唇女郎";
  page.player(1).trueRole = "罂粟种植者";
  page.render();
  assert.deepEqual(has(page), ["爪牙信息", "恶魔信息"]);
  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、9号");
  assert.match(page.step(), /这一步已经做过，按现在的魔典不会再有。/);
  assert.match(hints(page)[0], /^和确认时不同：魔典改过，现在算不出要给他们看什么。/);

  // The other way round: done without 爪牙信息, it does not come up by itself, only when the demon is told anew.
  const other = await open(t, { ...NINE, 1: "罂粟种植者" });
  other.goTo("恶魔信息");
  other.tap("guide-done");
  assert.equal(other.nights()[1].steps[keyOf("demon")].alone, true);
  other.player(1).trueRole = "共情者";
  other.render();
  assert.deepEqual(has(other), ["恶魔信息"]);
  assert.equal(read(other, "恶魔信息"), "不在场：士兵、送葬者、洗衣妇");
  assert.match(hints(other)[0], /^和确认时不同/);
  other.tap("guide-auto", "按现在的魔典重新告知");
  assert.deepEqual(has(other), ["爪牙信息", "恶魔信息"]);
});

// 天亮前核对, of the two steps.
const reviewed = (page) => [...page.html().matchAll(/((?:爪牙|恶魔)信息 · [^<]*)</g)].map((match) => match[1]);
const MISSING = "现在还多出一步爪牙信息，没做过";

test("the minions filled in after 恶魔信息 was confirmed, and that confirmed once more: 爪牙信息 is still to be done", async (t) => {
  const { 5: poisoner, 9: scarlet, ...others } = NINE;
  const page = await open(t, others);
  assert.deepEqual(has(page), ["恶魔信息"]);
  page.goTo("恶魔信息");
  page.tap("guide-done");
  assert.equal("alone" in page.nights()[1].steps[keyOf("demon")], false, "there is no ability that keeps them apart");
  page.player(5).trueRole = poisoner;
  page.player(9).trueRole = scarlet;
  page.render();
  assert.deepEqual(has(page), ["爪牙信息", "恶魔信息"]);
  page.goTo("恶魔信息");
  assert.match(hints(page)[0], new RegExp(`^和确认时不同：.*${MISSING}。$`));
  assert.deepEqual(reviewed(page), ["爪牙信息 · 尚未确认", "恶魔信息 · 和确认时不同、还多出一步爪牙信息，没做过"]);
  page.tap("guide-done");
  assert.deepEqual(reviewed(page), ["爪牙信息 · 尚未确认"]);
  while (page.title() !== "第 1 步 · 爪牙信息") {
    assert.doesNotMatch(page.title(), /都处理完了/);
    page.tap("guide-skip");
  }
  assert.equal(page.message(), "恶魔：4号\n爪牙：5号、9号");
  page.tap("guide-done");
  assert.match(page.title(), /都处理完了/);
  assert.deepEqual(reviewed(page), []);
});

test("罂粟种植者 by mistake, put right after 恶魔信息 was confirmed: it says that 爪牙信息 is missing, and brings it back", async (t) => {
  // Without all three bluffs there is nothing in the message to differ.
  for (const bluffs of [BLUFFS, ["士兵"]]) {
    const page = await open(t, { ...NINE, 1: "罂粟种植者" }, { bluffs });
    page.goTo("恶魔信息");
    page.tap("guide-done");
    page.player(1).trueRole = "共情者";
    page.render();
    assert.deepEqual(has(page), ["恶魔信息"], "not by itself");
    toReview(page);
    assert.match(reviewed(page).join(), /^恶魔信息 · .*还多出一步爪牙信息，没做过$/);
    page.goTo("恶魔信息");
    assert.match(hints(page)[0], new RegExp(`${MISSING}：再确认一次这一步，它就会出现。$`));
    page.tap("guide-done");
    assert.equal(page.title(), "第 1 步 · 爪牙信息");
    assert.equal(page.message(), "恶魔：4号\n爪牙：5号、9号");
    assert.ok(reviewed(page).includes("爪牙信息 · 尚未确认"));
    page.tap("guide-done");
    assert.match(page.title(), /都处理完了/);
  }
});

test("the same once the night has ended: a look back says so, and the step can still be done", async (t) => {
  // A minion without a step of his own, which would wait as well.
  const { 9: scarlet, ...others } = NINE;
  // Without all three bluffs there is nothing in the message to differ.
  for (const [bluffs, reason] of [[BLUFFS, "和确认时不同"], [["士兵"], "结果没有填齐"]]) {
    const page = await open(t, { ...others, 5: "厨师" }, { bluffs });
    page.goTo("恶魔信息");
    while (!/都处理完了/.test(page.title())) page.tap("guide-done");
    page.tap("guide-finish");
    Object.assign(page.current(), { phaseType: "night", phaseNumber: 1 });
    page.render();
    assert.doesNotMatch(page.html(), /还多出一步/);
    page.player(9).trueRole = scarlet;
    page.render();
    assert.match(page.title(), /已结束/);
    assert.deepEqual(has(page), ["恶魔信息"]);
    assert.deepEqual(reviewed(page), [`恶魔信息 · ${reason}、还多出一步爪牙信息，没做过`]);
    // Looked at again, the night is open again, with everything in it that is still to be done.
    page.goTo("恶魔信息");
    assert.deepEqual(has(page), ["爪牙信息", "恶魔信息"]);
    page.tap("guide-done");
    assert.equal(page.title(), "第 1 步 · 爪牙信息");
  }
});

test("恶魔信息 done before 爪牙信息, by jumping there: nothing is said to be new", async (t) => {
  const page = await open(t);
  page.goTo("恶魔信息");
  page.tap("guide-done");
  page.goTo("恶魔信息");
  assert.deepEqual(hints(page), []);
  assert.deepEqual(reviewed(page), ["爪牙信息 · 尚未确认"]);
});

test("清空身份 starts the two steps again, and leaves the other steps", async (t) => {
  const page = await open(t, { ...NINE, 1: "罂粟种植者" });
  page.goTo("恶魔信息");
  page.type("data-message-text", "你的爪牙：我另外告诉你");
  page.tap("guide-done");
  mark(page, "投毒者", 2, "中毒");
  const poisoner = JSON.stringify([page.player(5).id, "r017"]);
  (await page.load("notes/notes-storyteller-actions.js")).clearStorytellerAssignments();
  assert.deepEqual(Object.keys(page.nights()[1]), ["steps"]);
  assert.deepEqual(Object.keys(page.nights()[1].steps), [poisoner]);

  Object.entries({ 1: "共情者", 2: "小恶魔", 3: "投毒者", 4: "厨师", 5: "占卜师", 6: "共情者", 7: "红唇女郎", 8: "厨师", 9: "占卜师" })
    .forEach(([seat, role]) => { page.player(Number(seat)).trueRole = role; });
  page.current().storyteller.bluffs = [...BLUFFS];
  page.render();
  assert.equal(page.title(), "第 1 步 · 爪牙信息");
  assert.equal(page.message(), "恶魔：2号\n爪牙：3号、7号");
  assert.equal(read(page, "恶魔信息"), "你的爪牙：3号、7号\n不在场：士兵、送葬者、洗衣妇");
  assert.deepEqual(hints(page), []);
});

const LEGION = { ...NINE, 4: "军团", 5: "军团", 6: "军团", 7: "军团", 8: "军团", 9: "军团" };

/** The real script, with the characters it has. */
async function openScript(t, id, seats, bluffs) {
  const file = fs.readdirSync(SCRIPT_DIR).find((name) => name.startsWith(`${id}-`));
  const script = yaml.load(fs.readFileSync(path.join(SCRIPT_DIR, file), "utf8"));
  const page = await openGuide(t, {
    roles: [...script.roleIds, ...(script.travellerIds || []), ...(script.fabledIds || [])].map(readRole),
    scripts: [script],
    seats: Object.fromEntries(Object.entries(seats).map(([seat, trueRole]) => [seat, { trueRole, condition: "sober" }])),
    phase: { phaseType: "night", phaseNumber: 1 },
    setup: { scriptMode: "script", scriptId: id, playerCount: 9 },
  });
  page.current().storyteller.bluffs = [...bluffs];
  page.render();
  return page;
}

test("军团 when minions and demon do not know each other: woken one by one, with the bluffs alone", async (t) => {
  const legion = { 4: "军团", 5: "军团", 6: "军团", 7: "军团", 8: "军团", 9: "军团" };
  for (const [id, seats, bluffs, cause] of [
    ["s034", { 1: "村夫", 2: "调查员", 3: "渔夫", ...legion }, ["车夫", "茶艺师", "造谣者"], "假面狂欢"],
    ["s023", { 1: "罂粟种植者", 2: "舞蛇人", 3: "渔夫", ...legion }, ["数学家", "博学者", "厨师"], "1号 罂粟种植者"],
  ]) {
    const page = await openScript(t, id, seats, bluffs);
    assert.deepEqual(has(page), ["恶魔信息"], id);
    assert.equal(read(page, "恶魔信息"), `不在场：${bluffs.join("、")}`);
    assert.match(page.step(), /逐个单独叫醒4号、5号、6号、7号、8号、9号 军团，不要让他们知道彼此。给每个人看三个不在场的善良角色。/);
    assert.ok(hints(page).includes(`军团也会被当作是爪牙：因为${cause}，他们彼此也不认识。`), hints(page).join("|"));
    assert.doesNotMatch(page.step(), /由你裁定|互相认识/);
    assert.doesNotMatch(page.step(), /data-bluff-note>[^<]/);
    page.tap("guide-show");
    assert.deepEqual(page.dialogs.shown.map((shown) => /\d+号|军团/.test(JSON.stringify(shown))), [false]);
    page.tap("guide-done");
    assert.equal(line(page, "恶魔信息"), `不在场：${bluffs.join("、")} ✓`);

    // Nothing is shown before all three are there; a character in play is pointed out.
    const short = await openScript(t, id, seats, ["渔夫"]);
    assert.equal(read(short, "恶魔信息"), "");
    assert.match(short.step(), /placeholder="填齐三个伪装后自动带出"/);
    assert.match(short.step(), /data-bluff-note>渔夫在场（3号）；还差 2 个伪装</);
  }
});

test("军团 know each other when 罂粟种植者 is poisoned from the start, and are left to the storyteller when 哲学家 has gained his ability", async (t) => {
  const poisoned = await open(t, { ...LEGION, 1: { trueRole: "罂粟种植者", condition: "poisoned" } });
  assert.match(read(poisoned, "恶魔信息"), /^恶魔：4号、5号、6号、7号、8号、9号\n不在场/);
  assert.match(poisoned.step(), /<p class="story-guide-reminder">叫醒4号/);

  // Left blank either way, but woken one by one when it is that ability which he has gained.
  for (const [role, wake, notes] of [
    ["罂粟种植者", "逐个单独叫醒4号、5号、6号、7号、8号、9号 军团，不要让他们知道彼此。", ["军团也会被当作是爪牙：因为1号 哲学家，他们彼此也不认识。"]],
    ["魔术师", "叫醒4号、5号、6号、7号、8号、9号 军团。", []],
  ]) {
    const gained = await open(t, { ...LEGION, 1: "哲学家" });
    gained.goTo("哲学家");
    gained.type('data-roleinfo-field="role"', role);
    gained.render();
    assert.equal(read(gained, "恶魔信息"), "", role);
    assert.ok(gained.step().includes(`<p class="story-guide-reminder">${wake}给他们看什么由你裁定，写在下面。</p>`), gained.step());
    assert.deepEqual(hints(gained).filter((hint) => /彼此/.test(hint)), notes);
  }

  // The others are woken as before.
  const usual = await open(t, { ...NINE, 1: "哲学家", 8: "小恶魔" });
  usual.goTo("哲学家");
  usual.type('data-roleinfo-field="role"', "罂粟种植者");
  usual.render();
  assert.equal(read(usual, "恶魔信息"), "");
  assert.match(usual.step(), /<p class="story-guide-reminder">叫醒4号、8号 小恶魔。给他们看什么由你裁定/);
});

test("the bluffs taken away after 恶魔信息 was confirmed: said also when the box has been emptied", async (t) => {
  const page = await open(t, { ...NINE, 1: "罂粟种植者" });
  page.goTo("恶魔信息");
  page.tap("guide-done");
  page.current().storyteller.bluffs = ["", "", ""];
  page.render();
  for (const empty of [false, true]) {
    page.goTo("恶魔信息");
    if (empty) page.type("data-message-text", "");
    page.render();
    assert.equal(page.message(), "不在场：士兵、送葬者、洗衣妇");
    assert.match(hints(page)[0], /^和确认时不同：魔典改过，现在算不出要给他们看什么。/);
    assert.ok(page.buttons().some((button) => button.dataset.notesAction === "guide-auto"));
    assert.ok(reviewed(page).some((entry) => /^恶魔信息 · .*和确认时不同/.test(entry)), reviewed(page).join("|"));
  }
});

test("a night with 军团 confirmed when it was still left to the storyteller: what they wrote stays", async (t) => {
  const openOld = async (step) => {
    const page = await open(t, { ...LEGION, 1: "罂粟种植者" });
    page.current().storyteller.nights = { 1: { steps: { [keyOf("demon")]: { status: "done", told: "", alone: true, ...step } }, cursor: "", evilInfo: { impaired: {} } } };
    page.render();
    return page;
  };
  const written = "恶魔：4号、5号、6号、7号、8号、9号\n不在场：士兵";
  const page = await openOld({ message: written });
  assert.equal(read(page, "恶魔信息"), written);
  assert.equal(hints(page)[0], "确认时没有自动带出的内容，是你手写的。现在算出来是「不在场：士兵、送葬者、洗衣妇」。下面仍是你写的、给他们看过的内容。");
  assert.deepEqual(reviewed(page), ["恶魔信息 · 和你手写的不同"]);
  page.tap("guide-done");
  assert.equal(page.nights()[1].steps[keyOf("demon")].message, written);
  assert.deepEqual(reviewed(page), []);
  assert.equal(read(page, "恶魔信息"), written);

  // The very same by hand: nothing to look at again.
  const same = await openOld({ message: "不在场：士兵、送葬者、洗衣妇" });
  read(same, "恶魔信息");
  assert.doesNotMatch(same.html(), /确认时|手写的不同|重新告知/);
  assert.deepEqual(reviewed(same), []);

  const empty = await openOld({});
  read(empty, "恶魔信息");
  assert.equal(hints(empty)[0], "确认时还没有内容，现在有了：给他们看过以后再确认一次。");
});

test("several demons who are not minions as well when they are strangers, or 军团 with nobody but 魔术师 to be shown: left to the storyteller", async (t) => {
  for (const [seats, options, note] of [
    [{ ...NINE, 8: "小恶魔" }, { fabled: ["r288"] }, /^爪牙和恶魔互不相识，场上却有 2 名恶魔：他们能不能互相认识，由你裁定。$/],
    [{ ...NINE, 1: "罂粟种植者", 8: "军团" }, {}, /^爪牙和恶魔互不相识，场上却有 2 名恶魔：他们能不能互相认识，由你裁定。$/],
    [{ ...LEGION, 1: "魔术师" }, {}, /^1号 魔术师会被恶魔当成爪牙，但场上没有别的爪牙，写出座位就等于点出他。$/],
  ]) {
    const page = await open(t, seats, options);
    assert.deepEqual(has(page), ["恶魔信息"]);
    assert.equal(read(page, "恶魔信息"), "");
    assert.match(page.step(), /<p class="story-guide-reminder">叫醒[^。]*。给他们看什么由你裁定，写在下面。/);
    assert.ok(hints(page).some((hint) => note.test(hint)), hints(page).join("|"));
    assert.doesNotMatch(page.step(), /让他们互相认识|已写进|placeholder="填齐/);
    page.tap("guide-show");
    assert.equal(page.dialogs.shown.length, 0);
    page.tap("guide-done");
    toReview(page);
    assert.match(page.html(), /恶魔信息 · 结果没有填齐/);
    page.goTo("恶魔信息");
    page.type("data-message-text", "不在场：士兵");
    page.tap("guide-done");
    toReview(page);
    assert.equal(line(page, "恶魔信息"), "不在场：士兵 ✓");
    assert.doesNotMatch(page.html(), /恶魔信息 · /);
  }
});

test("哲学家 who has chosen such an ability: the two steps are left to the storyteller, with one reason", async (t) => {
  const page = await open(t, { ...NINE, 1: "哲学家", 2: "罂粟种植者" });
  page.goTo("哲学家");
  page.type('data-roleinfo-field="role"', "魔术师");
  page.tap("guide-done");
  page.player(2).trueRole = "厨师";
  page.render();
  assert.equal(read(page, "爪牙信息"), "");
  assert.deepEqual(hints(page), ["1号 哲学家今晚获得了魔术师的能力。"]);
  assert.match(page.step(), /爪牙是5号 投毒者、9号 红唇女郎。叫不叫醒、给他们看什么，由你裁定，写在下面。/);
  assert.equal(read(page, "恶魔信息"), "");
  assert.deepEqual(hints(page), ["1号 哲学家今晚获得了魔术师的能力。"]);

  // The ability of 罂粟种植者 in play, who is drunk from it: nothing about 照常互认.
  page.player(2).trueRole = "罂粟种植者";
  page.player(2).condition = "drunk";
  page.goTo("哲学家");
  page.type('data-roleinfo-field="role"', "罂粟种植者");
  page.render();
  assert.equal(read(page, "爪牙信息"), "");
  assert.deepEqual(hints(page), ["1号 哲学家今晚获得了罂粟种植者的能力。"]);

  // Chosen something else, everything is as usual.
  page.goTo("哲学家");
  page.type('data-roleinfo-field="role"', "士兵");
  page.player(2).trueRole = "厨师";
  page.render();
  assert.equal(read(page, "爪牙信息"), "恶魔：4号\n爪牙：5号、9号");
});

test("only a role with data for it holds the two steps back: 糊涂蛋 acts at the end of the night", async (t) => {
  const page = await open(t, { ...NINE, 9: "糊涂蛋" }, { first: ["r017", "r005", "r325"] });
  assert.deepEqual(listed(page).slice(0, 3), ["爪牙信息", "恶魔信息", "5号 投毒者"]);
  assert.match(hints(page).join(), /9号 糊涂蛋会改变互认，请按能力裁定：你和恶魔互相不认识。/);
});

test("what the steps keep comes through saving the same, and goes nowhere in public", async (t) => {
  const page = await open(t, { ...NINE, 1: { trueRole: "罂粟种植者", condition: "poisoned" } });
  page.goTo("爪牙信息");
  page.tap("guide-done");
  page.tap("guide-done");
  const { getGameDigest } = await page.load("notes/notes-cloud-merge.js");
  const game = page.current();
  const once = page.notes.normalizeGame(structuredClone(game), 0);
  assert.deepEqual(once.storyteller.nights, game.storyteller.nights);
  assert.equal(getGameDigest(page.notes.normalizeGame(structuredClone(once), 0)), getGameDigest(once));

  const night = structuredClone(game.storyteller.nights[1]);
  const broken = structuredClone(game);
  Object.assign(broken.storyteller.nights[1].steps[keyOf("minion")], { told: 7, alone: "yes" });
  broken.storyteller.nights[1].evilInfo = { impaired: { a: "poisoned", b: "sober" } };
  delete night.steps[keyOf("minion")].told;
  assert.deepEqual(page.notes.normalizeGame(broken, 0).storyteller.nights[1], { ...night, evilInfo: { impaired: { a: "poisoned" } } });
  const plain = structuredClone(game);
  delete plain.storyteller.nights;
  assert.equal("nights" in page.notes.normalizeGame(plain, 0).storyteller, false);

  const { createSharePayload } = await page.load("notes/notes-share.js");
  assert.doesNotMatch(JSON.stringify(createSharePayload(game)), /told|evilInfo|-info|你的爪牙/);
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

// What a role page may show of the English name and the night reminders stored in the library
// (frontend/scripts/role-texts.js): no author's codes, no pinyin, no placeholders.
const test = require("node:test");
const assert = require("node:assert/strict");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

const loading = import("../frontend/scripts/role-texts.js");

test("an English name is written with spaces and capitals", async () => {
  const { getEnglishDisplayName } = await loading;
  for (const [englishName, shown] of [
    ["washerwoman", "Washerwoman"],
    ["high-priestess", "High Priestess"],
    ["spirit-of-ivory", "Spirit of Ivory"],
    ["know-it-all", "Know It All"],
    ["po", "Po"],
    ["gu-keeper", "Gu Keeper"], // one syllable of pinyin beside an English word
    [" fool ", "Fool"],
  ]) {
    assert.equal(getEnglishDisplayName({ name: "角色", englishName }), shown, englishName);
  }
});

test("an author's code, pinyin or keyboard noise is no English name", async () => {
  const { getEnglishDisplayName } = await loading;
  for (const englishName of [
    undefined, "", "r001", "3220e821-8b89-489e-83c8-653f1adece20", "xitele111", "4-futureking", "22-juedou", // digits
    "Fool Name", "fool_name", "愚者", "-fool", // not a slug
    "b", "zealot-c", // a single letter
    "pkx", "hlst", "bt", // no vowel
    "sheeeeeeeee", "uwhqchq", "aejjete", // letters that do not follow each other
    "baofengoabsoudbouawdo", // longer than any word
    "tianwenxuejia", "haidao", "jianghu-daming", "kaka", // pinyin
  ]) {
    assert.equal(getEnglishDisplayName({ name: "角色", englishName }), "", String(englishName));
  }
  assert.equal(getEnglishDisplayName({ name: "Mirror", englishName: "mirror" }), "", "the name itself is English");
});

test("a slug that passes for a word and is none is listed, and only left out of the display", async () => {
  const { getEnglishDisplayName } = await loading;
  const { roles } = getEncyclopediaData();
  // On published scripts: 队长 was shown as "Rsiywmx", 俑匠 as "Laobing Button", 米-戈 as "Migo Redacted".
  const noise = {
    r435: "wushirens", r493: "agentzero", r499: "typespeed", r500: "yhuguyhgu", r703: "rsiywmx", r705: "vasgsjakd",
    r708: "afonb", r711: "euktds", r716: "eruuskk", r2952: "migo-redacted", r4131: "laobing-button",
  };
  for (const [id, englishName] of Object.entries(noise)) {
    const role = roles.find((item) => item.id === id);
    // The slug stays as it is: saved games find the role by it.
    assert.equal(role?.englishName, englishName, id);
    assert.equal(getEnglishDisplayName(role), "", id);
  }
  // Words like them are still shown.
  for (const [englishName, shown] of [["agent", "Agent"], ["speed-typist", "Speed Typist"], ["button", "Button"]]) {
    assert.equal(getEnglishDisplayName({ name: "角色", englishName }), shown);
  }
});

test("English names that also read as pinyin are known", async () => {
  const { getEnglishDisplayName } = await loading;
  for (const [englishName, shown] of [["sage", "Sage"], ["pixie", "Pixie"], ["fang-gu", "Fang Gu"], ["kazali", "Kazali"], ["banshee", "Banshee"]]) {
    assert.equal(getEnglishDisplayName({ name: "角色", englishName }), shown);
  }
  // The three base editions have an official English name for every character.
  const { roles, scripts } = getEncyclopediaData();
  const base = new Set(scripts.filter(({ id }) => ["s001", "s002", "s003"].includes(id)).flatMap((script) => script.roleIds));
  assert.ok(base.size >= 70);
  assert.deepEqual(roles.filter((role) => base.has(role.id) && !getEnglishDisplayName(role)).map((role) => role.englishName), []);
});

test("a reminder that only holds a place is not shown", async () => {
  const { getNightActions } = await loading;
  for (const text of [undefined, null, "", "  ", "0", "1", "5", "111", " 12 ", "1.", "。", "……", "——", "无", "无。", "Text", "text", ":reminder:", "<br>"]) {
    assert.deepEqual(getNightActions({ firstNightReminder: text, otherNightReminder: text }), [], String(text));
  }
  assert.deepEqual(getNightActions({}), []);
  // Short, but it says something.
  for (const text of ["毒", "睡", "唤醒", "无需唤醒。", "选择 2 名玩家", "Choose a player"]) {
    assert.deepEqual(getNightActions({ firstNightReminder: text }), [{ label: "首夜", paragraphs: [text] }]);
  }
});

test("the two nights are told apart, and joined when they say the same", async () => {
  const { getNightActions } = await loading;
  assert.deepEqual(getNightActions({ firstNightReminder: "1", otherNightReminder: "唤醒他。" }), [{ label: "其他夜晚", paragraphs: ["唤醒他。"] }]);
  assert.deepEqual(getNightActions({ firstNightReminder: "甲。", otherNightReminder: "乙。" }), [
    { label: "首夜", paragraphs: ["甲。"] },
    { label: "其他夜晚", paragraphs: ["乙。"] },
  ]);
  assert.deepEqual(getNightActions({ firstNightReminder: "唤醒他。 ", otherNightReminder: "唤醒他。" }), [
    { label: "首夜和其他夜晚", paragraphs: ["唤醒他。"] },
  ]);
  assert.deepEqual(getNightActions({ firstNightReminder: "第一段。\n第二段。<br><br/>第三段。 :reminder:" }), [
    { label: "首夜", paragraphs: ["第一段。", "第二段。", "第三段。"] },
  ]);
});

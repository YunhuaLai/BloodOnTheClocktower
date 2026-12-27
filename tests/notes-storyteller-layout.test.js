// 说书人页先放什么、点座位在哪里编辑、白天的「昨夜死亡」和「去记提名」。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs.readdirSync(ROLE_DIR).filter((name) => /^r0(0\d|1\d|2[0-2])-/.test(name)).map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
// Seven players: five townsfolk, no outsider, one minion, one demon.
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };
const NIGHT_1 = { phaseType: "night", phaseNumber: 1 };
const DAY_2 = { phaseType: "day", phaseNumber: 2 };

const PARTS = {
  setup: "data-story-setup",
  fold: "story-setup-fold",
  seats: /data-notes-action="select-(?:story-player|seat)"/,
  guide: "data-guide",
  dawn: 'data-notes-action="begin-day"',
  day: "data-story-day",
};
/** The parts of the page that are there, from top to bottom. */
const layout = (page) => Object.entries(PARTS)
  .map(([name, mark]) => [name, page.app.innerHTML.search(mark)])
  .filter(([, index]) => index >= 0)
  .sort((left, right) => left[1] - right[1])
  .map(([name]) => name);
const buttonClass = (page, action) => page.app.innerHTML.match(new RegExp(`<button[^>]*class="([^"]*)"[^>]*data-notes-action="${action}"`))?.[1];
const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const foldSummary = (page) => text(page.app.innerHTML.match(/story-setup-fold[^>]*>\s*<summary>([\s\S]*?)<\/summary>/)[1]);
const dayBar = (page) => text(page.app.innerHTML.match(/<section[^>]*data-story-day>([\s\S]*?)<\/section>/)?.[1] || "");
const assign = (page, seats) => {
  Object.entries(seats).forEach(([seat, trueRole]) => { page.player(Number(seat)).trueRole = trueRole; });
  page.render();
};
/** A window as narrow as a phone's: the seat's fields have no room beside the seats. */
const narrow = (page) => {
  global.window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {} });
  page.render();
};

test("without characters the page starts with giving them out, and the way into the day is no main button", async (t) => {
  const page = await openGuide(t, { roles, seats: {}, phase: NIGHT_1 });
  assert.deepEqual(layout(page), ["setup", "seats", "dawn"]);
  assert.equal(buttonClass(page, "random-assign-roles"), "notes-dock-button is-main");
  assert.equal(buttonClass(page, "begin-day"), "secondary-link");
  assert.equal(buttonClass(page, "start-first-night"), undefined, "nothing to begin yet");
  assert.match(page.app.innerHTML, /<button[^>]*disabled>开始首夜</, "its place is kept, so that a second tap on 随机分配 is not this one");
  assert.match(page.app.innerHTML, /身份分配 0\/7/);
  assert.equal([...page.app.innerHTML.matchAll(/data-storyteller-bluff="/g)].length, 3);
});

test("the setup keeps its place while seats are filled, until 开始首夜", async (t) => {
  const page = await openGuide(t, { roles, seats: {}, phase: NIGHT_1 });
  assign(page, { 1: "共情者" });
  assert.equal(layout(page)[0], "setup");
  assert.match(buttonClass(page, "start-first-night"), /^notes-dock-button$/);

  assign(page, SEATS);
  assert.equal(layout(page)[0], "setup", "filling the last seat moves nothing");
  assert.equal(buttonClass(page, "start-first-night"), "notes-dock-button is-main");
  assert.equal(buttonClass(page, "random-assign-roles"), "notes-dock-button");

  page.tap("start-first-night");
  assert.deepEqual(layout(page), ["guide", "seats", "fold"]);
  assert.equal(page.current().phaseType, "night");
  assert.doesNotMatch(page.app.innerHTML, /<details class="[^"]*story-setup-fold"[^>]*\bopen\b/);

  page.tap("clear-assignments");
  assert.deepEqual(layout(page), ["setup", "seats", "dawn"], "nobody has a character any more");
});

test("a game opened with its characters given out, or past its first night, does not go back to the setup", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: NIGHT_1 });
  assert.deepEqual(layout(page), ["guide", "seats", "fold"]);
  // One character taken away to be chosen again, with nothing done in the night yet.
  page.player(2).trueRole = "";
  page.render();
  assert.equal(layout(page)[0], "setup");
  page.tap("guide-skip");
  assert.equal(layout(page)[0], "guide", "the night has begun with its first step");

  Object.assign(page.current(), DAY_2);
  page.render();
  assert.equal(layout(page)[0], "day");
  assert.equal(foldSummary(page), "开局配置 ! 1 人还没有身份");
});

test("the next phase ends the setup, whatever is still missing", async (t) => {
  const page = await openGuide(t, { roles, seats: {}, phase: NIGHT_1 });
  assign(page, { 1: "共情者", 2: "厨师" });
  page.tap("advance-phase", "下一阶段");
  assert.deepEqual(layout(page).slice(0, 3), ["day", "seats", "fold"]);
  assert.equal(foldSummary(page), "开局配置 ! 5 人还没有身份");
  // Back to the first night: it goes on from there.
  Object.assign(page.current(), NIGHT_1);
  page.render();
  assert.equal(layout(page).includes("setup"), false);
});

test("开局配置 says in its one line what is still wrong", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: NIGHT_1 });
  assert.equal(foldSummary(page), "开局配置 ! 恶魔伪装 0/3");
  page.current().storyteller.bluffs = ["圣女", "士兵", "镇长"];
  page.render();
  assert.equal(foldSummary(page), "开局配置 镇民 5，外来者 0，爪牙 1，恶魔 1");
  assign(page, { 2: "管家" });
  assert.equal(foldSummary(page), "开局配置 ! 镇民 4/5 ! 外来者 1/0");
});

test("on a phone a seat opens as a sheet over the page and closes again", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  narrow(page);
  const isOpen = () => page.app.innerHTML.includes('data-notes-sheet="story-player"');
  assert.equal(isOpen(), false);
  assert.doesNotMatch(page.app.innerHTML, /story-seat-inspector/, "no fields under the last seat");

  page.tap("select-story-player", "4");
  assert.equal(isOpen(), true);
  const sheet = page.app.innerHTML.slice(page.app.innerHTML.indexOf('data-notes-sheet="story-player"'));
  assert.match(text(sheet), /4 号， ?小恶魔/);
  assert.match(sheet, /value="小恶魔"/);
  // Drawn again while it is open, as after every field that is changed.
  page.player(4).status = "night-dead";
  page.render();
  assert.equal(isOpen(), true);

  page.tap("close-story-player");
  assert.equal(isOpen(), false);
  page.tap("select-story-player", "5");
  page.tap("switch-tab", "时间线");
  page.tap("switch-tab", "说书人");
  assert.equal(isOpen(), false, "another tab closes it");
});

test("the privacy shield takes an open seat with it", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  narrow(page);
  page.tap("select-story-player", "4");
  page.tap("toggle-story-privacy");
  assert.doesNotMatch(page.app.innerHTML, /data-notes-sheet="story-player"/);
  // (The page also holds the list of every character's name, for the fields that suggest them.)
  const shielded = page.app.innerHTML.slice(page.app.innerHTML.indexOf('<div class="story-console"')).split("<datalist")[0];
  assert.match(shielded, /说书人私密内容已隐藏/);
  assert.doesNotMatch(shielded, /小恶魔|select-story-player/);
});

test("with room beside the seats the fields stay there and no sheet opens", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2, matchMedia: (media) => ({ matches: true, media, addEventListener() {} }) });
  assert.match(page.app.innerHTML, /class="[^"]*story-seat-inspector/);
  page.tap("select-story-player", "4");
  assert.doesNotMatch(page.app.innerHTML, /data-notes-sheet/);
  const inspector = page.app.innerHTML.slice(page.app.innerHTML.indexOf("story-seat-inspector"));
  assert.match(inspector, /value="小恶魔"/);
});

test("what the phones have sent is said once on the storyteller's page by day, however it is laid out", async (t) => {
  let isWide = false;
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2, matchMedia: (media) => ({ get matches() { return isWide; }, media, addEventListener() {} }) });
  const notes = () => [...page.app.innerHTML.matchAll(/data-room-votes="note"/g)].length;
  page.tap("set-player-view", "列表");
  assert.equal(notes(), 1, "the list");
  page.tap("set-player-view", "圆桌");
  assert.equal(notes(), 1, "the ring");
  isWide = true;
  page.render();
  assert.equal(notes(), 1, "the three columns");
});

test("by day the page says who died last night, by the deaths marked for that night alone", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  assert.match(dayBar(page), /^昨夜无人死亡 /);

  const die = (seat, phaseType, phaseNumber, cause) => Object.assign(page.player(seat), {
    status: cause === "execution" ? "executed" : "night-dead", death: { phaseType, phaseNumber, cause },
  });
  die(1, "night", 1, "night");
  die(2, "day", 2, "day");
  die(3, "day", 1, "execution");
  page.render();
  assert.match(dayBar(page), /^昨夜无人死亡 /, "the night before, an execution and a death by day are not last night's");

  die(7, "night", 2, "night");
  die(5, "night", 2, "unknown");
  page.render();
  assert.match(dayBar(page), /^昨夜死亡：5号、7号 /);

  // 时间线 is looked at with the players; under the shield nothing of it is shown.
  page.tap("switch-tab", "时间线");
  assert.match(dayBar(page), /入夜/);
  assert.doesNotMatch(page.app.innerHTML, /昨夜|去记提名/);
  page.tap("switch-tab", "说书人");
  page.tap("toggle-story-privacy");
  assert.doesNotMatch(page.app.innerHTML, /昨夜|去记提名/);
});

/** Stands in for the parts of the page that are scrolled to; `calls` is what was asked of them. */
function watchScrolling({ contentTop = 0 } = {}) {
  const calls = [];
  const part = (name, extra = {}) => ({
    scrollIntoView: (options) => calls.push([name, options.block]),
    focus: () => calls.push([name, "focus"]),
    getBoundingClientRect: () => ({ top: contentTop }),
    ...extra,
  });
  const parts = {
    "#notesDayRecordPanel": part("panel"),
    ".notes-nomination-add": part("add"),
    ".notes-tab-content": part("content"),
  };
  const find = global.document.querySelector;
  global.document.querySelector = (selector) => parts[selector] || find(selector);
  global.window.getComputedStyle = () => ({ scrollMarginTop: "84px" });
  return calls;
}

test("去记提名 opens 时间线 on today's nominations with 新增提名 in sight", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  page.state.notes.ui.timelineEditDay = 1;
  const calls = watchScrolling();
  page.tap("switch-tab", "去记提名");
  assert.equal(page.state.notes.ui.activeTab, "timeline");
  assert.equal(page.state.notes.ui.timelineEditDay, 0, "not the past day that was being filled in");
  assert.match(page.app.innerHTML, /id="notesDayRecordPanel"[\s\S]*notes-nomination-add/);
  // 新增提名 stands at the foot of the screen: it takes no scrolling.
  assert.deepEqual(calls, [["panel", "start"], ["add", "focus"]]);
  assert.match(page.app.innerHTML, /class="notes-dock"[\s\S]*notes-nomination-add/);
});

test("another tab starts at its top; one that is in sight already stays where it is", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS, phase: DAY_2 });
  let calls = watchScrolling({ contentTop: -600 });
  page.tap("switch-tab", "时间线");
  assert.deepEqual(calls, [["content", "start"]]);
  page.tap("switch-tab", "时间线");
  assert.equal(calls.length, 1, "the tab that is open already does not jump");

  calls = watchScrolling({ contentTop: 270 });
  page.tap("switch-tab", "说书人");
  assert.deepEqual(calls, []);
});

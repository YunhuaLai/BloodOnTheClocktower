// /puzzle 页：标记、交答案、提示、看答案、往日题，和它们怎么记进成长档案。页面画在假 DOM 上（fixtures/mini-dom.mjs）。
import assert from "node:assert/strict";
import test from "node:test";

import { PUZZLES } from "../frontend/scripts/puzzle/puzzle-bank.js";
import { FIRST_DAY, dayOfPuzzle, puzzleIndex } from "../frontend/scripts/puzzle/puzzle-days.js";
import { readPuzzle } from "../frontend/scripts/puzzle/puzzle-format.js";
import { readTimeline, solve } from "../frontend/scripts/puzzle/puzzle-solver.js";
import { createPage } from "./fixtures/mini-dom.mjs";

const RealDate = Date;
const CLUB = "player-profile:v1:guest:club";
const storage = new Map();
let room = Infinity; // 还存得下几次；0 就是存储满了
let now = new RealDate(2026, 11, 25, 12).getTime(); // 本机时间，第 5 题那天

globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};
globalThis.window = {
  location: { origin: "https://site.example", search: "", pathname: "/puzzle" },
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { if (room <= 0) throw new Error("QuotaExceededError"); room -= 1; storage.set(key, value); },
    removeItem: (key) => storage.delete(key),
  },
  setTimeout: () => 0, clearTimeout: () => {}, addEventListener: () => {}, scrollTo: () => {},
  matchMedia: () => ({ matches: false }),
};
const site = createPage(); // 首页画在这一页上，别的测试各开各的
globalThis.document = site.document;
const { mountPuzzle } = await import("../frontend/scripts/routes/puzzle.js");
const { renderHomePuzzle, renderPuzzleCard } = await import("../frontend/scripts/puzzle/puzzle-card.js");
const { renderHome } = await import("../frontend/scripts/catalog-home.js");
const { mountHome } = await import("../frontend/scripts/profile/home.js");
const { state } = await import("../frontend/scripts/state.js");
const { switchNotesSpace } = await import("../frontend/scripts/notes-state.js");

const at = (month, day, hour = 12) => new RealDate(2026, month - 1, day, hour).getTime();
const puzzleOf = (day) => readPuzzle(PUZZLES[puzzleIndex(day) % PUZZLES.length]);
const answerOf = (day) => solve(puzzleOf(day))[0];
const livingIn = (day) => readTimeline(puzzleOf(day)).alive;
const readClub = () => JSON.parse(storage.get(CLUB) || "null");

/** 打开一天的题，返回这一页和几个常用的动作。 */
function open({ day = "", when = at(12, 25), keep = false, confirm = true } = {}) {
  if (!keep) storage.clear();
  room = Infinity;
  now = when;
  const page = createPage();
  const asked = [];
  globalThis.document = page.document;
  window.location.search = day && `?day=${day}`;
  window.confirm = (text) => { asked.push(text); return confirm; };
  const leave = mountPuzzle(page.app);
  const find = (selector) => page.app.querySelector(selector);
  const action = (name) => find(`[data-action="${name}"]`);
  return {
    page, asked, leave, find, action,
    text: (selector) => find(selector).textContent.replace(/\s+/g, " ").trim(),
    mark: (seat, code) => find(`[data-seat="${seat}"] [data-mark="${code}"]`).click(),
    marked: () => page.app.querySelectorAll("[data-seat]").map((card) => card.dataset.marked).join(""),
    answer({ demon, minion }) {
      this.mark(demon, "d");
      this.mark(minion, "m");
      action("submit").click();
    },
  };
}
// 一个说不通的答案：恶魔没错，爪牙换一个人。
const wrongMinion = ({ demon, minion }) => ({ demon, minion: [1, 2, 3].find((seat) => seat !== demon && seat !== minion) });
// 不在这几个答案里的一个人。
const bystander = (...answers) => [1, 2, 3, 4].find((seat) => answers.every(({ demon, minion }) => seat !== demon && seat !== minion));
// { 座位: 标记 } → 八个人的标记："dmgg...."
const marksAt = (marks) => Array.from({ length: 8 }, (_, index) => marks[index + 1] || ".").join("");

test("标记：恶魔和爪牙各只有一个，再点一次取消，换人就搬过去；都选了才能提交", () => {
  const view = open();
  assert.match(view.text(".puzzle-head"), /^每日推理，第 5 题\s*难度二星\s*每日推理 · 12 月 25 日 周五，今天/);
  assert.equal(view.find(".puzzle-head p").children[0].getAttribute("aria-hidden"), "true", "标题里念过了，日期前面的只给人看");
  assert.equal(view.action("submit").disabled, true);
  const [a, b, c, d, e] = livingIn("2026-12-25");
  view.mark(a, "d");
  view.mark(b, "m");
  view.mark(c, "g");
  view.mark(d, "g");
  assert.equal(view.marked(), marksAt({ [a]: "d", [b]: "m", [c]: "g", [d]: "g" }));
  assert.equal(view.text("[data-chosen]"), `恶魔 ${a} 号，爪牙 ${b} 号`);
  assert.equal(view.action("submit").disabled, false);
  view.mark(e, "d");
  assert.equal(view.marked(), marksAt({ [b]: "m", [c]: "g", [d]: "g", [e]: "d" }), "恶魔换到另一个人");
  view.mark(b, "g");
  assert.equal(view.marked(), marksAt({ [b]: "g", [c]: "g", [d]: "g", [e]: "d" }), "从爪牙改成善良");
  assert.equal(view.action("submit").disabled, true);
  view.mark(e, "d");
  assert.equal(view.marked(), marksAt({ [b]: "g", [c]: "g", [d]: "g" }));
  assert.equal(view.find(`[data-seat="${c}"] [data-mark="g"]`).getAttribute("aria-pressed"), "true");
  assert.equal(view.find(`[data-ring="${c}"]`).getAttribute("data-marked"), "g", "座位圈跟着变");
  view.find(`[data-ring="${c}"]`).click();
  assert.equal(view.find(`[data-seat="${c}"]`).scrolled, 1, "点座位圈跳到那张卡片");
  assert.equal(view.find(`[data-ring="${c}"]`).scrolled, 1, "圆桌下面那一块变高以后，座位还露在外面");
  view.leave();

  const again = open({ keep: true });
  assert.equal(again.marked(), marksAt({ [b]: "g", [c]: "g", [d]: "g" }), "下次打开还在");
  again.leave();
});

test("圆桌和列表：标的是同一份答案，换看法不丢；换一天的题还是上次选的那种", () => {
  const view = open();
  const root = () => view.find(".puzzle").classList;
  const pressed = () => view.page.app.querySelectorAll("[data-view-choice]").map((button) => button.getAttribute("aria-pressed"));
  assert.deepEqual([root().contains("is-round"), ...pressed()], [true, "true", "false"], "先是圆桌");

  // 圆桌：点座位，下面露出他那一行，在那里标。
  view.find('[data-ring="3"]').click();
  const chosen = view.page.app.querySelectorAll(".puzzle-seat.is-chosen");
  assert.deepEqual(chosen.map((card) => card.dataset.seat), ["3"]);
  assert.equal(view.find('[data-ring="3"]').getAttribute("aria-pressed"), "true");
  chosen[0].querySelector('[data-mark="m"]').click();
  assert.equal(view.find('[data-ring="3"]').dataset.marked, "m");
  assert.match(view.find('[data-ring="3"]').getAttribute("aria-label"), /^3 号，自称.+，标成了爪牙$/, "读屏软件也听得出标了什么");

  view.find('[data-view-choice="list"]').click();
  assert.deepEqual([root().contains("is-round"), root().contains("is-list"), ...pressed()], [false, true, "false", "true"]);
  assert.equal(view.marked(), marksAt({ 3: "m" }));
  assert.equal(view.text("[data-chosen]"), "恶魔 ? 号，爪牙 3 号");
  view.mark(livingIn("2026-12-25").find((seat) => seat !== 3), "d");
  const both = view.marked();
  view.find('[data-view-choice="round"]').click();
  assert.equal(view.page.app.querySelectorAll("[data-ring]").map((seat) => seat.dataset.marked).join(""), both);
  assert.equal(readClub().puzzles["2026-12-25"].marks, both);

  view.find('[data-view-choice="list"]').click();
  view.leave();
  const other = open({ day: "2026-12-23", keep: true });
  assert.equal(other.find(".puzzle").classList.contains("is-list"), true);
  other.find('[data-view-choice="round"]').click();
  other.leave();
});

test("圆桌：谁死了写着，解开以后换成真实的身份", () => {
  const view = open();
  const day = "2026-12-25";
  const { claims } = puzzleOf(day);
  const seat = (number) => view.find(`[data-ring="${number}"]`);
  const dead = view.page.app.querySelectorAll(".puzzle-ring-seat.is-dead");
  assert.equal(dead.length, claims.length - livingIn(day).length);
  dead.forEach((each) => assert.match(each.getAttribute("aria-label"), /第 \d (夜死亡|天被处决)$/));
  assert.match(view.text("[data-center]"), new RegExp(`存活 ${livingIn(day).length} 人$`));
  const answer = answerOf(day);
  view.answer(answer);
  assert.match(seat(answer.demon).getAttribute("aria-label"), /，小恶魔(，|$)/);
  assert.match(seat(answer.demon).textContent, /小恶魔$/);
  assert.deepEqual([seat(answer.demon).dataset.marked, seat(answer.minion).dataset.marked], ["d", "m"]);
  view.leave();
});

test("死了的人：写明怎么死的，不能标成恶魔，可以标成爪牙", () => {
  const day = [0, 1, 2, 3, 4].map(dayOfPuzzle).find((each) => livingIn(each).length < puzzleOf(each).size);
  const view = open({ day });
  const dead = view.page.app.querySelectorAll(".puzzle-seat.is-dead");
  assert.equal(dead.length, puzzleOf(day).size - livingIn(day).length);
  assert.match(dead[0].querySelector(".puzzle-fate").textContent, /^第 \d (夜死亡|天被处决)$/);
  assert.equal(dead[0].querySelector('[data-mark="d"]').disabled, true);
  dead[0].querySelector('[data-mark="m"]').click();
  assert.equal(dead[0].dataset.marked, "m");
  view.leave();
});

test("交错了说明哪里不对；答对了记进连续天数，解锁成就，再打开还是解开的样子", () => {
  const view = open();
  const answer = answerOf("2026-12-25");
  view.answer(wrongMinion(answer));
  assert.match(view.text("[data-panel]"), /^不对。恶魔是 \d 号、爪牙是 \d 号的话.*有 \d+ 处对不上：/);
  assert.equal(readClub().puzzles["2026-12-25"].tries, 1);
  assert.deepEqual(readClub().days, []);

  view.mark(answer.minion, "m");
  view.action("submit").click();
  assert.equal(view.text("#puzzle-result"), "解开了！");
  assert.match(view.text(".puzzle-result"), /第 2 次答对，没看提示/);
  assert.equal(view.page.focused, view.find("#puzzle-result"));
  assert.equal(view.find("[data-bar]").hidden, true);
  assert.match(view.text(`[data-seat="${answer.demon}"] [data-verdict]`), /^小恶魔假扮/);
  assert.equal(view.find("[data-explanation]").querySelectorAll(".puzzle-others li").length, livingIn("2026-12-25").length, "活着的每个人都说明一遍");
  const club = readClub();
  assert.deepEqual(club.days, ["2026-12-25"]);
  assert.equal(club.puzzles["2026-12-25"].solved, "2026-12-25");
  assert.deepEqual(Object.keys(club.unlocked), ["puzzle-1"]);
  view.leave();

  const again = open({ keep: true });
  assert.match(again.text(".puzzle-ring"), /解开了！\s*第 2 次答对/);
  assert.match(again.text(".puzzle-result"), /第 2 次答对，没看提示.*1连续天数.*1累计解开/);
  assert.equal(again.find(".puzzle").classList.contains("is-over"), true);
  assert.doesNotMatch(again.text(".puzzle-result"), /补做/);
  again.leave();
});

test("错答案的理由：不改答案就一直在，也能收起来；没改就再交，只是再看一遍，不多算一次", () => {
  const view = open();
  const answer = answerOf("2026-12-25");
  const wrong = wrongMinion(answer);
  const other = bystander(answer, wrong);
  const tries = () => readClub().puzzles["2026-12-25"].tries;
  const reason = () => view.text("[data-panel]");
  view.answer(wrong);
  const first = reason();
  const node = view.find("[data-panel] p");
  const hasPanel = () => view.find(".puzzle").classList.contains("has-panel");
  assert.match(first, /^不对。/);
  assert.equal(view.action("submit").disabled, false, "变灰的话，键盘的焦点会丢");
  view.mark(other, "g");
  assert.equal(view.find("[data-panel] p"), node, "给别人标善良，答案没变，理由原样留着，不重画（不然读屏软件会再念一遍）");
  assert.equal(hasPanel(), true);

  assert.equal(view.text('[data-action="hints"]'), "收起");
  view.action("hints").click();
  assert.equal(reason(), "");
  assert.equal(hasPanel(), false);
  assert.equal(view.text('[data-action="hints"]'), "提示");
  view.action("submit").click();
  assert.equal(reason(), first);
  assert.equal(tries(), 1);

  view.mark(answer.minion, "m");
  assert.equal(reason(), "", "答案改了，那条理由就不作数了");
  view.mark(wrong.minion, "m");
  assert.equal(reason(), "", "改回来要再交一次才看得到");
  view.action("submit").click();
  assert.equal(reason(), first);
  assert.equal(tries(), 1);
  view.leave();
});

test("题库用完了从头再来：题目是第 1 题的，日期、星期和第几题照常往后数", () => {
  const day = dayOfPuzzle(PUZZLES.length);
  const view = open({ when: new RealDate(`${day}T12:00:00`).getTime() });
  assert.ok(view.text(".puzzle-head").includes(`第 ${PUZZLES.length + 1} 题`));
  assert.match(view.text(".puzzle-head p"), /周一，今天$/);
  view.answer(answerOf(FIRST_DAY));
  assert.equal(view.text("#puzzle-result"), "解开了！");
  assert.deepEqual(readClub().days, [day]);
  view.leave();
});

test("补做往日题：算进累计，不算连续天数", () => {
  const view = open({ day: "2026-12-22" });
  assert.match(view.text(".puzzle-head p"), /^每日推理 · 12 月 22 日\s*周二$/);
  view.answer(answerOf("2026-12-22"));
  assert.match(view.text(".puzzle-result"), /一次答对，没看提示.*0连续天数.*1累计解开.*补做的往日题算进累计/);
  assert.deepEqual(readClub().days, []);
  assert.equal(readClub().puzzles["2026-12-22"].solved, "2026-12-25");
  assert.deepEqual(Object.keys(readClub().unlocked), ["puzzle-1"]);
  assert.match(view.find('.puzzle-day[aria-current="page"]').getAttribute("aria-label"), /12 月 22 日，第 2 题，补做解开/);
  view.leave();
});

test("当天打开的题过了零点才答对，照样算当天的；隔了两天就不算了", () => {
  for (const [when, days] of [[at(12, 26, 1), ["2026-12-25"]], [at(12, 27, 9), []]]) {
    const view = open();
    now = when;
    view.answer(answerOf("2026-12-25"));
    assert.deepEqual(readClub().days, days);
    view.leave();
  }
});

test("页面开着过了零点：回来时告诉他有新的题，离开页面后不再管", () => {
  const view = open();
  view.page.emit("visibilitychange");
  assert.equal(view.text("[data-notice]"), "");
  now = at(12, 26, 8);
  view.page.emit("visibilitychange");
  assert.equal(view.text("[data-notice]"), "新的一天了。去做今天的题");
  assert.equal(view.find("[data-notice] a").getAttribute("href"), "/puzzle");
  view.leave();
  assert.deepEqual(view.page.listeners.visibilitychange, []);
});

test("提示一条一条看，看过的记下来；看答案要先确认，看了就不算解开", () => {
  const view = open();
  view.action("hints").click();
  assert.equal(view.page.app.querySelectorAll("[data-panel] li").length, 0, "打开面板不等于看了提示");
  assert.equal(readClub(), null);
  view.action("more-hint").click();
  assert.equal(view.page.focused, view.action("more-hint"), "按钮重画了，焦点还在它上面");
  view.action("more-hint").click();
  view.mark(1, "g");
  assert.equal(view.page.app.querySelectorAll("[data-panel] li").length, 2, "标记的时候提示还在");
  assert.equal(readClub().puzzles["2026-12-25"].hints, 2);
  view.action("more-hint").click();
  assert.equal(view.action("more-hint"), null, "只有三条");
  assert.equal(view.page.focused, view.action("hints"));
  view.action("hints").click();
  assert.equal(view.text("[data-panel]"), "");
  view.mark(1, "g");
  view.leave();

  const unsure = open({ keep: true, confirm: false });
  unsure.action("hints").click();
  assert.equal(unsure.page.app.querySelectorAll("[data-panel] li").length, 3);
  unsure.action("reveal").click();
  assert.equal(unsure.asked.length, 1);
  assert.equal(unsure.find("#puzzle-result"), null);
  unsure.leave();

  const view2 = open({ keep: true });
  view2.action("hints").click();
  view2.action("reveal").click();
  assert.equal(view2.text("#puzzle-result"), "答案");
  assert.equal(view2.action("share"), null);
  assert.doesNotMatch(view2.text(".puzzle-result"), /连续天数|补做/);
  const club = readClub();
  assert.deepEqual([club.days, club.puzzles["2026-12-25"]], [[], { hints: 3, marks: "", revealed: true }]);
  assert.deepEqual(club.unlocked, {});
  assert.match(view2.find('.puzzle-day[aria-current="page"]').getAttribute("aria-label"), /看过答案$/);
  view2.leave();
});

test("换一天的题都是换掉这一条历史记录，返回一次就离开；离开这一页的链接不换", () => {
  for (const day of ["", "2026-12-23", "2030-01-01"]) {
    const view = open({ day });
    const links = view.page.app.querySelectorAll("a[data-link]");
    const toPuzzle = links.filter((link) => link.getAttribute("href").startsWith("/puzzle"));
    assert.ok(toPuzzle.length, day);
    for (const link of links) assert.equal(link.hasAttribute("data-replace"), toPuzzle.includes(link), link.getAttribute("href"));
    view.leave();
  }
});

test("还没到的日子、第一题之前的日子和乱写的日期都没有题，地址里的字不会出现在页面上", () => {
  for (const day of ["2026-12-26", "2026-12-20", "2026-13-45", "2026-02-31", "昨天", "%22%3E%3Cscript%3Ealert(1)%3C/script%3E"]) {
    const view = open({ day });
    assert.equal(view.text("h1"), "这一天没有题", day);
    assert.equal(view.page.app.querySelectorAll("script").length, 0);
    assert.equal(view.find(".puzzle-button").getAttribute("href"), "/puzzle");
    assert.ok(view.find(".puzzle-back").hasAttribute("data-back"), "手机上没有页头和导航，这一页也要有返回");
    view.leave();
  }
  const early = open({ when: at(12, 1) });
  assert.equal(early.find(".puzzle-button").getAttribute("href"), "/", "设备的日期比第一题还早：不要把人送回同一页");
  early.leave();
});

test("存不进去也能玩，只是说明一声；档案坏了不覆盖它", () => {
  const view = open();
  const answer = answerOf("2026-12-25");
  room = 0;
  view.mark(answer.demon, "d");
  assert.match(view.text("[data-panel]"), /没能存下进度/);
  room = Infinity;
  view.mark(answer.minion, "m");
  assert.equal(view.text("[data-panel]"), "", "后来存下了，就不用再说");
  room = 1; // 交答案时先记次数，再记解开：后一次才存不下
  view.action("submit").click();
  assert.equal(view.text("#puzzle-result"), "解开了！");
  assert.match(view.text(".puzzle-result"), /一次答对，没看提示。\s*这台设备没能存下进度：离开这一页就没了，也算不进连续天数。/);
  assert.equal(view.find(".puzzle-score"), null, "没存下，数字里没有这一题，不列");
  view.leave();

  storage.set(CLUB, "{坏了");
  const broken = open({ keep: true });
  broken.mark(1, "g");
  assert.equal(broken.marked(), "g.......");
  assert.match(broken.text("[data-panel]"), /没能存下进度/);
  assert.equal(storage.get(CLUB), "{坏了");
  broken.leave();
});

test("没存下的进度，下一次存得下时一起补上", () => {
  const view = open();
  room = 0;
  view.action("hints").click();
  view.action("more-hint").click();
  assert.equal(readClub(), null);
  room = Infinity;
  view.mark(1, "g");
  assert.deepEqual(readClub().puzzles["2026-12-25"], { marks: "g.......", tries: 0, hints: 1 });
  view.leave();
});

test("旧档案只有解开过的日子：照算连续天数；写坏了的进度当没做过", () => {
  storage.clear();
  storage.set(CLUB, JSON.stringify({ days: ["2026-12-23", "2026-12-24"], book: { r001: "玩过" }, puzzles: { "2026-12-25": "?", "2026-12-24": { marks: 7 } } }));
  const view = open({ keep: true });
  assert.equal(view.marked(), "........");
  view.answer(answerOf("2026-12-25"));
  assert.match(view.text(".puzzle-result"), /3连续天数.*3累计解开/);
  assert.deepEqual(readClub().book, { r001: "玩过" });
  assert.ok(readClub().unlocked["puzzle-streak"]);
  view.leave();

  storage.set(CLUB, JSON.stringify({ days: [], book: {}, puzzles: { "2026-12-25": { solved: "2026-12-25", tries: "<b>9</b>", hints: "<img src=x>" } } }));
  const spoiled = open({ keep: true });
  assert.match(spoiled.text(".puzzle-result"), /一次答对，没看提示/);
  assert.equal(spoiled.page.app.querySelectorAll("img").length, 0, "存档里的字不会当成 HTML");
  spoiled.leave();
});

test("往日题：能翻的只有有题的月份，每一天写明做没做过", () => {
  const view = open({ when: new RealDate(2027, 0, 3, 12).getTime() });
  assert.match(view.text(".puzzle-month h3"), /2027 年 1 月/);
  const cells = () => view.page.app.querySelectorAll("a.puzzle-day");
  assert.deepEqual(cells().map((cell) => cell.textContent), ["1", "2", "3"]);
  assert.equal(view.find('[data-month="1"]').disabled, true);
  view.find('[data-month="-1"]').click();
  assert.match(view.text(".puzzle-month h3"), /2026 年 12 月/);
  assert.equal(cells().length, 11, "12 月 21 日到 31 日");
  assert.equal(cells()[0].getAttribute("href"), `/puzzle?day=${FIRST_DAY}`);
  assert.equal(view.find('[data-month="-1"]').disabled, true);
  assert.equal(view.page.focused, view.find('[data-month="1"]'), "翻到头了，焦点换到另一个按钮上");
  assert.equal(view.text("[data-month-status]"), "2026 年 12 月", "读屏软件念得到翻到了哪个月");
  view.leave();
});

test("往日题：正在做的这一天跟着变；开着过了零点，点它还是这一天", () => {
  const view = open();
  const today = () => view.find('.puzzle-day[aria-current="page"]');
  assert.match(today().getAttribute("aria-label"), /没做过$/);
  view.mark(1, "g");
  assert.match(today().getAttribute("aria-label"), /做了一半$/);
  view.mark(1, "g");
  assert.match(today().getAttribute("aria-label"), /没做过$/);
  assert.equal(today().getAttribute("href"), "/puzzle?day=2026-12-25");
  view.leave();
});

test("讲解最后可以换个假设试试", () => {
  const view = open({ day: "2026-12-21" });
  const answer = answerOf("2026-12-21");
  view.answer(answer);
  const { demon, minion } = view.find("[data-try]").elements;
  const attempt = (a, b) => {
    [demon.value, minion.value] = [a, b];
    minion.dispatch("change");
    return view.text("[data-try-result]");
  };
  assert.equal(attempt(answer.demon, answer.minion), "这就是答案，每句话都对得上。");
  assert.equal(attempt(answer.demon, answer.demon), "恶魔和爪牙是两个人。");
  assert.match(attempt(answer.minion, answer.demon), /处对不上/);
  view.leave();
});

test("换了玩家空间：换成那个人的进度", (t) => {
  t.after(() => switchNotesSpace(""));
  const view = open();
  view.mark(1, "g");
  switchNotesSpace("user-1");
  assert.equal(view.marked(), "........");
  view.mark(2, "g");
  assert.equal(JSON.parse(storage.get("player-profile:v1:user-1:club")).puzzles["2026-12-25"].marks, ".g......");
  switchNotesSpace("");
  assert.equal(view.marked(), "g.......");

  view.answer(answerOf("2026-12-25"));
  assert.equal(view.find(".puzzle").classList.contains("is-over"), true);
  switchNotesSpace("user-1");
  assert.equal(view.find("#puzzle-result"), null, "别人解开的，不算他解开");
  assert.equal(view.find(".puzzle").classList.contains("is-over"), false, "标记按钮要露出来");
  view.mark(3, "g");
  assert.equal(view.marked(), ".gg.....");
  view.leave();
  switchNotesSpace("");
  assert.equal(view.marked(), ".gg.....", "离开页面后不再重画");
});

test("换了玩家空间：上一个人交过的答案、打开着的面板、没存下的提醒都不带过来", (t) => {
  t.after(() => switchNotesSpace(""));
  const view = open();
  const wrong = wrongMinion(answerOf("2026-12-25"));
  view.answer(wrong);
  const before = view.text("[data-panel]");
  switchNotesSpace("user-1");
  assert.deepEqual([view.text("[data-panel]"), view.text('[data-action="hints"]')], ["", "提示"]);
  view.answer(wrong);
  assert.equal(view.text("[data-panel]"), before, "同样的理由，也要重新写上去");
  assert.equal(JSON.parse(storage.get("player-profile:v1:user-1:club")).puzzles["2026-12-25"].tries, 1);
  room = 0;
  view.mark(bystander(wrong), "g");
  assert.match(view.text("[data-panel]"), /^不对。.*没能存下进度/);
  room = Infinity;
  switchNotesSpace("");
  assert.equal(view.text("[data-panel]"), "");
  view.leave();
});

test("分享：手机上开系统的分享面板，取消就算了；别处复制，复制不了也说一声", async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const phone = (coarse) => { window.matchMedia = () => ({ matches: coarse }); };
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "navigator", before);
    else delete globalThis.navigator;
    phone(false);
  });
  const sent = [];
  let refuse = "";
  const send = (how) => async (what) => {
    if (refuse) throw Object.assign(new Error(refuse), { name: refuse });
    sent.push([how, what.text ?? what]);
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { share: send("分享"), clipboard: { writeText: send("复制") } } });

  const view = open();
  view.answer(answerOf("2026-12-25"));
  const share = async () => {
    view.action("share").click();
    await new Promise((resolve) => setTimeout(resolve, 5));
    return view.text("[data-share-status]");
  };
  const text = "血染钟楼每日推理 · 第 5 题（12 月 25 日，★★）\n一次答对，没看提示\nhttps://site.example/puzzle?day=2026-12-25";
  assert.equal(await share(), "已复制，可以发到群里。");
  phone(true);
  await share();
  assert.deepEqual(sent, [["复制", text], ["分享", text]]);
  refuse = "AbortError";
  view.find("[data-share-status]").textContent = "";
  assert.equal(await share(), "", "自己取消的，不用提示");
  phone(false);
  assert.equal(await share(), "没能复制，请截图分享。");
  view.leave();
});

test("「我的」页的入口：写明今天做到哪里了；设备日期不对时不出现", () => {
  const card = (club, today = "2026-12-25") => {
    storage.clear();
    if (club) storage.set(CLUB, JSON.stringify({ days: [], book: {}, ...club }));
    return renderPuzzleCard("", today).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  };
  const today = (progress, days = []) => card({ days, puzzles: { "2026-12-25": progress } });
  assert.equal(card(), "第 5 题 ★★ ★ 12 月 25 日，周五 听一桌人各说各的，找出谁是恶魔、谁是爪牙。 开始推理");
  assert.match(today({ marks: "" }), /开始推理$/);
  assert.match(today({ marks: "g......." }), /接着做$/);
  assert.match(today({ hints: 1 }), /接着做$/);
  assert.match(today({ solved: "2026-12-25" }, ["2026-12-24", "2026-12-25"]), /周五 · 连续 2 天 明天有新的一道.* 已解开$/);
  assert.match(today({ revealed: true }, ["2026-12-24"]), /连续 1 天.* 看讲解$/);
  for (const wrong of ["2026-12-20", "12/25/2026", "Invalid Date"]) assert.equal(card(null, wrong), "", wrong);
  storage.set(CLUB, "{坏了");
  assert.match(renderPuzzleCard("", "2026-12-25"), /开始推理/);
});

test("首页的入口：还没开始时只写第几题和几颗星，做过才多一行做到哪里了；设备日期不对时不出现", () => {
  const entry = (club, today = "2026-12-25") => {
    storage.clear();
    if (club) storage.set(CLUB, JSON.stringify({ days: [], book: {}, ...club }));
    const page = createPage();
    page.app.innerHTML = renderHomePuzzle("", today);
    const text = (selector) => page.app.querySelector(selector)?.textContent;
    return page.app.children.length && [text(".home-puzzle-head p"), text(".home-puzzle-pitch"), text(".home-puzzle-state")];
  };
  const today = (progress, days = []) => entry({ days, puzzles: { "2026-12-25": progress } });
  const pitch = "听一桌人各说各的，找出谁是恶魔、谁是爪牙。";
  const tomorrow = "明天有新的一道，往日的题也可以补做。";
  assert.deepEqual(entry(), ["第 5 题，二星", pitch, undefined]);
  assert.deepEqual(entry({ days: ["2026-12-23", "2026-12-24"] }), ["第 5 题，二星", pitch, "连续 2 天"]);
  assert.deepEqual(today({ marks: "g......." }), ["第 5 题，二星", pitch, "接着做"]);
  assert.deepEqual(today({ solved: "2026-12-25" }, ["2026-12-24", "2026-12-25"]), ["第 5 题，二星", tomorrow, "已解开，连续 2 天"]);
  assert.deepEqual(today({ revealed: true }), ["第 5 题，二星", tomorrow, "看讲解"]);
  for (const wrong of ["2026-12-20", "12/25/2026", "Invalid Date"]) assert.equal(entry(null, wrong), 0, wrong);
});

test("首页和「我的」页都有入口；页面开着过了一夜，切回来换成新的一天", () => {
  storage.clear();
  globalThis.document = site.document;
  const draws = {
    首页: [".home-puzzle", renderHome],
    我的: [".puzzle-card", () => mountHome(site.app)],
  };
  for (const [name, [entry, draw]] of Object.entries(draws)) {
    const cards = () => site.app.querySelectorAll(entry).map((card) => card.textContent.match(/第 \d+ 题/)[0]);
    now = at(12, 25);
    draw();
    assert.deepEqual(cards(), ["第 5 题"], name);
    const [card] = site.app.querySelectorAll(entry);
    site.emit("visibilitychange");
    assert.equal(site.app.querySelectorAll(entry)[0], card, "同一天不用重画");
    now = at(12, 26, 8);
    site.document.hidden = true;
    site.emit("visibilitychange");
    assert.deepEqual(cards(), ["第 5 题"], "切走的时候不管");
    site.document.hidden = false;
    site.emit("visibilitychange");
    assert.deepEqual(cards(), ["第 6 题"], name);
  }
  site.app.innerHTML = "";
  site.emit("visibilitychange");
});

test("角色能力展开时才去取；取不到也列出名字和链接", async (t) => {
  t.mock.method(console, "error", () => {});
  const requests = [];
  globalThis.fetch = async (url) => { requests.push(url); throw new Error("offline"); };
  t.after(() => { delete globalThis.fetch; state.roles = []; });
  const view = open();
  assert.equal(requests.length, 0);
  const roles = view.find("[data-roles]");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const toggle = async () => { roles.dispatch("toggle"); await settle(); };
  roles.open = true;
  await toggle();
  const links = roles.querySelectorAll("a");
  assert.ok(links.some((link) => link.textContent === "小恶魔" && link.getAttribute("href") === "/roles/r021"));
  assert.ok(["酒鬼", "陌客"].every((name) => links.some((link) => link.textContent === name)), "没有人自称、但可能在场的外来者也列出来");
  assert.ok(requests.length > 0);

  const catalog = { rules: [], scripts: [], jinxes: [], terms: [], roles: [{ id: "r021", name: "小恶魔", type: "demon", ability: "<每个夜晚>" }] };
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => catalog });
  await toggle();
  assert.match(roles.textContent, /<每个夜晚>/, "再展开一次会重新取，原文转义后照样显示");
  view.leave();
});

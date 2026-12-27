// 手机提名和举手的多窗口联调：一位说书人和几台「手机」（360 / 375 宽，浅色和深色），全程用真页面和内存数据库。
// 依次走五种数据库：一份迁移也没执行、只有座位、加上发身份、加上夜间信息、全部执行；然后走一整个白天：开放、提名、采用、不采用、
// 收回、举手、放下、断网、锁定、手动改、记入、撤销、流放、死人票、换座、刷新、入夜，以及没有手机的人。第二天走容易记错的情形：
// 误点入夜再撤销、换标签页、断网记入后关掉、晚到的旧举手、改为手动记以后又连上、回看以前的白天、断网过夜、两台设备经云同步合并、导入备份、删掉再从云端恢复。从仓库根目录运行，先 npm run build。
//   node scripts/check-room-votes-live.mjs [存放截图的目录]
import assert from "node:assert/strict";
import { badge, button, chooseMore, claim, cloud, device, fits, hostButton, link, live, migrate, missing, newGame, open, openGame, query, requests, seatRow, shoot, step, swap } from "./lib/room-live.mjs";

const [SEATS, LETTERS, TELLS, VOTES] = ["20261224000000_room_seats.sql", "20261225000000_room_letters.sql", "20261226000000_room_notes_tells.sql", "20261227000000_room_votes.sql"];
const HOST = 1;
const NAMES = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"]; // 最后一位是旅行者
const ROLES = ["占卜师", "管家", "厨师", "投毒者", "小恶魔", "共情者", "男爵", "窃贼"];
const count = (name) => missing.filter((item) => item === name).length;
const panel = (page) => page.locator('[data-room-votes="panel"]');
const act = (page, action, more = "") => page.locator(`[data-notes-action="votes-${action}"]${more}`);
const chip = (page, seat) => panel(page).locator(".room-vote-chip").filter({ hasText: new RegExp(`^${seat}号`) });
const hand = (page) => page.locator("[data-votes-hand]");
const note = (page) => page.locator("[data-votes-note]");
const votes = (page) => page.locator("[data-votes]");
const says = (locator, text) => locator.filter({ hasText: text }).first().waitFor();
const settled = (page) => page.waitForTimeout(450); // 刚换过画面，连点不算

/** 在页面里拿到正打开的对局。 */
const inGame = (page, run, arg = null) => page.evaluate(`(async () => {
  const base = document.querySelector('script[src*="main.js"]').src;
  const load = (file) => import(new URL(file, base).href);
  const notes = await load("./notes-state.js");
  const result = (${run})(notes.getActiveGame(), ${JSON.stringify(arg)});
  if (result === "save") {
    notes.saveNotesState({ immediate: true });
    (await load("./notes/notes-shell.js")).renderNotesPage();
  }
  return result;
})()`);
const lines = (page, day = 1) => inGame(page, (game, day) => (game.dayRecords.find((record) => record.dayNumber === day)?.nominations || [])
  .map(({ nominatorSeat, nomineeSeat, voterSeats }) => `${nominatorSeat}→${nomineeSeat}:${[...voterSeats].sort().join()}`), day);
const tab = (page, name) => page.locator(`.notes-tab[data-tab="${name}"]`).first().click();
/** 等圆桌上写着这些字，说明在圆桌下面：连在一起、不写空格。 */
const onBoard = (page, text) => page.waitForFunction((text) => document.querySelector(".public-board")?.textContent.replace(/\s+/g, "").includes(text), text);
async function nominate(page, label) {
  await page.locator("[data-votes-select]").selectOption({ label });
  await settled(page);
  await page.locator("[data-votes-send]").click();
}
/** 开始最后一条提名的举手（记过的那几条是收起来的）。 */
async function start(page) {
  await settled(page);
  // 记好的提名会收起来：先展开最后一条。
  const last = page.locator('.notes-day-record-panel [data-notes-action="toggle-nomination"]').last();
  if (await last.getAttribute("aria-expanded") === "false") await last.click();
  await act(page, "start").last().click();
  await says(panel(page), "正在举手");
}
/** 等这一次举手到了再按「举手」。刚冒出来的按钮，马上按下去是不算的。 */
async function raise(page, title) {
  await says(page.locator("[data-votes-title]"), title);
  await settled(page);
  await hand(page).click();
}
/** 说书人手动记一条提名和投票。 */
async function write(page, from, to, voters = []) {
  await settled(page);
  await page.locator('.notes-day-record-panel [data-notes-action="add-nomination"]').last().click();
  await page.locator('[data-nomination-field="nominatorSeat"]').last().selectOption(String(from));
  await page.locator('[data-nomination-field="nomineeSeat"]').last().selectOption(String(to));
  for (const seat of voters) await page.locator(`[data-voter-seat="${seat}"]`).last().evaluate((box) => box.click());
}
/** 从上面的阶段选择换到另一个阶段。 */
async function go(page, type, number) {
  await page.locator('[data-notes-action="open-phase-picker"]').first().click();
  await page.locator(`[data-notes-action="set-phase"][data-phase-type="${type}"][data-phase-number="${number}"]`).click();
}
/** 这个页面发往 Supabase 的都断掉，别的照常。返回接回来的函数。 */
async function cut(page, what = /^https:/) {
  await page.route(what, (route) => route.abort());
  return () => page.unroute(what);
}
/** 滑到最容易被悬浮的东西盖住的高度，这里的每个按钮还是点得到。 */
const uncovered = (page) => page.evaluate(() => [...document.querySelectorAll("[data-room-votes] button")].flatMap((button) => [560, 620, 660, 690].flatMap((height) => {
  const before = button.getBoundingClientRect();
  window.scrollBy({ top: before.top + before.height / 2 - height, behavior: "instant" });
  const { left, right, top, bottom } = button.getBoundingClientRect();
  const y = (top + bottom) / 2;
  if (y < 200 || y > 695) return []; // 滑不到那里
  return [left + 4, (left + right) / 2, right - 4].filter((x) => !button.contains(document.elementFromPoint(x, y))).map((x) => `${button.textContent} ${Math.round(x)},${Math.round(y)}`);
})));
const sync = (page) => page.evaluate(async () => {
  const base = document.querySelector('script[src*="main.js"]').src;
  const { syncNow, getCloudState } = await import(new URL("./notes/notes-cloud.js", base).href);
  await syncNow();
  const { error, conflicts } = getCloudState();
  return { error, conflicts: Object.keys(conflicts || {}).length };
});
async function record(page) {
  await act(page, "lock").click();
  await act(page, "record").waitFor();
  await settled(page);
  await act(page, "record").click();
}

await live(SEATS, async (origin) => {
  // ------------------------------------------------------------------ 还没有这个功能的几种数据库
  const st = await open(await device({ n: HOST, width: 1280 }));
  const gameId = await newGame(st, origin, "手机提名", NAMES, 7);
  await inGame(st, (game, roles) => {
    game.players.forEach((player, index) => Object.assign(player, { trueRole: roles[index] }));
    Object.assign(game.players[2], { status: "night-dead", death: { phaseType: "night", phaseNumber: 1, cause: "night" } });
    Object.assign(game, { phaseType: "day", phaseNumber: 1 });
    return "save";
  }, ROLES);
  await hostButton(st).click();
  const url = await link(st);
  await says(st.locator("dialog p"), "正在同步公共圆桌");
  const phoneA = await open(await device({ width: 375 }));
  await phoneA.goto(url);
  await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "1 号");
  const nothingNew = async (label) => {
    await button(st, "收起").click();
    await tab(st, "timeline");
    await st.waitForTimeout(4500);
    assert.equal((await panel(st).innerText()).trim(), "", label);
    assert.equal(await votes(phoneA).isVisible(), false, label);
    assert.ok(count("notes_room_floor") <= 1 && count("notes_room_play") === 1, `${label}：每个页面只试一次 ${missing}`);
    step(label + "：没有新入口，别的照常");
  };
  const again = async (file) => {
    missing.length = 0;
    await migrate(file);
    await st.reload();
    await phoneA.reload();
    await hostButton(st).click();
    await says(st.locator("dialog p"), "正在同步公共圆桌");
  };
  await nothingNew("一份迁移也没执行");
  await assert.rejects(migrate(VOTES), /20261224000000_room_seats/, "少前一份时给出说明");
  await again(SEATS);
  await phoneA.locator("[data-pick] select, [data-seat]").first().waitFor();
  if (await phoneA.locator("[data-pick]").isVisible()) await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "甲");
  await st.waitForTimeout(4500);
  await nothingNew("只有座位");
  assert.equal(count("notes_room_floor"), 1);
  await again(LETTERS);
  await badge(phoneA, "甲");
  await nothingNew("座位和发身份");
  await assert.rejects(migrate(VOTES), /20261226000000_room_notes_tells/);
  await again(TELLS);
  await badge(phoneA, "甲");
  await nothingNew("座位、发身份和夜间信息");

  // ------------------------------------------------------------------ 全部执行
  await again(VOTES);
  const phones = { 1: phoneA };
  for (const [number, name, options] of [[2, "乙", { width: 360, dark: true }], [3, "丙", { width: 360 }], [5, "戊", { width: 375, dark: true, n: 5 }], [8, "辛", { width: 360 }]]) {
    phones[number] = await open(await device(options));
    await phones[number].goto(url);
    await claim(phones[number], `${number} 号 · ${name}`);
    await badge(phones[number], name);
  }
  await seatRow(st, "8 号 · 辛").getByText("匿名认领").waitFor();
  await button(st, "收起").click();
  await tab(st, "timeline");
  await st.setViewportSize({ width: 360, height: 780 });
  await says(panel(st), "手机提名：没有开放");
  for (const page of Object.values(phones)) assert.equal(await votes(page).isVisible(), false, "说书人没开放：手机上什么也没有");
  await settled(st);
  await act(st, "open").click();
  await says(panel(st), "手机提名：已开放");
  for (const page of Object.values(phones)) await page.locator("[data-votes-pick]").waitFor();
  await fits(st, "[data-room-votes]");
  await shoot(st, "desk-360-light-open", false);
  await shoot(phoneA, "phone-375-light-pick", false);
  await shoot(phones[2], "phone-360-dark-pick", false);
  for (const page of Object.values(phones)) await fits(page, ".room-ballot");
  await says(note(phones[3]), "你已死亡，通常不能提名");
  // 贴在下边，不挤动按钮；滑到最上和最下都看得见
  const place = async (page) => { const { y, height } = await votes(page).boundingBox(); return Math.round(y + height); };
  assert.equal(await place(phoneA), 780);
  await phoneA.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  assert.ok(await place(phoneA) <= 780 && (await votes(phoneA).boundingBox()).y > 0);
  await phoneA.evaluate(() => scrollTo(0, 0));

  // 提名：采用、不采用、收回
  await nominate(phoneA, "5 号 戊");
  await says(note(phoneA), "等说书人确认");
  await nominate(phones[2], "6 号 己");
  await says(note(phones[2]), "等说书人确认");
  await says(panel(st), "1号 甲 → 5号 戊");
  await says(panel(st), "2号 乙 → 6号 己");
  await fits(st, "[data-room-votes]");
  assert.deepEqual(await uncovered(st), []);
  await panel(st).scrollIntoViewIfNeeded();
  await shoot(st, "desk-360-light-calls", false);
  await shoot(phoneA, "phone-375-light-pending", false);
  assert.deepEqual(await lines(st), [], "说书人没确认，对局里没有");
  await settled(phones[2]);
  await phones[2].locator("[data-votes-withdraw]").click();
  await phones[2].locator("[data-votes-pick]").waitFor();
  await panel(st).filter({ hasNotText: "2号 乙 → 6号 己" }).waitFor();
  await says(panel(st), "2号的提名已经收回或失效");
  await settled(st);
  await act(st, "take").click();
  await says(note(phoneA), "说书人已记下：5 号 戊");
  assert.deepEqual(await lines(st), ["1→5:"]);
  await onBoard(phoneA, "当前提名1号→5号得票0票");
  await nominate(phones[3], "6 号 己");
  await says(panel(st), "3号已死亡");
  await settled(st);
  await act(st, "decline").click();
  await says(note(phones[3]), "说书人没有采用上一次提名（6 号 己）");
  assert.deepEqual(await lines(st), ["1→5:"]);
  step("提名：采用、不采用、收回");

  // 举手：先来的、反悔的、死人、没有手机的、断网的
  await start(st);
  for (const page of Object.values(phones)) await hand(page).waitFor();
  assert.deepEqual(new Set(await Promise.all([1, 2, 5, 8].map((number) => votes(phones[number]).evaluate((root) => root.outerHTML.replace(/<option[^]*?<\/option>/g, ""))))).size, 1, "活着的人看到的一样，管家也一样");
  await onBoard(phones[2], "当前提名1号→5号举手中最高");
  await says(note(phones[3]), "举手会用掉死人票");
  for (const page of Object.values(phones)) await fits(page, ".room-ballot");
  for (const number of [1, 2, 3, 8]) await raise(phones[number], "1 号 甲 提名 5 号 戊");
  for (const number of [1, 2, 3, 8]) await says(note(phones[number]), "你举着手");
  await shoot(phoneA, "phone-375-light-up", false);
  await shoot(phones[2], "phone-360-dark-up", false);
  await shoot(phones[3], "phone-360-light-ghost", false);
  await hand(phones[8]).click();
  await says(hand(phones[8]), "举手");
  await says(note(phones[8]), "你没有举手");
  assert.equal(requests.filter(({ name, n, body }) => /_(visit|play)$/.test(name) && body.action !== "hand" && n >= 20).some(({ answer }) => JSON.stringify(answer.floor || {}).includes("hands")), false, "手机的回答里没有别人的手");
  await says(panel(st).locator(".room-vote-count"), "3 票");
  await says(chip(st, 4), "没用手机");
  await fits(st, "[data-room-votes]");
  assert.deepEqual(await uncovered(st), []);
  await panel(st).scrollIntoViewIfNeeded();
  for (const dark of [false, true]) {
    await st.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    await shoot(st, `desk-360-${dark ? "dark" : "light"}-hands`, false);
  }
  await st.emulateMedia({ colorScheme: "light" });
  // 5 号断网时举手，连上以前就锁定了
  await phones[5].context().setOffline(true);
  await phones[5].route("**/*", (route) => route.abort());
  await hand(phones[5]).click();
  await says(note(phones[5]), "举手正在送出");
  await settled(st);
  await act(st, "lock").click();
  await act(st, "record").waitFor();
  await phones[5].unroute("**/*");
  await phones[5].context().setOffline(false);
  await says(note(phones[5]), "没赶上说书人锁定");
  await shoot(phones[5], "phone-375-dark-late", false);
  await says(note(phoneA), "已锁定：你举了手");
  assert.equal(await hand(phoneA).isDisabled(), true);
  // 桌上举了手的、说书人看到不一样的：点一下
  await chip(st, 4).click();
  await chip(st, 5).click();
  await chip(st, 2).click();
  await says(panel(st).locator(".room-vote-count"), "4 票");
  await shoot(st, "desk-360-light-locked", false);
  assert.deepEqual(await lines(st), ["1→5:"], "没按记入之前不写进对局");
  await settled(st);
  await act(st, "record").click();
  await says(panel(st), "已记入 4 票");
  assert.deepEqual(await lines(st), ["1→5:1,3,4,5"]);
  await phoneA.locator("[data-votes-pick]").waitFor();
  await onBoard(phoneA, "当前提名1号→5号得票4票");
  await onBoard(phoneA, "已死，无票"); // 丙用掉了死人票
  await onBoard(phoneA, "已死，有票"); // 戊刚上了处决台：这一天他还照活人提名和投票
  assert.doesNotMatch(await note(phones[5]).innerText(), /死亡/);
  await says(note(phones[3]), "你已死亡，通常不能提名");
  step("举手：放下、死人票、没有手机的、断网没赶上、说书人改过再记入");

  // 撤销一步，票全退回；重做
  const undo = () => st.evaluate(() => document.querySelector('[data-notes-action="undo"]').click());
  await undo();
  assert.deepEqual(await lines(st), ["1→5:"]);
  await st.evaluate(() => document.querySelector('[data-notes-action="redo"]').click());
  assert.deepEqual(await lines(st), ["1→5:1,3,4,5"]);

  // 流放：旅行者；举手时说书人刷新页面、又换了座位，票跟着人走
  await nominate(phones[2], "8 号 辛（旅行者，发起流放）");
  await says(panel(st), "流放 · 2号 乙 → 8号 辛");
  await settled(st);
  await act(st, "take").click();
  await start(st);
  await says(hand(phones[3]), "举手支持流放");
  assert.doesNotMatch(await note(phones[3]).innerText(), /死人票/);
  await raise(phones[3], "流放 8 号 辛（2 号 乙 发起）");
  await raise(phoneA, "流放 8 号 辛");
  await says(chip(st, 3), "举手");
  await chip(st, 4).click();
  await shoot(st, "desk-360-light-exile", false);
  await openGame(st, origin, gameId);
  await tab(st, "timeline");
  await says(panel(st).locator("h4"), "流放举手：2号 → 8号 辛");
  await says(chip(st, 4), "手动 · 计票");
  await st.setViewportSize({ width: 1280, height: 780 });
  if (await st.locator('.notes-tab[data-tab="seats"]').count()) await tab(st, "seats");
  await st.locator(".notes-swap").first().waitFor({ state: "attached" });
  await swap(st, 1, 7);
  await tab(st, "timeline");
  await badge(phoneA, "7 号");
  await says(chip(st, 7), "举手");
  await record(st);
  assert.deepEqual(await lines(st), ["7→5:3,4,5,7", "2→8:3,4,7"]);
  await shoot(st, "desk-1280-light-recorded", false);
  step("流放、撤销和重做、刷新后接着核对、换座后跟着人走");

  // 释放座位：旧的手不算到新来的人头上
  await st.locator('[data-notes-action="add-nomination"]').first().click();
  await st.locator('[data-nomination-field="nominatorSeat"]').last().selectOption("4");
  await st.locator('[data-nomination-field="nomineeSeat"]').last().selectOption("6");
  // 先误点一次入夜，再撤销：手机提名真的停了，和说书人看到的一样；入夜前等着确认的还在，两边都写着
  await nominate(phoneA, "2 号 乙");
  await says(panel(st), "7号 甲 → 2号 乙");
  await start(st);
  await raise(phones[2], "4 号 丁 提名 6 号 己");
  await says(chip(st, 2), "举手");
  await tab(st, "storyteller");
  await st.locator('[data-notes-action="begin-night"]').first().click();
  await votes(phoneA).waitFor({ state: "hidden" });
  await st.waitForTimeout(3000);
  await undo();
  await tab(st, "timeline");
  await says(panel(st), "第 1 天没记入的手机举手已经取消");
  await says(panel(st), "手机提名：没有开放");
  await says(panel(st), "7号 甲 → 2号 乙");
  await says(note(phoneA), "等说书人确认");
  await st.waitForTimeout(4000);
  for (const number of [2, 3, 5, 8]) assert.equal(await votes(phones[number]).isVisible(), false, `${number} 号的手机不能提名`);
  await settled(st);
  await act(st, "decline").click();
  await votes(phoneA).waitFor({ state: "hidden" });
  step("误点入夜再撤销：手机提名停了，等着确认的还在");
  await start(st);
  await raise(phones[2], "4 号 丁 提名 6 号 己");
  await says(chip(st, 2), "举手");
  assert.equal(await note(phones[5]).innerText(), "你没有举手。" + (process.env.ROOM_LIVE ? "只有说书人看得到谁举了手。" : ""), "当天刚上处决台的人");
  assert.doesNotMatch(await chip(st, 5).innerText(), /亡/, "说书人那一格也一样");
  await says(note(phones[3]), "你的死人票已经用过了");
  await chooseMore(phones[2], "退出座位");
  await phones[2].locator("[data-pick]").waitFor();
  await says(chip(st, 2), /没用手机|手机没收到/); // 名单隔一会儿才更新
  assert.equal(await votes(phones[2]).isVisible(), false);
  const late = await open(await device({ width: 375 }));
  await late.goto(url);
  await claim(late, "2 号 · 乙");
  await says(note(late), "你没有举手");
  await says(chip(st, 2), "没举");

  // 入夜：没记入的自动取消，手机上收起来；第二天默认关着
  await tab(st, "storyteller");
  await says(st.locator('[data-room-votes="note"]'), "手机举手还没记入");
  await st.locator('[data-notes-action="begin-night"]').first().click();
  await votes(late).waitFor({ state: "hidden" });
  await votes(phoneA).waitFor({ state: "hidden" });
  const ballots = await query(null, "select state from room_private.ballots order by opened");
  assert.deepEqual(ballots.map(({ state }) => state), ["done", "done", "cancelled", "cancelled"]);
  await st.waitForTimeout(600);
  const quiet = requests.length;
  await go(st, "day", 2);
  await tab(st, "timeline");
  await says(panel(st), "手机提名：没有开放");
  await st.waitForTimeout(3000);
  assert.equal(requests.slice(quiet).filter(({ name, body }) => name === "notes_room_floor" && body.action !== "list").length, 0, "没人用时不写");
  assert.equal(await votes(phoneA).isVisible(), false);
  await says(panel(st), "第 1 天没记入的手机举手已经取消");
  step("释放座位、入夜自动取消、第二天默认关着");

  // ------------------------------------------------------------------ 第二天：容易记错的情形
  // 换标签页：手动勾过的、用手机的都不会被悄悄盖掉。现在 7 号是甲、2 号是新来的乙、1 号庚没有手机
  await write(st, 1, 5, [1, 3, 4, 6]);
  assert.deepEqual(await lines(st, 2), ["1→5:1,3,4,6"]);
  await start(st);
  await raise(phoneA, "1 号 庚 提名 5 号 戊");
  await says(chip(st, 7), "举手");
  await says(chip(st, 3), "没举 · 原来有票");
  await says(panel(st), "记入后变成 4 票：去掉 3号，加上 7号");
  await st.setViewportSize({ width: 360, height: 780 });
  await st.waitForTimeout(800); // 变窄以后整页重画一次
  await fits(st, "[data-room-votes]");
  assert.deepEqual(await uncovered(st), []);
  await panel(st).scrollIntoViewIfNeeded();
  await shoot(st, "desk-360-light-change", false);
  await st.setViewportSize({ width: 1280, height: 780 });
  await st.waitForTimeout(1000); // 等笔记存好：开着的标签页又存了一次的话，新的标签页就不是最新的了
  await chip(st, 6).click();
  await chip(st, 6).click();
  await settled(st);
  const tab2 = await open(st.context());
  await openGame(tab2, origin, gameId);
  // 两边都开着，来回换一次：后打开的自己接手，再回到先前那一页点「改由本页同步」
  await tab(tab2, "timeline");
  await says(panel(tab2), "这次举手是在别的页面上开始的");
  await says(chip(tab2, 6), "原来有票");
  await tab(st, "storyteller");
  await hostButton(st).click();
  await button(st, "改由本页同步").click();
  await says(st.locator("dialog p"), "正在同步公共圆桌");
  await button(st, "收起").click();
  await tab(st, "timeline");
  await says(panel(st), "这次举手中途换到过别的页面，那边手动点过的座位请再核对一次。");
  await says(chip(st, 6), "手动 · 计票");
  await st.close();
  await panel(tab2).locator(".room-vote-count").waitFor({ timeout: 45000 });
  await says(panel(tab2).locator(".room-vote-count"), "4 票");
  await says(panel(tab2), "记入后变成 4 票：去掉 3号，加上 7号");
  await says(panel(tab2), "这次举手中途换到过别的页面");
  await raise(phones[3], "1 号 庚 提名 5 号 戊");
  await says(panel(tab2), "记入后变成 5 票：加上 7号");
  await record(tab2);
  assert.deepEqual(await lines(tab2, 2), ["1→5:1,3,4,6,7"]);
  step("换标签页接着记：原来的票都在");

  // 断网时记入，没等连上就关掉标签页
  await write(tab2, 3, 6);
  await start(tab2);
  await raise(phoneA, "3 号 丙 提名 6 号 己");
  await raise(late, "3 号 丙 提名 6 号 己");
  await says(panel(tab2).locator(".room-vote-count"), "2 票");
  await settled(tab2);
  await act(tab2, "lock").click();
  await act(tab2, "record").waitFor();
  await chip(tab2, 1).click();
  await chip(tab2, 4).click();
  await cut(tab2);
  await settled(tab2);
  await act(tab2, "record").click();
  await says(panel(tab2), "已记入 4 票");
  assert.deepEqual(await lines(tab2, 2), ["1→5:1,3,4,6,7", "3→6:1,2,4,7"]);
  const browserOfHost = tab2.context();
  await tab2.close();
  const tab3 = await open(browserOfHost);
  await openGame(tab3, origin, gameId);
  await hostButton(tab3).filter({ hasText: "同步中" }).waitFor({ timeout: 45000 });
  await tab(tab3, "timeline");
  await says(panel(tab3).locator(".room-vote-count"), "已锁定 · 4 票");
  await says(panel(tab3), "对局里已经记着 4 票：1号、2号、4号、7号。记入后不变");
  await settled(tab3);
  await act(tab3, "record").click();
  await says(panel(tab3), "已记入 4 票");
  assert.deepEqual(await lines(tab3, 2), ["1→5:1,3,4,6,7", "3→6:1,2,4,7"]);
  step("断网记入后关掉标签页：再记一次也不变");

  // 同一条提名再举一次手。7 号按了举手，没等到回答又按放下；路上那次「举手」最后才到
  await start(tab3);
  await says(hand(phoneA), "举手");
  const held = [];
  const hands = /notes_room_(visit|play)/; // 有没有「实时更新和等候室」那一份迁移，用的函数不一样
  await phoneA.route(hands, (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== "hand" || !body.payload.up) return route.fallback();
    held.push({ ...body, name: hands.exec(route.request().url())[0] });
    return route.abort();
  });
  await raise(phoneA, "3 号 丙 提名 6 号 己");
  await says(note(phoneA), "举手还没有送到，正在重试。请当面举手");
  await hand(phoneA).click();
  await says(note(phoneA), "你没有举手");
  const { n } = requests.findLast(({ name, body }) => hands.test(name) && body.action === "hand");
  for (const { name, action, invitation, payload } of held) {
    const [{ value }] = await query(n, `select public.${name}($1,$2,$3) value`, [action, invitation, payload]);
    assert.deepEqual([value.floor.refused, value.floor.ballot.up], ["stale", false]);
  }
  await phoneA.unroute(hands);
  await phoneA.waitForTimeout(2500);
  await says(note(phoneA), "你没有举手");
  await says(chip(tab3, 7), "没举 · 原来有票");
  step("晚到的旧举手：算他最后按的");

  // 说书人断网改为手动记，核对时手机还在改；连上以后票不在他眼前变，手机上最后不一样的写出来
  await raise(late, "3 号 丙 提名 6 号 己");
  await says(chip(tab3, 2), "举手");
  const back = await cut(tab3);
  await act(tab3, "local").waitFor({ timeout: 45000 });
  await settled(tab3);
  await act(tab3, "local").click();
  await says(panel(tab3).locator(".room-vote-count"), "手动记 · 3 票");
  await hand(late).click();
  await hand(phones[3]).click();
  await says(note(late), "你没有举手");
  await says(note(phones[3]), "你举着手");
  await back();
  await says(note(phones[3]), "已锁定：你举了手");
  await says(panel(tab3), "手机上最后和这里不一样：2号没举，3号举手。票没有跟着变，要改请点座位。");
  await says(panel(tab3).locator(".room-vote-count"), "手动记 · 3 票");
  await shoot(tab3, "desk-1280-light-by-hand", false);
  await chip(tab3, 7).click();
  await settled(tab3);
  await act(tab3, "record").click();
  await says(panel(tab3), "已记入 4 票");
  assert.deepEqual(await lines(tab3, 2), ["1→5:1,3,4,6,7", "3→6:1,2,4,7"]);
  await hand(phoneA).waitFor({ state: "hidden" });
  step("改为手动记以后又连上：手机锁定，票照他核对的");

  // 开始的回答丢了，别的页面接手后取消，这边再发一次：写明已经结束，不会不停地发
  let begun = 0;
  await tab3.route(/notes_room_floor/, async (route) => {
    const { action, invitation, payload } = route.request().postDataJSON();
    if (action !== "ballot" || (begun += 1) > 1) return route.fallback();
    await query(HOST, "select public.notes_room_floor($1,$2,$3)", [action, invitation, payload]);
    await query(null, "update room_private.ballots set state = 'cancelled' where id = $1", [payload.id]);
    return route.abort();
  });
  await settled(tab3);
  await act(tab3, "start").last().click();
  await says(panel(tab3), "这次举手已经在别处结束了");
  await tab3.waitForTimeout(4000);
  assert.equal(begun, 2);
  await tab3.unroute(/notes_room_floor/);
  assert.deepEqual(await lines(tab3, 2), ["1→5:1,3,4,6,7", "3→6:1,2,4,7"]);
  step("已经在别处结束的举手：写明，不再开始，也不会不停地发");

  // 今天的手机提名：回看昨天时不能记到昨天
  await settled(tab3);
  await act(tab3, "open").click();
  await nominate(phoneA, "2 号 乙");
  await says(panel(tab3), "7号 甲 → 2号 乙");
  const dayOne = await lines(tab3, 1);
  await go(tab3, "day", 1);
  await says(panel(tab3), "第 2 天：1 条手机提名待确认。请回到那一天处理。");
  assert.equal(await act(tab3, "take").count() + await act(tab3, "start").count(), 0, "昨天的面板上没有确认，也没有手机举手");
  await shoot(tab3, "desk-1280-light-looking-back", false);
  await tab3.waitForTimeout(3000);
  assert.deepEqual([await lines(tab3, 1), (await lines(tab3, 2)).length], [dayOne, 2]);
  await phoneA.locator("[data-votes-withdraw]").waitFor(); // 手机上也还等着，没有当成答复过
  await go(tab3, "day", 2);
  await settled(tab3);
  await act(tab3, "take").click();
  assert.deepEqual([await lines(tab3, 1), (await lines(tab3, 2)).at(-1)], [dayOne, "7→2:"]);
  // 举手的时候回看：不取消
  await start(tab3);
  await raise(phones[3], "7 号 甲 提名 2 号 乙");
  await go(tab3, "night", 2);
  await tab3.waitForTimeout(3000);
  await go(tab3, "day", 1);
  await says(panel(tab3), "第 2 天：手机举手还没记入。请回到那一天处理。");
  await says(note(phones[3]), "你举着手");
  await go(tab3, "day", 2);
  await says(chip(tab3, 3), "举手");
  await settled(tab3);
  await act(tab3, "cancel").click();
  await hand(phones[3]).waitFor({ state: "hidden" });
  // 断网过夜：昨天没确认的不能记进今天
  await nominate(phones[3], "5 号 戊（今天已被提名过）");
  await says(panel(tab3), "3号 丙 → 5号 戊");
  const dayTwo = await lines(tab3, 2);
  const connect = await cut(tab3);
  await go(tab3, "day", 3);
  await panel(tab3).waitFor();
  await tab3.waitForTimeout(2500);
  assert.doesNotMatch(await panel(tab3).innerText(), /3号 丙|待确认/);
  assert.equal(await act(tab3, "take").count(), 0);
  await connect();
  await tab3.waitForTimeout(6000);
  assert.deepEqual([await lines(tab3, 2), await lines(tab3, 3)], [dayTwo, []]);
  step("回看以前的白天、断网过夜：提名不会记到别的天，举手不取消");

  // ------------------------------------------------------------------ 两台设备真的经云同步合并
  cloud.on = true;
  const ok = async (page) => assert.deepEqual(await sync(page), { error: "", conflicts: 0 });
  const home = async (page) => {
    if (await page.locator('.notes-tab[data-tab="storyteller"]').count()) await tab(page, "storyteller");
    await page.locator('[data-notes-action="go-home"]').first().evaluate((node) => node.click());
    await page.locator('[data-notes-action="new-game"]').first().waitFor();
  };
  const enter = async (page) => { await openGame(page, origin, gameId); await tab(page, "timeline"); };
  await write(tab3, 4, 6, [1]);
  await ok(tab3);
  const other = await open(await device({ n: HOST, width: 1280 }));
  await other.goto(origin + "/notes");
  await other.getByText("创建对局").first().waitFor();
  await ok(other);
  await enter(other); // 这台设备不知道有房间，只当普通笔记在改
  assert.deepEqual(await lines(other, 3), ["4→6:1"]);
  assert.equal(await panel(other).innerText(), "");
  await start(tab3);
  await raise(phoneA, "4 号 丁 提名 6 号 己");
  await chip(tab3, 8).click(); // 说书人在这边手动点的
  // 另一台设备同时给这一条多记了一票，还插进来一条别的提名
  await inGame(other, (game) => {
    const { nominations } = game.dayRecords.find((day) => day.dayNumber === 3);
    nominations[0].voterSeats.push("5");
    nominations.unshift({ ...structuredClone(nominations[0]), id: "nomination-elsewhere", nominatorSeat: "2", nomineeSeat: "3", voterSeats: ["2", "4"] });
    return "save";
  });
  await ok(other);
  await home(tab3);
  await ok(tab3);
  await enter(tab3);
  await says(panel(tab3).locator("h4"), "手机举手：4号 → 6号 己");
  await says(chip(tab3, 5), /没举|原来有票/);
  await says(chip(tab3, 7), "举手");
  await says(chip(tab3, 8), "手动 · 计票");
  await raise(phones[5], "4 号 丁 提名 6 号 己");
  await says(panel(tab3), "对局里已经记着 2 票：1号、5号。记入后变成 4 票：加上 7号、8号");
  await record(tab3);
  assert.deepEqual(await lines(tab3, 3), ["2→3:2,4", "4→6:1,5,7,8"], "两边记的都在，一条也没有多");
  await ok(tab3);
  step("举手时另一台设备改过同一局：合并以后接着记，都没有丢");

  // 两边都改过，选「两份都留」：副本里没有这次举手，记入只进原来的那一局
  const reconnect = await cut(tab3, /notes_game/); // 只断笔记的云同步，房间照常：页面自己也会同步，不能让它抢先
  await write(tab3, 7, 5);
  await start(tab3);
  await raise(phoneA, "7 号 甲 提名 5 号 戊");
  await home(other);
  await ok(other);
  await enter(other);
  await write(other, 2, 1, [2]);
  await ok(other);
  await reconnect();
  await home(tab3);
  assert.deepEqual(await sync(tab3), { error: "", conflicts: 1 });
  await tab3.evaluate(async (id) => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const { resolveCloudConflict } = await import(new URL("./notes/notes-cloud.js", base).href);
    await resolveCloudConflict(id, "both");
  }, gameId);
  await tab3.waitForTimeout(500);
  const copy = await tab3.evaluate(async (id) => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const { state } = await import(new URL("./state.js", base).href);
    return state.notes.games.find((game) => game.id !== id && game.title.includes("冲突副本")).id;
  }, gameId);
  await openGame(tab3, origin, copy);
  await tab(tab3, "timeline");
  assert.deepEqual((await lines(tab3, 3)).at(-1), "7→5:");
  await tab3.waitForTimeout(2500);
  assert.equal(await panel(tab3).innerText(), "", "副本没有房间，也没有这次举手");
  await enter(tab3);
  // 原来那一局现在是另一台设备的版本，没有「7→5」这一条：举手取消，写明，也不会记到别的提名上
  await says(panel(tab3), "这条提名改过了，刚才的举手已经取消");
  assert.deepEqual(await lines(tab3, 3), ["2→3:2,4", "4→6:1,5,7,8", "2→1:2"]);
  await hand(phoneA).waitFor({ state: "hidden" });
  step("两边都改过、两份都留：不会记到副本或别的提名上");

  // 另一台设备接手同步，接着这边开始的举手
  await start(tab3);
  await raise(phoneA, "2 号 乙 提名 1 号 庚");
  await raise(phones[3], "2 号 乙 提名 1 号 庚");
  await ok(tab3);
  await home(other);
  await ok(other);
  await other.evaluate(([id, code]) => localStorage.setItem(`notes-room:${id}`, code), [
    await tab3.evaluate((id) => Object.keys(localStorage).find((key) => key.startsWith("notes-room:") && key.endsWith(id)).slice("notes-room:".length), gameId),
    url.split("#room-")[1]]);
  await enter(other);
  await tab(other, "storyteller");
  await hostButton(other).click();
  await button(other, "改由本页同步").click();
  await says(other.locator("dialog p"), "正在同步公共圆桌");
  await button(other, "收起").click();
  await tab(other, "timeline");
  await says(panel(other), "这次举手是在别的页面上开始的");
  // 2 号的手机收到了、没有举；3 号举了，但死人票前一天用过：都写明，由说书人决定
  await says(panel(other), "对局里已经记着 1 票：2号。记入后变成 1 票：去掉 2号，加上 7号");
  await says(chip(other, 3), "举手 · 票已用");
  await tab3.waitForFunction(() => !document.querySelector('[data-room-votes="panel"]').textContent.trim()); // 先前的页面收起来
  await chip(other, 2).click();
  await says(chip(other, 2), "手动 · 计票");
  await record(other);
  assert.deepEqual((await lines(other, 3)).at(-1), "2→1:2,7");
  await ok(other);
  await hand(phoneA).waitFor({ state: "hidden" }); // 下面还是同一条提名：别按到上一次的
  await hand(phones[3]).waitFor({ state: "hidden" });
  step("另一台设备接手：接着同一次举手，原来的票都在");

  // 举手时导入备份、删掉这一局再从云端恢复
  await start(other);
  await raise(phoneA, "2 号 乙 提名 1 号 庚");
  const intact = await lines(other, 3);
  await other.evaluate(async (id) => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const notes = await import(new URL("./notes-state.js", base).href);
    const { createGameBackupEnvelope } = await import(new URL("./notes/notes-backup.js", base).href);
    const old = structuredClone(notes.getActiveGame());
    old.dayRecords.find((day) => day.dayNumber === 3).nominations.at(-1).voterSeats = ["4"];
    notes.importNotesBackup(JSON.parse(JSON.stringify(createGameBackupEnvelope(old))));
    (await import(new URL("./notes/notes-shell.js", base).href)).renderNotesPage();
  }, gameId);
  const restored = await other.evaluate(async () => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const { state } = await import(new URL("./state.js", base).href);
    return state.notes.activeGameId;
  });
  assert.notEqual(restored, gameId);
  await openGame(other, origin, restored);
  await tab(other, "timeline");
  await other.waitForTimeout(2500);
  assert.equal(await panel(other).innerText(), "", "备份里恢复出来的是另一局");
  assert.deepEqual((await lines(other, 3)).at(-1), "2→1:4");
  await enter(other);
  await says(chip(other, 7), "举手");
  assert.deepEqual(await lines(other, 3), intact);
  await ok(other);
  await home(other);
  const removed = await other.evaluate(async (id) => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const { state } = await import(new URL("./state.js", base).href);
    const { deleteSavedGames } = await import(new URL("./notes/notes-game-actions.js", base).href);
    const { syncNow, restoreCloudGame } = await import(new URL("./notes/notes-cloud.js", base).href);
    deleteSavedGames(state.notes, [id]);
    await syncNow();
    const gone = !state.notes.games.some((game) => game.id === id);
    return [gone, await restoreCloudGame(id), state.notes.games.some((game) => game.id === id)];
  }, gameId);
  assert.deepEqual(removed, [true, true, true]);
  await enter(other);
  await says(chip(other, 7), "举手");
  assert.deepEqual(await lines(other, 3), intact, "恢复回来的和删掉之前一样");
  await raise(phones[8], "2 号 乙 提名 1 号 庚");
  await raise(phones[3], "2 号 乙 提名 1 号 庚");
  await raise(late, "2 号 乙 提名 1 号 庚");
  await says(panel(other), "记入后变成 3 票：加上 8号");
  await record(other);
  assert.deepEqual(await lines(other, 3), [...intact.slice(0, -1), "2→1:2,7,8"]);
  const states = await query(null, "select state, count(*)::int as n from room_private.ballots group by state order by state");
  assert.deepEqual(states, [{ state: "cancelled", n: 5 }, { state: "done", n: 8 }]);
  step("举手时导入备份、删掉再从云端恢复：不丢、不重、不记到别的地方");
}, VOTES);
const wire = JSON.stringify(requests.filter(({ name }) => /floor|play|visit/.test(name)));
assert.ok(wire.includes('"nominate"') && wire.includes('"hand"'));
assert.equal(/管家|窃贼|投毒|storytellerNotes|trueRole/.test(wire), false, "来回的请求里没有角色");
console.log("Room votes live check passed");

// 手机提名和举手的多窗口联调：一位说书人和几台「手机」（360 / 375 宽，浅色和深色），全程用真页面和内存数据库。
// 依次走五种数据库：一份迁移也没执行、只有座位、加上发身份、加上夜间信息、全部执行；然后走一整个白天：开放、提名、采用、不采用、
// 收回、举手、放下、断网、锁定、手动改、记入、撤销、流放、死人票、换座、刷新、入夜，以及没有手机的人。从仓库根目录运行，先 npm run build。
//   node scripts/check-room-votes-live.mjs [存放截图的目录]
import assert from "node:assert/strict";
import { badge, button, claim, device, fits, hostButton, link, live, migrate, missing, newGame, open, openGame, query, requests, seatRow, shoot, step, swap } from "./lib/room-live.mjs";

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
/** 等圆桌上写着这些字。 */
const onBoard = (page, text) => page.waitForFunction((text) => document.querySelector(".public-board svg")?.textContent.includes(text), text);
async function nominate(page, label) {
  await page.locator("[data-votes-select]").selectOption({ label });
  await settled(page);
  await page.locator("[data-votes-send]").click();
}
/** 开始最后一条提名的举手（记过的那几条是收起来的）。 */
async function start(page) {
  await settled(page);
  await page.locator('[data-notes-action="votes-start"]').last().click();
  await says(panel(page), "正在举手");
}
/** 等这一次举手到了再按「举手」。刚冒出来的按钮，马上按下去是不算的。 */
async function raise(page, title) {
  await says(page.locator("[data-votes-title]"), title);
  await settled(page);
  await hand(page).click();
}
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
  await onBoard(phoneA, "1 → 5 号 · 0 票");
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
  await onBoard(phones[2], "1 → 5 号 · 举手中");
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
  assert.equal(requests.filter(({ name, n, body }) => name === "notes_room_play" && body.action !== "hand" && n >= 20).some(({ answer }) => JSON.stringify(answer.floor || {}).includes("hands")), false, "手机的回答里没有别人的手");
  await says(panel(st).locator(".room-vote-count"), "3 票");
  await says(chip(st, 4), "没用手机");
  await fits(st, "[data-room-votes]");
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
  await onBoard(phoneA, "1 → 5 号 · 4 票");
  await onBoard(phoneA, "死亡 · 无票"); // 丙用掉了死人票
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
  await start(st);
  await raise(phones[2], "4 号 丁 提名 6 号 己");
  await says(chip(st, 2), "举手");
  await phones[2].locator("[data-leave]").click();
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
  assert.deepEqual(ballots.map(({ state }) => state), ["done", "done", "cancelled"]);
  await st.waitForTimeout(600);
  const quiet = requests.length;
  await inGame(st, (game) => { Object.assign(game, { phaseType: "day", phaseNumber: 2 }); return "save"; });
  await tab(st, "timeline");
  await says(panel(st), "手机提名：没有开放");
  await st.waitForTimeout(3000);
  assert.equal(requests.slice(quiet).filter(({ name, body }) => name === "notes_room_floor" && body.action !== "list").length, 0, "没人用时不写");
  assert.equal(await votes(phoneA).isVisible(), false);
  step("释放座位、入夜自动取消、第二天默认关着");
});
const wire = JSON.stringify(requests.filter(({ name }) => /floor|play/.test(name)));
assert.ok(wire.includes('"nominate"') && wire.includes('"hand"'));
assert.equal(/管家|窃贼|投毒|storytellerNotes|trueRole/.test(wire), false, "来回的请求里没有角色");
console.log("Room votes live check passed");

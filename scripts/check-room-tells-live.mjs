// 玩家建自己的对局和夜间信息的多窗口联调：一位说书人和几台「手机」（360 / 375 宽，浅色和深色），全程用真页面和内存数据库。
// 依次走四种数据库：一份迁移也没执行、只有座位、加上发身份、全部执行；然后走夜间向导里发送、手机上按住查看、改了再发、撤回，
// 玩家建对局、换座后更新、再点一次打开原来的，登录着账号的手机，和小队对局。从仓库根目录运行，先 npm run build。
//   node scripts/check-room-tells-live.mjs [存放截图的目录]
import assert from "node:assert/strict";
import { badge, button, claim, covers, device, fits, hostButton, link, live, migrate, missing, newGame, open, openGame, query, requests, says, seatSays, shoot, step, swap, tab, tapBeforeOnline } from "./lib/room-live.mjs";

const [SEATS, LETTERS, TELLS] = ["20261224000000_room_seats.sql", "20261225000000_room_letters.sql", "20261226000000_room_notes_tells.sql"];
const HOST = 1, MEMBERS = [11, 12, 13, 14, 15];
const NAMES = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"]; // 最后一位是旅行者
const TOLD = "你的邻座里有 1 名邪恶玩家";
const count = (name) => missing.filter((item) => item === name).length;
const guide = (page) => page.locator("[data-guide]");
const line = (page) => page.locator("[data-guide-phone]");
const box = (page) => page.locator("dialog.room-send:not(.room-seat-box)");
const tells = (page) => page.locator("[data-tells]");
const card = (page) => page.locator("[data-tells-card]");
const own = (page) => page.locator("[data-own-open]");
const ownBox = (page) => page.locator("dialog.room-own-box");

/** 在页面里拿到正打开的对局。 */
const inGame = (page, run, arg = null) => page.evaluate(`(async () => {
  const base = document.querySelector('script[src*="main.js"]').src;
  const load = (file) => import(new URL(file, base).href);
  const notes = await load("./notes-state.js");
  const result = (${run})(notes.getActiveGame(), ${JSON.stringify(arg)}, (await load("./state.js")).state);
  if (result === "save") {
    notes.saveNotesState({ immediate: true });
    (await load("./notes/notes-shell.js")).renderNotesPage();
  }
  return result;
})()`);

/** 玩家自己的对局开着，「更多」里有「回到房间」。 */
const roomLink = (page) => page.getByRole("link", { name: "回到房间" });
const openMore = (page) => page.locator('[data-notes-action="open-menu"][data-menu="more"]').click();
async function inOwnGame(page) {
  await openMore(page);
  await roomLink(page).waitFor();
  await page.keyboard.press("Escape");
  await roomLink(page).waitFor({ state: "hidden" });
}
async function backToRoom(page) {
  await openMore(page);
  await roomLink(page).click();
}
/** 走到夜间向导里某一步，写下要告诉他的话（不写就用自动带出的）。 */
async function goTo(page, name, text) {
  if (!(await guide(page).isVisible())) await tab(page, "storyteller");
  await guide(page).waitFor();
  await page.waitForTimeout(600); // 刚关掉核对框，连点也不算
  await guide(page).evaluate((root, name) => {
    [...root.querySelectorAll('[data-notes-action="guide-jump"][data-step]')].find((item) => item.textContent.includes(name) && item.classList.contains("story-guide-step")).click();
  }, name);
  // 步骤列表里写「1号 共情者」，标题里写「1 号共情者」。
  await guide(page).locator("h2").filter({ hasText: new RegExp([...name.replace(/\s/g, "")].join("\\s*")) }).waitFor();
  await page.waitForTimeout(600); // 刚换过画面，连点不算
  if (text === undefined) return;
  // 只选目标的能力，「告知玩家」是收起来的
  await guide(page).evaluate((root) => { const fold = root.querySelector("[data-message-text]").closest("details"); if (fold) fold.open = true; });
  await page.locator("[data-message-text]").fill(text);
}
async function send(page, label) {
  await line(page).locator('[data-notes-action="guide-phone"]').click();
  await box(page).waitFor();
  await page.waitForTimeout(600);
  await button(page, label).click();
  await box(page).waitFor({ state: "detached" });
}
/** 点一下显示，读到内容，再遮住。 */
async function read(page) {
  await page.locator("[data-tells-tap]").click();
  const text = await card(page).innerText();
  await page.locator("[data-tells-tap]").click();
  await card(page).waitFor({ state: "hidden" });
  assert.equal(await card(page).textContent(), "已遮住");
  return text;
}
/** 身份和夜间信息两块的源码、大小和位置，手机之间比的时候不比宽度。 */
const looksOf = async (page) => JSON.stringify((await covers(page)).map(({ html }) => html));

await live(SEATS, async (origin) => {
  // ------------------------------------------------------------------ 一份迁移也没执行
  const st = await open(await device({ n: HOST, width: 1280 }));
  const gameId = await newGame(st, origin, "夜间信息", NAMES, 7);
  await inGame(st, (game) => {
    const roles = ["共情者", "厨师", "投毒者", "男爵", "小恶魔", "共情者", "占卜师", "乞丐"];
    game.players.forEach((player, index) => Object.assign(player, { trueRole: roles[index], trueAlignment: [2, 3, 4].includes(index) ? "evil" : "good" }));
    game.players[5].storytellerNotes = "是酒鬼";
    Object.assign(game, { phaseType: "night", phaseNumber: 1 });
    return "save";
  });
  await hostButton(st).click();
  const url = await link(st);
  await says(st.locator("dialog p"), "正在同步公共圆桌");
  const phoneA = await open(await device({ width: 375 }));
  await phoneA.goto(url);
  await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "1 号");
  /** 没有新入口，别的照常。 */
  const nothingNew = async (label) => {
    assert.equal(await st.locator("[data-tells-all]").isVisible(), false, label);
    await button(st, "收起").click();
    await goTo(st, "共情者", TOLD);
    await st.waitForTimeout(2500);
    assert.equal(await line(st).innerText(), "", label);
    assert.deepEqual([await tells(phoneA).isVisible(), await own(phoneA).isVisible()], [false, false], label);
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
  await assert.rejects(migrate(TELLS), /20261224000000_room_seats/, "少前一份时给出说明");

  await again(SEATS);
  await phoneA.locator("[data-pick] select, [data-seat]").first().waitFor();
  if (await phoneA.locator("[data-pick]").isVisible()) await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "甲");
  await st.waitForTimeout(5000);
  await nothingNew("只有座位");
  assert.deepEqual([count("notes_room_setup"), count("notes_room_tell")], [2, 0], "每个页面只试一次");
  await assert.rejects(migrate(TELLS), /20261225000000_room_letters/);

  await again(LETTERS);
  await badge(phoneA, "甲");
  await st.waitForTimeout(5000);
  await nothingNew("座位和发身份");
  assert.deepEqual([count("notes_room_setup"), count("notes_room_tell")], [2, 0]);

  // ------------------------------------------------------------------ 全部执行
  await again(TELLS);
  const phones = { 1: phoneA };
  for (const [number, name, options] of [[2, "乙", { width: 360, dark: true }], [3, "丙", { width: 360 }], [5, "戊", { width: 375, dark: true, n: 5 }], [6, "己", { width: 360 }]]) {
    phones[number] = await open(await device(options));
    await phones[number].goto(url);
    await claim(phones[number], `${number} 号 · ${name}`);
    await badge(phones[number], name);
  }
  await seatSays(st, "6 号 · 己", "匿名认领");
  for (const page of Object.values(phones)) await tells(page).waitFor();
  const looks = await Promise.all(Object.values(phones).map(looksOf));
  assert.equal(new Set(looks).size, 1);
  const places = await Promise.all(Object.values(phones).map(covers));
  assert.equal(places.every((blocks) => blocks.length === 2), true, "两块都在");
  /** 每台手机的两块和一开始一模一样，也没有挪动过。 */
  const unmoved = async (label) => {
    for (const [index, page] of Object.values(phones).entries()) assert.deepEqual(await covers(page), places[index], label);
  };

  // 发身份：之后几个人对得上了，也给「建我的对局」用。
  await button(st, "给大家发身份").click();
  await box(st).waitFor();
  await st.waitForTimeout(600);
  for (const item of await box(st).getByRole("checkbox").all()) await item.check();
  await box(st).locator("[data-letters-send]").click();
  await box(st).waitFor({ state: "detached" });
  await button(st, "收起").click();

  // ------------------------------------------------------------------ 发到他手机
  await st.setViewportSize({ width: 360, height: 780 });
  await goTo(st, "1号 共情者", TOLD);
  await says(line(st), "发到他手机");
  await fits(st, "[data-guide]");
  await line(st).scrollIntoViewIfNeeded();
  await shoot(st, "desk-360-light-guide", false);
  await line(st).locator('[data-notes-action="guide-phone"]').click();
  await box(st).waitFor();
  await fits(st, ".room-tell");
  assert.match(await box(st).innerText(), /第 1 夜[\s\S]*你的邻座里有 1 名邪恶玩家[\s\S]*发给谁\s*1 号 · 甲/);
  assert.equal(/酒鬼|共情者/.test(await box(st).innerText()), false);
  for (const dark of [false, true]) {
    await st.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    await shoot(st, `desk-360-${dark ? "dark" : "light"}-check`, false);
  }
  await st.emulateMedia({ colorScheme: "light" });
  // 要给别人看的，在收着的「发给别人」里，不先选
  await box(st).locator("summary").click();
  assert.match(await box(st).locator("details").innerText(), /2 号 · 乙/);
  assert.equal(await box(st).locator("details input:checked").count(), 0);
  assert.ok((await box(st).locator("summary").boundingBox()).height >= 44);
  await fits(st, ".room-tell");
  await shoot(st, "desk-360-light-others", false);
  await box(st).locator("summary").click();
  await st.waitForTimeout(600);
  await button(st, "确认，发给 1 个座位").click();
  await says(line(st), "已收到，还没看");
  await shoot(st, "desk-360-light-sent", false);
  await phoneA.waitForTimeout(2500);
  await unmoved("收到的和没收到的手机一模一样，收到时也不动");
  assert.equal((await phoneA.content()).includes(TOLD), false);
  for (const page of [phoneA, phones[2]]) await fits(page);
  await shoot(phoneA, "phone-375-light-covered");
  await shoot(phones[2], "phone-360-dark-covered");
  assert.match(await read(phones[2]), /说书人还没有发过内容/);
  assert.match(await read(phoneA), new RegExp(`第 1 夜\\s*${TOLD}`));
  await says(line(st), "已看");

  // 酒鬼装样子的那一步：和真的共情者一样
  await goTo(st, "6号 共情者", TOLD);
  await send(st, "确认，发给 1 个座位");
  await goTo(st, "爪牙信息");
  await says(line(st), "4 号还没认领座位，请当面给他看");
  await line(st).locator('[data-notes-action="guide-phone"]').click();
  await box(st).waitFor();
  assert.match(await box(st).innerText(), /恶魔：5号\s*爪牙：3号、4号[\s\S]*3 号 · 丙[\s\S]*还没认领，请当面给他们看：4 号 · 丁/);
  await shoot(st, "desk-360-light-minions", false);
  await st.waitForTimeout(600);
  await button(st, "确认，发给 1 个座位").click();
  await box(st).waitFor({ state: "detached" });
  await phones[3].waitForTimeout(2500);
  assert.match(await read(phones[3]), /恶魔：5号\s*爪牙：3号、4号/);
  assert.match(await read(phones[6]), new RegExp(TOLD));
  await unmoved("看过以后也一样");

  // 改了再发：换掉那一条；看着的时候撤回，马上消失
  await goTo(st, "1号 共情者", "你的邻座里有 0 名邪恶玩家");
  await says(line(st), "发出后改过，还没重发：1 号。");
  await send(st, "确认，发给 1 个座位");
  await phoneA.waitForTimeout(2500);
  await phoneA.locator("[data-tells-tap]").click();
  assert.match(await card(phoneA).innerText(), /^第 1 夜\s*你的邻座里有 0 名邪恶玩家$/);
  await shoot(phoneA, "phone-375-light-shown", false);
  await line(st).getByRole("button", { name: "撤回" }).click();
  await says(line(st), "已撤回，手机上看不到了。撤回之前已经有人看过。");
  await says(card(phoneA), "说书人还没有发过内容");
  await phoneA.locator("[data-tells-tap]").click();
  // 最长的 300 字：卡片放不下，但没打开时和没收到过的手机一样，打开也不变高；点一下显示，用手指滑得到最后一个字
  await phoneA.setViewportSize({ width: 360, height: 780 });
  await goTo(st, "1号 共情者", "很长的一段话，".repeat(42) + "到这里结束。");
  await send(st, "确认，发给 1 个座位");
  await phoneA.waitForTimeout(2500);
  const height = async (page) => (await card(page).boundingBox()).height;
  assert.deepEqual(await covers(phoneA), await covers(phones[2]), "没打开时一模一样");
  await Promise.all([phoneA, phones[2]].map((page) => tapBeforeOnline(page, "tells")));
  assert.deepEqual(await covers(phoneA), await covers(phones[2]), "点开着等到连上：收到过没有，都一样遮住");
  await phones[2].locator("[data-tells-tap]").click();
  await says(card(phones[2]), "说书人还没有发过内容");
  const before = await height(phones[2]);
  await phones[2].locator("[data-tells-tap]").click();
  await phoneA.locator("[data-tells-tap]").click();
  await says(card(phoneA), "很长的一段话");
  assert.equal(await height(phoneA), before, "打开的卡片一样高");
  assert.ok(await card(phoneA).evaluate((node) => node.scrollHeight > node.clientHeight && node.scrollTop === 0));
  await fits(phoneA);
  await shoot(phoneA, "phone-360-light-long", false);
  await card(phoneA).scrollIntoViewIfNeeded();
  const { x, y, width } = await card(phoneA).boundingBox();
  const finger = await phoneA.context().newCDPSession(phoneA);
  const touch = (type, at) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: Math.round(x + width / 2), y: Math.round(at) }] });
  const isAtEnd = () => card(phoneA).evaluate((node) => node.scrollTop + node.clientHeight >= node.scrollHeight - 2);
  for (let swipe = 0; swipe < 6 && !await isAtEnd(); swipe += 1) {
    await touch("touchStart", y + before - 20);
    for (let moved = 20; moved <= 160; moved += 20) await touch("touchMove", y + before - 20 - moved);
    await touch("touchEnd");
    await phoneA.waitForTimeout(100);
  }
  assert.ok(await isAtEnd(), "滑到底");
  await says(card(phoneA), "到这里结束");
  await shoot(phoneA, "phone-360-light-long-end", false);
  await phoneA.locator("[data-tells-tap]").click();
  assert.deepEqual(await covers(phoneA), await covers(phones[2]), "遮住以后也一样");
  await phoneA.setViewportSize({ width: 375, height: 780 });

  // 面板上只有一个按钮，几条写在它打开的框里
  await hostButton(st).click();
  assert.equal(/条|夜间|已看|已发|没收到/.test(await st.locator("dialog.room-panel .room-seats ul").evaluate((list) => list.outerHTML)), false);
  await button(st, "夜间信息").click();
  await says(box(st).locator("li"), "1 条，看过");
  await fits(st, ".room-tells");
  await shoot(st, "desk-360-light-list", false);
  await st.waitForTimeout(600);
  await box(st).getByRole("button", { name: "收起" }).click();
  await st.locator("[data-hide-room]").click();
  step("发到手机：核对、收到、看过、改了再发、撤回；没收到的手机看起来一样");

  // ------------------------------------------------------------------ 建我的对局
  for (const number of [1, 2]) {
    const page = phones[number];
    await page.locator("[data-letter-tap]").click();
    await page.locator("[data-letter-tap]").click();
    await own(page).click();
    await ownBox(page).waitFor();
    await fits(page, ".room-own-box");
    assert.match(await ownBox(page).innerText(), new RegExp(`不限剧本[\\s\\S]*7 名玩家，1 名旅行者，你是${number} 号[\\s\\S]*存在这个浏览器里[\\s\\S]*填上说书人发给我的身份`));
    await shoot(page, `phone-${number === 1 ? "375-light" : "360-dark"}-own-check`, false);
    await page.locator("[data-own-create]").click();
    await page.waitForURL(/\/notes/);
    await inOwnGame(page);
    assert.equal(/共情者|厨师|%/.test(page.url()), false, "网址里没有身份：" + page.url());
    await shoot(page, `phone-${number === 1 ? "375-light" : "360-dark"}-own-game`, false);
    const game = await inGame(page, (game) => ({ id: game.id, mode: game.mode, names: game.players.map(({ seat, name }) => seat + name).join(""),
      mine: game.players.filter(({ claim }) => claim).map(({ seat, claim }) => seat + claim) }));
    assert.deepEqual([game.mode, game.names, game.mine[0]], ["player", "1甲2乙3丙4丁5戊6己7庚8辛", number === 1 ? "1共情者" : "2厨师"]);
    assert.ok(game.id.startsWith("seat-"));
  }
  // 登录着账号的手机：存进账号的空间
  await phones[5].locator("[data-letter-tap]").click();
  await phones[5].locator("[data-letter-tap]").click();
  await own(phones[5]).click();
  await says(ownBox(phones[5]), "存到你登录的账号里");
  await phones[5].locator("[data-own-create]").click();
  await inOwnGame(phones[5]);
  assert.deepEqual(await inGame(phones[5], (game) => game.players.filter(({ seat, claim, extraInfo }) => seat === 5).map(({ claim, extraInfo }) => [claim || "", /我的身份：小恶魔/.test(extraInfo)])[0]), ["", true], "邪恶的身份不写成自称");
  step("建我的对局：没登录存在浏览器里，登录了存进账号；身份不在网址里");

  // 记点东西，换座，回到房间更新：记的还在，不多出一局
  await inGame(phoneA, (game) => { game.players.find(({ name }) => name === "乙").extraInfo = "说话很快"; return "save"; });
  await st.setViewportSize({ width: 1280, height: 780 });
  await swap(st, 2, 4);
  await backToRoom(phoneA);
  await badge(phoneA, "甲");
  await says(own(phoneA), "座位有调整，更新我的对局");
  await shoot(phoneA, "phone-375-light-own-update", false);
  await own(phoneA).click();
  await phoneA.getByText("你记过的内容会跟着人走").waitFor();
  await fits(phoneA, ".room-own-box");
  await shoot(phoneA, "phone-375-light-own-changes", false);
  await phoneA.waitForTimeout(600);
  await button(phoneA, "更新").click();
  await inOwnGame(phoneA);
  const after = await inGame(phoneA, (game, _, state) => [state.notes.games.length, game.players.map(({ seat, name, extraInfo }) => seat + name + (extraInfo.includes("说话很快") ? "*" : "")).join("")]);
  assert.deepEqual(after, [1, "1甲2丁3丙4乙*5戊6己7庚8辛"]);
  await backToRoom(phoneA);
  await says(own(phoneA), "打开我的对局");
  await own(phoneA).click();
  await inOwnGame(phoneA);
  assert.equal(await inGame(phoneA, (game, _, state) => state.notes.games.length), 1);
  step("换座后自己点更新，记的还在；再点一次打开原来的");

  // ------------------------------------------------------------------ 说书人刷新、关房
  await openGame(st, origin, gameId);
  await goTo(st, "爪牙信息");
  await says(line(st), "已发给 3 号（已看）");
  step("刷新后还认得出发过");

  // ------------------------------------------------------------------ 小队
  const lobby = async (n, op, target, payload = {}) => (await query(n, "select public.team_lobby($1,$2,$3) as value", [op, target, payload]))[0].value;
  const activity = { nickname: "说书人", kind: "host", mode: "线下", title: "小队局", area: "静安", details: "", fee: "", script: "s001", intro: "",
    starts: new Date(Date.now() - 3600000).toISOString(), ends: new Date(Date.now() + 86400000).toISOString(), minimum: 5, goal: 5, capacity: 5 };
  let created = await lobby(HOST, "create", null, activity);
  if (!created?.id) created = await lobby(HOST, "create", null, { ...activity, starts: new Date(Date.now() + 3600000).toISOString() });
  for (const n of MEMBERS) assert.ok((await lobby(n, "join", created.id, { kind: "player", nickname: "队员" + n })).id);
  await st.goto(`${origin}/teams?id=${created.id}`);
  await button(st, "一键开局").click();
  await st.waitForURL("**/notes");
  const teamUrl = await link(st);
  const round = (await inGame(st, (game) => game.id)).slice(5);
  const member = await open(await device({ n: MEMBERS[0], width: 375, dark: true }));
  await member.goto(teamUrl);
  await badge(member, /1 号.*队员11/);
  await own(member).click();
  await ownBox(member).waitFor();
  await member.locator("[data-own-create]").click();
  await inOwnGame(member);
  assert.deepEqual(await inGame(member, (game) => [game.id, game.mode, game.players.length]), ["seat-team-" + round, "player", 5]);
  await member.goto(`${origin}/teams?id=${created.id}`);
  await member.getByRole("link", { name: "我的对局", exact: true }).click();
  await inOwnGame(member);
  assert.equal(await inGame(member, (game) => game.id), "seat-team-" + round);
  step("小队：成员的对局带着这一场，从小队详情也打得开");
}, TELLS);
const wire = JSON.stringify(requests.filter(({ name }) => name !== "team_lobby"));
assert.ok(wire.includes(TOLD));
assert.equal(/酒鬼|storytellerNotes|trueRole/.test(wire), false, "来回的请求里都没有真正的角色");
console.log("Room tells live check passed");

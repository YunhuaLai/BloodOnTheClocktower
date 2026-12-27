// 手机发身份的多窗口联调：一位说书人和五台「手机」（360 / 375 宽，浅色和深色），全程用真页面和内存数据库。
// 先在没有 room_letters 迁移的数据库上开房、认领，再执行迁移、刷新，接着走核对、发送、按住查看、改了再发、撤回、换座、
// 没更新的旧手机、遮住笔记。从仓库根目录运行，先 npm run build。
//   node scripts/check-room-letters-live.mjs [存放截图的目录]
import assert from "node:assert/strict";
import { away, badge, button, chooseMore, claim, covers, device, fits, hostButton, link, live, migrate, missing, newGame, open, requests, says, seatBox, seatPress, seatSays, shoot, step, tapBeforeOnline } from "./lib/room-live.mjs";

const MIGRATION = "20261225000000_room_letters.sql";
const HOST = 1;
const count = (list, name) => list.filter((item) => item === name).length;
const card = (page) => page.locator("[data-letter-card]");
const hold = (page) => page.locator("[data-letter-hold]");
const tap = (page) => page.locator("[data-letter-tap]");
const confirmBox = (page) => page.locator("dialog.room-send:not(.room-seat-box)");
const row = (page, name) => confirmBox(page).locator("li").filter({ hasText: name });
/** 核对完再点确认。框刚打开，手指还在原处的第二下不算（double-tap.js），脚本点得比人快，要等一下。 */
const confirm = async (page, name) => {
  await page.waitForTimeout(400);
  await button(page, name).click();
};

/** 在说书人的魔典里改几个人，像在玩家编辑里改过一样。 */
const edit = (page, changes) => page.evaluate(async (changes) => {
  const base = document.querySelector('script[src*="main.js"]').src;
  const notes = await import(new URL("./notes-state.js", base).href);
  for (const [seat, fields] of Object.entries(changes)) Object.assign(notes.getActiveGame().players[seat - 1], fields);
  notes.saveNotesState({ immediate: true });
}, changes);

/** 手机上任何地方都没有这些字：页面源码、标题、能读到的文字、本机存储、网址、缓存。 */
async function assertHidden(page, words) {
  const found = await page.evaluate(async (words) => {
    const stores = [localStorage, sessionStorage].map((store) => JSON.stringify(Object.entries(store)));
    const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = reject; });
    for (const { name } of await indexedDB.databases()) { // 笔记自己的库，网站每个页面都会建
      const database = await done(indexedDB.open(name));
      for (const store of database.objectStoreNames) stores.push(JSON.stringify(await done(database.transaction(store).objectStore(store).getAll())));
      database.close();
    }
    const everything = [document.documentElement.outerHTML, document.title, location.href, JSON.stringify(history.state), ...stores,
      ...document.querySelectorAll("input, textarea")].map((item) => item.value ?? item).join("\n");
    return { words: words.filter((word) => everything.includes(word)), caches: await caches.keys() };
  }, words);
  assert.deepEqual(found, { words: [], caches: [] });
}
/** 遮住了：卡片收起来，里面只剩「已遮住」。 */
async function covered(page, words) {
  await card(page).waitFor({ state: "hidden" });
  assert.equal(await card(page).textContent(), "已遮住");
  await assertHidden(page, words);
}
/** 点一下显示，读到内容，再遮住。 */
async function read(page) {
  await tap(page).click();
  const text = await card(page).innerText();
  await tap(page).click();
  await covered(page, []);
  return text;
}
/** 发完的那句话不用滚动就看得到，没有被底下的按钮挡住；焦点还在面板里。 */
async function inSight(page, text) {
  const said = page.getByText(text);
  await said.waitFor();
  await page.waitForTimeout(200);
  const { y, height } = await said.boundingBox();
  const end = await page.locator("dialog.room-panel .room-panel-end").boundingBox();
  assert.ok(y >= 0 && y + height <= end.y + 1, `${text}：${y}–${y + height}，底下的按钮在 ${end.y}`);
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest("dialog.notes-room"))), true, "焦点还在面板里");
}
/** 手指按住，移开一点再松开。 */
async function touch(page) {
  await hold(page).scrollIntoViewIfNeeded();
  const { x, y, width, height } = await hold(page).boundingBox();
  const session = await page.context().newCDPSession(page);
  const at = { x: x + width / 2, y: y + height / 2 };
  const send = (type, points) => session.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  await send("touchStart", [at]);
  return { move: () => send("touchMove", [{ x: at.x + 20, y: at.y - 60 }]), end: () => send("touchEnd", []) };
}

await live(MIGRATION, async (origin) => {
  // ------------------------------------------------------------------ 只执行了座位的迁移
  const st = await open(await device({ n: HOST, width: 1280 }));
  await newGame(st, origin, "发身份", ["甲", "乙", "丙", "丁", "戊", "己"], 5); // 最后一位是旅行者
  const names = { 1: "厨师", 2: "共情者", 3: "士兵", 4: "酒鬼", 5: "占卜师", 6: "乞丐" };
  await edit(st, Object.fromEntries(Object.entries(names).map(([seat, trueRole]) => [seat, { trueRole }])));
  await edit(st, { 1: { trueAlignment: "evil", trueAlignmentManual: true }, 2: { storytellerNotes: "是酒鬼" }, 5: { storytellerNotes: "是绮月", trueAlignment: "evil" } });
  await hostButton(st).click();
  const url = await link(st);
  const phoneA = await open(await device({ width: 375 }));
  await phoneA.goto(url);
  await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "甲");
  await seatSays(st, "1 号 · 甲", "匿名认领");
  await st.waitForTimeout(6000);
  assert.deepEqual([count(missing, "notes_room_send"), count(missing, "notes_room_phone")], [1, 1], "每个页面只试一次");
  assert.equal(await button(st, "给大家发身份").isVisible(), false);
  await st.locator('dialog.room-panel [aria-label^="1 号 · 甲，"]').click();
  assert.equal(await seatBox(st).getByRole("button", { name: "发身份" }).isVisible(), false);
  assert.doesNotMatch(await seatBox(st).innerText(), /身份|重发|撤回/);
  await seatBox(st).getByRole("button", { name: "返回多人房间" }).click();
  assert.equal(await phoneA.locator("[data-letter]").isVisible(), false);
  step("只有座位的迁移：没有发身份的入口，别的照常");

  // ------------------------------------------------------------------ 执行迁移后刷新
  await migrate(MIGRATION);
  await st.reload();
  await phoneA.reload();
  await badge(phoneA, "甲");
  const phoneB = await open(await device({ width: 360, dark: true }));
  await phoneB.goto(url);
  await claim(phoneB, "2 号 · 乙");
  const phoneC = await open(await device({ width: 360 }));
  await phoneC.goto(url);
  await claim(phoneC, "6 号 · 己");
  const phoneE = await open(await device({ width: 375, dark: true }));
  await phoneE.goto(url);
  await claim(phoneE, "5 号 · 戊");
  // 没更新的旧手机：只会用原来的接口，认领时只说几号
  const oldPhone = await open(await device({ width: 360 }));
  for (const name of ["notes_room_visit", "notes_room_play", "notes_room_phone", "notes_room_guest"]) await oldPhone.route("**/rpc/" + name, (route) => route.fulfill({ status: 404, json: { code: "PGRST202", message: "missing" } }));
  await oldPhone.goto(url);
  await claim(oldPhone, "4 号 · 丁");
  await badge(oldPhone, "丁");
  // 还没发，每台坐下的手机就都有这一块，一模一样；后面怎么发、怎么看，它都不动
  const plain = new Map();
  for (const page of [phoneA, phoneB, phoneC, phoneE]) {
    await page.locator("[data-letter]").waitFor();
    plain.set(page, await covers(page));
    assert.match(await read(page), /^说书人还没有发过内容。$/);
  }
  assert.equal(new Set([...plain.values()].map(([{ html }]) => html)).size, 1);
  const unmoved = async (page, label) => assert.deepEqual(await covers(page), plain.get(page), label);

  await hostButton(st).click();
  await seatSays(st, "4 号 · 丁", "身份还没发");
  await st.setViewportSize({ width: 360, height: 780 });
  await fits(st);
  await st.locator("dialog .room-seats").evaluate((element) => element.scrollIntoView());
  await shoot(st, "desk-360-light-seats", false);
  await button(st, "给大家发身份").click();
  await row(st, "1 号 · 甲").waitFor();
  await fits(st, ".room-send");
  for (const dark of [false, true]) {
    await st.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    for (const part of [0, 1]) {
      await confirmBox(st).evaluate((element, part) => { element.scrollTop = part * element.scrollHeight; }, part);
      await shoot(st, `desk-360-${dark ? "dark" : "light"}-confirm-${part ? "end" : "top"}`, false);
    }
  }
  await st.emulateMedia({ colorScheme: "light" });
  const text = await confirmBox(st).innerText();
  assert.match(text, /先看这些[\s\S]*4 号 · 丁\s*玩家不该知道自己是这个角色[\s\S]*1 号 · 甲[\s\S]*厨师 镇民\s*认领的时候对不上是哪位玩家[\s\S]*魔典里他的阵营是邪恶[\s\S]*6 号 · 己[\s\S]*会发给这些座位\s*2 号 · 乙[\s\S]*5 号 · 戊/);
  assert.match(await row(st, "5 号 · 戊").innerText(), /^5 号 · 戊 匿名认领\s*占卜师 镇民 · 善良$/, "绮月和普通镇民看不出区别");
  await confirmBox(st).evaluate((element) => { element.scrollTop = 0; });
  for (const shown of [row(st, "4 号 · 丁"), confirmBox(st).getByText("还有 3 个已认领的座位不会发。"), button(st, "确认，发给 2 个座位")]) {
    const { y, height } = await shown.boundingBox();
    assert.ok(y >= 0 && y + height <= 780, "不用滚动就看得到");
  }
  assert.match(text, /请当面给他们看\s*3 号 · 丙/);
  assert.equal(/酒鬼|绮月/.test(text), false, "核对框里也不写真正的角色");
  assert.equal(await row(st, "1 号 · 甲").locator("select").inputValue(), "");
  assert.equal(await row(st, "2 号 · 乙").getByRole("checkbox").isChecked(), true);
  await row(st, "1 号 · 甲").locator("select").selectOption("role");
  await row(st, "6 号 · 己").locator("select").selectOption("evil");
  await confirm(st, "确认，发给 4 个座位");
  await inSight(st, "已发给 4 个座位。已认领但没有发：4 号 · 丁（魔典里要先处理）。还没认领的请当面给他们看：3 号 · 丙。");
  assert.equal(await confirmBox(st).count(), 0);
  await shoot(st, "desk-360-light-result", false);
  const states = [];
  for (const name of ["1 号 · 甲", "2 号 · 乙", "4 号 · 丁", "5 号 · 戊", "6 号 · 己"]) {
    await st.locator(`dialog.room-panel [aria-label^="${name}，"]`).click();
    states.push(await seatBox(st).locator("[data-seat-letter]").innerText());
    await seatBox(st).getByRole("button", { name: "返回多人房间" }).click();
  }
  assert.deepEqual([states.length, new Set(states.filter((state) => state !== "身份还没发")).size], [5, 1], "阵营改过的和别的座位写得一样：" + states);
  assert.equal(/身份已|没收到|还没发/.test(await st.locator("dialog.room-panel .room-seats ul").evaluate((list) => list.outerHTML)), false, "面板上有给玩家扫的二维码，不写谁收到过");
  // 4 号改成以为的角色，加上标记，再发到旧手机
  await edit(st, { 4: { trueRole: "僧侣", storytellerNotes: "是酒鬼" } });
  await seatPress(st, "4 号 · 丁", "发身份");
  assert.match(await row(st, "4 号 · 丁").innerText(), /对不上是哪位玩家/, "旧手机只说几号，要当面核对");
  await row(st, "4 号 · 丁").getByRole("checkbox").check();
  await shoot(st, "desk-360-light-one", false);
  // 网络很慢、最后没发成：连按两次 Esc，浏览器第二次不管页面同不同意就关掉
  let fail;
  const slow = new Promise((resolve) => { fail = resolve; });
  const stall = async (route) => {
    if (!route.request().postData().includes('"send"')) return route.fallback();
    await slow;
    return route.abort();
  };
  await st.route("**/rpc/notes_room_send", stall);
  await confirm(st, "确认，发给 1 个座位");
  await confirmBox(st).getByText("正在发…").waitFor();
  await st.keyboard.press("Escape");
  await st.keyboard.press("Escape");
  await confirmBox(st).waitFor({ state: "detached" });
  await inSight(st, "正在发身份…");
  assert.equal(/僧侣/.test(await st.locator("dialog.notes-room").innerText()), false);
  fail();
  await inSight(st, "没有确认发成，请检查网络后再发一次。");
  await st.unroute("**/rpc/notes_room_send", stall);
  await seatPress(st, "4 号 · 丁", "发身份");
  await row(st, "4 号 · 丁").getByRole("checkbox").check();
  await confirm(st, "确认，发给 1 个座位");
  await seatSays(st, "4 号 · 丁", "手机还没收到");
  await inSight(st, "已发给 1 个座位。");
  step("核对、发送：对不上人的、旅行者先不选，填成酒鬼的拦下，都在最前面；绮月和别人一起发；发送途中关掉也看得到结果");

  // ------------------------------------------------------------------ 手机
  for (const [page, name, seat] of [[phoneA, "厨师", "1 号 · 甲"], [phoneB, "共情者", "2 号 · 乙"], [phoneC, "乞丐", "6 号 · 己"], [phoneE, "占卜师", "5 号 · 戊"]]) {
    await seatSays(st, seat, "身份已发，还没看"); // 手机已经收到了
    await unmoved(page, "送到时手机上什么也不变");
    await assertHidden(page, [name]);
    await fits(page);
  }
  await shoot(phoneA, "phone-375-light-arrived");
  await shoot(phoneB, "phone-360-dark-arrived");

  const finger = await touch(phoneB);
  await says(card(phoneB), "共情者");
  assert.match(await card(phoneB).innerText(), /共情者\s*镇民 · 善良/);
  await finger.move();
  await phoneB.waitForTimeout(700); // 长按
  await says(card(phoneB), "共情者");
  assert.equal(await phoneB.evaluate(() => String(getSelection())), "");
  await shoot(phoneB, "phone-360-dark-held", false);
  await finger.end();
  await covered(phoneB, ["共情者"]);
  await seatSays(st, "2 号 · 乙", "身份已看");
  await unmoved(phoneB, "看过的和没看过的一样");
  await shoot(phoneB, "phone-360-dark-seen");

  await touch(phoneC);
  await says(card(phoneC), "旅行者 · 邪恶");
  await shoot(phoneC, "phone-360-light-traveller", false);
  await phoneC.evaluate(() => window.dispatchEvent(new Event("blur")));
  await covered(phoneC, ["乞丐"]);

  // 键盘按住；点一下显示，焦点到内容上，再点遮住
  await hold(phoneE).focus();
  await phoneE.keyboard.down("Space");
  await says(card(phoneE), "镇民 · 善良");
  await phoneE.keyboard.up("Space");
  await covered(phoneE, ["占卜师"]);
  await tap(phoneE).click();
  await says(card(phoneE), "占卜师");
  assert.equal(await phoneE.evaluate(() => document.activeElement.hasAttribute("data-letter-card")), true);
  await shoot(phoneE, "phone-375-dark-tapped", false);
  await button(phoneE, "遮住").click();
  await covered(phoneE, ["占卜师"]);
  // 切到后台：遮住，忘掉；回来重新取
  await tap(phoneE).click();
  await says(card(phoneE), "占卜师");
  await away(phoneE, true);
  await covered(phoneE, ["占卜师"]);
  await unmoved(phoneE, "切到后台也不变");
  assert.match(await read(phoneE), /^正在重新连接，连上后可以看身份。$/, "内容已经忘掉了");
  await tapBeforeOnline(phoneE, "letter");
  await covered(phoneE, ["占卜师"]);
  await unmoved(phoneE, "点开着等到连上，也不变");
  await tap(phoneE).click();
  await says(card(phoneE), "占卜师");
  await tap(phoneE).click();
  await unmoved(phoneE, "回来以后也不变");
  step("按住显示，松开、失去焦点、切到后台都遮住；键盘和点一下也能看");

  // ------------------------------------------------------------------ 改了再发、撤回
  await shoot(st, "desk-360-light-sent", false);
  await edit(st, { 2: { trueRole: "士兵" } });
  await seatSays(st, "2 号 · 乙", "身份改过，还没重发");
  await button(st, "给大家发身份").click();
  assert.match(await confirmBox(st).innerText(), /士兵[\s\S]*已经发过，没有改动\s*1 号 · 甲[\s\S]*4 号 · 丁[\s\S]*5 号 · 戊[\s\S]*6 号 · 己/);
  await confirm(st, "确认，发给 1 个座位");
  await seatSays(st, "2 号 · 乙", "身份已发，还没看");
  await unmoved(phoneB, "改了再发也不变");
  const again = await touch(phoneB);
  await says(card(phoneB), "士兵");
  assert.match(await card(phoneB).innerText(), /^身份有更新，请再看一次。/);
  await seatSays(st, "2 号 · 乙", "身份已看");
  await seatPress(st, "2 号 · 乙", "撤回");
  await st.getByText("撤回之前他已经看过了").waitFor();
  await shoot(st, "desk-360-light-seat", false);
  await seatBox(st).getByRole("button", { name: "返回多人房间" }).click();
  assert.match(st.dialogs.at(-1), /撤回发给「2 号 · 乙」的身份？[\s\S]*他已经看过，记住的收不回来/);
  await covered(phoneB, ["士兵"]); // 手指还按着
  await again.end();
  await unmoved(phoneB, "撤回以后也不变");
  assert.match(await read(phoneB), /^说书人撤回了发给你的身份，请以他当面说的为准。$/);
  await seatSays(st, "2 号 · 乙", "身份还没发");
  step("改了再发，看着的时候撤回也马上消失");

  // ------------------------------------------------------------------ 换座位、别人坐下
  await chooseMore(phoneA, "换座位");
  await claim(phoneA, "3 号 · 丙");
  await badge(phoneA, "丙");
  await phoneA.waitForTimeout(2500);
  await unmoved(phoneA, "换了座位也不变");
  assert.match(await read(phoneA), /^说书人还没有发过内容。$/);
  const next = await open(await device({ width: 375 }));
  await next.goto(url);
  await claim(next, "1 号 · 甲");
  await badge(next, "甲");
  await next.waitForTimeout(2500);
  assert.match(await read(next), /^说书人还没有发过内容。$/);
  await seatSays(st, "1 号 · 甲", "身份还没发");
  assert.equal(/身份/.test(await oldPhone.locator("body").innerText()), false, "旧手机上什么也没有"); // 问的是原来的接口，那里没有这个功能
  await seatSays(st, "4 号 · 丁", "手机还没收到");
  step("换座位、别人坐下：都看不到以前的");

  // ------------------------------------------------------------------ 遮住笔记
  await button(st, "给大家发身份").click();
  await confirmBox(st).waitFor();
  await st.evaluate(async () => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const { toggleStoryShield } = await import(new URL("./notes/notes-story-shield.js", base).href);
    toggleStoryShield((await import(new URL("./notes-state.js", base).href)).getActiveGame());
  });
  await confirmBox(st).waitFor({ state: "detached" });
  assert.equal(await seatBox(st).count(), 0);
  assert.equal(await button(st, "给大家发身份").isVisible(), false);
  assert.equal(/厨师|共情者|乞丐|占卜师|僧侣|身份/.test(await st.locator("dialog.notes-room").innerText()), false);
  step("开着「隐藏私密信息」：名单、按钮、核对框都收起来");

  const wire = JSON.stringify(requests.filter(({ name }) => name !== "team_lobby"));
  assert.ok(wire.includes("共情者"));
  assert.equal(/酒鬼|绮月|storytellerNotes|trueRole/.test(wire), false, "来回的请求里都没有真正的角色");
});
console.log("Room letters live check passed");

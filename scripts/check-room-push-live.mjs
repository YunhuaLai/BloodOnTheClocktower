// 多人房间通知的多窗口联调：一位说书人和两台「手机」（375 宽浅色、360 宽深色），全程用真页面、内存数据库和本机假的 Realtime
// （只转发数据库里真的发出来的通知）。先走五种还没有这份迁移的数据库，再执行迁移：一变就到、平时很少去问；断线、连接数满、有人乱发、
// 总开关关掉时退回轮询；释放、重新认领以后听的频道跟着换；两个标签页只有一条连接。等候室和公开举手见 check-room-lobby-live.mjs。
// 从仓库根目录运行，先 npm run build。
//   node scripts/check-room-push-live.mjs [存放截图的目录]
import assert from "node:assert/strict";
import { badge, button, chooseMore, claim, device, fits, hostButton, link, live, migrate, missing, newGame, open, openGame, query, relay, says, seatRow, shoot, step, swap } from "./lib/room-live.mjs";
import { asks, lobby, soon, sqlOf, status, sum, table, waiting, watch } from "./lib/room-push-live.mjs";

const OLDER = ["20261224000000_room_seats.sql", "20261225000000_room_letters.sql", "20261226000000_room_notes_tells.sql", "20261227000000_room_votes.sql"];
const LIVE = "20261228000000_room_live.sql";
const HOST = 1;
const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const count = (name) => missing.filter((item) => item === name).length;
const about = (page) => page.locator("dialog [data-about]");
const listens = (page) => relay.topics(page.context());
/** 每台手机现在听着的：房间的和自己的那两个。 */
const linesOf = async (page) => {
  const [topics, ...more] = listens(page);
  assert.equal(more.length, 0, "一个页面只有一条连接");
  return topics;
};

await live(OLDER[0], async (origin) => {
  // ------------------------------------------------------------------ 还没有这份迁移的数据库
  const desk = await device({ n: HOST, width: 1280 });
  const st = watch(await open(desk));
  const gameId = await newGame(st, origin, "旧房间", NAMES);
  await hostButton(st).click();
  let url = await link(st);
  const phoneA = watch(await open(await device({ width: 375 })));
  await phoneA.goto(url);
  await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "1 号");
  for (const file of [null, ...OLDER]) {
    if (file) {
      missing.length = 0;
      await migrate(file);
      await Promise.all([st.reload(), phoneA.reload()]);
      await says(hostButton(st), "同步中");
      if (file === OLDER[0]) await phoneA.locator("[data-pick] select, [data-seat]").first().waitFor();
      if (await phoneA.locator("[data-pick]").isVisible()) await claim(phoneA, "1 号 · 甲");
      await badge(phoneA, "1 号");
      await hostButton(st).click();
    }
    await st.waitForTimeout(2300);
    assert.equal(await status(phoneA).innerText(), "已连接", file);
    assert.deepEqual([await waiting(phoneA).count(), await lobby(st).isVisible(), await table(phoneA).count()], [0, false, 1], file);
    assert.doesNotMatch(await about(st).innerText(), /实时更新/);
    assert.ok(count("notes_room_visit") <= 2 && count("notes_room_live") <= 1, `${file}：每个页面只试一次 ${missing}`);
  }
  assert.equal(relay.opens, 0, "没有迁移就不去连");
  await phoneA.waitForTimeout(100);
  step("五种还没有这份迁移的数据库：照旧轮询，不连实时服务");

  // ------------------------------------------------------------------ 执行迁移，旧房间接着用
  await migrate(LIVE);
  await Promise.all([st.reload(), phoneA.reload()]);
  await says(hostButton(st), "同步中 1/5");
  await says(status(phoneA), "已连接，实时更新");
  assert.equal(await waiting(phoneA).count(), 0, "已有的房间没有等候室");
  await hostButton(st).click();
  await says(about(st), "实时更新已连上");
  assert.equal(await lobby(st).isVisible(), false);
  const ready = Object.values((await query(null, sqlOf("ready:room_live")))[0]);
  assert.deepEqual(ready, [true, true, true, true, true], "确认语句");
  const phoneB = watch(await open(await device({ width: 360, dark: true })));
  await phoneB.goto(url);
  await phoneB.locator("[data-pick] select").waitFor();
  await soon("认领", () => claim(phoneB, "2 号 · 乙"), () => says(seatRow(st, "2 号 · 乙"), "匿名认领"), () => badge(phoneB, "乙"));
  await soon("换座", async () => { await button(st, "收起").click(); await swap(st, 1, 2); }, () => badge(phoneA, /2 号.*甲/), () => badge(phoneB, /1 号.*乙/));
  const [a, b] = [await linesOf(phoneA), await linesOf(phoneB)];
  assert.deepEqual([a.length, b.length, new Set([...a, ...b]).size], [2, 2, 3], "都听房间的，另听自己那一个");
  assert.ok([...a, ...b].every((topic) => /^room-[0-9a-f]{32}$/.test(topic) && !url.replaceAll("-", "").includes(topic.slice(5))));
  const [before, deskBefore] = [asks(phoneA), st.calls.length];
  await st.waitForTimeout(6000);
  assert.ok(asks(phoneA) - before <= 1, `没有变化时手机不再两秒一问：${asks(phoneA) - before}`);
  assert.ok(st.calls.length - deskBefore <= 4, `说书人也是：${st.calls.slice(deskBefore)}`);
  step(`执行迁移：旧房间接着用，一变就到，平时很少去问（${st.calls.length - deskBefore} 次 / 6 秒）`);

  // ------------------------------------------------------------------ 释放、重新认领：听的频道跟着换
  await hostButton(st).click();
  const [own] = b.filter((topic) => !a.includes(topic));
  await soon("释放", () => seatRow(st, "1 号 · 乙").getByRole("button", { name: /释放/ }).click(), () => says(phoneB.locator("body"), "说书人已把你移出座位"));
  await phoneB.waitForTimeout(300);
  assert.deepEqual([(await linesOf(phoneB)).length, (await linesOf(phoneB)).includes(own)], [1, false]);
  await soon("重新认领", () => claim(phoneB, "3 号 · 丙"), () => says(seatRow(st, "3 号 · 丙"), "匿名认领"));
  await phoneB.waitForTimeout(300);
  assert.deepEqual([(await linesOf(phoneB)).length, (await linesOf(phoneB)).includes(own)], [2, false], "新的一次认领，新的频道");
  relay.sent.length = 0;
  await soon("释放以后", () => swap2(st), () => badge(phoneA, /1 号.*甲/));
  assert.equal(relay.sent.includes(own), false, "旧频道再也不响");
  step("释放、重新认领：旧频道不听也不响");

  // ------------------------------------------------------------------ 断线、连接数满、乱发、总开关
  relay.isDown = (context) => context === phoneA.context();
  await relay.cut(phoneA.context());
  await phoneA.waitForFunction(() => [...document.querySelectorAll("p")].some((p) => p.textContent === "已连接"));
  const polled = asks(phoneA);
  await button(st, "停止认领").click();
  await says(phoneB.locator("body"), "丙");
  await phoneA.waitForTimeout(4500);
  assert.ok(asks(phoneA) - polled >= 2, "断了就照旧隔两秒看一次");
  await button(st, "重新开放认领").click();
  relay.isDown = () => false;
  await says(status(phoneA), "已连接，实时更新");
  step("断线：退回轮询，恢复以后自己接回来");

  const flood = asks(phoneA);
  const [room] = (await linesOf(phoneA)).filter((topic) => b.includes(topic));
  for (let index = 0; index < 100; index += 1) {
    relay.fake(room);
    await phoneA.waitForTimeout(25);
  }
  const looked = asks(phoneA) - flood;
  assert.ok(looked >= 1 && looked <= 7, `有人乱发一百次，只多看了 ${looked} 次`);
  assert.equal(await badge(phoneA, /1 号.*甲/), undefined);
  step(`有人往频道里乱发一百次：手机只多看 ${looked} 次`);

  relay.isFull = true;
  await relay.cut();
  await says(about(st), "实时更新没有连上，改为每隔几秒看一次");
  await chooseMore(phoneB, "退出座位");
  await says(seatRow(st, "3 号 · 丙"), "未认领");
  await claim(phoneB, "3 号 · 丙");
  await says(seatRow(st, "3 号 · 丙"), "匿名认领");
  await fits(st);
  await shoot(st, "desk-1280-no-push", false);
  relay.isFull = false;
  await says(about(st), "实时更新已连上");
  step("连接数满了、不让加入：两端都照常");

  await query(null, sqlOf("push:off"));
  await Promise.all([st.reload(), phoneA.reload(), phoneB.reload()]);
  await says(hostButton(st), "同步中 2/5");
  await Promise.all([phoneA, phoneB].map((page) => badge(page, "号")));
  await st.waitForTimeout(500);
  assert.equal(relay.sockets.size, 0, "总开关关掉以后谁也不连");
  relay.sent.length = 0;
  await swap(st, 1, 2);
  await badge(phoneA, /2 号.*甲/);
  assert.deepEqual(relay.sent, []);
  await query(null, sqlOf("push:on"));
  await Promise.all([st.reload(), phoneA.reload(), phoneB.reload()]);
  await Promise.all([phoneA, phoneB].map((page) => says(status(page), "已连接，实时更新")));
  step("总开关关掉、再打开");

  // ------------------------------------------------------------------ 两个标签页：只有正在发的那个听着
  const second = watch(await open(desk));
  await openGame(second, origin, gameId);
  await says(hostButton(second), "同步中");
  await says(hostButton(st), "在另一个页面同步");
  await st.waitForTimeout(500);
  assert.equal(relay.topics(desk).length, 1, "两个标签页，只有一条连接");
  await second.close();
  await says(hostButton(st), "同步中");
  await st.waitForTimeout(1500);
  assert.equal(relay.topics(desk).length, 1, "接回来以后自己听");
  step("两个标签页：只有正在发的那个听着");
  sum();
}, LIVE);
console.log("Room push live check passed");

/** 甲乙换回来：1 号现在没有人认领。 */
async function swap2(st) {
  await button(st, "收起").click();
  await swap(st, 1, 2);
  await hostButton(st).click();
}

// 等候室、公开举手和小队详情的多窗口联调：一位说书人和几台「手机」（360 / 375 宽，浅色和深色），全程用真页面、内存数据库和本机假的
// Realtime，全部迁移都执行了。新开的临时局先等人、没到齐也能开始、忘了点就天亮自己开始；举手默认只有说书人看得到，打开以后大家都
// 看得到，误点入夜再撤销两端一致；小队详情里谁进了房间。通知本身见 check-room-push-live.mjs。从仓库根目录运行，先 npm run build。
//   node scripts/check-room-lobby-live.mjs [存放截图的目录]
import assert from "node:assert/strict";
import { badge, button, claim, device, fits, hostButton, link, live, newGame, open, query, relay, says, shoot, step } from "./lib/room-live.mjs";
import { asks, lobby, soon, sum, table, toPhase, waiting, watch } from "./lib/room-push-live.mjs";

const HOST = 1, MEMBERS = [11, 12, 13, 14, 15];
const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const panel = (page) => page.locator('[data-room-votes="panel"]');
const act = (page, action) => page.locator(`[data-notes-action="votes-${action}"]`);
const hand = (page) => page.locator("[data-votes-hand]");
const note = (page) => page.locator("[data-votes-note]");
const settled = (page) => page.waitForTimeout(450); // 刚换过画面，连点不算
const topicsOf = (page) => relay.topics(page.context())[0];

await live("3", async (origin) => {
  // ------------------------------------------------------------------ 等候室
  const st = watch(await open(await device({ n: HOST, width: 1280 })));
  await newGame(st, origin, "新开的局", NAMES);
  await hostButton(st).click();
  const url = await link(st);
  await says(lobby(st).locator("h3"), "已到 0/5，还差 1 号、2 号、3 号、4 号、5 号");
  const [phoneA, phoneB] = [watch(await open(await device({ width: 375 }))), watch(await open(await device({ width: 360, dark: true })))];
  const phones = [phoneA, phoneB, watch(await open(await device({ width: 360 }))), watch(await open(await device({ width: 375, dark: true })))];
  await Promise.all(phones.map((page) => page.goto(url)));
  await Promise.all(phones.map((page) => waiting(page).waitFor()));
  assert.equal(await table(phoneA).count(), 0, "等候时没有圆桌");
  await shoot(phoneB, "phone-360-dark-lobby-pick");
  await soon("到了一位", () => claim(phoneA, "1 号 · 甲"), () => says(lobby(st).locator("h3"), "已到 1/5，还差 2 号"), () => says(phoneB.locator(".room-lobby li").first(), "已到"));
  for (const [index, name] of ["2 号 · 乙", "3 号 · 丙", "4 号 · 丁"].entries()) await claim(phones[index + 1], name);
  await says(lobby(st).locator("h3"), "已到 4/5，还差 5 号");
  for (const page of phones) {
    await says(page.locator(".room-lobby"), "已到 4 名");
    await fits(page);
  }
  await shoot(phoneA, "phone-375-light-lobby");
  await shoot(phoneB, "phone-360-dark-lobby");
  await shoot(st, "desk-1280-lobby", false);
  await st.setViewportSize({ width: 360, height: 780 });
  await fits(st);
  await shoot(st, "desk-360-light-lobby", false);
  // 说书人刷新，等候室还在
  await st.reload();
  await says(hostButton(st), "同步中 4/5");
  await hostButton(st).click();
  await says(lobby(st).locator("h3"), "已到 4/5");
  await st.emulateMedia({ colorScheme: "dark" });
  await shoot(st, "desk-360-dark-lobby", false);
  await st.emulateMedia({ colorScheme: "light" });
  await soon("开始", () => button(st, "开始对局").click(), ...phones.map((page) => () => table(page).waitFor()));
  assert.match(st.dialogs.at(-1), /^5 号 还没有认领座位。现在开始吗/);
  await lobby(st).waitFor({ state: "hidden" });
  await Promise.all(phones.map(async (page) => assert.equal(await waiting(page).count(), 0)));
  step("等候室：谁到了、刷新后还在、没到齐也能开始");

  // ------------------------------------------------------------------ 公开举手
  await button(st, "收起").click();
  await toPhase(st, "day", 1);
  await st.locator('.notes-tab[data-tab="timeline"]').first().click();
  await says(panel(st), "手机举手：只有你看得到");
  await fits(st, "[data-room-votes]");
  await shoot(st, "desk-360-light-hands-private", false);
  /** 说书人记一条提名，开始手机举手。 */
  const begin = async (from, to) => {
    await settled(st);
    await st.locator('.notes-day-record-panel [data-notes-action="add-nomination"]').last().click();
    await st.locator('[data-nomination-field="nominatorSeat"]').last().selectOption(String(from));
    await st.locator('[data-nomination-field="nomineeSeat"]').last().selectOption(String(to));
    await settled(st);
    await act(st, "start").last().click();
    await says(panel(st), "正在举手");
  };
  await begin(1, 5);
  await Promise.all(phones.map((page) => says(note(page), "你没有举手。只有说书人看得到谁举了手。")));
  assert.equal(await act(st, "public").count(), 0, "举手的中途不能改");
  await phoneB.waitForTimeout(1000); // 提名本身的变化先看完
  relay.sent.length = 0;
  const quiet = asks(phoneB);
  await settled(phoneA);
  await hand(phoneA).click();
  await says(note(phoneA), "你举着手");
  await says(panel(st), "1 票");
  await phoneB.waitForTimeout(1500);
  assert.equal(asks(phoneB), quiet, "别人的手机不知道有人举了手");
  assert.deepEqual([relay.sent.includes(topicsOf(phoneB).find((topic) => topicsOf(phoneA).includes(topic))), await phoneB.locator(".is-up").count()], [false, 0]);
  await settled(st);
  await act(st, "cancel").click();
  await act(st, "public").waitFor();
  await settled(st);
  await act(st, "public").click();
  await says(panel(st), "手机举手：大家都看得到");
  await fits(st, "[data-room-votes]");
  await shoot(st, "desk-360-light-hands-public", false);
  // 执行迁移之前就打开着、一直没刷新的手机：第一次问新函数得到 404，这一页从此只用原来的
  const stale = await open(await device({ width: 360 }));
  await stale.route(/notes_room_visit/, (route) => route.fulfill({ status: 404, json: { code: "PGRST202", message: "Could not find the function" } }));
  await stale.goto(url);
  await claim(stale, "5 号 · 戊");
  await stale.unroute(/notes_room_visit/);
  await begin(2, 5);
  await Promise.all(phones.map((page) => says(note(page), "你没有举手。大家都看得到谁举了手，现在还没有人。")));
  await says(note(stale), "你没有举手。");
  assert.equal(await note(stale).innerText(), "你没有举手。", "它不知道大家看不看得到，就两句都不写");
  await stale.context().close();
  await settled(phoneA);
  await soon("公开举手", () => hand(phoneA).click(), ...phones.map((page) => () => says(table(page), "手机举手 1 人")));
  await settled(phoneB);
  await soon("第二只手", () => hand(phoneB).click(), ...phones.map((page) => () => says(table(page), "手机举手 2 人")));
  assert.deepEqual(await Promise.all(phones.map((page) => page.locator(".public-board .is-up").count())), [2, 2, 2, 2]);
  for (const page of phones) await fits(page, ".room-ballot");
  await shoot(phoneA, "phone-375-light-hands");
  await shoot(phoneB, "phone-360-dark-hands");
  await settled(phoneB);
  await soon("放下", () => hand(phoneB).click(), () => says(table(phones[2]), "手机举手 1 人"));
  // 误点入夜：举手自动取消，手机上收起来；撤销回来两端都没有这一次，也还是大家都看得到
  await soon("入夜", () => toPhase(st, "night", 2), ...phones.map((page) => () => says(table(page), "第 2 夜")));
  await toPhase(st, "day", 1);
  await Promise.all(phones.map((page) => says(table(page), "第 1 天")));
  await st.waitForTimeout(1500);
  for (const page of phones) assert.deepEqual([await page.locator(".public-board .is-up").count(), await hand(page).isVisible()], [0, false]);
  assert.doesNotMatch(await panel(st).innerText(), /正在举手/);
  await says(panel(st), "手机举手：大家都看得到");
  await begin(3, 5);
  await hand(phones[3]).waitFor(); // 按钮刚冒出来时按的不算
  await settled(phones[3]);
  await soon("再来一次", () => hand(phones[3]).click(), ...phones.map((page) => () => says(table(page), "手机举手 1 人")));
  step("举手：默认只有说书人看得到，打开以后大家都看得到");

  // 进到第 1 天自己结束等候室
  await newGame(st, origin, "忘了点开始", NAMES);
  await hostButton(st).click();
  const late = await link(st);
  await phoneA.goto(late);
  await waiting(phoneA).waitFor();
  await button(st, "收起").click();
  await soon("天亮", () => toPhase(st, "day", 1), () => table(phoneA).waitFor());
  await toPhase(st, "night", 1);
  await says(table(phoneA), "第 1 夜");
  assert.equal(await waiting(phoneA).count(), 0);
  step("忘了点开始：天亮就结束，撤销回第 1 夜也不回来");

  // ------------------------------------------------------------------ 小队详情：谁进了房间
  const team = async (n, op, target, payload = {}) => (await query(n, "select public.team_lobby($1,$2,$3) as value", [op, target, payload]))[0].value;
  const activity = { nickname: "说书人", kind: "host", mode: "线下", title: "小队局", area: "静安", details: "", fee: "", script: "s001", intro: "",
    starts: new Date(Date.now() + 3600000).toISOString(), ends: new Date(Date.now() + 86400000).toISOString(), minimum: 5, goal: 5, capacity: 5 };
  const created = await team(HOST, "create", null, activity);
  for (const n of MEMBERS) assert.ok((await team(n, "join", created.id, { kind: "player", nickname: "队员" + n })).id);
  await st.setViewportSize({ width: 1280, height: 780 });
  await st.goto(`${origin}/teams?id=${created.id}`);
  await button(st, "一键开局").click();
  await st.waitForURL("**/notes");
  const teamUrl = await link(st);
  assert.equal(await lobby(st).isVisible(), false, "小队局的等候室就是小队详情");
  const detail = watch(await open(await device({ n: HOST, width: 360 })));
  await detail.goto(`${origin}/teams?id=${created.id}`);
  const arrived = detail.locator("[data-arrivals]");
  await says(arrived, "已进房间 0/5，还没进：1 号 · 队员11、2 号 · 队员12");
  await detail.getByText("结束并发布复盘").click();
  await detail.locator("textarea[name=recap]").fill("写到一半的复盘");
  const member = watch(await open(await device({ n: MEMBERS[0], width: 375, dark: true })));
  await soon("队员进来", () => member.goto(teamUrl), () => says(arrived, "已进房间 1/5，还没进：2 号 · 队员12"));
  await badge(member, /1 号.*队员11/);
  assert.equal(await waiting(member).count(), 0);
  assert.equal(await detail.locator("textarea[name=recap]").inputValue(), "写到一半的复盘");
  await fits(detail, ".teams [data-arrivals]");
  await shoot(detail, "phone-360-light-team");
  step("小队详情：队员一进来就变，填到一半的内容还在");

  sum();
});
console.log("Room lobby live check passed");

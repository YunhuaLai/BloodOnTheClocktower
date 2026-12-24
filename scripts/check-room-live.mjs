// 多人房间的多窗口联调：一位说书人（电脑）和几台「手机」（360 / 375 宽，浅色和深色），全程用真页面和内存数据库。
// 先在没有 room_seats 迁移的数据库上开房、认领，再执行迁移、刷新，接着走换座、释放、停止认领、换到别的座位、退出、
// 回到上次的房间、两个标签页、小队自动入座、关房。依赖见 docs/teams.md；从仓库根目录运行，先 npm run build。
//   node scripts/check-room-live.mjs [存放截图的目录]
// 发往 Supabase 的请求在离开浏览器之前全部接住，不会连到线上。
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const { chromium } = require("playwright-core");
const { server } = createRequire(import.meta.url)("../backend/server.js");
const MIGRATION = "20261224000000_room_seats.sql";
const SHOTS = process.argv[2];
const user = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const HOST = 1, MEMBERS = [11, 12, 13, 14, 15]; // 20 以上是匿名身份

const db = new PGlite();
let browser, migrated = false, guests = 20;
const missing = []; // 对新函数的请求，在它还不存在的时候
const errors = [];
let queue = Promise.resolve(); // 一个连接：换身份和执行要排在一起
function query(n, sql, args = []) {
  const job = queue.then(async () => {
    await db.exec(n === null ? "reset role" : `reset role; set role ${n ? "authenticated" : "anon"}; set app.uid='${n ? user(n) : ""}'; set app.guest='${n >= 20}';`);
    return (await db.query(sql, args.map((arg) => (arg && typeof arg === "object" ? JSON.stringify(arg) : arg)))).rows;
  });
  queue = job.catch(() => {});
  return job;
}

const RPC = {
  notes_room: ["action", "invitation", "snapshot", "chosen", "message"],
  notes_room_host: ["action", "invitation", "payload"],
  notes_room_guest: ["action", "invitation", "payload"],
  team_lobby: ["op", "target", "payload"],
};
async function supabase(route) {
  const request = route.request();
  const name = new URL(request.url()).pathname.split("/").at(-1);
  if (request.url().includes("/auth/v1/signup")) {
    guests += 1;
    return route.fulfill({ json: { access_token: "user-" + guests, refresh_token: "r-" + guests, expires_in: 3600, user: { id: user(guests), is_anonymous: true } } });
  }
  if (!RPC[name]) return route.fulfill({ json: [] });
  if (!migrated && /_(host|guest)$/.test(name)) {
    missing.push(name);
    return route.fulfill({ status: 404, json: { code: "PGRST202", message: "Could not find the function" } });
  }
  const n = Number(/user-(\d+)/.exec(request.headers().authorization || "")?.[1] || 0);
  const body = request.postDataJSON();
  try {
    const args = RPC[name].map((key) => body[key] ?? null);
    const [row] = await query(n, `select public.${name}(${args.map((_, index) => "$" + (index + 1)).join(",")}) as value`, args);
    return await route.fulfill({ json: row.value });
  } catch (error) {
    return route.fulfill({ status: error.code === "23505" ? 409 : 400, json: { code: error.code, message: error.message } }).catch(() => {});
  }
}

async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.dialogs = [];
  page.on("dialog", (dialog) => { page.dialogs.push(dialog.message()); return dialog.accept(); });
  return page;
}
async function device({ n = 0, width = 375, dark = false } = {}) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width, height: 780 }, colorScheme: dark ? "dark" : "light", hasTouch: width < 500, permissions: ["clipboard-read", "clipboard-write"] });
  await context.route("https://**/*", supabase);
  await context.routeWebSocket("wss://**/*", () => {});
  if (n) {
    await context.addInitScript((session) => {
      if (!localStorage.getItem("botc-notes-cloud-session-v3")) localStorage.setItem("botc-notes-cloud-session-v3", JSON.stringify({ session }));
    }, { access_token: "user-" + n, refresh_token: "r-" + n, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user(n), email: "test@example.com" } });
  }
  return context;
}

let shots = 0;
async function shoot(page, name, full = true) {
  if (!SHOTS) return;
  shots += 1;
  await page.screenshot({ path: path.join(SHOTS, `${String(shots).padStart(2, "0")}-${name}.png`), fullPage: full });
}
// 窄屏不横向溢出，看得见的按钮和下拉框都够大。
async function fits(page, scope = ".notes-room") {
  const problems = await page.evaluate((selector) => {
    const found = document.documentElement.scrollWidth > innerWidth ? ["horizontal overflow " + document.documentElement.scrollWidth] : [];
    for (const element of document.querySelectorAll(`${selector} :is(button, select, a.primary-link, a.secondary-link)`)) {
      const { width, height } = element.getBoundingClientRect();
      if (height && (height < 43.5 || width < 43.5)) found.push(`${element.textContent.trim().slice(0, 12)} ${Math.round(width)}x${Math.round(height)}`);
    }
    return found;
  }, scope);
  assert.deepEqual(problems, []);
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const hostButton = (page) => page.locator('[data-notes-action="host-room"]');
const says = (locator, text) => locator.filter({ hasText: text }).first().waitFor();
const badge = (page, text) => says(page.locator("[data-seat]:visible"), text);
const memo = (page) => page.locator("textarea");
const seatRow = (page, name) => page.locator("dialog .room-seats li").filter({ hasText: name });
async function claim(page, option) {
  await page.locator("[data-pick] select").selectOption({ label: option });
  await page.locator("[data-claim]").click();
}
async function swap(page, a, b) {
  await page.evaluate(() => { document.querySelector(".notes-swap").closest("details").open = true; });
  const selects = page.locator(".notes-swap select");
  await selects.nth(0).selectOption(String(a));
  await selects.nth(1).selectOption(String(b));
  await button(page, "交换座位").click();
}
// 说书人在本机新建一局（不走开局表单，那里另有测试）。
async function newGame(page, origin, title, names) {
  await page.goto(origin + "/notes");
  await page.getByText("创建对局").first().waitFor();
  const id = await page.evaluate(async ([title, names]) => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const notes = await import(new URL("./notes-state.js", base).href);
    const { state } = await import(new URL("./state.js", base).href);
    const game = notes.createGameFromSetup({ title, scriptMode: "free", mode: "storyteller", playerCount: Math.min(names.length, 15) });
    while (game.players.length < names.length) game.players.push(notes.createDefaultPlayer(game.players.length + 1, { isTraveller: true }));
    game.players.forEach((player, index) => { player.name = names[index]; });
    state.notes.games.unshift(game);
    notes.saveNotesState({ immediate: true });
    return game.id;
  }, [title, names]);
  await openGame(page, origin, id);
  return id;
}
async function openGame(page, origin, id) {
  await page.goto(`${origin}/notes?game=${encodeURIComponent(id)}&room=1`);
  await hostButton(page).waitFor();
}
const link = async (page) => {
  await page.waitForFunction(() => document.querySelector("dialog.notes-room input")?.value.includes("#room-"));
  return page.locator("dialog.notes-room input").first().inputValue();
};
const step = (text) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${text}`);
const started = Date.now();

try {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 60) i;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true) = 'true') $$;
    grant usage on schema auth to anon, authenticated;
    create schema realtime;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ select $$;`);
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (!file.includes("purge") && file < MIGRATION) await db.exec(fs.readFileSync("supabase/migrations/" + file, "utf8"));
  }
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });

  // ------------------------------------------------------------------ 数据库还没执行迁移
  const desk = await device({ n: HOST, width: 1280 });
  const st = await open(desk);
  const gameId = await newGame(st, origin, "周五局", ["甲", "乙", "丙", "丁", "戊"]);
  await hostButton(st).click();
  const url = await link(st);
  await says(st.locator("dialog p"), "正在同步公共圆桌");
  assert.equal(await st.locator("[data-seats]").isVisible(), false);
  const phoneA = await open(await device({ width: 375 }));
  await phoneA.goto(url);
  await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "1 号");
  assert.equal(await button(phoneA, "退出座位").isVisible(), false);
  await memo(phoneA).fill("甲说他是厨师");
  await button(phoneA, "保存私人笔记").click();
  await phoneA.getByText("已保存").waitFor();
  await st.waitForTimeout(2500);
  assert.deepEqual([...missing].sort(), ["notes_room_guest", "notes_room_host"], "新函数每个页面只试一次");
  step("旧数据库：开房、认领、存笔记照旧");

  // ------------------------------------------------------------------ 执行迁移后刷新
  await query(null, "select 1");
  await db.exec("reset role");
  await db.exec(fs.readFileSync("supabase/migrations/" + MIGRATION, "utf8"));
  migrated = true;
  await st.reload(); // 仍停在这一局
  await says(hostButton(st), "同步中 1/5");
  assert.equal(await st.locator("dialog.notes-room").count(), 0, "自动续上不弹窗");
  await phoneA.reload();
  await badge(phoneA, "甲");
  assert.equal(await memo(phoneA).inputValue(), "甲说他是厨师");
  await button(phoneA, "退出座位").waitFor();
  await fits(phoneA);
  await shoot(phoneA, "phone-375-light-seated");
  step("执行迁移、刷新：自动续上，座位和笔记都在");

  const dark = await device({ width: 360, dark: true });
  const phoneB = await open(dark);
  await phoneB.goto(url);
  await phoneB.locator("[data-pick] select").waitFor();
  assert.deepEqual(await phoneB.locator("[data-pick] option").allTextContents(), ["选择你的座位", "2 号 · 乙", "3 号 · 丙", "4 号 · 丁", "5 号 · 戊"]);
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-pick");
  await claim(phoneB, "2 号 · 乙");
  await badge(phoneB, "乙");
  await memo(phoneB).fill("乙的笔记，还没保存");

  // 两个已认领的座位互换
  await swap(st, 1, 2);
  await badge(phoneA, /2 号.*甲/);
  await badge(phoneB, /1 号.*乙/);
  await phoneA.getByText("你现在是「2 号 · 甲」").waitFor();
  assert.equal(await memo(phoneB).inputValue(), "乙的笔记，还没保存");
  await shoot(phoneA, "phone-375-light-swapped");
  await shoot(phoneB, "phone-360-dark-swapped");
  step("互换两个已认领的座位：手机跟着变");

  await hostButton(st).click();
  await seatRow(st, "2 号 · 甲").getByText("匿名认领").waitFor();
  await seatRow(st, "3 号 · 丙").getByText("未认领").waitFor();
  await fits(st);
  await shoot(st, "desk-1280-light-panel", false);
  await st.setViewportSize({ width: 360, height: 780 });
  await fits(st);
  await shoot(st, "desk-360-light-panel", false);
  await st.locator("dialog .room-seats").evaluate((element) => element.scrollIntoView());
  await shoot(st, "desk-360-light-seats", false);
  await st.emulateMedia({ colorScheme: "dark" });
  await shoot(st, "desk-360-dark-seats", false);
  await st.emulateMedia({ colorScheme: "light" });
  await st.setViewportSize({ width: 1280, height: 780 });

  // 停止认领、释放、重新开放
  await button(st, "停止认领").click();
  await button(st, "重新开放认领").waitFor();
  await seatRow(st, "1 号 · 乙").getByRole("button").click();
  await seatRow(st, "1 号 · 乙").getByText("未认领").waitFor();
  assert.match(st.dialogs.at(-1), /释放「1 号 · 乙」/);
  await phoneB.getByText("说书人已把你移出座位").waitFor();
  await phoneB.getByText("说书人已停止认领座位").waitFor();
  assert.equal(await memo(phoneB).inputValue(), "乙的笔记，还没保存");
  await button(phoneB, "复制笔记").click();
  await phoneB.getByText("笔记已复制").waitFor();
  assert.equal(await phoneB.locator("[data-pick]").isVisible(), false);
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-released");
  await button(st, "重新开放认领").click();
  await claim(phoneB, "3 号 · 丙");
  await badge(phoneB, "丙");
  await phoneB.getByText("有未保存的更改").waitFor();
  await button(phoneB, "保存私人笔记").click();
  await phoneB.getByText("已保存").waitFor();
  step("停止认领、释放、重新开放、重新认领");

  // 自己换座、退出，再从加入页回来
  await button(phoneB, "换座位").click();
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-switch");
  await claim(phoneB, "4 号 · 丁");
  await badge(phoneB, "丁");
  await memo(phoneB).fill("丁的笔记，直接退出");
  await button(phoneB, "退出座位").click();
  await phoneB.getByText("你已退出座位").waitFor();
  await phoneB.goto(origin + "/board");
  await phoneB.locator("[data-last-room]").waitFor();
  assert.equal(await phoneB.title(), "加入房间 · 血染钟楼对局房间");
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-join");
  await button(phoneB, "回到上次的房间").click();
  await phoneB.locator("[data-pick] select").waitFor();
  assert.equal(await memo(phoneB).inputValue(), "丁的笔记，直接退出");
  await claim(phoneB, "1 号 · 乙");
  await badge(phoneB, /1 号.*乙/);
  step("换座、退出、回到上次的房间");

  // 去百科再回来
  await button(st, "收起").click();
  await st.evaluate(() => document.querySelector('nav a[href="/roles"]').click()); // 对局页里收着的导航
  await st.waitForURL("**/roles");
  await st.waitForTimeout(2500);
  await st.goBack();
  await says(hostButton(st), "同步中 2/5");
  step("看完百科回来，自动续上");

  // 同一局两个标签页：后打开的接手，关掉它，先前的自己接回来，之后的换座照样发出去
  const visitor = await open(desk);
  await openGame(visitor, origin, gameId);
  await says(hostButton(visitor), "同步中 2/5");
  await says(hostButton(st), "在另一个页面同步");
  await visitor.close();
  await says(hostButton(st), "同步中 2/5");
  await swap(st, 2, 3);
  await badge(phoneA, /3 号.*甲/);
  await swap(st, 2, 3);
  await badge(phoneA, /2 号.*甲/);
  step("后打开的标签页关掉：先前的接回来");

  // 后打开的改过笔记：先前的旧内容盖不掉新的
  const second = await open(desk);
  await openGame(second, origin, gameId);
  await says(hostButton(second), "同步中 2/5");
  await swap(second, 2, 5);
  await badge(phoneA, /5 号.*甲/);
  await st.bringToFront();
  await says(hostButton(st), /在另一个页面同步|未同步，请刷新/);
  await st.waitForTimeout(2500);
  await badge(phoneA, /5 号.*甲/);
  await hostButton(st).click();
  await shoot(st, "desk-1280-other-tab", false);
  await second.close();
  await st.reload();
  await says(hostButton(st), "同步中 2/5");
  await badge(phoneA, /5 号.*甲/);
  step("两个标签页：只有一个在发");

  // ------------------------------------------------------------------ 小队自动入座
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
  await seatRow(st, "1 号 · 队员11").waitFor();
  await button(st, "收起").click();
  await swap(st, 1, 2); // 队员 11、12 还没打开过
  const member = await open(await device({ n: MEMBERS[0], width: 375, dark: true }));
  await st.waitForTimeout(2500);
  await member.goto(teamUrl);
  await badge(member, /2 号.*队员11/);
  await fits(member);
  await shoot(member, "phone-375-dark-team");
  const stranger = await open(await device({ width: 360 }));
  await stranger.goto(teamUrl);
  await claim(stranger, "3 号 · 队员13");
  await badge(stranger, "队员13");
  const third = await open(await device({ n: MEMBERS[2], width: 360 }));
  await third.goto(teamUrl);
  await third.getByText("已经被别人认领了").waitFor();
  await fits(third);
  await shoot(third, "phone-360-light-taken");
  await hostButton(st).click();
  await seatRow(st, "2 号 · 队员11").getByText("小队成员本人").waitFor();
  await seatRow(st, "3 号 · 队员13").getByRole("button").click();
  await badge(third, /3 号.*队员13/);
  await stranger.getByText("说书人已把你移出座位").waitFor();
  assert.equal(await member.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("board-guest:"))), false);
  step("小队成员自动入座；被占的释放后自动坐回");

  // 队员在另一个标签页退出登录：座位还在，登录回来就恢复
  const login = await member.evaluate(() => localStorage.getItem("botc-notes-cloud-session-v3"));
  await member.evaluate(() => localStorage.setItem("botc-notes-cloud-session-v3", '{"session":null}'));
  await member.getByText("账号已退出登录").waitFor();
  assert.equal(await member.locator("[data-pick]").isVisible(), false);
  await member.getByRole("link", { name: "去登录" }).waitFor();
  await fits(member);
  await shoot(member, "phone-375-dark-signed-out");
  await member.reload();
  await member.getByText("账号已退出登录").waitFor();
  await member.getByRole("link", { name: "去登录" }).click();
  await member.waitForURL("**/profile");
  await member.evaluate((session) => localStorage.setItem("botc-notes-cloud-session-v3", session), login);
  await member.goto(origin + "/board");
  await member.locator("[data-last-room]").getByText(/2 号.*队员11/).waitFor();
  await button(member, "回到上次的房间").click();
  await badge(member, /2 号.*队员11/);
  step("队员退出登录又登录回来：座位还在");

  // ------------------------------------------------------------------ 关房
  await button(st, "关闭房间").click();
  await member.getByText("房间不存在或已关闭").waitFor();
  await fits(member);
  await shoot(member, "phone-375-dark-closed");
  await member.getByRole("link", { name: "重新输入邀请码" }).click();
  await member.getByRole("heading", { name: "加入房间" }).waitFor();
  assert.equal(await member.locator("[data-last-room]").count(), 0);

  // ------------------------------------------------------------------ 20 个座位的面板
  await newGame(st, origin, "大局", Array.from({ length: 20 }, (_, index) => "玩家" + (index + 1)));
  await st.setViewportSize({ width: 360, height: 640 });
  await hostButton(st).click();
  await seatRow(st, "20 号 · 玩家20").waitFor();
  for (const [name, part] of [["top", 0], ["middle", 0.5], ["end", 1]]) {
    const { bar, panel, hit, below } = await st.evaluate((part) => {
      const dialog = document.querySelector("dialog.notes-room");
      dialog.scrollTop = part * (dialog.scrollHeight - dialog.clientHeight);
      const [bar, panel] = [dialog.querySelector("[data-hide-room]"), dialog].map((element) => element.getBoundingClientRect().toJSON());
      const at = (y) => document.elementFromPoint(bar.x + bar.width / 2, y)?.textContent;
      return { bar, panel, hit: at(bar.y + bar.height / 2), below: at(panel.bottom - 8) };
    }, part);
    assert.ok(bar.top >= panel.top && bar.bottom <= panel.bottom && bar.height >= 44 && hit === "收起" && below === "收起",
      `收起 at the ${name}: ${JSON.stringify({ bar, panel, hit, below })}`);
    await shoot(st, `desk-360-light-20-${name}`, false);
  }
  await st.emulateMedia({ colorScheme: "dark" });
  await shoot(st, "desk-360-dark-20", false);
  await button(st, "收起").click();
  step("20 个座位：「收起」一直够得着");
  assert.deepEqual(errors, []);
  step("没有页面报错");
  console.log("Room live check passed");
} catch (error) {
  if (SHOTS) for (const [index, page] of (browser?.contexts() || []).flatMap((context) => context.pages()).entries()) {
    await page.screenshot({ path: path.join(SHOTS, `failed-${index}.png`) }).catch(() => {});
  }
  if (errors.length) console.log("page errors:", errors);
  throw error;
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  await queue;
  await db.close();
}

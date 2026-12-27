// 多人房间联调用的一套东西：内存数据库、本地服务器、Edge，以及说书人和手机页面上常用的操作。
// 用它的是 scripts/check-room-live.mjs、check-room-letters-live.mjs、check-room-tells-live.mjs、check-room-votes-live.mjs 和
// check-room-push-live.mjs；依赖见 docs/teams.md，先 npm run build。命令行第一个参数是存放截图的目录，不带就不截图。
// 发往 Supabase 的请求和实时连接在离开浏览器之前全部接住，不会连到线上。
// 环境变量 ROOM_LIVE=1：脚本自己执行完最后一份迁移以后，把更新的几份也执行上。同样的操作在有通知的数据库上再走一遍。
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(new URL("../../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const { chromium } = require("playwright-core");
const { server } = createRequire(import.meta.url)("../../backend/server.js");
const SHOTS = process.argv[2];
const started = Date.now();
export const user = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

export const db = new PGlite();
export const missing = []; // 对还不存在的函数的请求
export const errors = [];
export const requests = []; // 发往 Supabase 的函数调用：{ name, n, body, answer }
let browser, guests = 20; // 20 以上是匿名身份
let queue = Promise.resolve(); // 一个连接：换身份和执行要排在一起
export function query(n, sql, args = []) {
  const job = queue.then(async () => {
    await db.exec(n === null ? "reset role" : `reset role; set role ${n ? "authenticated" : "anon"}; set app.uid='${n ? user(n) : ""}'; set app.guest='${n >= 20}';`);
    return (await db.query(sql, args.map((arg) => (arg && typeof arg === "object" ? JSON.stringify(arg) : arg)))).rows;
  });
  queue = job.catch(() => {}).then(deliver);
  return job;
}

/**
 * 假的 Realtime：只转发数据库里真的发出来的通知（realtime.send 记下的那几行），不从请求的名字猜。
 *   sent：发过的频道，一次一个。opens：一共连过几次
 *   isDown(context)：这台设备连不上，已经连着的要另外 cut。isFull：连得上，但不让加入（连接数满了）。isSilent：加入了，通知却没有送到
 */
export const relay = { sockets: new Set(), sent: [], opens: 0, isDown: () => false, isFull: false, isSilent: false,
  /** 断开这台设备（不写就是所有设备）的连接。 */
  async cut(context) {
    for (const socket of [...relay.sockets]) if (!context || socket.context === context) await drop(socket);
  },
  /** 谁都可以往知道名字的频道里发：替人发一条。 */
  fake(topic) { broadcast(topic, {}); },
  /** 这台设备现在加入着的频道，每条连接一组。 */
  topics: (context) => [...relay.sockets].filter((socket) => socket.context === context).map((socket) => [...socket.topics].sort()) };
async function drop(socket) {
  relay.sockets.delete(socket);
  await socket.ws.close({ code: 1012 }).catch(() => {});
}
function broadcast(topic, body) {
  for (const { ws, topics } of relay.sockets) {
    if (topics.has(topic)) ws.send(JSON.stringify({ topic: "realtime:" + topic, event: "broadcast", payload: { type: "broadcast", event: "changed", payload: body }, ref: null }));
  }
}
async function deliver() {
  if (db.closed) return;
  await db.exec("reset role");
  for (const { body, event, topic, private: isPrivate } of (await db.query("delete from realtime.signals returning *")).rows) {
    assert.deepEqual([body, event, isPrivate], [{}, "changed", false], "通知里什么也不写");
    relay.sent.push(topic);
    if (!relay.isSilent) broadcast(topic, body);
  }
}
function realtime(context, ws) {
  relay.opens += 1;
  const socket = { context, ws, topics: new Set() };
  if (relay.isDown(context)) return void ws.close({ code: 1013 }).catch(() => {});
  relay.sockets.add(socket);
  ws.onClose(() => relay.sockets.delete(socket));
  ws.onMessage((raw) => {
    const { topic, event, ref } = JSON.parse(raw);
    const name = topic.replace(/^realtime:/, "");
    const isRefused = event === "phx_join" && relay.isFull;
    if (event === "phx_join" && !isRefused) socket.topics.add(name);
    if (event === "phx_leave") socket.topics.delete(name);
    ws.send(JSON.stringify({ topic, event: "phx_reply", ref, payload: isRefused ? { status: "error", response: { reason: "ChannelRateLimitReached" } } : { status: "ok", response: {} } }));
  });
}
const migrations = fs.readdirSync("supabase/migrations").filter((file) => !file.includes("purge")).sort();
let lastFile; // 这个脚本自己要执行的最后一份
/** 执行一份迁移，页面这时发来的请求排在后面。没成就整份退回。 */
export function migrate(file) {
  const files = process.env.ROOM_LIVE && file === lastFile ? migrations.slice(migrations.indexOf(file)) : [file];
  const job = queue.then(async () => {
    await db.exec("reset role");
    try {
      for (const name of files) await db.exec(fs.readFileSync("supabase/migrations/" + name, "utf8"));
    } catch (error) {
      await db.exec("rollback");
      throw error;
    }
  });
  queue = job.catch(() => {});
  return job;
}

const RPC = {
  notes_room: ["action", "invitation", "snapshot", "chosen", "message"],
  notes_room_host: ["action", "invitation", "payload"],
  notes_room_guest: ["action", "invitation", "payload"],
  notes_room_send: ["action", "invitation", "payload"],
  notes_room_phone: ["action", "invitation", "payload"],
  notes_room_setup: ["action", "invitation", "payload"],
  notes_room_tell: ["action", "invitation", "payload"],
  notes_room_floor: ["action", "invitation", "payload"],
  notes_room_play: ["action", "invitation", "payload"],
  notes_room_live: ["action", "invitation", "payload"],
  notes_room_visit: ["action", "invitation", "payload"],
  team_lobby: ["op", "target", "payload"],
};
/** 打开以后，说书人的笔记也真的经云端同步（用真的 notes_games 和 write_notes_game）。平时关着，云端总是空的。 */
export const cloud = { on: false };
const WRITE_GAME = ["p_user_id", "p_game_id", "p_schema_version", "p_expected_revision", "p_deleted", "p_data", "p_client_updated_at"];
async function notesCloud(route, name) {
  const request = route.request();
  const n = Number(/user-(\d+)/.exec(request.headers().authorization || "")?.[1] || 0);
  if (name === "write_notes_game") {
    const body = request.postDataJSON();
    try {
      const [row] = await query(n, `select public.write_notes_game(${WRITE_GAME.map((key, index) => `${key} => $${index + 1}`).join()})::int as value`, WRITE_GAME.map((key) => body[key]));
      return await route.fulfill({ json: row.value });
    } catch (error) {
      return route.fulfill({ status: Number(/^PT(\d+)$/.exec(error.code)?.[1]) || 400, json: { code: error.code, message: error.message } }).catch(() => {});
    }
  }
  const asked = new URL(request.url()).searchParams;
  const columns = asked.get("select").split(",").filter((column) => /^[a-z_]+$/.test(column));
  const [, op, list] = /^(gt|in)\.(.*)$/s.exec(asked.get("game_id") || "") || [];
  const ids = op === "in" ? JSON.parse(`[${list.slice(1, -1)}]`) : [list || ""];
  const [row] = await query(n, `select coalesce(json_agg(t), '[]') as value from (select ${columns.join()} from public.notes_games
    where case when $1 then game_id = any($2) else game_id > $2[1] end order by game_id limit $3) t`, [op === "in", "{" + ids.map((id) => JSON.stringify(id)).join() + "}", Number(asked.get("limit")) || 1000]);
  return route.fulfill({ json: row.value });
}
async function supabase(route) {
  const request = route.request();
  const name = new URL(request.url()).pathname.split("/").at(-1);
  if (cloud.on && ["notes_games", "write_notes_game"].includes(name)) return notesCloud(route, name);
  if (request.url().includes("/auth/v1/signup")) {
    guests += 1;
    return route.fulfill({ json: { access_token: "user-" + guests, refresh_token: "r-" + guests, expires_in: 3600, user: { id: user(guests), is_anonymous: true } } });
  }
  if (!RPC[name]) return route.fulfill({ json: [] });
  const n = Number(/user-(\d+)/.exec(request.headers().authorization || "")?.[1] || 0);
  const body = request.postDataJSON();
  try {
    const args = RPC[name].map((key) => body[key] ?? null);
    const [row] = await query(n, `select public.${name}(${args.map((_, index) => "$" + (index + 1)).join(",")}) as value`, args);
    requests.push({ name, n, body, answer: row.value });
    return await route.fulfill({ json: row.value });
  } catch (error) {
    if (error.code === "42883") { // 迁移还没执行：和线上的接口一样回答
      missing.push(name);
      return route.fulfill({ status: 404, json: { code: "PGRST202", message: "Could not find the function" } }).catch(() => {});
    }
    return route.fulfill({ status: error.code === "23505" ? 409 : 400, json: { code: error.code, message: error.message } }).catch(() => {});
  }
}

export async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.dialogs = [];
  page.on("dialog", (dialog) => { page.dialogs.push(dialog.message()); return dialog.accept(); });
  return page;
}
export async function device({ n = 0, width = 375, dark = false } = {}) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width, height: 780 }, colorScheme: dark ? "dark" : "light", hasTouch: width < 500, permissions: ["clipboard-read", "clipboard-write"] });
  await context.route("https://**/*", supabase);
  await context.routeWebSocket("wss://**/*", (ws) => realtime(context, ws));
  if (n) {
    await context.addInitScript((session) => {
      if (!localStorage.getItem("botc-notes-cloud-session-v3")) localStorage.setItem("botc-notes-cloud-session-v3", JSON.stringify({ session }));
    }, { access_token: "user-" + n, refresh_token: "r-" + n, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user(n), email: "test@example.com" } });
  }
  return context;
}

/** 手机切到后台，或者回来。 */
export const away = (page, isHidden) => page.evaluate((hidden) => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}, isHidden);
/** 切走再回来，网还没通就点开一块（letter 或 tells），放着不动，等网通：没显示过的不会自己出现，卡片自己遮住。 */
export async function tapBeforeOnline(page, name) {
  const cut = (route) => route.abort();
  const rooms = (url) => url.pathname.includes("/rpc/notes_room");
  const card = page.locator(`[data-${name}-card]`);
  await page.route(rooms, cut);
  await away(page, true);
  await away(page, false);
  await page.locator(`[data-${name}-tap]`).click();
  await says(card, "正在重新连接");
  await page.evaluate((selector) => { // 记下它显示过的每一样
    const node = document.querySelector(selector);
    window.shownOnCard = [node.textContent];
    new MutationObserver(() => window.shownOnCard.push(node.textContent)).observe(node, { childList: true });
  }, `[data-${name}-card]`);
  await page.unroute(rooms, cut);
  await card.waitFor({ state: "hidden" });
  await page.waitForTimeout(2500);
  assert.deepEqual([...new Set((await page.evaluate(() => window.shownOnCard)).slice(1))], ["已遮住"], "连上以后只是遮住");
}

let shots = 0;
export async function shoot(page, name, full = true) {
  if (!SHOTS) return;
  shots += 1;
  await page.screenshot({ path: path.join(SHOTS, `${String(shots).padStart(2, "0")}-${name}.png`), fullPage: full });
}
// 窄屏不横向溢出，看得见的按钮和下拉框都够大。
export async function fits(page, scope = ".notes-room") {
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

export const button = (page, name) => page.getByRole("button", { name, exact: true });
export const hostButton = (page) => page.locator('[data-notes-action="host-room"]:visible').first();
export const says = (locator, text) => locator.filter({ hasText: text }).first().waitFor();
export const badge = (page, text) => says(page.locator("[data-seat]:visible"), text);
export const memo = (page) => page.locator("textarea");
/** 面板名单上的一座：name 是「1 号 · 甲」。text 是「已到」「未认领」，不写就只等它出现。 */
export const seatIs = (page, name, text = "") => page.locator(`dialog.room-panel .room-seats [aria-label^="${name}，${text}"]`).waitFor();
/** 点开的那个座位：怎么认领的、身份发得怎么样、发身份、撤回、释放都在这里。 */
export const seatBox = (page) => page.locator("dialog.room-seat-box");
/** 点开一座，等里面写着 texts，再收起来。 */
export async function seatSays(page, name, ...texts) {
  await page.locator(`dialog.room-panel .room-seats button[aria-label^="${name}，"]`).click();
  for (const text of texts) await seatBox(page).getByText(text).first().waitFor();
  await seatBox(page).getByRole("button", { name: "返回多人房间" }).click();
  await page.waitForTimeout(400); // 面板的「收起」在同一处，紧接着的第二下不算（double-tap.js）
}
/** 点开一座，按里面的一个按钮。 */
export async function seatPress(page, name, label) {
  await page.locator(`dialog.room-panel .room-seats button[aria-label^="${name}，"]`).click();
  await seatBox(page).getByRole("button", { name: label }).click();
}
/** 手机右上角的 ⋯：换座位、退出座位。 */
export const more = (page) => page.locator(".room-menu");
export async function chooseMore(page, name) {
  await more(page).locator("summary").click();
  await button(page, name).click();
}
/** 手机上「按住查看」的那几块：源码、位置和大小。有没有内容、收到、看过、撤回都不能变；按钮上的字和能不能按也在里面。 */
export const covers = (page) => page.evaluate(() => {
  const top = document.querySelector(".room-guest").getBoundingClientRect().top;
  return [...document.querySelectorAll("[data-letter], [data-tells]")].map((block) => {
    const { x, y, width, height } = block.getBoundingClientRect();
    return { html: block.outerHTML, at: [x, y - top, width, height].map(Math.round).join() };
  });
});
export async function claim(page, option) {
  await page.locator("[data-pick] select").selectOption({ label: option });
  await page.locator("[data-claim]").click();
}
/** 说书人的「更多 → 交换座位」。 */
export async function swap(page, a, b) {
  await page.locator('.notes-game-bar [data-menu="more"]').click();
  await page.locator('[data-notes-action="open-menu"][data-menu="swap"]').click();
  const selects = page.locator(".notes-swap-field select");
  await selects.nth(0).selectOption(String(a));
  await selects.nth(1).selectOption(String(b));
  await page.locator('[data-notes-action="swap-seats"]').click();
  await selects.first().waitFor({ state: "detached" });
}
/** 换到「说书人」或「时间线」：手机上是标签，宽屏上是右栏上面的两格。 */
export const tab = (page, name) => page.locator(`[data-notes-action="switch-tab"][data-tab="${name}"]:visible`).first().click();
// 说书人在本机新建一局（不走开局表单，那里另有测试）。前 residents 位是普通玩家，后面的是旅行者。
export async function newGame(page, origin, title, names, residents = Math.min(names.length, 15)) {
  await page.goto(origin + "/notes");
  await page.locator("[data-notes-action]").first().waitFor({ state: "attached" });
  const id = await page.evaluate(async ([title, names, residents]) => {
    const base = document.querySelector('script[src*="main.js"]').src;
    const notes = await import(new URL("./notes-state.js", base).href);
    const { state } = await import(new URL("./state.js", base).href);
    const game = notes.createGameFromSetup({ title, scriptMode: "free", mode: "storyteller", playerCount: residents });
    while (game.players.length < names.length) game.players.push(notes.createDefaultPlayer(game.players.length + 1, { isTraveller: true }));
    game.players.forEach((player, index) => { player.name = names[index]; });
    state.notes.games.unshift(game);
    notes.saveNotesState({ immediate: true });
    return game.id;
  }, [title, names, residents]);
  await openGame(page, origin, id);
  return id;
}
export async function openGame(page, origin, id) {
  await page.goto(`${origin}/notes?game=${encodeURIComponent(id)}&room=1`);
  await hostButton(page).waitFor();
}
export const link = async (page) => {
  await page.waitForFunction(() => document.querySelector("dialog.notes-room input")?.value.includes("#room-"));
  return page.locator("dialog.notes-room input").first().inputValue();
};
export const step = (text) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${text}`);

/** 建好数据库（只执行排在 before 之前的迁移）、本地服务器和浏览器，跑 run(本地网址)，最后全部关掉。last：脚本自己会执行到哪一份。 */
export async function live(before, run, last = before) {
  lastFile = last;
  try {
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key);
      insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 60) i;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true) = 'true') $$;
      grant usage on schema auth to anon, authenticated;
      create schema realtime;
      create table realtime.signals(body jsonb, event text, topic text, private boolean);
      create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ insert into realtime.signals values($1,$2,$3,$4) $$;`);
    for (const file of migrations) {
      if (file < before) await db.exec(fs.readFileSync("supabase/migrations/" + file, "utf8"));
    }
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });
    await run("http://127.0.0.1:" + server.address().port);
    assert.deepEqual(errors, []);
    step("没有页面报错");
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
}

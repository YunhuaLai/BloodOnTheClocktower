// 测量对局笔记的保存和云同步占用主线程多久。用本机的 Chrome 打开真实页面，Supabase 是脚本里的模拟服务，不连外网。
// 不需要额外依赖；先 npm run build。
//
//   node scripts/measure-notes-sync.js [--games 30] [--large 5] [--cpu 1,4,6] [--reps 3] [--repo <目录>]
//   node scripts/measure-notes-sync.js --typing [--gap 180] [--seconds 12] …
//
// 默认：每种场景的主线程总耗时和最长一次阻塞（50 毫秒以下记 0）。--large 是其中约 1.2 MB 的大局有几局。
// --typing：打开一局，用真实按键每 --gap 毫秒打一个字，同时反复同步、另一台设备也在改别的对局；核对没有丢字，
// 并报告按键等了多久才被处理。
// --repo：测另一份代码（例如改动前的检出，也要先构建）。前后对比时两份同时跑，机器忙闲的影响才一样。
// BOTC_BROWSER：Chromium 可执行文件的路径。
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { playLargeGame } = require("../tests/fixtures/large-game.js");

const { values: options } = parseArgs({ options: {
  games: { type: "string", default: "30" }, large: { type: "string", default: "5" },
  cpu: { type: "string", default: "1,4,6" }, reps: { type: "string", default: "3" },
  repo: { type: "string", default: path.resolve(__dirname, "..") },
  typing: { type: "boolean", default: false },
  gap: { type: "string", default: "180" }, seconds: { type: "string", default: "12" },
} });
const repo = path.resolve(options.repo);
const [games, large, reps] = [options.games, options.large, options.reps].map(Number);
const speeds = options.cpu.split(",").map(Number);
const chrome = process.env.BOTC_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// ---- 浏览器：--remote-debugging-pipe 上的 DevTools 协议，消息之间用 \0 隔开 ----

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "botc-measure-"));
  const browser = spawn(chrome, [
    "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--disable-background-networking",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  await once(browser, "spawn");
  const waiting = new Map();
  const listeners = new Set();
  let lastId = 0;
  let pending = [];
  browser.stdio[4].on("data", (chunk) => {
    let from = 0;
    for (let end = chunk.indexOf(0); end >= 0; end = chunk.indexOf(0, from)) {
      const message = JSON.parse(Buffer.concat([...pending, chunk.subarray(from, end)]).toString("utf8"));
      pending = [];
      from = end + 1;
      if (!message.id) {
        for (const listener of listeners) listener(message);
        continue;
      }
      const { resolve, reject, method } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
    }
    pending.push(chunk.subarray(from));
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    lastId += 1;
    waiting.set(lastId, { resolve, reject, method });
    browser.stdio[3].write(`${JSON.stringify({ id: lastId, method, params, sessionId })}\0`);
  });
  return {
    send,
    listeners,
    async close() {
      const exited = browser.exitCode === null ? once(browser, "exit") : null;
      send("Browser.close").catch(() => {});
      await exited;
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    },
  };
}

// ---- 模拟的 Supabase：登录、清单、详情、按 revision 写入 ----

function createCloud() {
  const rows = new Map();
  const cloud = { rows, writes: 0, delay: 0 };
  cloud.answer = ({ method, url, postData }) => {
    const { pathname, searchParams } = new URL(url);
    if (method === "OPTIONS") return [204];
    if (pathname === "/auth/v1/otp") return [200, {}];
    if (pathname === "/auth/v1/verify" || pathname === "/auth/v1/token") {
      return [200, {
        access_token: "access", refresh_token: "refresh", expires_in: 36000,
        expires_at: Math.floor(Date.now() / 1000) + 36000,
        user: { id: "00000000-0000-4000-8000-000000000001", email: "player@example.test" },
      }];
    }
    if (pathname === "/rest/v1/rpc/write_notes_game") {
      const body = JSON.parse(postData);
      const old = rows.get(body.p_game_id);
      if ((old?.revision ?? null) !== body.p_expected_revision) return [409, { message: "conflict" }];
      const revision = (old?.revision ?? 0) + 1;
      rows.set(body.p_game_id, {
        game_id: body.p_game_id, revision, schema_version: body.p_schema_version,
        client_updated_at: body.p_client_updated_at, updated_at: new Date().toISOString(),
        deleted: body.p_deleted, data: body.p_deleted ? old.data : body.p_data,
      });
      cloud.writes += 1;
      return [200, revision];
    }
    if (pathname === "/rest/v1/notes_games") {
      const filter = searchParams.get("game_id") || "";
      const wanted = filter.startsWith("in.") ? JSON.parse(`[${filter.slice(4, -1)}]`) : null;
      const list = [...rows.values()]
        .filter((row) => (wanted ? wanted.includes(row.game_id) : !filter || row.game_id > filter.slice(3)))
        .sort((a, b) => (a.game_id < b.game_id ? -1 : 1));
      const fields = searchParams.get("select").split(",");
      return [200, list.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])))];
    }
    if (pathname.endsWith("/list_notes_shares")) return [200, []];
    return [404, { message: "not found" }];
  };
  return cloud;
}

// ---- 一个页面（每个页面有自己的存储，相当于一台设备） ----

async function openPage(browser, url, cloud) {
  const { browserContextId } = await browser.send("Target.createBrowserContext");
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const errors = [];
  const listener = async ({ sessionId: from, method, params }) => {
    if (from !== sessionId) return;
    if (method === "Runtime.exceptionThrown") {
      errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    }
    if (method === "Page.javascriptDialogOpening") await send("Page.handleJavaScriptDialog", { accept: true });
    if (method !== "Fetch.requestPaused") return;
    const { requestId, networkId, request } = params;
    if (request.hasPostData && request.postData === undefined) {
      request.postData = (await send("Network.getRequestPostData", { requestId: networkId })).postData;
    }
    const [responseCode, json] = cloud.answer(request);
    if (cloud.delay) await sleep(cloud.delay);
    await send("Fetch.fulfillRequest", {
      requestId, responseCode,
      responseHeaders: Object.entries({
        "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "apikey, authorization, content-type, prefer", "content-type": "application/json",
      }).map(([name, value]) => ({ name, value })),
      body: json === undefined ? "" : Buffer.from(JSON.stringify(json)).toString("base64"),
    }).catch(() => {}); // 页面已经关了
  };
  browser.listeners.add(listener);
  for (const domain of ["Page", "Runtime", "Performance"]) await send(`${domain}.enable`);
  await send("Network.enable", { maxPostDataSize: 50e6 });
  await send("Fetch.enable", { patterns: [{ urlPattern: "https://*.supabase.co/*" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  await send("Page.navigate", { url });
  const deadline = Date.now() + 60_000;
  while (!await evaluate(`Boolean(document.querySelector("[data-notes-action]"))`).catch(() => false)) {
    if (Date.now() > deadline) throw new Error("对局页没有打开");
    await sleep(50);
  }
  // 用页面正在用的那份模块（地址里带版本号），另外 import 一份就是两套状态了。
  await evaluate(`(async () => {
    const base = document.querySelector('script[type="module"][src*="/v/"]').src.replace("main.js", "");
    const load = (name) => import(base + name);
    window.app = {
      state: (await load("state.js")).state, notes: await load("notes-state.js"), replay: await load("notes/notes-replay.js"),
      cloud: await load("notes/notes-cloud.js"), actions: await load("notes/notes-game-actions.js"),
    };
    window.longTasks = [];
    new PerformanceObserver((list) => {
      for (const { duration } of list.getEntries()) window.longTasks.push(Math.round(duration));
    }).observe({ type: "longtask" });
  })()`);

  const taskTime = async () =>
    (await send("Performance.getMetrics")).metrics.find(({ name }) => name === "TaskDuration").value * 1000;
  return {
    send, evaluate, errors,
    throttle: (rate) => send("Emulation.setCPUThrottlingRate", { rate }),
    async measure(work) {
      await evaluate("new Promise((resolve) => setTimeout(() => { longTasks.length = 0; resolve(); }, 120))");
      const before = await taskTime();
      await evaluate(work);
      const total = await taskTime() - before;
      const longest = await evaluate("new Promise((resolve) => setTimeout(() => resolve(Math.max(0, ...longTasks)), 60))");
      return { total, longest };
    },
    async close() {
      browser.listeners.delete(listener);
      await browser.send("Target.disposeBrowserContext", { browserContextId });
    },
  };
}

// ---- 页面里的操作 ----

const addGames = `(() => {
  const TIME = Date.UTC(2026, 10, 1, 12);
  const play = ${playLargeGame.toString()};
  const { notes, replay, state } = app;
  const list = notes.ensureNotesState().games;
  for (let i = 0; i < ${games}; i += 1) {
    list.unshift(play({ notes, replay }, i < ${large}
      ? { title: "大局" + i, players: 15, rounds: 13 } : { title: "小局" + i, players: i % 2 ? 12 : 9, rounds: 2 + i % 3 }));
  }
  state.notes.activeGameId = list[0].id;
  notes.saveNotesState({ immediate: true, touch: false });
  return list.map((game) => JSON.stringify(game).length);
})()`;
const openGame = (kind) => `(() => {
  const { id } = app.state.notes.games.find((game) => game.title.startsWith("${kind}"));
  app.actions.openGameById(id);
  return id;
})()`;
// 改一笔，等 250 毫秒的防抖保存写完。
const edit = `(async () => {
  app.notes.getActiveGame().players[0].notes += "改";
  app.notes.saveNotesState();
  await new Promise((resolve) => setTimeout(resolve, 270));
})()`;
const sync = `(async () => {
  await app.cloud.syncNow();
  const { status, conflicts, message } = app.cloud.getCloudState();
  if (status !== "idle" || conflicts.length) throw new Error(JSON.stringify({ status, conflicts: conflicts.length, message }));
})()`;
const askCode = `app.cloud.requestEmailCode("player@example.test").then(() => {})`;
const enterCode = `app.cloud.verifyEmailCode("123456").then(() => app.cloud.syncNow()).then(() => {})`;

/** 登录，把刚才的游客对局导入账号并全部上传。 */
async function signInAndUpload(page, cloud) {
  await page.evaluate(askCode);
  await page.evaluate(enterCode);
  await page.evaluate("app.cloud.decideGuestImport(true)");
  await page.evaluate(sync);
  if (cloud.rows.size !== games) throw new Error(`云端只有 ${cloud.rows.size} 局`);
}

async function measureScenarios(browser, url) {
  const cloud = createCloud();
  const results = [];
  const run = async (page, name, count, work, prepare = async () => {}) => {
    for (const cpu of speeds) {
      const runs = [];
      for (let i = 0; i < count; i += 1) {
        await page.throttle(1);
        await prepare();
        await page.throttle(cpu);
        const writes = cloud.writes;
        runs.push(await page.measure(work));
        if (work === sync && cloud.writes - writes !== (name.includes("改一局") ? 1 : 0)) throw new Error(`${name}：上传次数不对`);
      }
      results.push({
        场景: name, CPU: `${cpu}x 降速`, 总耗时毫秒: Math.round(median(runs.map((r) => r.total))),
        最长阻塞毫秒: median(runs.map((r) => r.longest)),
      });
    }
    await page.throttle(1);
  };

  const page = await openPage(browser, url, cloud);
  const sizes = await page.evaluate(addGames);
  console.log(`${sizes.length} 局，共 ${(sizes.reduce((a, b) => a + b) / 1e6).toFixed(2)} MB，最大的 ${(Math.max(...sizes) / 1e6).toFixed(2)} MB`);
  const kinds = [...(games > large ? ["小局"] : []), ...(large ? ["大局"] : [])];
  for (const kind of kinds) {
    await page.evaluate(openGame(kind));
    await sleep(1500);
    await run(page, `保存${kind}（不登录）`, reps, edit);
  }
  await signInAndUpload(page, cloud);
  await run(page, "同步：没有改动", reps, sync);
  for (const kind of kinds) {
    await page.evaluate(openGame(kind));
    await page.evaluate(sync);
    await run(page, `同步：改一局${kind}`, reps, sync, () => page.evaluate(edit));
  }
  if (page.errors.length) throw new Error(page.errors.join("\n"));
  await page.close();

  for (const cpu of speeds) {
    const runs = [];
    for (let i = 0; i < reps; i += 1) {
      const device = await openPage(browser, url, cloud);
      await device.evaluate(askCode);
      await sleep(800);
      await device.throttle(cpu);
      runs.push(await device.measure(`${enterCode}.then(() => new Promise((resolve) => setTimeout(resolve, 1500)))`));
      const count = await device.evaluate("app.notes.getNotesGameCount()");
      if (count !== games) throw new Error(`新设备只拉到 ${count} 局`);
      await device.close();
    }
    results.push({
      场景: "新设备第一次登录", CPU: `${cpu}x 降速`, 总耗时毫秒: Math.round(median(runs.map((r) => r.total))),
      最长阻塞毫秒: median(runs.map((r) => r.longest)),
    });
  }
  console.table(results);
}

async function measureTyping(browser, url) {
  const results = [];
  for (const cpu of speeds) {
    for (const kind of [...(games > large ? ["小局"] : []), ...(large ? ["大局"] : [])]) {
      const cloud = createCloud();
      const page = await openPage(browser, url, cloud);
      await page.evaluate(addGames);
      await signInAndUpload(page, cloud);
      const gameId = await page.evaluate(openGame(kind));
      await sleep(1500);
      await page.evaluate(`document.querySelector('[data-notes-action="open-player"]').click()`);
      await sleep(700);
      const field = `document.querySelector('input[data-field="extraInfo"]')`;
      const { playerId, before } = await page.evaluate(`(() => {
        const input = ${field};
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
        window.waits = [];
        addEventListener("keydown", (event) => waits.push(performance.now() - event.timeStamp), true);
        longTasks.length = 0;
        return { playerId: input.dataset.playerId, before: input.value };
      })()`);

      cloud.delay = 60;
      await page.throttle(cpu);
      const gap = Number(options.gap);
      const text = Array.from({ length: Math.round(Number(options.seconds) * 1000 / gap) },
        (_, i) => (i % 2 ? String(i % 10) : String.fromCharCode(97 + i / 2 % 26))).join("");
      let typing = true;
      let syncs = 0;
      let failed = 0;
      const syncing = (async () => {
        for (; typing; syncs += 1) {
          if (await page.evaluate("app.cloud.syncNow().then(() => app.cloud.getCloudState().error)")) failed += 1;
          await sleep(700);
        }
      })();
      const otherDevice = (async () => {
        const ids = [...cloud.rows.keys()].filter((id) => id !== gameId);
        for (let i = 0; ids.length; i += 1) {
          await sleep(2500);
          if (!typing) return;
          const row = cloud.rows.get(ids[i * 7 % ids.length]);
          cloud.rows.set(row.game_id, {
            ...row, revision: row.revision + 1, data: { ...row.data, title: `另一台设备 ${i}` }, updated_at: new Date().toISOString(),
          });
        }
      })();
      const start = Date.now();
      const keys = [];
      for (let i = 0; i < text.length; i += 1) {
        await sleep(Math.max(0, start + i * gap - Date.now()));
        const key = text[i]; // 不等页面处理完：人打字也不会等
        keys.push(page.send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key, unmodifiedText: key }));
        keys.push(page.send("Input.dispatchKeyEvent", { type: "keyUp", key }));
      }
      await Promise.all(keys);
      typing = false;
      await Promise.all([syncing, otherDevice]);
      await sleep(400);
      await page.throttle(1);
      const { waits, longest } = await page.evaluate("({ waits, longest: Math.max(0, ...longTasks) })");
      await page.evaluate(sync);
      const typed = await page.evaluate(`({
        input: ${field}.value, focused: document.activeElement === ${field},
        memory: app.state.notes.games.find(({ id }) => id === "${gameId}").players.find(({ id }) => id === "${playerId}").extraInfo,
      })`);
      const uploaded = cloud.rows.get(gameId).data.players.find(({ id }) => id === playerId).extraInfo;
      const kept = typed.focused && [typed.input, typed.memory, uploaded].every((value) => value === before + text);
      waits.sort((a, b) => a - b);
      results.push({
        对局: kind, CPU: `${cpu}x 降速`, 按键: text.length, 同步次数: syncs, 失败的同步: failed,
        按键等待中位毫秒: Math.round(median(waits)), 按键等待最长毫秒: Math.round(waits.at(-1)), 最长阻塞毫秒: longest, 没有丢字: kept,
      });
      if (!kept || page.errors.length) process.exitCode = 1;
      for (const error of page.errors) console.error(error);
      await page.close();
    }
  }
  console.table(results);
}

async function main() {
  process.env.BOTC_COMPILED_DATA_DIR = path.join(repo, "dist/data");
  const { server } = require(path.join(repo, "backend/server.js"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const browser = await launch();
  try {
    await (options.typing ? measureTyping : measureScenarios)(browser, `http://127.0.0.1:${server.address().port}/notes`);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

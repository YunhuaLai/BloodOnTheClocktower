// 测量对局笔记的保存和云同步占用主线程多久。用本机的 Chrome 打开真实页面，Supabase 是脚本里的模拟服务，不连外网。
// 不需要额外依赖；先 npm run build。
//
//   node scripts/measure-notes-sync.js [--games 30] [--large 5] [--cpu 1,4,6] [--reps 3] [--repo <目录>]
//   node scripts/measure-notes-sync.js --typing [--gap 180] [--seconds 12] [--input keys,ime,backspace] [--guest] [--profile] …
//
// 默认：每种场景的主线程总耗时和最长一次阻塞（50 毫秒以下记 0）。--large 是其中约 1.2 MB 的大局有几局。
// --typing：打开一局，在玩家的备注里每 --gap 毫秒输入一次，同时反复同步、另一台设备也在改别的对局；核对没有丢字，
// 并报告每次输入从按下到页面处理完、到画面更新各要多久。--guest：不登录，没有同步。
// --input：keys 逐个按键；ime 中文输入法，三次组字之后一次提交四个字；backspace 按住退格。
// --profile：再列出每次输入在主线程上各部分花多少时间。采样本身也要时间，只看比例。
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
  input: { type: "string", default: "keys" }, guest: { type: "boolean", default: false }, profile: { type: "boolean", default: false },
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
    if (pathname === "/auth/v1/settings") return [200, { external: { email: true, google: false } }];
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
    const { requestId, request } = params;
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
  // 不开 Network：它在页面的主线程里另外复制一份上传的正文，1.2 MB 的局会多出约 40 毫秒（4 倍降速）。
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

// 每种输入方式的一步步操作：[发给浏览器的命令, …]；after 是全部做完以后，这一栏原来的内容应该变成什么。
const key = (name, extra = {}) => [
  ["Input.dispatchKeyEvent", { type: "keyDown", key: name, ...extra }], ["Input.dispatchKeyEvent", { type: "keyUp", key: name, ...extra }],
];
const inputs = {
  keys(count) {
    const text = Array.from({ length: count }, (_, i) => (i % 2 ? String(i % 10) : String.fromCharCode(97 + i / 2 % 26)));
    return { steps: text.map((char) => key(char, { text: char, unmodifiedText: char })), after: (before) => before + text.join("") };
  },
  ime(count) {
    const words = ["他说自己", "第一夜被", "怀疑下毒", "投票很晚"];
    const steps = Array.from({ length: Math.floor(count / 4) * 4 }, (_, i) => {
      const text = "tashuo".slice(0, (i % 4 + 1) * 2);
      return i % 4 < 3 ? [["Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }]]
        : [["Input.insertText", { text: words[(i >> 2) % words.length] }]];
    });
    return { steps, after: (before) => before + steps.map((_, i) => (i % 4 === 3 ? words[(i >> 2) % words.length] : "")).join("") };
  },
  backspace(count) {
    const code = { code: "Backspace", windowsVirtualKeyCode: 8 };
    const steps = Array.from({ length: count }, (_, i) => [["Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", ...code, autoRepeat: i > 0 }]]);
    return { steps, prefill: "一二三四五六七八九十".repeat(Math.ceil(count / 10)), after: (before) => before.slice(0, -count) };
  },
};

// 按离当前位置最近的一个归类。文件名或函数名变了只会归到「其余脚本」里，不影响总数。
const profileParts = [
  ["撤销记录", ({ url }) => url.endsWith("/notes-history.js")],
  ["存到本机", ({ functionName }) => functionName === "writeNotesState"],
  ["云同步", ({ url }) => /\/notes-(cloud[^/]*|pace)\.js$/.test(url)],
  ["重画", ({ functionName }) => /^render|^refresh/.test(functionName)],
  ["处理输入", ({ functionName }) => functionName === "handleNotesFieldChange"],
  ["垃圾回收", ({ functionName }) => functionName === "(garbage collector)"],
  ["浏览器", ({ functionName }) => functionName === "(program)"],
  ["空闲", ({ functionName }) => functionName === "(idle)"],
];

function summarizeProfile({ nodes, samples, timeDeltas }, count) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) for (const id of node.children || []) byId.get(id).parent = node;
  const totals = Object.fromEntries([...profileParts.map(([name]) => [name, 0]), ["其余脚本", 0]]);
  samples.forEach((id, index) => {
    let part;
    for (let node = byId.get(id); node && !part; node = node.parent) part = profileParts.find(([, matches]) => matches(node.callFrame))?.[0];
    totals[part || "其余脚本"] += timeDeltas[index] / 1000;
  });
  return Object.fromEntries(Object.entries(totals).map(([name, total]) => [name, Number((total / count).toFixed(1))]));
}

async function typeInto(page, cloud, { kind, cpu, input }) {
  await page.evaluate(addGames);
  if (!options.guest) await signInAndUpload(page, cloud);
  const gameId = await page.evaluate(openGame(kind));
  await sleep(1500);
  await page.evaluate(`document.querySelector('[data-notes-action="open-player"]').click()`);
  await sleep(700);
  const field = `document.querySelector('input[data-field="extraInfo"]')`;
  const gap = Number(options.gap);
  const { steps, prefill = "", after } = inputs[input](Math.round(Number(options.seconds) * 1000 / gap));
  await page.evaluate(`${field}.focus()`);
  if (prefill) await page.send("Input.insertText", { text: prefill });
  await sleep(1500);
  const { playerId, before } = await page.evaluate(`(() => {
    const input = ${field};
    input.setSelectionRange(input.value.length, input.value.length);
    window.handled = [];
    window.painted = [];
    // 页面自己的监听器在 document 上，所以这里最后才轮到。下一帧画完之后的第一个任务，就是字已经显示出来的时候。
    addEventListener("input", () => {
      const index = handled.push(Date.now()) - 1;
      requestAnimationFrame(() => setTimeout(() => { painted[index] = Date.now(); }));
    });
    longTasks.length = 0;
    return { playerId: input.dataset.playerId, before: input.value };
  })()`);

  cloud.delay = 60;
  await page.throttle(cpu);
  if (options.profile) {
    await page.send("Profiler.enable");
    await page.send("Profiler.setSamplingInterval", { interval: 500 });
    await page.send("Profiler.start");
  }
  let typing = true;
  let syncs = 0;
  let failed = 0;
  const syncing = (async () => {
    for (; typing && !options.guest; syncs += 1) {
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
  const sentAt = [];
  const commands = [];
  for (let i = 0; i < steps.length; i += 1) {
    await sleep(Math.max(0, start + i * gap - Date.now()));
    sentAt.push(Date.now()); // 不等页面处理完：人打字也不会等
    for (const [method, params] of steps[i]) commands.push(page.send(method, params));
  }
  await Promise.all(commands);
  typing = false;
  const profile = options.profile && (await page.send("Profiler.stop")).profile;
  await Promise.all([syncing, otherDevice]);
  await sleep(400);
  await page.throttle(1);
  const { handled, painted, longest } = await page.evaluate("({ handled, painted, longest: Math.max(0, ...longTasks) })");
  if (handled.length !== steps.length) throw new Error(`输入了 ${steps.length} 次，页面收到 ${handled.length} 次`);
  if (!options.guest) await page.evaluate(sync);
  const typed = await page.evaluate(`({
    input: ${field}.value, focused: document.activeElement === ${field},
    memory: app.state.notes.games.find(({ id }) => id === "${gameId}").players.find(({ id }) => id === "${playerId}").extraInfo,
  })`);
  const uploaded = options.guest ? typed.memory : cloud.rows.get(gameId).data.players.find(({ id }) => id === playerId).extraInfo;
  const kept = typed.focused && [typed.input, typed.memory, uploaded].every((value) => value === after(before));
  const waits = (times) => times.map((at, i) => at - sentAt[i]).sort((a, b) => a - b);
  const [done, shown] = [waits(handled), waits(painted)];
  return {
    kept,
    row: {
      对局: kind, 输入: input, CPU: `${cpu}x 降速`, 次数: steps.length, 同步次数: syncs, 失败的同步: failed,
      处理完中位: median(done), 处理完最长: done.at(-1), 显示出来中位: median(shown), 显示出来最长: shown.at(-1), 最长阻塞: longest, 没有丢字: kept,
    },
    parts: profile && { 对局: kind, 输入: input, CPU: `${cpu}x 降速`, ...summarizeProfile(profile, steps.length) },
  };
}

async function measureTyping(browser, url) {
  const results = [];
  for (const cpu of speeds) {
    for (const kind of [...(games > large ? ["小局"] : []), ...(large ? ["大局"] : [])]) {
      for (const input of options.input.split(",")) {
        const cloud = createCloud();
        const page = await openPage(browser, url, cloud);
        const result = await typeInto(page, cloud, { kind, cpu, input });
        results.push(result);
        if (!result.kept || page.errors.length) process.exitCode = 1;
        for (const error of page.errors) console.error(error);
        await page.close();
      }
    }
  }
  console.log("从按下起的毫秒数");
  console.table(results.map(({ row }) => row));
  if (options.profile) {
    console.log("每次输入在主线程上的毫秒数");
    console.table(results.map(({ parts }) => parts));
  }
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

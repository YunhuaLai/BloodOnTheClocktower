// frontend/scripts/error-report.js：没被接住的报错，和代码接住了但页面没能打开、没有结果的失败，发给站长。重点是发出去的东西里不能有令牌、对局内容和用户写的字。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");
const { buildDependencyGraph, collectReachable } = require("../backend/module-graph.js");

const SCRIPTS = path.resolve(__dirname, "../frontend/scripts");
const ORIGIN = "https://botc.example";
const V = `${ORIGIN}/v/0123456789abcdef/scripts`;
const TOKEN = "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb3dEf6hIj9";
const ROOM = "room-5b0c7c1e-6a51-4f0e-9d3b-1f2e3d4c5b6a";
const SECRETS = [TOKEN, ROOM, "5b0c7c1e", "张三", "Alice", "是酒鬼", "a@b.co", "?share", "#room"];
const clean = (value) => SECRETS.forEach((secret) => assert.ok(!JSON.stringify(value).includes(secret), `${secret} in ${JSON.stringify(value)}`));

let report;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-error-report-"));
fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
for (const file of ["error-report.js", "cloud-config.js", "page-routes.js"]) fs.copyFileSync(path.join(SCRIPTS, file), path.join(directory, file));
const loaded = import(pathToFileURL(path.join(directory, "error-report.js")).href).then((module) => { report = module; });
const check = (name, run) => test(name, async (t) => { await loaded; await run(t); });
test.after(() => removeTempDirectory(directory));

function failure({ name = "TypeError", message = "x is not a function", stack } = {}) {
  return { name, message, stack: stack ?? `${name}: ${message}\n    at draw (${V}/notes/notes-render.js:12:34)\n    at async ${V}/router.js:300:5` };
}

/** 一个打开着的页面。respond 决定上报的回答。 */
function openPage({ url = "/notes", online = true, local, respond = () => ({ status: 204 }), moduleUrl = `${V}/error-report.js` } = {}) {
  const listeners = {};
  const sent = [];
  const { protocol, hostname, pathname, search, hash, origin, href } = new URL(url, ORIGIN);
  const window = {
    location: { protocol, hostname, pathname, search, hash, origin, href },
    localStorage: { getItem: (key) => { if (local === "blocked") throw new Error("SecurityError"); return key === "botc-error-report-local" ? local ?? null : "是酒鬼"; } },
    navigator: { onLine: online, userAgent: "Mozilla/5.0 (iPhone)" },
    addEventListener: (type, listener) => { listeners[type] = listener; },
    fetch: async (target, init) => {
      sent.push({ target, init, body: JSON.parse(init.body) });
      return respond(sent.length);
    },
  };
  const listen = report.startErrorReports(window, moduleUrl);
  return {
    window, sent,
    caught: (error, caughtAt = `Error\n    at reportCaught (${V}/error-report.js:1:2)\n    at showLoadError (${V}/router.js:94:3)`) => listen({ type: "caught", error, caughtAt }),
    unloaded: (src) => listeners.error({ type: "error", target: { src } }),
    raise: (error, extra = {}) => listeners.error({ type: "error", error, message: "Uncaught", filename: "", lineno: 0, colno: 0, ...extra }),
    reject: (reason) => listeners.unhandledrejection({ type: "unhandledrejection", reason }),
    settle: () => new Promise((resolve) => setTimeout(resolve, 5)),
  };
}

check("what is sent: only the listed fields, no query, no hash, no login", async () => {
  const page = openPage({ url: `/notes?share=${TOKEN}#${ROOM}` });
  page.raise(failure({
    message: "Cannot read properties of undefined (reading 'seat')",
    stack: `TypeError: ${ORIGIN}/notes?share=${TOKEN}#${ROOM} 张三 是酒鬼\n    at draw张三 (${V}/notes/notes-render.js:12:34)\n    at ${ORIGIN}/notes?share=${TOKEN}#${ROOM}:5:6\n    at ${V}/router.js:300:5`,
  }));
  await page.settle();
  assert.equal(page.sent.length, 1);
  const [{ target, init, body }] = page.sent;
  assert.equal(new URL(target).pathname, "/rest/v1/rpc/report_client_error");
  assert.deepEqual(body, { report: {
    version: "0123456789abcdef", path: "/notes", name: "TypeError", message: "Cannot read properties of undefined (reading 'seat')",
    stack: "scripts/notes/notes-render.js:12:34\nscripts/router.js:300:5", agent: "Mozilla/5.0 (iPhone)",
  } });
  assert.deepEqual(Object.keys(init.headers).sort(), ["Content-Type", "apikey"]);
  assert.deepEqual([init.credentials, init.referrerPolicy], ["omit", "no-referrer"]);
  clean(page.sent);
});

check("messages: engine wording is kept, whatever fills it in only when it is a name from the code", () => {
  const cases = [
    ["Cannot read properties of null (reading 'players')", "Cannot read properties of null (reading 'players')"],
    ["game.players.map is not a function", "game.players.map is not a function"],
    ["undefined is not an object (evaluating 'game.players')", "undefined is not an object (evaluating 'game.players')"],
    ["n.find is not a function. (In 'n.find((x) => x)', 'n.find' is undefined)", "n.find is not a function. (In '…', 'n.find' is undefined)"],
    ["Cannot read properties of undefined (reading '张三')", "Cannot read properties of undefined (reading '…')"],
    [`Cannot read properties of undefined (reading '${TOKEN}')`, "Cannot read properties of undefined (reading '…')"],
    // router.js 拿网址里的 # 当选择器
    [`Failed to execute 'querySelector' on 'Document': '#${ROOM}' is not a valid selector.`, "Failed to execute 'querySelector' on 'Document': …"],
    [`Failed to fetch dynamically imported module: ${V}/routes/notes.js?share=${TOKEN}`, "Failed to fetch dynamically imported module…"],
    ["Invalid regular expression: /张三(/: Unterminated group", "Invalid regular expression…"],
    ["Failed to fetch", "Failed to fetch"],
    ["/api/roles/r001 returned 503", "/api/… returned 503"],
    // 代码里的名字没有「-」，数字最多四位
    ["Cannot read properties of undefined (reading 'room-abc')", "Cannot read properties of undefined (reading '…')"],
    ["Cannot read properties of undefined (reading '1234')", "Cannot read properties of undefined (reading '1234')"],
    ["Cannot read properties of undefined (reading '12345')", "Cannot read properties of undefined (reading '…')"],
    ["Cannot read properties of undefined (reading '123456789012')", "Cannot read properties of undefined (reading '…')"],
    [`${"a".repeat(32)} is not defined`, `${"a".repeat(32)} is not defined`],
    [`${"a".repeat(33)} is not defined`, "… is not defined"],
    ["a.b.c.d.e.f is not defined", "… is not defined"],
  ];
  for (const [message, expected] of cases) assert.equal(report.cleanMessage(message, "TypeError"), expected);
  // JSON 报错带着一段原文
  for (const message of [`Unexpected token '张', "张三是酒鬼" is not valid JSON`, `Unexpected token 'A', ..."name":"Alice"... is not valid JSON`, 'JSON Parse error: Unexpected identifier "Alice"']) {
    assert.equal(report.cleanMessage(message, "SyntaxError"), "JSON 解析失败");
  }
  // 不认识的一个字也不留，包括本站自己写的
  for (const message of ["张三不在座位上", "Alice voted twice", "Cannot use 'in' operator to search for 'x' in Alice 是酒鬼", "a@b.co already registered",
    `见 ${ORIGIN}/notes?share=${TOKEN}`, `/board#${ROOM}`, "", undefined, null, { a: 1 }]) {
    assert.equal(report.cleanMessage(message, "Error"), "（不认识的文字，已略去）", String(message));
  }
  assert.ok(report.cleanMessage("x".repeat(100000) + " is not defined").length <= 200);
});

check("the address: known pages only, also when the ? or # was escaped into the pathname", () => {
  const cases = { "/": "/", "/notes": "/notes", "/notes/": "/notes", "/roles/r001": "/roles/r001", "/terms/other-night": "/terms/other-night",
    [`/notes%3Fshare=${TOKEN}`]: "not-found", [`/board%23${ROOM}`]: "not-found", [`/x/${TOKEN}/y`]: "not-found", "/%E0": "not-found",
    [`/roles/${TOKEN}`]: "/roles/*", [`/roles/r001%23${ROOM}`]: "/roles/*", "/roles/%E5%BC%A0%E4%B8%89": "/roles/*" };
  for (const [pathname, expected] of Object.entries(cases)) assert.equal(report.cleanPath(pathname), expected);
});

check("the address that is sent is the cleaned one", async () => {
  for (const [url, expected] of [[`/notes%3Fshare=${TOKEN}`, "not-found"], [`/roles/${TOKEN}`, "/roles/*"]]) {
    const page = openPage({ url });
    page.raise(failure());
    await page.settle();
    assert.deepEqual(page.sent.map(({ body }) => body.report.path), [expected]);
    clean(page.sent);
  }
});

check("stacks of Chrome, Safari and Firefox; nothing when it did not start in the site's own scripts", () => {
  const { cleanStack } = report;
  assert.equal(cleanStack(`draw@${V}/notes/a.js:1:2\n@${V}/router.js:3:4\nmodule code@${V}/main.js:5:6\n[native code]`, ORIGIN),
    "scripts/notes/a.js:1:2\nscripts/router.js:3:4\nscripts/main.js:5:6");
  assert.equal(cleanStack(`Error\n    at Array.map (<anonymous>)\n    at new Page (${ORIGIN}/scripts/main.js:5:6)`, ORIGIN), "scripts/main.js:5:6", "without a version too");
  const own = `    at f (${V}/router.js:3:4)`;
  for (const top of ["chrome-extension://abcdef/content.js:1:2", "moz-extension://a-b/c.js:1:2", "safari-web-extension://A-B/c.js:1:2", "webkit-masked-url://hidden/:1:2",
    // 外站的地址：比本站短、一样长、更长
    "https://a.io/scripts/router.js:1:2", "https://evil.example/scripts/router.js:1:2", "https://longer.other.example/scripts/router.js:1:2", "http://botc.example/scripts/router.js:1:2",
    `${V}/router.js?share=${TOKEN}:1:2`, `${V}/router.js#${ROOM}:1:2`, `${ORIGIN}.evil.example/scripts/router.js:1:2`, `${ORIGIN}/notes?share=${TOKEN}:1:2`, `blob:${ORIGIN}/abc:1:2`]) {
    assert.equal(cleanStack(`Error: x\n    at g (${top})\n${own}`, ORIGIN), "", top);
    assert.equal(cleanStack(`Error: x\n${own}\n    at g (${top})`, ORIGIN), "scripts/router.js:3:4", top);
  }
  for (const nothing of [undefined, null, "", "Error: x", "Error\n    at <anonymous>:1:7"]) assert.equal(cleanStack(nothing, ORIGIN), "");
  // 特别长的行跳过，不能卡住页面
  const started = performance.now();
  for (const long of ["a", "a-", "https://", "https:// "]) assert.equal(cleanStack(`${long.repeat(20000 / long.length - 100)}\n${own}`, ORIGIN), "scripts/router.js:3:4");
  for (const long of ["a", " is ", "' is ", ".a", " is not a function. (In '"]) report.cleanMessage(long.repeat(20000), "TypeError");
  assert.ok(performance.now() - started < 500, `${performance.now() - started} ms`);
  const deep = cleanStack(Array(100).fill(`    at f (${V}/notes/${"long-name-".repeat(5)}.js:12345:67)`).join("\n"), ORIGIN);
  assert.ok(deep.length <= 600 && deep.split("\n").length <= 8 && deep.endsWith(":67"));
});

check("not reported: other people's scripts and what cannot be placed", async () => {
  const page = openPage();
  page.raise(null, { message: "Script error." });
  page.raise(undefined, { message: "ResizeObserver loop completed with undelivered notifications.", filename: `${ORIGIN}/notes`, lineno: 0 });
  page.raise(failure({ stack: "Error\n    at chrome-extension://abc/x.js:1:2" }));
  for (const reason of [undefined, null, "张三", { message: "Alice" }, new Error("made in Node")]) page.reject(reason);
  page.raise({ get stack() { throw new Error("hostile"); } });
  await page.settle();
  assert.deepEqual(page.sent, []);
  // throw 的不是 Error，但事件写着是本站哪个脚本
  page.raise("张三", { filename: `${V}/router.js`, lineno: 7, colno: 8 });
  await page.settle();
  page.raise({ id: 1, name: "Alice", message: "是酒鬼" }, { filename: `${V}/router.js`, lineno: 9, colno: 8 });
  page.reject(failure({ name: "QuotaExceededError" }));
  page.raise({ ...failure({ stack: `at ${V}/router.js:10:8` }), name: { toString: () => "TypeError", player: "Alice" } });
  await page.settle();
  assert.deepEqual(page.sent.map(({ body }) => [body.report.stack.split("\n")[0], body.report.name]),
    [["scripts/router.js:7:8", "Error"], ["scripts/router.js:9:8", "Error"], ["scripts/notes/notes-render.js:12:34", "QuotaExceededError"], ["scripts/router.js:10:8", "Error"]]);
  clean(page.sent);
});

check("one page reports the same error once, and five at most", async () => {
  const page = openPage();
  for (let index = 0; index < 3; index += 1) {
    page.raise(failure());
    page.reject(failure());
  }
  await page.settle();
  assert.equal(page.sent.length, 1);
  page.raise(failure({ message: "y is not a function" }));
  page.raise(failure({ name: "RangeError" }));
  await page.settle();
  assert.equal(page.sent.length, 3, "another message or kind at the same place is another error");
  for (let line = 1; line < 20; line += 1) page.raise(failure({ stack: `at ${V}/router.js:${line}:1` }));
  await page.settle();
  assert.equal(page.sent.length, 5);
});

check("the function is not there: one request, then silence for this page", async () => {
  const page = openPage({ respond: () => ({ status: 404 }) });
  for (let line = 1; line < 4; line += 1) page.raise(failure({ stack: `at ${V}/router.js:${line}:1` })); // 回答还没到
  await page.settle();
  page.raise(failure({ stack: `at ${V}/router.js:9:1` }));
  await page.settle();
  assert.equal(page.sent.length, 1);
});

check("refused in any way: the same; a server that is only in trouble may be asked again", async () => {
  for (const [status, sent] of [[400, 1], [401, 1], [403, 1], [404, 1], [429, 1], [500, 3], [503, 3], [204, 3]]) {
    const page = openPage({ respond: () => ({ status }) });
    for (let line = 1; line < 4; line += 1) page.raise(failure({ stack: `at ${V}/router.js:${line}:1` }));
    await page.settle();
    assert.equal(page.sent.length, sent, String(status));
  }
});

check("pages opened on this computer or the local network report only when switched on", async () => {
  const count = async (origin, local) => {
    const page = openPage({ url: `${origin}/notes`, local });
    page.raise(failure({ stack: `at ${origin}/scripts/router.js:1:2` }));
    await page.settle();
    return page.sent.length;
  };
  for (const origin of ["http://localhost:3000", "https://localhost:3000", "http://127.0.0.1:3000", "https://127.0.0.1", "https://[::1]:3000", "https://app.localhost",
    "http://192.168.1.5:3000", "http://botc.example"]) {
    assert.equal(await count(origin), 0, origin);
    assert.equal(await count(origin, "0"), 0, origin);
    assert.equal(await count(origin, "blocked"), 0, origin);
    assert.equal(await count(origin, "1"), 1, origin);
  }
  // 线上和 Vercel 预览地址照常，也不用读本机存储
  for (const origin of [ORIGIN, "https://botc-git-branch.vercel.app", "https://localhost.example", "https://notlocalhost"]) assert.equal(await count(origin, "blocked"), 1, origin);
});

check("a report that fails is dropped, says nothing and reports nothing", async (t) => {
  const seen = [];
  const listen = (reason) => seen.push(reason);
  process.on("unhandledRejection", listen);
  t.after(() => process.off("unhandledRejection", listen));
  for (const method of ["log", "warn", "error"]) t.mock.method(console, method, (...args) => seen.push(args));
  const page = openPage({ respond: (count) => { if (count < 3) throw failure({ message: "Failed to fetch" }); return { status: 204 }; } });
  for (let line = 1; line < 4; line += 1) page.raise(failure({ stack: `at ${V}/router.js:${line}:1` }));
  await page.settle();
  assert.deepEqual(page.sent.map(({ body }) => body.report.stack), [1, 2, 3].map((line) => `scripts/router.js:${line}:1`), "no retries");
  // fetch 直接抛错也一样
  page.window.fetch = () => { throw new Error("blocked"); };
  assert.doesNotThrow(() => page.raise(failure({ stack: `at ${V}/router.js:8:1` })));
  await page.settle();
  assert.deepEqual(seen, []);

  const offline = openPage({ online: false });
  offline.raise(failure());
  await offline.settle();
  offline.window.navigator.onLine = true;
  await offline.settle();
  assert.equal(offline.sent.length, 0, "nothing is kept for later");
});

check("caught failures: where it went wrong, or where it was caught when the browser does not say", async () => {
  const page = openPage({ url: `/notes?share=${TOKEN}#${ROOM}` });
  page.caught(failure());
  // Chrome 取不到模块时的堆栈只有消息那一行
  const message = `Failed to fetch dynamically imported module: ${V}/routes/notes.js?share=${TOKEN}`;
  page.caught({ name: "TypeError", message, stack: `TypeError: ${message}` });
  page.caught({ name: "TypeError", message: "Failed to fetch", stack: "TypeError: Failed to fetch\n    at fetch (chrome-extension://abc/x.js:1:2)" });
  page.caught("张三");
  await page.settle();
  assert.deepEqual(page.sent.map(({ body }) => [body.report.path, body.report.name, body.report.message, body.report.stack]), [
    ["/notes", "TypeError", "x is not a function", "scripts/notes/notes-render.js:12:34\nscripts/router.js:300:5"],
    ["/notes", "TypeError", "Failed to fetch dynamically imported module…", "scripts/router.js:94:3"],
    ["/notes", "TypeError", "Failed to fetch", "scripts/router.js:94:3"],
    ["/notes", "Error", "（不认识的文字，已略去）", "scripts/router.js:94:3"],
  ]);
  clean(page.sent);
});

check("caught failures: once each, together with the others five at most, none while offline", async () => {
  const page = openPage();
  page.raise(failure());
  for (let index = 0; index < 3; index += 1) page.caught(failure());
  await page.settle();
  assert.equal(page.sent.length, 1, "already reported as an uncaught one");
  for (let line = 1; line < 20; line += 1) page.caught(null, `at ${V}/router.js:${line}:1`);
  await page.settle();
  assert.equal(page.sent.length, 5);

  const offline = openPage({ online: false });
  offline.caught(failure());
  offline.unloaded(`${V}/main.js`);
  assert.doesNotThrow(() => offline.caught({ get stack() { throw new Error("hostile"); } }));
  offline.window.navigator.onLine = true;
  assert.doesNotThrow(() => offline.caught({ get stack() { throw new Error("hostile"); } }));
  await offline.settle();
  assert.deepEqual(offline.sent, []);
});

check("a script of the page that did not load, or that the browser cannot read", async () => {
  const page = openPage({ url: `/notes?share=${TOKEN}` });
  // 图片、别的网站的脚本不算
  for (const src of ["https://img.example/a.png", `${ORIGIN}/assets/a.jpg?x=${TOKEN}`, "https://evil.example/scripts/main.js", `data:image/png;base64,${"A".repeat(5000)}`, ""]) page.unloaded(src);
  await page.settle();
  assert.deepEqual(page.sent, []);
  page.unloaded(`${V}/main.js`);
  // 整个文件读不懂：堆栈里没有位置，事件上有
  page.raise({ name: "SyntaxError", message: "Unexpected token '??='", stack: "SyntaxError: Unexpected token '??='" }, { filename: `${V}/notes/a.js`, lineno: 3, colno: 9 });
  await page.settle();
  assert.deepEqual(page.sent.map(({ body }) => [body.report.path, body.report.name, body.report.message, body.report.stack]), [
    ["/notes", "Error", "Failed to load a page script", "scripts/main.js:0:0"],
    ["/notes", "SyntaxError", "Unexpected token '…'", "scripts/notes/a.js:3:9"],
  ]);
  clean(page.sent);
});

check("Service Worker registration: the reason is kept, the addresses are not", () => {
  const failed = (reason) => report.cleanMessage(`Failed to register a ServiceWorker for scope ('${ORIGIN}/') with script ('${ORIGIN}/sw.js'): ${reason}`, "TypeError");
  const start = "Failed to register a ServiceWorker for scope ('…') with script ('…'): ";
  assert.equal(failed("A bad HTTP response code (404) was received when fetching the script."), `${start}A bad HTTP response code (404) was received when fetching the script.`);
  assert.equal(failed("ServiceWorker script evaluation failed"), `${start}ServiceWorker script evaluation failed`);
  assert.equal(failed(`see ${ORIGIN}/?share=${TOKEN}`), "（不认识的文字，已略去）");
});

/**
 * 真的前端代码，放在临时目录里当作网站打开，看各处接住失败时发出去什么。files 换掉或（null）去掉其中的文件；api 是资料和推理接口
 * 的回答。报告从 window.fetch 发，别的请求从全局的 fetch 发。
 */
async function openSite(t, { url = "/", files = {}, api = async () => ({ ok: false, status: 503, json: async () => ({}) }), online = true, navigator = {} } = {}) {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "botc-caught-"));
  const scripts = path.join(site, "scripts");
  fs.cpSync(SCRIPTS, scripts, { recursive: true });
  fs.writeFileSync(path.join(site, "package.json"), '{"type":"module"}');
  for (const [file, content] of Object.entries(files)) {
    if (content === null) fs.rmSync(path.join(scripts, file));
    else fs.writeFileSync(path.join(scripts, file), content);
  }
  const { pathname, search, hash } = new URL(url, ORIGIN);
  const listeners = {}, sent = [], app = { innerHTML: "", textContent: "", querySelector: () => null, dataset: {} };
  const globals = {
    window: {
      location: { protocol: "https:", hostname: "botc.example", origin: pathToFileURL(site).href, pathname, search, hash },
      navigator: { onLine: online, userAgent: "test", ...navigator },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      history: { pushState() {}, replaceState() {} },
      addEventListener: (type, listener) => { (listeners[type] ??= []).push(listener); },
      fetch: async (target, init) => { sent.push(JSON.parse(init.body).report); return { status: 204 }; },
      setTimeout, clearTimeout, scrollTo() {}, requestIdleCallback() {},
    },
    document: {
      title: "", readyState: "complete", body: { classList: { toggle() {} } }, addEventListener() {},
      querySelector: (selector) => (selector === "#app" ? app : null), querySelectorAll: () => [], getElementById: () => null,
    },
    navigator: { onLine: online, ...navigator }, isSecureContext: true, fetch: api,
  };
  globals.location = globals.window.location;
  const before = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  for (const method of ["error", "warn"]) t.mock.method(console, method, () => {});
  t.after(async () => {
    before.forEach(([key, descriptor]) => (descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]));
    await removeTempDirectory(site);
  });
  const load = (file) => import(pathToFileURL(path.join(scripts, file)).href);
  const until = async (ready) => {
    const deadline = Date.now() + 8000;
    while (!ready()) {
      assert.ok(Date.now() < deadline, "it did not get there");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  return { app, listeners, load, sent, until, open: () => listeners.popstate.at(-1)({}) };
}

const SECRET_URL = `?share=${TOKEN}#${ROOM}`;
for (const { name, url, options, shown, message, path: expectedPath = url } of [
  { name: "the notes page's module", url: "/notes", options: { files: { "routes/notes.js": null } }, shown: "对局页面没能打开。" },
  { name: "the puzzle's module", url: "/puzzle", options: { files: { "routes/puzzle.js": null } }, shown: "每日推理没能打开。" },
  { name: "another page's module", url: "/teams", options: { files: { "routes/teams.js": null, "routes/notes.js": "export function releaseNotesSheet() {}" } }, shown: "加载失败。" },
  { name: "the data of a list", url: "/roles", shown: "加载失败。", message: "/api/catalog returned 503" },
  { name: "the data of a detail page", url: "/roles/r001", shown: "加载失败。", message: "/api/… returned 503" },
  { name: "an error in the page's own code", url: "/puzzle", options: { files: { "routes/puzzle.js": "export function mountPuzzle() { null.players; }" } }, shown: "加载失败。",
    message: "Cannot read properties of null (reading 'players')" },
]) {
  test(`a page that cannot be shown is reported once: ${name}`, async (t) => {
    const site = await openSite(t, { url: url + SECRET_URL, ...options });
    await site.load("router.js");
    for (let visit = 0; visit < 2; visit += 1) {
      site.app.innerHTML = "";
      site.open();
      await site.until(() => site.app.innerHTML.includes(shown));
    }
    assert.equal(site.sent.length, 1, JSON.stringify(site.sent));
    assert.equal(site.sent[0].path, expectedPath);
    if (message) assert.equal(site.sent[0].message, message);
    assert.match(site.sent[0].stack, /^scripts\/(?:router|catalog-data|routes\/puzzle)\.js:\d+:\d+/);
    clean(site.sent);
  });
}

test("a page that cannot be shown while offline is not reported, and looks the same", async (t) => {
  const site = await openSite(t, { url: "/notes", online: false, files: { "routes/notes.js": null } });
  await site.load("router.js");
  site.open();
  await site.until(() => site.app.innerHTML.includes("对局页面没能打开。"));
  assert.deepEqual(site.sent, []);
});

test("a room that cannot be loaded on a player's phone", async (t) => {
  const site = await openSite(t, { url: `/board#${ROOM}`, files: { "rooms/guest.js": null } });
  (await site.load("routes/board.js")).mountBoard(site.app);
  await site.until(() => site.app.textContent.includes("无法加载房间"));
  assert.deepEqual(site.sent.map((sent) => [sent.path, sent.stack.split(":")[0]]), [["/board", "scripts/routes/board.js"]]);
  clean(site.sent);
});

test("the Service Worker cannot be registered: only when its script is broken, not when the browser refuses", async (t) => {
  const reasons = ["An unknown error occurred when fetching the script.", "The user denied permission to use Service Worker.", "ServiceWorker script evaluation failed"];
  let tried = 0;
  const register = async () => { throw new TypeError(`Failed to register a ServiceWorker for scope ('${ORIGIN}/') with script ('${ORIGIN}/sw.js'): ${reasons[tried++]}`); };
  const site = await openSite(t, { navigator: { serviceWorker: { register } } });
  const { registerServiceWorker } = await site.load("sw-register.js");
  for (const _ of reasons) assert.equal(registerServiceWorker(), true);
  await site.until(() => site.sent.length);
  assert.equal(site.sent.length, 1);
  assert.match(site.sent[0].message, /ServiceWorker script evaluation failed$/);
});

test("the analysis: why the Worker failed, a server error, not the server's limits", async (t) => {
  let status = 500;
  const site = await openSite(t, { url: `/notes${SECRET_URL}`, api: async () => ({ ok: false, status, json: async () => ({ error: "推理请求太频繁，请稍后再试。" }) }) });
  const workers = [];
  const before = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  t.after(() => (before ? Object.defineProperty(globalThis, "Worker", before) : delete globalThis.Worker));
  globalThis.Worker = class {
    listeners = {};
    constructor() { workers.push(this); }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    postMessage(data) { this.last = data; }
    terminate() {}
  };
  const { state } = await site.load("state.js");
  Object.assign(state, { roles: [{ id: "r001", name: "洗衣妇" }], scripts: [] });
  state.catalog.fullLoaded = true;
  const panel = { set outerHTML(html) { this.html = html; } };
  document.getElementById = () => panel;
  const { renderBeyondWorldlineAnalysis } = await site.load("notes/notes-worldline-analysis.js");
  let games = 0;
  const analyze = async (fail) => {
    panel.html = "";
    renderBeyondWorldlineAnalysis({ id: "g", scriptId: "", playerCount: 5 + (games += 1), players: [], timeline: [] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    fail?.(workers.at(-1));
    await site.until(() => panel.html);
    return site.sent.splice(0).map((sent) => [sent.name, sent.message, sent.stack.split("\n")[0].replace(/:\d+:\d+$/, "")]);
  };
  const origin = window.location.origin;
  const failed = (failure) => (worker) => worker.listeners.message({ data: { id: worker.last.id, error: "张三", failure } });

  // Worker 里抛的错：说的是 Worker 里的位置。退回服务器也不行，用户看到「暂无推理结果。」
  assert.deepEqual(await analyze(failed({ name: "TypeError", message: "Cannot read properties of undefined (reading '张三')", stack: `TypeError: 张三\n    at f (${origin}/scripts/deduction/worlds.js:5:6)` })), [
    ["TypeError", "Cannot read properties of undefined (reading '…')", "scripts/deduction/worlds.js"],
    ["Error", "Analysis API returned 500", "scripts/notes/notes-analysis-client.js"],
  ]);
  assert.ok(panel.html.includes("暂无推理结果。"));
  // 服务器说得清楚的限制不算故障；对局变了、被新的一次取代的也不算
  status = 413;
  assert.deepEqual(await analyze(failed({ name: "RangeError", message: "Maximum call stack size exceeded", stack: "" })), [
    ["RangeError", "Maximum call stack size exceeded", "scripts/notes/notes-analysis-client.js"],
  ]);
  assert.ok(panel.html.includes("推理请求太频繁"));
  const { loadWorldlineAnalysis } = await site.load("notes/notes-analysis-client.js");
  const stale = loadWorldlineAnalysis({ players: [], old: true }).catch(() => {});
  // Worker 脚本没取到：以后都用服务器，不再报
  assert.deepEqual(await analyze((worker) => worker.listeners.error({ preventDefault() {} })), [["Error", "Analysis worker failed", "scripts/notes/notes-analysis-client.js"]]);
  await stale;
  assert.deepEqual(await analyze(), []);
  status = 500;
  assert.deepEqual(await analyze(), [], "the same error as the first time");
  clean(site.sent);
});

test("an analysis Worker that breaks outside of an analysis says where", async (t) => {
  const site = await openSite(t, { url: "/notes" });
  const before = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  t.after(() => (before ? Object.defineProperty(globalThis, "Worker", before) : delete globalThis.Worker));
  globalThis.Worker = class {
    listeners = {};
    addEventListener(type, listener) { this.listeners[type] = listener; }
    postMessage() {
      const filename = `${window.location.origin}/scripts/deduction/scorer.js`;
      setTimeout(() => this.listeners.error({ message: "Uncaught SyntaxError: Unexpected token '??='", filename, lineno: 7, colno: 8, preventDefault() {} }), 1);
    }
    terminate() {}
  };
  const { state } = await site.load("state.js");
  Object.assign(state, { roles: [{ id: "r001", name: "洗衣妇" }], scripts: [] });
  state.catalog.fullLoaded = true;
  const { loadWorldlineAnalysis } = await site.load("notes/notes-analysis-client.js");
  await assert.rejects(loadWorldlineAnalysis({ players: [] }), /Analysis API returned 503/);
  await site.until(() => site.sent.length);
  assert.deepEqual(site.sent.map((sent) => [sent.name, sent.message, sent.stack]), [["SyntaxError", "Unexpected token '…'", "scripts/deduction/scorer.js:7:8"]]);
});

check("it starts by itself in a page", async (t) => {
  const page = openPage();
  const listening = [];
  const before = ["window", "document"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => before.forEach(([key, descriptor]) => (descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key])));
  globalThis.window = { ...page.window, addEventListener: (type) => listening.push(type) };
  globalThis.document = {};
  await import(pathToFileURL(path.join(directory, "error-report.js")).href + "?page");
  assert.deepEqual(listening, ["error", "unhandledrejection"]);
});

check("main.js loads it before everything else, and it brings no other modules", () => {
  // 自己一个标签，排在 main.js 前面：main.js 没跑起来时它也在。地址一样，所以还是同一份，不会报两次。
  const tags = [...fs.readFileSync(path.join(SCRIPTS, "../index.html"), "utf8").matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map((match) => match[1]);
  assert.deepEqual(tags, ["/scripts/error-report.js", "/scripts/main.js"]);
  assert.match(fs.readFileSync(path.join(SCRIPTS, "main.js"), "utf8"), /^import "\.\/error-report\.js";/);
  const sources = new Map(fs.readdirSync(SCRIPTS).filter((file) => file.endsWith(".js")).map((file) => [file, fs.readFileSync(path.join(SCRIPTS, file), "utf8")]));
  assert.deepEqual(collectReachable(buildDependencyGraph(sources), ["error-report.js"]).sort(), ["cloud-config.js", "error-report.js", "page-routes.js"]);
});

// 前端的失败发给站长看（Supabase 的 client_errors 表，见 docs/client-errors.md）：没被接住的 JS 报错，和代码接住了、但页面因此
// 没能打开或没有结果的（在接住的地方调 reportCaught）。每个页面都加载，保持小：直接 fetch，不引入云同步。
// index.html 在 main.js 前面单独引入它：main.js 或它引入的某个文件取不到、浏览器读不懂时，这里仍然在运行。
//
// 网址里有分享和房间的令牌，报错的文字里可能有玩家写的内容，所以只发认得出的东西，认不出的一律略去：
//   path：页面表里的地址，不是原样的 pathname（「?」「#」被转义过的链接会整个落在 pathname 里）
//   stack：本站脚本的路径和行列号，函数名和原文都不要
//   message：只有 MESSAGES 里的句式，里面不固定的地方只留代码里的名字
// 出错的那一行不在本站脚本里的（浏览器扩展、应用内浏览器塞进来的脚本、别的网站）不报。上报失败什么也不说、不重试。
// 数据库那边会再核对一遍格式，对不上的整条丢弃：改这里发出去的样子，要一起改 supabase/migrations/ 里的 report_client_error。
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./cloud-config.js";
import { matchRoute } from "./page-routes.js";

const REPORT_URL = `${SUPABASE_URL}/rest/v1/rpc/report_client_error`;
const MAX_REPORTS = 5; // 一次打开的页面里
const MAX_FRAMES = 8;
const MAX_LINE = 500; // 堆栈里更长的一行不看
const OMITTED = "…";
const LOCAL_SWITCH = "botc-error-report-local";

// 浏览器自己的说法（Chrome、Safari、Firefox）和本站接口的。* 是不固定的地方。
const MESSAGES = [
  "Cannot read properties of undefined (reading '*')", "Cannot read properties of null (reading '*')",
  "Cannot set properties of undefined (setting '*')", "Cannot set properties of null (setting '*')",
  "undefined is not an object (evaluating '*')", "null is not an object (evaluating '*')",
  "can't access property \"*\", * is undefined", "can't access property \"*\", * is null",
  "* is not a function. (In '*', '*' is *)", "* is not a function", "* is not a constructor", "* is not iterable", "* is not defined",
  "* is undefined", "* is null", "Can't find variable: *", "Cannot access '*' before initialization",
  "Cannot access uninitialized variable.", "can't access lexical declaration '*' before initialization",
  "Cannot destructure property '*' of '*' as it is undefined.", "Cannot destructure property '*' of '*' as it is null.",
  "Assignment to constant variable.", "Attempted to assign to readonly property.", "Cannot assign to read only property '*' of object '*'",
  "Cannot convert undefined or null to object", "Reduce of empty array with no initial value", "Converting circular structure to JSON*",
  "Maximum call stack size exceeded", "Maximum call stack size exceeded.", "too much recursion",
  "Invalid array length", "Invalid time value", "Invalid Date", "Invalid regular expression*", "Invalid count value*",
  "Failed to execute '*' on '*': *", "Failed to construct '*': *", "Failed to set the '*' property on '*': *",
  "Failed to read the '*' property from '*': *", "Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.",
  "Failed to fetch dynamically imported module*", "error loading dynamically imported module*", "Importing a module script failed.",
  "The operation is insecure.", "The operation was aborted*", "The user aborted a request.", "The quota has been exceeded.",
  // 浏览器读不懂新语法，或者文件对不上
  "Unexpected token '*'", "Unexpected token *", "Unexpected identifier '*'", "Invalid or unexpected token",
  "The requested module '*' does not provide an export named '*'",
  "Cannot use import statement outside a module", "import declarations may only appear at top level of a module",
  ...["A bad HTTP response code (*) was received when fetching the script.", "ServiceWorker script evaluation failed",
    "The script has an unsupported MIME type ('*').",
  ].map((reason) => `Failed to register a ServiceWorker for scope ('*') with script ('*'): ${reason}`),
  // 本站自己写的
  "/api/* returned *", "Analysis API returned *", "Analysis worker failed", "Analysis worker timed out after * ms", "Invalid game payload*",
  "Failed to load a page script",
].map((text) => {
  const parts = text.split("*");
  return { parts, pattern: new RegExp(`^${parts.map((part) => part.replace(/[.()/'"]/g, "\\$&")).join("([^]*?)")}$`) };
});

// 代码里的名字（game.players）或一个小数字。每一段最多 32 个字，令牌和编号都更长，或者带「-」。
const CODE_NAME = /^(?:\d{1,4}|[A-Za-z_$][\w$]{0,31}(?:\??\.[A-Za-z_$][\w$]{0,31}){0,4})$/;

export function cleanMessage(message, name = "") {
  const text = String(message ?? "").slice(0, 500);
  // 「Unexpected token … "原文" is not valid JSON」
  if (name === "SyntaxError" && text.includes("JSON")) return "JSON 解析失败";
  for (const { parts, pattern } of MESSAGES) {
    const values = pattern.exec(text)?.slice(1);
    if (!values) continue;
    const kept = [...values.map((value) => (!value || CODE_NAME.test(value) ? value : OMITTED)), ""];
    return parts.map((part, index) => part + kept[index]).join("").slice(0, 200);
  }
  return "（不认识的文字，已略去）";
}

/** 页面的地址；不是本站页面的写 "not-found"，不把原文带出去。 */
export function cleanPath(pathname) {
  const route = matchRoute(pathname);
  if (route.page !== "detail") return route.path || route.page;
  return /^(?=.{1,20}$)(?:[rs]\d+|[a-z]+(?:-[a-z]+)?)$/.test(route.id) ? route.path : `/${route.kind}/*`;
}

/** 堆栈里本站脚本的位置，每行一个 "scripts/router.js:12:3"。最先出错的地方不在本站脚本里时是空的。 */
export function cleanStack(stack, origin) {
  const frames = [];
  for (const line of String(stack ?? "").slice(0, 20000).split("\n")) {
    if (line.length > MAX_LINE) continue;
    // Chrome 是 "at f (网址:行:列)"，Safari 和 Firefox 是 "f@网址:行:列"。
    const at = /([a-z][a-z-]*:\/\/[^\s()]*:\d+:\d+)\)?\s*$/i.exec(line)?.[1];
    if (!at) continue;
    const own = at.startsWith(`${origin}/`)
      && /^\/(?:v\/[0-9a-f]{16}\/)?(scripts\/(?:[\w-]{1,40}\/){0,3}[\w-]{1,60}\.js:\d{1,7}:\d{1,7})$/.exec(at.slice(origin.length))?.[1];
    if (own) frames.push(own);
    else if (!frames.length) return "";
    if (frames.length === MAX_FRAMES) break;
  }
  while (frames.join("\n").length > 600) frames.pop();
  return frames.join("\n");
}

/**
 * error、unhandledrejection 事件，或者接住的失败 { type: "caught", error, caughtAt } 要发出去的内容；不该报的是 null。
 * caughtAt 是在哪里接住的（一份堆栈）。模块取不到这类失败，浏览器不给位置，只能写接住它的地方。
 */
export function describeError(event, { origin, pathname, version, agent }) {
  let error = event.type === "unhandledrejection" ? event.reason : event.error;
  let stack = cleanStack(error?.stack, origin);
  if (!stack && event.type === "caught") {
    stack = cleanStack(event.caughtAt, origin).split("\n").filter((frame) => !frame.startsWith("scripts/error-report.js:")).join("\n");
  } else if (!stack && event.target?.src) {
    // 页面上的 <script> 没取到（图片取不到也会到这里，它的地址不是本站脚本）。不知道是它自己还是它引入的文件，也没有行号。
    error = { message: "Failed to load a page script" };
    stack = cleanStack(`${event.target.src}:0:0`, origin);
  } else if (!stack && event.filename && !/:\d+:\d+\)?\s*$/m.test(error?.stack ?? "")) {
    // throw 的不是 Error，或者堆栈里没有位置（整个文件读不懂时）：事件上写着是哪个脚本。
    stack = cleanStack(`${event.filename}:${event.lineno}:${event.colno}`, origin);
  }
  if (!stack) return null;
  // 抛出来的可能是个玩家对象，它的 name 就是玩家名；name 也不一定是文字。
  const given = error?.name;
  const name = typeof given === "string" && /^[A-Za-z]{0,35}Error$/.test(given) ? given : "Error";
  return { version, path: cleanPath(pathname), name, message: cleanMessage(error?.message, name), stack, agent: String(agent ?? "").replace(/[^ -~]/g, "*").slice(0, 300) };
}

/** 本机和局域网里打开的页面不报：没上线的代码每改一次就是一个新版本，会占满每小时的名额。要试的话在控制台打开开关。 */
export function isReporting(window) {
  const { protocol, hostname } = window.location;
  const isLocal = protocol !== "https:" || /^(?:localhost|.*\.localhost|127(?:\.\d+){3}|\[::1\])$/i.test(hostname);
  return !isLocal || window.localStorage.getItem(LOCAL_SWITCH) === "1";
}

export function startErrorReports(window, moduleUrl) {
  const version = /\/v\/([0-9a-f]{16})\//.exec(moduleUrl)?.[1] || "";
  const reported = new Set();
  let stopped = false;
  let sending = Promise.resolve();

  async function send(body) {
    if (stopped) return;
    const response = await window.fetch(REPORT_URL, {
      method: "POST",
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    // 404 是数据库里还没有（或者关掉了）这个函数。不收的，这次打开的页面里不再试。
    if (response.status >= 400 && response.status < 500) stopped = true;
  }

  function listen(event) {
    // 这里出的错不能再变成一个报错。
    try {
      if (stopped || reported.size >= MAX_REPORTS || window.navigator.onLine === false || !isReporting(window)) return;
      const report = describeError(event, {
        origin: window.location.origin, pathname: window.location.pathname, version, agent: window.navigator.userAgent,
      });
      if (!report) return;
      const key = JSON.stringify([report.name, report.message, report.stack.split("\n", 1)]);
      if (reported.has(key)) return;
      reported.add(key);
      // 一条一条发：第一条就知道函数在不在。
      sending = sending.then(() => send(JSON.stringify({ report }))).catch(() => {});
    } catch {
      // 不报。
    }
  }
  window.addEventListener("error", listen, true); // 脚本没取到的事件只在捕获阶段经过 window
  window.addEventListener("unhandledrejection", listen);
  return listen;
}

const listenHere = globalThis.window?.addEventListener && globalThis.document ? startErrorReports(window, import.meta.url) : null;

/**
 * 代码接住了、但用户的页面没能打开或没有结果的失败。和没接住的一样清洗、限量，不抛错，也不用等它。
 * 要写成单独一句，不要写成 (error) => reportCaught(error)：Safari 会省掉那一层堆栈，就不知道是哪里接住的了。
 */
export function reportCaught(error) {
  listenHere?.({ type: "caught", error, caughtAt: new Error().stack });
}

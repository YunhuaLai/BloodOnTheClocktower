// What the server sends for page addresses: status, <head> and content of every kind of page, escaping, 404s,
// noindex, sitemap.xml / robots.txt and the address they name (backend/pages.js, backend/site-origin.js). And that
// the browser goes by the same list of routes, keeps <head> up to date and keeps the page the server sent.
// The server runs on a small library, built into a temp dir the way npm run build does.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const FRONTEND_DIR = path.resolve(__dirname, "..", "frontend");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "botc-pages-"));
const compiledDir = path.join(tempRoot, "dist-data");
process.env.BOTC_COMPILED_DATA_DIR = compiledDir;
process.env.BOTC_LIBRARY_DIR = path.join(tempRoot, "no-library");
process.env.DATA_CACHE_CHECK_INTERVAL_MS = "0";
["SITE_ORIGIN", "VERCEL_PROJECT_PRODUCTION_URL", "RENDER_EXTERNAL_URL"].forEach((name) => delete process.env[name]);

const { augmentEncyclopedia } = require("../backend/data/catalog.js");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads.js");
const { getSiteOrigin, warnAboutSiteOrigin } = require("../backend/site-origin.js");
const { server } = require("../backend/server.js");

// $& is special in replacement strings, the rest in HTML.
const TRICKY_NAME = `<img src=x onerror=alert(1)>"甲" & '乙' $&`;
const TRICKY_NAME_HTML = "&lt;img src=x onerror=alert(1)&gt;&quot;甲&quot; &amp; &#039;乙&#039; $&amp;";

const library = {
  rules: [],
  scripts: [
    { id: "s001", name: "上架板子", status: "published", level: "入门", text: "板子的介绍。", roleIds: ["r001", "r002"], travellerIds: ["r004"], nightOrder: { first: ["r002", "r001"], other: ["r001"] } },
    { id: "s002", name: `草稿"板子"`, status: "draft", roleIds: ["r001", "r003"] },
  ],
  roles: [
    { id: "r001", name: "占卜师", englishName: "fortune-teller", type: "townsfolk", ability: "每个夜晚，你要选择两名玩家。", firstNightReminder: "首夜叫醒占卜师。", otherNightReminder: "之后叫醒占卜师。", abilityData: { timing: "eachNight" } },
    { id: "r002", name: TRICKY_NAME, englishName: "tricky", type: "demon", ability: `</script><script>alert("能力")</script>$'` },
    { id: "r003", name: "只在草稿里", englishName: "draft-only", type: "minion", ability: "长".repeat(400) },
    { id: "r004", name: "旅行者甲", englishName: "traveller-a", type: "traveller", ability: "白天行动。" },
  ],
  jinxes: [{ id: "j001", name: "相克", roleIds: ["r001", "r002"], rule: "两个角色的相克文本。" }],
  terms: [{ id: "day", name: "白天", category: "流程", summary: "公开讨论的阶段。" }],
};

function build(data, mtime = new Date()) {
  fs.mkdirSync(compiledDir, { recursive: true });
  const full = augmentEncyclopedia(structuredClone(data));
  Object.entries({ catalog: buildCatalogData(full), details: buildDetailsData(full) }).forEach(([name, payload]) => {
    const file = path.join(compiledDir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(payload));
    fs.utimesSync(file, mtime, mtime);
  });
}

let port = 0;
test.before(async () => {
  build(library);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await removeTempDirectory(tempRoot);
});

// http.request rather than fetch: it sends the Host header and the "//" of a path as given.
function get(pathname, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    http.request({ port, host: "127.0.0.1", path: pathname, method, headers: { Host: "site.example", ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject).end();
  });
}

const unescape = (text) =>
  text.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// The page's own part of <head>; every tag may be there once at most.
function readHead(html) {
  const head = html.slice(0, html.indexOf("</head>"));
  const read = (pattern) => {
    const found = [...head.matchAll(pattern)].map((match) => unescape(match[1]));
    assert.ok(found.length <= 1, `${pattern} is there ${found.length} times`);
    return found[0];
  };
  const meta = (attribute, name) => read(new RegExp(`<meta ${attribute}="${name}" content="([^"]*)" />`, "g"));
  return {
    title: read(/<title>([^<]*)<\/title>/g),
    description: meta("name", "description"),
    canonical: read(/<link rel="canonical" href="([^"]*)" \/>/g),
    robots: meta("name", "robots"),
    ogTitle: meta("property", "og:title"),
    ogDescription: meta("property", "og:description"),
    ogType: meta("property", "og:type"),
    ogUrl: meta("property", "og:url"),
    ogImage: meta("property", "og:image"),
  };
}

const readApp = (html) => html.slice(html.indexOf('<main id="app"'), html.indexOf("</main>"));

test("every page of the encyclopedia has a head of its own", async () => {
  const pages = {
    "/": ["血染钟楼对局房间", /中文百科与对局笔记/, "website"],
    "/roles": ["角色目录 · 血染钟楼百科", /角色目录/, "website"],
    "/scripts": ["板子目录 · 血染钟楼百科", /板子（剧本）目录/, "website"],
    "/terms": ["术语目录 · 血染钟楼百科", /术语目录/, "website"],
    "/rules": ["规则速览 · 血染钟楼百科", /规则速览/, "website"],
    "/puzzle": ["每日推理 · 血染钟楼对局房间", /一天一道/, "website"],
    "/roles/r001": ["占卜师 · 血染钟楼百科", /^占卜师是《上架板子》《草稿"板子"》中的镇民。能力：每个夜晚，你要选择两名玩家。$/, "article"],
    "/scripts/s001": ["上架板子 · 血染钟楼百科", /^板子的介绍。$/, "article"],
    "/terms/day": ["白天 · 血染钟楼百科", /^公开讨论的阶段。$/, "article"],
  };
  for (const [address, [title, description, type]] of Object.entries(pages)) {
    const { status, headers, text } = await get(address);
    const head = readHead(text);
    assert.equal(status, 200, address);
    assert.equal(headers["cache-control"], "no-store", address);
    assert.equal(head.title, title);
    assert.match(head.description, description);
    assert.equal(head.canonical, `http://site.example${address}`);
    assert.equal(head.robots, undefined, address);
    assert.deepEqual(
      [head.ogTitle, head.ogDescription, head.ogType, head.ogUrl, head.ogImage],
      [title, head.description, type, head.canonical, `http://site.example${address === "/scripts/s001" ? "/assets/scripts/art/s001-banner.webp" : "/assets/icons/icon-512.png"}`],
    );
  }
  assert.ok(fs.existsSync(path.join(FRONTEND_DIR, "assets", "icons", "icon-512.png")));
});

test("a page's address has one spelling, whatever was asked for", async () => {
  for (const [address, canonical] of [
    ["/index.html", "/"],
    ["/roles/", "/roles"],
    ["//roles//r001/", "/roles/r001"],
    ["/roles/%72001?utm_source=qq", "/roles/r001"],
  ]) {
    const { status, text } = await get(address);
    assert.equal(status, 200, address);
    assert.equal(readHead(text).canonical, `http://site.example${canonical}`, address);
  }
});

test("detail pages come with their text: name, ability, scripts, jinxes, links", async () => {
  const role = readApp((await get("/roles/r001")).text);
  assert.match(role, /^<main id="app" data-server-page="\/roles\/r001">/);
  assert.match(role, /<h1>占卜师<\/h1>/);
  assert.match(role, /每个夜晚，你要选择两名玩家。/);
  assert.match(role, /href="\/scripts\/s001"[^>]*>\s*<span>上架板子<\/span>/);
  assert.match(role, /相克规则[\s\S]*href="\/roles\/r002"[\s\S]*两个角色的相克文本。/);
  assert.doesNotMatch(readApp((await get("/roles/r003")).text), /相克规则/);

  const script = readApp((await get("/scripts/s001")).text);
  assert.match(script, /<h1><span class="title-drawn">上架板子<\/span><\/h1>/);
  assert.match(script, /href="\/roles\/r001"/);
  assert.match(script, /两个角色的相克文本。/);

  assert.match(readApp((await get("/terms/day")).text), /<h1>白天<\/h1>[\s\S]*公开讨论的阶段。/);
  for (const address of ["/", "/roles", "/notes"]) {
    assert.equal(readApp((await get(address)).text), '<main id="app">', `${address} is drawn by the browser`);
  }
});

test("a script's page comes with all four of its tabs: the roles, both nights with their reminders, the introduction", async () => {
  const script = readApp((await get("/scripts/s001")).text);
  const panels = Object.fromEntries(script.split('<section class="script-panel script-panel--').slice(1).map((part) => [part.slice(0, part.indexOf('"')), part]));
  assert.deepEqual(Object.keys(panels), ["roles", "first", "other", "intro"]);
  assert.match(panels.roles, /占卜师[\s\S]*每个夜晚，你要选择两名玩家。[\s\S]*旅行者甲[\s\S]*两个角色的相克文本。/);
  assert.match(panels.first, /href="\/roles\/r002"[\s\S]*href="\/roles\/r001"[\s\S]*首夜叫醒占卜师。/);
  assert.match(panels.other, /href="\/roles\/r001"[\s\S]*之后叫醒占卜师。/);
  assert.match(panels.intro, /板子的介绍。/);
  assert.equal([...script.matchAll(/href="\/notes\?create=1&amp;script=s001"/g)].length, 2, "beside the name, and at the bottom of a phone's screen");
});

test("隐私政策 and 使用条款 come with their text and may be indexed; /terms is still the term index", async () => {
  for (const [address, title, text] of [
    ["/privacy", "隐私政策", /账号和云端的内容可以自己删除，不用联系站长/],
    ["/terms-of-service", "使用条款", /不是《血染钟楼》的官方网站/],
  ]) {
    const { status, text: page } = await get(address);
    const head = readHead(page);
    assert.equal(status, 200, address);
    assert.deepEqual([head.title, head.canonical, head.robots], [`${title} · 血染钟楼对局房间`, `http://site.example${address}`, undefined]);
    assert.ok(readApp(page).startsWith(`<main id="app" data-server-page="${address}">`), address);
    assert.match(readApp(page), new RegExp(`<h1>${title}</h1>`));
    assert.match(readApp(page), text);
    assert.match(readApp(page), /更新日期：<time datetime="\d{4}-\d\d-\d\d">/);
    assert.ok(!/<script|\s(?:style|on\w+)=/i.test(readApp(page)), `${address}: nothing inline`);
  }
  assert.match(readHead((await get("/terms")).text).title, /^术语目录/);
  // Google reads the home page's HTML and looks for the address given on the consent screen.
  const home = (await get("/")).text;
  for (const link of ['<a href="/privacy" data-link>隐私政策</a>', '<a href="/terms-of-service" data-link>使用条款</a>']) {
    assert.ok(home.slice(home.indexOf("<footer")).includes(link), link);
  }
});

test("names and texts from the library are escaped everywhere", async () => {
  const { text } = await get("/roles/r002");
  const head = readHead(text);
  assert.equal(head.title, `${TRICKY_NAME} · 血染钟楼百科`);
  assert.equal(head.ogTitle, head.title);
  assert.ok(head.description.includes(`</script><script>alert("能力")</script>$'`));
  assert.ok(text.includes(`<title>${TRICKY_NAME_HTML} · 血染钟楼百科</title>`));
  assert.ok(text.includes(`<h1 class="is-long">${TRICKY_NAME_HTML}</h1>`));
  assert.ok(text.includes(`aria-label="收藏${TRICKY_NAME_HTML}"`));
  assert.ok(!text.includes("<img src=x") && !text.includes("<script>alert"));

  // The CSP blocks inline scripts and styles: neither may come with a page.
  for (const address of ["/roles/r002", "/scripts/s001", "/terms/day", "/nope"]) {
    const page = (await get(address)).text;
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(page), `${address}: no inline script`);
    assert.ok(!/\s(?:style|on\w+)="/i.test(page), `${address}: no inline style or handler`);
  }
  // An unknown address is not repeated in the page.
  assert.ok(!(await get("/%3Cb%3Ehello%22")).text.includes("hello"));
});

test("the address the page is marked with is escaped", async () => {
  // Of what can break out of an attribute, encodeURIComponent leaves only the apostrophe as it is.
  const { status, text } = await get("/roles/%22%3E%3Cb%3Eit's");
  assert.equal(status, 404);
  assert.ok(readApp(text).startsWith('<main id="app" data-server-page="/roles/%22%3E%3Cb%3Eit&#039;s">'));

  // And whatever the route table may let through one day.
  const { renderPage } = require("../backend/pages.js");
  const page = await renderPage('<main id="app"></main>', { meta: { title: "" }, html: "HTML", path: `/"><b>&'$&` }, "");
  assert.equal(page, '<main id="app" data-server-page="/&quot;&gt;&lt;b&gt;&amp;&#039;$&amp;">HTML</main>');
});

test("a long ability is cut for the description, not on the page", async () => {
  const { text } = await get("/roles/r003");
  const { description } = readHead(text);
  assert.equal(Array.from(description).length, 160);
  assert.ok(description.endsWith("长…"));
  assert.ok(readApp(text).includes("长".repeat(400)));
});

test("what does not exist is a 404 with a page in Chinese and a way back", async () => {
  for (const [address, message] of [
    ["/roles/r99999", "角色不存在。"],
    ["/scripts/nope", "剧本不存在。"],
    ["/terms/nope", "术语不存在。"],
    ["/jinxes", "页面不存在。"],
    ["/jinxes/j001", "页面不存在。"],
    ["/no-such-page", "页面不存在。"],
    ["/notes/x", "页面不存在。"],
    ["/roles/r001/x", "页面不存在。"],
    ["/club", "页面不存在。"], // a module in scripts/routes/, not a route
  ]) {
    const { status, headers, text } = await get(address);
    const head = readHead(text);
    assert.equal(status, 404, address);
    assert.match(headers["content-type"], /^text\/html/);
    assert.equal(headers["cache-control"], "no-store");
    assert.equal(headers["x-botc-app"], "1", "the Service Worker takes it for the app's answer");
    assert.equal(head.title, "未找到 · 血染钟楼百科");
    assert.equal(head.robots, "noindex");
    assert.equal(head.canonical, undefined);
    assert.equal(head.ogUrl, undefined);
    assert.ok(readApp(text).includes(`<h1>${message}</h1>`), address);
    assert.match(readApp(text), /<a class="primary-link" href="\/"/);
    assert.deepEqual([...readApp(text).matchAll(/ href="([^"]+)" data-link/g)].map((link) => link[1]), ["/", "/roles", "/scripts", "/terms"]);
    assert.match(text, /src="\/v\/[0-9a-f]{16}\/scripts\/main\.js"/, "still the whole app");
  }
  const head = await get("/no-such-page", {}, "HEAD");
  assert.deepEqual([head.status, head.text], [404, ""]);
});

test("a missing file is a page only for someone who opens its address", async () => {
  const file = await get("/scripts/missing.js");
  assert.equal(file.status, 404);
  assert.match(file.headers["content-type"], /^application\/json/);
  const opened = await get("/old-page.html", { Accept: "text/html,application/xhtml+xml" });
  assert.equal(opened.status, 404);
  assert.match(readApp(opened.text), /页面不存在。/);
});

test("drafts, roles only drafts have, and the app's own pages are not indexed", async () => {
  const robots = async (address) => readHead((await get(address)).text).robots;
  for (const address of ["/scripts/s002", "/roles/r003", "/notes", "/teams", "/profile", "/board"]) {
    assert.equal(await robots(address), "noindex", address);
  }
  for (const address of ["/scripts/s001", "/roles/r001", "/roles/r002", "/roles/r004", "/terms/day"]) {
    assert.equal(await robots(address), undefined, address);
  }
});

test("tokens in the address appear nowhere in the page, and in no log", async (t) => {
  const logged = [];
  ["log", "warn", "error"].forEach((level) => t.mock.method(console, level, (...values) => logged.push(...values)));
  for (const address of ["/notes?share=SECRET", "/teams?id=SECRET", "/profile?return=/teams%3Fid%3DSECRET", "/nope?share=SECRET", "/roles/r001?share=SECRET"]) {
    assert.ok(!(await get(address)).text.includes("SECRET"), address);
  }
  const shared = readHead((await get("/notes?share=SECRET")).text);
  assert.equal(shared.title, "收到的对局 · 对局房间");
  assert.equal(shared.canonical, undefined);
  assert.equal(shared.ogUrl, undefined);

  // Also when building the page fails: then the plain shell is sent.
  t.mock.method(fs, "statSync", () => { throw new Error("disk"); }, { times: 1 });
  const plain = await get("/roles/r001?share=SECRET");
  assert.equal(plain.status, 200);
  assert.equal(readHead(plain.text).title, "血染钟楼对局房间");
  assert.ok(logged.some((entry) => /disk/.test(String(entry))));
  assert.ok(!logged.some((entry) => String(entry?.stack || entry).includes("SECRET")));
});

test("the sitemap lists exactly the pages without noindex, robots.txt points to it", async () => {
  const { status, headers, text } = await get("/sitemap.xml");
  const listed = [...text.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
  assert.equal(status, 200);
  assert.match(headers["content-type"], /^application\/xml/);
  assert.deepEqual(
    listed.sort(),
    ["/", "/privacy", "/puzzle", "/roles", "/roles/r001", "/roles/r002", "/roles/r004", "/rules", "/scripts", "/scripts/s001", "/terms", "/terms-of-service", "/terms/day"]
      .map((address) => `http://site.example${address}`),
  );
  for (const address of listed) {
    const page = await get(new URL(address).pathname);
    assert.equal(page.status, 200, address);
    assert.equal(readHead(page.text).canonical, address);
    assert.equal(readHead(page.text).robots, undefined, address);
  }

  const robots = await get("/robots.txt");
  assert.match(robots.headers["content-type"], /^text\/plain/);
  assert.match(robots.text, /^User-agent: \*\nAllow: \/\n\nSitemap: http:\/\/site\.example\/sitemap\.xml\n$/);
});

test("an address from the Host header never gets into a cache; a configured one does not depend on it", async (t) => {
  for (const address of ["/sitemap.xml", "/robots.txt", "/roles/r001"]) {
    assert.equal((await get(address, { Host: "evil.example" })).headers["cache-control"], "no-store", address);
    const { text } = await get(address, { "X-Forwarded-Host": "evil.example" });
    assert.ok(text.includes("http://site.example/") && !text.includes("evil.example"), `${address}: X-Forwarded-Host is not asked`);
  }
  t.after(() => delete process.env.SITE_ORIGIN);
  process.env.SITE_ORIGIN = "https://botc.example/";
  for (const address of ["/sitemap.xml", "/robots.txt", "/roles/r001"]) {
    const { headers, text } = await get(address, { Host: "evil.example", "X-Forwarded-Host": "evil.example" });
    assert.ok(!text.includes("evil.example"), address);
    assert.ok(text.includes("https://botc.example/"), address);
    assert.equal(headers["cache-control"], address === "/roles/r001" ? "no-store" : "public, max-age=3600", address);
  }
});

test("where the site's address comes from", () => {
  const origin = (headers, env = {}) => getSiteOrigin({ headers }, env);
  const request = { host: "from-request.example", "x-forwarded-proto": "https" };
  const vercel = { VERCEL_PROJECT_PRODUCTION_URL: "botc.vercel.app" };
  assert.deepEqual(origin(request, { ...vercel, SITE_ORIGIN: "https://own.example" }), { origin: "https://own.example", fixed: true });
  assert.deepEqual(origin(request, vercel), { origin: "https://botc.vercel.app", fixed: true });
  assert.deepEqual(origin(request, { RENDER_EXTERNAL_URL: "https://botc.onrender.com" }), { origin: "https://botc.onrender.com", fixed: true });
  assert.deepEqual(origin(request, { SITE_ORIGIN: "not an address" }), { origin: "https://from-request.example", fixed: false });
  assert.equal(origin({ host: "localhost:3000" }).origin, "http://localhost:3000");
  assert.equal(origin({ host: "a.example", "x-forwarded-host": "b.example", forwarded: "host=b.example" }).origin, "http://a.example");
  assert.equal(origin({ "x-forwarded-host": "b.example" }).origin, "");
  assert.equal(origin({ host: "a.example", "x-forwarded-proto": "javascript" }).origin, "http://a.example");
  for (const host of [undefined, "", "a b", "a.example/x", "user@a.example", 'a.example"><script>', "a.example\\@b", "-a.example", `${"a".repeat(300)}`]) {
    assert.equal(origin({ host }).origin, "", String(host));
  }
});

test("a SITE_ORIGIN that cannot be used is reported at startup, also where the server is only loaded", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  for (const value of [undefined, "", "https://botc.example", "http://localhost:3000/"]) {
    warnAboutSiteOrigin({ SITE_ORIGIN: value });
  }
  assert.equal(warn.mock.callCount(), 0);
  for (const value of ["botc.example", "localhost:3000", "ftp://botc.example", "https://"]) {
    warnAboutSiteOrigin({ SITE_ORIGIN: value });
    assert.ok(String(warn.mock.calls.at(-1).arguments).includes(JSON.stringify(value)), value);
  }

  const server = path.resolve(__dirname, "..", "backend", "server.js");
  const { status, stderr } = spawnSync(process.execPath, ["-e", "require(process.argv[1]); process.exit()", server], {
    encoding: "utf8", env: { ...process.env, SITE_ORIGIN: "botc.example" },
  });
  assert.equal(status, 0);
  assert.equal(stderr.match(/SITE_ORIGIN is ignored: "botc\.example"/g)?.length, 1, stderr);
});

test("sitemap.xml is compressed", async () => {
  // This library's is too short to be worth it: a few more terms.
  const terms = Array.from({ length: 40 }, (_, index) => ({ id: `term-${index}`, name: `术语${index}`, summary: "说明。" }));
  build({ ...library, terms }, new Date(Date.now() + 5000));
  try {
    const plain = await get("/sitemap.xml");
    const { status, headers } = await get("/sitemap.xml", { "Accept-Encoding": "gzip" }, "HEAD");
    assert.equal(status, 200);
    assert.equal(headers["content-encoding"], "gzip");
    assert.match(headers["content-type"], /^application\/xml/);
    assert.ok(Number(headers["content-length"]) < plain.text.length / 3);
  } finally {
    build(library, new Date(Date.now() + 10_000));
  }
});

test("without a usable address, pages go without absolute links and there is no sitemap", async () => {
  const page = await get("/roles/r001", { Host: "a.example/x" });
  const head = readHead(page.text);
  assert.equal(page.status, 200);
  assert.deepEqual([head.canonical, head.ogUrl, head.ogImage], [undefined, undefined, undefined]);
  assert.equal((await get("/sitemap.xml", { Host: "a.example/x" })).status, 503);
  assert.equal((await get("/robots.txt", { Host: "a.example/x" })).text, "User-agent: *\nAllow: /\n");
});

test("a rebuild is picked up; without built files pages are left to the browser", async (t) => {
  t.after(() => build(library, new Date(Date.now() + 20_000)));
  const renamed = structuredClone(library);
  renamed.roles[0].name = "改名后的占卜师";
  build(renamed, new Date(Date.now() + 5000));
  assert.match((await get("/roles/r001")).text, /<h1>改名后的占卜师<\/h1>/);

  // Half-written by a build that is still running: the previous data stays.
  t.mock.method(console, "warn", () => {});
  fs.writeFileSync(path.join(compiledDir, "catalog.json"), '{"roles":');
  assert.match((await get("/roles/r001")).text, /<h1>改名后的占卜师<\/h1>/);

  await removeTempDirectory(compiledDir);
  const page = await get("/roles/r001");
  assert.equal(page.status, 200, "whether it exists is not known");
  assert.equal(readApp(page.text), '<main id="app">');
  assert.equal(readHead(page.text).canonical, "http://site.example/roles/r001");
  assert.equal((await get("/no-such-page")).status, 404);
  assert.equal((await get("/sitemap.xml")).status, 503);
});

test("the Service Worker's copy of the shell belongs to no page", async () => {
  const [, version] = (await get("/")).text.match(/\/v\/([0-9a-f]{16})\/scripts\/main\.js/);
  const { text } = await get(`/v/${version}/index.html`);
  const head = readHead(text);
  assert.equal(readApp(text), '<main id="app">');
  assert.equal(head.title, "血染钟楼对局房间");
  assert.deepEqual([head.canonical, head.robots, head.ogTitle, head.ogUrl, head.ogImage], Array(5).fill(undefined));
  assert.ok(text.includes("<body>") && !text.includes("aria-current"), "with the whole header, and no entry lit");
});

test("how much of the header shows, and which entry is lit, is on the page before any script has run", async () => {
  const read = async (address) => {
    const { text } = await get(address);
    return [text.match(/<body([^>]*)>/)[1].trim(), ...[...text.matchAll(/data-nav="(\w+)" aria-current="page"/g)].map((match) => match[1])];
  };
  for (const address of ["/roles", "/scripts", "/terms", "/rules", "/roles/r001", "/scripts/s001", "/terms/day", "/roles/r99999"]) {
    assert.deepEqual(await read(address), ['class="hide-site-header"', "wiki"], address);
  }
  assert.deepEqual(await read("/"), ["", "home"]);
  assert.deepEqual(await read("/notes"), ['class="hide-site-header"', "notes"]);
  for (const search of ["?game=SECRET", "?create=1", "?share=SECRET"]) {
    assert.deepEqual(await read(`/notes${search}`), ['class="hide-site-chrome"', "notes"], search);
  }
  assert.deepEqual(await read("/profile"), ['class="hide-site-header"', "profile"]);
  for (const address of ["/puzzle", "/privacy", "/terms-of-service"]) {
    assert.deepEqual(await read(address), ['class="hide-site-header hide-site-tabs"'], address);
  }
  assert.deepEqual(await read("/no-such-page"), ['class="hide-site-header"']);
  assert.deepEqual(await read("/teams?mine"), ['class="hide-site-header"', "teams"]);
  assert.deepEqual(await read("/teams?id=team-token&edit"), ['class="hide-site-header hide-site-tabs"', "teams"]);
  assert.ok(!(await get("/teams?id=team-token&edit")).text.includes("team-token"), "which team it is stays in the address");
});

test("a game opened from its address, the form and a shared game have their way back before any script has run", async () => {
  for (const search of ["?game=SECRET&panel=share", "?create=1&script=SECRET", "?share=SECRET"]) {
    const { text } = await get(`/notes${search}`);
    assert.match(readApp(text), /^<main id="app">\s*<header [^>]*>\s*<div [^>]*><a [^>]*href="\/notes" aria-label="返回对局列表">[^]*正在加载资料…/, search);
    assert.ok(!text.includes("SECRET"), "what the address names stays in the address");
  }
  for (const address of ["/notes", "/notes?import=1", "/", "/roles?game=SECRET", "/board"]) {
    assert.equal(readApp((await get(address)).text), '<main id="app">', address);
  }
});

// --- the browser's side ---------------------------------------------------------------------------

function fakeElement(tag, attributes = {}) {
  return {
    tag,
    attributes,
    get content() { return this.attributes.content; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    remove() { this.parent.elements = this.parent.elements.filter((element) => element !== this); },
  };
}

function fakeHead() {
  return {
    elements: [],
    append(element) {
      element.parent = this;
      this.elements.push(element);
    },
    querySelector(selector) {
      const [, tag, name, value] = selector.match(/^(\w+)\[([\w-]+)="([^"]+)"\]$/);
      return this.elements.find((element) => element.tag === tag && element.attributes[name] === value) || null;
    },
    read(selector, attribute = "content") {
      return this.querySelector(selector)?.attributes[attribute];
    },
  };
}

// The router in a browser that has just received a page. The pages that need a real DOM are replaced by stubs
// that say which one was drawn.
// Every test needs its own instance of the modules (they keep state), and that takes a path of its own. Copying
// the frontend is the slow part, so there is one copy, renamed for each test (as in catalog-loading.test.js).
let copy = "";
let copies = 0;
function freshCopy() {
  const previous = copy;
  copy = path.join(tempRoot, `browser-${(copies += 1)}`);
  if (previous) {
    fs.renameSync(previous, copy);
    return copy;
  }
  fs.cpSync(path.join(FRONTEND_DIR, "scripts"), copy, { recursive: true });
  fs.writeFileSync(path.join(copy, "package.json"), '{"type":"module"}');
  const stub = (name, exported) => fs.writeFileSync(path.join(copy, "routes", `${name}.js`),
    `import { app } from "../state.js";\nexport function ${exported}() { app.innerHTML = "page:${name}"; }\nexport function startCloudSync() {}\nexport function releaseNotesSheet() {}\n`);
  stub("notes", "renderNotesRoute");
  stub("teams", "mountTeams");
  stub("profile", "mountProfile");
  stub("board", "mountBoard");
  stub("puzzle", "mountPuzzle");
  fs.writeFileSync(path.join(copy, "studio.js"), 'export function mountStudio(root) { root.innerHTML = "page:studio"; }\n');
  return copy;
}

async function openBrowser(t, { pathname, search = "", hash = "", serverPage, html = "", respond = () => null }) {
  const directory = freshCopy();
  const previous = { document: global.document, window: global.window, fetch: global.fetch, error: console.error };
  const previousNavigator = Object.getOwnPropertyDescriptor(global, "navigator");
  Object.defineProperty(global, "navigator", { value: {}, configurable: true, writable: true });
  const app = {
    innerHTML: html,
    dataset: serverPage === undefined ? {} : { serverPage },
    querySelector: (selector) => (app.innerHTML.includes(selector.startsWith("[") ? selector.slice(1, -1) : `class="${selector.slice(1)}"`) ? {} : null),
    querySelectorAll: () => [],
  };
  const location = { origin: "https://opened.example", pathname, search, hash };
  const go = (_state, _title, url) => {
    const next = new URL(url, location.origin);
    Object.assign(location, { pathname: next.pathname, search: next.search, hash: next.hash });
  };
  const head = fakeHead();
  const requests = [];
  const listeners = {};
  const windowListeners = {};
  const idle = [];
  // One of the callbacks loads the notes page: wait for that, its file cannot be removed while it is being read.
  const runIdle = async () => {
    idle.splice(0).forEach((callback) => callback());
    await load("routes/notes.js");
    await settle();
  };
  global.window = {
    clearTimeout,
    setTimeout,
    addEventListener: (type, listener) => (windowListeners[type] ||= []).push(listener),
    scrollTo: () => {},
    requestIdleCallback: (callback) => idle.push(callback),
    history: { replaceState: go, pushState: go },
    location,
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  global.document = {
    title: "",
    head,
    createElement: (tag) => fakeElement(tag),
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    body: { classList: { toggle: () => {} } },
    querySelector: (selector) => (selector === "#app" ? app : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  global.fetch = async (url) => {
    requests.push(url);
    const body = respond(url);
    return body ? { ok: true, status: 200, json: async () => structuredClone(body) } : { ok: false, status: 404 };
  };
  console.error = () => {};
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  t.after(() => {
    const { error, ...globals } = previous;
    Object.assign(global, globals);
    console.error = error;
    if (previousNavigator) Object.defineProperty(global, "navigator", previousNavigator);
    else delete global.navigator;
  });
  const router = await load("router.js");
  const { state } = await load("state.js");
  return { app, head, listeners, load, location, requests, router, runIdle, state, windowListeners };
}

async function settle() {
  for (let turn = 0; turn < 50; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function until(condition) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, "the page was not drawn");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const emptyCatalog = { rules: [], scripts: [], roles: [], jinxes: [], terms: [] };

test("server and router agree on every address", async (t) => {
  const { app, load, location, router, state } = await openBrowser(t, { pathname: "/" });
  const { DETAIL_KINDS, PAGE_ROUTES } = await load("page-routes.js");
  Object.assign(state.catalog, { homeLoaded: true, bootstrapLoaded: true, fullLoaded: true });
  Object.assign(state, {
    scripts: [{ id: "s001", name: "上架板子", detail: {} }],
    roles: [{ id: "r001", name: "占卜师", type: "townsfolk", scriptIds: [], detail: {}, abilityData: {} }],
    terms: [{ id: "day", name: "白天", category: "流程", detail: {} }],
  });
  const pages = [...PAGE_ROUTES.map((route) => route.path), "/index.html", "/notes/", "/roles/r001", "/scripts/s001", "/terms/day"];
  assert.deepEqual(DETAIL_KINDS.map((kind) => pages.some((page) => page.startsWith(`/${kind}/`))), [true, true, true]);
  const notPages = ["/no-such-page", "/notes/x", "/roles/r001/x", "/jinxes", "/club", "/Notes"];
  const malformed = ["/roles/%E0", "/%"]; // no valid UTF-8, no valid escape: the server answers 400 before it looks for a page

  for (const pathname of [...pages, ...notPages, ...malformed]) {
    app.innerHTML = "";
    location.pathname = pathname;
    await router.renderRoute();
    const { status } = await get(pathname);
    assert.notEqual(app.innerHTML, "", pathname);
    assert.equal(/页面不存在/.test(app.innerHTML), !pages.includes(pathname), `router: ${pathname}`);
    assert.equal(status, pages.includes(pathname) ? 200 : malformed.includes(pathname) ? 400 : 404, `server: ${pathname}`);
  }
});

test("every page the frontend links to is in the route table", async () => {
  const { matchRoute } = await import("../frontend/scripts/page-routes.js");
  const files = fs.readdirSync(FRONTEND_DIR, { recursive: true }).map(String).filter((file) => /\.(js|html)$/.test(file));
  const links = new Set();
  files.forEach((file) => {
    const source = fs.readFileSync(path.join(FRONTEND_DIR, file), "utf8");
    for (const [, link] of source.matchAll(/(?:href="|navigate(?:To)?\("|replaceState\(\{\}, "", "|location\.replace\(")(\/[a-z-]*)(?=["?#])/g)) {
      links.add(link);
    }
  });
  links.delete("/assets");
  assert.ok(links.size >= 7, [...links].join(" "));
  links.forEach((link) => assert.notEqual(matchRoute(link).page, "not-found", link));
});

test("titles the notes page sets itself are the ones the server sends", async () => {
  const { getPageMeta } = await import("../frontend/scripts/page-meta.js");
  const read = (file) => fs.readFileSync(path.join(FRONTEND_DIR, "scripts", "notes", file), "utf8");
  const notes = { page: "notes", path: "/notes" };
  assert.ok(read("notes-home-render.js").includes(`document.title = "${getPageMeta(notes).title}";`));
  assert.ok(read("notes-share-render.js").includes(`document.title = "${getPageMeta(notes, "?share=x").title}";`));
  const { SITE_DESCRIPTION } = await import("../frontend/scripts/page-meta.js");
  assert.ok(fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8").includes(`content="${SITE_DESCRIPTION}"`));
});

const fortuneTeller = {
  id: "r001", name: "占卜师", type: "townsfolk", ability: "选择两名玩家。", scriptIds: [], detail: {}, abilityData: {},
  related: { scripts: [], roles: [], terms: [] },
};

test("the page the server sent stays as it is: it waits for nothing and is not drawn again", async (t) => {
  let respond = (url) => url === "/api/roles/r001" && fortuneTeller;
  const { app, location, requests, router, runIdle, state } = await openBrowser(t, {
    pathname: "/roles/r001/", serverPage: "/roles/r001", html: "SERVER PAGE", respond: (url) => respond(url),
  });
  document.title = "SERVER TITLE";
  const nav = ["home", "wiki", "notes"].map((name) => ({ ...fakeElement("a"), dataset: { nav: name } }));
  document.querySelectorAll = (selector) => (selector === ".nav a[data-nav]" ? nav : []);
  router.startApp();
  assert.equal(app.innerHTML, "SERVER PAGE", "not replaced by 正在加载资料…");
  assert.deepEqual(nav.map((link) => link.attributes["aria-current"]), [undefined, "page", undefined]);
  await settle();
  assert.equal(app.innerHTML, "SERVER PAGE");
  assert.equal(state.currentPath, "/roles/r001/");
  assert.deepEqual(requests, [], "nothing before the browser is idle");
  assert.equal("serverPage" in app.dataset, false, "only for the first page");

  // Then its item is fetched, for coming back to the page: that needs no network any more.
  await runIdle();
  assert.deepEqual(requests, ["/api/roles/r001"]);
  assert.deepEqual([app.innerHTML, document.title], ["SERVER PAGE", "SERVER TITLE"]);
  respond = (url) => url === "/api/catalog" && { ...emptyCatalog, roles: [{ id: "r001", name: "占卜师", type: "townsfolk", scriptIds: [] }] };
  location.pathname = "/roles";
  await router.renderRoute();
  assert.deepEqual(requests, ["/api/roles/r001", "/api/catalog"]);
  location.pathname = "/roles/r001";
  await router.renderRoute();
  assert.match(app.innerHTML, /<h1>占卜师<\/h1>[\s\S]*选择两名玩家。/);
  assert.doesNotMatch(app.innerHTML, /详细资料暂时没取到/);
  assert.equal(requests.length, 2);
});

test("opening the home page asks for its own few rows, not for the catalog", async (t) => {
  const homeScripts = [{ id: "s001", name: "暗流涌动", level: "入门", tags: ["推荐首局"], text: "一句介绍。", image: "", art: ["banner"], bannerSize: [1080, 317] }];
  const { app, requests, router, runIdle, state } = await openBrowser(t, {
    pathname: "/",
    respond: (url) => url === "/api/home" && { rules: [], homeScripts, counts: { roles: 3744, scripts: 919, jinxes: 1, terms: 32 } },
  });
  const early = [];
  document.addEventListener = (type, listener, isCapture) => { if (isCapture === true && /^(pointerdown|mousedown|click)$/.test(type)) early.push(type); };
  router.startApp();
  assert.deepEqual(early, ["pointerdown", "mousedown", "click"], "double-tap.js watches from the first page on");
  await until(() => app.innerHTML.includes("home-hero"));
  await runIdle();
  assert.deepEqual(requests, ["/api/home"]);
  assert.match(app.innerHTML, /href="\/roles" data-link>角色 <span>3744<\/span>/);
  assert.match(app.innerHTML, /href="\/scripts\/s001" data-link>[\s\S]*暗流涌动[\s\S]*一句介绍。/);
  assert.match(app.innerHTML, /class="script-card-image" src="\/assets\/scripts\/art\/s001-banner-small\.webp"/);
  assert.deepEqual([state.scripts, state.catalog.bootstrapLoaded], [[], false], "three rows are not the collection");
});

test("legal pages: the server's page stays; from a link, or from the shell offline, the browser draws the same", async (t) => {
  const { app, location, requests, router } = await openBrowser(t, { pathname: "/privacy", serverPage: "/privacy", html: "SERVER PAGE" });
  router.startApp();
  await settle();
  assert.equal(app.innerHTML, "SERVER PAGE");
  for (const [address, title] of [["/terms-of-service", "使用条款"], ["/privacy", "隐私政策"]]) {
    location.pathname = address;
    await router.renderRoute();
    const { text } = await get(address);
    assert.equal(`<main id="app" data-server-page="${address}">${app.innerHTML}`, readApp(text));
    assert.equal(document.title, `${title} · 血染钟楼对局房间`);
  }
  assert.deepEqual(requests, [], "no data to wait for");
});

test("legal pages: a link to another section loads nothing and draws nothing, it only unfolds that section", async (t) => {
  const { text } = await get("/privacy");
  const html = readApp(text).replace(/^<main[^>]*>/, "");
  const { app, location, router } = await openBrowser(t, { pathname: "/privacy", serverPage: "/privacy", html });
  const { requestAnimationFrame } = global;
  t.after(() => { global.requestAnimationFrame = requestAnimationFrame; });
  const done = [];
  global.requestAnimationFrame = (callback) => callback();
  document.querySelector = (selector) => selector.startsWith("#") && {
    closest: () => ({ setAttribute: (name) => done.push(`${name} ${selector}`) }),
    scrollIntoView: () => done.push(`scroll to ${selector}`),
  };
  router.startApp();
  await settle();

  // Not awaited: on a slow or broken connection there is nothing to wait for.
  location.hash = "#services";
  const opened = router.renderRoute();
  assert.deepEqual(done.splice(0), ["open #services", "scroll to #services"]);
  await opened;
  await router.renderRoute({ returning: true });
  assert.deepEqual(done, [], "going back: the browser returns to the link by itself");
  assert.equal(app.innerHTML, html);

  // Pressed twice while the page is still loading: the second press must not take the page before for this one.
  Object.assign(location, { pathname: "/terms-of-service", hash: "" });
  await Promise.all([router.renderRoute(), router.renderRoute()]);
  assert.match(app.innerHTML, /<h1>使用条款<\/h1>/);
});

test("opening and closing the printed sheet of a script (#sheet) draws nothing and asks for nothing", async (t) => {
  const { app, location, requests, router } = await openBrowser(t, { pathname: "/scripts/s001", serverPage: "/scripts/s001", html: "SERVER PAGE" });
  router.startApp();
  await settle();
  location.hash = "#sheet";
  await router.renderRoute();
  await router.renderRoute({ returning: true });
  assert.deepEqual([app.innerHTML, requests], ["SERVER PAGE", []]);
});

const sheetScript = { id: "s001", name: "甲", status: "published", art: ["sheet"], roleIds: [], detail: {}, related: { roles: [], jinxes: [], terms: [] } };

// A script's page in a browser that can show a dialog. `sheets` are the ones on screen.
async function openSheetPage(t, options) {
  const sheets = [];
  const page = await openBrowser(t, { pathname: "/scripts/s001", respond: (url) => url === "/api/scripts/s001" && sheetScript, ...options });
  const link = { dataset: { scriptSheet: "甲" }, getAttribute: () => "/assets/scripts/art/s001-sheet.webp" };
  const { querySelector } = page.app;
  page.app.querySelector = (selector) => (selector === "a[data-script-sheet]" ? (page.app.innerHTML.includes("data-script-sheet=") ? link : null) : querySelector(selector));
  const { createElement } = document;
  document.createElement = (tag) => (tag !== "dialog" ? createElement(tag) : {
    setAttribute() {}, addEventListener() {}, showModal() {}, close() {},
    querySelector: () => ({ addEventListener() {} }),
    remove() { sheets.splice(sheets.indexOf(this), 1); },
  });
  document.body.append = (sheet) => sheets.push(sheet);
  // What a click on 看原版角色表 comes to: [the browser is kept from following the link, the hash, sheets on screen].
  const click = async (keys = {}) => {
    let prevented = false;
    const target = { closest: (selector) => (selector === "a[data-script-sheet]" ? link : null) };
    page.listeners.click.forEach((listener) => listener({ target, preventDefault: () => { prevented = true; }, ...keys }));
    await settle();
    return [prevented, page.location.hash, sheets.length];
  };
  return { ...page, click, sheets };
}
const sheetPage = { serverPage: "/scripts/s001", html: '<a data-script-sheet="甲">' };

test("看原版角色表 opens on top of the page; with Ctrl or the like held down the browser opens the picture itself", async (t) => {
  const { click, listeners, router } = await openSheetPage(t, sheetPage);
  router.startApp();
  await settle();
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
    assert.deepEqual(await click({ [key]: true }), [false, "", 0], key);
  }
  assert.equal(listeners.auxclick, undefined, "a click with the middle button is one of these, and nobody listens");
  assert.deepEqual(await click(), [true, "#sheet", 1]);
});

test("an address with #sheet opens the sheet, on the page the server sent and on one drawn here", async (t) => {
  for (const [name, options] of [["sent", sheetPage], ["drawn", {}]]) {
    await t.test(name, async (t) => {
      const { app, router, sheets } = await openSheetPage(t, { hash: "#sheet", ...options });
      router.startApp();
      await until(() => app.innerHTML.includes("data-script-sheet="));
      await settle();
      assert.equal(sheets.length, 1);
      assert.match(sheets[0].innerHTML, /src="\/assets\/scripts\/art\/s001-sheet\.webp"/);
    });
  }
});

test("leaving the page takes the sheet away before the next page is there", async (t) => {
  const { app, click, location, router, sheets } = await openSheetPage(t, sheetPage);
  router.startApp();
  await settle();
  await click();
  assert.equal(sheets.length, 1);
  Object.assign(location, { pathname: "/privacy", hash: "" });
  const leaving = router.renderRoute();
  assert.equal(sheets.length, 0);
  await leaving;
  assert.match(app.innerHTML, /<h1>隐私/);
});

test("data-saver mode: the item is fetched, the notes page is not", async (t) => {
  const { requests, router, runIdle } = await openBrowser(t, { pathname: "/roles/r001", serverPage: "/roles/r001", html: "SERVER PAGE" });
  navigator.connection = { saveData: true };
  let idle = 0;
  const { requestIdleCallback } = window;
  window.requestIdleCallback = (callback) => { idle += 1; requestIdleCallback(callback); };
  router.startApp();
  await runIdle();
  assert.equal(idle, 1);
  assert.deepEqual(requests, ["/api/roles/r001"]);
});

test("a not-found page of the server stays too, and what does not exist is not asked for", async (t) => {
  for (const [pathname, serverPage] of [["/no-such-page", ""], ["/roles/r99999", "/roles/r99999"]]) {
    await t.test(pathname, async (t) => {
      const html = '<section class="not-found">SERVER 404</section>';
      const { app, requests, router, runIdle } = await openBrowser(t, { pathname, serverPage, html });
      router.startApp();
      await runIdle();
      assert.equal(app.innerHTML, html);
      assert.deepEqual(requests, []);
    });
  }
});

test("the offline copy of the shell, and a page meant for another address, are drawn as before", async (t) => {
  const role = { id: "r001", name: "占卜师", type: "townsfolk", ability: "选择两名玩家。", scriptIds: [], detail: {}, abilityData: {} };
  await t.test("no page in the shell", async (t) => {
    const { app, requests, router } = await openBrowser(t, {
      pathname: "/roles/r001", respond: (url) => url === "/api/roles/r001" && { ...role, related: { scripts: [], roles: [], terms: [] } },
    });
    router.startApp();
    assert.match(app.innerHTML, /正在加载资料…/);
    await until(() => /<h1>占卜师<\/h1>/.test(app.innerHTML));
    assert.ok(requests.includes("/api/roles/r001"));
  });
  await t.test("a login link opened at a page goes on to /notes", async (t) => {
    const { app, location, router } = await openBrowser(t, {
      pathname: "/roles/r001", hash: "#access_token=x", serverPage: "/roles/r001", html: "SERVER PAGE", respond: () => emptyCatalog,
    });
    router.startApp();
    assert.equal(location.pathname, "/notes");
    assert.match(app.innerHTML, /正在加载资料…/);
    await until(() => app.innerHTML === "page:notes");
  });
  await t.test("back from Google at /notes: the login card on /profile, without the code in the address", async (t) => {
    const { app, location, router } = await openBrowser(t, { pathname: "/notes", search: "?code=x", respond: () => emptyCatalog });
    router.startApp();
    assert.deepEqual([location.pathname, location.search, location.hash], ["/profile", "", "#account"]);
    await until(() => app.innerHTML === "page:profile");
  });
});

test("a game opened from its address has no navigation from the start; when the page does not come, all of it is there", async (t) => {
  const open = async (t, search, respond) => {
    const page = await openBrowser(t, { pathname: "/notes", search, respond });
    const hidden = new Set();
    document.body.classList.toggle = (name, on) => name.startsWith("hide-") && (on ? hidden.add(name) : hidden.delete(name));
    return { ...page, hidden: () => [...hidden], start: () => page.router.startApp() };
  };
  const back = /href="\/notes" aria-label="返回对局列表"/;

  await t.test("until it is drawn", async (t) => {
    const { app, hidden, start } = await open(t, "?game=g1", () => emptyCatalog);
    start();
    assert.deepEqual(hidden(), ["hide-site-chrome"]);
    assert.match(app.innerHTML, back);
    await until(() => app.innerHTML === "page:notes");
  });
  await t.test("the list of games", async (t) => {
    const { app, hidden, start } = await open(t, "", () => emptyCatalog);
    start();
    assert.deepEqual(hidden(), ["hide-site-header"]);
    assert.doesNotMatch(app.innerHTML, back);
    await until(() => app.innerHTML === "page:notes");
  });
  await t.test("no data", async (t) => {
    const { app, hidden, load, start } = await open(t, "?game=g1");
    await load("routes/notes.js");
    global.fetch = () => new Promise((resolve) => setTimeout(resolve, 50, { ok: false, status: 503 }));
    start();
    assert.deepEqual(hidden(), ["hide-site-chrome"]);
    await until(() => /加载失败/.test(app.innerHTML));
    assert.deepEqual(hidden(), []);
  });
  await t.test("no script for the page", async (t) => {
    const { app, hidden, start } = await open(t, "?game=g1", () => emptyCatalog);
    const file = path.join(copy, "routes", "notes.js");
    const stub = fs.readFileSync(file);
    t.after(() => fs.writeFileSync(file, stub));
    fs.writeFileSync(file, 'throw new Error("not there");');
    start();
    assert.deepEqual(hidden(), ["hide-site-chrome"]);
    await until(() => /对局页面没能打开/.test(app.innerHTML));
    assert.deepEqual(hidden(), []);
  });
});

test("changing pages in the browser brings title, description, canonical address and robots along", async (t) => {
  const { app, head, location, router, state } = await openBrowser(t, { pathname: "/roles/r001" });
  // As the server sent it, at an address that is not the one it was opened at.
  head.append(fakeElement("meta", { property: "og:image", content: "https://botc.example/assets/icons/icon-512.png" }));
  head.append(fakeElement("meta", { name: "description", content: "旧的说明" }));
  Object.assign(state.catalog, { homeLoaded: true, bootstrapLoaded: true, fullLoaded: true });
  Object.assign(state, {
    scripts: [{ id: "s001", name: "上架", status: "published" }, { id: "s002", name: "草稿", status: "draft" }],
    roles: [
      { id: "r001", name: "占卜师", type: "townsfolk", ability: "选择两名玩家。", scriptIds: ["s001", "s002"], detail: {}, abilityData: {} },
      { id: "r003", name: "草稿角色", type: "minion", ability: "", scriptIds: ["s002"], detail: {}, abilityData: {} },
    ],
  });
  const open = async (pathname, search = "") => {
    Object.assign(location, { pathname, search });
    await router.renderRoute();
    return {
      title: document.title,
      canonical: head.read('link[rel="canonical"]', "href"),
      ogUrl: head.read('meta[property="og:url"]'),
      robots: head.read('meta[name="robots"]'),
    };
  };

  assert.deepEqual(await open("/roles/r001"), {
    title: "占卜师 · 血染钟楼百科",
    canonical: "https://botc.example/roles/r001",
    ogUrl: "https://botc.example/roles/r001",
    robots: undefined,
  });
  assert.equal(head.read('meta[name="description"]'), "占卜师是《上架》《草稿》中的镇民。能力：选择两名玩家。");
  assert.equal((await open("/roles/r003")).robots, "noindex");
  assert.deepEqual(await open("/notes", "?share=SECRET"), {
    title: "收到的对局 · 对局房间", canonical: undefined, ogUrl: undefined, robots: "noindex",
  });
  assert.equal(app.innerHTML, "page:notes");
  assert.deepEqual(await open("/teams", "?id=SECRET"), {
    title: "组队大厅 · 血染钟楼对局房间", canonical: undefined, ogUrl: undefined, robots: "noindex",
  });
  assert.ok(!JSON.stringify(head.elements.map((element) => element.attributes)).includes("SECRET"));
  assert.deepEqual(await open("/roles"), {
    title: "角色目录 · 血染钟楼百科", canonical: "https://botc.example/roles", ogUrl: "https://botc.example/roles", robots: undefined,
  });
  assert.equal((await open("/no-such-page")).title, "未找到 · 血染钟楼百科");
  assert.equal((await open("/")).title, "血染钟楼对局房间");
  const keys = head.elements.map(({ tag, attributes }) => `${tag} ${attributes.name || attributes.property || attributes.rel}`);
  assert.equal(new Set(keys).size, keys.length, "no tag is there twice");
});

// The encyclopedia as the browser has it once it has loaded: a script, a role and a term.
function fillCatalog(state) {
  Object.assign(state.catalog, { homeLoaded: true, bootstrapLoaded: true, fullLoaded: true });
  Object.assign(state, {
    scripts: [{ id: "s001", name: "上架板子", detail: {} }],
    roles: [{ id: "r001", name: "占卜师", type: "townsfolk", scriptIds: [], detail: {}, abilityData: {} }],
    terms: [{ id: "day", name: "白天", category: "流程", detail: {} }],
  });
}

test("back at a page the reader is where they left it; a page opened from a link starts at its top", async (t) => {
  const { location, router, state, windowListeners } = await openBrowser(t, { pathname: "/roles" });
  fillCatalog(state);
  window.scrollTo = ({ top }) => { window.scrollY = top; };
  const scroll = (top) => {
    window.scrollY = top;
    windowListeners.scroll.forEach((listener) => listener());
  };
  const open = async (pathname, hash = "") => {
    Object.assign(location, { pathname, hash });
    await router.renderRoute();
    return window.scrollY;
  };
  const goTo = async (pathname, hash = "") => {
    Object.assign(location, { pathname, hash });
    scroll(77); // some browsers move the page before they say so
    windowListeners.popstate.forEach((listener) => listener({ stopImmediatePropagation() {} }));
    await settle();
    return window.scrollY;
  };

  assert.equal(await open("/roles"), 0);
  scroll(900);
  assert.equal(await open("/roles/r001"), 0);
  scroll(200);
  assert.equal(await open("/scripts/s001"), 0);
  scroll(0);
  assert.equal(await open("/scripts", "#studio"), 0);
  assert.equal(await open("/roles"), 0, "the entry in the navigation opens it anew");
  scroll(500);
  assert.equal(await open("/terms"), 0);
  assert.equal(await goTo("/roles"), 500);
  assert.equal(await goTo("/scripts", "#studio"), 0, "自制剧本 and the directory at the same path are two places");
  assert.equal(await goTo("/roles/r001"), 200);
});

test("角色 / 板子 / 术语 / 规则: each tab leads back to where the reader was on it, the tab of the page on screen to its top", async (t) => {
  const { app, listeners, location, router, state } = await openBrowser(t, { pathname: "/roles" });
  fillCatalog(state);
  window.scrollTo = ({ top }) => { window.scrollY = top; };
  const tap = async (href) => {
    const [, attributes] = app.innerHTML.match(new RegExp(`<a href="${href}" data-link([^>]*)>`));
    const link = {
      href: `${location.origin}${href}`,
      hasAttribute: () => false,
      matches: (selector) => selector === ".wiki-tabs a:not([aria-current])" && !attributes.includes("aria-current"),
    };
    const target = { closest: (selector) => (selector === "a[data-link]" ? link : null) };
    listeners.click.forEach((listener) => listener({ target, preventDefault: () => {} }));
    await settle();
    return [location.pathname, window.scrollY];
  };
  await router.renderRoute();
  // Set without the event: on a busy phone it comes after the tap.
  window.scrollY = 900;
  assert.deepEqual(await tap("/scripts"), ["/scripts", 0], "not opened before");
  window.scrollY = 300;
  assert.deepEqual(await tap("/rules"), ["/rules", 0]);
  window.scrollY = 40;
  assert.deepEqual(await tap("/roles"), ["/roles", 900]);
  assert.deepEqual(await tap("/scripts"), ["/scripts", 300]);
  assert.deepEqual(await tap("/rules"), ["/rules", 40]);
  assert.deepEqual(await tap("/rules"), ["/rules", 0]);
  assert.deepEqual(await tap("/roles"), ["/roles", 900]);
  assert.deepEqual(await tap("/rules"), ["/rules", 0], "where they were last");
});

test("自制剧本 opens at /scripts#studio, and a shared script at the address it was sent with; not at other pages", async (t) => {
  const { app, location, requests, router, state } = await openBrowser(t, { pathname: "/scripts" });
  const classes = new Set();
  document.body.classList.toggle = (name, on) => (on ? classes.add(name) : classes.delete(name));
  fillCatalog(state);
  for (const [pathname, hash, isStudio] of [
    ["/scripts", "#studio", true],
    ["/scripts", "", false],
    ["/scripts", "#studio=name=%E5%89%A7%E6%9C%AC&ids=r001%2Cr002", true],
    ["/scripts/", "#studio", true],
    ["/roles", "#studio", false],
    ["/scripts/s001", "#studio", false],
  ]) {
    Object.assign(location, { pathname, hash });
    await router.renderRoute();
    assert.equal(app.innerHTML === "page:studio", isStudio, `${pathname}${hash}`);
    assert.equal(document.title === "自制剧本 · 血染钟楼百科", isStudio, `${pathname}${hash}`);
    assert.deepEqual([...classes], isStudio ? ["hide-site-header", "hide-site-tabs"] : ["hide-site-header"], `${pathname}${hash}`);
  }
  assert.deepEqual(requests, []);
});

test("返回 of a detail page: on a phone to the page before if the site has one, else to the directory", async (t) => {
  const { app, listeners, location, router, state } = await openBrowser(t, { pathname: "/roles/r001" });
  fillCatalog(state);
  let isPhone = true;
  let wentBack = 0;
  window.matchMedia = () => ({ matches: isPhone });
  window.history.back = () => { wentBack += 1; };
  await router.renderRoute();
  const [, href] = app.innerHTML.match(/<a class="back-link" href="([^"]+)" data-link data-back>/);
  const click = async (keys = {}) => {
    location.pathname = "/roles/r001";
    let prevented = false;
    const link = { href: `${location.origin}${href}`, hasAttribute: (name) => name === "data-back" };
    const target = { closest: (selector) => (selector === "a[data-link]" ? link : null) };
    listeners.click.forEach((listener) => listener({ target, preventDefault: () => { prevented = true; }, ...keys }));
    await settle();
    return [prevented, wentBack, location.pathname];
  };

  window.history.state = null; // opened from a search engine
  assert.deepEqual(await click(), [true, 0, "/roles"]);
  window.history.state = { inside: true };
  assert.deepEqual(await click(), [true, 1, "/roles/r001"], "the browser changes the address, and says so with popstate");
  isPhone = false;
  assert.deepEqual(await click(), [true, 1, "/roles"], "on a wide screen it names the directory");
  assert.deepEqual(await click({ ctrlKey: true }), [false, 1, "/roles/r001"], "a new tab is the browser's business");
});

test("data-replace: the new address takes the place of the one on screen, so one step back leaves", async (t) => {
  const { listeners, location, router, state } = await openBrowser(t, { pathname: "/roles" });
  fillCatalog(state);
  await router.renderRoute();
  const steps = [];
  const go = (name) => (entry, title, url) => { steps.push([name, entry, url]); location.pathname = url; };
  Object.assign(window.history, { state: { inside: true }, pushState: go("push"), replaceState: go("replace") });
  const click = async (href, isReplacing) => {
    const link = { href: `${location.origin}${href}`, hasAttribute: (name) => isReplacing && name === "data-replace", matches: () => false };
    const target = { closest: (selector) => (selector === "a[data-link]" ? link : null) };
    listeners.click.forEach((listener) => listener({ target, preventDefault: () => {} }));
    await settle();
  };
  await click("/scripts", true);
  await click("/terms", false);
  window.history.state = null; // opened from a bookmark: replacing it does not make up a page before
  await click("/roles", true);
  assert.deepEqual(steps, [["replace", { inside: true }, "/scripts"], ["push", { inside: true }, "/terms"], ["replace", null, "/roles"]]);
});

test("a page that could not be loaded keeps its address, with a title that says so", async (t) => {
  const { app, head, router } = await openBrowser(t, { pathname: "/roles" });
  router.startApp();
  await until(() => /加载失败/.test(app.innerHTML));
  assert.equal(document.title, "资料加载失败 · 血染钟楼百科");
  assert.equal(head.read('link[rel="canonical"]', "href"), "https://opened.example/roles");
  assert.equal(head.read('meta[name="robots"]'), undefined, "a passing failure must not take a page out of the index");
});

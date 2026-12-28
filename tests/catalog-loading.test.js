// 百科资料的加载：失败的详情请求可以重试、离线时回退到全量资料；请求挂起几秒后改用本机存着的资料；慢请求
// 回来不能盖住后来打开的页面。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const { structuredClone } = global; // one test takes it away from the page
const role = { id: "r1", name: "占卜师", type: "townsfolk", ability: "选择两名玩家。", scriptIds: [], scriptNames: [] };
const bootstrap = { rules: [], scripts: [], roles: [role], jinxes: [], terms: [] };
const detail = { ...role, detail: "完整说明", abilityData: { abilityMeta: {} } };

// Every test needs its own instance of the modules (they keep state), and that takes a path of its own. Copying
// the frontend is the slow part, so there is one copy, renamed for each test.
let copy = "";
let copies = 0;

function freshCopy() {
  const previous = copy;
  copy = path.join(os.tmpdir(), `botc-catalog-loading-${process.pid}-${(copies += 1)}`);
  if (previous) {
    fs.renameSync(previous, copy);
  } else {
    fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), copy, { recursive: true });
    fs.writeFileSync(path.join(copy, "package.json"), '{"type":"module"}');
  }
  return copy;
}

test.after(async () => {
  if (copy) await removeTempDirectory(copy);
});

// respond(pathname, init) returns the JSON body (null: 404), a promise of it, or throws like a dropped connection.
// stored: the Service Worker's data cache on this device, by URL, also as promises; reads: the URLs read from it.
// expire() ends the 3-second waits, forget() the half minute that the stored copy is kept.
async function loadFrontend(t, respond, { stored = {} } = {}) {
  const directory = freshCopy();
  const previous = {
    document: global.document,
    window: global.window,
    fetch: global.fetch,
    setTimeout: global.setTimeout,
    error: console.error,
  };
  const reads = [];
  const browser = {
    navigator: { serviceWorker: {} },
    caches: {
      open: async () => ({
        match: async (url) => {
          reads.push(url);
          const body = await stored[url];
          return body && { json: async () => structuredClone(body) };
        },
      }),
    },
  };
  const previousBrowser = Object.keys(browser).map((key) => [key, Object.getOwnPropertyDescriptor(global, key)]);
  Object.entries(browser).forEach(([key, value]) =>
    Object.defineProperty(global, key, { value, configurable: true, writable: true }));
  const app = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  const requests = [];
  const timers = { 3000: [], 30000: [] };
  global.setTimeout = (callback, ms, ...args) =>
    timers[ms] ? timers[ms].push(callback) && {} : previous.setTimeout(callback, ms, ...args);
  const expire = () => timers[3000].splice(0).forEach((callback) => callback());
  const forget = () => timers[30000].splice(0).forEach((callback) => callback());
  global.window = {
    clearTimeout,
    setTimeout,
    addEventListener: () => {},
    scrollTo: () => {},
    history: { replaceState: () => {}, pushState: () => {} },
    location: { pathname: "/", search: "", hash: "" },
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  global.document = {
    title: "",
    addEventListener: () => {},
    body: { classList: { toggle: () => {} } },
    querySelector: (selector) => (selector === "#app" ? app : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  global.fetch = async (pathname, init) => {
    requests.push(pathname);
    const body = await respond(pathname, init);
    return body === null ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  console.error = () => {};
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  t.after(() => {
    const { error, ...globals } = previous;
    Object.assign(global, globals);
    console.error = error;
    previousBrowser.forEach(([key, descriptor]) =>
      descriptor ? Object.defineProperty(global, key, descriptor) : delete global[key]);
  });
  return { app, expire, forget, reads, requests, load };
}

// Lets everything that does not wait for the network or a timer finish.
async function settle() {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// A request the server takes and does not answer until release(body) is called.
function hangingRequest() {
  let release;
  const answer = new Promise((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

const offline = () => {
  throw new TypeError("Failed to fetch");
};

test("a detail request that failed is asked again on the next visit", async (t) => {
  let online = false;
  const { load, requests } = await loadFrontend(t, (pathname) => {
    if (pathname === "/api/bootstrap") return bootstrap;
    return online && pathname === "/api/roles/r1" ? detail : offline();
  });
  const { ensureCatalogDetail } = await load("catalog-data.js");

  await assert.rejects(ensureCatalogDetail("roles", "r1"), /Failed to fetch/);
  online = true;
  assert.equal((await ensureCatalogDetail("roles", "r1")).detail, "完整说明");
  assert.equal(requests.filter((pathname) => pathname === "/api/roles/r1").length, 2);
});

test("offline, a detail page is read from the cached full catalog", async (t) => {
  const { load } = await loadFrontend(t, (pathname) => {
    if (pathname === "/api/bootstrap") return bootstrap;
    return pathname === "/api/encyclopedia" ? { ...bootstrap, roles: [detail] } : offline();
  });
  const { ensureCatalogDetail } = await load("catalog-data.js");

  assert.equal((await ensureCatalogDetail("roles", "r1")).detail, "完整说明");
  assert.equal(await ensureCatalogDetail("roles", "missing"), null, "an unknown id is not found, not an error");
});

// What the server sends since the slimming: tables as columns, and single items with `related`.
const { buildCatalogData, buildDetailsData, buildRelated } = require("../backend/data/catalog-payloads.js");

const library = {
  rules: [],
  scripts: [
    { id: "s1", name: "甲板", status: "published", roleIds: ["r1", "r2"], detail: { roles: "" } },
    { id: "s2", name: "乙板", status: "draft", roleIds: ["r1"], detail: { roles: "" } },
  ],
  roles: [
    {
      id: "r1", name: "占卜师", type: "townsfolk", ability: "选择两名玩家。", keywords: "中毒", scriptIds: ["s1", "s2"],
      detail: { overview: "完整说明", relatedRoleIds: ["r2"] }, abilityData: { abilityMeta: {} },
    },
    { id: "r2", name: "小恶魔", type: "demon", ability: "杀人。", scriptIds: ["s1"], detail: { overview: "恶魔" }, abilityData: {} },
  ],
  jinxes: [],
  terms: [{ id: "t1", name: "中毒", category: "状态", detail: {} }],
};
const current = (pathname) => {
  if (pathname === "/api/catalog") return buildCatalogData(library);
  if (pathname === "/api/details") return buildDetailsData(library);
  return null;
};
const roleWithRelated = {
  ...library.roles[0],
  related: {
    scripts: [{ id: "s1", name: "甲板", status: "published" }, { id: "s2", name: "乙板", status: "draft" }],
    roles: [{ id: "r2", name: "小恶魔", type: "demon" }],
    terms: [{ id: "t1", name: "中毒", category: "状态" }],
  },
};

test("a detail page opened from a link asks for that item only, and shows the names that came with it", async (t) => {
  const { app, load, requests } = await loadFrontend(t, (pathname) =>
    pathname === "/api/roles/r1" ? roleWithRelated : offline());
  const router = await load("router.js");
  const { state } = await load("state.js");
  window.location.pathname = "/roles/r1";
  await router.renderRoute();

  assert.deepEqual(requests, ["/api/roles/r1"]);
  for (const text of ["占卜师", "完整说明", 'href="/roles/r2"', "小恶魔", 'href="/scripts/s1"', "甲板", 'href="/terms/t1"']) {
    assert.ok(app.innerHTML.includes(text), text);
  }
  // Part of the catalog in state would make the next read of a saved game drop its other custom roles.
  assert.deepEqual([state.roles, state.scripts, state.terms], [[], [], []]);
  assert.equal(state.catalog.bootstrapLoaded, false);
});

test("the full catalog comes from the two current endpoints, with details added to the catalog's rows", async (t) => {
  const { load, requests } = await loadFrontend(t, (pathname) => current(pathname) || offline());
  const { ensureFullCatalog, loadBootstrapCatalog } = await load("catalog-data.js");
  const { state } = await load("state.js");

  await loadBootstrapCatalog();
  assert.deepEqual(requests, ["/api/catalog"]);
  assert.equal(state.catalog.fullLoaded, false);
  assert.deepEqual(state.roles.map((role) => role.scriptIds), [["s1", "s2"], ["s1"]]);

  await ensureFullCatalog();
  assert.deepEqual(requests, ["/api/catalog", "/api/details"], "the catalog is not loaded twice");
  assert.equal(state.catalog.fullLoaded, true);
  assert.equal(state.roles[0].detail.overview, "完整说明");
  assert.deepEqual(state.roles[0].abilityData, { abilityMeta: {} });
});

test("a directory opened in a new tab from the search has the words in its search field, and no longer in the address", async (t) => {
  const page = await loadFrontend(t, (pathname) => (pathname === "/api/catalog" ? buildCatalogData(library) : offline()));
  const { state } = await page.load("state.js");
  const router = await page.load("router.js");
  const addresses = [];
  window.history.state = { inside: true };
  window.history.replaceState = (kept, title, address) => {
    addresses.push([kept, address]);
    window.location.hash = "";
  };
  Object.assign(window.location, { pathname: "/roles", hash: `#${new URLSearchParams({ search: "占卜" })}` });
  await router.renderRoute();
  assert.deepEqual([state.roleQuery, state.roleScope], ["占卜", "all"]);
  assert.match(page.app.innerHTML, /id="searchInput" type="search" value="占卜"/);
  assert.deepEqual(addresses, [[{ inside: true }, "/roles"]]);

  state.roleQuery = "";
  await router.renderRoute();
  assert.equal(state.roleQuery, "", "what the reader has changed since then stays");
});

test("when the current endpoints fail, the older ones are used", async (t) => {
  const old = { rules: [], scripts: [], roles: [detail], jinxes: [], terms: [] };
  const { load } = await loadFrontend(t, (pathname) =>
    ["/api/bootstrap", "/api/encyclopedia"].includes(pathname) ? old : offline());
  const { ensureFullCatalog, loadBootstrapCatalog } = await load("catalog-data.js");
  const { state } = await load("state.js");
  await loadBootstrapCatalog();
  assert.equal(state.roles[0].name, "占卜师");
  await ensureFullCatalog();
  assert.equal(state.catalog.fullLoaded, true);
  assert.equal(state.roles[0].detail, "完整说明");
});

test("half of the current catalog is not enough: without details the older full one is used", async (t) => {
  const old = { rules: [], scripts: [], roles: [detail], jinxes: [], terms: [] };
  const { load } = await loadFrontend(t, (pathname) => {
    if (pathname === "/api/catalog") return current(pathname);
    return pathname === "/api/encyclopedia" ? old : offline();
  });
  const { ensureFullCatalog } = await load("catalog-data.js");
  const { state } = await load("state.js");
  await ensureFullCatalog();
  assert.equal(state.catalog.fullLoaded, true);
  assert.equal(state.roles[0].detail, "完整说明");
});

// The library after an update: r3 and t2 are new, r1 has a new text.
const updatedLibrary = {
  ...library,
  roles: [
    { ...library.roles[0], detail: { ...library.roles[0].detail, overview: "更新后的说明" } },
    library.roles[1],
    { id: "r3", name: "新角色", type: "minion", ability: "新能力。", scriptIds: [], detail: { overview: "新说明" }, abilityData: {} },
  ],
  terms: [...library.terms, { id: "t2", name: "新术语", category: "状态", detail: { overview: "新术语说明" } }],
};

test("a catalog and details of different library versions are loaded again, past the HTTP cache", async (t) => {
  let deployed = false;
  const modes = [];
  const { load, requests } = await loadFrontend(t, (pathname, init) => {
    modes.push(init?.cache);
    if (pathname === "/api/catalog") return buildCatalogData(deployed ? updatedLibrary : library);
    return pathname === "/api/details" ? buildDetailsData(updatedLibrary) : offline();
  });
  const { ensureFullCatalog, loadBootstrapCatalog } = await load("catalog-data.js");
  const { state } = await load("state.js");
  await loadBootstrapCatalog();
  deployed = true; // between the role index and the notes page

  await ensureFullCatalog();
  assert.deepEqual(requests, ["/api/catalog", "/api/details", "/api/catalog", "/api/details"]);
  assert.deepEqual(modes, [undefined, undefined, "no-cache", "no-cache"]);
  assert.deepEqual(state.roles.map((role) => role.detail?.overview), ["更新后的说明", "恶魔", "新说明"]);

  await ensureFullCatalog();
  assert.equal(requests.length, 4, "a matching pair is final");
});

test("offline with details older than the catalog: the app opens, and the next visit online completes it", async (t) => {
  let online = false;
  const { app, load, requests } = await loadFrontend(t, (pathname) => {
    if (pathname === "/api/catalog") return buildCatalogData(updatedLibrary);
    if (pathname === "/api/details") return buildDetailsData(online ? updatedLibrary : library);
    return offline();
  });
  const { ensureFullCatalog } = await load("catalog-data.js");
  const router = await load("router.js");
  const { state } = await load("state.js");

  await ensureFullCatalog();
  assert.equal(state.catalog.fullLoaded, true, "the deduction needs this offline");
  assert.deepEqual(state.roles[0].abilityData, { abilityMeta: {} });
  assert.ok(!requests.includes("/api/encyclopedia"), "that request could hang");

  // Only what is new has no details: its page shows what the catalog has.
  for (const [pathname, texts] of [["/roles/r3", ["新角色", "新能力。"]], ["/terms/t2", ["新术语"]], ["/roles/r1", ["完整说明"]]]) {
    window.location.pathname = pathname;
    await router.renderRoute();
    texts.forEach((text) => assert.ok(app.innerHTML.includes(text), `${pathname}: ${text}`));
    assert.equal(app.innerHTML.includes(FAILED_NOTE), pathname !== "/roles/r1", pathname);
    assert.ok(!app.innerHTML.includes("undefined"), pathname);
  }

  online = true;
  await ensureFullCatalog();
  assert.deepEqual(state.roles.map((role) => role.detail?.overview), ["更新后的说明", "恶魔", "新说明"]);
  const count = requests.length;
  await ensureFullCatalog();
  assert.equal(requests.length, count);
});

test("a detail answer without related names waits for the catalog", async (t) => {
  const { app, load, requests } = await loadFrontend(t, (pathname) =>
    pathname === "/api/roles/r1" ? library.roles[0] : current(pathname) || offline());
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  await router.renderRoute();
  assert.deepEqual(requests, ["/api/roles/r1", "/api/catalog"]);
  assert.ok(app.innerHTML.includes("甲板") && app.innerHTML.includes("小恶魔"));
});

test("/teams and /profile open without downloading the ability data", async (t) => {
  const { load, requests } = await loadFrontend(t, (pathname) => current(pathname) || offline());
  const router = await load("router.js");
  for (const page of ["/teams", "/profile"]) {
    window.location.pathname = page;
    await router.renderRoute().catch(() => {}); // drawing needs more of a browser than this test has
  }
  assert.ok(requests.includes("/api/catalog"));
  assert.deepEqual(requests.filter((pathname) => ["/api/details", "/api/encyclopedia"].includes(pathname)), []);
});

const LOADING_NOTE = "详细资料还在获取";
const FAILED_NOTE = "详细资料暂时没取到";
const storedPair = () => ({ "/api/catalog": buildCatalogData(library), "/api/details": buildDetailsData(library) });

test("a detail request that hangs: after a few seconds the page is read from the stored catalog", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, load, requests } = await loadFrontend(t, () => answer, { stored: storedPair() });
  const router = await load("router.js");
  const { state } = await load("state.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  await settle();
  assert.equal(app.innerHTML, "", "the network gets its few seconds first");

  expire();
  await rendering;
  for (const text of ["占卜师", "完整说明", 'href="/roles/r2"', "甲板", 'href="/terms/t1"']) {
    assert.ok(app.innerHTML.includes(text), text);
  }
  assert.ok(!app.innerHTML.includes(LOADING_NOTE));
  assert.deepEqual(requests, ["/api/roles/r1"], "nothing else is downloaded");
  assert.deepEqual([state.roles, state.catalog.bootstrapLoaded, state.catalog.fullLoaded], [[], false, false]);

  // Other pages open at once now, and the answer that comes after all does not draw over them.
  window.location.pathname = "/scripts/s1";
  await router.renderRoute();
  const shown = app.innerHTML;
  assert.ok(shown.includes("甲板"));
  release({ ...roleWithRelated, detail: { ...roleWithRelated.detail, overview: "服务器上的新说明" } });
  await settle();
  assert.equal(app.innerHTML, shown);
  assert.deepEqual(requests, ["/api/roles/r1"]);
  window.location.pathname = "/roles/r1";
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("服务器上的新说明"), "but it is there on the next visit");
});

test("an answer that comes while the stored copy is being read is the one that is shown", async (t) => {
  const network = hangingRequest();
  const cache = hangingRequest();
  const stored = { ...storedPair(), "/api/catalog": cache.answer };
  const { app, expire, load } = await loadFrontend(t, () => network.answer, { stored });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await settle();
  network.release({ ...roleWithRelated, detail: { overview: "服务器上的新说明" } });
  await settle();
  cache.release(buildCatalogData(library));
  await rendering;
  assert.ok(app.innerHTML.includes("服务器上的新说明"));
});

test("an item only the stored copy still has is gone once the server has said so", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, load } = await loadFrontend(t, () => answer, { stored: storedPair() });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));
  release(null);
  await settle();
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("404") && !app.innerHTML.includes("完整说明"));
});

test("script and term pages use the stored catalog too, also the copy an older version left", async (t) => {
  const stored = { "/api/encyclopedia": { ...library, roles: library.roles.map((item) => ({ ...item, scriptNames: ["甲板"] })) } };
  const { app, expire, load, requests } = await loadFrontend(t, () => new Promise(() => {}), { stored });
  const router = await load("router.js");
  window.location.pathname = "/terms/t1";
  const rendering = router.renderRoute();
  expire();
  await rendering;
  assert.ok(app.innerHTML.includes("中毒"));
  window.location.pathname = "/scripts/s1";
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("甲板") && app.innerHTML.includes("小恶魔"));
  assert.deepEqual(requests, ["/api/terms/t1"]);
});

test("a script's page says what the storyteller does at night, wherever it was opened from", async (t) => {
  const nights = {
    ...library,
    scripts: [{ ...library.scripts[0], nightOrder: { first: ["r2", "r1"], other: ["r1"] } }, library.scripts[1]],
    roles: [{ ...library.roles[0], firstNightReminder: "首夜叫醒占卜师。", otherNightReminder: "之后叫醒占卜师。" }, library.roles[1]],
  };
  const [script] = nights.scripts;
  const related = buildRelated("scripts", script, nights, {
    rolesById: new Map(nights.roles.map((item) => [item.id, item])),
    scriptsById: new Map(nights.scripts.map((item) => [item.id, item])),
  });
  const open = async ({ load }, pathname) => {
    window.location.pathname = pathname;
    return (await load("router.js")).renderRoute();
  };
  const readReminders = ({ app }) => ["首夜叫醒占卜师。", "之后叫醒占卜师。"].filter((text) => app.innerHTML.includes(text)).length;

  await t.test("from a link: the texts come with the script", async (t) => {
    const page = await loadFrontend(t, (pathname) => (pathname === "/api/scripts/s1" ? { ...script, related } : offline()));
    await open(page, "/scripts/s1");
    assert.equal(readReminders(page), 2);
  });

  await t.test("from the directory: the rows of the catalog get them, and there are no more rows than before", async (t) => {
    const unknown = { id: "r9", name: "目录里没有的", type: "minion", ability: "", firstNightReminder: "新来的。" };
    const page = await loadFrontend(t, (pathname) => {
      if (pathname === "/api/catalog") return buildCatalogData(nights);
      return pathname === "/api/scripts/s1" ? { ...script, related: { ...related, roles: [...related.roles, unknown] } } : offline();
    });
    const { state } = await page.load("state.js");
    await open(page, "/scripts");
    assert.equal(state.roles.some((item) => "firstNightReminder" in item), false, "the lists do without");
    await open(page, "/scripts/s1");
    assert.equal(readReminders(page), 2);
    assert.deepEqual(state.roles.map((item) => item.id), ["r1", "r2"]);
    assert.deepEqual([state.catalog.fullLoaded, page.requests], [false, ["/api/catalog", "/api/scripts/s1"]]);
  });

  await t.test("from the directory with a server that hangs: out of the copy on this device, into nothing but the page", async (t) => {
    const stored = { "/api/catalog": buildCatalogData(nights), "/api/details": buildDetailsData(nights) };
    const page = await loadFrontend(t, (pathname) => (pathname === "/api/catalog" ? buildCatalogData(nights) : new Promise(() => {})), { stored });
    const { state } = await page.load("state.js");
    await open(page, "/scripts");
    const before = structuredClone(state.roles);
    const opening = open(page, "/scripts/s1");
    await settle();
    page.expire();
    await opening;
    assert.equal(readReminders(page), 2);
    assert.deepEqual(state.roles, before);
  });

  await t.test("with a stored answer from before it had them: the names, and nothing empty or missing in between", async (t) => {
    const older = { ...related, roles: related.roles.map(({ firstNightReminder, otherNightReminder, ...item }) => item) };
    for (const names of [older, { ...older, roles: undefined }]) {
      const page = await loadFrontend(t, (pathname) => {
        if (pathname === "/api/catalog") return buildCatalogData(nights);
        return pathname === "/api/scripts/s1" ? { ...script, related: names } : offline();
      });
      if (!names.roles) await open(page, "/scripts");
      await open(page, "/scripts/s1");
      assert.equal(readReminders(page), 0);
      assert.match(page.app.innerHTML, /<span class="night-position">1<\/span>\s*<a href="\/roles\/r2" data-link><span class="script-image-missing role-icon" aria-hidden="true">小<\/span>小恶魔<\/a>\s*<span class="visually-hidden">恶魔<\/span>\s*<\/li>/);
      assert.doesNotMatch(page.app.innerHTML, /undefined|<div><\/div>/);
    }
  });
});

test("a detail request that hangs with nothing stored is waited for, without downloading the catalog", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, load, requests } = await loadFrontend(t, (pathname) => current(pathname) || answer);
  const { loadBootstrapCatalog } = await load("catalog-data.js");
  const router = await load("router.js");
  const { state } = await load("state.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await settle();
  assert.equal(app.innerHTML, "");
  assert.deepEqual(requests, ["/api/roles/r1"]);

  release(roleWithRelated);
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));
  assert.deepEqual(state.roles, [], "a part of the catalog stays out of state");
  await router.renderRoute();
  await loadBootstrapCatalog(); // the role index
  await router.renderRoute();
  assert.deepEqual(requests, ["/api/roles/r1", "/api/catalog"], "a late answer is an answer");
});

test("after a request that got no answer the next visit sends another, past the HTTP cache", async (t) => {
  const modes = [];
  const { app, expire, load, requests } = await loadFrontend(t, (pathname, init) => {
    modes.push(init?.cache);
    return modes.length === 1 ? new Promise(() => {}) : roleWithRelated;
  });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  void router.renderRoute();
  await settle();
  void router.renderRoute();
  await settle();
  assert.equal(requests.length, 1, "it has not had its few seconds yet");

  expire();
  await settle();
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("完整说明"));
  // In the cache's queue the browser would keep it waiting for the first one.
  assert.deepEqual(modes, [undefined, "no-store"]);
  await router.renderRoute();
  assert.equal(requests.length, 2, "it was answered");
});

test("the page is completed by whichever request is answered first", async (t) => {
  const first = hangingRequest();
  const { app, expire, load, requests } = await loadFrontend(t, () => (requests.length === 1 ? first.answer : new Promise(() => {})));
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  void router.renderRoute();
  expire();
  await settle();
  const rendering = router.renderRoute();
  await settle();
  assert.equal(requests.length, 2);
  assert.equal(app.innerHTML, "");
  first.release(roleWithRelated);
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));
});

test("for half a minute other pages use the stored copy at once, then the server is asked again", async (t) => {
  const { app, expire, forget, load, requests } = await loadFrontend(
    t,
    () => (requests.length === 1 ? new Promise(() => {}) : { ...library.scripts[0], name: "服务器上的新名", related: {} }),
    { stored: storedPair() },
  );
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await rendering;

  window.location.pathname = "/scripts/s1";
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("甲板"));
  assert.deepEqual(requests, ["/api/roles/r1"]);
  forget();
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("服务器上的新名"));
  assert.deepEqual(requests, ["/api/roles/r1", "/api/scripts/s1"]);
});

test("a request that fails after the stored copy was shown does not start a big download", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, forget, load, requests } = await loadFrontend(t, () => answer, { stored: storedPair() });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));
  forget(); // it may take minutes to fail
  release(Promise.reject(new TypeError("Failed to fetch")));
  await settle();
  assert.deepEqual(requests, ["/api/roles/r1"]);
});

test("while the stored copy is at hand, a page whose request fails shows it instead of downloading", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, load, requests } = await loadFrontend(
    t,
    (pathname) => (pathname === "/api/scripts/s1" ? answer : new Promise(() => {})),
    { stored: storedPair() },
  );
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const first = router.renderRoute();
  expire();
  window.location.pathname = "/scripts/s1"; // before the copy has been read
  const second = router.renderRoute();
  await first;
  release(Promise.reject(new TypeError("Failed to fetch")));
  await second;
  assert.ok(app.innerHTML.includes("甲板"));
  assert.deepEqual(requests, ["/api/roles/r1", "/api/scripts/s1"]);
});

test("a request that fails does not end the wait for the one sent after it", async (t) => {
  const first = hangingRequest();
  const second = hangingRequest();
  const { app, expire, load, requests } = await loadFrontend(t, (pathname) => {
    if (pathname !== "/api/roles/r1") return offline();
    return requests.length === 1 ? first.answer : second.answer;
  });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  router.renderRoute().catch(() => {});
  expire();
  await settle();
  const rendering = router.renderRoute();
  await settle();
  first.release(Promise.reject(new TypeError("Failed to fetch")));
  await settle();
  second.release(roleWithRelated);
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));
});

test("fetching the item of a page that is already complete: one quiet request, whatever becomes of it", async (t) => {
  const pathnames = ["/api/roles/r1"];
  const quiet = (t) => ["log", "warn", "error"].map((level) => t.mock.method(console, level, () => {}));
  const assertQuiet = (methods) => methods.forEach((method) => assert.equal(method.mock.callCount(), 0));

  await t.test("answered: the next visit has it, and it is asked for once", async (t) => {
    const { load, requests } = await loadFrontend(t, () => ({ ...detail, related: {} }));
    const { ensureCatalogDetail, prefetchCatalogDetail } = await load("catalog-data.js");
    prefetchCatalogDetail("roles", "r1");
    prefetchCatalogDetail("roles", "r1");
    await settle();
    prefetchCatalogDetail("roles", "r1");
    assert.equal((await ensureCatalogDetail("roles", "r1")).detail, "完整说明");
    assert.deepEqual(requests, pathnames);
  });

  await t.test("failed: nothing is said, no big download starts, and the next visit asks again", async (t) => {
    let respond = offline;
    const { expire, load, reads, requests } = await loadFrontend(t, (pathname) => respond(pathname));
    const logs = quiet(t);
    const { ensureCatalogDetail, prefetchCatalogDetail } = await load("catalog-data.js");
    const { state } = await load("state.js");
    prefetchCatalogDetail("roles", "r1");
    await settle();
    expire();
    await settle();
    assert.deepEqual([requests, reads], [pathnames, []]);
    assert.equal(state.catalog.bootstrapLoaded, false);
    assertQuiet(logs);
    respond = () => ({ ...detail, related: {} });
    assert.equal((await ensureCatalogDetail("roles", "r1")).detail, "完整说明");
    assert.deepEqual(requests, [...pathnames, ...pathnames]);
  });

  await t.test("hanging: a later visit sends its own instead of waiting for it", async (t) => {
    const { answer } = hangingRequest();
    const { expire, load, reads, requests } = await loadFrontend(t, () =>
      requests.length === 1 ? answer : { ...detail, related: {} });
    const logs = quiet(t);
    const { ensureCatalogDetail, prefetchCatalogDetail } = await load("catalog-data.js");
    prefetchCatalogDetail("roles", "r1");
    await settle();
    expire();
    await settle();
    assert.deepEqual([requests, reads], [pathnames, []]);
    assertQuiet(logs);
    assert.equal((await ensureCatalogDetail("roles", "r1")).detail, "完整说明");
    assert.equal(requests.length, 2);
  });
});

test("an answer that has the item counts, whichever request it belongs to and whether \"no such item\" came before", async (t) => {
  for (const [name, order] of [["404 for the second request", [1, 0]], ["404 for the first request", [0, 1]]]) {
    await t.test(name, async (t) => {
      const sent = [];
      const { app, expire, load } = await loadFrontend(t, () => {
        sent.push(sent.length < 2 ? hangingRequest() : { answer: roleWithRelated });
        return sent.at(-1).answer;
      });
      const router = await load("router.js");
      window.location.pathname = "/roles/r1";
      void router.renderRoute();
      expire();
      await settle();
      const rendering = router.renderRoute();
      await settle();
      sent[order[0]].release(null);
      await rendering;
      assert.ok(app.innerHTML.includes("404"));

      sent[order[1]].release(roleWithRelated);
      await settle();
      await router.renderRoute();
      assert.ok(app.innerHTML.includes("完整说明"));
    });
  }
  await t.test("404 for the first request, after the second has found it", async (t) => {
    const sent = [];
    const { app, expire, load, requests } = await loadFrontend(t, () => {
      sent.push(hangingRequest());
      return sent.at(-1).answer;
    });
    const router = await load("router.js");
    window.location.pathname = "/roles/r1";
    void router.renderRoute();
    expire();
    await settle();
    const rendering = router.renderRoute();
    await settle();
    sent[1].release(roleWithRelated);
    await rendering;
    sent[0].release(null);
    await settle();
    await router.renderRoute();
    assert.ok(app.innerHTML.includes("完整说明"));
    assert.equal(requests.length, 2);
  });
});

test("an item in the loaded catalog that the server does not know shows what the catalog says", async (t) => {
  const { app, load } = await loadFrontend(t, (pathname) => current(pathname)); // null for the item: 404
  const { loadBootstrapCatalog } = await load("catalog-data.js");
  await loadBootstrapCatalog();
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("选择两名玩家。"));
});

test("pages that wait at the same time read the stored copy once", async (t) => {
  const { app, expire, load, reads } = await loadFrontend(t, () => new Promise(() => {}), { stored: storedPair() });
  const router = await load("router.js");
  const open = (pathname) => {
    window.location.pathname = pathname;
    return router.renderRoute();
  };
  const together = [open("/roles/r1"), open("/terms/t1")];
  expire();
  const later = open("/scripts/s1"); // its time is up when the copy is there
  await Promise.all(together);
  expire();
  await later;
  assert.ok(app.innerHTML.includes("甲板"));
  assert.deepEqual(reads, ["/api/catalog", "/api/details"]);
});

test("an item that the stored catalog does not know is waited for, not reported as missing", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, load } = await loadFrontend(t, () => answer, { stored: storedPair() });
  const router = await load("router.js");
  window.location.pathname = "/roles/r3";
  const rendering = router.renderRoute();
  expire();
  await settle();
  assert.equal(app.innerHTML, "");
  release({ ...updatedLibrary.roles[2], related: { scripts: [], roles: [], terms: [] } });
  await rendering;
  assert.ok(app.innerHTML.includes("新角色") && app.innerHTML.includes("新说明"));
});

test("after one slow request the lists and the notes page still get the server's data, not the stored copy", async (t) => {
  const { app, expire, load, requests } = await loadFrontend(
    t,
    (pathname) => {
      if (pathname === "/api/catalog") return buildCatalogData(updatedLibrary);
      return pathname === "/api/details" ? buildDetailsData(updatedLibrary) : new Promise(() => {});
    },
    { stored: storedPair() },
  );
  const router = await load("router.js");
  const { ensureFullCatalog, loadBootstrapCatalog } = await load("catalog-data.js");
  const { state } = await load("state.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));

  await loadBootstrapCatalog(); // /roles
  assert.deepEqual(state.roles.map((item) => item.id), ["r1", "r2", "r3"]);
  await ensureFullCatalog(); // /notes
  assert.deepEqual(state.roles.map((item) => item.detail?.overview), ["更新后的说明", "恶魔", "新说明"]);
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("更新后的说明"));
  assert.equal(requests.length, 3);
});

test("the stored copy adds details to a loaded catalog, and changes nothing the catalog says", async (t) => {
  // Of the ability data the catalog only has interactionSchema, the tags on the page come with the details.
  const abilityData = { interactionSchema: { version: 1 }, tags: ["得知信息"] };
  const older = { ...library, roles: [{ ...library.roles[0], abilityData }, library.roles[1]] };
  const newer = {
    ...updatedLibrary,
    scripts: [{ ...library.scripts[0], name: "甲板新名" }, library.scripts[1]],
    roles: [{ ...updatedLibrary.roles[0], abilityData, ability: "新的技能文字。" }, updatedLibrary.roles[2]], // r2 is gone
  };
  const { answer, release } = hangingRequest();
  const { app, expire, load, requests } = await loadFrontend(
    t,
    (pathname) => {
      if (pathname === "/api/catalog") return buildCatalogData(newer);
      return pathname === "/api/roles/r1" ? answer : new Promise(() => {});
    },
    { stored: { "/api/catalog": buildCatalogData(older), "/api/details": buildDetailsData(older) } },
  );
  const router = await load("router.js");
  const { getDetailCatalog, loadBootstrapCatalog } = await load("catalog-data.js");
  const { state } = await load("state.js");
  await loadBootstrapCatalog();
  const before = structuredClone(state.roles);

  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await rendering;
  for (const text of ["新的技能文字。", "完整说明", "甲板新名", "得知信息"]) {
    assert.ok(app.innerHTML.includes(text), text);
  }
  assert.ok(!app.innerHTML.includes("选择两名玩家。"));
  assert.deepEqual(state.roles, before);
  assert.equal(state.catalog.fullLoaded, false);

  // Not in the stored copy: the page shows what the catalog says.
  window.location.pathname = "/roles/r3";
  void router.renderRoute();
  expire();
  await settle();
  assert.ok(app.innerHTML.includes("新能力。") && app.innerHTML.includes(LOADING_NOTE));
  // Only in the stored copy: that is for the server to answer.
  const shown = app.innerHTML;
  window.location.pathname = "/roles/r2";
  void router.renderRoute();
  expire();
  await settle();
  assert.equal(app.innerHTML, shown);
  assert.equal(requests.length, 4);
  // With the server's answer it is not needed any more.
  release({ ...newer.roles[0], related: {} });
  await settle();
  assert.equal(getDetailCatalog("roles", "r1"), state);
});

test("a hanging request with only the catalog stored: what it has is shown, and completed by the answer", async (t) => {
  const { answer, release } = hangingRequest();
  const stored = { "/api/catalog": buildCatalogData(library) };
  const { app, expire, load, requests } = await loadFrontend(t, () => answer, { stored });
  const router = await load("router.js");
  const { state } = await load("state.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await settle();
  for (const text of ["占卜师", "选择两名玩家。", "甲板", LOADING_NOTE, "自动补全"]) {
    assert.ok(app.innerHTML.includes(text), text);
  }
  assert.ok(!app.innerHTML.includes("刷新"), "there is nothing for the reader to do");
  assert.ok(!app.innerHTML.includes("暂无资料"), "nobody knows that yet");
  assert.equal(state.catalog.fullLoaded, false, "/notes must not take this for the full catalog");
  assert.deepEqual(requests, ["/api/roles/r1"]);

  release(roleWithRelated);
  await rendering;
  assert.ok(app.innerHTML.includes("完整说明"));
  assert.ok(!app.innerHTML.includes(LOADING_NOTE));
});

test("a page that showed its stored part says so when the details fail after all, from the newest catalog", async (t) => {
  let fail;
  const newer = { ...library, roles: [{ ...library.roles[0], ability: "新的技能文字。" }, library.roles[1]] };
  const { app, expire, load } = await loadFrontend(
    t,
    (pathname) => {
      if (pathname === "/api/catalog") return buildCatalogData(newer);
      return pathname === "/api/roles/r1"
        ? new Promise((resolve, reject) => {
            fail = reject;
          })
        : offline();
    },
    { stored: { "/api/catalog": buildCatalogData(library) } },
  );
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await settle();
  assert.ok(app.innerHTML.includes("选择两名玩家。") && app.innerHTML.includes(LOADING_NOTE));
  fail(new TypeError("Failed to fetch"));
  await rendering;
  assert.ok(app.innerHTML.includes("新的技能文字。") && app.innerHTML.includes(FAILED_NOTE));
  assert.ok(!app.innerHTML.includes(LOADING_NOTE));
});

test("the completion keeps the lists open that the reader has opened", async (t) => {
  const { answer, release } = hangingRequest();
  const stored = { "/api/catalog": buildCatalogData(library) };
  const { app, expire, load } = await loadFrontend(t, () => answer, { stored });
  const lists = [];
  app.querySelectorAll = (selector) => {
    if (selector !== "details") return [];
    lists.push({ open: !lists.length }); // opened by the reader; drawn again it is a new element, closed
    return [lists.at(-1)];
  };
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await settle();
  assert.equal(lists.length, 0, "the first time there is nothing to keep");
  release(roleWithRelated);
  await rendering;
  assert.deepEqual(lists, [{ open: true }, { open: true }]);
});

test("a page that showed its stored part keeps it when nothing can be loaded any more", async (t) => {
  const { answer, release } = hangingRequest();
  const { app, expire, forget, load } = await loadFrontend(
    t,
    (pathname) => (pathname === "/api/roles/r1" ? answer : offline()),
    { stored: { "/api/catalog": buildCatalogData(library) } },
  );
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  expire();
  await settle();
  forget();
  release(Promise.reject(new TypeError("Failed to fetch")));
  await rendering;
  assert.ok(app.innerHTML.includes("选择两名玩家。") && app.innerHTML.includes(FAILED_NOTE));
});

test("detail pages need no method that Safari got as late as 15.4", async (t) => {
  const { app, load } = await loadFrontend(t, () => roleWithRelated);
  const router = await load("router.js");
  for (const [owner, name] of [[Object, "hasOwn"], [Array.prototype, "at"], [Array.prototype, "findLast"], [global, "structuredClone"]]) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, name);
    delete owner[name];
    t.after(() => Object.defineProperty(owner, name, descriptor));
  }
  window.location.pathname = "/roles/r1";
  await router.renderRoute();
  assert.ok(app.innerHTML.includes("完整说明"));
});

test("neither the part that is shown first nor its completion draws over a page opened after it", async (t) => {
  const { answer, release } = hangingRequest();
  const stored = { "/api/catalog": buildCatalogData(library) };
  const { app, expire, load } = await loadFrontend(t, () => answer, { stored });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const rendering = router.renderRoute();
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  const shown = app.innerHTML;
  expire();
  await settle();
  assert.equal(app.innerHTML, shown);
  release(roleWithRelated);
  await rendering;
  assert.equal(app.innerHTML, shown);
});

test("offline with only the catalog: detail pages show what it has, /notes still does not open", async (t) => {
  const { app, load } = await loadFrontend(t, async (pathname) => {
    if (pathname !== "/api/catalog") return offline();
    await settle(); // the details have failed by the time it arrives
    return buildCatalogData(library);
  });
  const router = await load("router.js");
  const { state } = await load("state.js");
  for (const [pathname, texts] of [
    ["/roles/r1", ["占卜师", "选择两名玩家。", "甲板"]],
    ["/scripts/s1", ["甲板", "占卜师", "小恶魔"]],
    ["/terms/t1", ["中毒", "状态"]],
  ]) {
    window.location.pathname = pathname;
    await router.renderRoute();
    [...texts, FAILED_NOTE].forEach((text) => assert.ok(app.innerHTML.includes(text), `${pathname}: ${text}`));
  }

  // Without abilityData the notes page would take ability records in the older format for empty ones.
  const { ensureFullCatalog } = await load("catalog-data.js");
  await assert.rejects(ensureFullCatalog(), /Failed to fetch/);
  assert.equal(state.catalog.fullLoaded, false);
});

// Opens /roles/r1, leaves for a page that needs no data, then settles the detail request.
async function leaveWhileLoading(t, settle) {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { app, load } = await loadFrontend(t, async (pathname) => {
    if (pathname === "/api/bootstrap") return bootstrap;
    await gate;
    return settle(pathname);
  });
  const router = await load("router.js");
  window.location.pathname = "/roles/r1";
  const slow = router.renderRoute();
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  const shown = { html: app.innerHTML, title: document.title };
  release();
  await slow;
  assert.deepEqual({ html: app.innerHTML, title: document.title }, shown);
}

test("a slow detail page does not draw over the page opened after it", (t) => leaveWhileLoading(t, () => detail));

test("a page that fails after the user left it does not show its error", (t) => leaveWhileLoading(t, offline));

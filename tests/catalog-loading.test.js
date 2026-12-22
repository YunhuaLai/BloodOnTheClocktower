// 百科资料的加载：失败的详情请求可以重试、离线时回退到全量资料；慢请求回来不能盖住后来打开的页面。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const role = { id: "r1", name: "占卜师", type: "townsfolk", ability: "选择两名玩家。", scriptIds: [], scriptNames: [] };
const bootstrap = { rules: [], scripts: [], roles: [role], jinxes: [], terms: [] };
const detail = { ...role, detail: "完整说明", abilityData: { abilityMeta: {} } };

// respond(pathname) returns the JSON body, a promise of it, or throws like a dropped connection.
async function loadFrontend(t, respond) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-catalog-loading-"));
  const previous = { document: global.document, window: global.window, fetch: global.fetch, error: console.error };
  const app = { innerHTML: "" };
  const requests = [];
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
  global.fetch = async (pathname) => {
    requests.push(pathname);
    const body = await respond(pathname);
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  console.error = () => {};
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  t.after(() => {
    Object.assign(global, { document: previous.document, window: previous.window, fetch: previous.fetch });
    console.error = previous.error;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { app, requests, load };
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

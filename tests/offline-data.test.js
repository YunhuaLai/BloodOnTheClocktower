// frontend/scripts/offline-data.js: the page puts the catalog it loaded into the Service Worker's cache, and
// fetches what is missing in the background, except in data-saver mode.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const frontendDir = path.resolve(__dirname, "../frontend");
const source = fs.readFileSync(path.join(frontendDir, "scripts", "offline-data.js"), "utf8");

// A fresh module instance (it remembers what the page loaded) with a stubbed browser around it.
async function loadOfflineData(t, { saveData = false, serviceWorker = true, stored = {}, respond } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-offline-data-"));
  fs.writeFileSync(path.join(directory, "offline-data.mjs"), source);
  const cached = new Map(Object.entries(stored));
  const opened = [];
  const requests = [];
  const stubs = {
    navigator: {
      connection: { saveData },
      ...(serviceWorker ? { serviceWorker: { ready: Promise.resolve({}) } } : {}),
    },
    caches: {
      open: async (name) => {
        opened.push(name);
        return {
          match: async (url) => cached.get(url),
          put: async (url, response) => void cached.set(url, await response.text()),
        };
      },
    },
    requestIdleCallback: (callback) => setTimeout(callback, 0),
    fetch: async (url, init) => {
      requests.push([url, init?.priority]);
      return respond ? respond(url) : appResponse(`background ${url}`);
    },
  };
  const previous = Object.keys(stubs).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.entries(stubs).forEach(([key, value]) =>
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true }));
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  t.after(async () => {
    console.warn = warn;
    previous.forEach(([key, descriptor]) =>
      descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(directory);
  });
  const module = await import(pathToFileURL(path.join(directory, "offline-data.mjs")).href);
  return { ...module, cached, opened, requests, warnings };
}

function appResponse(body, { marker = "1" } = {}) {
  return new Response(body, { headers: marker ? { "X-Botc-App": marker } : {} });
}

test("it writes to the cache the Service Worker reads, for the URLs it handles", async (t) => {
  const { CATALOG_URLS, keepForOffline, opened } = await loadOfflineData(t);
  await keepForOffline("/api/catalog", appResponse("x"));
  const worker = fs.readFileSync(path.join(frontendDir, "sw.js"), "utf8");
  assert.ok(worker.includes(`"${opened[0]}"`), opened[0]);
  const { APP_RESPONSE_HEADER, OFFLINE_CATALOG_URLS } = require("../backend/offline-manifest.js");
  assert.deepEqual(CATALOG_URLS, OFFLINE_CATALOG_URLS.map(({ url }) => url));
  assert.ok(source.includes(`"${APP_RESPONSE_HEADER}"`));
});

test("what the page loaded is kept at once, and not fetched again in the background", async (t) => {
  const { cached, keepForOffline, requests, saveCatalogForOffline } = await loadOfflineData(t);
  await keepForOffline("/api/catalog", appResponse("from the page"));
  assert.equal(cached.get("/api/catalog"), "from the page");

  await saveCatalogForOffline();
  assert.deepEqual(requests, [["/api/details", "low"]]);
  assert.equal(cached.get("/api/details"), "background /api/details");
});

test("a copy that is already stored is left to the Service Worker", async (t) => {
  const { cached, keepForOffline } = await loadOfflineData(t, { stored: { "/api/catalog": "stored" } });
  await keepForOffline("/api/catalog", appResponse("from the page"));
  assert.equal(cached.get("/api/catalog"), "stored");
});

test("a copy the page found to be out of date is replaced, but only by the app server's answer", async (t) => {
  const { cached, keepForOffline } = await loadOfflineData(t, { stored: { "/api/catalog": "old" } });
  await keepForOffline("/api/catalog", appResponse("login page", { marker: "" }), { replace: true });
  assert.equal(cached.get("/api/catalog"), "old");
  await keepForOffline("/api/catalog", appResponse("new"), { replace: true });
  assert.equal(cached.get("/api/catalog"), "new");
});

test("an answer that is not the app server's is never stored", async (t) => {
  const { cached, keepForOffline, saveCatalogForOffline } = await loadOfflineData(t, {
    respond: () => appResponse("<title>Wi-Fi 登录</title>", { marker: "" }),
  });
  await keepForOffline("/api/catalog", appResponse("login page", { marker: "" }));
  await saveCatalogForOffline();
  assert.equal(cached.size, 0);
});

test("data-saver mode: nothing in the background, but what the page loaded is still kept", async (t) => {
  const { cached, keepForOffline, requests, saveCatalogForOffline } = await loadOfflineData(t, { saveData: true });
  await saveCatalogForOffline();
  assert.deepEqual(requests, []);
  await keepForOffline("/api/details", appResponse("details"));
  assert.equal(cached.get("/api/details"), "details");
});

test("the stored copy is read from the cache alone; a missing or broken one is null", async (t) => {
  const { cached, readStored, requests, warnings } = await loadOfflineData(t, {
    stored: { "/api/catalog": appResponse('{"revision":"x"}'), "/api/details": appResponse("{ broken") },
  });
  assert.deepEqual(await readStored("/api/catalog"), { revision: "x" });
  assert.equal(await readStored("/api/encyclopedia"), null);
  assert.equal(warnings.length, 0);
  assert.equal(await readStored("/api/details"), null);
  assert.equal(warnings.length, 1);
  assert.deepEqual([requests, cached.size], [[], 2]);
});

test("without a Service Worker nothing is stored or fetched", async (t) => {
  const { keepForOffline, opened, readStored, requests, saveCatalogForOffline } =
    await loadOfflineData(t, { serviceWorker: false });
  await keepForOffline("/api/catalog", appResponse("x"));
  assert.equal(await readStored("/api/catalog"), null);
  await saveCatalogForOffline();
  assert.deepEqual([opened, requests], [[], []]);
});

test("a failure in the background is only logged, and the next visit tries again", async (t) => {
  const { cached, saveCatalogForOffline, warnings } = await loadOfflineData(t, {
    respond: () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await saveCatalogForOffline();
  assert.equal(cached.size, 0);
  assert.equal(warnings.length, 1);
});

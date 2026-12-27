// Offline support: the precache manifest and version worked out from frontend/ (backend/offline-manifest.js),
// what the server sends for /sw.js, the page shell and /v/<version>/ files, and the Service Worker's
// routing (frontend/sw.js) run in a vm sandbox with in-memory caches and a scripted fetch.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const {
  APP_RESPONSE_HEADER,
  OFFLINE_CATALOG_URLS,
  OFFLINE_DATA_URLS,
  createOfflineManifestSource,
  installAssetUrl,
  parseVersionedPath,
  renderServiceWorkerScript,
  renderShellHtml,
} = require("../backend/offline-manifest.js");
const { server } = require("../backend/server.js");

const FRONTEND_DIR = path.resolve(__dirname, "..", "frontend");
const ORIGIN = "https://botc.example";

function listFiles(directory, prefix = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(absolutePath, relativePath) : [relativePath];
  });
}

function makeTempFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-offline-"));
  t.after(() => removeTempDirectory(directory));
  const write = (relativePath, content) => {
    const filePath = path.join(directory, ...relativePath.split("/"));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
    return filePath;
  };
  write("index.html", '<link rel="stylesheet" href="/styles.css" /><script type="module" src="/scripts/main.js"></script>');
  write("styles.css", "body{}");
  write("scripts/main.js", "import './a.js';");
  write("scripts/a.js", "export const a = 1;");
  write("scripts/deduction/package.json", '{"type":"module"}');
  write("assets/picture.png", "png");
  write("assets/bell.wav", "RIFF bell v1");
  write("sw.js", "// worker");
  return { directory, write };
}

test("the manifest lists every page file under frontend/, and nothing that must not be precached", () => {
  const manifest = createOfflineManifestSource(FRONTEND_DIR).getManifest();
  const expected = listFiles(FRONTEND_DIR)
    .filter((file) => /\.(?:css|html|js|webmanifest)$/.test(file) && file !== "sw.js")
    .sort();

  assert.match(manifest.version, /^[0-9a-f]{16}$/);
  assert.deepEqual(manifest.files, expected);
  for (const required of [
    "index.html",
    "manifest.webmanifest",
    "styles.css",
    "styles/notes/layout.css",
    "scripts/main.js",
    "scripts/sw-register.js",
    "scripts/notes/notes-analysis-worker.js",
    "scripts/deduction/scorer.js",
  ]) {
    assert.ok(manifest.files.includes(required), `${required} is precached`);
  }
  for (const file of manifest.files) {
    assert.ok(!file.includes("\\"), `${file} uses URL separators`);
    assert.ok(
      !/package\.json$|^sw\.js$|\.(?:png|jpe?g|gif|webp|svg|wav|mp3|ogg|m4a)$/.test(file),
      `${file} is not precached`,
    );
  }
});

test("the version follows file contents: same files, same version; any edit, a new one", (t) => {
  const { directory, write } = makeTempFrontend(t);
  const source = createOfflineManifestSource(directory);
  const first = source.getManifest();

  assert.deepEqual(first.files, ["index.html", "scripts/a.js", "scripts/main.js", "styles.css"]);
  assert.equal(source.getManifest(), first, "unchanged files reuse the manifest");
  assert.equal(createOfflineManifestSource(directory).getManifest().version, first.version, "deterministic");

  // Same length, different bytes, and a different mtime (as an editor save gives).
  const edited = write("scripts/a.js", "export const a = 2;");
  fs.utimesSync(edited, new Date(), new Date(Date.now() + 5000));
  const second = source.getManifest();
  assert.notEqual(second.version, first.version);

  write("scripts/notes/new-module.js", "export {};");
  const third = source.getManifest();
  assert.ok(third.files.includes("scripts/notes/new-module.js"), "a new module is picked up without a list to edit");
  assert.notEqual(third.version, second.version);

  const sw = write("sw.js", "// worker, changed");
  fs.utimesSync(sw, new Date(), new Date(Date.now() + 10000));
  const fourth = source.getManifest();
  assert.notEqual(fourth.version, third.version, "changing the worker's logic is a new version too");
  assert.ok(!fourth.files.includes("sw.js"));

  const picture = write("assets/picture.png", "other png");
  fs.utimesSync(picture, new Date(), new Date(Date.now() + 15000));
  assert.equal(source.getManifest().version, fourth.version, "images are not part of the version");
});

test("the install assets are the app icons, the sounds and the font of the headings, never a picture or a page file", (t) => {
  const { directory, write } = makeTempFrontend(t);
  write("assets/fonts/heading-ui.woff2", "font v1");
  write("assets/fonts/heading-01.woff2", "names");
  write("assets/icons/icon-192.png", "icon v1");
  write("assets/sounds/alarm.mp3", "alarm");
  const manifest = createOfflineManifestSource(directory).getManifest();

  assert.deepEqual(manifest.assets.map((entry) => entry.path), [
    "assets/bell.wav",
    "assets/fonts/heading-ui.woff2",
    "assets/icons/icon-192.png",
    "assets/sounds/alarm.mp3",
  ], "sounds anywhere under assets/, icons from assets/icons, of the font only what every page uses");
  assert.ok(manifest.assets.every((entry) => /^[0-9a-f]{16}$/.test(entry.hash)));
  // Not under /v/: a sound is served and asked for at its plain /assets/ URL, which is the one the
  // Service Worker answers from its asset cache.
  assert.ok(!manifest.files.some((file) => file.startsWith("assets/")));
  const payload = JSON.parse(
    renderServiceWorkerScript(manifest).match(/self\.__BOTC_OFFLINE__ = (\{.*\});/)[1],
  );
  assert.deepEqual(payload.assets.map((asset) => asset.url), [
    "/assets/bell.wav",
    `/assets/fonts/heading-ui.woff2?v=${manifest.assets[1].hash.slice(0, 8)}`,
    "/assets/icons/icon-192.png",
    "/assets/sounds/alarm.mp3",
  ]);
});

test("an icon- or sound-only change keeps the version but changes /sw.js, so browsers re-install the worker", (t) => {
  const { directory, write } = makeTempFrontend(t);
  const icon = write("assets/icons/icon-192.png", "icon v1");
  const source = createOfflineManifestSource(directory);
  const first = source.getManifest();
  const firstScript = renderServiceWorkerScript(first);
  assert.deepEqual(first.assets.map((entry) => entry.path), ["assets/bell.wav", "assets/icons/icon-192.png"]);

  fs.writeFileSync(icon, "icon v2");
  fs.utimesSync(icon, new Date(), new Date(Date.now() + 5000));
  const second = source.getManifest();
  assert.equal(second.version, first.version, "icons are not under /v/: same version");
  assert.notEqual(second.assets[1].hash, first.assets[1].hash);
  assert.notEqual(renderServiceWorkerScript(second), firstScript, "the worker's bytes change");

  const bell = write("assets/bell.wav", "RIFF bell v2");
  fs.utimesSync(bell, new Date(), new Date(Date.now() + 10000));
  const third = source.getManifest();
  assert.equal(third.version, second.version, "sounds are not under /v/ either: same version");
  assert.notEqual(third.assets[0].hash, second.assets[0].hash);
  assert.notEqual(renderServiceWorkerScript(third), renderServiceWorkerScript(second));
});

test("the page shell points precached files at the version prefix and leaves links alone", () => {
  const manifest = { version: "0123456789abcdef", files: ["index.html", "styles.css", "scripts/main.js"] };
  const html = [
    '<link rel="stylesheet" href="/styles.css" />',
    '<a href="/notes" data-link>对局</a>',
    '<a href="/scripts" data-link>板子</a>',
    '<a href="https://clocktower-wiki.gstonegames.com/">钟楼百科</a>',
    '<script type="module" src="/scripts/main.js"></script>',
  ].join("\n");

  const shell = renderShellHtml(html, manifest);
  assert.match(shell, /href="\/v\/0123456789abcdef\/styles\.css"/);
  assert.match(shell, /src="\/v\/0123456789abcdef\/scripts\/main\.js"/);
  assert.match(shell, /href="\/notes"/);
  assert.match(shell, /href="\/scripts"/);
  assert.match(shell, /href="https:\/\/clocktower-wiki/);
});

test("versioned paths parse only for a well-formed version and a path inside frontend/", () => {
  assert.deepEqual(parseVersionedPath("/v/0123456789abcdef/scripts/main.js"), {
    relativePath: "scripts/main.js",
    version: "0123456789abcdef",
  });
  for (const pathname of [
    "/scripts/main.js",
    "/v/0123456789abcdef",
    "/v/0123456789abcdef/",
    "/v/0123456789ABCDEF/scripts/main.js",
    "/v/0123/scripts/main.js",
    "/v/0123456789abcdef/../backend/server.js",
    "/v/0123456789abcdef/scripts//main.js",
  ]) {
    assert.equal(parseVersionedPath(pathname), null, pathname);
  }
});

test.describe("server", () => {
  let baseUrl = "";

  test.before(async () => {
    // Building the catalog can outlast the default idle timeout on slow disks.
    // Keep pooled test sockets alive until server.close() so revalidation is deterministic.
    server.keepAliveTimeout = 0;
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function readServiceWorkerManifest() {
    const response = await fetch(`${baseUrl}/sw.js`);
    const script = await response.text();
    const sandbox = { self: {} };
    vm.runInNewContext(script.slice(0, script.indexOf("\n")), sandbox);
    // Through JSON so the arrays belong to this realm (deepEqual compares prototypes).
    return { manifest: JSON.parse(JSON.stringify(sandbox.self.__BOTC_OFFLINE__)), response, script };
  }

  test("/sw.js carries the manifest, is never HTTP-cached and keeps the CSP", async () => {
    const { manifest, response, script } = await readServiceWorkerManifest();
    const current = createOfflineManifestSource(FRONTEND_DIR).getManifest();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/javascript/);
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
    assert.ok(script.endsWith(fs.readFileSync(path.join(FRONTEND_DIR, "sw.js"), "utf8")));

    assert.equal(manifest.version, current.version);
    assert.equal(manifest.shell, `/v/${current.version}/index.html`);
    assert.deepEqual(manifest.files, current.files.map((file) => `/v/${current.version}/${file}`));
    assert.deepEqual(manifest.data, ["/api/home"], "installing downloads no catalog");
    assert.deepEqual(manifest.data, OFFLINE_DATA_URLS);
    assert.deepEqual(manifest.catalog, [
      { url: "/api/catalog", replaces: "/api/bootstrap" },
      { url: "/api/details", replaces: "/api/encyclopedia" },
    ]);
    assert.deepEqual(manifest.catalog, OFFLINE_CATALOG_URLS);
    const listed = JSON.stringify(manifest);
    assert.ok(!listed.includes("/api/deduction"), "the analysis API is never cached");
    assert.ok(!listed.includes("sw.js") && !listed.includes("package.json"));
    // Pictures are cached as they are used; the app icons, the app's sounds and the font of the headings are stored
    // at install.
    assert.ok(!JSON.stringify(manifest.files).includes("/assets/"));
    const assetUrls = manifest.assets.map((asset) => asset.url);
    assert.deepEqual(assetUrls, current.assets.map(installAssetUrl));
    assert.ok(assetUrls.includes("/assets/icons/icon-192.png"));
    assert.ok(assetUrls.includes("/assets/icons/apple-touch-icon.png"));
    assert.ok(assetUrls.every((url) => url.startsWith("/assets/")), "only files the worker serves from /assets/");
    assert.ok(
      assetUrls.every((url) => /\.(?:png|svg|wav|mp3|ogg|m4a)$|\/heading-ui\.woff2\?v=[0-9a-f]{8}$/.test(url)),
      "app icons, sounds and the font of the headings, nothing else",
    );
    assert.ok(manifest.assets.every((asset) => /^[0-9a-f]{16}$/.test(asset.hash)), "each with its content hash");

    // Every part of the font at the address a page asks for, so that installing removes only what no page uses.
    const parts = fs.readdirSync(path.join(FRONTEND_DIR, "assets/fonts")).filter((file) => file.endsWith(".woff2"));
    assert.deepEqual(manifest.fonts.map((url) => url.match(/^\/assets\/fonts\/(heading-\w+\.woff2)\?v=[0-9a-f]{8}$/)?.[1]).sort(), parts.sort());
    assert.ok(manifest.fonts.includes(assetUrls.find((url) => url.includes("/fonts/"))), "the part that is stored at install stays");
  });

  test("page routes get the shell with versioned asset URLs, never cached", async () => {
    const { manifest } = await readServiceWorkerManifest();
    for (const route of ["/", "/index.html", "/notes", "/roles", "/roles/r001", "/terms"]) {
      const response = await fetch(`${baseUrl}${route}`);
      const html = await response.text();
      assert.equal(response.status, 200, route);
      assert.equal(response.headers.get("cache-control"), "no-store", route);
      assert.ok(html.includes(`src="/v/${manifest.version}/scripts/main.js"`), route);
      assert.ok(html.includes(`href="/v/${manifest.version}/styles.css"`), route);
    }
  });

  test("every precached file is served under its version, immutable", async () => {
    const { manifest } = await readServiceWorkerManifest();
    for (const url of manifest.files) {
      const response = await fetch(`${baseUrl}${url}`);
      await response.arrayBuffer();
      assert.equal(response.status, 200, url);
      assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", url);
    }

    const shell = await (await fetch(`${baseUrl}${manifest.shell}`)).text();
    assert.ok(shell.includes(`src="/v/${manifest.version}/scripts/main.js"`), "the cached shell names its own version");
    const worker = await fetch(`${baseUrl}/v/${manifest.version}/scripts/notes/notes-analysis-worker.js`);
    assert.match(worker.headers.get("content-type"), /^text\/javascript/);
  });

  test("other versions and files outside the manifest are 404 under /v/", async () => {
    const { manifest } = await readServiceWorkerManifest();
    const other = manifest.version === "0000000000000000" ? "1111111111111111" : "0000000000000000";
    for (const url of [
      `/v/${other}/scripts/main.js`,
      `/v/${manifest.version}/sw.js`,
      `/v/${manifest.version}/scripts/deduction/package.json`,
      `/v/${manifest.version}/assets/clock-tower-night.jpg`,
      `/v/${manifest.version}/scripts/missing.js`,
      `/v/${manifest.version}/scripts%5C..%5C..%5Cbackend%5Cserver.js`,
      "/v/not-a-version/scripts/main.js",
    ]) {
      const response = await fetch(`${baseUrl}${url}`);
      await response.arrayBuffer();
      assert.equal(response.status, 404, url);
    }
  });

  test("the app's own responses carry the marker header the worker trusts, 304s included", async () => {
    const { manifest } = await readServiceWorkerManifest();
    const marked = async (url, init) => {
      const response = await fetch(`${baseUrl}${url}`, init);
      await response.arrayBuffer();
      assert.equal(response.headers.get(APP_RESPONSE_HEADER), "1", `${url} ${response.status}`);
      return response;
    };

    for (const url of ["/", "/notes", "/sw.js", manifest.shell, `/v/${manifest.version}/scripts/main.js`, "/api/missing"]) {
      await marked(url);
    }
    const catalogUrls = OFFLINE_CATALOG_URLS.flatMap(({ url, replaces }) => [url, replaces]);
    for (const url of [...OFFLINE_DATA_URLS, ...catalogUrls]) {
      const first = await marked(url);
      assert.equal(first.status, 200);
      // The browser turns a 304 into the cached 200 for the worker; the 304 must keep the marker too.
      const revalidated = await marked(url, { headers: { "If-None-Match": first.headers.get("etag") } });
      assert.equal(revalidated.status, 304, url);
    }
    const lastModified = (await marked("/scripts/main.js")).headers.get("last-modified");
    const notModified = await marked("/scripts/main.js", { headers: { "If-Modified-Since": lastModified } });
    assert.equal(notModified.status, 304);
  });

  test("unversioned asset URLs keep working as before", async () => {
    const response = await fetch(`${baseUrl}/scripts/main.js`);
    await response.arrayBuffer();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-cache");
  });
});

// --- frontend/sw.js in a sandbox -------------------------------------------------------------------

class FakeCache {
  constructor(storage) {
    this.storage = storage;
    this.entries = new Map();
  }

  key(request) {
    return new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
  }

  async match(request) {
    const response = this.entries.get(this.key(request));
    return response ? response.clone() : undefined;
  }

  async put(request, response) {
    const key = this.key(request);
    if (this.storage && this.storage.failPut && this.storage.failPut(key)) {
      throw new Error(`QuotaExceededError: ${key}`);
    }
    this.entries.set(key, response);
  }

  async delete(request) {
    return this.entries.delete(this.key(request));
  }

  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
}

class FakeCacheStorage {
  constructor() {
    this.caches = new Map();
  }

  async has(name) {
    return this.caches.has(name);
  }

  async open(name) {
    if (!this.caches.has(name)) {
      this.caches.set(name, new FakeCache(this));
    }
    return this.caches.get(name);
  }

  async delete(name) {
    return this.caches.delete(name);
  }

  async keys() {
    return [...this.caches.keys()];
  }

  async match(request, { cacheName } = {}) {
    const cache = this.caches.get(cacheName);
    return cache ? cache.match(request) : undefined;
  }
}

const SW_MANIFEST = {
  version: "aaaaaaaaaaaaaaaa",
  files: ["/v/aaaaaaaaaaaaaaaa/index.html", "/v/aaaaaaaaaaaaaaaa/scripts/main.js"],
  shell: "/v/aaaaaaaaaaaaaaaa/index.html",
  data: OFFLINE_DATA_URLS,
};

function loadServiceWorker({
  network,
  assets = [],
  fonts = [],
  version = SW_MANIFEST.version,
  storage = new FakeCacheStorage(),
  timers = { setTimeout, clearTimeout },
} = {}) {
  const listeners = {};
  const calls = { claimed: 0, skipWaiting: 0, fetched: [], cacheModes: {} };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    calls.fetched.push(url.pathname);
    calls.cacheModes[url.pathname] = init.cache || "default";
    return network(url, init);
  };
  const sandbox = {
    URL,
    Date,
    Promise,
    Response,
    caches: storage,
    clearTimeout: timers.clearTimeout,
    console,
    fetch: fetchImpl,
    setTimeout: timers.setTimeout,
  };
  sandbox.self = Object.assign(sandbox, {
    addEventListener: (type, listener) => {
      listeners[type] = listener;
    },
    clients: { claim: async () => { calls.claimed += 1; } },
    location: { origin: ORIGIN },
    registration: { navigationPreload: null },
    skipWaiting: async () => { calls.skipWaiting += 1; },
  });

  const script = renderServiceWorkerScript({
    version,
    files: SW_MANIFEST.files.map((url) => url.replace(`/v/${SW_MANIFEST.version}/`, "")),
    assets: assets.map((asset) => (typeof asset === "string" ? { path: asset, hash: "0123456789abcdef" } : asset)),
    fonts,
    swSource: fs.readFileSync(path.join(FRONTEND_DIR, "sw.js"), "utf8"),
  });
  vm.runInNewContext(script, sandbox);

  async function lifecycle(type) {
    let pending = null;
    listeners[type]({ waitUntil: (promise) => { pending = promise; } });
    await pending;
  }

  function dispatchFetch(url, init = {}) {
    const request = new Request(new URL(url, ORIGIN), init.method ? { method: init.method } : {});
    const event = {
      request,
      mode: init.mode,
      preloadResponse: undefined,
      responded: null,
      waiting: [],
      respondWith(promise) {
        this.responded = Promise.resolve(promise);
      },
      waitUntil(promise) {
        this.waiting.push(promise);
      },
    };
    // Request.mode cannot be set to "navigate" from script; the worker only reads it.
    Object.defineProperty(request, "mode", { value: init.mode || "cors" });
    listeners.fetch(event);
    return event;
  }

  // What a page gets back for a message sent with a MessagePort (undefined: no answer).
  function ask(data) {
    let reply;
    listeners.message({ data, ports: [{ postMessage: (value) => { reply = value; } }] });
    return reply && { ...reply };
  }

  return { ask, calls, dispatchFetch, lifecycle, storage };
}

// What this app's server sends (with its marker header), and what something in between sends instead:
// Render's page while a sleeping instance starts, a captive-portal login, a proxy's error page.
const ok = (body, init = {}) =>
  new Response(body, { status: 200, ...init, headers: { [APP_RESPONSE_HEADER]: "1", ...(init.headers || {}) } });
const foreign = (body, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

test("install precaches the version and the home page's data, not the catalog, then takes over", async () => {
  const sw = loadServiceWorker({ network: (url) => ok(`body of ${url.pathname}`) });
  await sw.lifecycle("install");

  const shellCache = sw.storage.caches.get(`botc-shell-${SW_MANIFEST.version}`);
  assert.deepEqual([...shellCache.entries.keys()], SW_MANIFEST.files.map((file) => `${ORIGIN}${file}`));
  const dataCache = sw.storage.caches.get("botc-data-v1");
  assert.deepEqual([...dataCache.entries.keys()], [`${ORIGIN}/api/home`]);
  assert.ok(!sw.calls.fetched.some((url) => ["/api/catalog", "/api/details", "/api/bootstrap", "/api/encyclopedia"].includes(url)));
  assert.equal(sw.calls.skipWaiting, 1);
});

test("install stores the app icons and sounds, which then open offline", async () => {
  let online = true;
  const assets = ["assets/icons/icon-192.png", "assets/icons/apple-touch-icon.png", "assets/notes-bell.wav"];
  const sw = loadServiceWorker({
    assets,
    network: (url) => {
      if (!online) {
        throw new TypeError("offline");
      }
      return ok(`asset ${url.pathname}`, { headers: { "Content-Type": "image/png" } });
    },
  });
  await sw.lifecycle("install");

  const assetCache = sw.storage.caches.get("botc-assets-v1");
  assert.deepEqual([...assetCache.entries.keys()], assets.map((file) => `${ORIGIN}/${file}`));
  for (const file of assets) {
    // A changed icon or sound is why the worker re-installs: the HTTP cache's day-old copy must not be
    // stored.
    assert.equal(sw.calls.cacheModes[`/${file}`], "no-cache", file);
  }

  online = false;
  // The sound the notes page plays: its first use may well be the first offline one, so the precached
  // copy, not a runtime one, is what has to answer here.
  for (const file of ["assets/icons/icon-192.png", "assets/notes-bell.wav"]) {
    const event = sw.dispatchFetch(`/${file}`);
    assert.equal(await (await event.responded).text(), `asset /${file}`, file);
    await Promise.all(event.waiting.map((promise) => Promise.resolve(promise).catch(() => null)));
  }
});

test("the font of the headings opens offline at the address the stylesheet names, and a new one replaces it", async () => {
  const font = (hash) => ({ path: "assets/fonts/heading-ui.woff2", hash });
  const network = (url) => ok(`font ${url.search}`);
  const sw = loadServiceWorker({ assets: [font("11111111aaaaaaaa")], network });
  await sw.lifecycle("install");
  const names = sw.dispatchFetch("/assets/fonts/heading-01.woff2?v=33333333"); // cached when a page uses it
  await names.responded;
  await Promise.all(names.waiting);

  const next = loadServiceWorker({
    assets: [font("22222222bbbbbbbb")],
    fonts: ["/assets/fonts/heading-ui.woff2?v=22222222", "/assets/fonts/heading-01.woff2?v=33333333"],
    version: "bbbbbbbbbbbbbbbb",
    storage: sw.storage,
    network: (url) => network(url),
  });
  await next.lifecycle("install");
  assert.deepEqual([...sw.storage.caches.get("botc-assets-v1").entries.keys()], [
    `${ORIGIN}/assets/fonts/heading-01.woff2?v=33333333`,
    `${ORIGIN}/assets/fonts/heading-ui.woff2?v=22222222`,
  ]);

  const offline = loadServiceWorker({
    storage: sw.storage,
    network: () => {
      throw new TypeError("offline");
    },
  });
  const event = offline.dispatchFetch("/assets/fonts/heading-ui.woff2?v=22222222");
  assert.equal(await (await event.responded).text(), "font ?v=22222222");
  await Promise.allSettled(event.waiting);
});

test("the parts of the heading font are stored as they are used; those of the version before go when a new one is installed", async () => {
  let answer = (url) => ok(`${url.pathname}${url.search}`);
  const part = (name, version) => `/assets/fonts/heading-${name}.woff2?v=${version}`;
  const ui = (hash) => ({ path: "assets/fonts/heading-ui.woff2", hash: hash.repeat(16) });
  const load = (version, options) => loadServiceWorker({ network: (url) => answer(url), version: version.repeat(16), assets: [ui(version)], ...options });
  const use = async (worker, url) => {
    const event = worker.dispatchFetch(url);
    const text = await event.responded.then((response) => response.text(), () => "no answer");
    await Promise.allSettled(event.waiting);
    return text;
  };

  const before = load("a", { fonts: [part("ui", "aaaaaaaa"), part("01", 1), part("02", 1), part("03", 1)] });
  const { storage } = before;
  const stored = () => [...storage.caches.get("botc-assets-v1").entries.keys()].map((url) => url.slice(`${ORIGIN}/assets/`.length)).sort();
  await before.lifecycle("install");
  const others = ["bell.wav?v=1", "icons/icon.png?v=1", "night.jpg?v=1"];
  for (const url of [...others.map((name) => `/assets/${name}`), part("01", 1), part("02", 1)]) await use(before, url);
  // The first page of the next version comes before its worker is there: what it uses is stored beside the old parts.
  await use(before, part("02", 2));
  assert.deepEqual(stored().filter((name) => name.includes("heading-02")), ["fonts/heading-02.woff2?v=1", "fonts/heading-02.woff2?v=2"]);

  // An installation that fails takes nothing away.
  const current = { storage, fonts: [part("ui", "bbbbbbbb"), part("01", 1), part("02", 2), part("03", 2)] };
  answer = () => foreign("<html>waking up</html>");
  await assert.rejects(load("b", current).lifecycle("install"));
  assert.ok(stored().includes("fonts/heading-02.woff2?v=1"));
  answer = (url) => ok(`${url.pathname}${url.search}`);

  const next = load("b", current);
  await next.lifecycle("install");
  const kept = [...others, "fonts/heading-01.woff2?v=1", "fonts/heading-02.woff2?v=2", "fonts/heading-ui.woff2?v=bbbbbbbb"].sort();
  assert.deepEqual(stored(), kept);

  // A page that is still open on the version before uses an old part again. The new ones stay.
  await use(next, part("03", 2));
  await use(next, part("02", 1));
  await use(next, part("03", 1));
  for (const url of [part("01", 1), part("02", 2), part("03", 2)]) assert.ok(stored().includes(url.slice("/assets/".length)), url);
  answer = () => { throw new TypeError("offline"); };
  assert.equal(await use(next, part("03", 2)), part("03", 2), "also offline");
});

test("an icon the server does not answer for fails the install like any other precached file", async () => {
  const sw = loadServiceWorker({
    assets: ["assets/icons/icon-192.png"],
    network: (url) => (url.pathname.startsWith("/assets/") ? foreign("<html>waking up</html>") : ok("x")),
  });
  await assert.rejects(sw.lifecycle("install"));
  assert.ok(!sw.storage.caches.has(`botc-shell-${SW_MANIFEST.version}`));
  assert.ok(!sw.storage.caches.has("botc-assets-v1"));
});

test("a failed install leaves no half-filled version cache behind", async () => {
  const sw = loadServiceWorker({
    network: (url) => (url.pathname === "/api/home" ? new Response("", { status: 500 }) : ok("x")),
  });
  await assert.rejects(sw.lifecycle("install"));
  assert.ok(!sw.storage.caches.has(`botc-shell-${SW_MANIFEST.version}`));
  assert.equal(sw.calls.skipWaiting, 0);
});

test("activate keeps this version and the one before it, and claims open pages", async () => {
  const sw = loadServiceWorker({ network: () => ok("x") });
  for (const name of ["botc-shell-1111111111111111", "botc-data-v1", "botc-shell-2222222222222222"]) {
    await sw.storage.open(name);
  }
  await sw.lifecycle("install");
  await sw.lifecycle("activate");
  assert.deepEqual(await sw.storage.keys(), [
    "botc-data-v1",
    "botc-shell-2222222222222222",
    `botc-shell-${SW_MANIFEST.version}`,
    "botc-meta-v1",
  ]);
  assert.equal(sw.calls.claimed, 1);
});

test("requests that must not be cached are left to the browser", async () => {
  const sw = loadServiceWorker({ network: () => ok("x") });
  await sw.lifecycle("install");
  const untouched = [
    sw.dispatchFetch("/api/deduction/analyze", { method: "POST" }),
    sw.dispatchFetch("https://images.example.net/roles/washerwoman.png"),
    sw.dispatchFetch("/api/roles/r001"),
    sw.dispatchFetch("/api/details?x=1"),
    sw.dispatchFetch("/scripts/main.js"),
    sw.dispatchFetch("/api/health", { mode: "navigate" }),
  ];
  untouched.forEach((event) => assert.equal(event.responded, null, event.request.url));
});

test("/v/ requests are answered from that version's own cache, whichever version is current", async () => {
  let online = true;
  const sw = loadServiceWorker({
    network: (url) => {
      if (!online) {
        throw new TypeError("offline");
      }
      return ok(`network ${url.pathname}`);
    },
  });
  await sw.lifecycle("install");
  const oldCache = await sw.storage.open("botc-shell-1111111111111111");
  await oldCache.put("/v/1111111111111111/scripts/main.js", ok("old main"));
  online = false;

  const current = await sw.dispatchFetch(`/v/${SW_MANIFEST.version}/scripts/main.js`).responded;
  assert.equal(await current.text(), `network /v/${SW_MANIFEST.version}/scripts/main.js`, "precached copy");
  const old = await sw.dispatchFetch("/v/1111111111111111/scripts/main.js").responded;
  assert.equal(await old.text(), "old main", "an older page keeps its own version");
  await assert.rejects(
    sw.dispatchFetch("/v/2222222222222222/scripts/main.js").responded,
    "no cache for a version: the network decides (here: offline)",
  );
});

test("navigations are network-first and fall back to the cached shell when the server fails or hangs", async () => {
  let mode = "online";
  const pending = [];
  const sw = loadServiceWorker({
    network: (url) => {
      if (mode === "offline") {
        throw new TypeError("offline");
      }
      if (mode === "hanging") {
        return new Promise((resolve) => pending.push(resolve));
      }
      return ok(`network ${url.pathname}`);
    },
    // The navigation timeout fires at once, so the hanging case does not wait 3 s.
    timers: { setTimeout: (callback) => setTimeout(callback, 0), clearTimeout },
  });
  await sw.lifecycle("install");

  const online = await sw.dispatchFetch("/notes", { mode: "navigate" }).responded;
  assert.equal(await online.text(), "network /notes");

  mode = "offline";
  const offline = await sw.dispatchFetch("/notes", { mode: "navigate" }).responded;
  assert.equal(await offline.text(), `network ${SW_MANIFEST.shell}`, "the precached shell");

  mode = "hanging";
  const hanging = await sw.dispatchFetch("/roles/r001", { mode: "navigate" }).responded;
  assert.equal(await hanging.text(), `network ${SW_MANIFEST.shell}`);
  assert.equal(pending.length, 1, "the request to the sleeping server was still made");
});

test("pages differ by address: none of them is stored, and offline every address opens the same plain shell", async () => {
  let online = true;
  const sw = loadServiceWorker({
    network: (url) => {
      if (!online) {
        throw new TypeError("offline");
      }
      return ok(`network ${url.pathname}`, { status: url.pathname === "/no-such-page" ? 404 : 200 });
    },
  });
  await sw.lifecycle("install");
  const stored = () => [...sw.storage.caches].flatMap(([name, cache]) => [...cache.entries.keys()].map((url) => `${name} ${url}`)).sort();
  const before = stored();

  const navigate = async (url) => {
    const event = sw.dispatchFetch(url, { mode: "navigate" });
    const response = await event.responded;
    await Promise.all(event.waiting);
    return [response.status, await response.text()];
  };
  assert.deepEqual(await navigate("/roles/r001"), [200, "network /roles/r001"]);
  assert.deepEqual(await navigate("/no-such-page"), [404, "network /no-such-page"], "the server's 404 page is an answer");
  assert.deepEqual(stored(), before);

  online = false;
  for (const url of ["/roles/r001", "/roles/r002", "/notes?share=x", "/no-such-page"]) {
    assert.deepEqual(await navigate(url), [200, `network ${SW_MANIFEST.shell}`], url);
  }
  // Not pages of the app: the browser asks for these itself.
  assert.equal(sw.dispatchFetch("/sitemap.xml", { mode: "navigate" }).responded, null);
  assert.equal(sw.dispatchFetch("/robots.txt", { mode: "navigate" }).responded, null);
});

test("after a 404 page the server still counts as reachable: data requests keep waiting for it", async () => {
  let mode = "online";
  const pending = [];
  const timeouts = [];
  const sw = loadServiceWorker({
    network: (url) => {
      if (mode === "hanging") {
        return new Promise((resolve) => pending.push(resolve));
      }
      return ok(url.pathname, { status: url.pathname === "/no-such-page" ? 404 : 200 });
    },
    timers: { setTimeout: (callback, ms) => timeouts.push(ms) && setTimeout(callback, 0), clearTimeout },
  });
  await sw.lifecycle("install");
  await sw.dispatchFetch("/no-such-page", { mode: "navigate" }).responded;
  timeouts.length = 0;
  mode = "hanging";
  assert.equal(await (await sw.dispatchFetch("/api/home").responded).text(), "/api/home", "the stored copy");
  assert.deepEqual(timeouts, [3000]);
});

// A page asks for a URL; resolves with the body once the worker has also finished storing it.
async function load(sw, url) {
  const event = sw.dispatchFetch(url);
  const body = await (await event.responded).text();
  await Promise.all(event.waiting);
  return body;
}

test("the catalog a page has loaded opens offline from then on", async () => {
  let online = true;
  const sw = loadServiceWorker({
    network: (url) => {
      if (!online) {
        throw new TypeError("offline");
      }
      return ok(`body of ${url.pathname}`);
    },
  });
  await sw.lifecycle("install");
  await load(sw, "/api/catalog");
  await load(sw, "/api/details");

  online = false;
  assert.equal(await load(sw, "/api/catalog"), "body of /api/catalog");
  assert.equal(await load(sw, "/api/details"), "body of /api/details");
});

test("a stored catalog is revalidated by its ETag; a 304 answers with the copy and keeps the server reachable", async () => {
  let etag = '"v1"';
  const asked = [];
  const sw = loadServiceWorker({
    network: (url, init) => {
      const ifNoneMatch = init.headers?.["If-None-Match"] || null;
      asked.push([url.pathname, ifNoneMatch]);
      // Vercel leaves the marker header off its 304s.
      return ifNoneMatch === etag
        ? new Response(null, { status: 304, headers: { ETag: etag } })
        : ok(`catalog ${etag}`, { headers: { ETag: etag } });
    },
  });
  await sw.lifecycle("install");
  asked.length = 0;

  assert.equal(await load(sw, "/api/catalog"), 'catalog "v1"');
  assert.equal(await load(sw, "/api/catalog"), 'catalog "v1"', "the copy, for a 304");
  etag = '"v2"';
  assert.equal(await load(sw, "/api/catalog"), 'catalog "v2"', "not the copy: the 304 did not count as an outage");
  assert.equal(await load(sw, "/api/catalog"), 'catalog "v2"', "and the new version replaced it");
  assert.deepEqual(asked, [
    ["/api/catalog", null],
    ["/api/catalog", '"v1"'],
    ["/api/catalog", '"v1"'],
    ["/api/catalog", '"v2"'],
  ]);
});

test("a slow 304 after the page was answered from the copy is still handled", async () => {
  let answer = null;
  const sw = loadServiceWorker({
    network: (url, init) => {
      if (init.headers?.["If-None-Match"]) {
        return new Promise((resolve) => {
          answer = () => resolve(new Response(null, { status: 304 }));
        });
      }
      return ok("catalog", { headers: { ETag: '"v1"' } });
    },
    timers: { setTimeout: (callback) => setTimeout(callback, 0), clearTimeout },
  });
  await load(sw, "/api/catalog");

  const event = sw.dispatchFetch("/api/catalog");
  assert.equal(await (await event.responded).text(), "catalog", "timed out: the copy");
  answer();
  const [late] = await Promise.all(event.waiting);
  assert.equal(await late.text(), "catalog");
});

test("pages of the previous version keep their endpoints, online and offline", async () => {
  let online = true;
  const sw = loadServiceWorker({
    network: (url) => {
      if (!online) {
        throw new TypeError("offline");
      }
      return ok(`body of ${url.pathname}`);
    },
  });
  await sw.lifecycle("install");
  await load(sw, "/api/encyclopedia");
  online = false;
  assert.equal(await load(sw, "/api/encyclopedia"), "body of /api/encyclopedia");
});

test("with only the previous version's catalog stored, a hanging server fails the new request at once", async () => {
  // Right after an update the page asks for /api/catalog; the error makes it ask for /api/bootstrap instead.
  const storage = new FakeCacheStorage();
  await (await storage.open("botc-data-v1")).put("/api/bootstrap", ok("old catalog"));
  const sw = loadServiceWorker({
    storage,
    network: () => new Promise(() => {}),
    timers: { setTimeout: (callback) => setTimeout(callback, 0), clearTimeout },
  });

  const failed = await sw.dispatchFetch("/api/catalog").responded;
  assert.equal(failed.type, "error");
  const old = await sw.dispatchFetch("/api/bootstrap").responded;
  assert.equal(await old.text(), "old catalog");
});

test("the previous version's catalog stays until the update after the one that replaced it", async () => {
  // A page of the new version stores its catalog before the new worker has activated for the first time.
  const storage = new FakeCacheStorage();
  await storage.open("botc-shell-1111111111111111"); // the version whose pages load the old endpoints
  const data = await storage.open("botc-data-v1");
  for (const url of ["/api/bootstrap", "/api/encyclopedia", "/api/catalog", "/api/details"]) {
    await data.put(url, ok(`stored ${url}`));
  }
  const oldCopies = () => ["/api/bootstrap", "/api/encyclopedia"].filter((url) => data.entries.has(`${ORIGIN}${url}`));
  let online = true;
  const network = (url) => {
    if (!online) {
      throw new TypeError("offline");
    }
    return ok(`body of ${url.pathname}`);
  };
  const update = async (version) => {
    const sw = loadServiceWorker({ network, storage, version });
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    return sw;
  };

  const first = await update("aaaaaaaaaaaaaaaa");
  assert.equal(oldCopies().length, 2);
  online = false;
  assert.equal(await load(first, "/api/encyclopedia"), "stored /api/encyclopedia", "an open page of the old version");
  online = true;
  await update("aaaaaaaaaaaaaaaa"); // only an icon changed
  assert.equal(oldCopies().length, 2, "its cached files are still those of the old version");

  await update("bbbbbbbbbbbbbbbb");
  assert.equal(oldCopies().length, 0);
});

test("after a rollback to a version that loads the old endpoints, their copies stay for one more update", async () => {
  const storage = new FakeCacheStorage();
  const network = (url) => ok(`body of ${url.pathname}`);
  const update = async (version) => {
    const sw = loadServiceWorker({ network, storage, version });
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    return sw;
  };
  const sw = await update("aaaaaaaaaaaaaaaa");
  await load(sw, "/api/catalog");
  await load(sw, "/api/details");

  // What installing the older version leaves behind: its files, its place in the order and its data.
  await storage.open("botc-shell-1111111111111111");
  await (await storage.open("botc-meta-v1")).put(
    "/__botc/install-order.json",
    ok(JSON.stringify(["aaaaaaaaaaaaaaaa", "1111111111111111"])),
  );
  const data = await storage.open("botc-data-v1");
  await data.put("/api/encyclopedia", ok("old full catalog"));

  await update("bbbbbbbbbbbbbbbb");
  assert.ok(await data.match("/api/encyclopedia"));
  await update("cccccccccccccccc");
  assert.equal(await data.match("/api/encyclopedia"), undefined);
});

test("the previous version's catalog is not removed before the new one is stored", async () => {
  const storage = new FakeCacheStorage();
  const data = await storage.open("botc-data-v1");
  await data.put("/api/bootstrap", ok("old catalog"));
  await data.put("/api/encyclopedia", ok("old full catalog"));
  const network = (url) => ok(`body of ${url.pathname}`);
  const stored = () => [...data.entries.keys()].map((url) => url.slice(ORIGIN.length)).sort();

  const sw = loadServiceWorker({ network, storage });
  await sw.lifecycle("install");
  await sw.lifecycle("activate");
  assert.deepEqual(stored(), ["/api/bootstrap", "/api/encyclopedia", "/api/home"], "still the only offline copy");

  // Nobody opened a page that loads the catalog before the next update, or only one half of it was stored.
  const update = async (version) => {
    const next = loadServiceWorker({ network, storage, version });
    await next.lifecycle("install");
    await next.lifecycle("activate");
    return next;
  };
  const second = await update("bbbbbbbbbbbbbbbb");
  assert.deepEqual(stored(), ["/api/bootstrap", "/api/encyclopedia", "/api/home"], "nor by later updates");
  await load(second, "/api/catalog");
  const third = await update("cccccccccccccccc");
  assert.deepEqual(stored(), ["/api/bootstrap", "/api/catalog", "/api/encyclopedia", "/api/home"]);

  await load(third, "/api/details");
  await update("dddddddddddddddd");
  assert.deepEqual(stored(), ["/api/catalog", "/api/details", "/api/home"]);
});

test("catalog data is network-first, refreshes the cache, and is served from it when offline", async () => {
  let mode = "online";
  let revision = 1;
  const sw = loadServiceWorker({
    network: (url) => {
      if (mode === "offline") {
        throw new TypeError("offline");
      }
      return ok(`${url.pathname} r${revision}`);
    },
  });
  await sw.lifecycle("install");
  await load(sw, "/api/details");

  revision = 2;
  assert.equal(await load(sw, "/api/details"), "/api/details r2", "fresh data while online");

  mode = "offline";
  assert.equal(await load(sw, "/api/details"), "/api/details r2", "the refreshed copy, not the first one");
});

test("same-origin images are cached as they are used, cross-origin ones never", async () => {
  let online = true;
  const sw = loadServiceWorker({
    network: () => {
      if (!online) {
        throw new TypeError("offline");
      }
      return ok("jpg", { headers: { "Content-Type": "image/jpeg" } });
    },
  });
  const first = sw.dispatchFetch("/assets/clock-tower-night.jpg");
  await (await first.responded).arrayBuffer();
  await Promise.all(first.waiting);

  online = false;
  const offline = await sw.dispatchFetch("/assets/clock-tower-night.jpg").responded;
  assert.equal(await offline.text(), "jpg");
  assert.ok(![...sw.storage.caches.keys()].some((name) => name.includes("example.net")));
});

test("a page the app server did not write is not taken for the shell: the cached shell is used", async () => {
  let mode = "online";
  const sw = loadServiceWorker({
    network: (url) => {
      if (mode === "render-waking") {
        return foreign("<html>Service waking up…</html>");
      }
      if (mode === "proxy-error") {
        return foreign("<html>Bad gateway</html>", 404);
      }
      return ok(`network ${url.pathname}`);
    },
  });
  await sw.lifecycle("install");

  for (const failure of ["render-waking", "proxy-error"]) {
    mode = failure;
    const response = await sw.dispatchFetch("/notes", { mode: "navigate" }).responded;
    assert.equal(await response.text(), `network ${SW_MANIFEST.shell}`, failure);
  }

  mode = "online";
  const online = await sw.dispatchFetch("/notes", { mode: "navigate" }).responded;
  assert.equal(await online.text(), "network /notes", "the app's own page still wins");
});

test("with nothing cached, an unmarked response is passed through unchanged", async () => {
  const sw = loadServiceWorker({ network: () => foreign("<html>Wi-Fi login</html>") });
  const page = await sw.dispatchFetch("/notes", { mode: "navigate" }).responded;
  assert.equal(await page.text(), "<html>Wi-Fi login</html>");
  const data = await sw.dispatchFetch("/api/details").responded;
  assert.equal(await data.text(), "<html>Wi-Fi login</html>");
  assert.ok(!sw.storage.caches.has("botc-data-v1") || !(await sw.storage.caches.get("botc-data-v1").match("/api/details")));
});

test("catalog data from something other than the app server is neither used nor stored", async () => {
  let mode = "online";
  let revision = 1;
  const sw = loadServiceWorker({
    network: (url) => (mode === "captive" ? foreign("<html>Log in to Wi-Fi</html>") : ok(`${url.pathname} r${revision}`)),
  });
  await sw.lifecycle("install");
  await load(sw, "/api/details");

  mode = "captive";
  assert.equal(await load(sw, "/api/details"), "/api/details r1", "the cached data, not the login page");
  const stored = await sw.storage.caches.get("botc-data-v1").match("/api/details");
  assert.equal(await stored.text(), "/api/details r1", "the cache was not overwritten");

  mode = "online";
  revision = 2;
  assert.equal(await load(sw, "/api/details"), "/api/details r2", "the app's own answer goes through");
  const updated = await sw.storage.caches.get("botc-data-v1").match("/api/details");
  assert.equal(await updated.text(), "/api/details r2", "and updates the cache");
});

test("install refuses files the app server did not write", async () => {
  const sw = loadServiceWorker({
    network: (url) => (url.pathname.endsWith("/scripts/main.js") ? foreign("<html>portal</html>") : ok("x")),
  });
  await assert.rejects(sw.lifecycle("install"));
  assert.ok(!sw.storage.caches.has(`botc-shell-${SW_MANIFEST.version}`));
  assert.ok(!sw.storage.caches.has("botc-data-v1"), "no data stored from a failed install");
  assert.equal(sw.calls.skipWaiting, 0);
});

test("same-origin images are cached only when the app server sent them", async () => {
  const sw = loadServiceWorker({ network: () => foreign("<html>portal</html>") });
  const event = sw.dispatchFetch("/assets/clock-tower-night.jpg");
  await (await event.responded).arrayBuffer();
  await Promise.all(event.waiting);
  assert.equal(await sw.storage.caches.get("botc-assets-v1").match("/assets/clock-tower-night.jpg"), undefined);
});

test("re-installing a version that was cached before counts it as the newest (rollbacks, reverted edits)", async () => {
  // Version history A (this worker's), then 1111…, then A again: after this install, A must count as the
  // newest, so that the next version keeps A (what open pages use) rather than 1111… as "the previous one".
  const storage = new FakeCacheStorage();
  const network = (url) => ok(`body of ${url.pathname}`);
  const stale = await storage.open(`botc-shell-${SW_MANIFEST.version}`);
  await stale.put(SW_MANIFEST.shell, ok("A's shell"));
  await storage.open("botc-shell-1111111111111111");

  const again = loadServiceWorker({ network, storage });
  await again.lifecycle("install");
  await again.lifecycle("activate");
  const kept = await storage.caches.get(`botc-shell-${SW_MANIFEST.version}`).match(SW_MANIFEST.shell);
  assert.equal(await kept.text(), `body of ${SW_MANIFEST.shell}`, "refreshed in place");

  const next = loadServiceWorker({ network, storage, version: "bbbbbbbbbbbbbbbb" });
  await next.lifecycle("install");
  await next.lifecycle("activate");
  const shells = (await storage.keys()).filter((name) => name.startsWith("botc-shell-")).sort();
  assert.deepEqual(shells, [`botc-shell-${SW_MANIFEST.version}`, "botc-shell-bbbbbbbbbbbbbbbb"]);
});

test("re-installing the active version never takes its cache away, even when storing fails", async () => {
  // An icon-only deploy re-installs the same version while a worker of that version serves from its cache.
  const storage = new FakeCacheStorage();
  const existing = await storage.open(`botc-shell-${SW_MANIFEST.version}`);
  for (const file of SW_MANIFEST.files) {
    await existing.put(file, ok(`cached ${file}`));
  }
  const sw = loadServiceWorker({ network: (url) => ok(`new ${url.pathname}`), storage });
  storage.failPut = (key) => key.endsWith("/scripts/main.js");

  await assert.rejects(sw.lifecycle("install"), /QuotaExceededError/);
  const cache = storage.caches.get(`botc-shell-${SW_MANIFEST.version}`);
  assert.ok(cache, "the version keeps its cache");
  for (const file of SW_MANIFEST.files) {
    assert.ok(await cache.match(file), `${file} still there`);
  }
});

test("a failed first install of a version removes its half-filled cache", async () => {
  const storage = new FakeCacheStorage();
  const sw = loadServiceWorker({ network: (url) => ok(`new ${url.pathname}`), storage });
  storage.failPut = (key) => key.endsWith("/scripts/main.js");
  await assert.rejects(sw.lifecycle("install"));
  assert.ok(!storage.caches.has(`botc-shell-${SW_MANIFEST.version}`));
});

test("a failed re-install leaves the existing copy of that version alone", async () => {
  const sw = loadServiceWorker({ network: () => foreign("<html>portal</html>") });
  const existing = await sw.storage.open(`botc-shell-${SW_MANIFEST.version}`);
  await existing.put(SW_MANIFEST.shell, ok("shell"));
  await assert.rejects(sw.lifecycle("install"));
  const kept = await sw.storage.caches.get(`botc-shell-${SW_MANIFEST.version}`).match(SW_MANIFEST.shell);
  assert.equal(await kept.text(), "shell");
});

test("a page can ask which notes storage format this version reads, and the answer matches the app", () => {
  const { ask } = loadServiceWorker({ network: async () => ok("") });
  const source = fs.readFileSync(path.join(FRONTEND_DIR, "scripts/notes/notes-storage.js"), "utf8");
  const format = Number(/export const NOTES_STORAGE_FORMAT = (\d+);/.exec(source)[1]);
  assert.deepEqual(ask({ type: "botc-offline-version" }), { version: SW_MANIFEST.version, notesStorageFormat: format });
  assert.equal(ask({ type: "something else" }), undefined);
  assert.equal(ask(null), undefined);
});

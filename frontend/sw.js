// Offline Service Worker. Served at /sw.js by backend/server.js with the manifest of the current frontend
// version prepended (self.__BOTC_OFFLINE__ = { version, files, shell, data, catalog, assets }; see
// backend/offline-manifest.js). A classic script on purpose: module Service Workers are not supported by
// every mobile browser this app is used on.
//
// Strategy, and why:
// - Every JS/CSS/HTML file lives at /v/<version>/<path> and the page shell names the version it uses, so
//   everything a page loads (CSS @imports, static imports, the analysis Worker's module graph) comes from
//   one version. Each version is precached as a whole into its own cache, and /v/<version>/ requests are
//   answered only from that version's cache (or the network, which answers only for the version it has
//   now). That is what makes it safe to take over immediately (skipWaiting + clients.claim): a page that
//   was opened on the previous version keeps getting the previous version's files, which stay cached
//   until the next version after this one replaces them.
// - Navigations are network-first with a short timeout, falling back to this version's cached shell. A
//   reachable server therefore always decides the version (deploys and local edits show up on the next
//   refresh, with nothing to clear by hand), while a dead network, a stopped server or a sleeping Render
//   instance that would hold the request for tens of seconds still opens the app in a few seconds. The
//   pages the server sends differ by address (backend/pages.js) and are never stored; the cached shell is
//   the plain one, which fits every address. A 404 page is an answer like any other.
// - /api/home and the catalog (OFFLINE.catalog) are network-first with the same timeout and the last good
//   copy is kept for offline use. While there is a copy, the server is asked with its ETag, so unchanged
//   data costs a 304 even after the browser dropped it from its HTTP cache. After a request has timed out
//   or failed, data requests answer from the cache at once for a short while, refreshing it in the
//   background.
// - Installing stores what is needed to open a page: the files, /api/home, the icons and sounds. The
//   catalog is not part of it. It is stored when a page loads it, or when an idle page fetches it for
//   later (frontend/scripts/offline-data.js), so a slow connection or data-saver mode only leaves the
//   catalog out instead of failing the installation.
// - Only responses that carry the server's marker header (OFFLINE.appHeader, set on every response by
//   backend/server.js) count as an answer from the app. Anything else that comes back from "the
//   network" (Render's page shown while a sleeping instance starts, a hotel Wi-Fi login, a proxy's
//   error page) is treated like no answer: the cache is used when it has a copy, and such a response is
//   never stored. With nothing cached it is passed through unchanged.
// - Same-origin files under /assets/ are cached as they are used; the app icons, the app's sounds and the
//   part of the heading font that every page uses (OFFLINE.assets) are stored at install already, in that
//   same cache, so the Web App Manifest, the home-screen icon, the notes page's timer bell and the headings
//   also work the first time offline, before anything has been fetched at runtime. Everything else goes
//   straight to the network: POST
//   /api/deduction/analyze, single-item API requests (when they fail or hang the page reads the item from
//   the full catalog, which is cached), and cross-origin role art, whose opaque responses would eat the storage quota.

const OFFLINE = self.__BOTC_OFFLINE__;
if (!OFFLINE || !OFFLINE.version) {
  throw new Error("sw.js must be loaded from /sw.js, which carries the offline manifest");
}

const SHELL_CACHE_PREFIX = "botc-shell-";
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${OFFLINE.version}`;
const DATA_CACHE = "botc-data-v1";
const ASSET_CACHE = "botc-assets-v1";
const FONT_DIRECTORY = "/assets/fonts/";
const DATA_PATHS = new Set([
  ...OFFLINE.data,
  ...OFFLINE.catalog.flatMap(({ url, replaces }) => [url, replaces]),
]);
const VERSIONED_PATH = /^\/v\/([0-9a-f]{16})\//;
// Long enough for a page shell or a 304 over a slow mobile connection, short enough that a server that
// will not answer (Render waking up takes 30 s or more) does not leave the player looking at a blank tab.
const NETWORK_TIMEOUT_MS = 3000;
// After a timeout or a network error, data requests skip the wait for this long.
const UNREACHABLE_GRACE_MS = 30000;

// The newest notes storage format that the pages of this version can read (NOTES_STORAGE_FORMAT in
// scripts/notes/notes-storage.js, checked by tests/offline-service-worker.test.js). A page asks the active
// worker for it before it moves the stored notes to a newer format: as long as an older worker answers offline
// navigations with an older page, that page could not open them (see scripts/notes/notes-offline-gate.js).
const NOTES_STORAGE_FORMAT = 4;

let unreachableUntil = 0;

// Written by this app's server, not by something between it and the browser.
function fromApp(response) {
  return Boolean(response) && response.headers.get(OFFLINE.appHeader.name) === OFFLINE.appHeader.value;
}

function cacheable(response) {
  return response.ok && fromApp(response);
}

function markReachable(response) {
  if (usable(response)) {
    unreachableUntil = 0;
  } else {
    unreachableUntil = Date.now() + UNREACHABLE_GRACE_MS;
  }
}

function markUnreachable() {
  unreachableUntil = Date.now() + UNREACHABLE_GRACE_MS;
}

function serverSeemsUnreachable() {
  return Date.now() < unreachableUntil;
}

// Resolves with the response, or with null when the request fails or takes longer than timeoutMs (the
// request itself keeps going).
function within(promise, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      markUnreachable();
      resolve(null);
    }, timeoutMs);
    promise.then(
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

function usable(response) {
  return fromApp(response) && response.status < 500;
}

async function fetchFromApp(url, init) {
  const response = await fetch(url, init);
  if (!cacheable(response)) {
    throw new Error(`${url}: status ${response.status}${fromApp(response) ? "" : ", not from the app server"}`);
  }
  return response;
}

async function precache() {
  // All of it or nothing, like cache.addAll, but refusing responses the app server did not write. Nothing
  // is touched until everything has arrived. /v/ URLs are immutable, so the copies the page just loaded
  // into the HTTP cache are good to use.
  const files = await Promise.all(OFFLINE.files.map((url) => fetchFromApp(url)));
  const data = await Promise.all(OFFLINE.data.map((url) => fetchFromApp(url, { cache: "no-cache" })));
  // The app icons and sounds (unversioned URLs): stored next to the files cached at runtime, so that the
  // browser's manifest and install checks find the icons offline too and a sound can be played before it
  // has ever been fetched. Past the HTTP cache (max-age=86400): a file that changed is the reason this
  // worker was installed (its hash is in OFFLINE.assets).
  const assets = OFFLINE.assets || [];
  const assetResponses = await Promise.all(assets.map((asset) => fetchFromApp(asset.url, { cache: "no-cache" })));

  // This version may have been installed before (a reverted edit, a rollback deploy, or a deploy that only
  // changed an icon). Its cache then stays where it is: an active worker of this version may be serving
  // from it, and since /v/ files are content-addressed the copies in it are already right. Writing the
  // same responses over them cannot leave it worse off, whereas deleting it first would leave this
  // version with nothing offline if a write failed (storage full).
  const existed = await caches.has(SHELL_CACHE);
  try {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(files.map((response, index) => cache.put(OFFLINE.files[index], response)));
    const dataCache = await caches.open(DATA_CACHE);
    await Promise.all(data.map((response, index) => dataCache.put(OFFLINE.data[index], response)));
    if (assetResponses.length) {
      const assetCache = await caches.open(ASSET_CACHE);
      await Promise.all(assetResponses.map((response, index) => assetCache.put(assets[index].url, response)));
      await removeReplacedAssets(assetCache, assets);
    }
    await recordInstalled(OFFLINE.version);
  } catch (error) {
    // A half-filled new cache must not survive: it would be kept as "the previous version" later.
    if (!existed) {
      await caches.delete(SHELL_CACHE);
    }
    throw error;
  }
}

// A font's address names its content (?v=), so a new one is stored beside the old one instead of over it. For what an
// install stores (the part of the font that every page uses), and for the other parts as pages use them (handleAsset).
async function removeReplacedAssets(cache, assets) {
  const current = new Map(assets.map(({ url }) => [url.split("?")[0], url]));
  const replaced = (await cache.keys()).filter(({ url }) => {
    const { pathname, search } = new URL(url);
    return current.has(pathname) && current.get(pathname) !== pathname + search;
  });
  await Promise.all(replaced.map((request) => cache.delete(request)));
}

// The order in which versions were installed, newest last, kept as a small JSON entry because a cache
// that is reused (see precache) keeps its old place in caches.keys().
const META_CACHE = "botc-meta-v1";
const INSTALL_ORDER_KEY = "/__botc/install-order.json";

async function readInstallOrder() {
  try {
    const response = await (await caches.open(META_CACHE)).match(INSTALL_ORDER_KEY);
    const order = response ? await response.json() : [];
    return Array.isArray(order) ? order.filter((version) => typeof version === "string") : [];
  } catch (error) {
    return [];
  }
}

async function recordInstalled(version, keep = null) {
  const order = (await readInstallOrder()).filter((entry) => entry !== version && (!keep || keep.has(entry)));
  order.push(version);
  const cache = await caches.open(META_CACHE);
  await cache.put(
    INSTALL_ORDER_KEY,
    new Response(JSON.stringify(order), { headers: { "Content-Type": "application/json" } }),
  );
}

// Keeps this version's cache and the newest other one (the version this worker replaced, which pages
// opened before the switch still load files from), and returns that other version. Newest by the recorded
// install order; caches from before that record existed count as older than any recorded one, in creation
// order (caches.keys()).
async function removeOldShellCaches() {
  const names = await caches.keys();
  const order = await readInstallOrder();
  const others = names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE);
  const rank = (name) => [order.indexOf(name.slice(SHELL_CACHE_PREFIX.length)), names.indexOf(name)];
  const byAge = others.slice().sort((a, b) => {
    const [orderA, keysA] = rank(a);
    const [orderB, keysB] = rank(b);
    return orderA - orderB || keysA - keysB;
  });
  const previous = byAge[byAge.length - 1];
  await Promise.all(others.filter((name) => name !== previous).map((name) => caches.delete(name)));
  // Forget the versions whose caches are gone. Only bookkeeping: a failure here must not fail activation.
  const kept = new Set([previous, SHELL_CACHE].filter(Boolean).map((name) => name.slice(SHELL_CACHE_PREFIX.length)));
  await recordInstalled(OFFLINE.version, kept).catch(() => {});
  return previous ? previous.slice(SHELL_CACHE_PREFIX.length) : "";
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const previousVersion = await removeOldShellCaches();
      await removeReplacedData(previousVersion).catch(() => {});
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "botc-offline-version") {
    event.ports[0]?.postMessage({ version: OFFLINE.version, notesStorageFormat: NOTES_STORAGE_FORMAT });
  }
});

async function handleNavigation(event) {
  const network = Promise.resolve(event.preloadResponse).then(
    (preloaded) => preloaded || fetch(event.request),
  );
  network.then(markReachable, markUnreachable);
  event.waitUntil(network.catch(() => null));

  const response = await within(network, NETWORK_TIMEOUT_MS);
  if (usable(response)) {
    return response;
  }

  const shell = await caches.match(OFFLINE.shell, { cacheName: SHELL_CACHE, ignoreVary: true });
  // Nothing cached (cannot happen once installed): keep waiting on the network, or fail with it.
  return shell || response || network;
}

async function handleVersioned(request, version) {
  const cached = await caches.match(request, {
    cacheName: `${SHELL_CACHE_PREFIX}${version}`,
    ignoreSearch: true,
    ignoreVary: true,
  });
  return cached || fetch(request);
}

function matchData(url) {
  return caches.match(url, { cacheName: DATA_CACHE, ignoreVary: true });
}

// Past the HTTP cache when there is a copy to compare with: then a 304 comes back as such.
function fetchData(request, cached) {
  const etag = cached && cached.headers.get("etag");
  return etag
    ? fetch(request.url, { cache: "no-store", headers: { "If-None-Match": etag } })
    : fetch(request);
}

async function handleData(event, cacheKey) {
  const cached = await matchData(cacheKey);
  const network = fetchData(event.request, cached).then(async (response) => {
    // The copy is current. (Vercel leaves the marker header off a 304, but only a server that knows the
    // ETag sends one.) Read again: the page may have been given `cached` in the meantime.
    if (response.status === 304) {
      return (await matchData(cacheKey)) || response;
    }
    if (cacheable(response)) {
      const copy = response.clone();
      event.waitUntil(caches.open(DATA_CACHE).then((cache) => cache.put(cacheKey, copy)));
    }
    return response;
  });
  network.then(markReachable, markUnreachable);
  // The refresh finishes (and updates the cache) even when the page is answered from the cache first.
  event.waitUntil(network.catch(() => null));

  const response = await within(network, serverSeemsUnreachable() ? 0 : NETWORK_TIMEOUT_MS);
  if (usable(response)) {
    return response;
  }
  if (cached) {
    return cached;
  }

  // The server does not answer and only an older version's copy is stored: say so at once, and the page
  // asks for that one (catalog-data.js) instead of waiting for this request to give up.
  const entry = OFFLINE.catalog.find(({ url }) => url === cacheKey);
  if (!response && entry && (await matchData(entry.replaces))) {
    return Response.error();
  }
  return response || network;
}

// The version whose worker was activated last, among those whose pages load OFFLINE.catalog.
const CATALOG_VERSION_KEY = "/__botc/catalog-version";

// Pages of the previous version may still be open, and offline they need the copies their version loads. So
// the replaced copies stay until the previous version, too, is one that loads the current endpoints, which
// is at the earliest the update after the one that brought those. And only once the current ones are stored.
async function removeReplacedData(previousVersion) {
  const meta = await caches.open(META_CACHE);
  const record = await meta.match(CATALOG_VERSION_KEY);
  const lastVersion = record ? await record.text() : "";
  await meta.put(CATALOG_VERSION_KEY, new Response(OFFLINE.version));
  if (!previousVersion || previousVersion !== lastVersion) {
    return;
  }

  const cache = await caches.open(DATA_CACHE);
  const current = await Promise.all(OFFLINE.catalog.map(({ url }) => cache.match(url)));
  if (current.every(Boolean)) {
    await Promise.all(OFFLINE.catalog.map(({ replaces }) => cache.delete(replaces)));
  }
}

async function handleAsset(event) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(event.request, { ignoreVary: true });
  const network = fetch(event.request).then((response) => {
    if (cacheable(response)) {
      const { pathname, search } = new URL(event.request.url);
      const stored = cache.put(event.request, response.clone());
      // Only when it was not there yet: a page still open on the version before uses the old one, and must not take
      // the new one away each time.
      const isNewFont = !cached && pathname.startsWith(FONT_DIRECTORY);
      event.waitUntil(isNewFont ? stored.then(() => removeReplacedAssets(cache, [{ url: pathname + search }])) : stored);
    }
    return response;
  });
  if (cached) {
    event.waitUntil(network.catch(() => null));
    return cached;
  }
  return network;
}

// A page route (/notes, /roles/r001, /) rather than a file or an API URL opened in the address bar.
function isAppRoute(pathname) {
  if (pathname.startsWith("/api/") || pathname.startsWith("/v/")) {
    return false;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !lastSegment.includes(".") || lastSegment === "index.html";
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return; // POST /api/deduction/analyze and anything else that changes or computes: network only.
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return; // Hotlinked role art and other cross-origin requests: not cached, may break offline.
  }

  if (request.mode === "navigate") {
    if (isAppRoute(url.pathname)) {
      event.respondWith(handleNavigation(event));
    }
    return;
  }

  const versioned = VERSIONED_PATH.exec(url.pathname);
  if (versioned) {
    event.respondWith(handleVersioned(request, versioned[1]));
    return;
  }

  if (!url.search && DATA_PATHS.has(url.pathname)) {
    event.respondWith(handleData(event, url.pathname));
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(handleAsset(event));
  }
});

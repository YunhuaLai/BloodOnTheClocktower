// Offline Service Worker. Served at /sw.js by backend/server.js with the manifest of the current frontend
// version prepended (self.__BOTC_OFFLINE__ = { version, files, shell, data }; see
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
//   instance that would hold the request for tens of seconds still opens the app in a few seconds.
// - /api/home, /api/bootstrap and /api/encyclopedia are network-first with the same timeout (an ETag
//   revalidation is cheap) and the last good copy is kept for offline use. After a request has timed out
//   or failed, data requests answer from the cache at once for a short while, refreshing it in the
//   background.
// - Same-origin images under /assets/ are cached as they are used. Everything else goes straight to the
//   network: POST /api/deduction/analyze, single-item API requests (offline they fail and the page shows
//   its load error), and cross-origin role art, whose opaque responses would eat the storage quota.

const OFFLINE = self.__BOTC_OFFLINE__;
if (!OFFLINE || !OFFLINE.version) {
  throw new Error("sw.js must be loaded from /sw.js, which carries the offline manifest");
}

const SHELL_CACHE_PREFIX = "botc-shell-";
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${OFFLINE.version}`;
const DATA_CACHE = "botc-data-v1";
const ASSET_CACHE = "botc-assets-v1";
const VERSIONED_PATH = /^\/v\/([0-9a-f]{16})\//;
// Long enough for a page shell or a 304 over a slow mobile connection, short enough that a server that
// will not answer (Render waking up takes 30 s or more) does not leave the player looking at a blank tab.
const NETWORK_TIMEOUT_MS = 3000;
// After a timeout or a network error, data requests skip the wait for this long.
const UNREACHABLE_GRACE_MS = 30000;

let unreachableUntil = 0;

function markReachable(response) {
  if (response && response.status < 500) {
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
  return Boolean(response) && response.status < 500;
}

async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  try {
    // /v/ URLs are immutable, so the copies the page just loaded into the HTTP cache are good to use.
    await cache.addAll(OFFLINE.files);
    const dataCache = await caches.open(DATA_CACHE);
    await Promise.all(
      OFFLINE.data.map(async (url) => {
        const response = await fetch(url, { cache: "no-cache" });
        if (!response.ok) {
          throw new Error(`${url} returned ${response.status}`);
        }
        await dataCache.put(url, response);
      }),
    );
  } catch (error) {
    // A half-filled cache must not survive: it would be kept as "the previous version" later.
    await caches.delete(SHELL_CACHE);
    throw error;
  }
}

// Keeps this version's cache and the newest other one (the version this worker replaced, which pages
// opened before the switch still load files from). caches.keys() lists caches in creation order.
async function removeOldShellCaches() {
  const others = (await caches.keys()).filter(
    (name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE,
  );
  const previous = others[others.length - 1];
  await Promise.all(others.filter((name) => name !== previous).map((name) => caches.delete(name)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await removeOldShellCaches();
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      await self.clients.claim();
    })(),
  );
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

async function handleData(event, cacheKey) {
  const network = fetch(event.request).then((response) => {
    if (response.ok) {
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

  const cached = await caches.match(cacheKey, { cacheName: DATA_CACHE, ignoreVary: true });
  return cached || response || network;
}

async function handleAsset(event) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(event.request, { ignoreVary: true });
  const network = fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(cache.put(event.request, copy));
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

  if (!url.search && OFFLINE.data.includes(url.pathname)) {
    event.respondWith(handleData(event, url.pathname));
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(handleAsset(event));
  }
});

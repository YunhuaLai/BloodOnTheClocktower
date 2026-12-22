// Keeps the catalog payloads for offline use, in the cache the Service Worker answers them from
// (frontend/sw.js; DATA_CACHE there is the same name).
//
// Installing the Service Worker does not download them, so that a first visit costs little and a slow
// connection cannot fail the installation. They get there in two ways instead:
// - whatever a page loaded is kept at once (keepForOffline). On a first visit the page loads its data before
//   the worker is there to see it, and someone who opened the game page once must be able to play offline;
// - once the page is idle, what is still missing is fetched in the background (saveCatalogForOffline).
//   Not in data-saver mode, and a failure only means that the next visit tries again.

const DATA_CACHE = "botc-data-v1";
// The server's marker header (backend/offline-manifest.js): a login page of some Wi-Fi does not have it.
const APP_HEADER = "X-Botc-App";
export const CATALOG_URLS = ["/api/catalog", "/api/details"];

const keptUrls = new Set();

// Only where a Service Worker can use them: without one the copies would just take up space.
function openDataCache() {
  if (!globalThis.navigator?.serviceWorker || !globalThis.caches) {
    return null;
  }
  return globalThis.caches.open(DATA_CACHE);
}

/**
 * Stores the response to one of CATALOG_URLS for offline use (it is used up: pass a clone). Never throws;
 * the page works the same without the copy. `replace`: the page found the stored copy to be out of date.
 */
export async function keepForOffline(url, response, { replace = false } = {}) {
  try {
    keptUrls.add(url);
    const cache = await openDataCache();
    // Already there: the Service Worker keeps it up to date from here on.
    if (!cache || response.headers.get(APP_HEADER) !== "1" || (!replace && (await cache.match(url)))) {
      await response.body?.cancel();
      return;
    }
    await cache.put(url, response);
  } catch (error) {
    console.warn("Could not keep the catalog for offline use", error);
  }
}

/**
 * The copy of a catalog payload on this device, or null. Read from the cache itself, so it never starts a
 * download and does not wait for a network that hangs. Never throws.
 */
export async function readStored(url) {
  try {
    const cache = await openDataCache();
    const response = await cache?.match(url, { ignoreVary: true });
    return response ? await response.json() : null;
  } catch (error) {
    console.warn("Could not read the stored catalog", error);
    return null;
  }
}

function whenIdle() {
  return new Promise((resolve) => {
    if (typeof globalThis.requestIdleCallback === "function") {
      globalThis.requestIdleCallback(resolve, { timeout: 10000 });
    } else {
      setTimeout(resolve, 3000);
    }
  });
}

/**
 * Fetches, one after the other, the catalog payloads this page has not loaded itself. A copy that is
 * already stored is only revalidated by the Service Worker (a 304 while the data is unchanged).
 */
export async function saveCatalogForOffline() {
  const container = globalThis.navigator?.serviceWorker;
  if (!container || !globalThis.caches || globalThis.navigator.connection?.saveData) {
    return;
  }
  try {
    await container.ready; // the page's own files first
    for (const url of CATALOG_URLS) {
      await whenIdle();
      if (keptUrls.has(url)) {
        continue;
      }
      const response = await fetch(url, { priority: "low" });
      if (response.ok) {
        await keepForOffline(url, response);
      }
    }
  } catch (error) {
    console.warn("Could not save the catalog for offline use", error);
  }
}

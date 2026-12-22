// Loads the encyclopedia into state, no more of it than the page needs:
// - loadBootstrapCatalog: /api/catalog, every role / script / jinx / term with what lists and search show;
// - ensureFullCatalog: that plus /api/details, for the notes page and the deduction;
// - ensureCatalogDetail: one item, for its detail page, without waiting for either. When that request fails or
//   hangs, the page shows what this device has.
//
// /api/bootstrap and /api/encyclopedia hold the same data in the format older versions used. They are the
// fallback when the current ones do not answer: offline right after an update, this browser may only have
// the old ones cached (frontend/sw.js), and a server that was rolled back only knows those.

import { addDetails, readCollections } from "./catalog-format.js";
import { CATALOG_URLS, keepForOffline, readStored } from "./offline-data.js";
import { state } from "./state.js";

// How long a detail page waits for the network before it uses what is stored on this device. The Service
// Worker gives up on the whole-table endpoints after the same time, but single items do not go through it.
const DETAIL_TIMEOUT_MS = 3000;

const detailRequests = {
  roles: new Map(),
  scripts: new Map(),
  jinxes: new Map(),
  terms: new Map(),
};

// The items a detail page needs when the catalog is not loaded, by kind and id: the item itself and the
// names it links to, shaped like state ({ roles, scripts, jinxes, terms }). They must not go into state:
// reading a saved game drops the custom roles that state.roles does not know (normalizeGame in
// notes-state.js), which is right for the whole catalog and would destroy data with a part of it.
const detailCatalogs = {
  roles: new Map(),
  scripts: new Map(),
  jinxes: new Map(),
  terms: new Map(),
};

// `revision` of the /api/catalog data in state; null when it came from one of the older endpoints.
let catalogRevision = null;
// The full catalog in state was put together from a catalog and details of different library versions.
let mixedRevisions = false;

let bootstrapRequest = null;
let fullCatalogRequest = null;
let homeRequest = null;

function replaceById(items, nextItem) {
  const index = items.findIndex((item) => item.id === nextItem.id);
  if (index === -1) {
    items.push(nextItem);
    return nextItem;
  }

  items[index] = {
    ...items[index],
    ...nextItem,
  };
  return items[index];
}

// refresh: past the browser's HTTP cache (unchanged data is still only a 304).
async function fetchJson(pathname, { notFoundNull = false, refresh = false } = {}) {
  const response = await fetch(pathname, refresh ? { cache: "no-cache" } : undefined);
  if (notFoundNull && response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`${pathname} returned ${response.status}`);
  }

  const copy = CATALOG_URLS.includes(pathname) ? response.clone?.() : null;
  const data = await response.json();
  if (copy) {
    void keepForOffline(pathname, copy, { replace: refresh });
  }
  return data;
}

// For an endpoint with an older counterpart. If neither answers, the first failure is the one to report.
async function withFallback(load, loadFallback) {
  try {
    return await load();
  } catch (error) {
    try {
      return await loadFallback();
    } catch {
      throw error;
    }
  }
}

function applyCatalogData(collections, { full = false } = {}) {
  state.rules = collections.rules;
  state.scripts = collections.scripts;
  state.roles = collections.roles;
  state.jinxes = collections.jinxes;
  state.terms = collections.terms;
  state.catalog.bootstrapLoaded = true;
  state.catalog.fullLoaded = Boolean(full);
  state.catalog.homeLoaded = true;
  state.catalog.counts = {
    scripts: state.scripts.length,
    roles: state.roles.length,
    jinxes: state.jinxes.length,
    terms: state.terms.length,
  };
}

export async function loadHomeCatalog() {
  if (state.catalog.homeLoaded) {
    return;
  }

  if (state.catalog.bootstrapLoaded || state.catalog.fullLoaded) {
    state.catalog.homeLoaded = true;
    return;
  }

  if (!homeRequest) {
    homeRequest = fetchJson("/api/home")
      .then((data) => {
        state.rules = data.rules || [];
        state.catalog.counts = {
          ...state.catalog.counts,
          ...(data.counts || {}),
        };
        state.catalog.homeLoaded = true;
      })
      .catch((error) => {
        homeRequest = null;
        throw error;
      });
  }

  return homeRequest;
}

export async function loadBootstrapCatalog() {
  if (state.catalog.bootstrapLoaded) {
    return;
  }

  if (!bootstrapRequest) {
    bootstrapRequest = withFallback(
      () => fetchJson("/api/catalog"),
      () => fetchJson("/api/bootstrap"),
    )
      .then((data) => {
        if (!state.catalog.fullLoaded) {
          applyCatalogData(readCollections(data));
          catalogRevision = data.revision ?? null;
        }
      })
      .catch((error) => {
        bootstrapRequest = null;
        throw error;
      });
  }

  return bootstrapRequest;
}

// Both halves again, for when the ones at hand do not belong together. null if that gives no matching pair.
async function reloadMatchingPair() {
  try {
    const [catalog, details] = await Promise.all(CATALOG_URLS.map((url) => fetchJson(url, { refresh: true })));
    return catalog.revision === details.catalogRevision ? addDetails(readCollections(catalog), details) : null;
  } catch {
    return null;
  }
}

async function loadCatalogWithDetails() {
  const [details] = await Promise.all([fetchJson("/api/details"), loadBootstrapCatalog()]);
  if (details.catalogRevision === catalogRevision) {
    return { collections: addDetails(state, details) };
  }

  // The library changed between the two requests, or one of them was answered from an older offline copy.
  const collections = await reloadMatchingPair();
  if (collections) {
    return { collections };
  }
  // Offline with such a pair stored. Nearly everything matches, only what was added or changed since may
  // lack its details, so play on with it; the next ensureFullCatalog tries again. Not /api/encyclopedia:
  // where it is not stored either, a network that hangs would keep the notes page from opening at all.
  return { collections: addDetails(state, details), mixed: true };
}

// state holds a mixed catalog: replace it if a matching pair can be had, otherwise it stays as it is.
async function repairMixedCatalog() {
  const collections = await reloadMatchingPair();
  return collections ? { collections } : { collections: state, mixed: true };
}

function applyFullCatalog({ collections, mixed = false }) {
  applyCatalogData(collections, { full: true });
  mixedRevisions = mixed;
}

export async function ensureFullCatalog() {
  if (state.catalog.fullLoaded && !mixedRevisions) {
    return;
  }

  if (!fullCatalogRequest) {
    fullCatalogRequest = (mixedRevisions
      ? repairMixedCatalog()
      : withFallback(loadCatalogWithDetails, async () => ({
          collections: readCollections(await fetchJson("/api/encyclopedia")),
        }))
    )
      .then((loaded) => {
        applyFullCatalog(loaded);
        if (loaded.mixed) {
          fullCatalogRequest = null;
        }
      })
      .catch((error) => {
        fullCatalogRequest = null;
        throw error;
      });
  }

  return fullCatalogRequest;
}

function getCollection(kind) {
  if (kind === "roles") {
    return state.roles;
  }

  if (kind === "scripts") {
    return state.scripts;
  }

  if (kind === "jinxes") {
    return state.jinxes;
  }

  return state.terms;
}

function hasFullDetail(kind, item) {
  if (!item) {
    return false;
  }

  if (kind === "roles") {
    return Boolean(item.detail && item.abilityData);
  }

  if (kind === "scripts") {
    return Boolean(item.detail);
  }

  if (kind === "jinxes") {
    return Boolean(item.rule);
  }

  return Boolean(item.detail);
}

function findItem(kind, id) {
  return getCollection(kind).find((item) => item.id === id) || null;
}

/** Whether there is anything to show of an item: at least its row in the catalog, maybe without details. */
export function hasCatalogItem(kind, id) {
  return Boolean(findItem(kind, id));
}

// Puts the catalog stored on this device into state, as much of it as there is, for a detail page whose
// request is not answered. Only reads the cache: it must not start a download of hundreds of KB.
async function useStoredCatalog(kind, id) {
  const [catalog, details] = await Promise.all(CATALOG_URLS.map((url) => readStored(url)));
  if (catalog && !state.catalog.bootstrapLoaded) {
    applyCatalogData(readCollections(catalog));
    catalogRevision = catalog.revision ?? null;
  }
  if (state.catalog.fullLoaded) {
    return;
  }
  if (details && state.catalog.bootstrapLoaded) {
    applyFullCatalog({ collections: addDetails(state, details), mixed: details.catalogRevision !== catalogRevision });
    return;
  }

  // Right after an update this may be the only full copy. It can lack what is new in the catalog in state.
  const older = await readStored("/api/encyclopedia");
  const collections = older && readCollections(older);
  if (collections?.[kind].some((item) => item.id === id) && !state.catalog.fullLoaded) {
    applyFullCatalog({ collections });
    catalogRevision = null;
  }
}

function takesLongerThan(promise, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), timeoutMs);
    const settled = () => {
      clearTimeout(timer);
      resolve(false);
    };
    promise.then(settled, settled);
  });
}

/**
 * The item with everything its detail page shows, or null when there is no such item. Rejects when the
 * details cannot be had; the page can then still show what the catalog says (hasCatalogItem).
 *
 * When the network has not answered after a few seconds, the copy on this device is used if it has the
 * details. If only the catalog has the item, onPartial is called and the wait for the details goes on.
 */
export async function ensureCatalogDetail(kind, id, { onPartial } = {}) {
  const existing = findItem(kind, id);
  if (hasFullDetail(kind, existing)) {
    return existing;
  }

  const loading = loadDetail(kind, id);
  if (await takesLongerThan(loading, DETAIL_TIMEOUT_MS)) {
    detailRequests[kind].delete(id); // it may never be answered: until it is, the next visit asks again
    await useStoredCatalog(kind, id);
    const item = findItem(kind, id);
    if (hasFullDetail(kind, item)) {
      return item; // should the answer still come, it updates the item in state for the next visit
    }
    if (item) {
      onPartial?.();
    }
  }
  return loading;
}

// One item from the server, or from the full catalog when the server's answer cannot be had.
async function loadDetail(kind, id) {
  const requests = detailRequests[kind];
  if (!requests.has(id)) {
    requests.set(id, fetchJson(`/api/${kind}/${encodeURIComponent(id)}`, { notFoundNull: true }));
  }

  const request = requests.get(id);
  let answer;
  try {
    answer = await request;
  } catch (error) {
    if (requests.get(id) === request) {
      requests.delete(id); // a failed request is not the answer: the next visit asks again
    }
    const stored = findItem(kind, id);
    if (hasFullDetail(kind, stored)) {
      return stored; // the page has long been showing the copy on this device
    }
    // Detail requests are not cached for offline use, the full catalog is (frontend/sw.js).
    try {
      await ensureFullCatalog();
    } catch {
      await loadBootstrapCatalog().catch(() => {}); // details failed first; the catalog may still be coming
      throw error;
    }
    const item = findItem(kind, id);
    if (item && mixedRevisions && !hasFullDetail(kind, item)) {
      throw error; // new in the catalog, and the stored details are older
    }
    return item;
  }

  requests.set(id, request); // back in its place if it had been given up on
  if (!answer) {
    return null;
  }

  const { related, ...item } = answer;
  if (related && !state.catalog.bootstrapLoaded) {
    const catalog = { roles: [], scripts: [], jinxes: [], terms: [], ...related };
    detailCatalogs[kind].set(id, { ...catalog, [kind]: [item, ...catalog[kind].filter((other) => other.id !== id)] });
    return item;
  }

  await loadBootstrapCatalog(); // a server from before `related`: the names have to come from the catalog
  return replaceById(getCollection(kind), item);
}

/** Where the detail page of an item looks things up: state, or the part of the catalog that came with it. */
export function getDetailCatalog(kind, id) {
  return hasFullDetail(kind, findItem(kind, id)) ? state : detailCatalogs[kind].get(id) || state;
}

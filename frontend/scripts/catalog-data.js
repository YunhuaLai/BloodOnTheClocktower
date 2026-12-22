// Loads the encyclopedia into state, no more of it than the page needs:
// - loadBootstrapCatalog: /api/catalog, every role / script / jinx / term with what lists and search show;
// - ensureFullCatalog: that plus /api/details, for the notes page and the deduction;
// - ensureCatalogDetail: one item, for its detail page, without waiting for either.
//
// /api/bootstrap and /api/encyclopedia hold the same data in the format older versions used. They are the
// fallback when the current ones do not answer: offline right after an update, this browser may only have
// the old ones cached (frontend/sw.js), and a server that was rolled back only knows those.

import { addDetails, readCollections } from "./catalog-format.js";
import { CATALOG_URLS, keepForOffline } from "./offline-data.js";
import { state } from "./state.js";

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
      .then(({ collections, mixed = false }) => {
        applyCatalogData(collections, { full: true });
        mixedRevisions = mixed;
        if (mixed) {
          fullCatalogRequest = null;
        }
        Object.values(detailRequests).forEach((requests) => requests.clear());
        Object.values(detailCatalogs).forEach((catalogs) => catalogs.clear());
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

/** The item with everything its detail page shows, or null when there is no such item. */
export async function ensureCatalogDetail(kind, id) {
  const existing = findItem(kind, id);
  if (hasFullDetail(kind, existing)) {
    return existing;
  }

  const requests = detailRequests[kind];
  if (!requests.has(id)) {
    requests.set(id, fetchJson(`/api/${kind}/${encodeURIComponent(id)}`, { notFoundNull: true }));
  }

  let answer;
  try {
    answer = await requests.get(id);
  } catch (error) {
    requests.delete(id); // a failed request is not the answer: the next visit asks again
    // Detail requests are not cached for offline use, the full catalog is (frontend/sw.js).
    try {
      await ensureFullCatalog();
    } catch {
      throw error;
    }
    return findItem(kind, id);
  }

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

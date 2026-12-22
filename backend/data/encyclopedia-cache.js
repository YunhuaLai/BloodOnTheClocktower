const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { augmentEncyclopedia } = require("./catalog");
const { buildCatalogData, buildDetailsData, buildRelated } = require("./catalog-payloads");
const { buildBootstrapData, buildHomeData } = require("./catalog-summaries");
const { getImageAssetDirectories } = require("./image-assets");
const { loadLibraryData } = require("./library");

const LIBRARY_DIR = process.env.BOTC_LIBRARY_DIR
  ? path.resolve(process.env.BOTC_LIBRARY_DIR)
  : path.join(__dirname, "library");
const COMPILED_DATA_DIR = process.env.BOTC_COMPILED_DATA_DIR
  ? path.resolve(process.env.BOTC_COMPILED_DATA_DIR)
  : path.resolve(__dirname, "..", "..", "dist", "data");
const COMPILED_FILES = {
  bootstrap: path.join(COMPILED_DATA_DIR, "bootstrap.json"),
  encyclopedia: path.join(COMPILED_DATA_DIR, "encyclopedia.json"),
  home: path.join(COMPILED_DATA_DIR, "home.json"),
};
// Also written by npm run build, but worked out from the encyclopedia when a file is missing (a dist/data
// from before they existed).
const OPTIONAL_COMPILED_FILES = {
  catalog: path.join(COMPILED_DATA_DIR, "catalog.json"),
  details: path.join(COMPILED_DATA_DIR, "details.json"),
};

function getCacheCheckIntervalMs() {
  const configured = Number(process.env.DATA_CACHE_CHECK_INTERVAL_MS);
  if (Number.isFinite(configured) && configured >= 0) {
    return configured;
  }

  return process.env.NODE_ENV === "production" ? 60_000 : 1_000;
}

const CACHE_CHECK_INTERVAL_MS = getCacheCheckIntervalMs();

let cachedEntry = null;
let lastSignatureCheckAt = 0;
const compiledBuffers = new Map();

function collectDirectorySignature(directoryPath) {
  if (!fs.existsSync(directoryPath)) {
    return "missing";
  }

  let fileCount = 0;
  let latestMtimeMs = 0;

  function visit(currentPath) {
    const entries = fs.readdirSync(currentPath, { withFileTypes: true });

    entries.forEach((entry) => {
      const entryPath = path.join(currentPath, entry.name);

      if (entry.isDirectory()) {
        visit(entryPath);
        return;
      }

      if (!entry.isFile()) {
        return;
      }

      const stats = fs.statSync(entryPath);
      fileCount += 1;
      latestMtimeMs = Math.max(latestMtimeMs, stats.mtimeMs);
    });
  }

  visit(directoryPath);
  return `${fileCount}:${latestMtimeMs}`;
}

function collectDataSignature() {
  if (hasCompiledData()) {
    const stats = fs.statSync(COMPILED_FILES.encyclopedia);
    return `compiled:${stats.size}:${stats.mtimeMs}`;
  }

  return [LIBRARY_DIR, ...getImageAssetDirectories()]
    .map((directoryPath) => `${directoryPath}:${collectDirectorySignature(directoryPath)}`)
    .join("|");
}

function hasCompiledData() {
  return Object.values(COMPILED_FILES).every((filePath) => fs.existsSync(filePath));
}

function getCompiledBuffer(kind) {
  const filePath = COMPILED_FILES[kind] || OPTIONAL_COMPILED_FILES[kind];
  if (!filePath || !hasCompiledData() || !fs.existsSync(filePath)) {
    return null;
  }

  if (!compiledBuffers.has(kind)) {
    compiledBuffers.set(kind, fs.readFileSync(filePath));
  }

  return compiledBuffers.get(kind);
}

function createIndex(items) {
  return new Map((items || []).filter((item) => item?.id).map((item) => [item.id, item]));
}

function buildCacheEntry(signature) {
  const compiled = getCompiledBuffer("encyclopedia");
  const data = compiled
    ? JSON.parse(compiled.toString("utf8"))
    : augmentEncyclopedia(loadLibraryData());

  return {
    bootstrap: buildBootstrapData(data),
    data,
    home: buildHomeData(data),
    indexes: {
      scriptsById: createIndex(data.scripts),
      rolesById: createIndex(data.roles),
      jinxesById: createIndex(data.jinxes),
      termsById: createIndex(data.terms),
    },
    // Response bodies of the whole-collection endpoints for this data version (see getJsonPayload). They
    // live on the entry so a rebuild drops them with everything else.
    payloads: new Map(),
    signature,
  };
}

function getCacheEntry() {
  const now = Date.now();

  if (cachedEntry && now - lastSignatureCheckAt < CACHE_CHECK_INTERVAL_MS) {
    return cachedEntry;
  }

  const signature = collectDataSignature();
  lastSignatureCheckAt = now;

  if (!cachedEntry || cachedEntry.signature !== signature) {
    // A rebuild (npm run build) replaced dist/data: drop the raw buffers too, or the JSON endpoints keep
    // serving the files read before the rebuild until the server restarts.
    compiledBuffers.clear();
    cachedEntry = buildCacheEntry(signature);
  }

  return cachedEntry;
}

function getEncyclopediaData() {
  return getCacheEntry().data;
}

function getEncyclopediaJson() {
  return getJsonPayload("encyclopedia").body;
}

function getBootstrapData() {
  return getCacheEntry().bootstrap;
}

function getBootstrapJson() {
  return getJsonPayload("bootstrap").body;
}

function getHomeData() {
  return getCacheEntry().home;
}

function getHomeJson() {
  return getJsonPayload("home").body;
}

function createJsonPayload(body) {
  let gzipPromise = null;

  return {
    body,
    // Content hash, weak because the gzip and identity encodings share it (Vary: Accept-Encoding).
    etag: `W/"${crypto.createHash("sha1").update(body).digest("base64url")}"`,
    getGzip() {
      if (!gzipPromise) {
        gzipPromise = new Promise((resolve, reject) => {
          zlib.gzip(body, (error, compressed) => (error ? reject(error) : resolve(compressed)));
        });
        gzipPromise.catch(() => {
          gzipPromise = null;
        });
      }
      return gzipPromise;
    },
  };
}

// What each payload contains when there is no compiled file for it.
const PAYLOAD_BUILDERS = {
  home: (entry) => entry.home,
  catalog: (entry) => buildCatalogData(entry.data),
  details: (entry) => buildDetailsData(entry.data),
  bootstrap: (entry) => entry.bootstrap,
  encyclopedia: (entry) => entry.data,
  scripts: (entry) => entry.data.scripts || [],
  roles: (entry) => entry.data.roles || [],
  jinxes: (entry) => entry.data.jinxes || [],
  terms: (entry) => entry.data.terms || [],
};

/**
 * The JSON body of one of the whole-collection endpoints (/api/home, /api/catalog, /api/details,
 * /api/roles…; the keys of PAYLOAD_BUILDERS) for the current data version: { body, etag, getGzip() }.
 * The body, its ETag and its gzip are worked out once per version, on first use; a changed data signature
 * (npm run build, library edits) starts over.
 */
function getJsonPayload(kind) {
  const entry = getCacheEntry();
  let payload = entry.payloads.get(kind);

  if (!payload) {
    if (!Object.hasOwn(PAYLOAD_BUILDERS, kind)) {
      throw new Error(`Unknown catalog payload: ${kind}`);
    }
    const body = getCompiledBuffer(kind) || Buffer.from(JSON.stringify(PAYLOAD_BUILDERS[kind](entry)));
    payload = createJsonPayload(body);
    entry.payloads.set(kind, payload);
  }

  return payload;
}

function getScriptById(id) {
  return getCacheEntry().indexes.scriptsById.get(id) || null;
}

function getRoleById(id) {
  return getCacheEntry().indexes.rolesById.get(id) || null;
}

function getJinxById(id) {
  return getCacheEntry().indexes.jinxesById.get(id) || null;
}

function getTermById(id) {
  return getCacheEntry().indexes.termsById.get(id) || null;
}

/** The names and labels of other items that this item's detail page shows (see buildRelated). */
function getRelated(kind, item) {
  const entry = getCacheEntry();
  return buildRelated(kind, item, entry.data, entry.indexes);
}

module.exports = {
  CACHE_CHECK_INTERVAL_MS,
  COMPILED_DATA_DIR,
  getBootstrapData,
  getBootstrapJson,
  getEncyclopediaData,
  getEncyclopediaJson,
  getHomeData,
  getHomeJson,
  getJinxById,
  getJsonPayload,
  getRelated,
  getRoleById,
  getScriptById,
  getTermById,
};

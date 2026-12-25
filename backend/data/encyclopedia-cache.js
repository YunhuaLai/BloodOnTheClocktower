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

/**
 * What is kept for the current data version; a rebuild drops all of it at once.
 * - payloads: response bodies of the whole-collection endpoints (see getJsonPayload);
 * - library: the parsed encyclopedia, null until something needs it (see getLibrary).
 */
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
    cachedEntry = { library: null, payloads: new Map(), signature };
  }

  return cachedEntry;
}

/**
 * { data, indexes } of an entry. Parsing the 15 MB encyclopedia blocks the server for hundreds of milliseconds,
 * so only what looks inside it (single items, the deduction fallback, payloads without a compiled file) gets here.
 */
function getLibrary(entry = getCacheEntry()) {
  if (!entry.library) {
    const compiled = getCompiledBuffer("encyclopedia");
    const data = compiled
      ? JSON.parse(compiled.toString("utf8"))
      : augmentEncyclopedia(loadLibraryData());
    entry.library = {
      data,
      indexes: {
        scriptsById: createIndex(data.scripts),
        rolesById: createIndex(data.roles),
        jinxesById: createIndex(data.jinxes),
        termsById: createIndex(data.terms),
      },
    };
  }

  return entry.library;
}

function getEncyclopediaData() {
  return getLibrary().data;
}

/**
 * Throws unless every data file npm run build writes can be opened and has something in it. For /api/health, which
 * is asked every few seconds: reads no content.
 */
function assertCompiledDataReadable() {
  Object.values({ ...COMPILED_FILES, ...OPTIONAL_COMPILED_FILES }).forEach((filePath) => {
    const descriptor = fs.openSync(filePath, "r");
    try {
      const stats = fs.fstatSync(descriptor);
      if (!stats.isFile() || !stats.size) {
        throw new Error(`Compiled data file is empty: ${filePath}`);
      }
    } finally {
      fs.closeSync(descriptor);
    }
  });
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

// What each payload contains when there is no compiled file for it, from the encyclopedia's data.
const PAYLOAD_BUILDERS = {
  home: buildHomeData,
  catalog: buildCatalogData,
  details: buildDetailsData,
  bootstrap: buildBootstrapData,
  encyclopedia: (data) => data,
  scripts: (data) => data.scripts || [],
  roles: (data) => data.roles || [],
  jinxes: (data) => data.jinxes || [],
  terms: (data) => data.terms || [],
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
    const body = getCompiledBuffer(kind) || Buffer.from(JSON.stringify(PAYLOAD_BUILDERS[kind](getLibrary(entry).data)));
    payload = createJsonPayload(body);
    entry.payloads.set(kind, payload);
  }

  return payload;
}

function getScriptById(id) {
  return getLibrary().indexes.scriptsById.get(id) || null;
}

function getRoleById(id) {
  return getLibrary().indexes.rolesById.get(id) || null;
}

function getJinxById(id) {
  return getLibrary().indexes.jinxesById.get(id) || null;
}

function getTermById(id) {
  return getLibrary().indexes.termsById.get(id) || null;
}

/** The names and labels of other items that this item's detail page shows (see buildRelated). */
function getRelated(kind, item) {
  const { data, indexes } = getLibrary();
  return buildRelated(kind, item, data, indexes);
}

module.exports = {
  CACHE_CHECK_INTERVAL_MS,
  COMPILED_DATA_DIR,
  assertCompiledDataReadable,
  getEncyclopediaData,
  getJinxById,
  getJsonPayload,
  getRelated,
  getRoleById,
  getScriptById,
  getTermById,
};

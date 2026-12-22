// The catalog the server draws detail pages and the sitemap from (backend/pages.js): dist/data/catalog.json and
// details.json, the two files the browser loads, put together by the browser's own reader.
//
// Not encyclopedia-cache.js: that parses the full encyclopedia, six times the size, which the first page a new
// server instance sends should not have to wait for. And only ever the built files. Without them (npm start
// before npm run build) there is no page catalog, and pages are sent without content, as the browser can
// still load it; reading thousands of YAML files is not something a page request should start.

const fs = require("node:fs");
const path = require("node:path");

const { CACHE_CHECK_INTERVAL_MS, COMPILED_DATA_DIR } = require("./encyclopedia-cache");

const FILES = ["catalog.json", "details.json"].map((name) => path.join(COMPILED_DATA_DIR, name));

let cached = null;
let cachedSignature = "";
let checkedAt = 0;

function readSignature() {
  return FILES.map((file) => {
    const stats = fs.statSync(file, { throwIfNoEntry: false });
    return stats ? `${stats.size}:${stats.mtimeMs}` : "missing";
  }).join("|");
}

/**
 * { scripts, roles, jinxes, terms, … } as the browser's full catalog, or null when there are no built files. Read
 * again after a rebuild. format: the module frontend/scripts/catalog-format.js.
 */
function getPageCatalog(format) {
  const now = Date.now();
  if (checkedAt && now - checkedAt < CACHE_CHECK_INTERVAL_MS) {
    return cached;
  }
  checkedAt = now;

  const signature = readSignature();
  if (signature === cachedSignature) {
    return cached;
  }
  if (signature.includes("missing")) {
    cached = null;
  } else {
    try {
      const [catalog, details] = FILES.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
      cached = format.addDetails(format.readCollections(catalog), details);
    } catch (error) {
      // Most likely npm run build is writing them right now: keep what there is and look again next time.
      console.warn("Page catalog: could not be read, keeping the previous one:", error);
      return cached;
    }
  }
  cachedSignature = signature;
  return cached;
}

module.exports = { getPageCatalog };

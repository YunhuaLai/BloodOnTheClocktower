// Offline support: the precache manifest, the version stamp and the page shell for the Service Worker
// (frontend/sw.js).
//
// Why versioned URLs. A page load must never mix modules from two frontend versions (an old page whose
// analysis Worker loads the new deduction core, a new main.js importing an old module from a cache). So
// every precached file is served under /v/<version>/<path>, where <version> is a hash of the contents of
// all of them, and the page shell (index.html) points its stylesheet and entry module at that prefix.
// Relative imports, CSS @imports and new URL("./worker.js", import.meta.url) then all stay inside the
// version the page started with, whatever the Service Worker or the server does later:
// - the Service Worker keeps one cache per version and answers /v/<version>/ requests only from that
//   version's cache, so it can take over at once (skipWaiting) without ever handing an open page a
//   file from another version;
// - the server answers /v/<version>/ only for the version it has now (404 otherwise), and checks each
//   file's content against the manifest before sending it, so it never puts other content under a
//   version's URL either. Those URLs are content-addressed, hence the immutable Cache-Control.
//
// The file list is worked out from frontend/ on every check, so a new module is precached without
// anyone updating a list. The version is recomputed when any file's size or mtime changes, which keeps
// `npm start` usable: edit a file, refresh, and the page shell already names the new version.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_FRONTEND_DIR = path.resolve(__dirname, "..", "frontend");

// What the page needs to run: markup, styles and modules. Images are left out on purpose: the local ones
// are decorative and cached at runtime, and the role art is hotlinked from other sites.
const PRECACHE_EXTENSIONS = new Set([".css", ".html", ".js"]);

// The Service Worker's own source: served at /sw.js with the manifest prepended, never precached (a
// worker caching itself would only keep an update from being noticed).
const SERVICE_WORKER_FILE = "sw.js";

// The catalog endpoints the app loads at startup (frontend/scripts/catalog-data.js). The Service Worker
// stores them next to the shell so /notes, /roles, /scripts and /terms open without the server.
const OFFLINE_DATA_URLS = ["/api/home", "/api/bootstrap", "/api/encyclopedia"];

// Marks a response as written by this server (backend/server.js puts it on every response, 304s
// included). The Service Worker gets the name through the manifest and treats an unmarked response, such
// as Render's "waking up" page or a captive-portal login, as no answer at all: it falls back to the
// cache and never stores it.
const APP_RESPONSE_HEADER = "X-Botc-App";
const APP_RESPONSE_HEADER_VALUE = "1";

const VERSION_PATTERN = /^[0-9a-f]{16}$/;
const VERSIONED_PREFIX = "/v/";

function shouldPrecache(relativePath) {
  if (relativePath === SERVICE_WORKER_FILE) {
    return false;
  }
  return PRECACHE_EXTENSIONS.has(path.posix.extname(relativePath).toLowerCase());
}

function walk(directory, relativeDirectory, files) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  entries.forEach((entry) => {
    const absolutePath = path.join(directory, entry.name);
    const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walk(absolutePath, relativePath, files);
    } else if (entry.isFile() && shouldPrecache(relativePath)) {
      files.push({ relativePath, absolutePath });
    }
  });
  return files;
}

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function statSignature(frontendDir, files) {
  const parts = files.map(({ relativePath, absolutePath }) => {
    const stats = fs.statSync(absolutePath);
    return `${relativePath}:${stats.size}:${stats.mtimeMs}`;
  });
  const swPath = path.join(frontendDir, SERVICE_WORKER_FILE);
  const swStats = fs.existsSync(swPath) ? fs.statSync(swPath) : null;
  parts.push(`${SERVICE_WORKER_FILE}:${swStats ? `${swStats.size}:${swStats.mtimeMs}` : "missing"}`);
  return parts.join("|");
}

function buildManifest(frontendDir, files, signature) {
  const hashes = new Map();
  files.forEach(({ relativePath, absolutePath }) => {
    hashes.set(relativePath, sha256(fs.readFileSync(absolutePath)));
  });

  const swPath = path.join(frontendDir, SERVICE_WORKER_FILE);
  const swSource = fs.existsSync(swPath) ? fs.readFileSync(swPath, "utf8") : "";
  const relativePaths = [...hashes.keys()].sort();
  // The worker's own source counts too: changing its caching logic must reach browsers as a new version.
  const versionInput = relativePaths
    .map((relativePath) => `${relativePath}\0${hashes.get(relativePath)}`)
    .concat(`${SERVICE_WORKER_FILE}\0${sha256(swSource)}`)
    .join("\n");

  return {
    files: relativePaths,
    hashes,
    signature,
    swSource,
    version: sha256(versionInput).slice(0, 16),
  };
}

/**
 * Tracks one frontend directory. getManifest() re-stats the files and rebuilds the manifest when any of
 * them changed; getCachedManifest() skips the stat walk (for the many /v/ requests of one page load,
 * which verify each file's hash instead).
 */
function createOfflineManifestSource(frontendDir = DEFAULT_FRONTEND_DIR) {
  let cached = null;

  function getManifest() {
    const files = walk(frontendDir, "", []);
    const signature = statSignature(frontendDir, files);
    if (!cached || cached.signature !== signature) {
      cached = buildManifest(frontendDir, files, signature);
    }
    return cached;
  }

  function getCachedManifest() {
    return cached || getManifest();
  }

  return { frontendDir, getCachedManifest, getManifest };
}

function versionedUrl(version, relativePath) {
  return `${VERSIONED_PREFIX}${version}/${relativePath}`;
}

/**
 * Splits /v/<version>/<path> into its parts, or returns null for any other pathname (also for a
 * malformed version or a path that tries to leave the frontend directory).
 */
function parseVersionedPath(pathname) {
  if (!pathname.startsWith(VERSIONED_PREFIX)) {
    return null;
  }
  const rest = pathname.slice(VERSIONED_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash === -1) {
    return null;
  }
  const version = rest.slice(0, slash);
  const relativePath = rest.slice(slash + 1);
  if (!VERSION_PATTERN.test(version) || !relativePath) {
    return null;
  }
  if (relativePath.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  return { relativePath, version };
}

/**
 * index.html with every root-relative src/href that names a precached file ("/styles.css",
 * "/scripts/main.js") moved under /v/<version>/. Navigation links (/notes, /roles…) are not files and
 * stay as they are.
 */
function renderShellHtml(html, manifest) {
  const precached = new Set(manifest.files);
  return String(html).replace(/(\s(?:src|href)=")\/([^"?#]+)"/g, (match, prefix, relativePath) =>
    precached.has(relativePath) ? `${prefix}${versionedUrl(manifest.version, relativePath)}"` : match,
  );
}

/**
 * The script served at /sw.js: the manifest for this version, then frontend/sw.js. Any change to the
 * frontend changes these bytes, which is how the browser's update check notices a new version.
 */
function renderServiceWorkerScript(manifest) {
  const payload = {
    version: manifest.version,
    files: manifest.files.map((relativePath) => versionedUrl(manifest.version, relativePath)),
    shell: versionedUrl(manifest.version, "index.html"),
    data: OFFLINE_DATA_URLS,
    appHeader: { name: APP_RESPONSE_HEADER, value: APP_RESPONSE_HEADER_VALUE },
  };
  return `self.__BOTC_OFFLINE__ = ${JSON.stringify(payload)};\n${manifest.swSource}`;
}

module.exports = {
  APP_RESPONSE_HEADER,
  APP_RESPONSE_HEADER_VALUE,
  OFFLINE_DATA_URLS,
  SERVICE_WORKER_FILE,
  createOfflineManifestSource,
  parseVersionedPath,
  renderServiceWorkerScript,
  renderShellHtml,
  sha256,
  versionedUrl,
};

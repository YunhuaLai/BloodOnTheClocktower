const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const zlib = require("node:zlib");
const {
  assertCompiledDataReadable,
  getEncyclopediaData,
  getJinxById,
  getJsonPayload,
  getRelated,
  getRoleById,
  getScriptById,
  getTermById,
} = require("./data/encyclopedia-cache");
const {
  APP_RESPONSE_HEADER,
  APP_RESPONSE_HEADER_VALUE,
  createOfflineManifestSource,
  parseVersionedPath,
  renderServiceWorkerScript,
  renderShellHtml,
  sha256,
} = require("./offline-manifest");
const { createDeductionQueue } = require("./deduction-queue");
const { buildPage, buildRobots, buildSitemap, loadPageModules, renderPage } = require("./pages");
const { createRateLimiter, getClientKey } = require("./rate-limit");
const { installGracefulShutdown } = require("./shutdown");
const { getSiteOrigin, warnAboutSiteOrigin } = require("./site-origin");

// The deduction core is browser ESM shared with the notes page's Web Worker
// (frontend/scripts/deduction, which has its own {"type":"module"} package.json). Node 18 cannot
// require() ESM, so load it with import(). /api/deduction/analyze is the fallback for browsers without a
// working Worker and for older cached frontends. Only the cheap parts run here: checking the game and
// picking its roles; the analysis itself runs in a worker thread (deduction-queue.js).
let deductionInputPromise = null;
function loadDeductionInput() {
  if (!deductionInputPromise) {
    deductionInputPromise = Promise.all([
      import("../frontend/scripts/deduction/catalog-subset.js"),
      import("../frontend/scripts/deduction/validation.js"),
    ]).then(([subset, validation]) => ({
      selectDeductionCatalog: subset.selectDeductionCatalog,
      validateDeductionGame: validation.validateDeductionGame,
    }));
    deductionInputPromise.catch(() => {
      deductionInputPromise = null;
    });
  }
  return deductionInputPromise;
}

// Normal use analyses in the browser, so an address only gets here through the fallback, once per edit of
// a game. Players at one table often share an address.
const DEDUCTION_REQUESTS_PER_MINUTE = 20;
const deductionQueue = createDeductionQueue();
const deductionLimiter = createRateLimiter({ limit: DEDUCTION_REQUESTS_PER_MINUTE, windowMs: 60_000 });

const DEFAULT_PORT = Number(process.env.PORT || 3000);
const MAX_PORT_ATTEMPTS = 20;
const MAX_JSON_BODY_BYTES = 512 * 1024;
const DISCARD_BODY_MS = 30_000;
// Longer than the hosting proxy keeps its idle connections (Node's default is 5 s): it must be the one to close
// them, or it sends a request into a connection that is just closing and the visitor gets a 502. The headers
// timeout has to be the longer of the two.
const KEEP_ALIVE_TIMEOUT_MS = 120_000;
const HEADERS_TIMEOUT_MS = 125_000;
const MIN_GZIP_BYTES = 1024;
const ROOT_DIR = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");
const SHELL_PATH = path.join(FRONTEND_DIR, "index.html");
const offlineManifest = createOfflineManifestSource(FRONTEND_DIR);
// /v/<version>/ URLs are content-addressed (see offline-manifest.js), so they never need revalidating.
const VERSIONED_CACHE_CONTROL = "public, max-age=31536000, immutable";
// The notes page's 云同步 talks to Supabase from the browser (frontend/scripts/cloud-config.js): allow that
// one origin, read from the same file so the two never disagree.
function readCloudSyncOrigin() {
  try {
    const source = fs.readFileSync(path.join(FRONTEND_DIR, "scripts", "cloud-config.js"), "utf8");
    const match = source.match(/SUPABASE_URL\s*=\s*"([^"]+)"/);
    return match ? new URL(match[1]).origin : "";
  } catch (error) {
    console.warn("Could not read the cloud sync origin from cloud-config.js", error);
    return "";
  }
}
const CLOUD_SYNC_ORIGIN = readCloudSyncOrigin();
const SECURITY_HEADERS = {
  "Content-Security-Policy": `default-src 'self'; img-src 'self' https: data:; manifest-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'${CLOUD_SYNC_ORIGIN ? ` ${CLOUD_SYNC_ORIGIN} ${CLOUD_SYNC_ORIGIN.replace(/^https:/, "wss:")}` : ""}; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`,
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};
// Sent on every response this server writes. The Service Worker only trusts (and caches) a response that
// carries it: Render's "service waking up" page, captive-portal logins and proxy error pages do not, and
// must not be taken for the page shell or the catalog data.
const COMMON_HEADERS = {
  ...SECURITY_HEADERS,
  [APP_RESPONSE_HEADER]: APP_RESPONSE_HEADER_VALUE,
};

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wav": "audio/wav",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
};

function acceptsGzip(request) {
  return /\bgzip\b/.test(String(request.headers["accept-encoding"] || ""));
}

function isCompressibleContentType(contentType) {
  return /(?:application\/(?:json|xml)|\+(?:json|xml)|text\/|javascript)/i.test(contentType);
}

function writeResponse(request, response, statusCode, headers, body) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const contentType = headers["Content-Type"] || headers["content-type"] || "";
  const shouldCompress =
    buffer.length >= MIN_GZIP_BYTES &&
    acceptsGzip(request) &&
    isCompressibleContentType(contentType);

  if (!shouldCompress) {
    response.writeHead(statusCode, {
      ...COMMON_HEADERS,
      ...headers,
      "Content-Length": buffer.length,
    });
    response.end(request.method === "HEAD" ? undefined : buffer);
    return;
  }

  zlib.gzip(buffer, (error, compressed) => {
    if (error) {
      response.writeHead(statusCode, {
        ...COMMON_HEADERS,
        ...headers,
        "Content-Length": buffer.length,
      });
      response.end(request.method === "HEAD" ? undefined : buffer);
      return;
    }

    response.writeHead(statusCode, {
      ...COMMON_HEADERS,
      ...headers,
      "Content-Encoding": "gzip",
      "Content-Length": compressed.length,
      Vary: "Accept-Encoding",
    });
    response.end(request.method === "HEAD" ? undefined : compressed);
  });
}

function sendJson(request, response, statusCode, payload, headers = {}) {
  writeResponse(request, response, statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  }, Buffer.isBuffer(payload) ? payload : JSON.stringify(payload));
}

function sendRawJson(request, response, statusCode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload));
  writeResponse(request, response, statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
  }, body);
}

// The whole-collection endpoints (PAYLOAD_ERRORS). Within max-age the browser reuses its copy outright;
// after that it revalidates with If-None-Match and gets a body-less 304 while the data is unchanged.
const CATALOG_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

function matchesIfNoneMatch(request, etag) {
  const header = request.headers["if-none-match"];
  if (!header) {
    return false;
  }

  // Weak comparison (RFC 9110 13.1.2): W/ prefixes are ignored on both sides.
  const opaque = (tag) => tag.trim().replace(/^W\//, "");
  const target = opaque(etag);
  return String(header)
    .split(",")
    .some((tag) => tag.trim() === "*" || opaque(tag) === target);
}

/**
 * Sends one of the per-data-version catalog payloads from encyclopedia-cache's getJsonPayload: the
 * gzip is computed once per version and reused, and a matching If-None-Match gets a 304.
 */
function sendCatalogPayload(request, response, payload) {
  const headers = {
    ...COMMON_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": CATALOG_CACHE_CONTROL,
    ETag: payload.etag,
    Vary: "Accept-Encoding",
  };

  if (matchesIfNoneMatch(request, payload.etag)) {
    response.writeHead(304, headers);
    response.end();
    return;
  }

  const sendIdentity = () => {
    response.writeHead(200, { ...headers, "Content-Length": payload.body.length });
    response.end(request.method === "HEAD" ? undefined : payload.body);
  };

  if (payload.body.length < MIN_GZIP_BYTES || !acceptsGzip(request)) {
    sendIdentity();
    return;
  }

  payload.getGzip().then(
    (compressed) => {
      response.writeHead(200, {
        ...headers,
        "Content-Encoding": "gzip",
        "Content-Length": compressed.length,
      });
      response.end(request.method === "HEAD" ? undefined : compressed);
    },
    (error) => {
      console.error(error);
      sendIdentity();
    },
  );
}

function getStaticCacheControl(filePath) {
  const extension = path.extname(filePath).toLowerCase();

  if (extension === ".html") {
    return "no-store";
  }

  // Images and sounds: unversioned URLs whose content hardly ever changes. The Service Worker keeps
  // its own copies of the app icons and sounds and re-fetches them past this cache when it installs.
  if ([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".m4a", ".mp3", ".ogg", ".wav"].includes(extension)) {
    return "public, max-age=86400";
  }

  // The heading font: styles/fonts.css asks for each file with a hash of its content (?v=).
  if (extension === ".woff2") {
    return VERSIONED_CACHE_CONTROL;
  }

  return "no-cache";
}

function sendFile(request, response, filePath, stats = null) {
  if (stats?.mtime) {
    const modifiedSince = Date.parse(request.headers["if-modified-since"] || "");
    if (Number.isFinite(modifiedSince) && stats.mtime.getTime() <= modifiedSince + 999) {
      response.writeHead(304, {
        [APP_RESPONSE_HEADER]: APP_RESPONSE_HEADER_VALUE,
        "Cache-Control": getStaticCacheControl(filePath),
        "Last-Modified": stats.mtime.toUTCString(),
      });
      response.end();
      return;
    }
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(request, response, 404, { error: "Not found" });
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "Cache-Control": getStaticCacheControl(filePath),
    };

    if (stats?.mtime) {
      headers["Last-Modified"] = stats.mtime.toUTCString();
    }

    writeResponse(request, response, 200, headers, content);
  });
}

function readData(request, response, errorMessage) {
  try {
    return getEncyclopediaData();
  } catch (error) {
    console.error(error);
    sendJson(request, response, 500, { error: errorMessage });
    return null;
  }
}

function readJsonBody(request, response, onBody) {
  let chunks = [];
  let size = 0;
  let tooLarge = false;

  // The rest of the body is still read, and thrown away: closing the connection on a client that is still sending
  // can make it lose the answer. That is also why a connection that closes after the answer gets it only once the
  // body is in. Not forever, though.
  const refuse = () => {
    tooLarge = true;
    chunks = [];
    const answer = () => sendJson(request, response, 413, { error: "这局对局的记录太多，超过了服务器能接收的大小。" });
    if (response.shouldKeepAlive) {
      answer();
    } else {
      request.once("end", answer);
    }
    const timer = setTimeout(() => request.destroy(), DISCARD_BODY_MS);
    timer.unref();
    request.on("close", () => clearTimeout(timer));
  };

  request.on("data", (chunk) => {
    if (tooLarge) {
      return;
    }

    size += chunk.length;
    if (size > MAX_JSON_BODY_BYTES) {
      refuse();
      return;
    }
    chunks.push(chunk);
  });

  request.on("end", () => {
    if (tooLarge) {
      return;
    }

    let payload;
    try {
      // Decoded in one go: a character can be split between two chunks.
      const body = Buffer.concat(chunks).toString("utf8");
      payload = body ? JSON.parse(body) : {};
    } catch (error) {
      sendJson(request, response, 400, { error: "Invalid JSON body" });
      return;
    }

    Promise.resolve()
      .then(() => onBody(payload))
      .catch((error) => {
        // Same answer as before the handler became async: a throw while handling the body.
        console.error(error);
        if (!response.headersSent) {
          sendJson(request, response, 400, { error: "Invalid JSON body" });
        }
      });
  });

  request.on("error", () => {
    if (!response.headersSent) {
      sendJson(request, response, 400, { error: "Failed to read request body" });
    }
  });
}

const DEDUCTION_FAILURES = {
  busy: [503, "推理服务繁忙，请稍后再试。", { "Retry-After": 10 }],
  timeout: [504, "推理超时：这局记录的信息较多，服务器没能算完。"],
  memory: [503, "这局记录的信息太多，服务器内存不足，没能算完。"],
};

async function handleDeduction(request, response, payload) {
  if (!payload?.game || typeof payload.game !== "object") {
    sendJson(request, response, 400, { error: "Missing game payload" });
    return;
  }

  let input;
  try {
    input = await loadDeductionInput();
  } catch (error) {
    console.error(error);
    sendJson(request, response, 500, { error: "Failed to analyze deduction state" });
    return;
  }

  const validationErrors = input.validateDeductionGame(payload.game);
  if (validationErrors.length) {
    sendJson(request, response, 422, {
      error: "Invalid game payload",
      details: validationErrors,
    });
    return;
  }

  const data = readData(request, response, "Failed to read deduction data");
  if (!data) {
    return;
  }

  // Nobody is waiting for the answer once the connection closes: give up the place in the queue.
  const disconnected = new AbortController();
  const onClose = () => disconnected.abort();
  response.on("close", onClose);
  if (response.destroyed) {
    onClose();
  }

  try {
    const body = await deductionQueue.analyze(
      () => ({ game: payload.game, catalog: input.selectDeductionCatalog(payload.game, data) }),
      { signal: disconnected.signal },
    );
    response.off("close", onClose);
    sendJson(request, response, 200, Buffer.from(body));
  } catch (error) {
    response.off("close", onClose);
    if (error.code === "aborted") {
      return;
    }
    const [status, message, headers] = DEDUCTION_FAILURES[error.code] || [500, "Failed to analyze deduction state"];
    if (status === 500 || error.code === "memory") {
      console.error(error);
    }
    sendJson(request, response, status, { error: message }, headers);
  }
}

// GET /api/<kind>: prepared once per data version, with an ETag (sendCatalogPayload). Pages load home, catalog
// and details; bootstrap and encyclopedia are what older pages load, and the fallback of current ones.
const PAYLOAD_ERRORS = {
  home: "Failed to read home data",
  catalog: "Failed to read catalog data",
  details: "Failed to read detail data",
  bootstrap: "Failed to read bootstrap data",
  encyclopedia: "Failed to read encyclopedia data",
  scripts: "Failed to read script data",
  roles: "Failed to read role data",
  jinxes: "Failed to read jinx data",
  terms: "Failed to read term data",
};

const SINGLE_ITEMS = {
  scripts: { find: getScriptById, missing: "Script not found" },
  roles: { find: getRoleById, missing: "Role not found" },
  jinxes: { find: getJinxById, missing: "Jinx not found" },
  terms: { find: getTermById, missing: "Term not found" },
};

// GET /api/<kind>/<id>: the item, plus `related`, the names its detail page shows of other items.
function sendSingleItem(request, response, kind, id) {
  if (!readData(request, response, PAYLOAD_ERRORS[kind])) {
    return;
  }

  const item = SINGLE_ITEMS[kind].find(id);
  if (!item) {
    sendJson(request, response, 404, { error: SINGLE_ITEMS[kind].missing });
    return;
  }

  sendRawJson(request, response, 200, { ...item, related: getRelated(kind, item) });
}

// For uptime monitors and Render's health check (render.yaml), which keeps a new version without its data from
// going live. Also 503 with npm start before npm run build, although pages work then, slowly.
function sendHealth(request, response) {
  const service = "botc-encyclopedia";
  try {
    assertCompiledDataReadable();
  } catch (error) {
    console.error(error);
    sendJson(request, response, 503, { ok: false, service, error: "Compiled data is not readable" });
    return;
  }
  sendJson(request, response, 200, { ok: true, service });
}

function handleApi(request, response) {
  const requestUrl = new URL(request.url, "http://localhost");
  const segments = requestUrl.pathname.split("/").filter(Boolean);

  if (requestUrl.pathname === "/api/deduction/analyze") {
    if (request.method !== "POST") {
      sendJson(request, response, 405, { error: "Method not allowed" });
      return;
    }

    const retryAfter = deductionLimiter.take(getClientKey(request));
    if (retryAfter) {
      sendJson(request, response, 429, { error: "推理请求太频繁，请稍后再试。" }, { "Retry-After": retryAfter });
      return;
    }

    readJsonBody(request, response, (payload) => handleDeduction(request, response, payload));
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(request, response, 405, { error: "Method not allowed" });
    return;
  }

  if (requestUrl.pathname === "/api/health") {
    sendHealth(request, response);
    return;
  }

  const [, kind, id] = segments;
  if (segments.length === 2 && Object.hasOwn(PAYLOAD_ERRORS, kind)) {
    try {
      sendCatalogPayload(request, response, getJsonPayload(kind));
    } catch (error) {
      console.error(error);
      sendJson(request, response, 500, { error: PAYLOAD_ERRORS[kind] });
    }
    return;
  }

  if (id && Object.hasOwn(SINGLE_ITEMS, kind)) {
    sendSingleItem(request, response, kind, id);
    return;
  }

  sendJson(request, response, 404, { error: "API route not found" });
}

// A page: the shell (index.html pointing at the current version's /v/ URLs, with preload tags for the modules
// and stylesheets that page route needs), with the <head> and, for detail pages, the content that belong to
// the address (pages.js). 404 when there is no such page. Never cached by the browser, so a refresh always
// learns the current version (the Service Worker falls back to its own copy of the plain shell only when the
// server does not answer). No CDN copies either: the page may name an address taken from the request.
//
// Errors are logged without the address: a shared game's or a team's token is in its query string.
async function sendPage(request, response, { pathname, search }) {
  let page = null;
  try {
    page = await buildPage(pathname, search);
  } catch (error) {
    console.error(error); // the plain shell still opens every page
  }

  let html;
  try {
    const shell = fs.readFileSync(SHELL_PATH, "utf8");
    html = renderShellHtml(shell, offlineManifest.getManifest(), page?.status === 404 ? "" : pathname);
    if (page) {
      html = await renderPage(html, page, getSiteOrigin(request).origin);
    }
  } catch (error) {
    console.error(error);
    sendJson(request, response, 500, { error: "Failed to read page shell" });
    return;
  }

  writeResponse(request, response, page ? page.status : 200, {
    "Content-Type": contentTypes[".html"],
    "Cache-Control": "no-store",
  }, html);
}

// /sitemap.xml and /robots.txt. They name the site's address, so caches may only keep them when that address is
// configured: one worked out from the request could be anything the Host header said.
async function sendCrawlerFile(request, response, pathname) {
  const { origin, fixed } = getSiteOrigin(request);
  let body;
  try {
    body = pathname === "/robots.txt" ? buildRobots(origin) : origin && (await buildSitemap(origin));
  } catch (error) {
    console.error(error);
  }
  if (!body) {
    sendJson(request, response, 503, { error: "Sitemap not available" });
    return;
  }

  writeResponse(request, response, 200, {
    "Content-Type": contentTypes[path.extname(pathname)],
    "Cache-Control": fixed ? "public, max-age=3600" : "no-store",
  }, body);
}

// /sw.js: the manifest of the current version followed by frontend/sw.js. No HTTP caching, so the
// browser's update check always compares against what the server has now.
function sendServiceWorker(request, response) {
  let script;
  try {
    script = renderServiceWorkerScript(offlineManifest.getManifest());
  } catch (error) {
    console.error(error);
    sendJson(request, response, 500, { error: "Failed to build service worker" });
    return;
  }

  writeResponse(request, response, 200, {
    "Content-Type": contentTypes[".js"],
    "Cache-Control": "no-cache",
  }, script);
}

// /v/<version>/<path>: a precached file of exactly that version. Its content is hashed and compared with
// the manifest before it is sent; anything else (another version, a file that changed since, a file
// that is not precached) is a 404, never different content under the same immutable URL.
function sendVersionedFile(request, response, versioned) {
  const readVerified = (manifest) => {
    if (manifest.version !== versioned.version || !manifest.hashes.has(versioned.relativePath)) {
      return null;
    }
    const content = fs.readFileSync(path.join(FRONTEND_DIR, ...versioned.relativePath.split("/")));
    return sha256(content) === manifest.hashes.get(versioned.relativePath) ? content : null;
  };

  let content;
  try {
    // The cached manifest first (no stat walk per module); if it disagrees, a file changed: look again.
    content = readVerified(offlineManifest.getCachedManifest()) || readVerified(offlineManifest.getManifest());
  } catch (error) {
    content = null;
  }

  if (!content) {
    sendJson(request, response, 404, { error: "Not found" });
    return;
  }

  const extension = path.extname(versioned.relativePath).toLowerCase();
  const body =
    versioned.relativePath === "index.html"
      ? Buffer.from(renderShellHtml(content.toString("utf8"), offlineManifest.getCachedManifest()))
      : content;
  writeResponse(request, response, 200, {
    "Content-Type": contentTypes[extension] || "application/octet-stream",
    "Cache-Control": VERSIONED_CACHE_CONTROL,
  }, body);
}

function handleStatic(request, response) {
  // "//notes" is the page /notes, not a host called "notes".
  const requestUrl = new URL(request.url.replace(/^\/{2,}/, "/"), "http://localhost");
  const pathname = decodeURIComponent(requestUrl.pathname);

  if (pathname === "/sw.js") {
    sendServiceWorker(request, response);
    return;
  }

  if (pathname === "/sitemap.xml" || pathname === "/robots.txt") {
    void sendCrawlerFile(request, response, pathname);
    return;
  }

  const versioned = parseVersionedPath(pathname);
  if (versioned) {
    sendVersionedFile(request, response, versioned);
    return;
  }

  if (pathname.startsWith("/v/")) {
    sendJson(request, response, 404, { error: "Not found" });
    return;
  }

  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.resolve(FRONTEND_DIR, relativePath);
  const isInsideFrontend =
    filePath === FRONTEND_DIR || filePath.startsWith(`${FRONTEND_DIR}${path.sep}`);

  if (!isInsideFrontend) {
    sendJson(request, response, 403, { error: "Forbidden" });
    return;
  }

  // frontend/scripts/deduction/package.json only tells Node the core is ESM; nothing to serve.
  // (Trailing dots/spaces are stripped by Windows when opening the file, so ignore them here too.)
  if (path.basename(filePath).toLowerCase().replace(/[. ]+$/, "") === "package.json") {
    sendJson(request, response, 404, { error: "Not found" });
    return;
  }

  if (filePath === SHELL_PATH) {
    void sendPage(request, response, { pathname: "/", search: requestUrl.search });
    return;
  }

  fs.stat(filePath, (error, stats) => {
    if (!error && stats.isFile()) {
      sendFile(request, response, filePath, stats);
      return;
    }

    // A missing file. Someone who opened its address in a browser gets the not-found page below.
    if (path.extname(filePath) && !/\btext\/html\b/.test(request.headers.accept || "")) {
      sendJson(request, response, 404, { error: "Not found" });
      return;
    }

    // A page of the single-page app (/notes, /roles/r001…), or the not-found page.
    void sendPage(request, response, requestUrl);
  });
}

function handleRequest(request, response) {
  if (!request.url || !request.method) {
    sendJson(request, response, 400, { error: "Bad request" });
    return;
  }

  try {
    if (request.url.startsWith("/api/")) {
      handleApi(request, response);
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(request, response, 405, { error: "Method not allowed" });
      return;
    }

    handleStatic(request, response);
  } catch (error) {
    if (error instanceof URIError || error instanceof TypeError) {
      sendJson(request, response, 400, { error: "Malformed request URL" });
      return;
    }

    console.error(error);
    sendJson(request, response, 500, { error: "Internal server error" });
  }
}

const server = http.createServer(handleRequest);

function listen(port, attemptsLeft = MAX_PORT_ATTEMPTS) {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
      return;
    }

    console.error(error);
    process.exitCode = 1;
  });

  server.listen(port, () => {
    console.log(`Blood on the Clocktower encyclopedia is running at http://localhost:${port}`);
  });
}

warnAboutSiteOrigin(); // also where the server is only loaded, as a function on Vercel
if (require.main === module) {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  installGracefulShutdown(server, { deductionQueue });
  listen(DEFAULT_PORT);
  loadDeductionInput().catch((error) => console.error(error));
  loadPageModules().catch((error) => console.error(error));
}

module.exports = { server, handleRequest };

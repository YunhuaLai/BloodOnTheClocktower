const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const zlib = require("node:zlib");
const {
  getEncyclopediaData,
  getJinxById,
  getJsonPayload,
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
const { createRateLimiter, getClientKey } = require("./rate-limit");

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
  "Content-Security-Policy": `default-src 'self'; img-src 'self' https: data:; manifest-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'${CLOUD_SYNC_ORIGIN ? ` ${CLOUD_SYNC_ORIGIN} ${CLOUD_SYNC_ORIGIN.replace(/^https:/, "wss:")}` : ""}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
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
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wav": "audio/wav",
  ".webp": "image/webp",
};

function acceptsGzip(request) {
  return /\bgzip\b/.test(String(request.headers["accept-encoding"] || ""));
}

function isCompressibleContentType(contentType) {
  return /(?:application\/json|\+json|text\/|javascript|svg\+xml)/i.test(contentType);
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

// /api/home, /api/bootstrap and /api/encyclopedia. Within max-age the browser reuses its copy outright;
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
  let body = "";
  let tooLarge = false;

  request.on("data", (chunk) => {
    if (tooLarge) {
      return;
    }

    body += chunk;
    if (Buffer.byteLength(body, "utf8") > MAX_JSON_BODY_BYTES) {
      tooLarge = true;
      sendJson(request, response, 413, { error: "Request body too large" });
      request.destroy();
    }
  });

  request.on("end", () => {
    if (tooLarge) {
      return;
    }

    let payload;
    try {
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

  if (request.method !== "GET") {
    sendJson(request, response, 405, { error: "Method not allowed" });
    return;
  }

  if (requestUrl.pathname === "/api/health") {
    sendJson(request, response, 200, { ok: true, service: "botc-encyclopedia" });
    return;
  }

  if (requestUrl.pathname === "/api/home") {
    try {
      sendCatalogPayload(request, response, getJsonPayload("home"));
    } catch (error) {
      console.error(error);
      sendJson(request, response, 500, { error: "Failed to read home data" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/bootstrap") {
    try {
      sendCatalogPayload(request, response, getJsonPayload("bootstrap"));
    } catch (error) {
      console.error(error);
      sendJson(request, response, 500, { error: "Failed to read bootstrap data" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/encyclopedia") {
    try {
      sendCatalogPayload(request, response, getJsonPayload("encyclopedia"));
    } catch (error) {
      console.error(error);
      sendJson(request, response, 500, { error: "Failed to read encyclopedia data" });
    }
    return;
  }

  if (segments[0] === "api" && segments[1] === "scripts") {
    const data = readData(request, response, "Failed to read script data");
    if (!data) {
      return;
    }

    if (!segments[2]) {
      sendRawJson(request, response, 200, data.scripts || []);
      return;
    }

    const script = getScriptById(segments[2]);
    if (!script) {
      sendJson(request, response, 404, { error: "Script not found" });
      return;
    }

    sendRawJson(request, response, 200, script);
    return;
  }

  if (segments[0] === "api" && segments[1] === "roles") {
    const data = readData(request, response, "Failed to read role data");
    if (!data) {
      return;
    }

    if (!segments[2]) {
      sendRawJson(request, response, 200, data.roles || []);
      return;
    }

    const role = getRoleById(segments[2]);
    if (!role) {
      sendJson(request, response, 404, { error: "Role not found" });
      return;
    }

    sendRawJson(request, response, 200, role);
    return;
  }

  if (segments[0] === "api" && segments[1] === "jinxes") {
    const data = readData(request, response, "Failed to read jinx data");
    if (!data) {
      return;
    }

    if (!segments[2]) {
      sendRawJson(request, response, 200, data.jinxes || []);
      return;
    }

    const jinx = getJinxById(segments[2]);
    if (!jinx) {
      sendJson(request, response, 404, { error: "Jinx not found" });
      return;
    }

    sendRawJson(request, response, 200, jinx);
    return;
  }

  if (segments[0] === "api" && segments[1] === "terms") {
    const data = readData(request, response, "Failed to read term data");
    if (!data) {
      return;
    }

    if (!segments[2]) {
      sendRawJson(request, response, 200, data.terms || []);
      return;
    }

    const term = getTermById(segments[2]);
    if (!term) {
      sendJson(request, response, 404, { error: "Term not found" });
      return;
    }

    sendRawJson(request, response, 200, term);
    return;
  }

  sendJson(request, response, 404, { error: "API route not found" });
}

// The page shell: index.html pointing at the current version's /v/ URLs, with preload tags for the
// modules and stylesheets that page route needs. Never cached by the browser, so a refresh always learns
// the current version (the Service Worker falls back to its own copy only when the server does not
// answer).
function sendShell(request, response, pathname) {
  let html;
  let manifest;
  try {
    manifest = offlineManifest.getManifest();
    html = renderShellHtml(fs.readFileSync(SHELL_PATH, "utf8"), manifest, pathname);
  } catch (error) {
    console.error(error);
    sendJson(request, response, 500, { error: "Failed to read page shell" });
    return;
  }

  writeResponse(request, response, 200, {
    "Content-Type": contentTypes[".html"],
    "Cache-Control": "no-store",
  }, html);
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
  const requestUrl = new URL(request.url, "http://localhost");
  const pathname = decodeURIComponent(requestUrl.pathname);

  if (pathname === "/sw.js") {
    sendServiceWorker(request, response);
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
    sendShell(request, response, "/");
    return;
  }

  fs.stat(filePath, (error, stats) => {
    if (!error && stats.isFile()) {
      sendFile(request, response, filePath, stats);
      return;
    }

    if (path.extname(filePath)) {
      sendJson(request, response, 404, { error: "Not found" });
      return;
    }

    // A front-end route (/notes, /roles/r001…): the single-page app's shell.
    sendShell(request, response, pathname);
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

if (require.main === module) {
  listen(DEFAULT_PORT);
  loadDeductionInput().catch((error) => console.error(error));
}

module.exports = { server, handleRequest };

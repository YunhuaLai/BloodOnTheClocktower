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

// The deduction core is browser ESM shared with the notes page's Web Worker
// (frontend/scripts/deduction, which has its own {"type":"module"} package.json). Node 18 cannot
// require() ESM, so load it once with import(); /api/deduction/analyze is now the fallback for
// browsers without a working Worker and for older cached frontends.
let deductionCorePromise = null;
function loadDeductionCore() {
  if (!deductionCorePromise) {
    deductionCorePromise = Promise.all([
      import("../frontend/scripts/deduction/scorer.js"),
      import("../frontend/scripts/deduction/validation.js"),
    ]).then(([scorer, validation]) => ({
      analyzeWorlds: scorer.analyzeWorlds,
      validateDeductionGame: validation.validateDeductionGame,
    }));
    deductionCorePromise.catch(() => {
      deductionCorePromise = null;
    });
  }
  return deductionCorePromise;
}

const DEFAULT_PORT = Number(process.env.PORT || 3000);
const MAX_PORT_ATTEMPTS = 20;
const MAX_JSON_BODY_BYTES = 512 * 1024;
const MIN_GZIP_BYTES = 1024;
const ROOT_DIR = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

function acceptsGzip(request) {
  return /\bgzip\b/.test(String(request.headers["accept-encoding"] || ""));
}

function isCompressibleContentType(contentType) {
  return /(?:application\/json|text\/|javascript|svg\+xml)/i.test(contentType);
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
      ...SECURITY_HEADERS,
      ...headers,
      "Content-Length": buffer.length,
    });
    response.end(request.method === "HEAD" ? undefined : buffer);
    return;
  }

  zlib.gzip(buffer, (error, compressed) => {
    if (error) {
      response.writeHead(statusCode, {
        ...SECURITY_HEADERS,
        ...headers,
        "Content-Length": buffer.length,
      });
      response.end(request.method === "HEAD" ? undefined : buffer);
      return;
    }

    response.writeHead(statusCode, {
      ...SECURITY_HEADERS,
      ...headers,
      "Content-Encoding": "gzip",
      "Content-Length": compressed.length,
      Vary: "Accept-Encoding",
    });
    response.end(request.method === "HEAD" ? undefined : compressed);
  });
}

function sendJson(request, response, statusCode, payload) {
  writeResponse(request, response, statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  }, JSON.stringify(payload));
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
    ...SECURITY_HEADERS,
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

  if ([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"].includes(extension)) {
    return "public, max-age=86400";
  }

  return "no-cache";
}

function sendFile(request, response, filePath, stats = null) {
  if (stats?.mtime) {
    const modifiedSince = Date.parse(request.headers["if-modified-since"] || "");
    if (Number.isFinite(modifiedSince) && stats.mtime.getTime() <= modifiedSince + 999) {
      response.writeHead(304, {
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

function handleApi(request, response) {
  const requestUrl = new URL(request.url, "http://localhost");
  const segments = requestUrl.pathname.split("/").filter(Boolean);

  if (requestUrl.pathname === "/api/deduction/analyze") {
    if (request.method !== "POST") {
      sendJson(request, response, 405, { error: "Method not allowed" });
      return;
    }

    readJsonBody(request, response, async (payload) => {
      if (!payload?.game || typeof payload.game !== "object") {
        sendJson(request, response, 400, { error: "Missing game payload" });
        return;
      }

      let core;
      try {
        core = await loadDeductionCore();
      } catch (error) {
        console.error(error);
        sendJson(request, response, 500, { error: "Failed to analyze deduction state" });
        return;
      }
      const { analyzeWorlds, validateDeductionGame } = core;

      const validationErrors = validateDeductionGame(payload.game);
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

      try {
        sendJson(request, response, 200, analyzeWorlds(payload.game, data));
      } catch (error) {
        console.error(error);
        sendJson(request, response, 500, { error: "Failed to analyze deduction state" });
      }
    });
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

function handleStatic(request, response) {
  const requestUrl = new URL(request.url, "http://localhost");
  const pathname = decodeURIComponent(requestUrl.pathname);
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

  fs.stat(filePath, (error, stats) => {
    if (!error && stats.isFile()) {
      sendFile(request, response, filePath, stats);
      return;
    }

    if (path.extname(filePath)) {
      sendJson(request, response, 404, { error: "Not found" });
      return;
    }

    const indexPath = path.join(FRONTEND_DIR, "index.html");
    fs.stat(indexPath, (indexError, indexStats) => {
      sendFile(request, response, indexPath, indexError ? null : indexStats);
    });
  });
}

const server = http.createServer((request, response) => {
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
});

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
  loadDeductionCore().catch((error) => console.error(error));
}

module.exports = { server };

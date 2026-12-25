// World-line analysis for the notes page. The deduction core (frontend/scripts/deduction) runs in a
// module Web Worker on the catalogue the page already loaded, so analysis works offline and never
// blocks the server. /api/deduction/analyze (same core on the server) is the fallback when the
// Worker cannot start or fails, or when the full catalogue is not loaded.
//
// Results are cached by request signature. Only one Worker analysis runs at a time: a request for a
// different game supersedes the running one, whose Worker is terminated and whose promise rejects
// with a stale error (isStaleAnalysisError) that callers ignore. A superseded Worker is terminated
// and rebuilt rather than reused: the core is synchronous, so terminate() is the only way to stop it,
// and starting a fresh module Worker costs about 18 ms in Chromium (measured), against hundreds of
// milliseconds for the analysis it cancels.

import { selectDeductionCatalog } from "../deduction/catalog-subset.js";
import { reportCaught } from "../error-report.js";
import { getNotesSpaceToken, onNotesSpaceChange } from "../notes-state.js";
import { state } from "../state.js";

const WORKER_URL = new URL("./notes-analysis-worker.js", import.meta.url);
const STALE_ERROR_NAME = "StaleAnalysisError";

// A Worker run that has not answered after this long is terminated and the request falls back to
// /api/deduction/analyze. The solver has node budgets, so a run only gets here if the Worker hangs
// (a module that never finishes loading) or the device is far slower than measured. The slowest
// measured run is a 15-player game with 8 deaths: 0.9 s in desktop Chromium, 2.7 s worst case; a
// low-end phone is roughly 4–6 times slower, so about 15 s. 20 s leaves headroom above that while
// still bounding how long the page can wait on a stuck Worker.
export const ANALYSIS_WORKER_TIMEOUT_MS = 20000;

const analysisCache = new Map();
const stats = { source: null, elapsedMs: null };

let worker = null;
let workerAnswered = false; // the current Worker has posted at least one message
let workerBroken = false;
let running = null; // { id, signature, resolve, reject, timer }
let nextRequestId = 0;

let lastRoles, lastScripts, rulesRevision = 0;
function getAnalysisSignature(game, rules, analysisMode) {
  if (lastRoles !== state.roles || lastScripts !== state.scripts) {
    lastRoles = state.roles;
    lastScripts = state.scripts;
    rulesRevision++;
  }
  return JSON.stringify(["3.13", rulesRevision, game, rules, analysisMode]);
}

function staleError() {
  const error = new Error("Superseded by a newer analysis request");
  error.name = STALE_ERROR_NAME;
  return error;
}

// source: the error behind it, with its own message and stack, when there is one ({ name, message, stack }).
class WorkerFailure extends Error {
  constructor(message, source) {
    super(message);
    this.source = source;
  }
}

export function isStaleAnalysisError(error) {
  return error?.name === STALE_ERROR_NAME;
}

/** Where the last analysis ran ("worker" or "api") and, for the Worker, how long it took. */
export function getWorldlineAnalysisStats() {
  return { ...stats };
}

async function fetchWorldlineAnalysis(game) {
  const response = await fetch("/api/deduction/analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ game }),
  });

  if (!response.ok) {
    const error = new Error(`Analysis API returned ${response.status}`);
    // Game too large, too many requests, queue full, timed out: the server says so in Chinese, for the panel to show.
    // The host in front of it has its own limits and answers in English.
    if ([413, 429, 503, 504].includes(response.status)) {
      const text = (await response.json().catch(() => null))?.error;
      const fallback = response.status === 413 ? "这局对局的记录太多，超过了服务器能接收的大小。" : "推理服务繁忙，请稍后再试。";
      error.userMessage = /[\u4e00-\u9fff]/.test(text || "") ? text : fallback;
    }
    throw error;
  }

  return response.json();
}

function settleRunning(id, settle) {
  if (!running || running.id !== id) {
    return; // A result for a request that was superseded: drop it.
  }

  const request = running;
  running = null;
  globalThis.clearTimeout(request.timer);
  settle(request);
}

function clearRunning() {
  const request = running;
  running = null;
  if (request) {
    globalThis.clearTimeout(request.timer);
  }
  return request;
}

// The Worker did not answer in time: stop it and let this request use the API. A Worker that has
// answered before was only slow on this game, so the next request starts a new one; a Worker that
// never answered at all most likely never finished loading, so the page stops using Workers.
function handleWorkerTimeout(id) {
  if (!running || running.id !== id) {
    return;
  }
  const request = clearRunning();
  if (!workerAnswered) {
    workerBroken = true;
  }
  discardWorker();
  request.reject(new WorkerFailure(`Analysis worker timed out after ${ANALYSIS_WORKER_TIMEOUT_MS} ms`));
}

function discardWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
}

onNotesSpaceChange(() => {
  const request = clearRunning();
  discardWorker();
  request?.reject(staleError());
  analysisCache.clear();
  stats.source = null;
  stats.elapsedMs = null;
});

function handleWorkerMessage(event) {
  workerAnswered = true;
  const { id, analysis, invalid, error, failure, elapsedMs } = event.data || {};
  if (event.data?.progress) {
    if (running?.id === id) running.onProgress?.(event.data.progress);
    return;
  }
  settleRunning(id, (request) => {
    if (invalid) {
      request.reject(new Error(`Invalid game payload: ${invalid.join("; ")}`));
    } else if (error) {
      request.reject(new WorkerFailure(error, failure));
    } else {
      stats.source = "worker";
      stats.elapsedMs = elapsedMs ?? null;
      request.resolve(analysis);
    }
  });
}

// What the Worker's error event says about an error that nothing in the Worker caught. Nothing when its script
// could not be loaded: the event is then a plain one.
function readErrorEvent(event) {
  if (!event?.filename) {
    return undefined;
  }
  const [, name, message] = /^(?:Uncaught )?([A-Za-z]*Error): ([^]*)$/.exec(event.message) || [];
  return { name, message: message ?? event.message, stack: `${event.filename}:${event.lineno}:${event.colno}` };
}

// The Worker script failed to load or crashed (no module Worker support, a blocked or missing
// file): stop using Workers for this page and let the running request fall back to the API.
function handleWorkerError(event) {
  event?.preventDefault?.();
  workerBroken = true;
  discardWorker();
  if (running) {
    const request = clearRunning();
    request.reject(new WorkerFailure(event?.message || "Analysis worker failed", readErrorEvent(event)));
  }
}

function getWorker() {
  if (worker || workerBroken) {
    return worker;
  }

  if (typeof globalThis.Worker !== "function") {
    workerBroken = true;
    return null;
  }

  try {
    workerAnswered = false;
    worker = new globalThis.Worker(WORKER_URL, { type: "module" });
  } catch (error) {
    reportCaught(error);
    workerBroken = true;
    worker = null;
    return null;
  }

  const createdWorker = worker;
  createdWorker.addEventListener("message", (event) => {
    if (worker === createdWorker) handleWorkerMessage(event);
  });
  const onError = (event) => {
    if (worker === createdWorker) handleWorkerError(event);
  };
  createdWorker.addEventListener("error", onError);
  createdWorker.addEventListener("messageerror", onError);
  return worker;
}

function analyzeInWorker(game, signature, rules, analysisMode) {
  if (running && running.signature !== signature) {
    // The game changed while the previous analysis was running: its result would be stale.
    const superseded = clearRunning();
    discardWorker();
    superseded.reject(staleError());
  }

  const catalogReady = state.catalog?.fullLoaded && Array.isArray(state.roles) && state.roles.length;
  const activeWorker = catalogReady ? getWorker() : null;
  if (!activeWorker) {
    return null;
  }

  const id = (nextRequestId += 1);
  return new Promise((resolve, reject) => {
    running = { id, signature, resolve, reject, timer: null };
    try {
      const catalog = selectDeductionCatalog(game, { roles: state.roles, scripts: state.scripts });
      activeWorker.postMessage({ id, game, catalog, rules, analysisMode, reportProgress: true });
      running.timer = globalThis.setTimeout(() => handleWorkerTimeout(id), ANALYSIS_WORKER_TIMEOUT_MS);
    } catch (error) {
      clearRunning();
      reject(new WorkerFailure(error?.message || String(error), error));
    }
  });
}

async function runWorldlineAnalysis(game, signature, space, rules, analysisMode) {
  const inWorker = analyzeInWorker(game, signature, rules, analysisMode);
  if (inWorker) {
    try {
      return await inWorker;
    } catch (error) {
      if (!isStaleAnalysisError(error)) reportCaught(error.source || error);
      if (!(error instanceof WorkerFailure)) {
        throw error; // Stale or invalid: the API would not do better.
      }
      console.warn("Worker analysis failed; using /api/deduction/analyze", error);
    }
  }

  if (space !== getNotesSpaceToken()) throw staleError();
  if (rules || analysisMode) throw new Error("临时方案需要浏览器 Worker，当前无法运行");
  const analysis = await fetchWorldlineAnalysis(game);
  if (space !== getNotesSpaceToken()) throw staleError();
  stats.source = "api";
  stats.elapsedMs = null;
  return analysis;
}

export function getCachedWorldlineAnalysis(game, rules, analysisMode) {
  const cached = analysisCache.get(getAnalysisSignature(game, rules, analysisMode));
  return cached?.status === "fulfilled" ? cached.analysis : null;
}

export function loadWorldlineAnalysis(game, onProgress, rules, analysisMode) {
  const signature = getAnalysisSignature(game, rules, analysisMode);
  const cached = analysisCache.get(signature);

  if (cached?.status === "fulfilled") {
    return Promise.resolve(cached.analysis);
  }

  if (cached?.promise) {
    return cached.promise;
  }

  const space = getNotesSpaceToken();
  const promise = runWorldlineAnalysis(game, signature, space, rules, analysisMode).then(
    (analysis) => {
      if (space !== getNotesSpaceToken()) throw staleError();
      analysisCache.set(signature, { status: "fulfilled", analysis });
      return analysis;
    },
    (error) => {
      if (analysisCache.get(signature)?.promise === promise) {
        analysisCache.delete(signature);
      }
      throw space === getNotesSpaceToken() ? error : staleError();
    },
  );

  if (running?.signature === signature) running.onProgress = onProgress;
  if (analysisCache.size >= 12) analysisCache.delete(analysisCache.keys().next().value);
  analysisCache.set(signature, { status: "pending", promise });
  return promise;
}

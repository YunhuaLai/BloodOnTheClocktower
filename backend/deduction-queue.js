const path = require("node:path");
const { Worker } = require("node:worker_threads");

const DEFAULT_WORKER_PATH = path.join(__dirname, "deduction-worker.js");

// The browser's own Worker does the full search (SOLVER_TOTAL_NODE_LIMIT, 100000 nodes). This endpoint is
// only its fallback and shares one small instance with every page load, so it searches less: on 15
// players + 2 travellers this takes about 40% less time and gives the same leading worlds.
const FALLBACK_NODE_LIMIT = 20000;

// The free instance has a fraction of a CPU: one analysis at a time, a short line behind it, and a bound on
// both waits (75 s together) so that the last in line still hears back before the hosting proxy gives up.
const DEFAULTS = {
  maxQueued: 4,
  maxQueueWaitMs: 30_000,
  // A large game takes 1-3 s of a full core, so tens of seconds there.
  runTimeoutMs: 45_000,
  // After a large game the thread holds on to a few hundred MB; starting a new one is cheap.
  idleTimeoutMs: 60_000,
  // The instance has 512 MB for this and the main thread's catalogue. The largest games known (15 players
  // + 5 travellers) need about 170 MB.
  maxOldGenerationSizeMb: 320,
};

/** code: "busy" (queue full, or waited too long) | "timeout" | "memory" | "aborted" | "failed". */
class DeductionQueueError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DeductionQueueError";
    this.code = code;
  }
}

/**
 * Runs analyses in one worker thread, one at a time, in order of arrival. The core is synchronous, so a run
 * that takes too long can only be stopped by terminating the thread; the next job gets a new one. The
 * thread starts with the first job and never keeps the process alive.
 */
function createDeductionQueue(options = {}) {
  const { maxQueued, maxQueueWaitMs, runTimeoutMs, idleTimeoutMs, maxOldGenerationSizeMb } = { ...DEFAULTS, ...options };
  const workerPath = options.workerPath || DEFAULT_WORKER_PATH;
  const waiting = [];
  let running = null;
  let worker = null;
  let idleTimer = null;
  let nextId = 0;
  let closed = false;

  function settle(job, method, value) {
    clearTimeout(job.timer);
    job.signal?.removeEventListener("abort", job.onAbort);
    job[method](value);
  }

  function finish(method, value) {
    const job = running;
    running = null;
    settle(job, method, value);
    startNext();
  }

  // Keeps the slot taken until the old thread is really gone, so two never compute at once.
  function stopRunning(error) {
    const job = running;
    const stopped = worker;
    worker = null;
    running = { stopping: true };
    settle(job, "reject", error);
    stopped.terminate().catch(() => {}).then(() => {
      running = null;
      startNext();
    });
  }

  function getWorker() {
    if (worker) {
      return worker;
    }
    const created = new Worker(workerPath, { resourceLimits: { maxOldGenerationSizeMb } });
    worker = created;
    created.on("message", ({ id, body, error }) => {
      if (worker !== created || running?.id !== id) {
        return;
      }
      if (error === undefined) {
        finish("resolve", body);
      } else {
        finish("reject", new DeductionQueueError("failed", error));
      }
    });
    // Out of memory, or the thread could not load: it is gone, and so is its job.
    const onGone = (reason) => {
      if (worker !== created) {
        return;
      }
      worker = null;
      if (running) {
        const code = reason?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "failed";
        finish("reject", new DeductionQueueError(code, `Deduction worker stopped: ${reason?.stack || reason}`));
      }
    };
    created.on("error", onGone);
    created.on("exit", (code) => onGone(`exit code ${code}`));
    created.unref(); // After the listeners: adding a "message" listener refs the thread again.
    return worker;
  }

  function stopWhenIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const idle = worker;
      worker = null;
      idle?.terminate().catch(() => {});
    }, idleTimeoutMs);
    idleTimer.unref();
  }

  function startNext() {
    if (running) {
      return;
    }
    if (!waiting.length) {
      stopWhenIdle();
      return;
    }
    clearTimeout(idleTimer);
    const job = waiting.shift();
    clearTimeout(job.timer);
    running = job;
    job.timer = setTimeout(
      () => stopRunning(new DeductionQueueError("timeout", `Analysis stopped after ${runTimeoutMs} ms`)),
      runTimeoutMs,
    );
    try {
      getWorker().postMessage({ id: job.id, totalNodeLimit: FALLBACK_NODE_LIMIT, ...job.createInput() });
    } catch (error) {
      finish("reject", error);
    }
  }

  function dropWaiting(job, error) {
    const index = waiting.indexOf(job);
    if (index !== -1) {
      waiting.splice(index, 1);
      settle(job, "reject", error);
    }
  }

  /**
   * createInput() returns { game, catalog } and is only called when the job's turn comes. Aborting the
   * signal (the client went away) takes the job out of the line, or stops it.
   * Resolves with the analysis as JSON text; rejects with a DeductionQueueError.
   */
  function analyze(createInput, { signal } = {}) {
    if (signal?.aborted) {
      return Promise.reject(new DeductionQueueError("aborted", "The client disconnected"));
    }
    if (closed) {
      return Promise.reject(shuttingDown());
    }
    if (running && waiting.length >= maxQueued) {
      return Promise.reject(new DeductionQueueError("busy", "The analysis queue is full"));
    }

    return new Promise((resolve, reject) => {
      const job = { id: (nextId += 1), createInput, signal, resolve, reject };
      job.onAbort = () => {
        const error = new DeductionQueueError("aborted", "The client disconnected");
        if (running === job) {
          stopRunning(error);
        } else {
          dropWaiting(job, error);
        }
      };
      signal?.addEventListener("abort", job.onAbort);
      job.timer = setTimeout(
        () => dropWaiting(job, new DeductionQueueError("busy", `Not started after ${maxQueueWaitMs} ms`)),
        maxQueueWaitMs,
      );
      waiting.push(job);
      startNext();
    });
  }

  // "busy": asking again soon is right, another instance is taking over.
  const shuttingDown = () => new DeductionQueueError("busy", "The server is shutting down");

  /** Refuses new and waiting jobs; the running one may still finish. */
  function close() {
    closed = true;
    [...waiting].forEach((job) => dropWaiting(job, shuttingDown()));
  }

  /** Also gives up on the running job. */
  function stop() {
    close();
    if (running && !running.stopping) {
      stopRunning(shuttingDown());
    }
  }

  return { analyze, close, stop };
}

module.exports = { DeductionQueueError, FALLBACK_NODE_LIMIT, createDeductionQueue };

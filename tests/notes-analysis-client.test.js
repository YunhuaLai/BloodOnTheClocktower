// notes-analysis-client.js: world-line analysis runs in a module Web Worker, falls back to
// /api/deduction/analyze, caches by signature and drops superseded results.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const roles = [
  { id: "r001", name: "洗衣妇", type: "townsfolk" },
  { id: "r002", name: "图书管理员", type: "townsfolk" },
  { id: "r999", name: "无关角色", type: "townsfolk" },
];
const scripts = [{ id: "s001", name: "暗流涌动", roleIds: ["r001", "r002"] }];

// A stand-in for the browser Worker: records messages; the test replies or fails it by hand.
function createWorkerStub() {
  const instances = [];
  class FakeWorker {
    constructor(url, options) {
      this.url = String(url);
      this.options = options;
      this.messages = [];
      this.listeners = { message: [], error: [], messageerror: [] };
      this.terminated = false;
      instances.push(this);
    }

    addEventListener(type, listener) {
      this.listeners[type].push(listener);
    }

    postMessage(data) {
      this.messages.push(structuredClone(data));
    }

    terminate() {
      this.terminated = true;
    }

    reply(data) {
      this.listeners.message.forEach((listener) => listener({ data }));
    }

    fail(message = "load failed") {
      this.listeners.error.forEach((listener) => listener({ message, preventDefault() {} }));
    }

    get last() {
      return this.messages.at(-1);
    }
  }
  return { FakeWorker, instances };
}

async function loadClient(t, { worker = true, catalogLoaded = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-analysis-client-"));
  const previous = {
    window: global.window,
    document: global.document,
    fetch: global.fetch,
    Worker: global.Worker,
    warn: console.warn,
  };
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  global.document = { querySelector: () => null, getElementById: () => null };
  const fetchCalls = [];
  let apiResponse = { results: [], source: "api" };
  global.fetch = async (url, options) => {
    fetchCalls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => apiResponse };
  };
  const stub = createWorkerStub();
  if (worker) {
    global.Worker = stub.FakeWorker;
  } else {
    delete global.Worker;
  }
  console.warn = () => {};

  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const state = (await load("state.js")).state;
  const client = await load("notes/notes-analysis-client.js");
  const { switchNotesSpace } = await load("notes-state.js");
  state.roles = roles;
  state.scripts = scripts;
  state.catalog.fullLoaded = catalogLoaded;

  t.after(async () => {
    Object.entries(previous).forEach(([key, value]) => {
      if (key === "warn") {
        console.warn = value;
      } else if (value === undefined) {
        delete global[key];
      } else {
        global[key] = value;
      }
    });
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });

  return {
    client, load,
    fetchCalls,
    workers: stub.instances,
    switchNotesSpace,
    setApiResponse: (value) => {
      apiResponse = value;
    },
  };
}

const gameA = { scriptId: "s001", players: [{ seat: 1, claim: "洗衣妇" }] };
const gameB = { scriptId: "s001", players: [{ seat: 1, claim: "图书管理员" }] };

async function tick() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("analysis runs in a module worker with a catalogue subset, then comes from the cache", async (t) => {
  const { client, fetchCalls, workers } = await loadClient(t);
  const pending = client.loadWorldlineAnalysis(gameA);
  assert.equal(workers.length, 1);
  assert.deepEqual(workers[0].options, { type: "module" });
  assert.match(workers[0].url, /notes\/notes-analysis-worker\.js$/);

  const message = workers[0].last;
  assert.deepEqual(message.game, gameA);
  assert.deepEqual(message.catalog.scripts.map((script) => script.id), ["s001"]);
  assert.deepEqual(message.catalog.roles.map((role) => role.id), ["r001", "r002"]);

  const analysis = { results: [{ cost: 0 }], source: "worker" };
  workers[0].reply({ id: message.id, analysis, elapsedMs: 12.5 });
  assert.deepEqual(await pending, analysis);
  assert.deepEqual(client.getWorldlineAnalysisStats(), { source: "worker", elapsedMs: 12.5 });

  assert.deepEqual(client.getCachedWorldlineAnalysis(gameA), analysis);
  assert.deepEqual(await client.loadWorldlineAnalysis({ ...gameA }), analysis);
  assert.equal(workers[0].messages.length, 1, "a cache hit posts nothing");
  assert.equal(fetchCalls.length, 0, "the API is not called on the normal path");
});

test("changing accounts evicts cached analysis and terminates the previous account's worker", async (t) => {
  const { client, switchNotesSpace, workers } = await loadClient(t);
  const first = client.loadWorldlineAnalysis(gameA);
  workers[0].reply({ id: workers[0].last.id, analysis: { results: ["previous account"] } });
  await first;
  const pending = client.loadWorldlineAnalysis(gameB);
  const rejected = assert.rejects(pending, client.isStaleAnalysisError);

  switchNotesSpace("00000000-0000-4000-8000-000000000001");
  await rejected;
  assert.equal(workers[0].terminated, true);
  assert.equal(client.getCachedWorldlineAnalysis(gameA), null);
  assert.deepEqual(client.getWorldlineAnalysisStats(), { source: null, elapsedMs: null });

  const fresh = client.loadWorldlineAnalysis(gameA);
  workers[0].fail("late error that must not stop the new worker");
  const analysis = { results: ["current account"] };
  workers[1].reply({ id: workers[1].last.id, analysis });
  assert.deepEqual(await fresh, analysis);
});

test("an API response in flight cannot repopulate the analysis cache after switching spaces", async (t) => {
  const { client, switchNotesSpace } = await loadClient(t, { worker: false });
  let complete;
  global.fetch = () => new Promise((resolve) => { complete = resolve; });
  const pending = client.loadWorldlineAnalysis(gameA);
  switchNotesSpace("00000000-0000-4000-8000-000000000001");
  complete({ ok: true, json: async () => ({ results: ["previous account"] }) });
  await assert.rejects(pending, client.isStaleAnalysisError);
  assert.equal(client.getCachedWorldlineAnalysis(gameA), null);
});

test("the same game requested twice while running shares one worker run", async (t) => {
  const { client, workers } = await loadClient(t);
  const first = client.loadWorldlineAnalysis(gameA);
  const second = client.loadWorldlineAnalysis(gameA);
  assert.equal(first, second);
  assert.equal(workers[0].messages.length, 1);
  workers[0].reply({ id: workers[0].last.id, analysis: { results: [] } });
  await first;
});

test("a newer game supersedes the running analysis; the stale result is dropped", async (t) => {
  const { client, fetchCalls, workers } = await loadClient(t);
  const stale = client.loadWorldlineAnalysis(gameA);
  const staleId = workers[0].last.id;
  const fresh = client.loadWorldlineAnalysis(gameB);

  await assert.rejects(stale, (error) => client.isStaleAnalysisError(error));
  assert.equal(workers[0].terminated, true, "the busy worker is terminated");
  assert.equal(workers.length, 2, "a new worker takes the newer request");

  // A late reply from the old worker (or with the old id) changes nothing.
  workers[0].reply({ id: staleId, analysis: { results: ["stale"] } });
  workers[1].reply({ id: staleId, analysis: { results: ["stale"] } });
  assert.equal(client.getCachedWorldlineAnalysis(gameA), null);

  workers[1].reply({ id: workers[1].last.id, analysis: { results: ["fresh"] } });
  assert.deepEqual(await fresh, { results: ["fresh"] });
  assert.equal(fetchCalls.length, 0);

  // The stale game is not stuck: asking again analyses it anew.
  const again = client.loadWorldlineAnalysis(gameA);
  workers[1].reply({ id: workers[1].last.id, analysis: { results: ["again"] } });
  assert.deepEqual(await again, { results: ["again"] });
});

test("a worker that fails to load falls back to the API, and later requests skip the worker", async (t) => {
  const { client, fetchCalls, workers, setApiResponse } = await loadClient(t);
  setApiResponse({ results: ["from api"] });
  const pending = client.loadWorldlineAnalysis(gameA);
  workers[0].fail("Failed to load module script");
  assert.deepEqual(await pending, { results: ["from api"] });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/api/deduction/analyze");
  assert.deepEqual(fetchCalls[0].body, { game: gameA });
  assert.equal(client.getWorldlineAnalysisStats().source, "api");

  await client.loadWorldlineAnalysis(gameB);
  assert.equal(workers.length, 1, "no new worker after a load failure");
  assert.equal(fetchCalls.length, 2);
});

// Replaces the global timers for one test so the Worker timeout can fire by hand.
function stubTimers(t) {
  const original = { setTimeout: global.setTimeout, clearTimeout: global.clearTimeout };
  const timers = new Map();
  let nextTimer = 0;
  global.setTimeout = (callback, delay) => {
    nextTimer += 1;
    timers.set(nextTimer, { callback, delay });
    return nextTimer;
  };
  global.clearTimeout = (handle) => timers.delete(handle);
  t.after(() => Object.assign(global, original));
  return {
    pending: () => [...timers.values()],
    fire(delay) {
      const [handle, timer] = [...timers].find(([, entry]) => entry.delay === delay);
      timers.delete(handle);
      timer.callback();
    },
  };
}

test("a worker run that times out is terminated and falls back to the API", async (t) => {
  const { client, fetchCalls, workers, setApiResponse } = await loadClient(t);
  const timers = stubTimers(t);
  // The worker has answered before, so a timeout means this game was slow, not a broken worker.
  const warmUp = client.loadWorldlineAnalysis(gameB);
  workers[0].reply({ id: workers[0].last.id, analysis: { results: ["warm"] } });
  await warmUp;
  setApiResponse({ results: ["from api"] });
  const gameC = { ...gameA, scriptName: "c" };
  const pending = client.loadWorldlineAnalysis(gameC);
  const timedOutId = workers[0].last.id;
  assert.deepEqual(timers.pending().map((timer) => timer.delay), [client.ANALYSIS_WORKER_TIMEOUT_MS]);

  timers.fire(client.ANALYSIS_WORKER_TIMEOUT_MS);
  assert.deepEqual(await pending, { results: ["from api"] });
  assert.equal(workers[0].terminated, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(client.getWorldlineAnalysisStats().source, "api");

  // A late answer from the timed-out run changes nothing; the next request gets a new worker.
  workers[0].reply({ id: timedOutId, analysis: { results: ["late"] } });
  assert.deepEqual(client.getCachedWorldlineAnalysis(gameC), { results: ["from api"] });
  const next = client.loadWorldlineAnalysis(gameA);
  assert.equal(workers.length, 2);
  workers[1].reply({ id: workers[1].last.id, analysis: { results: ["worker"] } });
  assert.deepEqual(await next, { results: ["worker"] });
  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(timers.pending(), [], "an answered run clears its timer");
});

test("a worker that never answered and times out is not used again", async (t) => {
  const { client, fetchCalls, workers, setApiResponse } = await loadClient(t);
  const timers = stubTimers(t);
  setApiResponse({ results: ["from api"] });
  const pending = client.loadWorldlineAnalysis(gameA);
  timers.fire(client.ANALYSIS_WORKER_TIMEOUT_MS);
  assert.deepEqual(await pending, { results: ["from api"] });
  assert.equal(workers[0].terminated, true);

  assert.deepEqual(await client.loadWorldlineAnalysis(gameB), { results: ["from api"] });
  assert.equal(workers.length, 1, "no new worker after a worker that never answered");
  assert.equal(fetchCalls.length, 2);
  assert.deepEqual(timers.pending(), []);
});

test("superseding or failing a run clears its timeout", async (t) => {
  const { client, workers } = await loadClient(t);
  const timers = stubTimers(t);
  const stale = client.loadWorldlineAnalysis(gameA);
  const fresh = client.loadWorldlineAnalysis(gameB);
  await assert.rejects(stale, (error) => client.isStaleAnalysisError(error));
  assert.equal(timers.pending().length, 1, "only the newer run has a timer");

  workers[1].fail("crashed");
  await fresh;
  assert.deepEqual(timers.pending(), []);
});

test("an error thrown inside the analysis falls back to the API for that request", async (t) => {
  const { client, fetchCalls, workers, setApiResponse } = await loadClient(t);
  setApiResponse({ results: ["from api"] });
  const pending = client.loadWorldlineAnalysis(gameA);
  workers[0].reply({ id: workers[0].last.id, error: "TypeError: boom" });
  assert.deepEqual(await pending, { results: ["from api"] });
  assert.equal(fetchCalls.length, 1);

  const next = client.loadWorldlineAnalysis(gameB);
  assert.equal(workers[0].messages.length, 2, "the worker is kept for the next request");
  workers[0].reply({ id: workers[0].last.id, analysis: { results: ["worker"] } });
  assert.deepEqual(await next, { results: ["worker"] });
});

test("an invalid game is rejected without calling the API", async (t) => {
  const { client, fetchCalls, workers } = await loadClient(t);
  const pending = client.loadWorldlineAnalysis(gameA);
  workers[0].reply({ id: workers[0].last.id, invalid: ["players must be an array"] });
  await assert.rejects(pending, /Invalid game payload/);
  assert.equal(fetchCalls.length, 0);
  assert.equal(client.getCachedWorldlineAnalysis(gameA), null);
});

test("without Worker support, the API is used", async (t) => {
  const noWorker = await loadClient(t, { worker: false });
  noWorker.setApiResponse({ results: ["api"] });
  assert.deepEqual(await noWorker.client.loadWorldlineAnalysis(gameA), { results: ["api"] });
  assert.equal(noWorker.fetchCalls.length, 1);
});

test("a busy or rate-limited API gives the panel its Chinese message, and the next try asks again", async (t) => {
  const { client } = await loadClient(t, { worker: false });
  let calls = 0;
  let body = { error: "推理请求太频繁，请稍后再试。" };
  let status = 429;
  global.fetch = async () => {
    calls += 1;
    return { ok: false, status, json: async () => body };
  };
  await assert.rejects(client.loadWorldlineAnalysis(gameA), { userMessage: "推理请求太频繁，请稍后再试。" });
  status = 503;
  body = { error: "Service Unavailable" };
  await assert.rejects(client.loadWorldlineAnalysis(gameA), { userMessage: "推理服务繁忙，请稍后再试。" });
  status = 500;
  await assert.rejects(client.loadWorldlineAnalysis(gameA), (error) => error.userMessage === undefined);
  assert.equal(calls, 3);
});

test("a game that is too large for the API says so, whoever refuses it", async (t) => {
  const { client } = await loadClient(t, { worker: false });
  const tooLarge = "这局对局的记录太多，超过了服务器能接收的大小。";
  let json = async () => ({ error: "记录太多了。" });
  global.fetch = async () => ({ ok: false, status: 413, json });
  await assert.rejects(client.loadWorldlineAnalysis(gameA), { userMessage: "记录太多了。" }, "the server's own words");
  json = async () => { throw new SyntaxError("Request Entity Too Large"); }; // the host in front of the server
  await assert.rejects(client.loadWorldlineAnalysis(gameA), { userMessage: tooLarge });
  const server = fs.readFileSync(path.resolve(__dirname, "../backend/server.js"), "utf8");
  assert.ok(server.includes(`413, { error: "${tooLarge}" }`), "the same sentence as the server's");
});

test("before the full catalogue is loaded, the API is used", async (t) => {
  const { client, fetchCalls, workers } = await loadClient(t, { catalogLoaded: false });
  await client.loadWorldlineAnalysis(gameA);
  assert.equal(workers.length, 0);
  assert.equal(fetchCalls.length, 1);
});

test("the worker module answers like the API: validated, JSON-shaped analysis", async (t) => {
  const { client } = await loadClient(t, { worker: false });
  assert.ok(client);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-analysis-worker-"));
  const previousSelf = global.self;
  const posted = [];
  const listeners = [];
  global.self = {
    addEventListener: (type, listener) => listeners.push(listener),
    postMessage: (data) => posted.push(data),
  };
  t.after(async () => {
    if (previousSelf === undefined) {
      delete global.self;
    } else {
      global.self = previousSelf;
    }
    await removeTempDirectory(directory);
  });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  await import(pathToFileURL(path.join(directory, "notes/notes-analysis-worker.js")).href);
  const { analyzeWorlds } = await import(pathToFileURL(path.join(directory, "deduction/scorer.js")).href);

  const game = {
    scriptId: "s001",
    playerCount: 5,
    players: [1, 2, 3, 4, 5].map((seat) => ({ seat, claim: seat === 1 ? "洗衣妇" : "" })),
  };
  const catalog = { roles, scripts };
  listeners.forEach((listener) => listener({ data: { id: 7, game, catalog } }));
  listeners.forEach((listener) => listener({ data: { id: 8, game: { players: "nope" }, catalog } }));
  await tick();

  assert.equal(posted[0].id, 7);
  assert.equal(posted[0].error, undefined);
  assert.equal(posted[0].invalid, undefined);
  assert.deepEqual(posted[0].analysis, JSON.parse(JSON.stringify(analyzeWorlds(game, catalog))));
  assert.equal(typeof posted[0].elapsedMs, "number");
  assert.equal(posted[1].id, 8);
  assert.ok(posted[1].invalid.length > 0);
});

test("只冻结输入匹配的独立视角摘要，补录与新版结果不回写", async t => {
  const {load,client,workers} = await loadClient(t);
  const {buildDeductionInput,savePhase,restorePhase} = await load("notes/notes-replay.js");
  const {captureSummaries} = await load("notes/notes-phase-summary.js");
  const game = {...structuredClone(gameA),phaseNumber:1,phaseType:"night",playerCount:5};
  const input = buildDeductionInput(game,{roles});
  const pending = client.loadWorldlineAnalysis(input);
  const response = {coverage:{engine:"old"},feasibleCount:4,results:[{cost:2}],seatSummary:{1:{demonShare:.25,evilShare:.5}}};
  workers[0].reply({id:workers[0].last.id,analysis:response});
  await pending;
  const saved = captureSummaries(game);
  assert.deepEqual(Object.keys(saved),["player"]);
  savePhase(game,saved);
  game.players[0].claim = "图书管理员";
  assert.equal(captureSummaries(game),null);
  response.coverage.engine = "new";
  response.seatSummary[1].evilShare = 1;
  assert.equal(game.phaseSnapshots[2].summary.player.engine,"old");
  assert.equal(game.phaseSnapshots[2].summary.player.seatSummary[1].evilShare,.5);
  assert.equal(restorePhase(game,{view:"public",roles}).summary,undefined);
});

test("the cached analyses are of the engine in use: both files name the same version", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "../frontend/scripts", file), "utf8");
  const [, engine] = read("deduction/scorer.js").match(/engine: "([\d.]+)"/);
  const [, cached] = read("notes/notes-analysis-client.js").match(/JSON\.stringify\(\["([\d.]+)"/);
  assert.equal(cached, engine);
});

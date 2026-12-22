// POST /api/deduction/analyze over HTTP: the real worker's answer, then what the browser gets when the
// queue is full, a run times out, or one address asks too often.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const deductionQueue = require("../backend/deduction-queue");
const largeGame = require("./fixtures/deduction/large-game");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache");

const { createDeductionQueue } = deductionQueue;
const workerPath = path.join(__dirname, "fixtures/deduction/fake-worker.js");

// server.js creates its queue and limiter when it loads, so each test loads a fresh copy.
async function startServer(t, queueOptions) {
  deductionQueue.createDeductionQueue = () => createDeductionQueue(queueOptions);
  const serverPath = require.resolve("../backend/server.js");
  delete require.cache[serverPath];
  const { server } = require(serverPath);
  deductionQueue.createDeductionQueue = createDeductionQueue;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });

  const { port } = server.address();
  return (pathname, body, { signal } = {}) => new Promise((resolve, reject) => {
    const request = http.request(
      { port, host: "127.0.0.1", path: pathname, method: body === undefined ? "GET" : "POST", signal },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({
          status: response.statusCode,
          headers: response.headers,
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
        }));
      },
    );
    request.on("error", reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const URL_PATH = "/api/deduction/analyze";
const game = (extra = {}) => ({
  scriptId: "s001",
  scriptMode: "script",
  playerCount: 5,
  players: [1, 2, 3, 4, 5].map((seat) => ({ seat, claim: seat === 1 ? "洗衣妇" : "" })),
  ...extra,
});

test("answers with exactly what the core returns for the full catalogue", async (t) => {
  const send = await startServer(t);
  const { analyzeWorlds } = await import("../frontend/scripts/deduction/scorer.js");
  const response = await send(URL_PATH, { game: game() });
  assert.equal(response.status, 200);
  assert.match(response.headers["content-type"], /application\/json/);
  const expected = analyzeWorlds(game(), getEncyclopediaData(), { totalNodeLimit: deductionQueue.FALLBACK_NODE_LIMIT });
  assert.deepEqual(response.body, JSON.parse(JSON.stringify(expected)));
  assert.ok(response.body.results.length > 0);

  assert.equal((await send(URL_PATH, {})).status, 400);
  assert.equal((await send(URL_PATH, { game: game({ playerCount: 4 }) })).status, 422);
  assert.equal((await send(URL_PATH)).status, 405);
});

// Well below the real limit (320 MB): a change that needs much more memory shows here first.
[["暗流涌动", largeGame], ["a script with many kinds of information", largeGame.mixed]].forEach(([name, create]) => {
  test(`the largest game of ${name} fits in the worker's memory and time limits`, async (t) => {
    const send = await startServer(t, { maxOldGenerationSizeMb: 240 });
    const response = await send(URL_PATH, { game: create() });
    assert.equal(response.status, 200, JSON.stringify(response.body).slice(0, 200));
    assert.ok(response.body.worldsChecked > 10_000);
  });
});

test("a game too large for the worker's memory gets an answer in Chinese", async (t) => {
  const send = await startServer(t, { workerPath, maxOldGenerationSizeMb: 16 });
  const logged = t.mock.method(console, "error", () => {});
  const response = await send(URL_PATH, { game: game({ act: "fill" }) });
  assert.equal(response.status, 503);
  assert.match(response.body.error, /内存不足/);
  assert.equal(response.headers["retry-after"], undefined, "asking again does not help");
  assert.equal(logged.mock.callCount(), 1);
  assert.equal((await send(URL_PATH, { game: game({ name: "next" }) })).body.name, "next");
});

test("a full queue is 503, a run past the timeout is 504, and other requests are served meanwhile", async (t) => {
  const send = await startServer(t, { workerPath, maxQueued: 1, runTimeoutMs: 1500 });
  const hanging = send(URL_PATH, { game: game({ act: "hang" }) });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const queued = send(URL_PATH, { game: game({ name: "queued" }) });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const refused = await send(URL_PATH, { game: game() });
  assert.equal(refused.status, 503);
  assert.match(refused.body.error, /推理服务繁忙/);
  assert.ok(Number(refused.headers["retry-after"]) > 0);
  assert.equal((await send("/api/health")).status, 200);

  const timedOut = await hanging;
  assert.equal(timedOut.status, 504);
  assert.match(timedOut.body.error, /超时/);
  assert.equal((await queued).body.name, "queued");
});

test("a client that disconnects gives its place back", async (t) => {
  const send = await startServer(t, { workerPath, maxQueued: 0, runTimeoutMs: 60_000 });
  const leaving = new AbortController();
  const abandoned = send(URL_PATH, { game: game({ act: "hang" }) }, { signal: leaving.signal });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await send(URL_PATH, { game: game() })).status, 503);
  leaving.abort();
  await assert.rejects(abandoned);

  let response;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    response = await send(URL_PATH, { game: game({ name: "after" }) });
    if (response.status === 200) break;
  }
  assert.equal(response.body.name, "after");
});

test("one address gets 20 requests a minute; other endpoints are not limited", async (t) => {
  const send = await startServer(t, { workerPath });
  for (let index = 0; index < 20; index += 1) {
    assert.equal((await send(URL_PATH, {})).status, 400);
  }
  const limited = await send(URL_PATH, { game: game() });
  assert.equal(limited.status, 429);
  assert.match(limited.body.error, /太频繁/);
  const wait = Number(limited.headers["retry-after"]);
  assert.ok(wait > 0 && wait <= 60);
  assert.equal((await send("/api/health")).status, 200);
});

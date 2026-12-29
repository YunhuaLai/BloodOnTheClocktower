// POST /api/deduction/analyze over HTTP: the real worker's answer, then what the browser gets when the
// queue is full, a run times out, the body is too large, or one address asks too often.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const deductionQueue = require("../backend/deduction-queue");
const largeGame = require("./fixtures/deduction/large-game");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache");

const { createDeductionQueue } = deductionQueue;
const workerPath = path.join(__dirname, "fixtures/deduction/fake-worker.js");

// server.js creates its queue and limiter when it loads, so each test loads a fresh copy.
async function startServer(t, queueOptions) {
  const arrivals = new EventEmitter();
  deductionQueue.createDeductionQueue = () => {
    const queue = createDeductionQueue(queueOptions);
    const analyze = (...job) => {
      const answer = queue.analyze(...job);
      arrivals.emit("job");
      return answer;
    };
    return { ...queue, analyze };
  };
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
  // pieces: the body as buffers, each sent (and received) as a chunk of its own.
  const send = (pathname, body, { signal, pieces } = {}) => new Promise((resolve, reject) => {
    // A connection of its own: the server closes an idle one after 5 s, which a slow test can take between two requests.
    const request = http.request(
      { port, host: "127.0.0.1", path: pathname, method: body === undefined ? "GET" : "POST", signal, agent: false },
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
    pieces?.forEach((piece) => request.write(piece));
    request.end(body === undefined || pieces ? undefined : JSON.stringify(body));
  });
  send.port = port;
  // Resolves when the queue has the next analysis. Ask before sending it.
  send.nextJob = () => once(arrivals, "job");
  return send;
}

// The timers of exactly this length: calling the result makes the oldest one go off now. On a busy computer
// no short time is long enough for one step and short enough for another.
function holdTimers(t, length) {
  const held = [];
  const start = global.setTimeout;
  t.mock.method(global, "setTimeout", (callback, ms, ...args) => {
    if (ms === length) {
      held.push(callback);
    }
    return start(callback, ms, ...args);
  });
  return () => held.shift()();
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
  const runTimeoutMs = 44_000;
  const passRunTimeout = holdTimers(t, runTimeoutMs);
  const send = await startServer(t, { workerPath, maxQueued: 1, runTimeoutMs });
  const running = send.nextJob();
  const hanging = send(URL_PATH, { game: game({ act: "hang" }) });
  await running;
  const waiting = send.nextJob();
  const queued = send(URL_PATH, { game: game({ name: "queued" }) });
  await waiting;

  const refused = await send(URL_PATH, { game: game() });
  assert.equal(refused.status, 503);
  assert.match(refused.body.error, /推理服务繁忙/);
  assert.ok(Number(refused.headers["retry-after"]) > 0);
  assert.equal((await send("/api/home")).status, 200);

  passRunTimeout();
  const timedOut = await hanging;
  assert.equal(timedOut.status, 504);
  assert.match(timedOut.body.error, /超时/);
  assert.equal((await queued).body.name, "queued");
});

test("a client that disconnects gives its place back", async (t) => {
  const send = await startServer(t, { workerPath, maxQueued: 0, runTimeoutMs: 60_000 });
  const leaving = new AbortController();
  const running = send.nextJob();
  const abandoned = send(URL_PATH, { game: game({ act: "hang" }) }, { signal: leaving.signal });
  await running;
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
  assert.equal((await send("/api/home")).status, 200);
});

test("Chinese text split between two chunks of the body arrives intact", async (t) => {
  const send = await startServer(t, { workerPath });
  const body = { game: game({ name: "洗衣妇🩸" }) };
  const bytes = Buffer.from(JSON.stringify(body));
  const pieces = Array.from(bytes, (_, index) => bytes.subarray(index, index + 1));
  const response = await send(URL_PATH, body, { pieces });
  assert.equal(response.status, 200);
  assert.equal(response.body.name, "洗衣妇🩸");
});

test("a body over 512 KB is 413, also for a client that sends all of it before reading", async (t) => {
  const send = await startServer(t, { workerPath });
  const MAX = 512 * 1024;
  const padded = (size) => {
    const empty = Buffer.byteLength(JSON.stringify({ game: game({ name: "fits" }), padding: "" }));
    return { game: game({ name: "fits" }), padding: "x".repeat(size - empty) };
  };
  assert.equal((await send(URL_PATH, padded(MAX))).body.name, "fits");
  const over = await send(URL_PATH, padded(MAX + 1));
  assert.equal(over.status, 413);
  assert.match(over.body.error, /太多/);

  const size = 8 * 1024 * 1024;
  for (const connection of ["keep-alive", "close"]) {
    const answer = await new Promise((resolve, reject) => {
      const socket = net.connect(send.port, "127.0.0.1");
      socket.on("error", reject);
      let text = "";
      let sent = false;
      const check = () => sent && /太多.*\}/.test(text) && (resolve(text), socket.destroy());
      socket.setEncoding("utf8");
      socket.on("data", (data) => { text += data; check(); });
      socket.on("end", () => reject(new Error(`closed after: ${text}`)));
      socket.write(`POST ${URL_PATH} HTTP/1.1\r\nHost: x\r\nConnection: ${connection}\r\nContent-Length: ${size}\r\n\r\n`);
      socket.write(Buffer.alloc(size, "x"), () => { sent = true; check(); });
    });
    assert.match(answer, /^HTTP\/1\.1 413 /, connection);
  }
});

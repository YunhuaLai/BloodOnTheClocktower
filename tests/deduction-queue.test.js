// backend/deduction-queue.js and backend/rate-limit.js: one analysis at a time in a worker thread, a bounded
// queue, a timeout that really stops the thread, and the per-address counter in front of it.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { FALLBACK_NODE_LIMIT, createDeductionQueue } = require("../backend/deduction-queue");
const { createRateLimiter, getClientKey, toRateLimitKey } = require("../backend/rate-limit");

const workerPath = path.join(__dirname, "fixtures/deduction/fake-worker.js");
const createQueue = (options) => createDeductionQueue({ workerPath, runTimeoutMs: 10_000, ...options });
const job = (game) => () => ({ game, catalog: { roles: [] } });
const code = (expected) => (error) => error.code === expected;

test("runs one job at a time, in order, on one thread, with the smaller node budget", async () => {
  const queue = createQueue();
  const results = (await Promise.all(
    ["a", "b", "c"].map((name) => queue.analyze(job({ name, ms: 40 }))),
  )).map((body) => JSON.parse(body));

  assert.deepEqual(results.map((result) => result.name), ["a", "b", "c"]);
  assert.equal(new Set(results.map((result) => result.threadId)).size, 1);
  assert.ok(results[1].started >= results[0].ended && results[2].started >= results[1].ended);
  assert.ok(results.every((result) => result.totalNodeLimit === FALLBACK_NODE_LIMIT));
  assert.deepEqual(results[0].catalog, { roles: [] });
});

test("the main thread keeps running while an analysis computes", async () => {
  const queue = createQueue();
  await queue.analyze(job({})); // The thread is up.
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 10);
  await queue.analyze(job({ ms: 400 }));
  clearInterval(timer);
  assert.ok(ticks >= 5, `only ${ticks} ticks`);
});

test("a full queue refuses at once and does not disturb the jobs already in it", async () => {
  const queue = createQueue({ maxQueued: 2 });
  const accepted = ["running", "first", "second"].map((name) => queue.analyze(job({ name, ms: 30 })));
  let prepared = false;
  await assert.rejects(queue.analyze(() => { prepared = true; return {}; }), code("busy"));
  assert.equal(prepared, false);
  assert.equal((await Promise.all(accepted)).length, 3);
  assert.equal(JSON.parse(await queue.analyze(job({ name: "later" }))).name, "later");
});

test("a run past the timeout is stopped, and the next job gets a new thread", async () => {
  const queue = createQueue({ runTimeoutMs: 1500 });
  const before = JSON.parse(await queue.analyze(job({})));
  const hanging = queue.analyze(job({ act: "hang" }));
  const next = queue.analyze(job({ name: "next" }));
  await assert.rejects(hanging, code("timeout"));
  const after = JSON.parse(await next);
  assert.equal(after.name, "next");
  assert.notEqual(after.threadId, before.threadId);
});

test("an idle thread is released, and the next job starts a new one", async () => {
  const queue = createQueue({ idleTimeoutMs: 50 });
  const first = JSON.parse(await queue.analyze(job({ ms: 150 }))); // Longer than the idle time: not cut off.
  const second = JSON.parse(await queue.analyze(job({})));
  assert.equal(second.threadId, first.threadId);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.notEqual(JSON.parse(await queue.analyze(job({}))).threadId, first.threadId);
});

test("a job that waited too long is refused without being run", async () => {
  const queue = createQueue({ maxQueueWaitMs: 50 });
  await queue.analyze(job({}));
  const slow = queue.analyze(job({ name: "slow", ms: 300 }));
  let prepared = false;
  await assert.rejects(queue.analyze(() => { prepared = true; return {}; }), code("busy"));
  assert.equal(JSON.parse(await slow).name, "slow");
  assert.equal(prepared, false);
});

test("an aborted job leaves the queue, and an aborted run frees the thread", async () => {
  const queue = createQueue({ maxQueued: 1 });
  const running = new AbortController();
  const waiting = new AbortController();
  const first = queue.analyze(job({ act: "hang" }), { signal: running.signal });
  const second = queue.analyze(job({ name: "second" }), { signal: waiting.signal });
  waiting.abort();
  await assert.rejects(second, code("aborted"));
  const third = queue.analyze(job({ name: "third" }));
  running.abort();
  await assert.rejects(first, code("aborted"));
  assert.equal(JSON.parse(await third).name, "third");
  await assert.rejects(queue.analyze(job({}), { signal: running.signal }), code("aborted"));
});

test("an error, a crash or unusable input fails only that job", async () => {
  const queue = createQueue();
  const failing = [
    queue.analyze(job({ act: "throw" })),
    queue.analyze(job({ act: "crash" })),
  ];
  const broken = queue.analyze(() => { throw new Error("no input"); });
  const fine = queue.analyze(job({ name: "fine" }));
  await assert.rejects(failing[0], /boom/);
  await assert.rejects(failing[1], code("failed"));
  await assert.rejects(broken, /no input/);
  assert.equal(JSON.parse(await fine).name, "fine");
});

test("a run out of memory says so, and the next job gets a new thread", async () => {
  const queue = createQueue({ maxOldGenerationSizeMb: 16 });
  const filling = queue.analyze(job({ act: "fill" }));
  const next = queue.analyze(job({ name: "next" }));
  await assert.rejects(filling, code("memory"));
  assert.equal(JSON.parse(await next).name, "next");
});

test("a closed queue refuses waiting and new jobs, and the running one still finishes", async () => {
  const queue = createQueue();
  const running = queue.analyze(job({ name: "running", ms: 100 }));
  const waiting = queue.analyze(job({ name: "waiting" }));
  queue.close();
  await assert.rejects(waiting, code("busy"));
  await assert.rejects(queue.analyze(job({})), code("busy"));
  assert.equal(JSON.parse(await running).name, "running");
  queue.stop(); // Nothing left to stop.
});

test("a stopped queue also gives up on the running job", async () => {
  const queue = createQueue();
  const running = queue.analyze(job({ act: "hang" }));
  queue.stop();
  await assert.rejects(running, code("busy"));
  queue.stop();
});

test("the limiter counts per key and starts over after the window", () => {
  let time = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => time });
  assert.equal(limiter.take("a"), 0);
  time = 1500;
  assert.equal(limiter.take("a"), 0);
  assert.equal(limiter.take("a"), 59);
  assert.equal(limiter.take("b"), 0);
  time = 60_000;
  assert.equal(limiter.take("a"), 0);
});

test("forwarding headers count only on the host that sets them", () => {
  const request = {
    headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2", "cf-connecting-ip": "3.3.3.3", "x-real-ip": "4.4.4.4" },
    socket: { remoteAddress: "::ffff:5.5.5.5" },
  };
  assert.equal(getClientKey(request, {}), "5.5.5.5");
  assert.equal(getClientKey(request, { RENDER: "true" }), "3.3.3.3");
  assert.equal(getClientKey(request, { VERCEL: "1" }), "4.4.4.4");
  assert.equal(getClientKey({ ...request, headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" } }, { RENDER: "true" }), "1.1.1.1");
});

test("IPv6 addresses are counted by /64", () => {
  assert.equal(toRateLimitKey("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(toRateLimitKey("2001:0db8:1:2::9"), "2001:db8:1:2::/64");
  assert.equal(toRateLimitKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(toRateLimitKey("::1"), "0:0:0:0::/64");
});

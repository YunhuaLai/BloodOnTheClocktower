// SIGTERM on a deploy (backend/shutdown.js): requests being answered finish, no new connections, an analysis
// that takes too long gets an answer, and the process ends. And that only running backend/server.js does this.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { EventEmitter, once } = require("node:events");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { installGracefulShutdown } = require("../backend/shutdown.js");

const serverPath = path.resolve(__dirname, "../backend/server.js");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A server whose requests are answered when the test says so.
async function start(t, options = {}) {
  const pending = new Map();
  const server = http.createServer((request, response) => {
    if (request.url === "/now") {
      response.end("now");
      return;
    }
    pending.set(request.url, response);
    server.emit("pending");
  });
  const target = new EventEmitter();
  const calls = [];
  const deductionQueue = {
    close: () => calls.push("close"),
    stop: () => {
      calls.push("stop");
      options.onStop?.(pending);
    },
  };
  const exited = new Promise((resolve) => {
    installGracefulShutdown(server, { deductionQueue, target, exit: resolve, ...options });
  });
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.closeAllConnections());

  const { port } = server.address();
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  const get = (url) => new Promise((resolve, reject) => {
    http.get({ port, host: "127.0.0.1", path: url, agent }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (data) => { text += data; });
      response.on("end", () => resolve(text));
    }).on("error", reject);
  });
  return { calls, exited, get, pending, port, server, stop: () => target.emit("SIGTERM") };
}

test("a request being answered finishes, new connections are refused, then the process ends", async (t) => {
  const { calls, exited, get, pending, port, server, stop } = await start(t);
  assert.equal(await get("/now"), "now"); // Leaves a kept-alive connection behind.
  const unused = net.connect(port, "127.0.0.1"); // Opened in advance, never used: must not hold anything up.
  unused.on("error", () => {});
  await once(unused, "connect");
  const slow = get("/slow");
  await once(server, "pending");

  let code = null;
  exited.then((value) => { code = value; });
  stop();
  stop(); // Asked twice, done once.
  await delay(300);
  assert.equal(code, null, "still answering");
  assert.deepEqual(calls, ["close"]);
  await assert.rejects(new Promise((resolve, reject) => {
    net.connect(port, "127.0.0.1").on("connect", resolve).on("error", reject);
  }), { code: "ECONNREFUSED" });

  pending.get("/slow").end("done");
  assert.equal(await slow, "done");
  assert.equal(await exited, 0);
  assert.deepEqual(calls, ["close"], "the analysis was not cut off");
});

test("past the limit, the running analysis is stopped and its client still gets the answer", async (t) => {
  const { calls, exited, get, server, stop } = await start(t, {
    finishRequestsMs: 200,
    lastAnswersMs: 5000,
    onStop: (pending) => pending.get("/slow").end("try again"),
  });
  const slow = get("/slow");
  await once(server, "pending");
  stop();
  assert.equal(await slow, "try again");
  assert.equal(await exited, 0);
  assert.deepEqual(calls, ["close", "stop"]);
});

test("a request that never ends does not keep the process", async (t) => {
  const { exited, get, server, stop } = await start(t, { finishRequestsMs: 100, lastAnswersMs: 100 });
  const stuck = get("/stuck");
  stuck.catch(() => {});
  await once(server, "pending");
  stop();
  assert.equal(await exited, 0);
  await assert.rejects(stuck);
});

test("backend/server.js itself: a real request survives SIGTERM, and the exit code is 0", async (t) => {
  // Windows has no SIGTERM to send, so there the child raises it itself.
  const child = spawn(process.execPath, ["-r", path.join(__dirname, "fixtures/sigterm-on-message.js"), serverPath], {
    env: { ...process.env, PORT: String(20_000 + Math.floor(Math.random() * 20_000)) },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  t.after(() => child.kill("SIGKILL"));
  const [line] = await once(child.stdout, "data");
  const port = Number(String(line).match(/localhost:(\d+)/)[1]);

  // A POST with half its body sent when the signal comes.
  const body = JSON.stringify({ game: {} });
  const request = http.request({
    port, host: "127.0.0.1", path: "/api/deduction/analyze", method: "POST",
    headers: { "Content-Length": Buffer.byteLength(body), Connection: "keep-alive", Expect: "100-continue" },
  });
  const answered = once(request, "response");
  request.flushHeaders();
  await once(request, "continue"); // The server has the request.
  request.write(body.slice(0, 5));
  const exited = once(child, "exit");
  const announced = once(child.stdout, "data");
  if (process.platform === "win32") {
    child.send("SIGTERM");
  } else {
    child.kill("SIGTERM");
  }
  assert.match(String((await announced)[0]), /finishing 1 request/);
  await delay(300);
  assert.equal(child.exitCode, null);

  request.end(body.slice(5));
  const [response] = await answered;
  assert.equal(response.statusCode, 422);
  assert.equal(response.headers["keep-alive"], "timeout=120");
  response.resume();
  assert.deepEqual(await exited, [0, null]);
});

test("loading the server, as on Vercel, installs no signal handler and changes no timeouts", () => {
  const before = process.listenerCount("SIGTERM");
  const { server } = require(serverPath);
  assert.equal(process.listenerCount("SIGTERM"), before);
  assert.equal(server.listenerCount("request"), 1);
  assert.equal(server.keepAliveTimeout, http.createServer().keepAliveTimeout);
});

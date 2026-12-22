// Stands in for backend/deduction-worker.js: game.act says what the "analysis" does.
const { parentPort, threadId } = require("node:worker_threads");

// node --test also loads the files in fixtures/ as plain scripts, where there is no parentPort.
parentPort?.on("message", ({ id, game, catalog, totalNodeLimit }) => {
  const started = Date.now();
  if (game.act === "hang") {
    for (;;); // Synchronous, like the core: only terminate() stops it.
  }
  if (game.act === "crash") {
    process.exit(3);
  }
  if (game.act === "fill") {
    for (const kept = []; ; kept.push(new Array(1000).fill({}))); // Until the thread is out of memory.
  }
  if (game.act === "throw") {
    parentPort.postMessage({ id, error: "boom" });
    return;
  }
  while (Date.now() - started < (game.ms || 0));
  parentPort.postMessage({
    id,
    body: JSON.stringify({ name: game.name, catalog, totalNodeLimit, threadId, started, ended: Date.now() }),
  });
});

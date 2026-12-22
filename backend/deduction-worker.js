// worker_threads side of POST /api/deduction/analyze (see deduction-queue.js). Runs the shared browser
// ESM core, so it is loaded with import().
//
// Request:  { id, game, catalog, totalNodeLimit }
// Response: { id, body } (the JSON text of the analysis, so the main thread has nothing to serialize)
//           | { id, error }
const { parentPort } = require("node:worker_threads");

const core = import("../frontend/scripts/deduction/scorer.js");

parentPort.on("message", async ({ id, game, catalog, totalNodeLimit }) => {
  try {
    const { analyzeWorlds } = await core;
    parentPort.postMessage({ id, body: JSON.stringify(analyzeWorlds(game, catalog, { totalNodeLimit })) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.stack || error) });
  }
});

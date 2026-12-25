// Module Web Worker that runs the world-line deduction off the main thread. Started by
// notes-analysis-client.js with new Worker(url, { type: "module" }); same origin, so the CSP's
// script-src 'self' covers it.
//
// Request:  { id, game, catalog }  (catalog is the subset from deduction/catalog-subset.js)
// Response: { id, analysis, elapsedMs } | { id, invalid: [messages] } | { id, error, failure }  (failure: the error's parts, for error-report.js)

import { analyzeWorlds } from "../deduction/scorer.js";
import { validateDeductionGame } from "../deduction/validation.js";

self.addEventListener("message", (event) => {
  const { id, game, catalog } = event.data || {};

  try {
    if (!game || typeof game !== "object") {
      self.postMessage({ id, invalid: ["Missing game payload"] });
      return;
    }

    const invalid = validateDeductionGame(game);
    if (invalid.length) {
      self.postMessage({ id, invalid });
      return;
    }

    const started = performance.now();
    // A JSON round trip gives the page exactly what /api/deduction/analyze would have sent
    // (no undefined fields, Infinity as null), so the renderer sees one shape either way.
    const analysis = JSON.parse(JSON.stringify(analyzeWorlds(game, catalog, {
      rules: event.data.rules,
      report: event.data.analysisMode === "report",
      sensitivity: ["sensitivity","report"].includes(event.data.analysisMode),
      partitions: event.data.analysisMode === "partitions",
      onProgress: event.data.reportProgress ? (checked, total) => self.postMessage({ id, progress: { checked, total } }) : undefined,
    })));
    self.postMessage({ id, analysis, elapsedMs: performance.now() - started });
  } catch (error) {
    self.postMessage({
      id,
      error: String(error?.stack || error?.message || error),
      failure: { name: String(error?.name), message: String(error?.message), stack: String(error?.stack) },
    });
  }
});

import { actualPhase, buildDeductionInput, inputForEngine } from "./notes-replay.js";
import { getCachedWorldlineAnalysis } from "./notes-analysis-client.js";
import { selectDeductionCatalog } from "../deduction/catalog-subset.js";
import { state } from "../state.js";

// A change detector only. The cache itself uses the complete whitelisted input.
export function digest(value) {
  const json = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < json.length; i++) hash = Math.imul(hash ^ json.charCodeAt(i),16777619);
  return json.length + "-" + (hash >>> 0).toString(16);
}

// Whether the input of a recorded summary is still the same: "" when it is, "engine" when only the engine
// has come to read more of the same records, "records" when those were changed or added to.
export function inputChange(recorded, input) {
  if (recorded.input === digest(input)) return "";
  return recorded.input === digest(inputForEngine(input,recorded.engine)) ? "engine" : "records";
}

export function summarizePhase(input, analysis, view) {
  if (!analysis?.coverage?.engine || !Number.isInteger(analysis.feasibleCount)) return null;
  const catalog = selectDeductionCatalog(input,{roles:state.roles,scripts:state.scripts});
  return {view, engine:analysis.coverage.engine, rules:digest(catalog), input:digest(input),
    feasibleCount:analysis.feasibleCount, minimum:analysis.feasibleCount ? analysis.results[0].cost : null,
    approximate:Boolean(analysis.approximateCount), seatSummary:structuredClone(analysis.seatSummary)};
}

export function captureSummaries(game) {
  const summaries = {};
  for (const view of ["player","public","omniscient"]) {
    const input = buildDeductionInput(game,{at:actualPhase(game),roles:state.roles,view:view === "public" ? view : "player"});
    const cached = getCachedWorldlineAnalysis(input,[],view) ?? (view === "player" ? getCachedWorldlineAnalysis(input) : null);
    const summary = summarizePhase(input,cached,view);
    if (summary) summaries[view] = summary;
  }
  return Object.keys(summaries).length ? summaries : null;
}

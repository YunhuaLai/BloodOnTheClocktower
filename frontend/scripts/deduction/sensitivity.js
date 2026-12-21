import { SOLVER_NODE_LIMIT, SOLVER_TOTAL_NODE_LIMIT } from "./costs.js";
import { summarizeWorlds } from "./summary.js";

export function distributionChange(before, after) {
  if (!before.feasibleCount || !after.feasibleCount) {
    return { distance:null, conflict:before.feasibleCount ? "产生冲突" : after.feasibleCount ? "解除冲突" : "仍有冲突" };
  }
  const distance = Object.keys(before.seatSummary).reduce((sum,s) =>
    sum + Math.abs(before.seatSummary[s].demonShare - after.seatSummary[s].demonShare),0) / 2;
  return {distance:distance < 1e-12 ? 0 : distance};
}

// Passing observations impose no cover requirements, unless a hypothesis could contradict them
// (explain.js contradictable). Failed ones can share hypotheses, so rebuild the complete cover of
// that world from cached checks.
export function sensitivity(context, evaluated, before, evaluate, options) {
  const budget = options.sensitivityBudget ?? SOLVER_TOTAL_NODE_LIMIT;
  let used = 0;
  const rows = [];
  const { players, observations } = context;
  outer: for (const removed of observations) {
    const next = [];
    let affected = 0;
    for (const result of evaluated) {
      if (!result.failures.includes(removed) && !result.explained.contradictable.has(removed.id)) {
        next.push(result);
        continue;
      }
      if (used >= budget) break outer;
      const checked = { baseline:result.baseline,
        trueObservations:result.trueObservations.filter(item => item !== removed),
        failures:result.failures.filter(item => item !== removed) };
      const updated = evaluate(result.world,context,{nodeLimit:Math.min(SOLVER_NODE_LIMIT,budget-used)},
        {checked,explain:{}});
      const charge = Math.max(1,updated.solverNodes);
      if (used + charge > budget) {
        used = budget;
        break outer;
      }
      used += charge;
      affected++;
      next.push(updated);
    }
    const summary = summarizeWorlds(next,players,[]);
    const feasible = next.filter(r => r.feasible);
    const row = { id:removed.id, label:removed.label, affected,
      feasibleCount:feasible.length, minimum:feasible.length ? Math.min(...feasible.map(r => r.cost)) : null,
      seatSummary:summary.seatSummary, approximate:next.some(r => r.approximate),
      ...distributionChange(before,summary) };
    options.inspectRemoval?.(removed,feasible);
    rows.push(row);
    options.onProgress?.(rows.length,observations.length);
  }
  return {budget,used,total:observations.length,checked:rows.length,
    approximate:rows.some(r => r.approximate) || evaluated.some(r => r.approximate),
    rows:rows.sort((a,b) => (b.distance ?? -1) - (a.distance ?? -1))};
}

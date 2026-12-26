// Orchestrates the world ranking: enumerate worlds, check observations, explain the failures with
// the cheapest hypotheses, apply hard constraints, sort. Every number comes from costs.js.
import { bindings, permits } from "./scenario.js";
import { roleCoverage } from "./catalog-subset.js";
import { checkObservation } from "./checkers.js";
import { getClaimRoleOptions } from "./claims.js";
import { findClaimGroups } from "./constraints.js";
import { COSTS, SOLVER_CACHED_WORLDS, SOLVER_EXACT_MARGIN, SOLVER_NODE_LIMIT, SOLVER_TOTAL_NODE_LIMIT } from "./costs.js";
import { normalizeGameRecords } from "./day-records.js";
import { collectEffects } from "./effects.js";
import { buildSeatInfo, explainWorld } from "./explain.js";
import { candidateCounts } from "./partitions.js";
import { sensitivity } from "./sensitivity.js";
import { approximationMatters, summarizeWorlds } from "./summary.js";
import { extractObservations, getPlayerRole } from "./observations.js";
import { formatSeatList, generateWorlds, hasEvil, isDemon } from "./worlds.js";

// How many worlds a result shows.
const SHOWN_WORLDS = 20;

function roleShapeCost(role, seat, world) {
  if (!role) {
    return 0;
  }

  if (role.type === "demon" && !isDemon(world, seat)) {
    return COSTS.claimedDemonNotDemon;
  }

  if (role.type === "minion" && !world.minionSeatSet.has(Number(seat))) {
    return COSTS.claimedMinionNotMinion;
  }

  if ((role.type === "townsfolk" || role.type === "outsider") && hasEvil(world, seat)) {
    return COSTS.claimedGoodButEvil;
  }

  return 0;
}

function manualJudgementCost(player, world) {
  const evil = hasEvil(world, player.seat);
  if (player.alignment === "good" && evil) {
    return COSTS.manualGoodButEvil;
  }

  if (player.alignment === "evil" && !evil) {
    return COSTS.manualEvilButGood;
  }

  if (player.alignment === "suspect") {
    return evil ? COSTS.manualSuspectMatch : COSTS.manualSuspectMismatch;
  }

  return 0;
}

function pushBaselineCost(costs, cost, text) {
  if (cost === 0) {
    return;
  }

  costs.push({
    type: "baseline",
    cost,
    text,
  });
}

function baselineCosts(world, context) {
  const costs = [];

  context.seatInfo.forEach(({ player, role, seat }) => {
    const judgementCost = manualJudgementCost(player, world);
    pushBaselineCost(
      costs,
      roleShapeCost(role, seat, world),
      `${seat}号自称${role?.name || player.claim || "未填身份"}，与此局势有张力`,
    );
    pushBaselineCost(
      costs,
      judgementCost,
      `${seat}号的手动判断与此局势${judgementCost < 0 ? "吻合" : "有张力"}`,
    );
  });

  for (const rule of context.rules || []) {
    if (rule.soft && !permits(world, rule)) pushBaselineCost(costs, 6, "偏离软假设 · " + rule.label);
  }
  return costs;
}

// What does not depend on the solver: which observations hold in the world, and its own costs.
function checkWorld(world, context) {
  const held = [];
  const failures = [];
  context.observations.forEach((observation) => {
    (checkObservation(observation, world, context) ? held : failures).push(observation);
  });
  return { held, failures, baseline: baselineCosts(world, context) };
}

// checked: an earlier result for the same world, or its held / failures / baseline.
function evaluateWorld(world, context, options = {}, checked = checkWorld(world, context)) {
  const { held, failures, baseline } = checked;
  const baselineCost = baseline.reduce((sum, item) => sum + item.cost, 0);
  const explained = explainWorld(world, failures, context, {
    ...options,
    held,
    cutoff: options.cutoff === undefined ? undefined : options.cutoff - baselineCost,
  });
  const { violations } = explained;
  const cost = baselineCost + explained.cost;

  return {
    world,
    cost: Math.max(0, Math.round(cost)),
    feasible: violations.length === 0,
    violations,
    baseline,
    // Information that would hold but contradicts a chosen hypothesis (a red herring) does not.
    trueObservations: explained.contradicted.size
      ? held.filter((observation) => !explained.contradicted.has(observation.id))
      : held,
    held,
    failures,
    explained,
    solverFallback: explained.fallback,
    // The cost may be above the minimum: the node budget ran out, or the world was too far behind
    // the best one to be worth an exact search.
    approximate: explained.approximate,
    solverNodes: explained.nodes,
    // An exact pass with a cutoff below this would return this same result.
    skipBound: baselineCost + explained.bound,
  };
}

// Adds the texts of a shown world: which hypothesis explains each failure.
function describeResult(result) {
  const { held, failures, explained, skipBound, ...rest } = result;
  const { hypotheses, explanations } = explained;
  // Contradicted information needs an explanation like a failure does.
  const contradicted = held.filter((observation) => explained.contradicted.has(observation.id));
  return {
    ...rest,
    falseObservations: [...failures, ...contradicted].map((observation) => ({
      observation,
      explanation: explanations.get(observation.id),
    })),
    hypotheses,
    // Kept for older clients: the hypotheses and lies behind the failures.
    assumptions: hypotheses,
    unexplainedCount: hypotheses
      .filter((hypothesis) => hypothesis.type === "unexplained")
      .reduce((sum, hypothesis) => sum + Math.max(1, hypothesis.covers.length), 0),
  };
}

// Feasible worlds first, then by cost. Ties keep enumeration order (Array#sort is stable).
function compareResults(left, right) {
  if (left.feasible !== right.feasible) {
    return left.feasible ? -1 : 1;
  }

  return left.cost - right.cost;
}

function classifyWorld(result) {
  if (!result.feasible) {
    return "infeasible";
  }

  if (result.unexplainedCount > 0 || result.cost >= 70) {
    return "conspiracy";
  }

  // Red herrings are part of every fortune teller's game: their answers do not make a world fragile.
  const strained = result.falseObservations.filter(({ explanation }) => explanation?.type !== "red_herring");
  if (result.cost >= 28 || strained.length >= 3) {
    return "fragile";
  }

  return "stable";
}

const classificationLabels = {
  stable: "稳局势",
  fragile: "脆弱局势",
  conspiracy: "阴谋局势",
  infeasible: "有冲突的局势",
};

// A succession variant is shown as its current state (demonSeat = successor) plus who it started from.
function serializeWorld(world) {
  const serialized = {
    demonSeat: world.demonSeat,
    minionSeats: world.minionSeats,
    evilSeats: world.evilSeats,
  };
  if (world.succession) {
    serialized.initialDemonSeat = world.succession.fromSeat;
    serialized.succession = {
      fromSeat: world.succession.fromSeat,
      toSeat: world.succession.toSeat,
      phase: world.succession.phase,
      usesCurrentState: world.succession.usesCurrentState,
      // Only when set: whether the former demon is dead, let alone when, is not known (「?」).
      ...(world.succession.anyTime ? { anyTime: true } : {}),
    };
  }
  return serialized;
}

// matchScore compares worlds with the best feasible one; it is not a probability.
// An infeasible world always scores 1: it breaks a hard constraint, however cheap it is.
// tiedCount: how many other feasible worlds of `evaluated` (every world, not only the shown
// `results`) cost the same. A top score shared with dozens of worlds says little.
function addRelativeMatchScores(results, evaluated = results) {
  if (!results.length) {
    return [];
  }

  const sameCost = new Map();
  evaluated.forEach((result) => {
    if (result.feasible) {
      sameCost.set(result.cost, (sameCost.get(result.cost) || 0) + 1);
    }
  });
  const feasible = results.filter((result) => result.feasible);
  const best = Math.min(...(feasible.length ? feasible : results).map((result) => result.cost));
  return results.map(describeResult).map((result) => {
    const gap = result.cost - best;
    const matchScore = result.feasible ? Math.max(1, Math.round(96 - gap * 3.2)) : 1;
    const classification = classifyWorld(result);
    return {
      ...result,
      world: serializeWorld(result.world),
      matchScore,
      tiedCount: result.feasible ? sameCost.get(result.cost) - 1 : 0,
      classification,
      classificationLabel: classificationLabels[classification],
      evilText: formatSeatList(result.world.evilSeats),
      minionText: formatSeatList(result.world.minionSeats),
    };
  });
}

function buildContext(game, catalog, { players, seating }, observations) {
  // getPlayerRole resolves a claim against the same role pool (script, custom list or catalogue).
  const seatInfo = buildSeatInfo(players, (player) => getPlayerRole(player, game, catalog));
  return {
    catalog,
    game,
    players,
    seating,
    observations,
    seatInfo,
    claimGroups: findClaimGroups(seatInfo),
    effects: collectEffects(getClaimRoleOptions(game, catalog)),
  };
}

// The problems of the most promising worlds, which the exact pass would otherwise build again.
class ProblemCaches {
  #entries = [];

  add(index, cost, cache) {
    this.#entries.push({ index, cost, cache });
    if (this.#entries.length >= SOLVER_CACHED_WORLDS * 1.25) {
      this.#entries.sort((left, right) => left.cost - right.cost || left.index - right.index);
      this.#entries.length = SOLVER_CACHED_WORLDS;
    }
  }

  // index -> cache. The entries are handed over: deleting one from the map frees it.
  take() {
    const caches = new Map(this.#entries.map(({ index, cache }) => [index, cache]));
    this.#entries = [];
    return caches;
  }
}

/**
 * Two passes. A greedy pass gives every world an upper-bound cost. Then worlds are searched exactly
 * in order of that cost, cheapest first, while the analysis-wide node budget lasts, and only when
 * their lower bound comes within SOLVER_EXACT_MARGIN of the best feasible cost. The rest keep the
 * greedy cost (flagged approximate): too far behind, or past the budget, to change the top results.
 */
function evaluateAll(worlds, context, { totalNodeLimit = SOLVER_TOTAL_NODE_LIMIT, onProgress } = {}) {
  const kept = new ProblemCaches();
  let best = Infinity;
  const results = worlds.map((world, index) => {
    const cache = {};
    const result = evaluateWorld(world, context, { nodeLimit: 0, cache });
    if (result.feasible) {
      best = Math.min(best, result.cost);
    }
    // The best cost only falls: a world too far behind it now will not be searched.
    if (result.approximate && result.skipBound <= best + SOLVER_EXACT_MARGIN) {
      kept.add(index, result.cost, cache);
    }
    return result;
  });
  const caches = kept.take();
  const cutoff = best === Infinity ? undefined : best + SOLVER_EXACT_MARGIN;
  const greedyCost = results.map((result) => result.cost);
  const order = results.map((result, index) => index).sort((left, right) => greedyCost[left] - greedyCost[right]);
  let budget = totalNodeLimit;

  let checked = 0;
  for (const index of order) {
    if (checked++ % 128 === 0) onProgress?.(checked, order.length);
    if (budget <= 0) {
      break;
    }

    const greedy = results[index];
    if (!greedy.approximate || greedy.skipBound > cutoff) {
      // The greedy cost is the minimum, or too far behind to search. No node was spent on it.
      Object.assign(greedy, { solverFallback: false, solverNodes: 0 });
      continue;
    }

    const limits = { cutoff, nodeLimit: Math.min(SOLVER_NODE_LIMIT, budget), cache: caches.get(index) };
    caches.delete(index);
    const result = evaluateWorld(worlds[index], context, limits, greedy);
    budget -= result.solverNodes;
    results[index] = result;
  }

  return results;
}

function evaluateGame(rawGame, catalog, options) {
  // Day records and deaths in the notes page's normal form (a copy): the API fallback gets games the
  // notes page never normalized, and must read them as the notes page does.
  // validation.js also accepts a player count sent as text, which would be joined to numbers, not added.
  const game = { ...normalizeGameRecords(rawGame), playerCount: Number(rawGame.playerCount) };
  const extraction = extractObservations(game, catalog);
  const rules = game.scriptId === "s001" && game.scriptMode === "script"
    ? (options?.rules || []).filter(rule => rule.enabled !== false) : [];
  const { players, unsupported } = extraction;
  const ignored = new Set(rules.filter(r => r.kind === "ignore").map(r => r.value));
  const observations = extraction.observations.filter(item => !ignored.has(item.id));
  const context = buildContext(game, catalog, extraction, observations);
  context.rules = rules;
  const { worlds: all, setup } = generateWorlds(game, players, context.effects);
  const worlds = rules.length ? all.filter(world => rules.every(r => r.soft || permits(world,r))
    && bindings(world,context).length) : all;
  const evaluated = evaluateAll(worlds, context, options).sort(compareResults);
  // The caller's own player objects, in the same order: the normalized copies (deaths filled in)
  // are for the analysis only, so the output keeps the shape the caller sent.
  const rawPlayers = new Map(
    Array.isArray(game?.players) ? game.players.map((player, index) => [player, rawGame.players[index]]) : [],
  );
  const outputPlayers = players.map((player) => rawPlayers.get(player) ?? player);
  return { context, setup, players, outputPlayers, observations, unsupported, worlds, evaluated };
}

/**
 * Every world, sorted like analyzeWorlds and described like its results, not just the top 20.
 * For tests and offline checks only: describing thousands of worlds is too slow for a request.
 * options.totalNodeLimit overrides the analysis-wide solver budget (SOLVER_TOTAL_NODE_LIMIT).
 */
function analyzeAllWorlds(game, catalog, options = {}) {
  return addRelativeMatchScores(evaluateGame(game, catalog, options).evaluated);
}

function describeCoverage(game, catalog, evaluated) {
  const roles = getClaimRoleOptions(game, catalog);
  const counts = {};
  let feasible = 0;
  for (const { world, feasible: ok } of evaluated) {
    if (!ok) continue;
    feasible++;
    for (const seat of world.evilSeats) {
      const count = counts[seat] ??= { evil: 0, demon: 0 };
      count.evil++;
      if (Number(world.demonSeat) === Number(seat)) count.demon++;
    }
  }
  return {
    engine: "3.14", feasible, counts,
    ...(catalog?.coverage ?? roleCoverage(roles)),
  };
}

function analyzeWorlds(game, catalog, options = {}) {
  const { context, setup, players, outputPlayers, observations, unsupported, worlds, evaluated } = evaluateGame(game, catalog, options);
  const results = addRelativeMatchScores(evaluated.slice(0, SHOWN_WORLDS), evaluated);
  const summary = summarizeWorlds(evaluated, players, observations);

  return {
    setup,
    players: outputPlayers,
    observations,
    unsupported,
    worldsChecked: worlds.length,
    // Only when it matters: most games have worlds too far behind to be worth an exact cost.
    approximateCount: approximationMatters(evaluated, SHOWN_WORLDS)
      ? evaluated.filter(item => item.approximate).length : 0,
    // Local replay matches these keys after analysis. No revealed roles enter the engine.
    ...(options.report ? { audit:evaluated.map(({world,feasible,violations,failures}) => ({
      evil:world.evilSeats, demon:world.demonSeat, initial:world.initialDemonSeat ?? world.demonSeat,
      feasible, reasons:violations.map(v => v.text), failures:failures.map(o => o.id),
    })) } : {}),
    ...(options.partitions && game.scriptId === "s001" && game.scriptMode === "script"
      ? { partitions:candidateCounts(players,evaluated) } : {}),
    ...(options.sensitivity && game.scriptId === "s001" && game.scriptMode === "script"
      ? { sensitivity:sensitivity(context,evaluated,summary,evaluateWorld,options) } : {}),
    coverage: describeCoverage(game, catalog, evaluated),
    infeasibleCount: summary.infeasibleCount,
    feasibleCount: summary.feasibleCount,
    results,
    // Shares among feasible worlds weighted by explanation cost (summary.js); not probabilities.
    seatSummary: summary.seatSummary,
    signals: summary.signals,
  };
}

export {
  analyzeAllWorlds,
  analyzeWorlds,
};

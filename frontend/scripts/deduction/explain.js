// Explains a world's failed observations with the cheapest set of hypotheses (design doc 3.2, 4.2).
//
// - A failure whose source is evil in the world is a lie: one small charge per source.
// - A failure whose source is good needs a hypothesis, each allowed only when a role in the pool
//   has the matching world effect (effects.js):
//     marked        the user marked the source drunk/poisoned
//     drunk         the source is the drunk (self_malfunction; takes an outsider slot)
//     poison        a malfunction_source made the source drunk or poisoned (malfunction-sources.js: who,
//                   when and for how long; e.g. one target per night, or both neighbours at once)
//     malfunction   generic "may malfunction": a poison_drunk role without worldEffects is in the
//                   pool, or the notes hint at it
//     herring       a good target always registers as the demon to the source (red_herring)
//     misregister   a target registered as another alignment/type (misregistration)
//     rule          a global_info_rule demon makes townsfolk information false
//     unexplained   nothing applies
// - rule, herring and drunk also contradict information that holds: a Vortox world has no true
//   townsfolk information, a red herring registers every night, and the drunk is not the character
//   they claim. Choosing one means explaining those too.
// - Requirements from constraints.js (too many townsfolk claims, duplicate claims) are met with
//   drunk hypotheses; a succession variant (worlds.js) needs one demon_succession mechanism.
// - minionRole: a minion-type role used by a hypothesis (poisoner, spy, baron, scarlet woman) takes
//   one minion seat; each role takes at most one seat, each seat at most one role. One minion
//   cannot both poison and be the Baron.
// - demonRole: likewise the demon is one character: not a No Dashii and a Vortox at once.
// - goodRole: a good source is one good player, and nobody is two of them (holders.js): who claims it, or
//   else who has no known claim, or else, for an extra charge, somebody who hides it behind another claim.
// - Setup modifiers (Baron) are tried as alternatives: the cheapest feasible one wins.
//
// Seat-level hypotheses are charged once however many failures they cover; poisoning the same
// target again is cheaper than the first night. The cheapest cover is found by branch and bound
// with a per-seat lower bound and a node budget; past the budget the best cover so far (at worst
// the greedy one) is kept and flagged.
//
// The work is split across files: explain-seats.js (per-seat facts), explain-problem.js (the
// hypothesis model and its costs), malfunction-sources.js (what each drunk/poison source can do),
// explain-candidates.js (building a world's problem), explain-solver.js (the search) and
// explain-describe.js (the texts). This file picks the setup and assembles the result.
import { bindingFitsSetup, bindings } from "./scenario.js";
import { COSTS } from "./costs.js";
import { buildProblem, setupCandidates } from "./explain-candidates.js";
import { describeHypotheses, explainSeatLies, requirementReason, seatText } from "./explain-describe.js";
import { buildSeatInfo } from "./explain-seats.js";
import { solveCover } from "./explain-solver.js";
import { Malfunctions } from "./malfunction-sources.js";
import { hasEvil } from "./worlds.js";

function solveSetup(world, problem, constraints, options) {
  const solution = solveCover(problem, options);
  const chosen = new Set(solution.indexes);
  const violations = [...constraints.violations];
  problem.items.forEach((item) => {
    if (item.observation) {
      return;
    }

    const covering = item.candidates.filter((candidate) => chosen.has(candidate)).length;
    if (covering >= item.need) {
      return;
    }

    if (item.scenario) {
      violations.push({type:"scenario", seats:[], text:"强制假设与身份、醉毒名额或其他限制冲突"});
      return;
    }
    violations.push(
      item.succession
        ? {
            type: "succession",
            seats: [world.succession.toSeat],
            text: `${world.succession.toSeat}号无法继任恶魔：爪牙身份不够分配`,
          }
        : {
            type: item.requirement.type,
            seats: item.requirement.seats,
            text: `${seatText(item.requirement.seats)}：酒鬼不够解释${requirementReason(item.requirement, null)}`,
          },
    );
  });
  return { problem, solution, constraints, violations };
}

// One problem per setup worth trying. Depends only on its arguments: the same call gives the same
// setups, hypotheses and indexes again.
function buildSetups({ world, failures, held, context }) {
  const fromGood = (observation) => !hasEvil(world, observation.sourceSeat);
  const goodFailures = failures.filter(fromGood);
  const goodHeld = held.filter(fromGood);
  const malfunctions = new Malfunctions(world, context);
  const toProblem = (constraints) => ({
    constraints,
    problem: buildProblem(world, goodFailures, goodHeld, constraints, context, malfunctions),
  });

  const setups = setupCandidates(world, context).flatMap((setup) =>
    bindings(world, context)
      .filter((binding) => bindingFitsSetup(binding, setup.setupOption, context.effects))
      .map((binding) => toProblem({ ...setup, binding })),
  );
  if (setups.length) {
    return setups;
  }

  const constraints = setupCandidates(world, context)[0];
  constraints.violations.push({ type: "scenario", seats: [], text: "爪牙假设与开局配置冲突" });
  return [toProblem(constraints)];
}

const isLie = (world) => (observation) => hasEvil(world, observation.sourceSeat);

// The observations of `problem` that the hypotheses `indexes` contradict.
function contradictedItems(problem, indexes) {
  const selected = new Set(indexes);
  return problem.items.filter((item) => item.when?.every((index) => selected.has(index)));
}

const NONE = new Set();

/**
 * The result of explainWorld. An analysis keeps one for every world, thousands of them, so it holds
 * the choice made and not the problems: those are built again when the texts are asked for, which
 * happens for the shown worlds only.
 */
class Explanation {
  #input;
  #choice;
  #described = null;
  #contradictable = null;

  constructor(input, choice, fields) {
    this.#input = input;
    this.#choice = choice;
    Object.assign(this, fields);
  }

  #describe() {
    if (this.#described) {
      return this.#described;
    }

    const { world, failures, context } = this.#input;
    const { setupIndex, indexes } = this.#choice;
    const { constraints, problem } = buildSetups(this.#input)[setupIndex];
    const selected = new Set(indexes);
    const { entries, entryOf } = describeHypotheses(problem, indexes, constraints.requirements, context);
    const contradicted = new Set(contradictedItems(problem, indexes));
    problem.items.forEach((item) => {
      if (item.observation && (item.when === undefined || contradicted.has(item))) {
        const covering = item.candidates.find((candidate) => selected.has(candidate));
        const { covers } = entries.get(entryOf.get(covering));
        if (!covers.includes(item.observation.id)) {
          covers.push(item.observation.id);
        }
      }
    });

    const hypotheses = [...explainSeatLies(failures.filter(isLie(world))), ...entries.values()];
    const explanations = new Map();
    hypotheses.forEach((hypothesis) => {
      hypothesis.covers.forEach((observationId, index) => {
        explanations.set(observationId, {
          type: hypothesis.type,
          cost: index === 0 ? hypothesis.cost : 0,
          text: index === 0 ? hypothesis.text : `${hypothesis.text}（同一假设，已计入）`,
          hypothesisId: hypothesis.id,
        });
      });
    });
    this.#described = { hypotheses, explanations };
    return this.#described;
  }

  get hypotheses() {
    return this.#describe().hypotheses;
  }

  get explanations() {
    return this.#describe().explanations;
  }

  get contradictable() {
    this.#contradictable ??= new Set(
      buildSetups(this.#input).flatMap(({ problem }) =>
        problem.items.filter((item) => item.when !== undefined).map((item) => item.observation.id),
      ),
    );
    return this.#contradictable;
  }
}

/**
 * Explains a world's failed observations under the cheapest feasible setup.
 * @param world - a world from worlds.js
 * @param failures - observations checkers.js judged false in this world
 * @param context - analysis context: game, seatInfo, claimGroups, effects
 * @param options - { held, cutoff, nodeLimit, cache }. held: the observations judged true in
 *   this world, which a chosen hypothesis may contradict. cutoff: when even the lower bound on the
 *   explanation cost exceeds it, the greedy cover is returned without searching (approximate).
 *   cache: an object the caller keeps between calls for the same world and failures; it holds the
 *   problems, tens of kilobytes each.
 * @returns {{ cost, hypotheses, explanations: Map, contradicted: Set, contradictable: Set, violations, fallback, approximate, nodes, bound }}
 *   hypotheses and explanations are built on first access.
 *   hypotheses: [{ id, type, cost, text, covers: [observationId], seat?, nights? }]
 *   explanations: observation id -> { type, cost, text, hypothesisId }; a hypothesis's cost is
 *   attributed to the first failure it covers, the others show 0. Besides the failures it has the
 *   contradicted observations.
 *   contradicted: ids of the observations that the chosen hypotheses contradict. A held one among
 *   them does not hold after all.
 *   contradictable: ids of those that some hypothesis could contradict; the other held ones do not
 *   affect the cost.
 *   violations: hard constraints the world breaks (empty when feasible).
 *   bound: any cutoff below it returns the greedy cover (solveCover).
 */
function explainWorld(world, failures, context, options = {}) {
  const input = { world, failures, held: options.held || [], context };
  const lieCost = new Set(failures.filter(isLie(world)).map((item) => Number(item.sourceSeat))).size * COSTS.evilFalseInfo;
  const cutoff = options.cutoff === undefined ? Infinity : options.cutoff - lieCost;

  let chosen = null;
  const attempts = [];
  const cache = options.cache || {};
  cache.setups ??= buildSetups(input);
  cache.setups.forEach(({ constraints, problem }, setupIndex) => {
    // Costs are whole numbers, and a later setup only wins by being cheaper than a feasible one.
    const limit = chosen && !chosen.violations.length ? Math.min(cutoff, chosen.solution.cost - 1) : cutoff;
    const attempt = { ...solveSetup(world, problem, constraints, { ...options, cutoff: limit }), setupIndex };
    attempts.push(attempt);
    // Feasible beats infeasible; then the cheaper one; ties keep the standard setup.
    const rank = (item) => [item.violations.length ? 1 : 0, item.solution.cost];
    const [infeasible, cost] = rank(attempt);
    if (!chosen || infeasible < rank(chosen)[0] || (infeasible === rank(chosen)[0] && cost < rank(chosen)[1])) {
      chosen = attempt;
    }
  });

  const { problem, solution, setupIndex, violations } = chosen;
  // Whether searching a setup to the end could still change the choice.
  const isOpen = ({ solution: { approximate, bound }, constraints, setupIndex: index }) =>
    approximate &&
    (violations.length > 0 ||
      (!constraints.violations.length && (bound < solution.cost || (bound === solution.cost && index < setupIndex))));
  const contradicted = contradictedItems(problem, solution.indexes);
  return new Explanation(input, { setupIndex, indexes: solution.indexes }, {
    cost: lieCost + solution.cost,
    contradicted: contradicted.length ? new Set(contradicted.map((item) => item.observation.id)) : NONE,
    violations,
    fallback: solution.fallback,
    approximate: attempts.some(isOpen),
    nodes: attempts.reduce((sum, attempt) => sum + attempt.solution.nodes, 0),
    bound: lieCost + Math.min(...attempts.map((attempt) => attempt.solution.bound)),
  });
}

export {
  buildSeatInfo,
  explainWorld,
};

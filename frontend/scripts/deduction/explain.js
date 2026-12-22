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
// - hiddenRole: a good source nobody good claims must be a good player whose claim is unknown.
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
import { hasEvil } from "./worlds.js";

// Ids of the held observations that some hypothesis of the problem could contradict.
function contradictableIn(problem) {
  return problem.items.filter((item) => item.when !== undefined).map((item) => item.observation.id);
}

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

/**
 * Explains a world's failed observations under the cheapest feasible setup.
 * @param world - a world from worlds.js
 * @param failures - observations checkers.js judged false in this world
 * @param context - analysis context: game, seatInfo, claimGroups, effects
 * @param options - { held, cutoff, nodeLimit, cache }. held: the observations judged true in this
 *   world, which a chosen hypothesis may contradict. cutoff: when even the lower bound on the
 *   explanation cost exceeds it, the greedy cover is returned without searching (approximate).
 *   cache: an object kept between calls for the same world and failures.
 * @returns {{ cost, hypotheses, explanations: Map, contradicted: Set, contradictable: Set, violations, fallback, approximate, nodes }}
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
 */
function explainWorld(world, failures, context, options = {}) {
  // The problems depend only on the world and its failures: a caller that explains the same world
  // twice (scorer.js: greedy pass, then exact pass) passes the same options.cache to build them once.
  let prepared = options.cache?.prepared;
  if (!prepared) {
    const fromGood = (observation) => !hasEvil(world, observation.sourceSeat);
    const goodFailures = failures.filter(fromGood);
    const held = (options.held || []).filter(fromGood);
    const malfunctions = new Map();
    prepared = {
      contradictable: new Set(),
      lies: failures.filter((observation) => hasEvil(world, observation.sourceSeat)),
      setups: setupCandidates(world, context).flatMap(setup =>
        bindings(world, context)
          .filter(binding => bindingFitsSetup(binding, setup.setupOption, context.effects))
          .map(binding => ({ ...setup, binding }))).map((constraints) => ({
        constraints,
        problem: buildProblem(world, goodFailures, held, constraints, context, malfunctions),
      })),
    };
    if (!prepared.setups.length) {
      const constraints = setupCandidates(world, context)[0];
      constraints.violations.push({type:"scenario", seats:[], text:"爪牙假设与开局配置冲突"});
      prepared.setups.push({constraints, problem:buildProblem(world, goodFailures, held, constraints, context)});
    }
    if (options.cache) {
      options.cache.prepared = prepared;
    }
  }

  const lies = explainSeatLies(prepared.lies);
  const cutoff = options.cutoff === undefined ? Infinity : options.cutoff - lies.length * COSTS.evilFalseInfo;

  let chosen = null;
  let nodes = 0;
  prepared.setups.forEach(({ constraints, problem }) => {
    // A later setup only wins by being cheaper than a feasible one.
    const limit = chosen && !chosen.violations.length ? Math.min(cutoff, chosen.solution.cost) : cutoff;
    const attempt = solveSetup(world, problem, constraints, { ...options, cutoff: limit });
    nodes += attempt.solution.nodes;
    // Feasible beats infeasible; then the cheaper one; ties keep the standard setup.
    const rank = (item) => [item.violations.length ? 1 : 0, item.solution.cost];
    const [infeasible, cost] = rank(attempt);
    if (!chosen || infeasible < rank(chosen)[0] || (infeasible === rank(chosen)[0] && cost < rank(chosen)[1])) {
      chosen = attempt;
    }
  });

  // Once some setup is feasible, forget those that cannot beat it whatever a later pass finds: for all
  // worlds together they take a lot of memory. A tie goes to the earlier setup.
  if (!chosen.violations.length) {
    const winner = prepared.setups.findIndex((setup) => setup.problem === chosen.problem);
    prepared.setups = prepared.setups.filter(({ constraints, problem }, index) => {
      const lead = chosen.solution.cost - problem.greedy.rootCost;
      if (index === winner || (!constraints.violations.length && (lead > 0 || (lead === 0 && index < winner)))) {
        return true;
      }

      contradictableIn(problem).forEach((id) => prepared.contradictable.add(id));
      return false;
    });
  }

  const { problem, solution } = chosen;
  const selected = new Set(solution.indexes);
  const binds = (item) => item.when === undefined || item.when.every((index) => selected.has(index));
  let described = null;
  // Building the texts costs more than the search for most worlds; only shown worlds need them.
  const describe = () => {
    if (described) {
      return described;
    }

    const { entries, entryOf } = describeHypotheses(problem, solution.indexes, chosen.constraints.requirements, context);
    problem.items.forEach((item) => {
      if (item.observation && binds(item)) {
        const covering = item.candidates.find((candidate) => selected.has(candidate));
        const { covers } = entries.get(entryOf.get(covering));
        if (!covers.includes(item.observation.id)) {
          covers.push(item.observation.id);
        }
      }
    });

    const hypotheses = [...lies, ...entries.values()];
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
    described = { hypotheses, explanations };
    return described;
  };

  return {
    cost: lies.length * COSTS.evilFalseInfo + solution.cost,
    get hypotheses() {
      return describe().hypotheses;
    },
    get explanations() {
      return describe().explanations;
    },
    contradicted: new Set(
      problem.items.filter((item) => item.when !== undefined && binds(item)).map((item) => item.observation.id),
    ),
    get contradictable() {
      return new Set([
        ...prepared.contradictable,
        ...prepared.setups.flatMap((setup) => contradictableIn(setup.problem)),
      ]);
    },
    violations: chosen.violations,
    fallback: solution.fallback,
    approximate: solution.approximate,
    nodes,
  };
}

export {
  buildSeatInfo,
  explainWorld,
};

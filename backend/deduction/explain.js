// Explains a world's failed observations with the cheapest set of hypotheses (design doc 3.2, 4.2).
//
// - A failure whose source is evil in the world is a lie: one small charge per source.
// - A failure whose source is good needs a hypothesis: the source is marked drunk/poisoned, is the
//   drunk, was poisoned that night, may malfunction (notes hint at it), or the demon's claimed
//   role makes it false (Vortox / 门之钥, still judged by name until role data says so). Each
//   seat-level hypothesis is charged once however many failures it covers; poisoning the same
//   target on later nights is cheaper than the first night.
// - Requirements from constraints.js (duplicate claims) must also be met, with drunk hypotheses.
//
// Every hypothesis belongs to one source seat, so the cost of covering a seat's failures is at
// least the dearest of their cheapest single options; that per-seat bound prunes a branch-and-bound
// search. The search has a node budget; past it the best cover found so far (at worst the greedy
// one) is kept and the result says so.
const { normalizeMatchText } = require("./claims");
const { COSTS, SOLVER_NODE_LIMIT } = require("./costs");
const { hasEvil } = require("./worlds");

const poisonKeywords = ["醉", "毒", "错误信息", "中毒", "酒鬼", "失去能力"];

// One Drunk token per game until the role data says how many self-malfunction roles a script has.
const MAX_DRUNKS = 1;

function isMarkedMalfunction(player) {
  return player?.condition === "poisoned" || player?.condition === "drunk";
}

function hasPoisonHint(player) {
  const text = normalizeMatchText(
    [player?.claim, player?.extraInfo, player?.notes].filter(Boolean).join(" "),
  );
  return poisonKeywords.some((keyword) => text.includes(keyword));
}

/**
 * Per-seat facts the solver needs, computed once per analysis:
 * Map seat -> { seat, player, role, marked, sober, canBeDrunk, hinted }.
 * A seat can be the drunk when it claims a townsfolk (a drunk is told a townsfolk) and the user has
 * not marked it sober. A seat whose notes mention drunkenness/poison may malfunction (hinted).
 */
function buildSeatInfo(players, roleOf) {
  const seatInfo = new Map();
  players.forEach((player) => {
    const seat = Number(player.seat);
    const role = roleOf(player);
    const sober = player?.condition === "sober";
    seatInfo.set(seat, {
      seat,
      player,
      role,
      marked: isMarkedMalfunction(player),
      sober,
      canBeDrunk: !sober && role?.type === "townsfolk",
      hinted: !sober && hasPoisonHint(player),
    });
  });
  return seatInfo;
}

/**
 * Roles in the role pool (the script's roles, or every role when the script is unknown) that can
 * make another player drunk/poisoned. Until roles carry worldEffects this is the coarse
 * abilityData.deduction.effectType: poison_drunk. Treated as one source: one target per night.
 */
function findMalfunctionSources(rolePool) {
  return (rolePool || []).filter((role) => role?.abilityData?.deduction?.effectType === "poison_drunk");
}

// A poison source can act in this world: a minion source needs a minion seat.
function canPoison(world, context) {
  return (context.malfunctionSources || []).some(
    (role) => role.type !== "minion" || world.minionSeats.length > 0,
  );
}

// Poisoning lasts from night N to day N; information from day N or night N shares night N.
// Unphased (v2) rows have no night: each row of each source is its own slot.
function nightSlot(observation) {
  const number = Number(observation.phase?.number);
  if (observation.phase && Number.isFinite(number)) {
    return { key: `n${number}`, label: `第${number}夜` };
  }

  return {
    key: `r${observation.sourceSeat}:${observation.rowIndex}`,
    label: `第${observation.rowIndex}条记录时`,
  };
}

function demonRoleName(world, context) {
  const info = context.seatInfo.get(Number(world.demonSeat));
  return info?.role?.name || info?.player?.claim || "";
}

// Hypotheses that cover every failure of their seat at once.
const seatWideKinds = new Set(["marked", "drunk", "malfunction"]);

const fixedCosts = {
  marked: COSTS.markedMalfunction,
  drunk: COSTS.drunk,
  malfunction: COSTS.hintedMalfunction,
  vortox: COSTS.vortoxFalseInfo,
  gatekey: COSTS.gatekeyCorrectInfo,
  unexplained: COSTS.unexplained,
};

/**
 * Hypothesis catalogue for one world. Hypotheses are indexed; items list candidate indexes.
 * Each hypothesis: { id, kind, seat, slot?, items: [itemIndex] }.
 */
class Problem {
  constructor() {
    this.hypotheses = [];
    this.indexById = new Map();
    this.items = [];
  }

  hypothesis(descriptor) {
    let index = this.indexById.get(descriptor.id);
    if (index === undefined) {
      index = this.hypotheses.length;
      this.hypotheses.push({ ...descriptor, items: [] });
      this.indexById.set(descriptor.id, index);
    }
    return index;
  }

  addItem(item) {
    const index = this.items.length;
    this.items.push(item);
    item.candidates.forEach((candidate) => this.hypotheses[candidate].items.push(index));
    return index;
  }
}

/**
 * Incremental solver state: chosen hypotheses, running cost, and the rules that make a set
 * invalid (one poison target per night, at most MAX_DRUNKS drunks).
 */
class State {
  constructor(problem, maxDrunks) {
    this.problem = problem;
    this.maxDrunks = maxDrunks;
    this.chosen = new Uint8Array(problem.hypotheses.length);
    this.covered = new Int32Array(problem.items.length);
    this.cost = 0;
    this.drunks = 0;
    this.targetByNight = new Map();
    this.nightsByTarget = new Map();
  }

  // Extra cost of adding hypothesis `index`; Infinity when it breaks a rule.
  marginal(index) {
    if (this.chosen[index]) {
      return 0;
    }

    const hypothesis = this.problem.hypotheses[index];
    if (hypothesis.kind === "drunk" && this.drunks >= this.maxDrunks) {
      return Infinity;
    }

    if (hypothesis.kind !== "poison") {
      return fixedCosts[hypothesis.kind];
    }

    if (this.targetByNight.has(hypothesis.slot.key)) {
      return Infinity;
    }

    return this.nightsByTarget.get(hypothesis.seat) ? COSTS.poisonRepeatNight : COSTS.poisonFirstNight;
  }

  add(index, marginal) {
    const hypothesis = this.problem.hypotheses[index];
    this.chosen[index] = 1;
    this.cost += marginal;
    hypothesis.items.forEach((item) => {
      this.covered[item] += 1;
    });
    if (hypothesis.kind === "drunk") {
      this.drunks += 1;
    } else if (hypothesis.kind === "poison") {
      this.targetByNight.set(hypothesis.slot.key, hypothesis.seat);
      this.nightsByTarget.set(hypothesis.seat, (this.nightsByTarget.get(hypothesis.seat) || 0) + 1);
    }
  }

  remove(index, marginal) {
    const hypothesis = this.problem.hypotheses[index];
    this.chosen[index] = 0;
    this.cost -= marginal;
    hypothesis.items.forEach((item) => {
      this.covered[item] -= 1;
    });
    if (hypothesis.kind === "drunk") {
      this.drunks -= 1;
    } else if (hypothesis.kind === "poison") {
      this.targetByNight.delete(hypothesis.slot.key);
      this.nightsByTarget.set(hypothesis.seat, this.nightsByTarget.get(hypothesis.seat) - 1);
    }
  }

  isCovered(itemIndex) {
    return this.covered[itemIndex] >= this.problem.items[itemIndex].need;
  }

  chosenIndexes() {
    const indexes = [];
    this.chosen.forEach((flag, index) => {
      if (flag) {
        indexes.push(index);
      }
    });
    return indexes;
  }

  // Lower bound on the cost still needed. Every hypothesis belongs to one source seat, so the
  // bounds of the seats add up. For one seat: either a seat-wide hypothesis (marked, drunk,
  // malfunction) covers all its open failures, or each failure is covered on its own, by poison
  // (at least COSTS.poisonRepeatNight a night) or a per-failure hypothesis. Requirements add nothing.
  lowerBound() {
    const seats = new Map();
    this.problem.items.forEach((item, itemIndex) => {
      if (item.seat === null || this.isCovered(itemIndex)) {
        return;
      }

      const seat = seats.get(item.seat) || { seatWide: Infinity, separate: 0, dearest: 0, slots: new Set() };
      let single = Infinity;
      let cheapestEach = Infinity;
      let poisonSlot = null;
      item.candidates.forEach((candidate) => {
        const marginal = this.marginal(candidate);
        const hypothesis = this.problem.hypotheses[candidate];
        if (seatWideKinds.has(hypothesis.kind)) {
          seat.seatWide = Math.min(seat.seatWide, marginal);
        } else if (hypothesis.kind === "poison" && marginal !== Infinity) {
          // Failures of one seat on one night share a poisoning: count the night once.
          single = Math.min(single, marginal);
          cheapestEach = Math.min(cheapestEach, seat.slots.has(hypothesis.slot.key) ? 0 : COSTS.poisonRepeatNight);
          poisonSlot = hypothesis.slot.key;
        } else {
          single = Math.min(single, marginal);
          cheapestEach = Math.min(cheapestEach, marginal);
        }
      });
      if (poisonSlot) {
        seat.slots.add(poisonSlot);
      }
      seat.separate += cheapestEach;
      seat.dearest = Math.max(seat.dearest, single);
      seats.set(item.seat, seat);
    });

    let bound = 0;
    seats.forEach((seat) => {
      bound += Math.min(seat.seatWide, Math.max(seat.separate, seat.dearest));
    });
    return bound;
  }
}

function greedyCover(problem, order, maxDrunks) {
  const state = new State(problem, maxDrunks);
  order.forEach((itemIndex) => {
    const item = problem.items[itemIndex];
    while (!state.isCovered(itemIndex)) {
      let best = -1;
      let bestCost = Infinity;
      item.candidates.forEach((candidate) => {
        const cost = state.chosen[candidate] ? Infinity : state.marginal(candidate);
        if (cost < bestCost) {
          best = candidate;
          bestCost = cost;
        }
      });

      if (best < 0) {
        // A requirement that cannot be met (no drunk left); the caller reports it.
        break;
      }
      state.add(best, bestCost);
    }
  });
  return { indexes: state.chosenIndexes(), cost: state.cost, complete: order.every((index) => state.isCovered(index)) };
}

/**
 * Cheapest set of hypotheses covering every item.
 * Returns { indexes, cost, complete, fallback, nodes }. complete is false when some requirement
 * cannot be met; fallback is true when the node budget ran out.
 */
function solveCover(problem, { nodeLimit = SOLVER_NODE_LIMIT, maxDrunks = MAX_DRUNKS, cutoff = Infinity } = {}) {
  // Most constrained items first: fewer branches near the root.
  const order = problem.items
    .map((item, index) => index)
    .sort((left, right) => problem.items[left].candidates.length - problem.items[right].candidates.length);
  const greedy = greedyCover(problem, order, maxDrunks);
  let best = greedy.complete ? { indexes: greedy.indexes, cost: greedy.cost } : null;
  let nodes = 0;
  let aborted = false;
  const state = new State(problem, maxDrunks);

  // No cover can cost less than the root bound: past the cutoff, the greedy cover is good enough.
  if (greedy.complete && state.lowerBound() > cutoff) {
    return { indexes: greedy.indexes, cost: greedy.cost, complete: true, fallback: false, approximate: true, nodes };
  }

  const visit = () => {
    nodes += 1;
    if (nodes > nodeLimit) {
      aborted = true;
      return;
    }

    const itemIndex = order.find((index) => !state.isCovered(index));
    if (itemIndex === undefined) {
      if (!best || state.cost < best.cost) {
        best = { indexes: state.chosenIndexes(), cost: state.cost };
      }
      return;
    }

    for (const candidate of problem.items[itemIndex].candidates) {
      if (state.chosen[candidate]) {
        continue;
      }

      const marginal = state.marginal(candidate);
      if (marginal === Infinity) {
        continue;
      }

      state.add(candidate, marginal);
      // Costs never go down as hypotheses are added, so the bound only grows along a branch.
      if (!best || state.cost + state.lowerBound() < best.cost) {
        visit();
      }
      state.remove(candidate, marginal);
      if (aborted) {
        return;
      }
    }
  };

  if (problem.items.length) {
    visit();
  }

  const result = best || greedy;
  return {
    indexes: result.indexes,
    cost: result.cost,
    complete: Boolean(best),
    fallback: aborted,
    approximate: aborted,
    nodes,
  };
}

function seatText(seats) {
  return seats.map((seat) => `${seat}号`).join("、");
}

function poisonCost(nights) {
  return COSTS.poisonFirstNight + COSTS.poisonRepeatNight * (nights - 1);
}

// Groups the chosen hypotheses into the entries shown to the user (poisonings grouped by target).
function describeHypotheses(problem, indexes, requirements) {
  const entries = new Map();
  const entryOf = new Map();

  indexes.forEach((index) => {
    const hypothesis = problem.hypotheses[index];
    const entryId = hypothesis.kind === "poison" ? `poisoned:${hypothesis.seat}` : hypothesis.id;
    entryOf.set(index, entryId);
    const existing = entries.get(entryId);
    if (existing) {
      existing.nights.push(hypothesis.slot.label);
      existing.cost = poisonCost(existing.nights.length);
      existing.text = `假设${hypothesis.seat}号在${existing.nights.join("、")}中毒`;
      return;
    }

    let entry;
    if (hypothesis.kind === "marked") {
      entry = { type: "marked_poison", seat: hypothesis.seat, text: `${hypothesis.seat}号已标记醉/毒，信息可以失真` };
    } else if (hypothesis.kind === "drunk") {
      const duplicateText = requirements
        .filter((requirement) => requirement.eligible.includes(hypothesis.seat))
        .map(
          (requirement) =>
            `，并解释与${seatText(requirement.seats.filter((seat) => seat !== hypothesis.seat))}重复声明${requirement.role.name}`,
        )
        .join("");
      entry = {
        type: "drunk",
        seat: hypothesis.seat,
        text: `假设${hypothesis.seat}号是酒鬼，信息全程不可靠${duplicateText}`,
      };
    } else if (hypothesis.kind === "malfunction") {
      entry = { type: "possible_poison", seat: hypothesis.seat, text: `需要假设${hypothesis.seat}号当时醉/毒或失能` };
    } else if (hypothesis.kind === "poison") {
      entry = {
        type: "poisoned",
        seat: hypothesis.seat,
        nights: [hypothesis.slot.label],
        text: `假设${hypothesis.seat}号在${hypothesis.slot.label}中毒`,
      };
    } else if (hypothesis.kind === "vortox") {
      entry = { type: "global_false_info", text: `若${hypothesis.demonSeat}号是涡流，镇民信息应为错误` };
    } else if (hypothesis.kind === "gatekey") {
      entry = {
        type: "global_correct_info",
        text: `若${hypothesis.demonSeat}号是门之钥，需要额外解释为什么这条镇民信息仍错`,
      };
    } else {
      entry = { type: "unexplained", text: "暂时没有找到醉/毒、失能或邪恶假报解释" };
    }

    entries.set(entryId, {
      id: entryId,
      ...entry,
      cost: hypothesis.kind === "poison" ? poisonCost(1) : fixedCosts[hypothesis.kind],
      covers: [],
    });
  });

  return { entries, entryOf };
}

function explainSeatLies(failures) {
  const bySeat = new Map();
  failures.forEach((observation) => {
    const seat = Number(observation.sourceSeat);
    const entry = bySeat.get(seat) || {
      id: `evil_lie:${seat}`,
      type: "evil_lie",
      seat,
      cost: COSTS.evilFalseInfo,
      text: `${seat}号在此局势中是邪恶方，可解释为假报信息`,
      covers: [],
    };
    entry.covers.push(observation.id);
    bySeat.set(seat, entry);
  });
  return [...bySeat.values()];
}

function buildProblem(world, goodFailures, requirements, context) {
  const problem = new Problem();
  const demonName = demonRoleName(world, context);
  const poisonPossible = canPoison(world, context);

  goodFailures.forEach((observation) => {
    const seat = Number(observation.sourceSeat);
    const info = context.seatInfo.get(seat);
    const candidates = [];

    if (info?.marked) {
      candidates.push(problem.hypothesis({ id: `marked:${seat}`, kind: "marked", seat }));
    }

    if (!info?.sober) {
      if (info?.canBeDrunk) {
        candidates.push(problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat }));
      }

      if (info?.hinted) {
        candidates.push(problem.hypothesis({ id: `malfunction:${seat}`, kind: "malfunction", seat }));
      }

      if (poisonPossible) {
        const slot = nightSlot(observation);
        candidates.push(problem.hypothesis({ id: `poison:${seat}:${slot.key}`, kind: "poison", seat, slot }));
      }
    }

    // Same as before stage 2: judged by the demon seat's claimed name, charged per failure.
    if (info?.role?.type === "townsfolk") {
      if (demonName.includes("涡流")) {
        candidates.push(
          problem.hypothesis({ id: `vortox:${observation.id}`, kind: "vortox", seat, demonSeat: world.demonSeat }),
        );
      }

      if (demonName.includes("门之钥")) {
        candidates.push(
          problem.hypothesis({ id: `gatekey:${observation.id}`, kind: "gatekey", seat, demonSeat: world.demonSeat }),
        );
      }
    }

    candidates.push(problem.hypothesis({ id: `unexplained:${observation.id}`, kind: "unexplained", seat }));
    problem.addItem({ observation, seat, need: 1, candidates });
  });

  requirements.forEach((requirement) => {
    problem.addItem({
      requirement,
      seat: null,
      need: requirement.need,
      candidates: requirement.eligible.map((seat) =>
        problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat }),
      ),
    });
  });

  return problem;
}

/**
 * Explains a world's failed observations.
 * @param world - a world from worlds.js
 * @param failures - observations checkers.js judged false in this world
 * @param requirements - from constraints.js checkHardConstraints
 * @param context - analysis context with seatInfo and malfunctionSources
 * @param options - { cutoff, nodeLimit, maxDrunks }. cutoff: when even the lower bound on the
 *   explanation cost exceeds it, the greedy cover is returned without searching (approximate).
 * @returns {{ cost, hypotheses, explanations: Map, violations, fallback, approximate, nodes }}
 *   fallback: the node budget ran out; approximate: the cost may be above the minimum (fallback or
 *   cutoff).
 *   hypotheses: [{ id, type, cost, text, covers: [observationId], seat?, nights? }]
 *   explanations: observation id -> { type, cost, text, hypothesisId }; a hypothesis's cost is
 *   attributed to the first failure it covers, the others show 0.
 *   violations: requirements the solver could not meet (too few drunks to go round).
 */
function explainWorld(world, failures, requirements, context, options = {}) {
  const lies = explainSeatLies(failures.filter((observation) => hasEvil(world, observation.sourceSeat)));
  const goodFailures = failures.filter((observation) => !hasEvil(world, observation.sourceSeat));
  const problem = buildProblem(world, goodFailures, requirements, context);
  const cutoff = options.cutoff === undefined ? Infinity : options.cutoff - lies.length * COSTS.evilFalseInfo;
  const solution = solveCover(problem, { ...options, cutoff });
  const chosen = new Set(solution.indexes);
  const { entries, entryOf } = describeHypotheses(problem, solution.indexes, requirements);

  const violations = [];
  problem.items.forEach((item) => {
    const covering = item.candidates.filter((candidate) => chosen.has(candidate));
    if (item.observation) {
      entries.get(entryOf.get(covering[0])).covers.push(item.observation.id);
    } else if (covering.length < item.need) {
      violations.push({
        type: "duplicate_claim",
        seats: item.requirement.seats,
        text: `${seatText(item.requirement.seats)}都报${item.requirement.role.name}且都为好人，酒鬼不够解释所有重复声明`,
      });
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

  return {
    cost: hypotheses.reduce((sum, hypothesis) => sum + hypothesis.cost, 0),
    hypotheses,
    explanations,
    violations,
    fallback: solution.fallback,
    approximate: solution.approximate,
    nodes: solution.nodes,
  };
}

module.exports = {
  MAX_DRUNKS,
  buildSeatInfo,
  explainWorld,
  findMalfunctionSources,
};

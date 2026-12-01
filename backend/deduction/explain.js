// Explains a world's failed observations with the cheapest set of hypotheses (design doc 3.2, 4.2).
//
// - A failure whose source is evil in the world is a lie: one small charge per source.
// - A failure whose source is good needs a hypothesis: the source is marked drunk/poisoned, is the
//   drunk, was poisoned that night, or a global rule (Vortox) makes it false. Each hypothesis is
//   charged once however many failures it covers; poisoning the same target on later nights is
//   cheaper than the first night.
// - Requirements from constraints.js (duplicate claims) must also be met, with drunk hypotheses.
// The cheapest cover is found by branch and bound with a node budget; past the budget the best
// cover found so far (at worst the greedy one) is kept and the result says so.
const { normalizeMatchText } = require("./claims");
const { COSTS, SOLVER_NODE_LIMIT } = require("./costs");
const { hasEvil } = require("./worlds");

const poisonKeywords = ["醉", "毒", "错误信息", "中毒", "酒鬼", "失去能力"];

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
 * Map seat -> { seat, player, role, marked, sober, canBeDrunk }.
 * A seat can be the drunk when it claims a townsfolk (a drunk is told a townsfolk) or its notes
 * mention drunkenness/poison, and the user has not marked it sober.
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
      canBeDrunk: !sober && (role?.type === "townsfolk" || hasPoisonHint(player)),
    });
  });
  return seatInfo;
}

/**
 * Roles in the role pool (the script's roles, or every role when the script is unknown) that can
 * make another player drunk/poisoned. Until roles carry worldEffects this is the coarse
 * abilityData.deduction.effectType: poison_drunk.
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
// Unphased (v2) rows have no night: each row is its own slot.
function nightSlot(observation) {
  const number = Number(observation.phase?.number);
  if (observation.phase && Number.isFinite(number)) {
    return { key: `n${number}`, label: `第${number}夜` };
  }

  return { key: `r${observation.rowIndex}`, label: `第${observation.rowIndex}条记录时` };
}

function demonRoleName(world, context) {
  const info = context.seatInfo.get(Number(world.demonSeat));
  return info?.role?.name || info?.player?.claim || "";
}

// Registers a hypothesis descriptor and returns its id.
function register(registry, descriptor) {
  if (!registry.has(descriptor.id)) {
    registry.set(descriptor.id, descriptor);
  }
  return descriptor.id;
}

function candidatesFor(observation, world, context, registry, rules) {
  const seat = Number(observation.sourceSeat);
  const info = context.seatInfo.get(seat);
  const candidates = [];

  if (info?.marked) {
    candidates.push(register(registry, { id: `marked:${seat}`, kind: "marked", seat }));
  }

  if (!info?.sober) {
    if (info?.canBeDrunk) {
      candidates.push(register(registry, { id: `drunk:${seat}`, kind: "drunk", seat }));
    }

    if (rules.canPoison) {
      const slot = nightSlot(observation);
      candidates.push(
        register(registry, { id: `poison:${seat}:${slot.key}`, kind: "poison", seat, slot }),
      );
    }
  }

  const sourceIsTownsfolk = info?.role?.type === "townsfolk";
  if (rules.vortox && sourceIsTownsfolk) {
    candidates.push(register(registry, { id: "rule:vortox", kind: "vortox", demonSeat: world.demonSeat }));
  }

  if (rules.gatekey && sourceIsTownsfolk) {
    candidates.push(
      register(registry, { id: `gatekey:${observation.id}`, kind: "gatekey", demonSeat: world.demonSeat }),
    );
  }

  candidates.push(register(registry, { id: `unexplained:${observation.id}`, kind: "unexplained" }));
  return candidates;
}

const fixedCosts = {
  marked: COSTS.markedMalfunction,
  drunk: COSTS.drunk,
  vortox: COSTS.globalInfoRule,
  gatekey: COSTS.gatekeyCorrectInfo,
  unexplained: COSTS.unexplained,
};

/**
 * Cost of a hypothesis set; Infinity when it breaks a rule (one poison target per night).
 * Poisoning: COSTS.poisonFirstNight for each target, COSTS.poisonRepeatNight for each further night.
 */
function hypothesisSetCost(ids, registry) {
  let cost = 0;
  const targetByNight = new Map();
  const nightsByTarget = new Map();

  for (const id of ids) {
    const hypothesis = registry.get(id);
    if (hypothesis.kind !== "poison") {
      cost += fixedCosts[hypothesis.kind];
      continue;
    }

    const target = targetByNight.get(hypothesis.slot.key);
    if (target !== undefined && target !== hypothesis.seat) {
      return Infinity;
    }

    targetByNight.set(hypothesis.slot.key, hypothesis.seat);
    nightsByTarget.set(hypothesis.seat, (nightsByTarget.get(hypothesis.seat) || 0) + 1);
  }

  nightsByTarget.forEach((nights) => {
    cost += COSTS.poisonFirstNight + COSTS.poisonRepeatNight * (nights - 1);
  });
  return cost;
}

function observationItem(observation, candidates) {
  return {
    id: observation.id,
    candidates,
    covered: (ids) => candidates.some((id) => ids.has(id)),
  };
}

function requirementItem(requirement, registry) {
  const candidates = requirement.eligible.map((seat) =>
    register(registry, { id: `drunk:${seat}`, kind: "drunk", seat }),
  );
  return {
    id: requirement.id,
    requirement,
    candidates,
    covered: (ids) => candidates.filter((id) => ids.has(id)).length >= requirement.need,
  };
}

function greedyCover(items, registry) {
  const ids = new Set();
  items.forEach((item) => {
    while (!item.covered(ids)) {
      let best = null;
      let bestCost = Infinity;
      item.candidates.forEach((id) => {
        if (ids.has(id)) {
          return;
        }

        ids.add(id);
        const cost = hypothesisSetCost(ids, registry);
        ids.delete(id);
        if (cost < bestCost) {
          best = id;
          bestCost = cost;
        }
      });

      if (best === null) {
        // Only reachable for a requirement whose candidates all clash; give up on it.
        break;
      }
      ids.add(best);
    }
  });
  return ids;
}

/**
 * Cheapest set of hypothesis ids that covers every item.
 * Returns { ids, cost, fallback, nodes }; fallback is true when the node budget ran out.
 */
function solveCover(items, registry, nodeLimit = SOLVER_NODE_LIMIT) {
  // Most constrained items first: fewer branches near the root.
  const ordered = [...items].sort((left, right) => left.candidates.length - right.candidates.length);
  const greedy = greedyCover(ordered, registry);
  let best = { ids: greedy, cost: hypothesisSetCost(greedy, registry) };
  let nodes = 0;
  let aborted = false;

  const visit = (ids) => {
    nodes += 1;
    if (nodes > nodeLimit) {
      aborted = true;
      return;
    }

    const item = ordered.find((candidate) => !candidate.covered(ids));
    if (!item) {
      best = { ids: new Set(ids), cost: hypothesisSetCost(ids, registry) };
      return;
    }

    for (const id of item.candidates) {
      if (ids.has(id)) {
        continue;
      }

      ids.add(id);
      // Costs never go down as hypotheses are added, so a partial set as dear as the best is pruned.
      if (hypothesisSetCost(ids, registry) < best.cost) {
        visit(ids);
      }
      ids.delete(id);
      if (aborted) {
        return;
      }
    }
  };

  if (items.length) {
    visit(new Set());
  }

  return { ids: best.ids, cost: best.cost, fallback: aborted, nodes };
}

function seatText(seats) {
  return seats.map((seat) => `${seat}号`).join("、");
}

// Groups the chosen ids into the hypotheses shown to the user (poisonings grouped by target).
function describeHypotheses(ids, registry, requirements) {
  const groups = new Map();
  const groupOf = new Map();

  [...ids].forEach((id) => {
    const hypothesis = registry.get(id);
    const groupId = hypothesis.kind === "poison" ? `poisoned:${hypothesis.seat}` : id;
    groupOf.set(id, groupId);
    const group = groups.get(groupId) || { id: groupId, hypothesis, members: [] };
    group.members.push(hypothesis);
    groups.set(groupId, group);
  });

  const entries = new Map();
  groups.forEach((group) => {
    const { hypothesis, members } = group;
    const cost = hypothesisSetCost(
      members.map((member) => member.id),
      registry,
    );
    let entry;

    if (hypothesis.kind === "marked") {
      entry = { type: "marked_poison", seat: hypothesis.seat, text: `${hypothesis.seat}号已标记醉/毒，信息可以失真` };
    } else if (hypothesis.kind === "drunk") {
      const duplicates = requirements.filter((requirement) => requirement.eligible.includes(hypothesis.seat));
      const duplicateText = duplicates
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
    } else if (hypothesis.kind === "poison") {
      const nights = members.map((member) => member.slot.label);
      entry = {
        type: "poisoned",
        seat: hypothesis.seat,
        nights,
        text: `假设${hypothesis.seat}号在${nights.join("、")}中毒`,
      };
    } else if (hypothesis.kind === "vortox") {
      entry = { type: "global_info_rule", text: `若${hypothesis.demonSeat}号是涡流，镇民信息应为错误` };
    } else if (hypothesis.kind === "gatekey") {
      entry = {
        type: "global_correct_info",
        text: `若${hypothesis.demonSeat}号是门之钥，需要额外解释为什么这条镇民信息仍错`,
      };
    } else {
      entry = { type: "unexplained", text: "暂时没有找到醉/毒、失能或邪恶假报解释" };
    }

    entries.set(group.id, { id: group.id, ...entry, cost, covers: [] });
  });

  return { entries, groupOf };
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

/**
 * Explains a world's failed observations.
 * @param world - a world from worlds.js
 * @param failures - observations checkers.js judged false in this world
 * @param requirements - from constraints.js checkHardConstraints
 * @param context - analysis context with seatInfo and malfunctionSources
 * @returns {{ cost, hypotheses, explanations: Map, fallback, nodes }}
 *   hypotheses: [{ id, type, cost, text, covers: [observationId], seat?, nights? }]
 *   explanations: observation id -> { type, cost, text, hypothesisId }; a hypothesis's cost is
 *   attributed to the first failure it covers, the others show 0.
 */
function explainWorld(world, failures, requirements, context, options = {}) {
  const lies = explainSeatLies(failures.filter((observation) => hasEvil(world, observation.sourceSeat)));
  const goodFailures = failures.filter((observation) => !hasEvil(world, observation.sourceSeat));

  const demonName = demonRoleName(world, context);
  const rules = {
    canPoison: canPoison(world, context),
    vortox: demonName.includes("涡流"),
    gatekey: demonName.includes("门之钥"),
  };

  const registry = new Map();
  const items = [
    ...goodFailures.map((observation) =>
      observationItem(observation, candidatesFor(observation, world, context, registry, rules)),
    ),
    ...requirements.map((requirement) => requirementItem(requirement, registry)),
  ];
  const solution = solveCover(items, registry, options.nodeLimit);
  const { entries, groupOf } = describeHypotheses(solution.ids, registry, requirements);

  goodFailures.forEach((observation) => {
    const item = items.find((candidate) => candidate.id === observation.id);
    const chosen = item.candidates.find((id) => solution.ids.has(id));
    entries.get(groupOf.get(chosen)).covers.push(observation.id);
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
    fallback: solution.fallback,
    nodes: solution.nodes,
  };
}

module.exports = {
  buildSeatInfo,
  explainWorld,
  findMalfunctionSources,
  hypothesisSetCost,
  solveCover,
};

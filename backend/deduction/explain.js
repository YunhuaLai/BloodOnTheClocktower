// Explains a world's failed observations with the cheapest set of hypotheses (design doc 3.2, 4.2).
//
// - A failure whose source is evil in the world is a lie: one small charge per source.
// - A failure whose source is good needs a hypothesis, each allowed only when a role in the pool
//   has the matching world effect (effects.js):
//     marked        the user marked the source drunk/poisoned
//     drunk         the source is the drunk (self_malfunction; takes an outsider slot)
//     poison        a malfunction_source poisoned the source that night (one target per night)
//     malfunction   generic "may malfunction": a poison_drunk role without worldEffects is in the
//                   pool, or the notes hint at it
//     misregister   a target registered as another alignment/type (misregistration)
//     rule          a global_info_rule demon makes townsfolk information false
//     unexplained   nothing applies
// - Requirements from constraints.js (too many townsfolk claims, duplicate claims) are met with
//   drunk hypotheses; a succession variant (worlds.js) needs one demon_succession mechanism.
// - minionRole: a minion-type role used by a hypothesis (poisoner, spy, baron, scarlet woman) takes
//   one minion seat; each role takes at most one seat, each seat at most one role. One minion
//   cannot both poison and be the Baron.
// - Setup modifiers (Baron) are tried as alternatives: the cheapest feasible one wins.
//
// Seat-level hypotheses are charged once however many failures they cover; poisoning the same
// target again is cheaper than the first night. The cheapest cover is found by branch and bound
// with a per-seat lower bound and a node budget; past the budget the best cover so far (at worst
// the greedy one) is kept and flagged.
const { checkObservation } = require("./checkers");
const { normalizeMatchText } = require("./claims");
const { checkHardConstraints } = require("./constraints");
const { COSTS, SOLVER_NODE_LIMIT } = require("./costs");
const { misregistrationOf } = require("./effects");
const { hasEvil, initialMinionSeats, registrationView, viewAt } = require("./worlds");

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
 * Map seat -> { seat, player, role, marked, sober, canBeDrunk, hinted, misregistration }.
 * canBeDrunk: claims a townsfolk (a drunk believes they are one) and is not marked sober; the pool
 * must still have a drunk-type role. hinted: the notes mention drunkenness/poison.
 * misregistration: the claimed good role's misregistration effect (e.g. a Recluse claim).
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
      misregistration: role && role.type !== "minion" && role.type !== "demon" ? misregistrationOf(role) : null,
    });
  });
  return seatInfo;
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

function phaseLabel(phase) {
  return phase ? `第${phase.number}${phase.type === "night" ? "夜" : "天"}` : "";
}

// Hypotheses that cover every failure of their seat at once.
const seatWideKinds = new Set(["marked", "drunk", "malfunction"]);
// Hypotheses not tied to one source seat: they count as free in the per-seat lower bound.
const crossSeatKinds = new Set(["rule", "setup", "succession"]);

const fixedCosts = {
  marked: COSTS.markedMalfunction,
  drunk: COSTS.drunk,
  malfunction: COSTS.genericMalfunction,
  rule: COSTS.globalInfoRule,
  setup: COSTS.setupModifier,
  succession: COSTS.succession,
  unexplained: COSTS.unexplained,
};

/**
 * Hypothesis catalogue for one world. Hypotheses are indexed; items list candidate indexes.
 * Hypothesis: { id, kind, seat, slot?, source?, minionRole?: { roleId, pin }, items: [itemIndex] }.
 * fixed: hypotheses always included (a setup modifier being tried).
 */
class Problem {
  constructor({ maxDrunks, minionCapacity, successorSeat = null }) {
    this.successorSeat = successorSeat;
    this.hypotheses = [];
    this.indexById = new Map();
    this.items = [];
    this.fixed = [];
    this.maxDrunks = maxDrunks;
    this.minionCapacity = minionCapacity;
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

// A misregistration costs per affected observation: little when the target claims the
// misregistering role (a Recluse claim announces it), as much as a poisoning when it needs a hidden
// minion to hold that role (a Spy).
function hypothesisCost(hypothesis) {
  if (hypothesis.kind === "misregister") {
    return hypothesis.minionRole ? COSTS.misregisterHidden : COSTS.misregisterClaimed;
  }

  return fixedCosts[hypothesis.kind];
}

function hasPin(minionRole) {
  return minionRole.pin !== null && minionRole.pin !== undefined;
}

/**
 * Incremental solver state: chosen hypotheses, running cost, and the rules that make a set
 * invalid (one poison target per source per night, the drunk cap, minion-role exclusivity).
 * Every rule only ever forbids more as hypotheses are added, which keeps pruning valid.
 */
class State {
  constructor(problem) {
    this.problem = problem;
    this.chosen = new Uint8Array(problem.hypotheses.length);
    this.covered = new Int32Array(problem.items.length);
    this.cost = 0;
    this.drunks = 0;
    this.targetByNight = new Map();
    this.nightsByTarget = new Map();
    this.roleRefs = new Map();
    this.rolePin = new Map();
    this.pinRefs = new Map();
    this.seatPin = new Map();
    this.restrictedRefs = new Map();
    problem.fixed.forEach((index) => {
      this.add(index, this.marginal(index));
    });
  }

  minionRoleAllowed(minionRole) {
    const used = this.roleRefs.get(minionRole.roleId) || 0;
    if (!used && this.roleRefs.size >= this.problem.minionCapacity) {
      return false;
    }

    if (hasPin(minionRole)) {
      const pinned = this.rolePin.get(minionRole.roleId);
      if (pinned !== undefined && pinned !== minionRole.pin) {
        return false;
      }

      const holder = this.seatPin.get(minionRole.pin);
      if (holder !== undefined && holder !== minionRole.roleId) {
        return false;
      }
    }

    return this.successorRuleHolds(minionRole);
  }

  // A role acting after a succession (restricted) cannot sit on the successor's seat, who is the
  // demon by then. Restricted roles, and roles pinned elsewhere, share the other minion seats.
  successorRuleHolds(extra) {
    const successor = this.problem.successorSeat;
    if (successor === null) {
      return true;
    }

    const restricted = new Set([...this.restrictedRefs.keys()]);
    if (extra.restricted) {
      restricted.add(extra.roleId);
    }
    if (!restricted.size) {
      return true;
    }

    const pins = new Map(this.rolePin);
    if (hasPin(extra)) {
      pins.set(extra.roleId, extra.pin);
    }
    if ([...restricted].some((roleId) => pins.get(roleId) === successor)) {
      return false;
    }

    const elsewhere = new Set(restricted);
    pins.forEach((seat, roleId) => {
      if (seat !== successor) {
        elsewhere.add(roleId);
      }
    });
    return elsewhere.size <= this.problem.minionCapacity - 1;
  }

  // Extra cost of adding hypothesis `index`; Infinity when it breaks a rule.
  marginal(index) {
    if (this.chosen[index]) {
      return 0;
    }

    const hypothesis = this.problem.hypotheses[index];
    if (hypothesis.kind === "drunk" && this.drunks >= this.problem.maxDrunks) {
      return Infinity;
    }

    if (hypothesis.minionRole && !this.minionRoleAllowed(hypothesis.minionRole)) {
      return Infinity;
    }

    if (hypothesis.kind !== "poison") {
      return hypothesisCost(hypothesis);
    }

    if (this.targetByNight.has(`${hypothesis.source}|${hypothesis.slot.key}`)) {
      return Infinity;
    }

    return this.nightsByTarget.get(`${hypothesis.source}|${hypothesis.seat}`)
      ? COSTS.poisonRepeatNight
      : COSTS.poisonFirstNight;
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
      const target = `${hypothesis.source}|${hypothesis.seat}`;
      this.targetByNight.set(`${hypothesis.source}|${hypothesis.slot.key}`, hypothesis.seat);
      this.nightsByTarget.set(target, (this.nightsByTarget.get(target) || 0) + 1);
    }

    const minionRole = hypothesis.minionRole;
    if (minionRole) {
      this.roleRefs.set(minionRole.roleId, (this.roleRefs.get(minionRole.roleId) || 0) + 1);
      if (minionRole.restricted) {
        this.restrictedRefs.set(minionRole.roleId, (this.restrictedRefs.get(minionRole.roleId) || 0) + 1);
      }
      if (hasPin(minionRole)) {
        this.rolePin.set(minionRole.roleId, minionRole.pin);
        this.seatPin.set(minionRole.pin, minionRole.roleId);
        this.pinRefs.set(minionRole.roleId, (this.pinRefs.get(minionRole.roleId) || 0) + 1);
      }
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
      const target = `${hypothesis.source}|${hypothesis.seat}`;
      this.targetByNight.delete(`${hypothesis.source}|${hypothesis.slot.key}`);
      this.nightsByTarget.set(target, this.nightsByTarget.get(target) - 1);
    }

    const minionRole = hypothesis.minionRole;
    if (minionRole) {
      const refs = this.roleRefs.get(minionRole.roleId) - 1;
      if (refs) {
        this.roleRefs.set(minionRole.roleId, refs);
      } else {
        this.roleRefs.delete(minionRole.roleId);
      }

      if (minionRole.restricted) {
        const restrictedRefs = this.restrictedRefs.get(minionRole.roleId) - 1;
        if (restrictedRefs) {
          this.restrictedRefs.set(minionRole.roleId, restrictedRefs);
        } else {
          this.restrictedRefs.delete(minionRole.roleId);
        }
      }
      if (hasPin(minionRole)) {
        const pins = this.pinRefs.get(minionRole.roleId) - 1;
        if (pins) {
          this.pinRefs.set(minionRole.roleId, pins);
        } else {
          this.pinRefs.delete(minionRole.roleId);
          this.rolePin.delete(minionRole.roleId);
          this.seatPin.delete(minionRole.pin);
        }
      }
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

  // Lower bound on the cost still needed. Seat-tied hypotheses belong to one source seat, so the
  // bounds of the seats add up. For one seat: either a seat-wide hypothesis (marked, drunk,
  // malfunction) covers all its open failures, or each failure is covered on its own, by poison
  // (at least COSTS.poisonRepeatNight a night) or a per-failure hypothesis. Cross-seat hypotheses
  // (a global rule) count as free. Requirements add nothing.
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
        if (marginal === Infinity) {
          return;
        }

        const hypothesis = this.problem.hypotheses[candidate];
        if (crossSeatKinds.has(hypothesis.kind)) {
          single = 0;
          cheapestEach = 0;
        } else if (seatWideKinds.has(hypothesis.kind)) {
          seat.seatWide = Math.min(seat.seatWide, marginal);
        } else if (hypothesis.kind === "poison") {
          // Failures of one seat on one night share a poisoning: count the night once.
          const slotKey = `${hypothesis.source}|${hypothesis.slot.key}`;
          single = Math.min(single, marginal);
          cheapestEach = Math.min(cheapestEach, seat.slots.has(slotKey) ? 0 : COSTS.poisonRepeatNight);
          poisonSlot = slotKey;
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

function greedyCover(problem, order, wantBound) {
  const state = new State(problem);
  const rootBound = wantBound ? state.lowerBound() : 0;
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
        // A requirement that cannot be met (no drunk or mechanism left); the caller reports it.
        break;
      }
      state.add(best, bestCost);
    }
  });
  return {
    indexes: state.chosenIndexes(),
    cost: state.cost,
    complete: order.every((index) => state.isCovered(index)),
    rootCost: rootBound + new State(problem).cost,
  };
}

/**
 * Cheapest set of hypotheses covering every item (fixed hypotheses always included).
 * Returns { indexes, cost, complete, fallback, approximate, nodes }. complete is false when some
 * requirement cannot be met; fallback when the node budget ran out; approximate when the cost may
 * be above the minimum (fallback, or the cutoff skipped the search).
 */
function solveCover(problem, { nodeLimit = SOLVER_NODE_LIMIT, cutoff = Infinity } = {}) {
  // Requirements first (so the greedy start does not spend the only drunk on a failure a costlier
  // hypothesis could explain and then miss a duplicate claim), then the most constrained items.
  const order = problem.items
    .map((item, index) => index)
    .sort(
      (left, right) =>
        (problem.items[left].seat === null ? 0 : 1) - (problem.items[right].seat === null ? 0 : 1) ||
        problem.items[left].candidates.length - problem.items[right].candidates.length,
    );
  const greedy = greedyCover(problem, order, cutoff !== Infinity);

  // No cover can cost less than the root bound: past the cutoff, the greedy cover is good enough.
  if (greedy.complete && greedy.rootCost > cutoff) {
    return {
      indexes: greedy.indexes,
      cost: greedy.cost,
      complete: true,
      fallback: false,
      approximate: true,
      nodes: 0,
    };
  }

  let best = greedy.complete ? { indexes: greedy.indexes, cost: greedy.cost } : null;
  let nodes = 0;
  let aborted = false;
  const state = new State(problem);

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

const registrationLabels = { good: "善良", evil: "邪恶", minion: "爪牙", demon: "恶魔" };

function requirementReason(requirement, seat) {
  return requirement.reason.replace(
    "{others}",
    seatText(requirement.seats.filter((other) => other !== seat)) || "其他人",
  );
}

// Groups the chosen hypotheses into the entries shown to the user.
function describeHypotheses(problem, indexes, requirements, context) {
  const entries = new Map();
  const entryOf = new Map();
  const drunkRole = context.effects?.selfMalfunction?.[0]?.role;

  indexes.forEach((index) => {
    const hypothesis = problem.hypotheses[index];
    let entryId = hypothesis.id;
    if (hypothesis.kind === "poison") {
      entryId = `poisoned:${hypothesis.source}:${hypothesis.seat}`;
    } else if (hypothesis.kind === "misregister") {
      entryId = `misregister:${hypothesis.target}`;
    }
    entryOf.set(index, entryId);

    const existing = entries.get(entryId);
    if (existing && hypothesis.kind === "poison") {
      existing.nights.push(hypothesis.slot.label);
      existing.cost = poisonCost(existing.nights.length);
      existing.text = `假设${hypothesis.seat}号在${existing.nights.join("、")}被${hypothesis.sourceName}下毒`;
      return;
    }

    if (existing && hypothesis.kind === "misregister") {
      existing.count += 1;
      existing.cost += hypothesisCost(hypothesis);
      existing.registeredAs = [...new Set([...existing.registeredAs, hypothesis.modeLabel])];
      existing.text = `假设${hypothesis.target}号${hypothesis.roleName}在${existing.count}条信息中被登记为${existing.registeredAs.join("/")}`;
      return;
    }

    let entry;
    if (hypothesis.kind === "marked") {
      entry = { type: "marked_poison", seat: hypothesis.seat, text: `${hypothesis.seat}号已标记醉/毒，信息可以失真` };
    } else if (hypothesis.kind === "drunk") {
      const reasons = requirements
        .filter((requirement) => requirement.eligible.includes(hypothesis.seat))
        .map((requirement) => `，并解释${requirementReason(requirement, hypothesis.seat)}`)
        .join("");
      entry = {
        type: "drunk",
        seat: hypothesis.seat,
        text: `假设${hypothesis.seat}号是${drunkRole?.name || "酒鬼"}，信息全程不可靠${reasons}`,
      };
    } else if (hypothesis.kind === "malfunction") {
      entry = { type: "possible_poison", seat: hypothesis.seat, text: `需要假设${hypothesis.seat}号当时醉/毒或失能` };
    } else if (hypothesis.kind === "poison") {
      entry = {
        type: "poisoned",
        seat: hypothesis.seat,
        nights: [hypothesis.slot.label],
        source: hypothesis.sourceName,
        text: `假设${hypothesis.seat}号在${hypothesis.slot.label}被${hypothesis.sourceName}下毒`,
      };
    } else if (hypothesis.kind === "misregister") {
      entry = {
        type: "misregister",
        seat: hypothesis.target,
        count: 1,
        registeredAs: [hypothesis.modeLabel],
        text: `假设${hypothesis.target}号${hypothesis.roleName}在1条信息中被登记为${hypothesis.modeLabel}`,
      };
    } else if (hypothesis.kind === "rule") {
      entry = { type: "global_info_rule", text: `若恶魔是${hypothesis.roleName}，镇民信息都为错误` };
    } else if (hypothesis.kind === "setup") {
      entry = {
        type: "setup_modifier",
        text: `假设有${hypothesis.roleName}：外来者${hypothesis.delta > 0 ? "+" : ""}${hypothesis.delta}`,
      };
    } else if (hypothesis.kind === "succession") {
      entry = {
        type: "succession",
        seat: hypothesis.toSeat,
        text: `假设${hypothesis.fromSeat}号恶魔${hypothesis.phaseText}死亡后由${hypothesis.toSeat}号继任（${hypothesis.roleName}）`,
      };
    } else {
      entry = { type: "unexplained", text: "暂时没有找到醉/毒、失能、错误登记或邪恶假报解释" };
    }

    entries.set(entryId, {
      id: entryId,
      ...entry,
      cost: hypothesis.kind === "poison" ? poisonCost(1) : hypothesisCost(hypothesis),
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

/**
 * Seats that may register as something else when `view` holds:
 * [{ seat, modes, minionRole, roleName }]. A good seat claiming a misregistering role (Recluse)
 * may; so may a minion seat when the pool has a misregistering minion role (Spy), which pins that
 * role to the seat.
 */
function misregistrationSeats(world, view, context) {
  const seats = [];
  context.seatInfo.forEach((info) => {
    if (info.misregistration && !hasEvil(world, info.seat)) {
      seats.push({ seat: info.seat, modes: info.misregistration.modes, minionRole: null, roleName: info.role.name });
    }
  });

  (context.effects?.misregistration || [])
    .filter((effect) => effect.role.type === "minion")
    .forEach((effect) => {
      initialMinionSeats(world)
        .filter((seat) => view.minionSeatSet.has(seat))
        .forEach((seat) => {
          seats.push({
            seat,
            modes: effect.modes,
            minionRole: { roleId: effect.role.id, pin: seat },
            roleName: effect.role.name,
          });
        });
    });

  return seats;
}

// Seats whose registration an observation reads, or null when it may read any seat (counts over
// the whole circle, distances, directions, the dead).
function involvedSeats(observation) {
  if (observation.kind === "evil_count_group" || observation.kind === "clockwise_evil_count") {
    return new Set([...(observation.targets || []), observation.targetSeat].filter(Boolean));
  }

  if (observation.kind === "role_guess_count") {
    return new Set((observation.guesses || []).map((guess) => guess.seat));
  }

  if (observation.kind === "demon_voted_today") {
    return new Set(observation.voterSeats || []);
  }

  if (observation.kind === "minion_nominated_today") {
    return new Set(observation.nominatorSeats || []);
  }

  const seats = [...(observation.targets || []), observation.targetSeat].filter(Boolean);
  return seats.length ? new Set(seats) : null;
}

function observationCandidates(problem, observation, world, context) {
  const seat = Number(observation.sourceSeat);
  const info = context.seatInfo.get(seat);
  const effects = context.effects || {};
  const candidates = [];

  if (info?.marked) {
    candidates.push(problem.hypothesis({ id: `marked:${seat}`, kind: "marked", seat }));
  }

  if (!info?.sober) {
    if (info?.canBeDrunk && problem.maxDrunks > 0) {
      candidates.push(problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat }));
    }

    if (info?.hinted || effects.genericMalfunction) {
      candidates.push(problem.hypothesis({ id: `malfunction:${seat}`, kind: "malfunction", seat }));
    }

    // After a succession the successor is the demon: a minion source acting then is another minion.
    const afterSuccession =
      Boolean(world.succession) && viewAt(world, observation.phase).demonSeat === world.succession.toSeat;
    (effects.malfunctionSources || []).forEach(({ role }) => {
      const isMinion = role.type === "minion";
      if (isMinion && problem.minionCapacity - (afterSuccession ? 1 : 0) <= 0) {
        return;
      }

      const slot = nightSlot(observation);
      candidates.push(
        problem.hypothesis({
          id: `poison:${role.id}:${seat}:${slot.key}`,
          kind: "poison",
          seat,
          slot,
          source: role.id,
          sourceName: role.name,
          minionRole: isMinion ? { roleId: role.id, pin: null, restricted: afterSuccession } : null,
        }),
      );
    });
  }

  const view = viewAt(world, observation.phase);
  const involved = involvedSeats(observation);
  misregistrationSeats(world, view, context).forEach((candidate) => {
    if (involved && !involved.has(candidate.seat)) {
      return;
    }

    const mode = candidate.modes.find((item) =>
      checkObservation(observation, registrationView(view, candidate.seat, item), context),
    );
    if (mode) {
      candidates.push(
        problem.hypothesis({
          id: `misregister:${candidate.seat}:${observation.id}`,
          kind: "misregister",
          seat,
          target: candidate.seat,
          roleName: candidate.roleName,
          modeLabel: registrationLabels[mode],
          minionRole: candidate.minionRole,
        }),
      );
    }
  });

  if (info?.role?.type === "townsfolk") {
    (effects.globalInfoRules || [])
      .filter(({ role, rule }) => rule === "townsfolk_info_false" && role.type === "demon")
      .forEach(({ role }) => {
        candidates.push(problem.hypothesis({ id: `rule:${role.id}`, kind: "rule", seat: null, roleName: role.name }));
      });
  }

  candidates.push(problem.hypothesis({ id: `unexplained:${observation.id}`, kind: "unexplained", seat }));
  return candidates;
}

function successionCandidates(problem, world) {
  const { fromSeat, toSeat, phase, mechanisms } = world.succession;
  const phaseText = phaseLabel(phase);
  return mechanisms.map((mechanism) =>
    problem.hypothesis({
      id: `succession:${mechanism.role.id}`,
      kind: "succession",
      seat: null,
      fromSeat,
      toSeat,
      phaseText,
      roleName: mechanism.role.name,
      minionRole:
        mechanism.successor === "self" && mechanism.role.type === "minion"
          ? { roleId: mechanism.role.id, pin: toSeat }
          : null,
    }),
  );
}

function buildProblem(world, goodFailures, constraints, context) {
  const problem = new Problem({
    maxDrunks: constraints.maxDrunks,
    minionCapacity: initialMinionSeats(world).length,
    successorSeat: world.succession ? world.succession.toSeat : null,
  });

  goodFailures.forEach((observation) => {
    problem.addItem({
      observation,
      seat: Number(observation.sourceSeat),
      need: 1,
      candidates: observationCandidates(problem, observation, world, context),
    });
  });

  constraints.requirements.forEach((requirement) => {
    problem.addItem({
      requirement,
      seat: null,
      need: requirement.need,
      candidates: requirement.eligible.map((seat) => problem.hypothesis({ id: `drunk:${seat}`, kind: "drunk", seat })),
    });
  });

  if (world.succession) {
    problem.addItem({ succession: true, seat: null, need: 1, candidates: successionCandidates(problem, world) });
  }

  const setupOption = constraints.setupOption;
  if (setupOption) {
    problem.fixed.push(
      problem.hypothesis({
        id: `setup:${setupOption.role.id}:${setupOption.delta}`,
        kind: "setup",
        seat: null,
        roleName: setupOption.role.name,
        delta: setupOption.delta,
        minionRole: setupOption.role.type === "minion" ? { roleId: setupOption.role.id, pin: null } : null,
      }),
    );
  }

  return problem;
}

/**
 * The setups to try: the standard one, plus each setup modifier the pool has, when one could
 * matter (the standard setup breaks a count, needs drunks for its townsfolk claims, or has fewer
 * drunk slots than drunk roles). A minion modifier needs a minion seat.
 */
function setupCandidates(world, context) {
  const plain = { ...checkHardConstraints(world, context, null), setupOption: null };
  const candidates = [plain];
  const mayHelp =
    plain.violations.some((violation) => violation.type !== "dead_demon") ||
    plain.requirements.some((requirement) => requirement.type === "townsfolk_count") ||
    plain.maxDrunks < (context.effects?.selfMalfunction?.length || 0);
  if (!mayHelp) {
    return candidates;
  }

  (context.effects?.setupModifiers || []).forEach(({ role, outsiderDelta }) => {
    if (role.type === "minion" && !initialMinionSeats(world).length) {
      return;
    }

    outsiderDelta.forEach((delta) => {
      const setupOption = { role, delta };
      const constraints = { ...checkHardConstraints(world, context, setupOption), setupOption };
      if (!constraints.violations.length) {
        candidates.push(constraints);
      }
    });
  });
  return candidates;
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
 * @param options - { cutoff, nodeLimit, cache }. cutoff: when even the lower bound on the
 *   explanation cost exceeds it, the greedy cover is returned without searching (approximate).
 *   cache: an object kept between calls for the same world and failures.
 * @returns {{ cost, hypotheses, explanations: Map, violations, fallback, approximate, nodes }}
 *   hypotheses and explanations are built on first access.
 *   hypotheses: [{ id, type, cost, text, covers: [observationId], seat?, nights? }]
 *   explanations: observation id -> { type, cost, text, hypothesisId }; a hypothesis's cost is
 *   attributed to the first failure it covers, the others show 0.
 *   violations: hard constraints the world breaks (empty when feasible).
 */
function explainWorld(world, failures, context, options = {}) {
  // The problems depend only on the world and its failures: a caller that explains the same world
  // twice (scorer.js: greedy pass, then exact pass) passes the same options.cache to build them once.
  let prepared = options.cache?.prepared;
  if (!prepared) {
    const goodFailures = failures.filter((observation) => !hasEvil(world, observation.sourceSeat));
    prepared = {
      lies: failures.filter((observation) => hasEvil(world, observation.sourceSeat)),
      setups: setupCandidates(world, context).map((constraints) => ({
        constraints,
        problem: buildProblem(world, goodFailures, constraints, context),
      })),
    };
    if (options.cache) {
      options.cache.prepared = prepared;
    }
  }

  const lies = explainSeatLies(prepared.lies);
  const cutoff = options.cutoff === undefined ? Infinity : options.cutoff - lies.length * COSTS.evilFalseInfo;

  let chosen = null;
  let nodes = 0;
  prepared.setups.forEach(({ constraints, problem }) => {
    const attempt = solveSetup(world, problem, constraints, { ...options, cutoff });
    nodes += attempt.solution.nodes;
    // Feasible beats infeasible; then the cheaper one; ties keep the standard setup.
    const rank = (item) => [item.violations.length ? 1 : 0, item.solution.cost];
    const [infeasible, cost] = rank(attempt);
    if (!chosen || infeasible < rank(chosen)[0] || (infeasible === rank(chosen)[0] && cost < rank(chosen)[1])) {
      chosen = attempt;
    }
  });

  const { problem, solution } = chosen;
  let described = null;
  // Building the texts costs more than the search for most worlds; only shown worlds need them.
  const describe = () => {
    if (described) {
      return described;
    }

    const selected = new Set(solution.indexes);
    const { entries, entryOf } = describeHypotheses(problem, solution.indexes, chosen.constraints.requirements, context);
    problem.items.forEach((item) => {
      if (item.observation) {
        const covering = item.candidates.find((candidate) => selected.has(candidate));
        entries.get(entryOf.get(covering)).covers.push(item.observation.id);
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
    violations: chosen.violations,
    fallback: solution.fallback,
    approximate: solution.approximate,
    nodes,
  };
}

module.exports = {
  buildSeatInfo,
  explainWorld,
};

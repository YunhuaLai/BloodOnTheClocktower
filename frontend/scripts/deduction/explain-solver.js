// Cheapest cover of a Problem (explain-problem.js): the incremental solver State with its validity
// rules, a greedy cover, and branch and bound with a per-seat lower bound and a node budget.
import { COSTS, SOLVER_NODE_LIMIT } from "./costs.js";
import { hypothesisCost, isCrossSeat, seatWideKinds } from "./explain-problem.js";

function hasPin(minionRole) {
  return minionRole.pin !== null && minionRole.pin !== undefined;
}

/**
 * Incremental solver state: chosen hypotheses, running cost, and the rules that make a set
 * invalid (one poison target per source per night, one red herring per source, the drunk cap,
 * minion-role exclusivity).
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
    this.herringBySource = new Map();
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
    if (this.problem.blocked?.has(hypothesis.id)) return Infinity;
    const { binding, successorSeat } = this.problem;
    const role = hypothesis.minionRole;
    if (binding && role && (!binding[role.roleId] || (hasPin(role) && binding[role.roleId] !== role.pin)
        || (role.restricted && binding[role.roleId] === successorSeat))) return Infinity;
    if (hypothesis.kind === "drunk" && this.drunks >= this.problem.maxDrunks) {
      return Infinity;
    }

    if (hypothesis.minionRole && !this.minionRoleAllowed(hypothesis.minionRole)) {
      return Infinity;
    }

    if (hypothesis.kind === "herring" && this.herringBySource.has(hypothesis.seat)) {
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
    } else if (hypothesis.kind === "herring") {
      this.herringBySource.set(hypothesis.seat, hypothesis.target);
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
    } else if (hypothesis.kind === "herring") {
      this.herringBySource.delete(hypothesis.seat);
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

  // An item with `when` binds only once all of those hypotheses are chosen.
  isCovered(itemIndex) {
    const { need, when } = this.problem.items[itemIndex];
    return this.covered[itemIndex] >= need || (when !== undefined && !when.every((index) => this.chosen[index]));
  }

  // Lower bound on covering what choosing hypothesis `index` would newly contradict: for each seat,
  // the dearest of its items, each covered as cheaply as possible.
  exposureBound(index) {
    const seats = new Map();
    this.problem.hypotheses[index].exposes.forEach((itemIndex) => {
      const item = this.problem.items[itemIndex];
      const binds = item.when.every((condition) => condition === index || this.chosen[condition]);
      if (this.chosen[index] || !binds || this.covered[itemIndex] >= item.need) {
        return;
      }

      const cheapest = Math.min(
        ...item.candidates.map((candidate) =>
          isCrossSeat(this.problem.hypotheses[candidate], item) ? 0 : this.marginal(candidate),
        ),
      );
      seats.set(item.seat, Math.max(seats.get(item.seat) || 0, cheapest));
    });
    return [...seats.values()].reduce((sum, cost) => sum + cost, 0);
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
  // (at least COSTS.poisonRepeatNight a night), a red herring (free after its dearest failure) or a
  // per-failure hypothesis. A cover that uses a cross-seat hypothesis (a global rule) costs at least
  // that hypothesis and what it contradicts. Requirements add nothing.
  lowerBound() {
    const seats = new Map();
    const crossSeat = new Set();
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
        if (isCrossSeat(hypothesis, item)) {
          crossSeat.add(candidate);
        } else if (hypothesis.kind === "herring") {
          single = Math.min(single, marginal);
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
    crossSeat.forEach((index) => {
      if (bound > this.marginal(index)) {
        bound = Math.min(bound, this.marginal(index) + this.exposureBound(index));
      }
    });
    return bound;
  }
}

function greedyCover(problem, order) {
  const state = new State(problem);
  // Every item is still open: what any cover has to pay at least.
  const rootCost = state.cost + state.lowerBound();
  const stuck = new Set();
  const nextOpen = () => order.find((index) => !stuck.has(index) && !state.isCovered(index));
  // A chosen hypothesis can open items it contradicts, so look for open items from the start again.
  for (let itemIndex = nextOpen(); itemIndex !== undefined; itemIndex = nextOpen()) {
    let best = -1;
    let bestCost = Infinity;
    problem.items[itemIndex].candidates.forEach((candidate) => {
      const cost = state.chosen[candidate]
        ? Infinity
        : state.marginal(candidate) + state.exposureBound(candidate);
      if (cost < bestCost) {
        best = candidate;
        bestCost = cost;
      }
    });

    if (best < 0) {
      // A requirement that cannot be met (no drunk or mechanism left); the caller reports it.
      stuck.add(itemIndex);
    } else {
      state.add(best, state.marginal(best));
    }
  }
  return {
    indexes: state.chosenIndexes(),
    cost: state.cost,
    complete: order.every((index) => state.isCovered(index)),
    rootCost,
  };
}

// The order in which items are covered, and the greedy cover.
function startCover(problem) {
  // Requirements first (so the greedy start does not spend the only drunk on a failure a costlier
  // hypothesis could explain and then miss a duplicate claim), then the most constrained items.
  const order = problem.items
    .map((item, index) => index)
    .sort(
      (left, right) =>
        (problem.items[left].seat === null ? 0 : 1) - (problem.items[right].seat === null ? 0 : 1) ||
        problem.items[left].candidates.length - problem.items[right].candidates.length,
    );
  return { order, greedy: greedyCover(problem, order) };
}

/**
 * Cheapest set of hypotheses covering every item (fixed hypotheses always included).
 * Returns { indexes, cost, complete, fallback, approximate, nodes, bound }. complete is false when
 * some requirement cannot be met; fallback when the node budget ran out; approximate when the cost may
 * be above the minimum (fallback, or the cutoff skipped the search). bound: a cutoff below it would
 * skip the search and return the greedy cover; -Infinity when no cutoff can.
 */
function solveCover(problem, { nodeLimit = SOLVER_NODE_LIMIT, cutoff = Infinity } = {}) {
  // Kept with the problem: the two passes over a world start from the same greedy cover.
  problem.start ??= startCover(problem);
  const { order, greedy } = problem.start;
  const bound = greedy.complete ? greedy.rootCost : -Infinity;

  // No cover can cost less than the root bound: past the cutoff, the greedy cover is good enough.
  if (bound > cutoff) {
    return {
      indexes: greedy.indexes,
      cost: greedy.cost,
      complete: true,
      fallback: false,
      approximate: true,
      nodes: 0,
      bound,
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
    bound,
  };
}

export { solveCover };

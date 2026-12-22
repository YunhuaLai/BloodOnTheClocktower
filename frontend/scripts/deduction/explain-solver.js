// Cheapest cover of a Problem (explain-problem.js): the incremental solver State with its validity
// rules, a greedy cover, and branch and bound with a per-seat lower bound and a node budget.
import { COSTS, SOLVER_NODE_LIMIT } from "./costs.js";
import { hypothesisCost, isCrossSeat, isSeatWide } from "./explain-problem.js";

// How many chosen hypotheses use each key.
class Uses {
  constructor() {
    this.counts = new Map();
  }

  get size() {
    return this.counts.size;
  }

  has(key) {
    return this.counts.has(key);
  }

  count(key, step) {
    const count = (this.counts.get(key) || 0) + step;
    if (count) {
      this.counts.set(key, count);
    } else {
      this.counts.delete(key);
    }
  }
}

function hasPin(minionRole) {
  return minionRole.pin !== null && minionRole.pin !== undefined;
}

/**
 * Incremental solver state: chosen hypotheses, running cost, and the rules that make a set
 * invalid (one poison target per source per night, game or trigger, one red herring per source, the
 * drunk cap, minion-role exclusivity, one demon role, no more hidden good roles than unknown claims).
 * Every rule only ever forbids more as hypotheses are added, which keeps pruning valid.
 */
class State {
  constructor(problem) {
    this.problem = problem;
    this.chosen = new Uint8Array(problem.hypotheses.length);
    this.covered = new Int32Array(problem.items.length);
    this.cost = 0;
    this.drunks = 0;
    this.limits = new Uses();
    this.targets = new Uses();
    this.demonRoles = new Uses();
    this.hiddenRoles = new Uses();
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

    if (hypothesis.demonRole && this.demonRoles.size && !this.demonRoles.has(hypothesis.demonRole)) {
      return Infinity;
    }

    if (
      hypothesis.hiddenRole &&
      !this.hiddenRoles.has(hypothesis.hiddenRole) &&
      this.hiddenRoles.size >= this.problem.hiddenCapacity
    ) {
      return Infinity;
    }

    if (hypothesis.limit && this.limits.has(hypothesis.limit)) {
      return Infinity;
    }

    return hypothesis.repeats && this.targets.has(`${hypothesis.source}|${hypothesis.seat}`)
      ? COSTS.poisonRepeatNight
      : hypothesisCost(hypothesis);
  }

  // Counts (step 1) or uncounts (step -1) what a chosen hypothesis occupies.
  occupy({ demonRole, hiddenRole, limit, repeats, source, seat }, step) {
    if (demonRole) {
      this.demonRoles.count(demonRole, step);
    }
    if (hiddenRole) {
      this.hiddenRoles.count(hiddenRole, step);
    }
    if (limit) {
      this.limits.count(limit, step);
    }
    if (repeats) {
      this.targets.count(`${source}|${seat}`, step);
    }
  }

  add(index, marginal) {
    const hypothesis = this.problem.hypotheses[index];
    this.chosen[index] = 1;
    this.cost += marginal;
    this.problem.covers[index].forEach((item) => {
      this.covered[item] += 1;
    });
    if (hypothesis.kind === "drunk") {
      this.drunks += 1;
    } else if (hypothesis.kind === "herring") {
      this.herringBySource.set(hypothesis.seat, hypothesis.target);
    }
    this.occupy(hypothesis, 1);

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
    this.problem.covers[index].forEach((item) => {
      this.covered[item] -= 1;
    });
    if (hypothesis.kind === "drunk") {
      this.drunks -= 1;
    } else if (hypothesis.kind === "herring") {
      this.herringBySource.delete(hypothesis.seat);
    }
    this.occupy(hypothesis, -1);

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

  // Lower bound, by seat, on covering what choosing hypothesis `index` would newly contradict: the
  // dearest of the seat's items, each covered as cheaply as possible. Hypotheses in `paid` are free.
  exposures(index, paid = new Map()) {
    const seats = new Map();
    if (this.chosen[index]) {
      return seats;
    }

    this.problem.exposes[index].forEach((itemIndex) => {
      const item = this.problem.items[itemIndex];
      const binds = item.when.every((condition) => condition === index || this.chosen[condition]);
      if (!binds || this.covered[itemIndex] >= item.need) {
        return;
      }

      let cheapest = Infinity;
      item.candidates.forEach((candidate) => {
        const free = paid.has(candidate) || isCrossSeat(this.problem.hypotheses[candidate], item);
        cheapest = Math.min(cheapest, free ? 0 : this.marginal(candidate));
      });
      seats.set(item.seat, Math.max(seats.get(item.seat) || 0, cheapest));
    });
    return seats;
  }

  exposureBound(index) {
    let bound = 0;
    this.exposures(index).forEach((cost) => {
      bound += cost;
    });
    return bound;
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
  // bounds of the seats add up. For one seat: either some seat-wide hypothesis (marked, drunk,
  // malfunction, a lasting poison) is used, or each failure is covered on its own, by one night's poison
  // (at least COSTS.poisonRepeatNight a night), a red herring (free after its dearest failure) or a
  // per-failure hypothesis; `unexplained` is always one, so the bound is finite. Requirements add nothing.
  // What cross-seat hypotheses may save is then taken off (crossSeatSaving).
  lowerBound() {
    const seats = new Map();
    const reach = new Map();
    this.problem.items.forEach((item, itemIndex) => {
      if (item.seat === null || this.isCovered(itemIndex)) {
        return;
      }

      const seat = seats.get(item.seat) || { seatWide: Infinity, separate: 0, dearest: 0, slots: new Set(), each: new Map() };
      let single = Infinity;
      let cheapestEach = Infinity;
      const poisonSlots = [];
      item.candidates.forEach((candidate) => {
        const marginal = this.marginal(candidate);
        if (marginal === Infinity) {
          return;
        }

        const hypothesis = this.problem.hypotheses[candidate];
        if (isCrossSeat(hypothesis, item)) {
          if (!reach.has(candidate)) {
            reach.set(candidate, new Set(hypothesis.kind === "drunk" ? [hypothesis.seat] : []));
          }
          reach.get(candidate).add(item.seat);
        } else if (hypothesis.kind === "herring") {
          single = Math.min(single, marginal);
          cheapestEach = 0;
        } else if (isSeatWide(hypothesis)) {
          seat.seatWide = Math.min(seat.seatWide, marginal);
        } else if (hypothesis.kind === "poison") {
          // Failures of one seat on one night share a poisoning: count the night once.
          single = Math.min(single, marginal);
          cheapestEach = Math.min(cheapestEach, seat.slots.has(hypothesis.limit) ? 0 : COSTS.poisonRepeatNight);
          poisonSlots.push(hypothesis.limit);
        } else {
          single = Math.min(single, marginal);
          cheapestEach = Math.min(cheapestEach, marginal);
        }
      });
      poisonSlots.forEach((slot) => seat.slots.add(slot));
      // A failure that a rule also contradicts is two items, and one hypothesis may cover both.
      const counted = seat.each.get(item.observation) || 0;
      if (cheapestEach > counted) {
        seat.each.set(item.observation, cheapestEach);
        seat.separate += cheapestEach - counted;
      }
      seat.dearest = Math.max(seat.dearest, single);
      seats.set(item.seat, seat);
    });

    const bounds = new Map();
    let total = 0;
    seats.forEach((seat, number) => {
      const bound = Math.min(seat.seatWide, Math.max(seat.separate, seat.dearest));
      bounds.set(number, bound);
      total += bound;
    });
    return total - this.crossSeatSaving(reach, bounds);
  }

  // The most that cross-seat hypotheses (a global rule, a poisoning of several players, the drunk among
  // an observation's targets) can take off the sum of the seats' bounds: each may cover every seat it
  // reaches, for its own cost and that of what it contradicts. Only one demon role is in play, and
  // only so many drunks. reach: hypothesis -> the seats it may help.
  crossSeatSaving(reach, bounds) {
    const drunksLeft = this.problem.maxDrunks - this.drunks;
    const exposures = new Map();
    const exposers = new Map();
    reach.forEach((touched, index) => {
      const exposed = this.exposures(index, reach);
      exposures.set(index, exposed);
      const side = this.problem.hypotheses[index].demonRole ? "demon" : "drunk";
      exposed.forEach((cost, seat) => {
        const counts = exposers.get(seat) || { demon: 0, drunk: 0 };
        counts[side] = side === "demon" ? 1 : Math.min(counts.drunk + 1, drunksLeft);
        exposers.set(seat, counts);
      });
    });

    let saving = 0;
    const byDemon = new Map();
    const byDrunk = [];
    reach.forEach((touched, index) => {
      let saved = -this.marginal(index);
      touched.forEach((seat) => {
        saved += bounds.get(seat) || 0;
      });
      exposures.get(index).forEach((cost, seat) => {
        // One hypothesis may answer everything contradicted at a seat: those that may contradict it
        // together share its cost.
        const { demon, drunk } = exposers.get(seat);
        const share = cost / (demon + drunk);
        saved -= touched.has(seat) ? share : Math.max(0, share - (bounds.get(seat) || 0));
      });
      if (saved <= 0) {
        return;
      }

      const { kind, demonRole } = this.problem.hypotheses[index];
      if (demonRole) {
        byDemon.set(demonRole, (byDemon.get(demonRole) || 0) + saved);
      } else if (kind === "drunk") {
        byDrunk.push(saved);
      } else {
        saving += saved;
      }
    });
    byDrunk
      .sort((left, right) => right - left)
      .slice(0, drunksLeft)
      .forEach((saved) => {
        saving += saved;
      });
    return saving + Math.max(0, ...byDemon.values());
  }
}

// A first cover, and a bound below which no cover can cost. Computed once per problem.
function greedyCover(problem) {
  problem.link();
  // Requirements first (so the greedy start does not spend the only drunk on a failure a costlier
  // hypothesis could explain and then miss a duplicate claim), then the most constrained items.
  const order = problem.items
    .map((item, index) => index)
    .sort(
      (left, right) =>
        (problem.items[left].seat === null ? 0 : 1) - (problem.items[right].seat === null ? 0 : 1) ||
        problem.items[left].candidates.length - problem.items[right].candidates.length,
    );
  const state = new State(problem);
  const rootCost = state.cost + state.lowerBound();
  const stuck = new Set();
  const nextOpen = () => order.find((index) => !stuck.has(index) && !state.isCovered(index));
  // A chosen hypothesis can open items it contradicts, so look for open items from the start again.
  for (let itemIndex = nextOpen(); itemIndex !== undefined; itemIndex = nextOpen()) {
    let best = -1;
    let bestCost = Infinity;
    let bestReach = 0;
    problem.items[itemIndex].candidates.forEach((candidate) => {
      const marginal = state.chosen[candidate] ? Infinity : state.marginal(candidate);
      if (marginal === Infinity || marginal > bestCost) {
        return;
      }

      // Among equally cheap hypotheses, the one that covers the most open items.
      const cost = marginal + state.exposureBound(candidate);
      const reach = problem.covers[candidate].filter((index) => !state.isCovered(index)).length;
      if (cost < bestCost || (cost === bestCost && reach > bestReach)) {
        best = candidate;
        bestCost = cost;
        bestReach = reach;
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
    order,
    indexes: state.chosenIndexes(),
    cost: state.cost,
    complete: order.every((index) => state.isCovered(index)),
    rootCost,
  };
}

/**
 * Cheapest set of hypotheses covering every item (fixed hypotheses always included).
 * Returns { indexes, cost, complete, fallback, approximate, nodes, bound }. complete is false when
 * some requirement cannot be met; fallback when the node budget ran out; approximate when the cost may
 * be above the minimum (fallback, or the cutoff skipped the search). bound: a cutoff below it would
 * skip the search and return the greedy cover; -Infinity when no cutoff can.
 */
function solveCover(problem, options = {}) {
  const solution = searchCover(problem, options);
  problem.unlink();
  return solution;
}

function searchCover(problem, { nodeLimit = SOLVER_NODE_LIMIT, cutoff = Infinity }) {
  // Kept with the problem: the two passes over a world start from the same greedy cover.
  problem.greedy ||= greedyCover(problem);
  const { order, rootCost, ...greedy } = problem.greedy;
  const bound = greedy.complete ? rootCost : -Infinity;

  // The greedy cover is good enough when it costs no more than any cover must, or when even the
  // cheapest cover would be past the cutoff.
  if (greedy.cost <= bound || bound > cutoff) {
    return { ...greedy, fallback: false, approximate: greedy.cost > bound, nodes: 0, bound };
  }
  if (nodeLimit <= 0) {
    return { ...greedy, fallback: true, approximate: true, nodes: 0, bound };
  }

  problem.link();
  let best = greedy.complete ? { indexes: greedy.indexes, cost: greedy.cost } : null;
  let nodes = 0;
  let aborted = false;
  const state = new State(problem);

  // bound: no cover found below this node can cost less.
  const visit = (bound) => {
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
      const marginal = state.chosen[candidate] ? Infinity : state.marginal(candidate);
      if (marginal === Infinity || (best && state.cost + marginal >= best.cost)) {
        continue;
      }

      state.add(candidate, marginal);
      // Costs never go down as hypotheses are added, so the bound only grows along a branch.
      const childBound = state.cost + state.lowerBound();
      if (!best || childBound < best.cost) {
        visit(childBound);
      }
      state.remove(candidate, marginal);
      if (aborted || (best && best.cost <= bound)) {
        return;
      }
    }
  };

  if (problem.items.length) {
    visit(rootCost);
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

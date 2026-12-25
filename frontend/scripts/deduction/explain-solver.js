// Cheapest cover of a Problem (explain-problem.js): the incremental solver State with its validity
// rules, a greedy cover, and branch and bound with a per-seat lower bound and a node budget.
import { COSTS, SOLVER_NODE_LIMIT } from "./costs.js";
import { doubtedSeats, hypothesisCost, isFree, isSeatWide } from "./explain-problem.js";
import { assignHolders, countSeats, seatMask } from "./holders.js";

// How a hypothesis counts in the lower bound. CROSS (a global rule, a poisoning of several players, somebody
// who conceals a character) may cover failures of any seat; DRUNK is seat-wide for its own seat and may cover
// others' failures too.
const [SINGLE, HERRING, WIDE, NIGHT, CROSS, DRUNK] = [0, 1, 2, 3, 4, 5];

function groupOf(hypothesis) {
  const { kind, shared, price } = hypothesis;
  if (kind === "drunk") {
    return DRUNK;
  }
  if (kind === "rule" || kind === "liar" || shared || (kind === "holder" && price > 0)) {
    return CROSS;
  }
  if (kind === "herring") {
    return HERRING;
  }
  if (isSeatWide(hypothesis)) {
    return WIDE;
  }
  return kind === "poison" ? NIGHT : SINGLE;
}

// Gives each distinct key a number, from 0; -1 for no key.
function numbering() {
  const numbers = new Map();
  const numberOf = (key) => {
    if (key === null || key === undefined) {
      return -1;
    }
    if (!numbers.has(key)) {
      numbers.set(key, numbers.size);
    }
    return numbers.get(key);
  };
  return { numberOf, find: (key) => numbers.get(key) ?? -1, count: () => numbers.size };
}

/**
 * The problem as numbers. A search asks for the price and the group of candidates millions of times.
 * Larger than the problem itself, so it only exists while solving (solveCover).
 */
class ProblemIndex {
  constructor(problem) {
    const { hypotheses, items } = problem;
    const count = hypotheses.length;
    const [seats, observations, limits, demons, sources, holdings, targets] = Array.from({ length: 7 }, numbering);

    // Items each hypothesis covers / contradicts.
    this.covers = hypotheses.map(() => []);
    this.exposes = hypotheses.map(() => []);
    this.itemSeat = new Int32Array(items.length);
    this.itemObservation = new Int32Array(items.length);
    items.forEach((item, index) => {
      item.candidates.forEach((candidate) => this.covers[candidate].push(index));
      item.when?.forEach((condition) => this.exposes[condition].push(index));
      this.itemSeat[index] = seats.numberOf(item.seat);
      // One hypothesis covers everything about one observation, or about one player who cannot be who they claim.
      this.itemObservation[index] = observations.numberOf(item.observation ?? item.claimant);
    });

    this.group = new Uint8Array(count);
    this.isDrunk = new Uint8Array(count);
    this.seat = new Int32Array(count);
    this.price = new Float64Array(count);
    // What a hypothesis uses up or takes, see State.
    this.limit = new Int32Array(count);
    this.demon = new Int32Array(count);
    // A good source: its number, the good seats that may hold it for this hypothesis, and a number for
    // the two together.
    this.source = new Int32Array(count);
    this.holders = new Int32Array(count);
    this.holding = new Int32Array(count);
    this.target = new Int32Array(count);
    // The good players it says are outsiders behind a townsfolk claim, as bits: the drunk, the liars next to a
    // demon that poisons the nearest townsfolk, or the holder of an outsider that information names.
    this.concealed = new Int32Array(count);
    // The players marked sober that it says were not, as bits.
    this.doubted = new Int32Array(count);
    hypotheses.forEach((hypothesis, index) => {
      this.group[index] = groupOf(hypothesis);
      this.isDrunk[index] = hypothesis.kind === "drunk" || hypothesis.isDrunk ? 1 : 0;
      this.seat[index] = seats.find(hypothesis.seat);
      this.price[index] = isRuledOut(hypothesis, problem) ? Infinity : hypothesisCost(hypothesis);
      this.limit[index] = limits.numberOf(hypothesis.limit);
      this.demon[index] = demons.numberOf(hypothesis.demonRole);
      this.source[index] = sources.numberOf(hypothesis.goodRole);
      this.holders[index] = hypothesis.holders & problem.goodSeats;
      this.holding[index] = holdings.numberOf(hypothesis.goodRole ? `${hypothesis.goodRole}|${this.holders[index]}` : null);
      this.target[index] = targets.numberOf(hypothesis.repeats ? `${hypothesis.source}|${hypothesis.seat}` : null);
      this.doubted[index] = doubtedSeats(problem, index);
      this.concealed[index] = seatMask(hypothesis.kind === "drunk" ? [hypothesis.seat] : hypothesis.liars || []);
    });
    // By good source: the seats that would be lying about it, and whether it is an outsider.
    this.liars = new Int32Array(sources.count());
    this.outsider = new Uint8Array(sources.count());
    hypotheses.forEach(({ hidden, outsider }, index) => {
      if (this.source[index] >= 0) {
        this.liars[this.source[index]] = hidden ? problem.claimedSeats : 0;
        this.outsider[this.source[index]] = outsider ? 1 : 0;
      }
    });
    this.counts = {
      seats: seats.count(),
      observations: observations.count(),
      limits: limits.count(),
      demons: demons.count(),
      sources: sources.count(),
      holdings: holdings.count(),
      targets: targets.count(),
    };
  }
}

// Whether a scenario being tried (scenario.js) excludes the hypothesis from the start.
function isRuledOut({ id, minionRole }, { blocked, binding, successorSeat }) {
  if (blocked?.has(id)) {
    return true;
  }
  if (!binding || !minionRole) {
    return false;
  }

  const seat = binding[minionRole.roleId];
  return !seat || (hasPin(minionRole) && seat !== minionRole.pin) || Boolean(minionRole.restricted && seat === successorSeat);
}

function hasPin(minionRole) {
  return minionRole.pin !== null && minionRole.pin !== undefined;
}

/**
 * Incremental solver state: chosen hypotheses, running cost, and the rules that make a set
 * invalid (one poison target per source per night, game or trigger, one red herring per source, the
 * drunk cap, the outsider slots left for drunks and liars together, minion-role exclusivity, one demon role,
 * a different good player for each good source).
 * Every rule only ever forbids more as hypotheses are added, which keeps pruning valid.
 */
class State {
  constructor(problem, index) {
    const { counts } = index;
    this.problem = problem;
    this.index = index;
    this.chosen = new Uint8Array(problem.hypotheses.length);
    this.covered = new Int32Array(problem.items.length);
    this.cost = 0;
    // The drunks behind a townsfolk claim, and all of them.
    this.drunks = 0;
    this.allDrunks = 0;
    // The players the chosen hypotheses say are concealed outsiders, as bits, and what remove() puts back.
    this.outsiders = 0;
    this.outsidersBefore = [];
    // Likewise the players marked sober that they say were not: the charge for each is paid once.
    this.doubts = 0;
    this.doubtsBefore = [];
    // How many chosen hypotheses use each limit, poison target and demon role.
    this.limits = new Int32Array(counts.limits);
    this.targets = new Int32Array(counts.targets);
    this.demons = new Int32Array(counts.demons);
    this.demonCount = 0;
    // The good sources taken and, for each, the seats that can hold it for all its chosen hypotheses; how
    // many unexpected lies that takes (holders.js); what liesWith found out while these are taken, by
    // holding, or -1; and what remove() puts back.
    this.sources = [];
    this.holders = new Int32Array(counts.sources);
    this.lies = 0;
    this.answers = new Float64Array(counts.holdings).fill(-1);
    this.earlier = [];
    this.herringSources = new Set();
    this.roleRefs = new Map();
    this.rolePin = new Map();
    this.pinRefs = new Map();
    this.seatPin = new Map();
    this.restrictedRefs = new Map();
    // Scratch space of lowerBound, by seat, hypothesis and observation. An entry is current when its
    // stamp is the running number of the call.
    this.stamp = 0;
    this.bounds = new Float64Array(counts.seats);
    this.seatWide = new Float64Array(counts.seats);
    this.separate = new Float64Array(counts.seats);
    this.dearest = new Float64Array(counts.seats);
    this.nightStamp = new Int32Array(problem.hypotheses.length);
    this.reachStamp = new Int32Array(problem.hypotheses.length);
    this.reachSeats = new Int32Array(problem.hypotheses.length);
    this.observationStamp = new Int32Array(counts.observations);
    this.observationCost = new Float64Array(counts.observations);
    problem.fixed.forEach((fixed) => {
      this.add(fixed, this.marginal(fixed));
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
    if (successor === null || (!extra.restricted && !this.restrictedRefs.size)) {
      return true;
    }

    const restricted = new Set([...this.restrictedRefs.keys()]);
    if (extra.restricted) {
      restricted.add(extra.roleId);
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

  // How many unexpected lies the holders of good sources need once hypothesis `index` of a good source is
  // chosen too; Infinity when there are not enough players.
  liesWith(index) {
    // The bounds ask this again and again while the same sources are taken.
    const holding = this.index.holding[index];
    if (this.answers[holding] < 0) {
      this.answers[holding] = this.countLies(index);
    }
    return this.answers[holding];
  }

  countLies(index) {
    const { source, holders, liars, outsider } = this.index;
    const { hiddenOutsiders } = this.problem;
    const added = source[index];
    const taken = this.sources.includes(added);
    const seats = taken ? this.holders[added] & holders[index] : holders[index];
    if (!seats) {
      return Infinity;
    }
    if (taken && seats === this.holders[added]) {
      return this.lies;
    }
    if (this.sources.length === (taken ? 1 : 0)) {
      return seats & ~liars[added] || (outsider[added] && hiddenOutsiders) ? 0 : 1;
    }

    // When each may be held by as many honest players as there are sources, everybody finds one.
    const others = this.sources.filter((item) => item !== added);
    const isEasy = (item, seatsOf) => countSeats(seatsOf & ~liars[item]) > others.length;
    if (isEasy(added, seats) && others.every((item) => isEasy(item, this.holders[item]))) {
      return 0;
    }

    const character = (item, seatsOf) => ({ holders: seatsOf, liars: liars[item], outsider: outsider[item] });
    const characters = [...others.map((item) => character(item, this.holders[item])), character(added, seats)];
    return assignHolders(characters, hiddenOutsiders)?.lies ?? Infinity;
  }

  // Extra cost of adding hypothesis `index`; Infinity when it breaks a rule.
  marginal(index) {
    const least = this.leastCost(index);
    if (this.chosen[index] || least === Infinity) {
      return least;
    }
    const lies = this.index.source[index] < 0 ? 0 : this.liesWith(index) - this.lies;
    return least + COSTS.concealedSource * lies + this.doubtCost(index);
  }

  // What choosing hypothesis `index` adds for sober marks that nothing chosen doubts yet.
  doubtCost(index) {
    const doubted = this.index.doubted[index] & ~this.doubts;
    return doubted ? COSTS.markedSober * countSeats(doubted) : 0;
  }

  // The same without the charges for a lie and for a doubted mark. Each is paid for once, by whichever
  // hypothesis comes first, so the lower bounds cannot count it for each of them.
  leastCost(index) {
    if (this.chosen[index]) {
      return 0;
    }

    const { price, group, isDrunk, limit, demon, source, target, concealed } = this.index;
    if (
      price[index] === Infinity ||
      (limit[index] >= 0 && this.limits[limit[index]] > 0) ||
      (group[index] === DRUNK && this.drunks >= this.problem.maxDrunks) ||
      (isDrunk[index] && this.allDrunks >= this.problem.drunkRoles) ||
      (concealed[index] && countSeats(this.outsiders | concealed[index]) > this.problem.outsiderRoom) ||
      (demon[index] >= 0 && this.demonCount > 0 && !this.demons[demon[index]]) ||
      (source[index] >= 0 && this.liesWith(index) === Infinity)
    ) {
      return Infinity;
    }

    const { minionRole, seat } = this.problem.hypotheses[index];
    if (minionRole && !this.minionRoleAllowed(minionRole)) {
      return Infinity;
    }
    if (group[index] === HERRING && this.herringSources.has(seat)) {
      return Infinity;
    }
    return target[index] >= 0 && this.targets[target[index]] > 0 ? COSTS.poisonRepeatNight : price[index];
  }

  // Counts (step 1) or uncounts (step -1) what a chosen hypothesis uses up or takes.
  occupy(index, step) {
    const { group, isDrunk, limit, demon, target, covers } = this.index;
    covers[index].forEach((item) => {
      this.covered[item] += step;
    });
    if (group[index] === DRUNK) {
      this.drunks += step;
    }
    this.allDrunks += isDrunk[index] ? step : 0;
    if (limit[index] >= 0) {
      this.limits[limit[index]] += step;
    }
    if (target[index] >= 0) {
      this.targets[target[index]] += step;
    }
    // The first use of a role takes it, the last one frees it.
    if (demon[index] >= 0) {
      const uses = (this.demons[demon[index]] += step);
      this.demonCount += uses === (step > 0 ? 1 : 0) ? step : 0;
    }
  }

  // Narrows down who holds the good source of hypothesis `index`.
  takeSource(index) {
    const source = this.index.source[index];
    const { sources, holders, lies, answers } = this;
    this.earlier.push({ sources, holders: holders[source], lies, answers });
    this.lies = this.liesWith(index);
    const taken = sources.includes(source);
    const seats = this.index.holders[index] & (taken ? holders[source] : -1);
    if (!taken || seats !== holders[source]) {
      this.answers = new Float64Array(answers.length).fill(-1);
    }
    holders[source] = seats;
    this.sources = taken ? sources : [...sources, source];
  }

  // Undoes the last takeSource: hypotheses are removed in the reverse order.
  releaseSource(index) {
    const { sources, holders, lies, answers } = this.earlier.pop();
    this.sources = sources;
    this.holders[this.index.source[index]] = holders;
    this.lies = lies;
    this.answers = answers;
  }

  add(index, marginal) {
    const { minionRole, kind, seat } = this.problem.hypotheses[index];
    if (this.index.source[index] >= 0) {
      this.takeSource(index);
    }
    this.chosen[index] = 1;
    this.cost += marginal;
    this.occupy(index, 1);
    this.outsidersBefore.push(this.outsiders);
    this.outsiders |= this.index.concealed[index];
    this.doubtsBefore.push(this.doubts);
    this.doubts |= this.index.doubted[index];
    if (kind === "herring") {
      this.herringSources.add(seat);
    }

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
    const { minionRole, kind, seat } = this.problem.hypotheses[index];
    if (this.index.source[index] >= 0) {
      this.releaseSource(index);
    }
    this.chosen[index] = 0;
    this.cost -= marginal;
    this.occupy(index, -1);
    // Hypotheses are removed in the reverse order.
    this.outsiders = this.outsidersBefore.pop();
    this.doubts = this.doubtsBefore.pop();
    if (kind === "herring") {
      this.herringSources.delete(seat);
    }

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

  // Whether `candidate` may cover the failure of a seat (its number) on behalf of several seats: the
  // per-seat bounds cannot count it for one of them.
  isCrossSeat(candidate, itemSeat) {
    const { group, seat } = this.index;
    return group[candidate] === CROSS || (group[candidate] === DRUNK && seat[candidate] !== itemSeat);
  }

  // Lower bound, by seat, on covering what choosing hypothesis `index` would newly contradict: the
  // dearest of the seat's items, each covered as cheaply as possible. paid: the lowerBound call whose
  // reached hypotheses are free.
  exposures(index, paid = -1) {
    const seats = new Map();
    if (this.chosen[index]) {
      return seats;
    }

    this.index.exposes[index].forEach((itemIndex) => {
      const { when, need, candidates } = this.problem.items[itemIndex];
      const binds = when.every((condition) => condition === index || this.chosen[condition]);
      if (!binds || this.covered[itemIndex] >= need) {
        return;
      }

      const seat = this.index.itemSeat[itemIndex];
      let cheapest = Infinity;
      candidates.forEach((candidate) => {
        const free = this.reachStamp[candidate] === paid || this.isCrossSeat(candidate, seat);
        cheapest = Math.min(cheapest, free ? 0 : this.leastCost(candidate));
      });
      seats.set(seat, Math.max(seats.get(seat) || 0, cheapest));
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

  // The chosen hypotheses, and the free holders there is still room for: information that something else
  // explains, such as a drunk source, holds all the same if it can.
  chosenIndexes() {
    const added = this.problem.items.flatMap(({ truths = [], when = [] }) => {
      if (truths.some((index) => this.chosen[index]) || !when.every((index) => this.chosen[index])) {
        return [];
      }
      const index = truths.find(
        (candidate) =>
          isFree(this.problem, candidate) && this.marginal(candidate) === 0 && this.exposures(candidate).size === 0,
      );
      if (index === undefined) {
        return [];
      }
      this.add(index, 0);
      return [index];
    });
    const indexes = [];
    this.chosen.forEach((flag, index) => {
      if (flag) {
        indexes.push(index);
      }
    });
    added.reverse().forEach((index) => this.remove(index, 0));
    return indexes;
  }

  // Lower bound on the cost still needed. Seat-tied hypotheses belong to one source seat, so the
  // bounds of the seats add up. For one seat: either some seat-wide hypothesis (marked, drunk,
  // malfunction, a lasting poison) is used, or each failure is covered on its own, by one night's poison
  // (at least COSTS.poisonRepeatNight a night), a red herring (free after its dearest failure) or a
  // per-failure hypothesis; `unexplained` is always one, so the bound is finite. Requirements add nothing.
  // Seat-tied ones doubt no other seat's sober mark, so the charge for that belongs to the seat too: once,
  // not per failure. What cross-seat hypotheses may save is then taken off (crossSeatSaving).
  lowerBound() {
    const { problem, index, bounds, seatWide, separate, dearest } = this;
    this.stamp += 1;
    const { stamp } = this;
    const reach = [];
    seatWide.fill(Infinity);
    separate.fill(0);
    dearest.fill(0);
    for (let itemIndex = 0; itemIndex < problem.items.length; itemIndex += 1) {
      const seat = index.itemSeat[itemIndex];
      if (seat < 0 || this.isCovered(itemIndex)) {
        continue;
      }

      const { candidates } = problem.items[itemIndex];
      let single = Infinity;
      let cheapestEach = Infinity;
      let nights = false;
      for (const candidate of candidates) {
        const marginal = this.leastCost(candidate);
        if (marginal === Infinity) {
          continue;
        }

        const group = index.group[candidate];
        if (this.isCrossSeat(candidate, seat)) {
          this.reachSeat(candidate, seat, reach);
        } else if (group === WIDE || group === DRUNK) {
          seatWide[seat] = Math.min(seatWide[seat], marginal + this.doubtCost(candidate));
        } else {
          single = Math.min(single, marginal + this.doubtCost(candidate));
          if (group === HERRING) {
            cheapestEach = 0;
          } else if (group === NIGHT) {
            // Failures of one seat on one night share a poisoning: count the night once.
            cheapestEach = Math.min(cheapestEach, this.nightStamp[candidate] === stamp ? 0 : COSTS.poisonRepeatNight);
            nights = true;
          } else {
            cheapestEach = Math.min(cheapestEach, marginal);
          }
        }
      }
      if (nights) {
        candidates.forEach((candidate) => {
          this.nightStamp[candidate] = stamp;
        });
      }

      // A failure that a rule also contradicts is two items, and one hypothesis may cover both.
      const observation = index.itemObservation[itemIndex];
      const counted = this.observationStamp[observation] === stamp ? this.observationCost[observation] : 0;
      if (cheapestEach > counted) {
        this.observationStamp[observation] = stamp;
        this.observationCost[observation] = cheapestEach;
        separate[seat] += cheapestEach - counted;
      }
      dearest[seat] = Math.max(dearest[seat], single);
    }

    let total = 0;
    for (let seat = 0; seat < bounds.length; seat += 1) {
      bounds[seat] = Math.min(seatWide[seat], Math.max(separate[seat], dearest[seat]));
      total += bounds[seat];
    }
    // Every price is a whole number, and so is what remains to be paid.
    return reach.length ? Math.ceil(total - this.crossSeatSaving(reach) - 1e-9) : total;
  }

  // Notes for lowerBound that the cross-seat hypothesis `candidate` may cover a failure of `seat`.
  reachSeat(candidate, seat, reach) {
    if (this.reachStamp[candidate] !== this.stamp) {
      const own = this.index.group[candidate] === DRUNK ? this.index.seat[candidate] : -1;
      this.reachStamp[candidate] = this.stamp;
      this.reachSeats[candidate] = own >= 0 ? 1 << own : 0;
      reach.push(candidate);
    }
    this.reachSeats[candidate] |= 1 << seat;
  }

  // The most that cross-seat hypotheses (a global rule, a poisoning of several players, the drunk among
  // an observation's targets) can take off the sum of the seats' bounds: each may cover every seat it
  // reaches, for its own cost and that of what it contradicts. Only one demon role is in play, and
  // only so many drunks. reach: the hypotheses; reachSeats has the seats each may help, as bits.
  crossSeatSaving(reach) {
    const { bounds, index } = this;
    const drunksLeft = this.problem.maxDrunks - this.drunks;
    const exposed = reach.map((candidate) =>
      index.exposes[candidate].length ? this.exposures(candidate, this.stamp) : null,
    );
    const exposers = new Map();
    exposed.forEach((seats, position) => {
      const isDemon = index.demon[reach[position]] >= 0;
      const isDrunk = index.group[reach[position]] === DRUNK;
      seats?.forEach((cost, seat) => {
        const counts = exposers.get(seat) || { demon: 0, drunk: 0, holder: 0 };
        if (isDemon) {
          counts.demon = 1;
        } else if (isDrunk) {
          counts.drunk = Math.min(counts.drunk + 1, drunksLeft);
        } else {
          counts.holder += 1;
        }
        exposers.set(seat, counts);
      });
    });

    let saving = 0;
    const byDemon = new Map();
    const byDrunk = [];
    reach.forEach((candidate, position) => {
      const touched = this.reachSeats[candidate];
      let saved = -this.leastCost(candidate);
      for (let seat = 0; seat < bounds.length; seat += 1) {
        if (touched & (1 << seat)) {
          saved += bounds[seat];
        }
      }
      exposed[position]?.forEach((cost, seat) => {
        // One hypothesis may answer everything contradicted at a seat: those that may contradict it
        // together share its cost.
        const { demon, drunk, holder } = exposers.get(seat);
        const share = cost / (demon + drunk + holder);
        saved -= touched & (1 << seat) ? share : Math.max(0, share - bounds[seat]);
      });
      if (saved <= 0) {
        return;
      }

      if (index.demon[candidate] >= 0) {
        byDemon.set(index.demon[candidate], (byDemon.get(index.demon[candidate]) || 0) + saved);
      } else if (index.group[candidate] === DRUNK) {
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
function greedyCover(problem, index) {
  // Requirements first (so the greedy start does not spend the only drunk on a failure a costlier
  // hypothesis could explain and then miss a duplicate claim), then the most constrained items.
  const order = problem.items
    .map((item, position) => position)
    .sort(
      (left, right) =>
        (problem.items[left].seat === null ? 0 : 1) - (problem.items[right].seat === null ? 0 : 1) ||
        problem.items[left].candidates.length - problem.items[right].candidates.length,
    );
  const state = new State(problem, index);
  const rootCost = state.cost + state.lowerBound();
  const stuck = new Set();
  const nextOpen = () => order.find((item) => !stuck.has(item) && !state.isCovered(item));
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
      const reach = index.covers[candidate].filter((item) => !state.isCovered(item)).length;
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
    complete: order.every((item) => state.isCovered(item)),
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
function solveCover(problem, { nodeLimit = SOLVER_NODE_LIMIT, cutoff = Infinity } = {}) {
  let index = null;
  const indexed = () => (index ||= new ProblemIndex(problem));
  // Kept with the problem: the two passes over a world start from the same greedy cover.
  problem.greedy ||= greedyCover(problem, indexed());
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

  let best = greedy.complete ? { indexes: greedy.indexes, cost: greedy.cost } : null;
  let nodes = 0;
  let aborted = false;
  const state = new State(problem, indexed());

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

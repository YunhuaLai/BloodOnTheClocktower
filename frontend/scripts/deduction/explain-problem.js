// The hypothesis model shared by explain.js's candidate builder, solver and texts: the Problem
// (indexed hypotheses and the items they cover) and what each kind of hypothesis costs.
import { COSTS } from "./costs.js";

// Hypotheses that cover every failure of their seat at once.
const seatWideKinds = new Set(["marked", "drunk", "malfunction"]);
// Whether a candidate of `item` may cover failures of other seats too (a global rule, the drunk
// among an observation's targets): the solver's per-seat lower bound cannot count it for one seat.
function isCrossSeat(hypothesis, item) {
  return hypothesis.kind === "rule" || (hypothesis.kind === "drunk" && hypothesis.seat !== item.seat);
}

const fixedCosts = {
  marked: COSTS.markedMalfunction,
  drunk: COSTS.drunk,
  malfunction: COSTS.genericMalfunction,
  rule: COSTS.globalInfoRule,
  herring: COSTS.redHerring,
  setup: COSTS.setupModifier,
  succession: COSTS.succession,
  unexplained: COSTS.unexplained,
};

/**
 * Hypothesis catalogue for one world. Hypotheses are indexed; items list candidate indexes.
 * Hypothesis: { id, kind, seat, slot?, source?, minionRole?: { roleId, pin }, items: [itemIndex],
 * exposes: [itemIndex] }.
 * An item with `when` (hypothesis indexes) only needs covering once all of those are chosen: it is
 * something they contradict (a townsfolk's true information under a Vortox).
 * fixed: hypotheses always included (a setup modifier being tried).
 */
class Problem {
  constructor({ world = null, maxDrunks, minionCapacity, successorSeat = null }) {
    this.world = world;
    this.successorSeat = successorSeat;
    this.hypotheses = [];
    this.indexById = new Map();
    this.items = [];
    this.fixed = [];
    this.maxDrunks = maxDrunks;
    this.minionCapacity = minionCapacity;
    // Observation -> whether it can be false in the world (explain-candidates.js).
    this.deniable = new Map();
  }

  // Complete: drops what only building it needs, as thousands of problems are kept at a time.
  seal() {
    this.indexById = null;
    this.deniable = null;
    return this;
  }

  hypothesis(descriptor) {
    let index = this.indexById.get(descriptor.id);
    if (index === undefined) {
      index = this.hypotheses.length;
      this.hypotheses.push({ ...descriptor, items: [], exposes: [] });
      this.indexById.set(descriptor.id, index);
    }
    return index;
  }

  addItem(item) {
    const index = this.items.length;
    this.items.push(item);
    item.candidates.forEach((candidate) => this.hypotheses[candidate].items.push(index));
    item.when?.forEach((condition) => this.hypotheses[condition].exposes.push(index));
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

// poisoned(seat, night) by one malfunction_source role. restricted: the poisoning happens after a
// succession, so the successor (the demon by then) cannot be the minion doing it.
function poisonDescriptor(role, seat, slot, restricted) {
  return {
    id: `poison:${role.id}:${seat}:${slot.key}`,
    kind: "poison",
    seat,
    slot,
    source: role.id,
    sourceName: role.name,
    minionRole: role.type === "minion" ? { roleId: role.id, pin: null, restricted } : null,
  };
}

export { Problem, hypothesisCost, isCrossSeat, poisonDescriptor, seatWideKinds };

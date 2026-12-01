// The hypothesis model shared by explain.js's candidate builder, solver and texts: the Problem
// (indexed hypotheses and the items they cover) and what each kind of hypothesis costs.
import { COSTS } from "./costs.js";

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

export { Problem, crossSeatKinds, hypothesisCost, seatWideKinds };

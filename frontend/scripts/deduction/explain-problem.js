// The hypothesis model shared by explain.js's candidate builder, solver and texts: the Problem
// (indexed hypotheses and the items they cover) and what each kind of hypothesis costs.
import { COSTS } from "./costs.js";

// Hypotheses that may cover failures of their seat on several nights at once.
const seatWideKinds = new Set(["marked", "drunk", "malfunction"]);
function isSeatWide(hypothesis) {
  return seatWideKinds.has(hypothesis.kind) || Boolean(hypothesis.wide);
}

// Whether a candidate of `item` may cover failures of other seats too (a global rule, the drunk
// among an observation's targets, a poisoning of several players): the solver's per-seat lower bound
// cannot count it for one seat.
function isCrossSeat(hypothesis, item) {
  return (
    hypothesis.kind === "rule" ||
    Boolean(hypothesis.shared) ||
    (hypothesis.kind === "drunk" && hypothesis.seat !== item.seat)
  );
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
 * Hypothesis: { id, kind, seat, minionRole?: { roleId, pin }, demonRole?: roleId }; a poison hypothesis
 * also has the fields of malfunction-sources.js. Never changed once made: worlds share them.
 * demonRole: the hypothesis takes that role for the demon's character, and there is only one.
 * covers[index] / exposes[index]: the items hypothesis `index` covers / contradicts, while solving (link).
 * An item with `when` (hypothesis indexes) only needs covering once all of those are chosen: it is
 * something they contradict (a townsfolk's true information under a Vortox).
 * fixed: hypotheses always included (a setup modifier being tried).
 * hiddenCapacity: good players with an unknown claim, who may hold the hiddenRole of a poisoning.
 * malfunctions: observation -> the poisonings that could spoil it (malfunction-sources.js).
 */
class Problem {
  constructor({
    world = null,
    maxDrunks,
    minionCapacity,
    hiddenCapacity = 0,
    successorSeat = null,
    malfunctions = new Map(),
  }) {
    this.world = world;
    this.malfunctions = malfunctions;
    this.successorSeat = successorSeat;
    this.hypotheses = [];
    this.covers = null;
    this.exposes = null;
    this.indexById = new Map();
    this.items = [];
    this.fixed = [];
    this.maxDrunks = maxDrunks;
    this.minionCapacity = minionCapacity;
    this.hiddenCapacity = hiddenCapacity;
    // Observation -> whether it can be false in the world (explain-candidates.js).
    this.deniable = new Map();
  }

  // Complete: drops what only building it needs, as thousands of problems are kept at a time.
  seal() {
    this.indexById = null;
    this.deniable = null;
    this.malfunctions = null;
    return this;
  }

  hypothesis(descriptor) {
    let index = this.indexById.get(descriptor.id);
    if (index === undefined) {
      index = this.hypotheses.length;
      this.hypotheses.push(descriptor);
      this.indexById.set(descriptor.id, index);
    }
    return index;
  }

  addItem(item) {
    const index = this.items.length;
    this.items.push(item);
    return index;
  }

  // covers and exposes are larger than all the rest, so they exist only while solving.
  link() {
    if (this.covers) {
      return;
    }

    this.covers = this.hypotheses.map(() => []);
    this.exposes = this.hypotheses.map(() => []);
    this.items.forEach((item, index) => {
      item.candidates.forEach((candidate) => this.covers[candidate].push(index));
      item.when?.forEach((condition) => this.exposes[condition].push(index));
    });
  }

  unlink() {
    this.covers = null;
    this.exposes = null;
  }
}

// A misregistration costs per affected observation: little when the target claims the
// misregistering role (a Recluse claim announces it), as much as a poisoning when it needs a hidden
// minion to hold that role (a Spy). A poisoning has its own price (malfunction-sources.js).
function hypothesisCost(hypothesis) {
  if (hypothesis.kind === "poison") {
    return hypothesis.price;
  }

  if (hypothesis.kind === "misregister") {
    return hypothesis.minionRole ? COSTS.misregisterHidden : COSTS.misregisterClaimed;
  }

  return fixedCosts[hypothesis.kind];
}

export { Problem, hypothesisCost, isCrossSeat, isSeatWide };

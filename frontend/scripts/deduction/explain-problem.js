// The hypothesis model shared by explain.js's candidate builder, solver and texts: the Problem
// (indexed hypotheses and the items they cover) and what each kind of hypothesis costs.
import { COSTS } from "./costs.js";

// Hypotheses that may cover failures of their seat on several nights at once.
const seatWideKinds = new Set(["marked", "drunk", "malfunction"]);
function isSeatWide(hypothesis) {
  return seatWideKinds.has(hypothesis.kind) || Boolean(hypothesis.wide);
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
 * An item with `when` (hypothesis indexes) only needs covering once all of those are chosen: it is
 * something they contradict (a townsfolk's true information under a Vortox).
 * fixed: hypotheses always included (a setup modifier being tried).
 * goodSeats, claimedSeats: who is good in the world, and who claims something, as bits (holders.js). They
 * say who may hold the goodRole of a poisoning. hiddenOutsiders: how many outsiders seem to claim something
 * else, whatever is chosen.
 * outsiderRoom: how many good players may be outsiders without saying so, drunks included.
 * malfunctions: the poisonings that could spoil an observation (malfunction-sources.js).
 */
class Problem {
  constructor({
    world = null,
    maxDrunks,
    outsiderRoom = Infinity,
    minionCapacity,
    goodSeats = 0,
    claimedSeats = 0,
    hiddenOutsiders = 0,
    successorSeat = null,
    malfunctions = null,
  }) {
    this.world = world;
    this.malfunctions = malfunctions;
    this.successorSeat = successorSeat;
    this.hypotheses = [];
    this.indexById = new Map();
    this.items = [];
    this.fixed = [];
    this.maxDrunks = maxDrunks;
    this.outsiderRoom = outsiderRoom;
    this.minionCapacity = minionCapacity;
    this.goodSeats = goodSeats;
    this.claimedSeats = claimedSeats;
    this.hiddenOutsiders = hiddenOutsiders;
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

export { Problem, hypothesisCost, isSeatWide };

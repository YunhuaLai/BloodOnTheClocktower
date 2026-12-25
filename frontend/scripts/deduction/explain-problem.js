// The hypothesis model shared by explain.js's candidate builder, solver and texts: the Problem
// (indexed hypotheses and the items they cover) and what each kind of hypothesis costs.
import { COSTS } from "./costs.js";
import { seatMask } from "./holders.js";

// Hypotheses that may cover failures of their seat on several nights at once.
const seatWideKinds = new Set(["marked", "drunk", "malfunction", "lie"]);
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
 * Hypothesis: { id, kind, seat, minionRole?: { roleId, pin }, demonRole?: roleId, limit?, liars? }; a poison
 * hypothesis also has the fields of malfunction-sources.js. limit: only one hypothesis may use each. liars:
 * good players it says are outsiders behind a townsfolk claim.
 * A holder hypothesis ({ role, price }) says that `seat` has the character some information names: a good
 * player who claims another one, for a price, or a minion, who then is no other minion, for nothing. claimants:
 * the good players who claim that character, who must then be somebody else. isDrunk: it is the drunk's.
 * A liar hypothesis ({ price }) is a good player, whoever it is, who does not say who they are.
 * A lie hypothesis ({ price }) says that the evil `seat` made up information that might hold: free when they told
 * another lie, which is charged for elsewhere (explain.js).
 * Hypotheses are never changed once made: worlds share them.
 * demonRole: the hypothesis takes that role for the demon's character, and there is only one.
 * An item with `when` (hypothesis indexes) only needs covering once all of those are chosen: it is
 * something they contradict (a townsfolk's true information under a Vortox).
 * An item with `truths` is information that holds in the world if somebody holds the character it names. These
 * are the candidates that make it so (a holder, the drunk); with none of them chosen it is wrong. With `lie` (a
 * hypothesis index) its source is evil.
 * fixed: hypotheses always included (a setup modifier being tried).
 * goodSeats, claimedSeats: who is good in the world, and who claims something, as bits (holders.js). They
 * say who may hold the goodRole of a poisoning. hiddenOutsiders: how many outsiders seem to claim something
 * else, whatever is chosen.
 * maxDrunks: how many may be the drunk behind a townsfolk claim. drunkRoles: how many drunks there are at all.
 * outsiderRoom: how many good players may be outsiders without saying so, drunks included.
 * soberSeats: the good players marked sober, as bits (doubtedSeats).
 * absentRoles: the ids of minions who are not in play in the setup being tried (explain-candidates.js setupCandidates).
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
    soberSeats = 0,
    successorSeat = null,
    absentRoles = null,
    drunkRoles = Infinity,
    malfunctions = null,
  }) {
    this.world = world;
    this.malfunctions = malfunctions;
    this.successorSeat = successorSeat;
    this.absentRoles = absentRoles;
    this.drunkRoles = drunkRoles;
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
    this.soberSeats = soberSeats;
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
  if (["poison", "holder", "liar", "lie"].includes(hypothesis.kind)) {
    return hypothesis.price;
  }

  if (hypothesis.kind === "misregister") {
    return hypothesis.minionRole ? COSTS.misregisterHidden : COSTS.misregisterClaimed;
  }

  return fixedCosts[hypothesis.kind];
}

/** `seat` is the drunk: not the character they claim, nor any other a holder hypothesis would have them be. */
function drunkDescriptor(seat) {
  return { id: `drunk:${seat}`, kind: "drunk", seat, limit: `character:${seat}` };
}

/** The id of the hypothesis that `seat` is `role`, whatever they claim. */
function holderId(role, seat) {
  return `holder:${role.id}:${seat}`;
}

const impairments = new Set(["drunk", "malfunction", "poison"]);

/**
 * The seats marked sober that hypothesis `index` says were drunk or poisoned, as bits. Each costs
 * COSTS.markedSober once, however many of the chosen hypotheses say so. One that hits several players
 * (`shared`) says it of those whose information it may explain.
 */
function doubtedSeats(problem, index) {
  const { kind, seat, shared } = problem.hypotheses[index];
  if (!problem.soberSeats || !impairments.has(kind)) {
    return 0;
  }

  const hit = shared ? problem.items.filter((item) => item.candidates.includes(index)).map((item) => item.seat) : [seat];
  return seatMask(hit.filter((victim) => victim !== null)) & problem.soberSeats;
}

/** Whether hypothesis `index` only says what the information itself does: which minion somebody is. */
function isFree(problem, index) {
  const { kind, role } = problem.hypotheses[index];
  return kind === "holder" && role.type === "minion";
}

export { Problem, doubtedSeats, drunkDescriptor, holderId, hypothesisCost, isFree, isSeatWide };

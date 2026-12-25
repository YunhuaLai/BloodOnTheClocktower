// Every number the world ranking uses lives here (design doc 4.1).
// The values are tuned against tests/deduction-baseline.test.js: change one, rerun all of it.

const COSTS = {
  // Hypotheses (explain.js). Seat-level ones are charged once, however many failures they explain.
  markedMalfunction: 1, // the user marked this seat drunk/poisoned
  // Added once for a seat the user marked sober (清), when some hypothesis says it was drunk or poisoned after
  // all. Not ruled out: the mark may only say how the player is now, set after they recovered.
  markedSober: 2,
  drunk: 8, // drunk(seat): unreliable all game; takes an outsider slot (doc start value 6)
  poisonFirstNight: 8, // poisoned(seat, night): first night a source poisons this target
  poisonRepeatNight: 3, // each further night the same source poisons the same target
  // A malfunction_source that hits every possible victim at once, charged once for all of them. A demon's
  // (No Dashii) is a guess at which demon is in play, like a Vortox; a good player's (Minstrel) leaves
  // nothing to guess once someone claims the role and the trigger happened.
  demonHitsNeighbours: 8,
  claimedHitsEveryone: 2,
  // Instead of poisonFirstNight, when the source's victims die the next night (Pukka) and this one did.
  // A victim who lived is no evidence against it: Bad Moon Rising has many ways to save them.
  poisonVictimDied: 6,
  // Added once per good source (Philosopher) that nobody claims and nobody without a claim can be: a good
  // player hides that they are it. With one poisoning it comes to 12, a little more than genericMalfunction.
  // Not charged for an outsider when too few players say they are one: somebody seems to hide it anyway
  // (missingOutsiders in constraints.js).
  concealedSource: 4,
  // Added for each good player who says they are a townsfolk and whom an effect on the nearest townsfolk (No
  // Dashii) must pass over: an outsider who hides it. Charged even when an outsider seems to be missing:
  // that one hides somewhere does not say it is this player.
  concealedNeighbour: 4,
  // holder(seat, role): information names a good character at somebody who says they are another good one.
  // Once per player. They lied, were changed, or it was written down wrong: all rarer than a poisoning.
  // liar: the same for somebody unknown, when the claims do not fit a setup that information names.
  concealedCharacter: 16,
  // misregister, per affected piece of information: the target claims a misregistering role
  // (Recluse), or a hidden minion holds one (Spy).
  misregisterClaimed: 2,
  misregisterHidden: 8,
  // Generic "may malfunction" (once per seat): the pool has a poison_drunk role without
  // worldEffects, or the seat's notes mention drunk/poison. Dearer than a known source.
  genericMalfunction: 10,
  globalInfoRule: 8, // a global_info_rule demon (Vortox) makes townsfolk information false: once
  // red_herring(source, seat): this good seat is the source's red herring, once per source. One always
  // exists, so it is cheaper than a poisoning; not by more, as which seat it is remains a guess: at 6 or
  // less it ties or undercuts the three-night poisoning in poisoned-repeat.
  redHerring: 7,
  setupModifier: 0, // a setup_modifier role (Baron) in play; it still takes a minion seat
  succession: 4, // a demon_succession (Imp star-pass, Scarlet Woman) after the demon died
  unexplained: 30, // per failure no hypothesis can explain

  // Evil sources are not constrained by their information; a small, per-source preference for
  // worlds where more recorded information holds, with everybody who they say they are.
  // Doc start value 4: too cheap once misregistration and succession open more alternatives (an
  // evil Fortune Teller + a hidden Spy undercut a three-night poisoning in poisoned-repeat).
  evilFalseInfo: 8,

  // Manual judgements on the players page.
  manualGoodButEvil: 18,
  manualEvilButGood: 16,
  manualSuspectMatch: -3,
  manualSuspectMismatch: 3,

  // Claimed role versus the seat's place in the world.
  claimedDemonNotDemon: 24,
  claimedMinionNotMinion: 16,
  claimedGoodButEvil: 4,
};

// Branch-and-bound node budget per world; past it explain.js keeps the best solution found so far
// (at worst the greedy one) and flags the result.
const SOLVER_NODE_LIMIT = 4000;

// Worlds whose explanation cost cannot come within this of the best world's are not searched
// exactly (scorer.js): they keep the greedy cost and are flagged approximate.
const SOLVER_EXACT_MARGIN = 30;

// Search nodes for a whole analysis, spent on the most promising worlds first (scorer.js).
const SOLVER_TOTAL_NODE_LIMIT = 100000;
// How many worlds, the most promising ones, keep their problems between the two passes (about 25 KB
// each). The others build them again: slower, same result.
const SOLVER_CACHED_WORLDS = 4000;

// Summary weights (summary.js): a world weighs exp(-(cost - best) / SUMMARY_TEMPERATURE).
const SUMMARY_TEMPERATURE = 6;

export {
  COSTS,
  SOLVER_CACHED_WORLDS,
  SOLVER_EXACT_MARGIN,
  SOLVER_NODE_LIMIT,
  SOLVER_TOTAL_NODE_LIMIT,
  SUMMARY_TEMPERATURE,
};

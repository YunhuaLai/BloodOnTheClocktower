// Every number the world ranking uses lives here (design doc 4.1).
// The values are tuned against tests/deduction-baseline.test.js: change one, rerun all of it.

const COSTS = {
  // Hypotheses (explain.js). Each is charged once, however many failures it explains.
  markedMalfunction: 1, // the user marked this seat drunk/poisoned
  drunk: 6, // drunk(seat): the seat's information is unreliable for the whole game
  poisonFirstNight: 8, // poisoned(seat, night): first night a source poisons this target
  poisonRepeatNight: 3, // each further night the same source poisons the same target
  misregister: 3, // misregister: per affected piece of information
  hintedMalfunction: 10, // a seat whose notes mention drunk/poison may malfunction (once per seat)
  vortoxFalseInfo: 8, // per observation, as before stage 2, while Vortox is judged by name
  gatekeyCorrectInfo: 18, // per observation, as before stage 2
  unexplained: 30, // per failure no hypothesis can explain

  // Evil sources are not constrained by their information; a small, per-source preference for
  // worlds where more recorded information holds.
  evilFalseInfo: 4,

  // Manual judgements on the players page.
  manualGoodButEvil: 18,
  manualEvilButGood: 16,
  manualSuspectMatch: -3,
  manualSuspectMismatch: 3,

  // Claimed role versus the seat's place in the world.
  claimedDemonNotDemon: 24,
  claimedMinionNotMinion: 16,
  claimedGoodButEvil: 4,

  // Soft until demon succession is modelled.
  deadDemon: 22,
};

// Branch-and-bound node budget per world; past it explain.js keeps the best solution found so far
// (at worst the greedy one) and flags the result.
const SOLVER_NODE_LIMIT = 4000;

// Worlds whose explanation cost cannot come within this of the best world's are not searched
// exactly (scorer.js): they keep the greedy cost and are flagged approximate.
const SOLVER_EXACT_MARGIN = 60;

// Search nodes for a whole analysis, spent on the most promising worlds first (scorer.js).
const SOLVER_TOTAL_NODE_LIMIT = 200000;

module.exports = {
  COSTS,
  SOLVER_EXACT_MARGIN,
  SOLVER_NODE_LIMIT,
  SOLVER_TOTAL_NODE_LIMIT,
};

// Summary over every feasible world (design doc 4.4): how much of the weighted world mass puts each
// seat on the evil team or makes it the current demon, and which observations split the worlds.
//
// Weight of a world: exp(-(cost - best) / SUMMARY_TEMPERATURE), best = cheapest feasible world.
// These are shares among feasible worlds weighted by explanation cost, not probabilities.
// Shares are not rounded: a seat that is evil in some feasible world must not read as 0%.
// Worlds past the solver budget (scorer.js evaluateAll) keep their greedy cost, an upper bound, and
// its feasibility; they are far behind the best world, so their weight is negligible.
const { SUMMARY_TEMPERATURE } = require("./costs");

const SIGNAL_LIMIT = 4;
// Observations that hold in (almost) every or (almost) no weighted world do not split anything.
const SIGNAL_MIN_SHARE = 0.01;

/**
 * @param evaluated - every evaluated world: { world, cost, feasible, trueObservations }
 * @param players - the analysed players (seats)
 * @param observations - every observation
 * @returns {{ seatSummary, signals, feasibleCount, infeasibleCount, totalWeight }}
 *   seatSummary: { [seat]: { evilShare, demonShare } } over feasible worlds (empty when none);
 *   signals: up to SIGNAL_LIMIT observations whose weighted share of holding is closest to 50%:
 *   [{ observation, trueShare, trueCount, falseCount, swing }] (counts are over feasible worlds).
 */
function summarizeWorlds(evaluated, players, observations) {
  const feasible = evaluated.filter((result) => result.feasible);
  const infeasibleCount = evaluated.length - feasible.length;
  const seatSummary = {};
  if (!feasible.length) {
    return { seatSummary, signals: [], feasibleCount: 0, infeasibleCount, totalWeight: 0 };
  }

  const best = Math.min(...feasible.map((result) => result.cost));
  const seats = players.map((player) => Number(player.seat));
  const evilWeight = new Map(seats.map((seat) => [seat, 0]));
  const demonWeight = new Map(seats.map((seat) => [seat, 0]));
  const observationIndex = new Map(observations.map((observation, index) => [observation.id, index]));
  const trueWeight = new Float64Array(observations.length);
  const trueCount = new Int32Array(observations.length);
  let totalWeight = 0;

  feasible.forEach((result) => {
    const weight = Math.exp(-(result.cost - best) / SUMMARY_TEMPERATURE);
    totalWeight += weight;
    result.world.evilSeats.forEach((seat) => {
      evilWeight.set(Number(seat), (evilWeight.get(Number(seat)) || 0) + weight);
    });
    demonWeight.set(Number(result.world.demonSeat), (demonWeight.get(Number(result.world.demonSeat)) || 0) + weight);
    result.trueObservations.forEach((observation) => {
      const index = observationIndex.get(observation.id);
      if (index !== undefined) {
        trueWeight[index] += weight;
        trueCount[index] += 1;
      }
    });
  });

  seats.forEach((seat) => {
    seatSummary[seat] = {
      evilShare: evilWeight.get(seat) / totalWeight,
      demonShare: demonWeight.get(seat) / totalWeight,
    };
  });

  const signals = observations
    .map((observation, index) => {
      const trueShare = trueWeight[index] / totalWeight;
      return {
        observation,
        trueShare,
        trueCount: trueCount[index],
        falseCount: feasible.length - trueCount[index],
        swing: Math.abs(trueShare - 0.5),
      };
    })
    .filter((item) => item.trueShare >= SIGNAL_MIN_SHARE && item.trueShare <= 1 - SIGNAL_MIN_SHARE)
    .sort((left, right) => left.swing - right.swing)
    .slice(0, SIGNAL_LIMIT);

  return { seatSummary, signals, feasibleCount: feasible.length, infeasibleCount, totalWeight };
}

module.exports = {
  summarizeWorlds,
};

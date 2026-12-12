// Count a world once per possible answer, even when several mechanisms yield it.
export function partition(worlds, answers) {
  const counts = {};
  for (const world of worlds) {
    for (const answer of new Set(answers(world))) counts[answer] = (counts[answer] || 0) + 1;
  }
  return {counts,worst:Math.max(0,...Object.values(counts))};
}

export function candidateCounts(players,evaluated) {
  const worlds = evaluated.filter(r => r.feasible).map(r => r.world);
  const seats = players.map(p => Number(p.seat));
  const alignment = [], fortune = [], slayer = [];
  for (const [i,seat] of seats.entries()) {
    alignment.push({seat,...partition(worlds,w => [w.evilSeats.includes(seat) ? "邪恶" : "善良"])});
    if (players[i].status === "alive") slayer.push({seat,...partition(worlds,w => [w.demonSeat === seat ? "死亡" : "存活"])});
    for (const second of seats.slice(i + 1)) {
      const pair = [seat,second];
      fortune.push({seat:pair.join("、"),...partition(worlds,w => {
        if (pair.includes(w.demonSeat) || pair.includes(w.succession?.fromSeat)) return ["是"];
        // A good target can be the red herring. We don't assign that role.
        return pair.some(s => !w.evilSeats.includes(s)) ? ["是","否"] : ["否"];
      })});
    }
  }
  const byWorst = (a,b) => a.worst-b.worst;
  return {total:worlds.length,alignment:alignment.sort(byWorst),slayer:slayer.sort(byWorst),
    fortune:fortune.sort(byWorst)};
}

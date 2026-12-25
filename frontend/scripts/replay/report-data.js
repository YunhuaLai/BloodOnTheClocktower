import { findRoleByName } from "../deduction/role-names.js";

// Join by stable player id. Ambiguous alignments or unrecorded transitions
// cannot establish that the engine ruled out the real world.
export function matchTruth(restored, settlement, roles, audit) {
  const players = restored.players.filter(p => !p.isTraveller && p.seatType !== "traveller");
  if (!players.length || !audit?.length || !settlement?.players?.length) return null;
  const type = name => findRoleByName(name, roles)?.type;
  const evil = [], initial = [], final = [];
  for (const player of players) {
    const info = settlement.players.find(row => row.id === player.id);
    if (!info || !["good","evil"].includes(info.initialAlignment) ||
        info.initialAlignment !== info.finalAlignment || !type(info.initialRole) || !type(info.finalRole)) return null;
    if (info.initialAlignment === "evil") evil.push(player.seat);
    if (type(info.initialRole) === "demon") initial.push(player);
    if (type(info.finalRole) === "demon") final.push(player);
  }
  if (initial.length !== 1) return null;
  const from = initial[0];
  // The old Imp retains its character after succession.
  const successors = final.filter(p => p.id !== from.id);
  const to = successors.length === 1 ? successors[0] : final.length === 1 ? final[0] : null;
  if (!to || !evil.includes(from.seat) || !evil.includes(to.seat)) return null;
  const demon = from.status === "alive" || from.seat === to.seat ? from.seat : to.seat;
  if (from.seat !== to.seat && from.status === "unclear") return null;
  const match = audit.find(w => w.initial === from.seat && w.demon === demon &&
    w.evil.length === evil.length && evil.every(s => w.evil.includes(s)));
  if (match) return match;
  return {feasible:false, reasons:[evil.length !== audit[0].evil.length ?
    "实际邪恶人数与当前开局配置不符" : "实际身份变化不在当前继任模型中"],failures:[]};
}

export function votes(restored) {
  if (restored.phaseType !== "day") return [];
  const day = restored.dayRecords.find(d => Number(d.dayNumber) === restored.phaseNumber);
  return (day?.nominations || []).map(n => ({
    from:Number(n.nominatorSeat) || null, to:Number(n.nomineeSeat) || null,
    voters:Array.isArray(n.voterSeats) ? n.voterSeats.map(Number).filter(Number.isInteger) : [],
  }));
}

// Explicit output fields only, even if the shared snapshot gains metadata later.
export function publicRow(restored, result) {
  const row = {phaseType:restored.phaseType,phaseNumber:restored.phaseNumber};
  if (restored.unavailable || !result) return {...row,missing:true};
  return {...row, votes:votes(restored), count:result.feasibleCount, approximate:Boolean(result.approximateCount),
    seats:restored.players.map(p => ({
      seat:Number(p.seat),status:p.status,claim:p.claim,
      demon:result.seatSummary[p.seat]?.demonShare ?? null,
      evil:result.seatSummary[p.seat]?.evilShare ?? null,
    }))};
}

export function turningPoints(rows) {
  const points = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i-1], b = rows[i];
    if (a.missing || b.missing) continue;
    if (!a.count || !b.count) {
      if (a.count !== b.count) points.push({index:i,conflict:b.count ? "冲突解除" : "出现冲突"});
      continue;
    }
    const delta = b.seats.reduce((sum,p) => sum + Math.abs((p.demon ?? 0) -
      (a.seats.find(q => q.seat === p.seat)?.demon ?? 0)),0) / 2;
    if (delta > 1e-10) points.push({index:i,delta});
  }
  return points.sort((a,b) => (b.delta ?? 2) - (a.delta ?? 2)).slice(0,3);
}

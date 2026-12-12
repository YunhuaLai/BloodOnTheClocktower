// Only structured settlement fields are publishable. Private reflection and
// storyteller notes stay on the sender's device or in their full backup.
const text = value => typeof value === "string" ? value : "";
const team = value => ["good","evil"].includes(value) ? value : "";

export function readTruth(payload) {
  const data = payload?.settlement;
  if (payload?.type !== "botc-truth" || payload.version !== 1 || !text(payload.id) ||
      !Array.isArray(data?.players) || !data.players.length || data.players.length > 100) throw Error("结算格式无效");
  const ids = new Set();
  const players = data.players.map(p => {
    if (!text(p?.id) || ids.has(p.id) || !Number.isInteger(p.seat) || p.seat < 1) throw Error("结算玩家无效");
    ids.add(p.id);
    return { id:p.id, seat:p.seat, initialRole:text(p.initialRole), finalRole:text(p.finalRole),
      initialAlignment:team(p.initialAlignment), finalAlignment:team(p.finalAlignment),
      changes:text(p.changes), impairment:text(p.impairment) };
  });
  return { type:"botc-truth", version:1, id:payload.id,
    settlement:{ players, winner:team(data.winner), reason:text(data.reason), bluffs:text(data.bluffs) } };
}

export function publishTruth(game) {
  if (game.mode !== "storyteller" || !game.endedAt) throw Error("只有已结束的说书人对局可发布结算");
  return readTruth({ type:"botc-truth", version:1, id:game.id, settlement:game.settlement });
}

export function mergeTruth(game, payload) {
  const { id, settlement } = readTruth(payload);
  if (!game?.endedAt || game.id !== id || game.players.length !== settlement.players.length ||
      !settlement.players.every(p => game.players.some(g => g.id === p.id))) {
    throw Error("需有相同对局 ID、玩家匹配且已结束的本机对局");
  }
  const players = game.players.map(p => ({
    ...settlement.players.find(s => s.id === p.id), seat:p.seat,
  }));
  return { ...game, settlement:{ ...game.settlement, ...settlement, players } };
}

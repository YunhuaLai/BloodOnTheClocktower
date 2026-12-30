import { getClaimRoleOptions, getGameScript } from "../deduction/claims.js";
import { indexRolesByName, normalizeMatchText } from "../deduction/role-names.js";

const list = value => Array.isArray(value) ? value : [];
const team = value => value === "good" || value === "evil";
const text = value => typeof value === "string" ? value.trim() : "";

function bump(map, label, won) {
  const row = map.get(label) || { label, count:0, known:0, wins:0 };
  row.count++;
  if (won != null) {
    row.known++;
    if (won) row.wins++;
  }
  map.set(label,row);
}

// 按名字认这一局里的角色：不同板子有同名的角色，先找本局能用的，再找全库（every，全库的 indexRolesByName）。
export function rolesOfGame(game, every, catalog, scripts) {
  const hasPool = game.scriptMode === "custom" || getGameScript(game,{ scripts });
  const own = indexRolesByName(hasPool ? getClaimRoleOptions(game,{ roles:catalog, scripts }) : []);
  const get = name => own.get(name) || every.get(name);
  return { get, has:name => Boolean(get(name)) };
}

// 这一局的板子现在叫什么：先按编号认，改过名的板子新旧对局才算在一行。没有编号的按完整的名字认，en 里留着旧名字；
// 不用 getGameScript，它会把「瞒天过海」认成「瞒天过海v8」。自选角色的局，名字是自己起的，不认。
function indexScripts(scripts) {
  const byId = new Map(scripts.map(script => [script.id, script]));
  const byName = new Map();
  for (const field of ["en","name"]) for (const script of scripts) {
    const name = normalizeMatchText(script[field]);
    if (name) byName.set(name,script);
  }
  return game => {
    const stored = text(game.scriptName);
    if (game.scriptMode === "custom" || game.scriptMode === "free") return stored;
    return (byId.get(game.scriptId) || byName.get(normalizeMatchText(stored)))?.name || stored;
  };
}

// 结束阶段保存的「我的推测」是否猜中恶魔：true / false；身份不完整或推测不唯一时为 null。成就（achievements/catalog.js）也用它。
export function judgement(game, truth, roles, end) {
  const index = end.phaseNumber * 2 + Number(end.phaseType === "day");
  const snapshot = game.phaseSnapshots?.[index];
  if (!Array.isArray(snapshot?.players) || snapshot.players.length !== game.players.length ||
      truth.length !== game.players.length || !truth.length ||
      new Set(truth.map(p => p?.id)).size !== truth.length) return null;
  const demon = name => roles.get(name)?.type === "demon";
  if (truth.some(p => !p?.id || !roles.has(p.finalRole) || !snapshot.players.some(s => s?.id === p.id))) return null;
  const actual = truth.filter(p => demon(p.finalRole));
  const guesses = snapshot.players.filter(p => p?.guessedRole === "恶魔" || demon(p?.guessedRole));
  if (actual.length !== 1 || guesses.length !== 1) return null;
  return guesses[0].id === actual[0].id;
}

export function summarize(games, catalog, storyteller = false, scripts = []) {
  const everyRole = indexRolesByName(catalog);
  const nameScript = indexScripts(scripts);
  const stats = { count:0, excluded:0, wins:0, known:0, nominations:0, votes:0, targets:0,
    deaths:0, survival:0, rounds:0, guesses:0, hits:0, good:0,
    scripts:new Map(), characters:new Map(), teams:new Map(), partners:new Map(), pairs:new Map() };
  for (const game of games) {
    if ((game.mode === "storyteller") !== storyteller) continue;
    const winner = game.settlement?.winner;
    if (!game.endedAt || !team(winner)) { stats.excluded++; continue; }
    stats.count++;
    const roles = rolesOfGame(game,everyRole,catalog,scripts);
    if (winner === "good") stats.good++;
    const players = list(game.players);
    const self = !storyteller && players.find(p => p.seat === game.selfSeat);
    const truth = list(game.settlement.players);
    const row = self && truth.find(p => p?.id && p.id === self.id);
    const won = team(row?.finalAlignment) ? row.finalAlignment === winner : null;
    if (won !== null) {
      stats.known++;
      if (won) stats.wins++;
      bump(stats.teams,row.finalAlignment,won);
    }
    bump(stats.scripts,nameScript(game) || "未选剧本",storyteller ? winner === "good" : won);
    const role = text(row?.initialRole);
    if (role) bump(stats.characters,roles.get(role)?.name || role,won);
    const names = new Set(players.filter(p => p !== self).map(p => text(p.name)).filter(Boolean));
    for (const name of names) bump(stats.partners,name,won);
    const sorted = [...names].sort();
    sorted.forEach((name,i) => {
      for (const other of sorted.slice(i+1)) bump(stats.pairs, name + "、" + other, won);
    });
    for (const day of list(game.dayRecords)) {
      for (const n of list(day?.nominations)) {
        if (!(Number(n?.nomineeSeat) > 0)) continue;
        if (storyteller || Number(n.nominatorSeat) === self?.seat) stats.nominations++;
        if (Number(n.nomineeSeat) === self?.seat) stats.targets++;
        const votes = new Set(list(n.voterSeats).map(Number).filter(s => Number.isInteger(s) && s > 0));
        stats.votes += storyteller ? votes.size : Number(votes.has(self?.seat));
      }
    }
    if (!self) continue;
    const end = game.furthestPhase || game;
    const correct = judgement(game,truth,roles,end);
    if (correct !== null) {
      stats.guesses++;
      if (correct) stats.hits++;
    }
    if (self.isTraveller || self.seatType === "traveller" || self.joinedDay > 1) continue;
    const death = self.status === "alive" ? null : self.death;
    const at = self.status === "alive" ? end : death;
    if (!Number.isInteger(at?.phaseNumber) || at.phaseNumber < 1 || !["day","night"].includes(at.phaseType)) continue;
    stats.survival++;
    stats.rounds += at.phaseNumber - Number(at.phaseType === "night");
    if (death && death.phaseType === "night" && death.phaseNumber === 1) stats.deaths++;
  }
  return stats;
}

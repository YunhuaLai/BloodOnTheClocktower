// 成就：条目定义、从对局笔记和成长档案里算出的事实、解锁记录的合并。
// 这里只有纯函数，不碰 DOM 和 localStorage（读写在 store.js，提示在 notify.js，成就墙在 render.js）。
//
// 口径和「详细统计」（statistics/summary.js）一致：胜负、阵营看赛后结算里自己那一行的最终阵营和胜方，
// 恶魔判断沿用同一个 judgement。只算玩家视角的对局；说书人对局只计入「说书」一组。
// 解锁是永久的：条件满足的那天记进 unlocked，之后删了对局也不会收回。
import { isDeadStatus } from "../deduction/deaths.js";
import { judgement } from "../statistics/summary.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const team = value => value === "good" || value === "evil";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const ACHIEVEMENT_GROUPS = [
  { id: "notes", label: "记录" },
  { id: "results", label: "胜负" },
  { id: "roles", label: "角色" },
  { id: "deduction", label: "推理" },
  { id: "storyteller", label: "说书" },
  { id: "social", label: "车队" },
];

// glyph 是成就徽章上的一个字；target 是进度条的终点，value(facts) 是当前进度。
const count = (key, target = 1) => ({ target, value: facts => facts[key] });

export const ACHIEVEMENTS = [
  { id: "first-note", group: "notes", glyph: "记", title: "初次记录", description: "创建第一局对局笔记", ...count("games") },
  { id: "notes-10", group: "notes", glyph: "笔", title: "笔耕不辍", description: "累计记录 10 局对局", ...count("games", 10) },
  { id: "notes-50", group: "notes", glyph: "楼", title: "钟楼常客", description: "累计记录 50 局对局", ...count("games", 50) },
  { id: "scripts-5", group: "notes", glyph: "本", title: "博览群本", description: "在 5 个不同的剧本里记录对局", ...count("scripts", 5) },
  { id: "classics", group: "notes", glyph: "典", title: "三大经典", description: "暗流涌动、黯月初升、梦殒春宵各记录一局", ...count("classics", 3) },
  { id: "big-table", group: "notes", glyph: "满", title: "座无虚席", description: "记录一局 15 人及以上的对局（含旅行者）", ...count("bigTable") },

  { id: "first-win", group: "results", glyph: "胜", title: "旗开得胜", description: "以玩家身份赢下一局", ...count("wins") },
  { id: "good-wins", group: "results", glyph: "光", title: "正义之光", description: "以善良阵营获胜 5 次", ...count("goodWins", 5) },
  { id: "evil-wins", group: "results", glyph: "暗", title: "暗夜主宰", description: "以邪恶阵营获胜 5 次", ...count("evilWins", 5) },
  { id: "win-streak", group: "results", glyph: "连", title: "连战连捷", description: "连续赢下 3 局", ...count("winStreak", 3) },
  { id: "dead-win", group: "results", glyph: "魂", title: "虽死犹胜", description: "死亡后所在阵营仍然获胜", ...count("deadWins") },
  { id: "demon-win", group: "results", glyph: "魔", title: "恶魔降临", description: "以恶魔身份获胜", ...count("demonWins") },
  { id: "turncoat", group: "results", glyph: "倒", title: "阵营倒戈", description: "一局里最终阵营和初始阵营不同", ...count("turned") },

  { id: "roles-5", group: "roles", glyph: "面", title: "千面玩家", description: "扮演过 5 个不同角色", ...count("roles", 5) },
  { id: "roles-20", group: "roles", glyph: "变", title: "百变之身", description: "扮演过 20 个不同角色", ...count("roles", 20) },
  { id: "all-types", group: "roles", glyph: "象", title: "四象俱全", description: "镇民、外来者、爪牙、恶魔各扮演过一次", ...count("roleTypes", 4) },
  { id: "traveller", group: "roles", glyph: "旅", title: "远道而来", description: "扮演过旅行者", ...count("travellers") },

  { id: "puzzle-1", group: "deduction", glyph: "谜", title: "初破谜题", description: "解开一道每日推理", ...count("puzzles") },
  { id: "puzzle-7", group: "deduction", glyph: "七", title: "七日侦探", description: "累计解开 7 道每日推理", ...count("puzzles", 7) },
  { id: "puzzle-streak", group: "deduction", glyph: "日", title: "日日不辍", description: "连续 3 天解开每日推理", ...count("puzzleStreak", 3) },
  { id: "demon-hit", group: "deduction", glyph: "眼", title: "火眼金睛", description: "对局结束时「我的推测」猜中恶魔", ...count("demonHits") },
  { id: "demon-hit-5", group: "deduction", glyph: "察", title: "洞若观火", description: "猜中恶魔 5 次", ...count("demonHits", 5) },

  { id: "storyteller-1", group: "storyteller", glyph: "夜", title: "执掌夜幕", description: "以说书人身份记录一局", ...count("storyteller") },
  { id: "storyteller-10", group: "storyteller", glyph: "主", title: "夜幕之主", description: "以说书人身份记录 10 局", ...count("storyteller", 10) },

  { id: "friends-3", group: "social", glyph: "友", title: "固定车队", description: "在「好友与固定车队」里保存 3 位常用玩家", ...count("friends", 3) },
];

// 怎样算数，成就墙上「怎么解锁」的补充说明。
export const ACHIEVEMENT_NOTES = [
  "胜负、阵营和猜中恶魔要在赛后结算里填好胜方和自己的最终阵营、身份，和「详细统计」同一口径。",
  "扮演过的角色：结算里自己的初始或最终身份，加上角色图鉴里标为「玩过」的。",
  "已解锁的成就会一直保留；成就和每日推理一样只存在当前浏览器的这个玩家空间。",
];

const CLASSICS = new Map([["s001", "s001"], ["暗流涌动", "s001"], ["s002", "s002"], ["黯月初升", "s002"], ["s003", "s003"], ["梦殒春宵", "s003"]]);
// 全部角色 / 自选角色（以及它们的旧名）只是角色来源，不是剧本。
const ROLE_SOURCES = new Set(["全部角色", "自选角色", "自由模式", "自定义角色池"]);
const MAIN_TYPES = ["townsfolk", "outsider", "minion", "demon"];

function scriptKey(game) {
  const id = text(game.scriptId);
  const name = text(game.scriptName);
  if (CLASSICS.has(id) || CLASSICS.has(name)) return CLASSICS.get(id) || CLASSICS.get(name);
  if (id) return id;
  return name && game.scriptMode !== "free" && !ROLE_SOURCES.has(name) ? "name:" + name : "";
}

function longestRun(values) {
  let best = 0;
  let run = 0;
  for (const value of values) {
    run = value ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

function dayNumber(day) {
  return Math.round(Date.parse(day + "T00:00:00Z") / 86400000);
}

function longestDayStreak(days) {
  const numbers = [...new Set(days.map(dayNumber).filter(Number.isFinite))].sort((a, b) => a - b);
  let best = numbers.length ? 1 : 0;
  let run = best;
  for (let i = 1; i < numbers.length; i++) {
    run = numbers[i] === numbers[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

// games：对局笔记；club：成长档案（每日推理 days、角色图鉴 book）；catalog：角色目录；friends：常用玩家人数。
export function collectFacts({ games = [], club = {}, catalog = [], friends = 0 } = {}) {
  const roles = new Map();
  for (const role of list(catalog)) {
    if (!role?.id) continue;
    roles.set(role.id, role);
    if (role.name && !roles.has(role.name)) roles.set(role.name, role);
  }
  const facts = {
    games: 0, storyteller: 0, scripts: 0, classics: 0, bigTable: 0,
    wins: 0, goodWins: 0, evilWins: 0, winStreak: 0, deadWins: 0, demonWins: 0, turned: 0,
    roles: 0, roleTypes: 0, travellers: 0,
    puzzles: 0, puzzleStreak: 0, demonHits: 0,
    friends: Math.max(0, Number(friends) || 0),
  };
  const scripts = new Set();
  const played = new Set();
  const results = [];
  // 同一场小队对局，说书人那份（team-<场次>）和玩家自己建的那份（seat-team-<场次>）都在一个账号里：只算一局。
  const hosted = new Set(list(games).filter(game => game?.mode === "storyteller").map(game => game.id));
  for (const game of list(games)) {
    if (!game || typeof game !== "object") continue;
    if (!hosted.has(/^seat-(team-[0-9a-f-]{36})/.exec(game.id)?.[1])) facts.games++;
    if (game.mode === "storyteller") facts.storyteller++;
    const players = list(game.players);
    if (players.length >= 15) facts.bigTable = 1;
    const script = scriptKey(game);
    if (script) scripts.add(script);
    if (game.mode === "storyteller" || !game.endedAt) continue;

    const self = players.find(p => p?.seat === game.selfSeat);
    if (!self) continue;
    const truth = list(game.settlement?.players);
    const winner = game.settlement?.winner;
    if (team(winner) && Array.isArray(game.players) && judgement(game, truth, roles, game.furthestPhase || game) === true) facts.demonHits++;
    const row = self.id ? truth.find(p => p?.id === self.id) : null;
    if (!row) continue;
    const ownRoles = [row.initialRole, row.finalRole].map(name => roles.get(text(name))).filter(Boolean);
    for (const role of ownRoles) played.add(role.id);
    if (team(row.initialAlignment) && team(row.finalAlignment) && row.initialAlignment !== row.finalAlignment) facts.turned++;

    if (!team(winner) || !team(row.finalAlignment)) continue;
    const won = row.finalAlignment === winner;
    results.push({ at: Date.parse(game.endedAt) || 0, won });
    if (!won) continue;
    facts.wins++;
    if (winner === "good") facts.goodWins++;
    else facts.evilWins++;
    // 解锁收不回来，只认确定的：状态「?」不算死亡；换过身份的看最终身份（没填最终身份才看初始）。
    if (isDeadStatus(self.status)) facts.deadWins++;
    if (roles.get(text(row.finalRole) || text(row.initialRole))?.type === "demon") facts.demonWins++;
  }
  for (const [id, status] of Object.entries(club?.book && typeof club.book === "object" ? club.book : {})) {
    if (status === "玩过" && roles.has(id)) played.add(roles.get(id).id);
  }
  const types = new Set([...played].map(id => roles.get(id)?.type));
  const days = list(club?.days).filter(day => typeof day === "string" && DATE.test(day));
  facts.scripts = scripts.size;
  facts.classics = [...scripts].filter(id => ["s001", "s002", "s003"].includes(id)).length;
  facts.winStreak = longestRun(results.sort((a, b) => a.at - b.at).map(r => r.won));
  facts.roles = played.size;
  facts.roleTypes = MAIN_TYPES.filter(type => types.has(type)).length;
  facts.travellers = Number(types.has("traveller"));
  facts.puzzles = new Set(days).size;
  facts.puzzleStreak = longestDayStreak(days);
  return facts;
}

// 存档里的解锁记录：{ 成就 id: "YYYY-MM-DD" }。不认识的 id 也留着（新版本加的成就，回到旧页面不丢）。
export function cleanUnlocked(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([id, day]) => id && typeof day === "string" && DATE.test(day)));
}

// 算出每个成就的状态，并把今天新满足的记进 unlocked。
// saved：{ unlocked, seen }（seen 是已在成就墙上看过的 id）；today：本地日期 "YYYY-MM-DD"，不给就只算不记。
// 返回 items（按定义顺序）、unlocked（合并后的解锁记录）、fresh（这次新解锁的条目）。
export function computeAchievements(facts, saved = {}, today = "") {
  const unlocked = cleanUnlocked(saved?.unlocked);
  const seen = new Set(list(saved?.seen));
  const fresh = new Set();
  const items = ACHIEVEMENTS.map(({ value, ...meta }) => {
    const raw = Math.max(0, Math.floor(Number(value(facts || {})) || 0));
    if (raw >= meta.target && !unlocked[meta.id] && DATE.test(today)) {
      unlocked[meta.id] = today;
      fresh.add(meta.id);
    }
    const unlockedAt = unlocked[meta.id] || "";
    const isUnlocked = Boolean(unlockedAt) || raw >= meta.target;
    return { ...meta, current: Math.min(raw, meta.target), unlocked: isUnlocked, unlockedAt, isNew: isUnlocked && !seen.has(meta.id) };
  });
  return { items, unlocked, fresh: items.filter(item => fresh.has(item.id)) };
}

// 最近解锁的几项：日期新的在前，同一天里难的（定义靠后的）在前。
export function recentAchievements(items, limit = 3) {
  return items.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.unlocked)
    .sort((a, b) => b.item.unlockedAt.localeCompare(a.item.unlockedAt) || b.index - a.index)
    .slice(0, limit)
    .map(({ item }) => item);
}

// 下一个目标：没解锁的里面完成比例最高的；都还没开始就取第一个没解锁的。
export function nextAchievement(items) {
  const locked = items.filter(item => !item.unlocked);
  return locked.reduce((best, item) => !best || item.current / item.target > best.current / best.target ? item : best, null);
}

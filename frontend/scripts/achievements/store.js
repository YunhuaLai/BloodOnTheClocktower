// 成长档案（每日推理、角色图鉴、成就解锁记录）在 localStorage 里的存取，按玩家空间分开。
// 键沿用最早的 "player-profile:v1:<空间>:club"；旧存档没有 unlocked / seen，读出来补成空的。
// 首页也用它看今天的每日推理做没做，所以不引用别的模块。

/** 本机日期的写法，localDay 返回的就是它。 */
export const isDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

// 存档里的解锁记录：{ 成就 id: "YYYY-MM-DD" }。不认识的 id 也留着（新版本加的成就，回到旧页面不丢）。
export function cleanUnlocked(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([id, day]) => id && isDay(day)));
}

/** 解开过的每日推理是哪几天：当天解开的在 days，补做的往日题只在 puzzles 里（见 puzzle/puzzle-store.js）。 */
export function solvedPuzzleDays({ days, puzzles } = {}) {
  const records = puzzles && typeof puzzles === "object" ? puzzles : {};
  const late = Object.keys(records).filter(day => isDay(records[day]?.solved));
  return [...new Set([...(Array.isArray(days) ? days : []), ...late])].filter(isDay);
}

export function clubKey(space) {
  return "player-profile:v1:" + (space || "guest") + ":club";
}

// 没有存档返回空档案；存档坏了抛错（调用方决定怎么提示，不要拿空档案覆盖它）。
export function readClub(key) {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return { days: [], book: {}, unlocked: {}, seen: [] };
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.days) || !data.book || typeof data.book !== "object") throw new Error("成长档案格式有误");
  return {
    ...data,
    unlocked: cleanUnlocked(data.unlocked),
    seen: Array.isArray(data.seen) ? data.seen.filter(id => typeof id === "string") : [],
  };
}

// 每次都从存储里重读再改：另一个标签页结束对局时记下的解锁不会被这里的旧副本盖掉。
// change 原样返回传进来的档案就表示没有改动，不写存储。
export function updateClub(key, change) {
  const current = readClub(key);
  const next = change(current);
  if (next !== current) window.localStorage.setItem(key, JSON.stringify(next));
  return next;
}

export function localDay(date = new Date()) {
  return date.toLocaleDateString("sv-SE");
}

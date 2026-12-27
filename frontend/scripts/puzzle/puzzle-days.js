// 每日推理哪一天做哪一题。首页的入口也用它，所以保持很小，不引用题库。
// 日期一律写成 "2026-12-25"，是玩家本机的日期（achievements/store.js 的 localDay）。

// 第 1 题那天，周一。上线后不能改：改了，做过的题和日期就对不上了。
export const FIRST_DAY = "2026-12-21";

const STARS = [1, 1, 2, 2, 2, 3, 3]; // 周一到周日
const DAY_MS = 86400000;

const count = (day) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** 这一天的题是第几道，从 0 数起；第一天之前是负数，不是日期（包括 2 月 31 日）就是 NaN。 */
export function puzzleIndex(day) {
  const index = /^\d{4}-\d{2}-\d{2}$/.test(day) ? count(day) - count(FIRST_DAY) : NaN;
  return Number.isInteger(index) && dayOfPuzzle(index) === day ? index : NaN;
}

export function dayOfPuzzle(index) {
  return new Date((count(FIRST_DAY) + index) * DAY_MS).toISOString().slice(0, 10);
}

/** 难度，一到三颗星。 */
export const starsOf = (day) => STARS[puzzleIndex(day) % 7];
export const starName = (day) => `${"一二三"[starsOf(day) - 1]}星`;

/** 12 月 25 日，周五 */
export function describeDay(day) {
  const [, month, date] = day.split("-").map(Number);
  const weekday = ((puzzleIndex(day) % 7) + 7) % 7;
  return { date: `${month} 月 ${date} 日`, weekday: `周${"一二三四五六日"[weekday]}` };
}

/** 到今天为止连着解开了几天；今天还没解开时，算到昨天。 */
export function currentStreak(days, today) {
  const solved = new Set(days);
  const last = puzzleIndex(today) - (solved.has(today) ? 0 : 1);
  let streak = 0;
  while (solved.has(dayOfPuzzle(last - streak))) streak += 1;
  return streak;
}

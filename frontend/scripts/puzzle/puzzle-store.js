// 每日推理的进度，存在成长档案里（achievements/store.js，按玩家空间分开，只在这个浏览器）：
//   days     当天解开的日子，连续天数看它（换成真角色谜题之前就有，旧记录照算）
//   puzzles  按日期记每道题：{ marks, tries, hints, solved, revealed }
//              marks     每个座位一个字：. 没标、g 善良、m 爪牙、d 恶魔
//              tries     交过几次答案；hints 看过几条提示
//              solved    哪天解开的；revealed 看过答案，这道题就不再算解开
import { clubKey, localDay, readClub, solvedPuzzleDays, updateClub } from "../achievements/store.js";
import { currentStreak, puzzleIndex } from "./puzzle-days.js";

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// 写坏了的条目当没做过。
function readPuzzles(club) {
  const puzzles = isObject(club.puzzles) ? club.puzzles : {};
  return Object.fromEntries(Object.entries(puzzles).filter(([, progress]) => isObject(progress)));
}

/** 一道题的进度，没做过是空的。 */
export function readProgress(space, day) {
  return readOverview(space).puzzles[day] || {};
}

/** { days, puzzles, streak, total }。档案坏了或读不到就当没有记录，页面照样能玩。 */
export function readOverview(space, today = localDay()) {
  try {
    const club = readClub(clubKey(space));
    return { days: club.days, puzzles: readPuzzles(club), streak: currentStreak(club.days, today), total: solvedPuzzleDays(club).length };
  } catch {
    return { days: [], puzzles: {}, streak: 0, total: 0 };
  }
}

/** 改一道题的进度，返回是否存下了（存储满了、档案坏了都存不下）。 */
export function saveProgress(space, day, change) {
  try {
    updateClub(clubKey(space), (club) => {
      const puzzles = readPuzzles(club);
      return { ...club, puzzles: { ...puzzles, [day]: { ...puzzles[day], ...change } } };
    });
    return true;
  } catch {
    return false;
  }
}

/** 解开了一道题。onTime：是不是当天的题当天做的，只有这样才算进连续天数。 */
export function saveSolved(space, day, onTime, today = localDay()) {
  try {
    updateClub(clubKey(space), (club) => {
      const puzzles = readPuzzles(club);
      return {
        ...club,
        days: onTime ? [...new Set([...club.days, day])] : club.days,
        puzzles: { ...puzzles, [day]: { ...puzzles[day], solved: today } },
      };
    });
    return true;
  } catch {
    return false;
  }
}

/** 当天的题：题目打开着过了零点，再给一天，免得差几分钟断了连续。 */
export function countsAsOnTime(day, openedOn, today = localDay()) {
  return openedOn === day && puzzleIndex(today) - puzzleIndex(day) <= 1;
}

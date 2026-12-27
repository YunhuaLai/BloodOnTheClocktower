// 「我的」主页和成就那一屏：按当前空间的对局和成长档案算出每个成就到哪里了（catalog.js 算，store.js 存）。
import { ensureNotesState } from "../notes-state.js";
import { profiles } from "../notes/notes-roster.js";
import { state } from "../state.js";
import { collectFacts, computeAchievements } from "./catalog.js";
import { clubKey, localDay, readClub, updateClub } from "./store.js";

function countPlayers(space) {
  try {
    return profiles(space).length;
  } catch {
    return 0;
  }
}

/**
 * 重算一遍，把今天新满足的记下来；seen：还没看过的也记成看过了，只有真的给人看到时才这么做。
 * 返回 { items, fresh, facts, club }：fresh 是这次新解锁的，club 是成长档案。档案坏了时抛错。
 */
export function refreshAchievements(space, { seen = false } = {}) {
  const key = clubKey(space);
  const { games } = ensureNotesState();
  let result;
  const compute = (club, today) => {
    const facts = collectFacts({ games, club, catalog: state.roles, scripts: state.scripts, friends: countPlayers(space) });
    result = { ...computeAchievements(facts, club, today), facts, club };
  };
  const saved = readClub(key);
  try {
    updateClub(key, (club) => {
      compute(club, localDay());
      const unseen = seen ? result.items.filter((item) => item.isNew).map((item) => item.id) : [];
      return result.fresh.length || unseen.length ? { ...club, unlocked: result.unlocked, seen: [...club.seen, ...unseen] } : club;
    });
  } catch {
    // 存不进去，或另一个标签页刚把档案写坏：照常显示，只是这次不记。
    compute(saved, "");
  }
  return result;
}

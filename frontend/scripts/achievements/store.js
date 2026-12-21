// 成长档案（每日推理、角色图鉴、成就解锁记录）在 localStorage 里的存取，按玩家空间分开。
// 键沿用最早的 "player-profile:v1:<空间>:club"；旧存档没有 unlocked / seen，读出来补成空的。
import { cleanUnlocked } from "./catalog.js";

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

// 首页和「我的」页上的每日推理入口。首页每次都加载它，所以不引用题库和求解器。
import { localDay } from "../achievements/store.js";
import { describeDay, puzzleIndex, starsOf } from "./puzzle-days.js";
import { readOverview } from "./puzzle-store.js";

export function renderStars(day) {
  const stars = starsOf(day);
  return `<span class="puzzle-stars" role="img" aria-label="难度 ${stars} 星，最高 3 星">${"★".repeat(stars)}<i>${"★".repeat(3 - stars)}</i></span>`;
}

function describeState({ solved, revealed, marks, tries, hints }) {
  if (solved) return { done: true, action: "已解开" };
  if (revealed) return { done: true, action: "看讲解" };
  return { done: false, action: marks || tries || hints ? "接着做" : "开始推理" };
}

/** 今天这道题的入口。space 是玩家空间，进度和连续天数按它读。 */
export function renderPuzzleCard(space, today = localDay()) {
  const index = puzzleIndex(today);
  if (!(index >= 0)) return ""; // 设备的日期比第一题还早，或者读不出来
  const { puzzles, streak } = readOverview(space, today);
  const { done, action } = describeState(puzzles[today] || {});
  const { date, weekday } = describeDay(today);
  return `<a class="puzzle-card${done ? " is-done" : ""}" data-day="${today}" href="/puzzle" data-link>
    <span class="puzzle-card-body">
      <strong>第 ${index + 1} 题 ${renderStars(today)}</strong>
      <span>${date}，${weekday}${streak ? ` · 连续 ${streak} 天` : ""}</span>
      <span>${done ? "明天有新的一道，往日的题也可以补做。" : "听一桌人各说各的，找出谁是恶魔、谁是爪牙。"}</span>
    </span>
    <span class="puzzle-card-action">${action}</span>
  </a>`;
}

/** 页面开着过了一夜，切回来时把入口换成新的一天。 */
export function refreshPuzzleCard(space) {
  const card = document.querySelector(".puzzle-card");
  if (card && card.dataset.day !== localDay()) card.outerHTML = renderPuzzleCard(space);
}

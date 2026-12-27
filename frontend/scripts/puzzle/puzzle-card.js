// 首页（renderHomePuzzle）和「我的」页（renderPuzzleCard）上的每日推理入口。首页每次都加载它，所以不引用题库和求解器。
import { localDay } from "../achievements/store.js";
import { icon } from "../icons.js";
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

const PITCH = "听一桌人各说各的，找出谁是恶魔、谁是爪牙。";

/** 今天这道题和做到哪里了。设备的日期比第一题还早，或者读不出来时没有。 */
function readToday(space, today) {
  const index = puzzleIndex(today);
  if (!(index >= 0)) return null;
  const { puzzles, streak } = readOverview(space, today);
  return { number: index + 1, streak, progress: puzzles[today] || {} };
}

/** 今天这道题的入口。space 是玩家空间，进度和连续天数按它读。 */
export function renderPuzzleCard(space, today = localDay()) {
  const puzzle = readToday(space, today);
  if (!puzzle) return "";
  const { number, streak, progress } = puzzle;
  const { done, action } = describeState(progress);
  const { date, weekday } = describeDay(today);
  return `<a class="puzzle-card${done ? " is-done" : ""}" data-day="${today}" href="/puzzle" data-link>
    <span class="puzzle-card-body">
      <strong>第 ${number} 题 ${renderStars(today)}</strong>
      <span>${date}，${weekday}${streak ? ` · 连续 ${streak} 天` : ""}</span>
      <span>${done ? "明天有新的一道，往日的题也可以补做。" : PITCH}</span>
    </span>
    <span class="puzzle-card-action">${action}</span>
  </a>`;
}

// count 个点，从正上方起绕一圈。
const around = (count, radius) =>
  Array.from({ length: count }, (_, at) => {
    const angle = (2 * Math.PI * at) / count;
    return [Math.sin(angle), -Math.cos(angle)].map((part) => Number((part * radius).toFixed(1)));
  });
const ticks = (points, inner) => points.map(([x, y]) => `M${x} ${y}L${(x * inner).toFixed(1)} ${(y * inner).toFixed(1)}`).join("");
const seats = (radius, size) => around(9, radius).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${size}"/>`).join("");

// 钟面，只是装饰：手机上一个小的，宽屏上一个大的，中间写第几题（home.css 按屏幕宽度显示一个）。
const SMALL_DIAL = `<svg class="home-dial home-dial--small" viewBox="-32 -32 64 64" aria-hidden="true"><circle class="home-dial-line" r="31"/><g class="home-dial-seats">${seats(23, 4)}</g><path class="home-dial-hand" d="M0 0V-14"/></svg>`;
const FACE = `<path class="home-dial-minutes" d="${ticks(around(60, 159), 155 / 159)}"/><path class="home-dial-hours" d="${ticks(around(12, 159), 151 / 159)}"/><g class="home-dial-seats">${seats(116, 9)}</g>`;

/** 首页上的入口：手机上是一行，宽屏上是一栏。做到哪里、连续几天，有得说才写。 */
export function renderHomePuzzle(space, today = localDay()) {
  const puzzle = readToday(space, today);
  if (!puzzle) return "";
  const { number, streak, progress } = puzzle;
  const { done, action } = describeState(progress);
  const isStarted = done || action === "接着做";
  const stars = `${"一二三"[starsOf(today) - 1]}星`;
  const state = [isStarted ? action : "", streak ? `连续 ${streak} 天` : ""].filter(Boolean).join("，");
  return `<section class="home-puzzle" data-day="${today}" aria-labelledby="homePuzzleTitle">
    ${SMALL_DIAL}
    <div class="home-puzzle-head"><h2 id="homePuzzleTitle">每日推理</h2><p>第 ${number} 题，${stars}</p></div>
    <p class="home-puzzle-pitch">${done ? "明天有新的一道，往日的题也可以补做。" : PITCH}</p>
    <svg class="home-dial home-dial--large" viewBox="-160 -160 320 320" aria-hidden="true">${FACE}<circle class="home-dial-centre" r="52"/><text y="2">第 ${number} 题</text><text class="home-dial-stars" y="26">${stars}</text></svg>
    <a href="/puzzle" data-link>谁是恶魔，谁是爪牙？</a>
    ${state ? `<p class="home-puzzle-state">${state}</p>` : ""}
    ${icon("next")}
  </section>`;
}

/** 页面开着过了一夜，切回来时把入口换成新的一天。 */
export function refreshPuzzleCard(space) {
  [[".puzzle-card", renderPuzzleCard], [".home-puzzle", renderHomePuzzle]].forEach(([selector, render]) => {
    const entry = document.querySelector(selector);
    if (entry && entry.dataset.day !== localDay()) entry.outerHTML = render(space);
  });
}

// 成就那一屏（profile/achievements.js）的内容：下一个目标、筛选、徽章，和点开一枚徽章后写的话。
import { renderTabs } from "../profile/layout.js";
import { escapeHtml as h } from "../utils.js";
import { ACHIEVEMENT_NOTES, nextAchievement, recentAchievements } from "./catalog.js";

const FILTERS = [
  { id: "all", label: "全部", matches: () => true },
  { id: "unlocked", label: "已解锁", matches: (item) => item.unlocked },
  { id: "locked", label: "未解锁", matches: (item) => !item.unlocked },
];

/** 圆环从正上方起画多少。radius 是线的中间。 */
function ring(radius, item) {
  const length = 2 * Math.PI * radius;
  const done = item.current / item.target;
  return `<circle class="badge-track" r="${radius}"/>${done ? `<circle class="badge-arc" r="${radius}" stroke-dasharray="${(length * done).toFixed(1)} ${length.toFixed(1)}"/>` : ""}`;
}

/** 徽章：解锁了是实心的，没解锁的画着做到哪里。中间是一个字。 */
export function renderMedal(item) {
  return `<span class="badge-medal${item.unlocked ? " is-unlocked" : ""}" aria-hidden="true">
    ${item.unlocked ? "" : `<svg viewBox="-33 -33 66 66">${ring(30, item)}</svg>`}<b>${h(item.glyph)}</b></span>`;
}

const progress = (item) => (item.target > 1 ? `${item.current} / ${item.target}` : "");

function describeStatus(item) {
  if (item.unlocked) return item.unlockedAt ? `解锁于 ${item.unlockedAt}` : "已解锁";
  return progress(item) || "未解锁";
}

function renderBadge(item, open) {
  return `<li><button type="button" class="badge${item.unlocked ? " is-unlocked" : ""}" data-achievement="${h(item.id)}" aria-expanded="${item.id === open}" aria-controls="achievementDetail">
    ${renderMedal(item)}
    <strong>${h(item.title)}${item.isNew ? '<em class="badge-new">新</em>' : ""}</strong>
    ${item.unlocked || !progress(item) ? "" : `<small aria-hidden="true">${progress(item)}</small>`}
    <span class="visually-hidden">，${h(item.description)}，${describeStatus(item)}</span>
  </button></li>`;
}

/** 点开的那一枚，写在屏幕底部。 */
export function renderAchievementDetail(item) {
  return `${renderMedal(item)}
    <div><strong>${h(item.title)}</strong><p>${h(item.description)}</p><small>${describeStatus(item)}</small></div>`;
}

function renderNext(items) {
  const next = nextAchievement(items);
  if (!next) return '<p class="me-text">全部解锁了，了不起！</p>';
  return `<section class="next-achievement" aria-label="下一个目标">
    ${renderMedal(next)}
    <div><p>下一个目标</p><h2>${h(next.title)}</h2><p>${h(next.description)}${progress(next) && `（${progress(next)}）`}</p></div>
  </section>`;
}

/** items：computeAchievements(...).items；filter：all / unlocked / locked；open：点开着的那一枚。 */
export function renderAchievements(items, { filter = "all", open = "", facts } = {}) {
  // 已解锁的按时间排，最近的在前；其余的按定义的顺序，同一组的挨着。
  const shown = filter === "unlocked" ? recentAchievements(items, items.length) : items.filter(FILTERS.find(({ id }) => id === filter).matches);
  const tabs = FILTERS.map(({ id, label, matches }) => ({ id, label: `${label} ${items.filter(matches).length}` }));
  const isEmpty = !items.some((item) => item.unlocked);
  return `
    ${renderNext(items)}
    ${isEmpty ? '<p class="me-text">还没有解锁成就。记录第一局对局，或者先试试<a href="/puzzle" data-link>每日推理</a>。</p>' : ""}
    ${renderTabs("筛选成就", tabs, filter, "data-achievement-filter")}
    ${shown.length ? `<ul class="badges">${shown.map((item) => renderBadge(item, open)).join("")}</ul>`
      : `<p class="me-text">${filter === "unlocked" ? "还没有解锁的成就。" : "全部解锁了，了不起！"}</p>`}
    <div class="achievement-notes">
      ${facts ? `<p>解开谜题 ${facts.puzzles} 道，玩过角色 ${facts.roles} 个。</p>` : ""}
      <ul>${ACHIEVEMENT_NOTES.map((note) => `<li>${h(note)}</li>`).join("")}</ul>
    </div>`;
}

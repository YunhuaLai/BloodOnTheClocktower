// 「我的」页成长档案里的成就墙：总进度、最近解锁、下一个目标，和按组排好的全部成就（可筛选）。
import { ACHIEVEMENT_GROUPS, ACHIEVEMENT_NOTES, nextAchievement, recentAchievements } from "./catalog.js";
import { escapeHtml as h } from "../utils.js";

export const ACHIEVEMENT_FILTERS = [
  { id: "all", label: "全部" },
  { id: "unlocked", label: "已解锁" },
  { id: "locked", label: "未解锁" },
];

const newTag = item => item.isNew ? '<em class="achievement-new">新</em>' : "";

function status(item) {
  if (item.unlocked) return `<span class="achievement-status">${item.unlockedAt ? "解锁于 " + h(item.unlockedAt) : "已解锁"}</span>`;
  if (item.target === 1) return '<span class="achievement-status">未解锁</span>';
  return `<span class="achievement-status"><progress max="${item.target}" value="${item.current}" aria-label="${h(item.title)}进度"></progress>${item.current} / ${item.target}</span>`;
}

function card(item) {
  return `<li class="achievement ${item.unlocked ? "is-unlocked" : "is-locked"}">
    <span class="achievement-medal" aria-hidden="true">${h(item.glyph)}</span>
    <span class="achievement-body"><strong>${h(item.title)}${newTag(item)}</strong>
      <small>${h(item.description)}</small>${status(item)}</span>
  </li>`;
}

function matches(item, filter) {
  return filter === "unlocked" ? item.unlocked : filter === "locked" ? !item.unlocked : true;
}

// items：computeAchievements(...).items；filter：all / unlocked / locked；open：「全部成就」是否展开。
export function renderAchievements(items, { filter = "all", open = false } = {}) {
  const unlocked = items.filter(item => item.unlocked).length;
  const recent = recentAchievements(items);
  const next = nextAchievement(items);
  const counts = { all: items.length, unlocked, locked: items.length - unlocked };
  const groups = ACHIEVEMENT_GROUPS.map(group => {
    const shown = items.filter(item => item.group === group.id && matches(item, filter));
    return shown.length ? `<section class="achievement-group"><h4>${h(group.label)}</h4>
      <ul class="achievement-grid">${shown.map(card).join("")}</ul></section>` : "";
  }).join("");
  const empty = filter === "unlocked" ? "还没有解锁的成就。" : "全部解锁了，了不起！";
  return `<div class="achievements-head">
      <h3 id="achievements-title">成就</h3>
      <span class="achievements-count"><b>${unlocked}</b> / ${items.length}</span>
    </div>
    <progress class="achievement-meter" max="${items.length}" value="${unlocked}" aria-label="成就进度：已解锁 ${unlocked} / ${items.length}"></progress>
    ${recent.length ? `<ul class="achievement-recent" aria-label="最近解锁">${recent.map(item =>
      `<li><span class="achievement-medal" aria-hidden="true">${h(item.glyph)}</span><span>${h(item.title)}</span>${newTag(item)}</li>`).join("")}</ul>`
      : '<p class="achievement-hint">还没有解锁成就。记录第一局对局，或者先试试<a data-link href="/puzzle">每日推理</a>。</p>'}
    ${next ? `<p class="achievement-next">下一个目标：<b>${h(next.title)}</b> · ${h(next.description)}${next.target > 1 ? `（${next.current} / ${next.target}）` : ""}</p>` : ""}
    <details class="achievement-all" data-achievement-all${open ? " open" : ""}>
      <summary>全部成就</summary>
      <div class="achievement-filter" role="group" aria-label="筛选成就">${ACHIEVEMENT_FILTERS.map(option =>
        `<button type="button" data-achievement-filter="${option.id}" aria-pressed="${option.id === filter}">${option.label} ${counts[option.id]}</button>`).join("")}</div>
      ${groups || `<p class="achievement-hint">${empty}</p>`}
      <ul class="achievement-notes">${ACHIEVEMENT_NOTES.map(note => `<li>${h(note)}</li>`).join("")}</ul>
    </details>`;
}

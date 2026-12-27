// 角色图鉴：按类型列出角色，每个记一种状态（未玩、想玩、玩过），存在成长档案里。角色有三千多个，每一类先画一批。
import { showAchievementToast } from "../achievements/notify.js";
import { refreshAchievements } from "../achievements/progress.js";
import { clubKey, readClub, updateClub } from "../achievements/store.js";
import { icon } from "../icons.js";
import { getNotesSpaceId } from "../notes-state.js";
import { state, typeLabels } from "../state.js";
import { escapeHtml as html } from "../utils.js";
import { renderScreenHead, renderTabs, setContent } from "./layout.js";

const TYPES = ["townsfolk", "outsider", "minion", "demon", "traveller"];
const UNPLAYED = "未玩";
const MARKS = ["玩过", "想玩", UNPLAYED];
const PAGE = 30;

const isListed = (role) => TYPES.includes(role.type);

/** 每种状态有几个角色，只数图鉴里列得出来的。 */
export function countMarks({ book }) {
  const counts = new Map(MARKS.map((mark) => [mark, 0]));
  for (const role of state.roles.filter(isListed)) {
    const mark = book[role.id];
    counts.set(mark, (counts.get(mark) || 0) + 1);
  }
  return counts;
}

function renderRole(role, mark) {
  const name = html(role.name);
  return `<li class="codex-role">
    <div><strong>${name}</strong><p>${html(role.ability)}</p></div>
    <select data-role="${html(role.id)}" aria-label="${name}的状态">${MARKS.map((option) =>
      `<option value="${option}"${option === mark ? " selected" : ""}>${option}</option>`).join("")}</select>
  </li>`;
}

export function mountCodex(app) {
  const key = clubKey(getNotesSpaceId());
  let book;
  try {
    ({ book } = readClub(key));
  } catch {
    app.innerHTML = `<section class="me">${renderScreenHead("codex")}<p class="me-text">无法读取本机成长档案</p></section>`;
    return { update() {}, close() {} };
  }
  const roles = state.roles.filter(isListed);
  const markOf = (role) => (MARKS.includes(book[role.id]) ? book[role.id] : UNPLAYED);
  let filter = "";
  const limits = new Map(); // 每一类画到第几个

  app.innerHTML = `<section class="me codex">${renderScreenHead("codex")}
    <div class="me-search"><label class="me-search-field">${icon("search")}<span class="visually-hidden">搜索角色</span><input type="search" placeholder="搜角色" autocomplete="off" enterkeyhint="search"></label></div>
    <div data-part="tabs"></div>
    <p class="me-status" role="status" data-status></p>
    <div data-part="roles"></div>
    <p class="me-text me-foot">仅保存在当前浏览器和玩家空间</p>
  </section>`;
  const screen = app.querySelector(".codex");
  const search = screen.querySelector("input");
  const status = screen.querySelector("[data-status]");
  const list = screen.querySelector('[data-part="roles"]');

  function showTabs() {
    const counts = countMarks({ book });
    const options = ["", ...MARKS].map((mark) => ({
      id: mark,
      label: mark ? `${mark}${mark !== UNPLAYED && counts.get(mark) ? ` ${counts.get(mark)}` : ""}` : "全部",
    }));
    setContent(screen.querySelector('[data-part="tabs"]'), renderTabs("图鉴筛选", options, filter, "data-codex-filter"));
  }

  function showRoles() {
    const query = search.value.trim();
    const found = roles.filter((role) => role.name.includes(query) && (!filter || filter === markOf(role)));
    const sections = TYPES.map((type) => {
      const all = found.filter((role) => role.type === type);
      if (!all.length) return "";
      const shown = all.slice(0, limits.get(type) || PAGE);
      const rest = all.length - shown.length;
      return `<section class="codex-type" data-type="${type}">
        <h2><b>${typeLabels[type]}</b><span>${all.length}</span></h2>
        <div><ul>${shown.map((role) => renderRole(role, markOf(role))).join("")}</ul>
          ${rest ? `<button type="button" class="codex-more" data-codex-more="${type}">再显示 ${Math.min(rest, PAGE)} 个，还有 ${rest} 个</button>` : ""}</div>
      </section>`;
    });
    setContent(list, sections.join("") || '<p class="me-text">暂无角色</p>');
  }

  function restart() {
    limits.clear();
    showRoles();
  }

  search.oninput = restart;
  screen.addEventListener("click", (event) => {
    const { codexFilter, codexMore } = event.target.closest("button")?.dataset || {};
    if (codexFilter !== undefined) {
      filter = codexFilter;
      showTabs();
      restart();
    } else if (codexMore) {
      const from = limits.get(codexMore) || PAGE;
      limits.set(codexMore, from + PAGE);
      showRoles();
      // 接着从新出来的第一个往下。
      list.querySelectorAll(`[data-type="${codexMore}"] select`)[from]?.focus({ preventScroll: true });
    }
  });
  // 改了状态，这一行留在原处：正看着的一行不见了，点错了也没法马上改回来。换筛选或搜索时再按新的列。
  list.addEventListener("change", (event) => {
    const { role } = event.target.dataset;
    if (!role) return;
    try {
      ({ book } = updateClub(key, (club) => ({ ...club, book: { ...club.book, [role]: event.target.value } })));
    } catch {
      status.textContent = "保存失败，请检查本机存储";
      event.target.value = MARKS.includes(book[role]) ? book[role] : UNPLAYED;
      return;
    }
    status.textContent = "";
    showTabs();
    showAchievementToast(refreshAchievements(getNotesSpaceId()).fresh);
  });
  showTabs();
  showRoles();
  return { update() {}, close() {} };
}

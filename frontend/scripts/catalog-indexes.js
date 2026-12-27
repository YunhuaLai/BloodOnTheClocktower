import { getMeaningfulText, getRoleScriptLabel, getRoleScriptNames, getScriptEyebrow, sortCatalogRoles } from "./catalog-helpers.js";
import { renderScriptImage } from "./script-image.js";
import { renderWikiTabs } from "./site-nav.js";
import { app, roleTypeOrder, state, typeLabels } from "./state.js";
import { escapeHtml } from "./utils.js";

const scriptStatusLabels = {
  draft: "草稿",
  review: "待复查",
  published: "已上架",
  archived: "归档",
};

const scriptStatusOptions = [
  { value: "published", label: "已上架" },
  { value: "draft", label: "草稿" },
  { value: "review", label: "待复查" },
  { value: "archived", label: "归档" },
  { value: "all", label: "全部状态" },
];

const scriptSortOptions = [
  { value: "default", label: "默认顺序" },
  { value: "name", label: "按名称" },
  { value: "level", label: "按难度" },
  { value: "status", label: "按状态" },
  { value: "role-count", label: "按角色数" },
];

const SCRIPT_PAGE_SIZE = 60;
const ROLE_PAGE_SIZE = 60;
let scriptRenderLimit = SCRIPT_PAGE_SIZE;
let roleRenderLimit = ROLE_PAGE_SIZE;

export function resetScriptRenderLimit() {
  scriptRenderLimit = SCRIPT_PAGE_SIZE;
}

export function resetRoleRenderLimit() {
  roleRenderLimit = ROLE_PAGE_SIZE;
}

export function showMoreScripts() {
  scriptRenderLimit += SCRIPT_PAGE_SIZE;
  renderScripts();
}

export function showMoreRoles() {
  roleRenderLimit += ROLE_PAGE_SIZE;
  renderRoles();
}

export function renderTermIndex() {
  app.innerHTML = `
    ${renderCollectionHeader("terms", "术语目录", `${state.terms.length} 个术语`)}

    <section class="section terms-section catalog-section" id="terms" aria-labelledby="termsTitle">
      <div class="term-grid" id="termGrid"></div>
    </section>
  `;

  renderTerms();
}

const favoriteKey = "botc.catalog.favorites.v1";
function readFavorites() {
  try {
    const ids = JSON.parse(window.localStorage.getItem(favoriteKey));
    return new Set(Array.isArray(ids) ? ids : []);
  } catch { return new Set(); }
}
let favorites = readFavorites();

function favoriteButton(kind, item) {
  const key = kind + ":" + item.id;
  const on = favorites.has(key);
  return `<button type="button" class="catalog-star" data-star="${escapeHtml(key)}"
    aria-label="收藏${escapeHtml(item.name)}" aria-pressed="${on}">${on ? "★" : "☆"}</button>`;
}

function bindFavorites(kind, render, reset) {
  const grid = document.querySelector("#" + kind + "Grid");
  const filter = document.querySelector("#" + kind + "Stars");
  if (!filter || !grid) return;
  favorites = readFavorites();
  filter.onchange = () => { reset(); render(); };
  grid.onclick = event => {
    const button = event.target.closest("[data-star]");
    if (!button) return;
    const key = button.dataset.star;
    const next = readFavorites();
    if (next.has(key)) next.delete(key);
    else next.add(key);
    try { window.localStorage.setItem(favoriteKey, JSON.stringify([...next])); }
    catch { window.alert("无法保存收藏，请检查本机存储权限。"); return; }
    favorites = next;
    if (filter.checked) render();
    else {
      button.setAttribute("aria-pressed", String(next.has(key)));
      button.textContent = next.has(key) ? "★" : "☆";
    }
  };
}

export function renderScriptIndex() {
  resetScriptRenderLimit();
  const statusCounts = getScriptStatusCounts();
  app.innerHTML = `
    ${renderCollectionHeader("scripts", "板子目录", getScriptCountText(statusCounts))}

    <section class="section catalog-section" id="scripts" aria-labelledby="scriptsTitle">
      ${renderScriptControls()}
      <details><summary>自制剧本 · 编辑、分享与打印</summary><div id="studio"></div></details>
      <div class="script-result-row">
        <label class="star-filter"><input type="checkbox" id="scriptStars">只看收藏</label>
        <span id="scriptResultCount"></span>
      </div>
      <div class="script-grid" id="scriptGrid"></div>
    </section>
  `;

  const studio = document.getElementById("studio");
  if (studio?.parentElement) import("./studio.js").then(({mountStudio})=>mountStudio(studio,state));
  bindFavorites("script",renderScripts,resetScriptRenderLimit);
  renderScripts();
}

export function renderRoleIndex() {
  resetRoleRenderLimit();
  app.innerHTML = `
    ${renderCollectionHeader("roles", "角色目录", `${state.roles.length} 个角色`)}

    <section class="section role-browser catalog-section" id="roles" aria-labelledby="rolesTitle">
      <div class="catalog-toolbar">
        <label class="search-box">
          <span class="visually-hidden">搜索角色</span>
          <input id="searchInput" type="search" value="${escapeHtml(state.roleQuery)}" placeholder="搜索角色、能力关键词或板子" />
        </label>

        <div class="filters" aria-label="角色筛选">
          <button type="button" class="filter active" data-filter="all">全部</button>
          <button type="button" class="filter" data-filter="townsfolk">镇民</button>
          <button type="button" class="filter" data-filter="outsider">外来者</button>
          <button type="button" class="filter" data-filter="minion">爪牙</button>
          <button type="button" class="filter" data-filter="demon">恶魔</button>
          <button type="button" class="filter" data-filter="traveller">旅行者</button>
          <button type="button" class="filter" data-filter="fabled">传奇</button>
        </div>
      </div>

      <div class="script-result-row role-result-row" aria-live="polite">
        <label class="star-filter"><input type="checkbox" id="roleStars">只看收藏</label>
        <span id="roleResultCount"></span>
        <button type="button" class="catalog-scope-toggle" id="roleScopeToggle" data-catalog-action="toggle-role-scope"></button>
      </div>

      <div class="role-grid" id="roleGrid"></div>
    </section>
  `;

  bindFavorites("role",renderRoles,resetRoleRenderLimit);
  renderRoles();
  syncFilterButtons();
}

// Index pages are lookup tools: the tabs to the other two, one compact title row, then the list.
function renderCollectionHeader(page, title, countText) {
  return `
    ${renderWikiTabs(page)}
    <section class="collection-hero collection-hero--compact">
      <h1 id="${page}Title">${escapeHtml(title)}</h1>
      <p class="collection-count">${escapeHtml(countText)}</p>
    </section>
  `;
}

function getScriptCountText(statusCounts) {
  return [
    `${state.scripts.length} 个板子`,
    ...["published", "draft", "review", "archived"]
      .filter((status) => statusCounts[status])
      .map((status) => `${statusCounts[status]} ${scriptStatusLabels[status]}`),
  ].join(" · ");
}

function renderTerms() {
  const termGrid = document.querySelector("#termGrid");
  if (!termGrid) {
    return;
  }

  termGrid.innerHTML = state.terms
    .map(
      (term) => `
        <a class="term-card" href="/terms/${escapeHtml(term.id)}" data-link>
          <small>${escapeHtml(term.category)}</small>
          <h2>${escapeHtml(term.name)}</h2>
          <p>${escapeHtml(term.summary)}</p>
          ${(term.aliases || []).length ? `<div class="term-aliases">${term.aliases.map((alias) => `<span>${escapeHtml(alias)}</span>`).join("")}</div>` : ""}
        </a>
      `,
    )
    .join("");
}

export function renderRules() {
  const ruleGrid = document.querySelector("#ruleGrid");
  if (!ruleGrid) {
    return;
  }

  ruleGrid.innerHTML = state.rules
    .map(
      (rule, index) => `
        <details class="rule-card" ${index === 0 ? "open" : ""}>
          <summary>${escapeHtml(rule.title)}</summary>
          <p>${escapeHtml(rule.text)}</p>
        </details>
      `,
    )
    .join("");
}

export function isPublishedScript(script) {
  return getScriptStatus(script) === "published";
}

function getScriptStatus(script) {
  return script.status || "published";
}

export function getScriptStatusLabel(script) {
  const status = getScriptStatus(script);
  return scriptStatusLabels[status] || status;
}

function getScriptStatusCounts() {
  return state.scripts.reduce(
    (counts, script) => {
      const status = getScriptStatus(script);
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    },
    { draft: 0, review: 0, published: 0, archived: 0 },
  );
}

function getScriptRoleCount(script) {
  return [
    ...(script.roleIds || []),
    ...(script.travellerIds || []),
    ...(script.fabledIds || []),
    ...(script.tokenIds || []),
  ].length;
}

// What the 难度 select stands for when a script has no level. No level is called this: a level is a label in Chinese.
const NO_SCRIPT_LEVEL = "(none)";

const getScriptLevel = (script) => String(script.level || "").trim();

const matchesScriptStatus = (script) =>
  state.scriptStatusFilter === "all" || getScriptStatus(script) === state.scriptStatusFilter;

/**
 * The levels to choose from: those of the scripts with the chosen status, so that none of them finds nothing (the
 * levels of drafts are not offered among the published scripts), and 未分级 last when one of these scripts has no level.
 * A level chosen before that is not among them (the status was changed, or the page was left and opened again) goes
 * back to 全部难度, here, so that the list and the select always say the same.
 */
function getScriptLevelOptions() {
  const levels = new Set(state.scripts.filter(matchesScriptStatus).map(getScriptLevel));
  const named = [...levels].filter(Boolean).sort((left, right) => left.localeCompare(right, "zh-Hans-CN"));
  const options = [
    { value: "all", label: "全部难度" },
    ...named.map((level) => ({ value: level, label: level })),
    ...(levels.has("") ? [{ value: NO_SCRIPT_LEVEL, label: "未分级" }] : []),
  ];
  if (!options.some((option) => option.value === state.scriptLevelFilter)) {
    state.scriptLevelFilter = "all";
  }
  return options;
}

// The options each select was last given: only the select is written again, and only when they change, so the search
// box beside it keeps its text, caret and focus.
const shownLevelOptions = new WeakMap();

function syncScriptLevelSelect() {
  const options = getScriptLevelOptions();
  const select = document.querySelector("#scriptLevelFilter");
  if (!select) {
    return;
  }
  const key = JSON.stringify(options);
  if (shownLevelOptions.get(select) !== key) {
    select.innerHTML = options.map((option) => renderOption(option, state.scriptLevelFilter)).join("");
    shownLevelOptions.set(select, key);
  }
  select.value = state.scriptLevelFilter;
}

function renderOption(option, selectedValue) {
  return `<option value="${escapeHtml(option.value)}" ${option.value === selectedValue ? "selected" : ""}>${escapeHtml(option.label)}</option>`;
}

function renderScriptControls() {
  const levelOptions = getScriptLevelOptions();

  return `
    <div class="script-tools" aria-label="板子筛选">
      <label class="search-box script-search">
        <span>搜索</span>
        <input id="scriptSearchInput" type="search" value="${escapeHtml(state.scriptQuery)}" placeholder="输入板子、作者、风格或标签" />
      </label>
      <label class="select-box">
        <span>状态</span>
        <select id="scriptStatusFilter">
          ${scriptStatusOptions.map((option) => renderOption(option, state.scriptStatusFilter)).join("")}
        </select>
      </label>
      <label class="select-box">
        <span>难度</span>
        <select id="scriptLevelFilter">
          ${levelOptions.map((option) => renderOption(option, state.scriptLevelFilter)).join("")}
        </select>
      </label>
      <label class="select-box">
        <span>排序</span>
        <select id="scriptSort">
          ${scriptSortOptions.map((option) => renderOption(option, state.scriptSort)).join("")}
        </select>
      </label>
    </div>
  `;
}

export function scriptMatchesSearch(script, query) {
  if (!query) {
    return true;
  }

  const haystack = [
    script.name,
    script.en,
    script.englishName,
    script.author,
    script.level,
    script.mood,
    script.text,
    script.description,
    scriptStatusLabels[getScriptStatus(script)],
    ...(script.tags || []),
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query.toLowerCase());
}

function getVisibleScripts() {
  const query = state.scriptQuery.trim();
  const indexedScripts = state.scripts.map((script, index) => ({ script, index }));
  const starred = document.querySelector("#scriptStars")?.checked;
  const visibleScripts = indexedScripts.filter(({ script }) => {
    if (starred && !favorites.has("script:" + script.id)) return false;
    const matchesLevel =
      state.scriptLevelFilter === "all" ||
      getScriptLevel(script) === (state.scriptLevelFilter === NO_SCRIPT_LEVEL ? "" : state.scriptLevelFilter);
    return matchesScriptStatus(script) && matchesLevel && scriptMatchesSearch(script, query);
  });

  visibleScripts.sort((left, right) => {
    if (state.scriptSort === "name") {
      return String(left.script.name || "").localeCompare(
        String(right.script.name || ""),
        "zh-Hans-CN",
      );
    }

    if (state.scriptSort === "level") {
      return String(left.script.level || "").localeCompare(
        String(right.script.level || ""),
        "zh-Hans-CN",
      );
    }

    if (state.scriptSort === "status") {
      return getScriptStatus(left.script).localeCompare(getScriptStatus(right.script), "zh-Hans-CN");
    }

    if (state.scriptSort === "role-count") {
      return getScriptRoleCount(right.script) - getScriptRoleCount(left.script);
    }

    return left.index - right.index;
  });

  return visibleScripts.map(({ script }) => script);
}

export function renderScripts() {
  const scriptGrid = document.querySelector("#scriptGrid");
  if (!scriptGrid) {
    return;
  }

  syncScriptLevelSelect();
  const visibleScripts = getVisibleScripts();
  const renderedScripts = visibleScripts.slice(0, scriptRenderLimit);
  const resultCount = document.querySelector("#scriptResultCount");
  if (resultCount) {
    resultCount.textContent = `显示 ${renderedScripts.length} / 匹配 ${visibleScripts.length} / 共 ${state.scripts.length} 个板子`;
  }

  if (!visibleScripts.length) {
    scriptGrid.innerHTML = `<div class="empty-state">无匹配板子。</div>`;
    return;
  }

  scriptGrid.innerHTML = renderedScripts
    .map(
      (script) => {
        const status = getScriptStatus(script);
        const intro = getMeaningfulText(script, script.text, script.description);
        return `
        <div class="star-card">${favoriteButton("script",script)}
        <a class="script-card" href="/scripts/${escapeHtml(script.id)}" data-link>
          ${renderScriptImage(script, { lazy: true })}
          <div class="script-body">
            <p class="eyebrow">${escapeHtml(getScriptEyebrow(script))}</p>
            <div class="script-card-title">
              <h2>${escapeHtml(script.name)}</h2>
              <span class="status-chip status-chip--${escapeHtml(status)}">${escapeHtml(getScriptStatusLabel(script))}</span>
            </div>
            ${intro ? `<p>${escapeHtml(intro)}</p>` : ""}
            <div class="script-meta">
              ${script.mood ? `<span class="tag">${escapeHtml(script.mood)}</span>` : ""}
              <span class="tag">${getScriptRoleCount(script)} 角色</span>
              ${(script.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}
            </div>
          </div>
        </a></div>
      `;
      },
    )
    .join("") + (renderedScripts.length < visibleScripts.length
      ? `<button type="button" class="catalog-load-more" data-catalog-action="more-scripts">继续显示板子</button>`
      : "");
}

export function roleMatchesSearch(role, query) {
  if (!query) {
    return true;
  }

  const haystack = [
    role.name,
    role.englishName,
    String(role.englishName || "").replaceAll("-", " "), // fortune-teller is also found as "fortune teller"
    getRoleScriptLabel(role),
    typeLabels[role.type],
    getRoleAbilityText(role),
    role.keywords,
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query.toLowerCase());
}

// The bootstrap catalog carries the full ability text; `summary` only exists on older / detail payloads.
export function getRoleAbilityText(role) {
  return String(role.ability || role.summary || "").trim();
}

// By the array they were made from, like scriptIndexes in catalog-helpers.js.
const publishedScripts = new WeakMap();

function getPublishedScripts(scripts = state.scripts) {
  if (!publishedScripts.has(scripts)) {
    const published = scripts.filter((script) => getScriptStatus(script) === "published");
    publishedScripts.set(scripts, {
      ids: new Set(published.map((script) => script.id)),
      names: new Set(published.map((script) => script.name)),
    });
  }

  return publishedScripts.get(scripts);
}

export function isRoleInPublishedScript(role, catalog = state) {
  if (role.inPublishedScript !== undefined) {
    return role.inPublishedScript; // a role that came along with another one's page, without its scripts
  }
  const { ids } = getPublishedScripts(catalog.scripts);
  return (role.scriptIds || [role.scriptId]).some((id) => ids.has(id));
}

// "暗流涌动、黯月初升 等 87 个板子": published scripts first, the rest as a count.
export function getRoleScriptSummary(role, catalog = state) {
  const names = getRoleScriptNames(role, catalog);
  if (!names.length) {
    return "未归属板子";
  }

  const published = getPublishedScripts(catalog.scripts).names;
  const ordered = [...names.filter((name) => published.has(name)), ...names.filter((name) => !published.has(name))];
  const shown = ordered.slice(0, 2).join("、");
  return ordered.length > 2 ? `${shown} 等 ${ordered.length} 个板子` : shown;
}

/**
 * Roles matching the type filter and search, split by scope. Most of the catalog comes from draft homebrew
 * scripts, so the default scope only lists roles that appear in a published script.
 */
export function getRoleMatches(query, starred = false) {
  const matched = state.roles.filter((role) => {
    if (starred && !favorites.has("role:" + role.id)) return false;
    const matchesFilter = state.activeFilter === "all" || role.type === state.activeFilter;
    return matchesFilter && roleMatchesSearch(role, query);
  });
  const published = matched.filter((role) => isRoleInPublishedScript(role));
  const showAll = state.roleScope === "all";
  return {
    visible: sortCatalogRoles(showAll ? matched : published),
    hiddenCount: showAll ? 0 : matched.length - published.length,
    showAll,
  };
}

export function renderRoles() {
  const roleGrid = document.querySelector("#roleGrid");
  if (!roleGrid) {
    return;
  }

  const searchInput = document.querySelector("#searchInput");
  const query = searchInput?.value.trim() || "";
  const { visible: visibleRoles, hiddenCount, showAll } = getRoleMatches(query, document.querySelector("#roleStars")?.checked);
  const resultCount = document.querySelector("#roleResultCount");
  if (resultCount) {
    resultCount.textContent = `${visibleRoles.length} 个角色`;
  }
  const scopeToggle = document.querySelector("#roleScopeToggle");
  if (scopeToggle) {
    scopeToggle.hidden = !showAll && !hiddenCount;
    scopeToggle.textContent = showAll ? "只看已上架板子的角色" : `另有 ${hiddenCount} 个在草稿板子里，显示全部`;
    scopeToggle.setAttribute("aria-pressed", showAll ? "true" : "false");
  }

  if (!visibleRoles.length) {
    roleGrid.innerHTML = `<div class="empty-state">${hiddenCount ? "已上架板子里没有匹配的角色。" : "无匹配角色。"}</div>`;
    return;
  }

  if (state.activeFilter !== "all") {
    const renderedRoles = visibleRoles.slice(0, roleRenderLimit);
    roleGrid.innerHTML = renderedRoles.map((role) => renderRoleCard(role, "h2")).join("") +
      (renderedRoles.length < visibleRoles.length
        ? `<button type="button" class="catalog-load-more" data-catalog-action="more-roles">继续显示角色</button>`
        : "");
    return;
  }

  let renderedRoleCount = 0;
  roleGrid.innerHTML = roleTypeOrder
    .map((type) => {
      const matchingRoles = visibleRoles.filter((role) => role.type === type);
      if (!matchingRoles.length) {
        return "";
      }
      const roles = matchingRoles.slice(0, roleRenderLimit);
      renderedRoleCount += roles.length;

      return `
        <section class="role-folder" data-type="${escapeHtml(type)}" aria-labelledby="roleFolder-${escapeHtml(type)}">
          <div class="role-folder-heading">
            <h2 id="roleFolder-${escapeHtml(type)}">${escapeHtml(typeLabels[type] || type)}</h2>
            <span>显示 ${roles.length} / ${matchingRoles.length} 个角色</span>
          </div>
          <div class="role-folder-grid">
            ${roles.map((role) => renderRoleCard(role, "h3")).join("")}
          </div>
        </section>
      `;
    })
    .join("") + (renderedRoleCount < visibleRoles.length
      ? `<button type="button" class="catalog-load-more" data-catalog-action="more-roles">继续显示各分类角色</button>`
      : "");
}

// heading: h3 below the heading of its type, h2 in a list of one type, which has none.
function renderRoleCard(role, heading) {
  return `
    <div class="star-card">${favoriteButton("role",role)}
    <a class="role-card" href="/roles/${escapeHtml(role.id)}" data-link data-type="${escapeHtml(role.type)}">
      <header>
        <${heading}>${escapeHtml(role.name)}</${heading}>
        <small>${escapeHtml(typeLabels[role.type] || role.type)}</small>
      </header>
      <p>${escapeHtml(getRoleAbilityText(role))}</p>
      <div class="script-name">${escapeHtml(getRoleScriptSummary(role))}</div>
    </a></div>
  `;
}

export function syncFilterButtons() {
  document.querySelectorAll(".filter").forEach((button) => {
    button.classList.toggle("active", button.dataset.filter === state.activeFilter);
  });
}

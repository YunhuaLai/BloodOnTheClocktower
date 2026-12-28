import { getFavoriteKey, readFavorites, renderFavoriteButton } from "./catalog-favorites.js";
import { getMeaningfulText, getRoleScriptLabel, getRoleScriptNames, getRoleTypeLabel, getScriptLevelLabel, getShownRoleType, sortCatalogRoles } from "./catalog-helpers.js";
import { renderBandGroup, renderSearchField } from "./catalog-layout.js";
import { icon } from "./icons.js";
import { detailPath } from "./page-routes.js";
import { renderRoleIcon, renderScriptCardImage } from "./script-image.js";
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

// 角色类型的按钮，手机上照这个顺序排成两行：上面四个、下面三个（catalog.css）。
const roleFilters = [
  { value: "townsfolk", label: "镇民" },
  { value: "outsider", label: "外来者" },
  { value: "minion", label: "爪牙" },
  { value: "demon", label: "恶魔" },
  { value: "traveller", label: "旅行者" },
  { value: "fabled", label: "传奇" },
  { value: "all", label: "全部" },
];

// 一次最多画这么多，剩下的点「继续显示」再画。角色按类型各算各的，一开始少画一些：一行有一个图标，六种类型各画 60 个，
// 每次重画（搜索时每打一个字）在手机上慢四成，40 个和没有图标时一样快。
const PAGE_SIZE = 60;
const FIRST_ROLES = 40;
let scriptRenderLimit = PAGE_SIZE;
const roleRenderLimits = new Map();
const getRoleRenderLimit = (type) => roleRenderLimits.get(type) || FIRST_ROLES;

export function resetScriptRenderLimit() {
  scriptRenderLimit = PAGE_SIZE;
}

export function resetRoleRenderLimit() {
  roleRenderLimits.clear();
}

// 点过的按钮重画后就不在了：键盘从新出来的第一行接着走。
function focusRow(rows, index) {
  document.querySelectorAll(rows)[index]?.focus({ preventScroll: true });
}

export function showMoreScripts() {
  const shown = scriptRenderLimit;
  scriptRenderLimit += PAGE_SIZE;
  renderScripts();
  focusRow("#scriptGrid .script-row > a", shown);
}

export function showMoreRoles(type) {
  const shown = getRoleRenderLimit(type);
  roleRenderLimits.set(type, shown + PAGE_SIZE);
  renderRoles();
  focusRow(`#roleGrid [data-type="${type}"] .entry-row > a`, shown);
}

// 三个目录同一个样子：标签、标题、搜索和筛选，下面是列表。手机上标题和总数只念给读屏软件，标签已经写着这是哪一页；
// 滚动时只有搜索框留在最上面。count：标题旁边的总数，和 status 里的数是两回事时才写。
function renderDirectory(page, { title, count = "", search, filters = "", status, list }) {
  return `
    ${renderWikiTabs(page)}
    <section class="directory" id="${page}" aria-labelledby="${page}Title">
      <div class="directory-head">
        <h1 id="${page}Title">${title}</h1>
        ${count ? `<p>${escapeHtml(count)}</p>` : ""}
      </div>
      <div class="directory-tools">
        <div class="directory-search">${search}</div>
        ${filters}
      </div>
      <div class="directory-status" aria-live="polite">${status}</div>
      ${list}
    </section>
  `;
}

const renderStarredFilter = (id, action, isOn) =>
  `<button type="button" class="star-button" id="${id}" data-catalog-action="${action}" aria-label="只看收藏" aria-pressed="${isOn}">${icon("star")}</button>`;

const renderMoreButton = (action, text, attributes = "") =>
  `<button type="button" class="directory-more" data-catalog-action="${action}"${attributes}>${text}</button>`;

export function renderTermIndex() {
  app.innerHTML = renderDirectory("terms", {
    title: "术语目录",
    search: renderSearchField({ id: "termSearchInput", label: "搜索术语", value: state.termQuery, placeholder: "搜术语" }),
    status: '<span id="termResultCount"></span>',
    list: '<div class="directory-list" id="termGrid"></div>',
  });
  renderTerms();
}

// 一局的四步；下面的要点来自 rules.yaml（/api/home）。
const flowSteps = [
  { title: "开局", text: "选定剧本和人数，确认旅行者、传奇角色与特殊开局说明。" },
  { title: "首夜", text: "说书人按夜晚顺序唤醒角色，记录身份信息、醉酒中毒和配置变化。" },
  { title: "白天", text: "玩家自由讨论、提名和投票；通常每天最多处决一名玩家。" },
  { title: "胜负", text: "善良方找出并处决恶魔；邪恶方隐藏恶魔并把局面拖到残局。" },
];

/** 规则速览：和三个目录并排的一页，没有搜索。 */
export function renderRules() {
  const renderGroup = (label, rows, list) =>
    renderBandGroup({
      label,
      name: "rules",
      body: `<${list} class="entry-rows">${rows
        .map(({ title, text }) => `<li class="entry-row"><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></div></li>`)
        .join("")}</${list}>`,
    });
  app.innerHTML = `
    ${renderWikiTabs("rules")}
    <section class="directory rules" id="rules" aria-labelledby="rulesTitle">
      <div class="directory-head"><h1 id="rulesTitle">规则速览</h1></div>
      ${renderGroup("流程", flowSteps, "ol")}
      ${state.rules.length ? renderGroup("要点", state.rules, "ul") : ""}
    </section>
  `;
}

/** returning：回到这一页（返回键、详情页的「返回」），之前「继续显示」出来的还在，好回到原来的位置。 */
export function renderScriptIndex({ returning = false } = {}) {
  if (!returning) resetScriptRenderLimit();
  app.innerHTML = renderDirectory("scripts", {
    title: "板子目录",
    count: getScriptCountText(getScriptStatusCounts()),
    search:
      renderSearchField({ id: "scriptSearchInput", label: "搜索板子", value: state.scriptQuery, placeholder: "搜板子、作者或标签" }) +
      renderStarredFilter("scriptStars", "starred-scripts", state.scriptStarred),
    filters: renderScriptFilters(),
    status: '<span id="scriptResultCount"></span>',
    list: `<div class="directory-list" id="scriptGrid"></div>
      <a class="link-row studio-entry" href="/scripts#studio" data-link><span>自制剧本</span><small>编辑、分享、打印</small></a>`,
  });
  renderScripts();
}

export function renderRoleIndex({ returning = false } = {}) {
  if (!returning) resetRoleRenderLimit();
  app.innerHTML = renderDirectory("roles", {
    title: "角色目录",
    count: `${state.roles.length} 个角色`,
    search:
      renderSearchField({ id: "searchInput", label: "搜索角色", value: state.roleQuery, placeholder: "搜角色、能力关键词或板子" }) +
      renderStarredFilter("roleStars", "starred-roles", state.roleStarred),
    filters: `<div class="directory-filters role-filters" role="group" aria-label="角色筛选">
          ${roleFilters.map(renderRoleFilter).join("")}
        </div>`,
    status: `<span id="roleResultCount"></span>
        <button type="button" id="roleScopeToggle" data-catalog-action="toggle-role-scope"></button>`,
    list: '<div class="directory-list" id="roleGrid"></div>',
  });
  renderRoles();
}

const renderRoleFilter = ({ value, label }) =>
  `<button type="button" class="filter" data-filter="${value}"${value === "all" ? "" : ` data-type="${value}"`} aria-pressed="${value === state.activeFilter}">${label}</button>`;

function getScriptCountText(statusCounts) {
  return [
    `${state.scripts.length} 个板子`,
    ...["published", "draft", "review", "archived"]
      .filter((status) => statusCounts[status])
      .map((status) => `${statusCounts[status]} ${scriptStatusLabels[status]}`),
  ].join(" · ");
}

/** 名称、别名、分类或简介里有这几个字。站内搜索（site-search.js）也用它。 */
export function termMatchesSearch(term, query) {
  return [term.name, term.category, term.summary, ...(term.aliases || [])].join(" ").toLowerCase().includes(query.toLowerCase());
}

export function renderTerms() {
  const termGrid = document.querySelector("#termGrid");
  if (!termGrid) {
    return;
  }

  const terms = state.terms.filter((term) => termMatchesSearch(term, state.termQuery.trim()));
  const resultCount = document.querySelector("#termResultCount");
  if (resultCount) {
    resultCount.textContent = `${terms.length} 个术语`;
  }
  // 按分类排，分类照它们在资料里出现的先后。
  termGrid.innerHTML = [...new Set(terms.map((term) => term.category))]
    .map((category) =>
      renderBandGroup({
        label: category,
        name: "terms",
        body: `<ul class="entry-rows">${terms.filter((term) => term.category === category).map(renderTermRow).join("")}</ul>`,
      }))
    .join("") || '<div class="empty-state">无匹配术语。</div>';
}

function renderTermRow(term) {
  const aliases = (term.aliases || []).join("、");
  return `
    <li class="entry-row">
      <a href="${escapeHtml(detailPath("terms", term.id))}" data-link>
        <h3>${escapeHtml(term.name)}${aliases ? ` <small>${escapeHtml(aliases)}</small>` : ""}</h3>
        <p>${escapeHtml(term.summary)}</p>
      </a>
    </li>`;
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

function renderScriptFilters() {
  const renderSelect = (label, id, options, selected) => `
          <label><span class="visually-hidden">${label}</span><select id="${id}">${options.map((option) => renderOption(option, selected)).join("")}</select>${icon("down")}</label>`;
  // 先算难度的选项：选着的那一级可能已经不在了。
  const levelOptions = getScriptLevelOptions();
  return `<div class="directory-filters script-filters" role="group" aria-label="板子筛选">${
    renderSelect("状态", "scriptStatusFilter", scriptStatusOptions, state.scriptStatusFilter)
  }${renderSelect("难度", "scriptLevelFilter", levelOptions, state.scriptLevelFilter)
  }${renderSelect("顺序", "scriptSort", scriptSortOptions, state.scriptSort)}
        </div>`;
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
  const favorites = state.scriptStarred ? readFavorites() : null;
  const visibleScripts = indexedScripts.filter(({ script }) => {
    if (favorites && !favorites.has(getFavoriteKey("script", script.id))) return false;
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

  const favorites = readFavorites();
  scriptGrid.innerHTML = `<ul class="script-rows">${renderedScripts.map((script) => renderScriptRow(script, favorites)).join("")}</ul>${
    renderedScripts.length < visibleScripts.length ? renderMoreButton("more-scripts", "继续显示板子") : ""
  }`;
}

function renderScriptRow(script, favorites) {
  const intro = getMeaningfulText(script, script.text, script.description);
  return `
    <li class="script-row">
      <a href="${escapeHtml(detailPath("scripts", script.id))}" data-link>
        ${renderScriptCardImage(script)}
        <div>
          <h2>${escapeHtml(script.name)}</h2>
          <p><b>${escapeHtml(getScriptLevelLabel(script))}</b> ${
            isPublishedScript(script) ? "" : `<b class="script-status">${escapeHtml(getScriptStatusLabel(script))}</b> `
          }${escapeHtml(intro || `${getScriptRoleCount(script)} 个角色`)}</p>
        </div>
      </a>
      ${renderFavoriteButton("script", script, favorites)}
    </li>`;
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
    getRoleTypeLabel(role),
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
export function getRoleMatches(query, starred = state.roleStarred) {
  const favorites = starred ? readFavorites() : null;
  const matched = state.roles.filter((role) => {
    if (favorites && !favorites.has(getFavoriteKey("role", role.id))) return false;
    const matchesFilter = state.activeFilter === "all" || getShownRoleType(role) === state.activeFilter;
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
  const { visible: visibleRoles, hiddenCount, showAll } = getRoleMatches(query);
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

  const favorites = readFavorites();
  roleGrid.innerHTML = roleTypeOrder
    .map((type) => renderRoleGroup(type, visibleRoles.filter((role) => getShownRoleType(role) === type), favorites))
    .join("");
}

function renderRoleGroup(type, roles, favorites) {
  if (!roles.length) {
    return "";
  }
  const shown = roles.slice(0, getRoleRenderLimit(type));
  const rest = roles.length - shown.length;
  return renderBandGroup({
    type,
    count: roles.length,
    name: "roles",
    body: `<ul class="entry-rows">${shown.map((role) => renderRoleRow(role, favorites)).join("")}</ul>${
      rest ? renderMoreButton("more-roles", `继续显示${typeLabels[type]}（还有 ${rest} 个）`, ` data-type="${type}"`) : ""
    }`,
  });
}

function renderRoleRow(role, favorites) {
  return `
    <li class="entry-row role-row">
      <a href="${escapeHtml(detailPath("roles", role.id))}" data-link>
        ${renderRoleIcon(role)}
        <h3>${escapeHtml(role.name)}</h3>
        <p>${escapeHtml(getRoleAbilityText(role))}</p>
      </a>
      ${renderFavoriteButton("role", role, favorites)}
    </li>`;
}

export function syncFilterButtons() {
  document.querySelectorAll(".filter").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.filter === state.activeFilter));
  });
}

// 搜索资料：宽屏页头和手机首页上的同一个搜索框，结果分角色、板子、术语三组，点了进详情页。
// 目录资料压缩后还有三百多 KB，打开页面时不取，点进搜索框才取（loadBootstrapCatalog）。
import { getFormerNameNote, getRoleScriptSummary, getScriptStatusLabel, isPublishedScript, isRoleInPublishedScript, roleMatchesSearch, scriptMatchesSearch, termMatchesSearch } from "./catalog-indexes.js";
import { loadBootstrapCatalog } from "./catalog-data.js";
import { getRoleTypeLabel, getShownRoleType } from "./catalog-helpers.js";
import { icon } from "./icons.js";
import { detailPath, matchRoute } from "./page-routes.js";
import { renderRoleIcon } from "./script-image.js";
import { state } from "./state.js";
import { escapeHtml } from "./utils.js";

const SHOWN_PER_GROUP = 5;
const TYPING_PAUSE_MS = 120;

/** 页头里的写在 index.html，和这里一字不差（tests/site-search.test.mjs）。place："header" 或 "home"。 */
export function renderSiteSearch(place) {
  return `<div class="site-search site-search--${place}" role="search" data-site-search="${place}"><label class="site-search-field">${icon("search")}<span class="visually-hidden">搜索资料</span><input type="search" placeholder="搜角色、板子、术语" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" /></label><div class="site-search-panel" hidden><p class="site-search-status" role="status"></p><div data-search-results></div></div></div>`;
}

const fold = (text) => String(text || "").toLowerCase().replaceAll("-", " ").trim();

// 名字对上了多少：0 一模一样，1 以它开头，2 名字里有，3 只在别的内容里有（能力、作者、标签……）。
function rankName(names, query) {
  const folded = names.map(fold).filter(Boolean);
  if (folded.includes(query)) return 0;
  if (folded.some((name) => name.startsWith(query))) return 1;
  return folded.some((name) => name.includes(query)) ? 2 : 3;
}

// 一模一样的最前；然后名字里有的，再是别处有的。同一档里先列已上架的：资料大多是草稿板子。一样准的，现在叫这个名字的在前。
const compareHits = (left, right) =>
  left.tier - right.tier || Number(right.published) - Number(left.published) || left.rank - right.rank ||
  Number(Boolean(left.note)) - Number(Boolean(right.note));

function findIn(items, { matches, names, isPublished = () => true, note = () => "", describe }, query, text) {
  return items
    .filter((item) => matches(item, text))
    .map((item) => {
      const rank = rankName(names(item), query);
      return { item, rank, tier: rank && (rank < 3 ? 1 : 2), published: isPublished(item), note: note(item, text), describe };
    })
    .sort(compareHits);
}

const typeTag = (role) => `<b data-type="${escapeHtml(getShownRoleType(role))}">${escapeHtml(getRoleTypeLabel(role))}</b>`;

// 同名的角色不少，靠类型和板子分开；板子标出草稿。
const GROUPS = [
  {
    kind: "roles",
    label: "角色",
    unit: "个角色",
    matches: roleMatchesSearch,
    names: (role) => [role.name, role.englishName, role.en, ...(role.formerNames || [])],
    isPublished: (role) => isRoleInPublishedScript(role),
    note: getFormerNameNote,
    // 原名写在板子前面：板子名长，一行写不下时截掉的是板子。
    describe: (role, note) => [typeTag(role), ...[note, getRoleScriptSummary(role)].filter(Boolean).map(escapeHtml)].join(" · "),
  },
  {
    kind: "scripts",
    label: "板子",
    unit: "个板子",
    matches: scriptMatchesSearch,
    names: (script) => [script.name, script.englishName, script.en],
    isPublished: isPublishedScript,
    describe: (script) =>
      escapeHtml([isPublishedScript(script) ? "" : getScriptStatusLabel(script), script.author || `${(script.roleIds || []).length} 个角色`].filter(Boolean).join(" · ")),
  },
  {
    kind: "terms",
    label: "术语",
    unit: "个术语",
    showAll: true, // 一共四十来个，都列出来
    matches: termMatchesSearch,
    names: (term) => [term.name, term.englishName, ...(term.aliases || [])],
    describe: (term) => escapeHtml(term.summary),
  },
];

/** 三组结果，名字对得最准的一组在前；空的组不列。 */
export function searchCatalog(text) {
  const query = fold(text);
  if (!query) return [];
  return GROUPS.map((group) => ({ ...group, hits: findIn(state[group.kind], group, query, text) }))
    .filter(({ hits }) => hits.length)
    .sort((left, right) => left.hits[0].tier - right.hits[0].tier);
}

// 「全部 12 个角色」：目录页上列出来的就是这 12 个，搜索的字带过去，类型和范围放开。
const DIRECTORY_SEARCH = {
  roles: (roleQuery) => ({ roleQuery, activeFilter: "all", roleScope: "all", roleStarred: false }),
  scripts: (scriptQuery) => ({ scriptQuery, scriptStatusFilter: "all", scriptStarred: false }),
};

// 字写在链接的 # 后面：在新标签页里打开也有，服务器收不到。
const getDirectoryLink = (kind, text) => `/${kind}#${new URLSearchParams({ search: text })}`;

/** 要打开的地址（router.js）是上面那种链接时，把字放进目录页的搜索框，返回 true。字不留在地址里，他接着会改。 */
export function takeDirectorySearch({ pathname, hash }) {
  const text = /^#search=/.test(hash) ? new URLSearchParams(hash.slice(1)).get("search").trim() : "";
  const getSearch = text && DIRECTORY_SEARCH[matchRoute(pathname).page];
  if (!getSearch) return false;
  Object.assign(state, getSearch(text));
  return true;
}

function renderGroup({ kind, label, unit, hits, showAll = false }, text) {
  const shown = showAll ? hits : hits.slice(0, SHOWN_PER_GROUP);
  const rows = shown.map(
    ({ item, note, describe }) => `
      <li${kind === "roles" ? ` data-type="${escapeHtml(getShownRoleType(item))}"` : ""}><a href="${escapeHtml(detailPath(kind, item.id))}" data-link><strong>${kind === "roles" ? renderRoleIcon(item) : ""}${escapeHtml(item.name)}</strong><span>${describe(item, note)}</span></a></li>`,
  );
  return `
    <p class="site-search-group" aria-hidden="true">${label}</p>
    <ul aria-label="${label}">${rows.join("")}
      ${hits.length > shown.length ? `<li><a class="site-search-all" href="${escapeHtml(getDirectoryLink(kind, text))}" data-link>全部 ${hits.length} ${unit}</a></li>` : ""}
    </ul>`;
}

const inputOf = (box) => box.querySelector("input");
const isPhoneBox = (box) => box.dataset.siteSearch === "home";

function setPanel(box, { status = "", isMessage = true, results = "" }) {
  const line = box.querySelector(".site-search-status");
  line.textContent = status;
  line.classList.toggle("visually-hidden", !isMessage); // 找到几个：列表自己看得出来，只念给读屏软件
  box.querySelector("[data-search-results]").innerHTML = results;
  box.querySelector(".site-search-panel").hidden = !status;
}

// 按了回车的搜索框：一列出结果就打开第一条。等资料的时候又改了字、收起来了（清空、点到别处、换了页），就不打开了。
let enteredBox = null;

function closePanel(box) {
  if (enteredBox === box) enteredBox = null;
  setPanel(box, {});
}

// 宽屏上点到或走到别处：下拉的结果收起来，还在等的也不再弹出来，回到搜索框里才重新打开。
let leftBox = null;

function leave(box) {
  leftBox = box;
  closePanel(box);
}

function showResults(box, text) {
  const groups = searchCatalog(text);
  setPanel(box, groups.length
    ? { status: `找到 ${groups.map(({ hits, unit }) => `${hits.length} ${unit}`).join("、")}`, isMessage: false, results: groups.map((group) => renderGroup(group, text)).join("") }
    : { status: "没有匹配的角色、板子或术语。" });
  if (enteredBox !== box) return;
  enteredBox = null;
  box.querySelector(".site-search-panel a")?.click();
}

async function update(box) {
  const typed = () => (box === leftBox ? "" : inputOf(box).value.trim());
  if (!typed()) {
    closePanel(box);
    return;
  }
  if (!state.catalog.bootstrapLoaded) {
    setPanel(box, { status: "正在加载资料…" });
    try {
      await loadBootstrapCatalog();
    } catch (error) {
      console.error(error);
      enteredBox = null; // 之后点「重试」是要看结果
      if (typed()) {
        setPanel(box, {
          status: "资料没能加载，可能是网络断开了。",
          results: '<button type="button" class="secondary-link" data-search-retry>重试</button>',
        });
      }
      return;
    }
  }
  // 等的时候可能又打了字，或者已经清空、去了别处、换了页。
  if (typed()) showResults(box, typed());
  else closePanel(box);
}

let typingTimer = null;

function updateSoon(box) {
  window.clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => updateNow(box), TYPING_PAUSE_MS);
}

function updateNow(box) {
  window.clearTimeout(typingTimer);
  typingTimer = null;
  if (document.activeElement === inputOf(box)) leftBox = null; // 点的地方没有拿走焦点，他接着在打字
  void update(box);
}

// 手机上键盘占掉半个屏幕：搜索时把搜索框移到最上面，结果才有地方。样式让它这时至少占一屏，不然下面不够长，移不上去。
function openOnPhone(box) {
  box.classList.add("is-open");
  box.scrollIntoView?.({ block: "start" });
}

function closeOnPhone(box) {
  if (!inputOf(box).value.trim()) box.classList.remove("is-open");
}

const getBox = (target) => target?.closest?.("[data-site-search]") || null;
const getHeaderBox = () => document.querySelector('[data-site-search="header"]');

/** 换了页：页头里的搜索框清空、收起。首页的那个随页面一起换掉了。 */
export function closeSiteSearch() {
  window.clearTimeout(typingTimer);
  typingTimer = null;
  const box = getHeaderBox();
  if (!box) return;
  inputOf(box).value = "";
  closePanel(box);
}

function handleKeydown(event) {
  const box = getBox(event.target);
  if (!box || event.isComposing || event.keyCode === 229) return; // 拼音还没选完，回车是上屏；Safari 只给 229
  const input = inputOf(box);

  if (event.key === "Escape") {
    event.preventDefault();
    input.value = "";
    closePanel(box);
    input.focus();
  } else if (event.key === "Enter" && event.target === input) {
    event.preventDefault();
    if (isPhoneBox(box)) {
      input.blur(); // 收起键盘，看结果
      return;
    }
    enteredBox = box;
    updateNow(box); // 刚打完字，列着的还是上一个词的结果
  } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
    if (typingTimer) updateNow(box); // 同上
    const links = [...box.querySelectorAll(".site-search-panel a")];
    if (!links.length) return;
    event.preventDefault();
    const index = links.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1);
    (links[index] || (index < 0 ? input : links.at(-1))).focus();
  }
}

/** 启动时调用一次（startApp）。两个搜索框都在 document 上听：首页的那个会随页面重画。 */
export function initSiteSearch() {
  document.addEventListener("input", (event) => {
    const box = getBox(event.target);
    enteredBox = null;
    if (box && !event.isComposing) updateSoon(box);
  });
  document.addEventListener("compositionend", (event) => {
    const box = getBox(event.target);
    if (box) updateSoon(box);
  });
  document.addEventListener("keydown", handleKeydown);

  document.addEventListener("focusin", (event) => {
    const box = getBox(event.target);
    const header = getHeaderBox();
    if (header && header !== box) leave(header);
    if (!box || event.target !== inputOf(box)) return;
    leftBox = null;
    loadBootstrapCatalog().catch(() => {}); // 先取着；没取到，打了字再说
    if (isPhoneBox(box)) openOnPhone(box);
    if (event.target.value.trim()) void update(box);
  });
  document.addEventListener("focusout", (event) => {
    const box = getBox(event.target);
    if (box && isPhoneBox(box)) closeOnPhone(box);
  });
  document.addEventListener("pointerdown", (event) => {
    const header = getHeaderBox();
    if (header && !header.contains(event.target)) leave(header);
  });

  document.addEventListener("click", (event) => {
    const box = getBox(event.target);
    if (box && event.target.closest("[data-search-retry]")) void update(box);
  });
}

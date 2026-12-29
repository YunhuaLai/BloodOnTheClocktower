import { renderDetail, renderLoadError, renderNotFound } from "./catalog-details.js";
import {
  ensureCatalogDetail,
  ensureFullCatalog,
  getDetailCatalog,
  hasCatalogItem,
  loadBootstrapCatalog,
  loadHomeCatalog,
  prefetchCatalogDetail,
} from "./catalog-data.js";
import { syncFavorites, toggleFavorite } from "./catalog-favorites.js";
import { renderHome } from "./catalog-home.js";
import {
  renderRoleIndex,
  renderRoles,
  renderRules,
  renderScriptIndex,
  renderScripts,
  renderTermIndex,
  renderTerms,
  resetRoleRenderLimit,
  resetScriptRenderLimit,
  showMoreRoles,
  showMoreScripts,
  syncFilterButtons,
} from "./catalog-indexes.js";
import { markNewScreen, watchDoubleTaps } from "./double-tap.js";
import { reportCaught } from "./error-report.js";
import { captureGoogleReturn } from "./google-login.js";
import { closeNotesSheets, ensureNotesState, flushNotesState } from "./notes-state.js";
import { saveCatalogForOffline } from "./offline-data.js";
import { setPageMeta } from "./page-head.js";
import { getPageMeta } from "./page-meta.js";
import { LEGAL_PAGES, isStudioHash, matchRoute } from "./page-routes.js";
import { applyView, readView, redrawInPlace, toggleRoleBox } from "./redraw-in-place.js";
import { watchScriptImages } from "./script-image.js";
import { closeSheetViewer, getSheetAddress, isSheetStep, syncSheetViewer } from "./sheet-viewer.js";
import { getNavSection, getSiteNavOf, renderPageLoading, setSiteNav, syncNavCurrent } from "./site-nav.js";
import { closeSiteSearch, initSiteSearch, takeDirectorySearch } from "./site-search.js";
import { app, state } from "./state.js";
import { holdKeyboard, releaseKeyboard } from "./keyboard-proxy.js";

let savedSwipeState = null;
// 用鼠标拖完一局，浏览器还会报一次点击，那一次不算；手指滑完没有点击，下一次按下就不再等它。
let suppressSavedSwipeClick = false;
let searchTimer = null;

// The /notes page is most of the app's code and the home page and encyclopedia never use it, so it is
// loaded on demand (routes/notes.js). notesRoute is that module once it has loaded: the notes page's own
// elements only exist after it rendered them, so the handlers below can rely on it being there.
let notesRoute = null;
let notesRoutePromise = null;
// Counts renderRoute calls: a render that awaited something is stale once a later one has started (the
// user went elsewhere, or left /notes and came back), and must not draw over the page shown now.
let routeRenderCount = 0;

// /notes, also written /notes/.
function isNotesPath(pathname) {
  return matchRoute(pathname).page === "notes";
}

function loadNotesRoute() {
  if (!notesRoutePromise) {
    // Relative, so it stays inside the version this page was loaded from (see CLAUDE.md).
    notesRoutePromise = import("./routes/notes.js").then(
      (module) => {
        notesRoute = module;
        return module;
      },
      (error) => {
        notesRoutePromise = null; // let the next visit to /notes try again
        throw error;
      },
    );
  }
  return notesRoutePromise;
}

function whenIdle(load) {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(load, { timeout: 5000 });
  } else {
    window.setTimeout(load, 2000);
  }
}

// After a page other than /notes is shown: fetch the notes page while the browser is idle, so opening
// it later is instant and still works if the connection drops in between. Skipped in data-saver mode.
function prefetchNotesRoute() {
  if (notesRoute || navigator.connection?.saveData) {
    return;
  }
  whenIdle(() => {
    loadNotesRoute().catch(() => {});
  });
}

// A page's module could not be loaded (offline before it was ever cached, or a deploy removed this
// version from the server). The link is a full page load (no data-link): a new page shell, a new version.
function renderModuleLoadError(name, kept, href) {
  setSiteNav("all"); // whatever the page that did not come would have shown
  document.title = `${name}加载失败 · 血染钟楼对局房间`;
  app.innerHTML = `
    <section class="not-found">
      <p class="eyebrow">加载失败</p>
      <h1>${name}没能打开。</h1>
      <p class="lead">可能是网络断开了，或者网站刚刚更新。${kept}不受影响，刷新页面后再试。</p>
      <a class="primary-link" href="${href}">刷新页面</a>
    </section>
  `;
}

function showLoadError(error) {
  console.error(error);
  reportCaught(error);
  setSiteNav("all");
  renderLoadError();
}

// Where the reader was on each page of the encyclopedia that they have left, by its address: { top, view }. Going back
// to a list or to a script shows it as it was, with the filters and what was typed still in `state`. So do the tabs
// 角色 / 板子 / 术语 / 规则, which are always in reach.
const places = new Map();
let shownPlace = ""; // the encyclopedia page on screen; "" on other pages
let scrolledTo = 0; // on that page: on the way back the browser may have moved it already when popstate comes

const getPlaceKey = ({ pathname, hash }) => `${pathname}${isStudioHash(hash) ? "#studio" : ""}`;

function leavePlace() {
  if (shownPlace) {
    places.set(shownPlace, { top: scrolledTo, view: readView(app) });
    shownPlace = "";
  }
}

// Once an encyclopedia page is drawn; until then the page before stays as it is. returning: by the back or forward
// button, by the page's own 返回, or by its tab from another tab.
function enterPlace(returning) {
  shownPlace = getPlaceKey(window.location);
  const place = returning ? places.get(shownPlace) : null;
  if (place) {
    applyView(app, place.view);
  }
  scrolledTo = place ? place.top : 0;
  window.scrollTo({ top: scrolledTo, behavior: "instant" });
}

export function scrollToHash() {
  if (!window.location.hash) {
    window.scrollTo({ top: 0, behavior: "auto" });
    return;
  }

  requestAnimationFrame(() => {
    const target = document.querySelector(window.location.hash);
    if (target) {
      target.closest("details")?.setAttribute("open", "");
      target.scrollIntoView();
    }
  });
}

let closeRoute;
export async function renderRoute({ returning = false } = {}) {
  // The sheet of a script opened on top of its page, or closed again (/scripts/s001#sheet): the page stays as it is.
  if (isSheetStep() && shownPlace && shownPlace === getPlaceKey(window.location)) {
    syncSheetViewer(app);
    return;
  }
  const renderNumber = ++routeRenderCount;
  const isCurrentRender = () => renderNumber === routeRenderCount;
  try {
    await drawRoute(isCurrentRender, returning);
  } catch (error) {
    // A page the user has already left failed to load: its error must not replace the page shown now.
    if (isCurrentRender()) {
      throw error;
    }
    console.error(error);
  }
}

// The page of one script, role or term. When the details do not come but the catalog has the item, the page
// shows that much and says so; it is drawn again if the details arrive while it is still open.
async function drawDetailRoute(kind, id, isCurrentRender, returning) {
  let drawn = false;
  const draw = (detailsMissing = "") => {
    if (!isCurrentRender()) return;
    const render = () => {
      renderDetail(kind, id, getDetailCatalog(kind, id), { detailsMissing });
      syncFavorites(app);
    };
    if (drawn) {
      redrawInPlace(app, render);
    } else {
      render();
      enterPlace(returning);
      syncSheetViewer(app);
    }
    drawn = true;
  };

  try {
    await ensureCatalogDetail(kind, id, { onPartial: () => draw("loading") });
  } catch (error) {
    if (!hasCatalogItem(kind, id)) {
      throw error;
    }
    console.error(error);
    if (isCurrentRender()) reportCaught(error);
    draw("failed");
    return;
  }
  draw();
}

async function drawRoute(isCurrentRender, returning) {
  // 「全部 12 个角色」 of the search, opened in a tab of its own.
  if (takeDirectorySearch(window.location)) {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }
  leavePlace();
  closeSheetViewer();
  closeRoute?.();
  closeRoute = null;
  const previousPath = state.currentPath;
  const route = matchRoute(window.location.pathname);
  const isNotesRoute = route.page === "notes";
  // Once the page is about to be drawn: until then the previous one is still on screen.
  const showMeta = () => setPageMeta(getPageMeta(route, window.location.search, window.location.hash));
  state.currentPath = window.location.pathname;

  document.body.classList.toggle("notes-route", isNotesRoute);
  syncNavCurrent(getNavSection(route));
  closeSiteSearch();
  if (!isNotesRoute) {
    setSiteNav(getSiteNavOf(route, window.location.hash, window.location.search)); // /notes: once it is drawn, see notes-shell.js
    // Left the game page (back button, a link) with a bottom sheet open: it is gone, so is its scroll lock.
    closeNotesSheets();
    notesRoute?.releaseNotesSheet();
    notesRoute?.leaveNotesBack?.();
  }

  // 组队 and 我的 only need names and types of roles and scripts, and which role-info fields are seats (reading
  // saved games): the catalog has those. The ability data is loaded when a game is opened on /notes.
  if (route.page === "teams") {
    const [notes, teams] = await Promise.all([loadNotesRoute(), import("./routes/teams.js"), loadBootstrapCatalog()]);
    if (!isCurrentRender()) return;
    showMeta();
    window.scrollTo(0, 0);
    ensureNotesState();
    notes.startCloudSync();
    closeRoute = teams.mountTeams(app, navigateTo);
    return;
  }
  if (route.page === "profile") {
    const [notes, profile] = await Promise.all([loadNotesRoute(), import("./routes/profile.js"), loadBootstrapCatalog()]);
    if (!isCurrentRender()) return;
    showMeta();
    window.scrollTo(0, 0);
    ensureNotesState();
    notes.startCloudSync();
    closeRoute = profile.mountProfile(app, { returning });
    return;
  }
  if (route.page === "board") {
    document.body.classList.toggle("notes-route", true);
    const board = await import("./routes/board.js");
    if (!isCurrentRender()) return;
    showMeta();
    closeRoute = board.mountBoard(app);
    return;
  }
  // Everything the puzzle needs is in its module: no catalog to wait for, it works offline.
  if (route.page === "puzzle") {
    let puzzle;
    try {
      puzzle = await import("./routes/puzzle.js");
    } catch (error) {
      console.error(error);
      if (isCurrentRender()) {
        reportCaught(error);
        showMeta();
        renderModuleLoadError("每日推理", "已解开的题", "/puzzle");
      }
      return;
    }
    if (!isCurrentRender()) return;
    showMeta();
    window.scrollTo({ top: 0, behavior: "auto" });
    closeRoute = puzzle.mountPuzzle(app);
    return;
  }
  // 隐私政策 and 使用条款. The server sends them complete (keepServerPage); this is for links inside the app and
  // for the shell opened offline.
  if (LEGAL_PAGES.includes(route.page)) {
    // Already on screen, a link from one section to another: nothing to load, what the reader has opened stays open,
    // and going back returns to the link.
    if (app.querySelector(`[data-legal="${route.page}"]`)) {
      showMeta();
      if (!returning) scrollToHash();
      return;
    }
    let legal;
    try {
      legal = await import("./legal-pages.js");
    } catch (error) {
      console.error(error);
      if (isCurrentRender()) {
        reportCaught(error);
        showMeta();
        renderModuleLoadError(route.page === "privacy" ? "隐私政策" : "使用条款", "已保存的对局", route.path);
      }
      return;
    }
    if (!isCurrentRender()) return;
    showMeta();
    app.innerHTML = legal.buildLegalPage(route.page);
    scrollToHash();
    return;
  }
  if (route.page === "home") {
    await loadHomeCatalog();
    if (!isCurrentRender()) return;
    showMeta();
    renderHome();
    return;
  }

  if (getNavSection(route) !== "wiki") {
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // 自制剧本: a screen of its own at /scripts#studio, also with a shared script in the address.
  if (route.page === "scripts" && isStudioHash(window.location.hash)) {
    const catalogLoading = loadBootstrapCatalog();
    let studio;
    try {
      studio = await import("./studio.js");
    } catch (error) {
      catalogLoading.catch(() => {});
      console.error(error);
      if (isCurrentRender()) {
        reportCaught(error);
        showMeta();
        renderModuleLoadError("自制剧本", "已保存的版本", "/scripts");
      }
      return;
    }
    await catalogLoading;
    if (!isCurrentRender()) return;
    showMeta();
    studio.mountStudio(app, state);
    enterPlace(returning);
    return;
  }

  const renderIndex = { roles: renderRoleIndex, scripts: renderScriptIndex, terms: renderTermIndex, rules: renderRules }[route.page];
  if (renderIndex) {
    await (route.page === "rules" ? loadHomeCatalog() : loadBootstrapCatalog()); // the rules come with the home page's data
    if (!isCurrentRender()) return;
    showMeta();
    renderIndex({ returning });
    enterPlace(returning);
    return;
  }

  if (isNotesRoute) {
    // Both at once; a catalog failure is reported as usual (renderRoute throws), a module failure here.
    const catalogLoading = ensureFullCatalog();
    let notes;
    try {
      notes = await loadNotesRoute();
    } catch (error) {
      catalogLoading.catch(() => {});
      console.error(error);
      if (isCurrentRender()) {
        reportCaught(error);
        showMeta();
        renderModuleLoadError("对局页面", "已保存的对局", "/notes");
      }
      return;
    }
    await catalogLoading;
    if (!isCurrentRender()) {
      return; // the user went elsewhere while it loaded
    }
    showMeta(); // the notes page then puts the game's name into the title
    notes.renderNotesRoute(previousPath);
    markNewScreen(); // 「继续这一局」 on the home page: whatever was shown here before, it is new under that finger
    return;
  }

  if (route.page === "detail") {
    await drawDetailRoute(route.kind, route.id, isCurrentRender, returning);
    return;
  }

  renderNotFound();
}

// inside: this entry was reached from another page of the site, so there is one to go back to (goBack).
// replace: the new address takes the place of this one, and going back leads to where this one was opened from.
function navigateTo(url, { returning = false, replace = false } = {}) {
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  scrolledTo = window.scrollY; // the event of the last scroll may still be on its way
  if (url !== current && replace) {
    window.history.replaceState(window.history.state, "", url);
  } else if (url !== current) {
    window.history.pushState({ inside: true }, "", url);
  }
  renderRoute({ returning }).catch(showLoadError).finally(releaseKeyboard);
}

// The 返回 of a detail page. On a phone it is only an arrow and goes back to the page before, such as the script whose
// role this is; on a wide screen it names the directory and goes there.
function goBack(directory) {
  if (window.matchMedia("(max-width: 720px)").matches && window.history.state?.inside) {
    window.history.back();
  } else {
    navigateTo(directory, { returning: true });
  }
}

// The server sends detail pages, legal pages and not-found pages complete (backend/pages.js): #app then names the page it
// holds. It was drawn by the same functions as here from the same data, so it stays as it is: nothing to wait for,
// nothing to draw again. Its item is fetched once the browser is idle, for when the reader comes back to it from
// another page; a few KB, so in data-saver mode too. The copy of the shell that the Service Worker opens offline
// has no page in it, and after a login link was sent on to /notes the page is not the one to show.
function keepServerPage() {
  const path = app.dataset?.serverPage;
  if (path === undefined) {
    return false;
  }
  delete app.dataset.serverPage;
  const route = matchRoute(window.location.pathname);
  if (path !== route.path) {
    return false;
  }
  state.currentPath = window.location.pathname;
  syncNavCurrent(getNavSection(route));
  setSiteNav(getSiteNavOf(route));
  if (route.page === "detail" && !app.querySelector(".not-found")) {
    shownPlace = getPlaceKey(window.location);
    syncFavorites(app);
    whenIdle(() => prefetchCatalogDetail(route.kind, route.id));
    syncSheetViewer(app);
  }
  // /privacy#services: the section is folded, and not every browser opens it by itself.
  if (document.getElementById(window.location.hash.slice(1))?.closest("details:not([open])")) {
    scrollToHash();
  }
  return true;
}

async function loadInitialCatalog() {
  if (!keepServerPage()) {
    const route = matchRoute(window.location.pathname);
    const { hash, search } = window.location;
    // As the server has sent it already, but for the shell that the Service Worker keeps: that one has the whole navigation.
    setSiteNav(getSiteNavOf(route, hash, search));
    app.innerHTML = renderPageLoading(route, hash, search);
    try {
      await renderRoute();
    } catch (error) {
      showLoadError(error);
    }
  }
  if (!isNotesPath(window.location.pathname)) {
    prefetchNotesRoute();
  }
  void saveCatalogForOffline();
}

// With one of these held down a click opens a link in a new tab or window, or downloads it: that is the browser's.
const opensElsewhere = (event) => event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;

document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-link]");
  if (!link || opensElsewhere(event)) {
    return;
  }

  const url = new URL(link.href);
  if (url.origin !== window.location.origin) {
    return;
  }

  event.preventDefault();
  if (link.hasAttribute("data-back")) {
    goBack(url.pathname);
    return;
  }
  // 去登录卡片这类链接：点按时先把键盘叫出来（iOS 不会在异步加载之后再弹），见 keyboard-proxy.js。
  if (link.hasAttribute("data-keyboard")) holdKeyboard();
  navigateTo(`${url.pathname}${url.search}${takeDirectorySearch(url) ? "" : url.hash}`, {
    replace: link.hasAttribute("data-replace"),
    returning: link.matches(".wiki-tabs a:not([aria-current])"), // the tab of the page on screen leads to its top
  });
});

// A role's name on a script page: its ability opens right there. The name is also the link to its page.
document.addEventListener("click", (event) => {
  const name = event.target.closest("[data-role-name]");
  if (name && !opensElsewhere(event)) {
    event.preventDefault();
    toggleRoleBox(app, name);
  }
});

// 看原版角色表: a link to the picture, shown on top of the page instead of leaving it.
document.addEventListener("click", (event) => {
  const address = opensElsewhere(event) ? "" : getSheetAddress(event.target);
  if (address) {
    event.preventDefault();
    navigateTo(address);
  }
});

// Another part of a script's page. The tabs stay at the top while the part below them scrolls: the next one begins
// at its first line. (No entry in the browser's history: 返回 leaves the page.)
document.addEventListener("change", (event) => {
  if (event.target.matches("[data-page-tab]")) {
    showFromStart(".page-tabs", ".script-panels");
  }
});

// What stays at the top may be further down the page than the first lines of the list below it.
function showFromStart(bars, content) {
  const bottom = Math.max(...[...document.querySelectorAll(bars)].map((bar) => bar.getBoundingClientRect().bottom));
  const hidden = bottom - document.querySelector(content).getBoundingClientRect().top;
  if (hidden > 0) {
    window.scrollBy({ top: -hidden, behavior: "instant" });
  }
}

// The three directories of the encyclopedia. What is typed and chosen lives in `state`, which outlives the page.
const directories = {
  roles: { render: renderRoles, resetLimit: resetRoleRenderLimit, list: "#roleGrid" },
  scripts: { render: renderScripts, resetLimit: resetScriptRenderLimit, list: "#scriptGrid" },
  terms: { render: renderTerms, resetLimit: () => {}, list: "#termGrid" },
};

function updateDirectory(name) {
  const { render, resetLimit, list } = directories[name];
  if (!document.querySelector(list)) {
    return; // left while the last letters were still waiting
  }
  resetLimit();
  render();
  showFromStart(".directory-tools, .directory-search", list);
}

document.addEventListener("click", (event) => {
  const button = event.target.closest(".filter");
  if (!button) {
    return;
  }

  state.activeFilter = button.dataset.filter;
  syncFilterButtons();
  updateDirectory("roles");
});

function toggleStarredFilter(button, name, field) {
  state[field] = !state[field];
  button.setAttribute("aria-pressed", String(state[field]));
  updateDirectory(name);
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-catalog-action]");
  if (!button) {
    return;
  }

  event.preventDefault();
  if (button.dataset.catalogAction === "more-scripts") {
    showMoreScripts();
  } else if (button.dataset.catalogAction === "more-roles") {
    showMoreRoles(button.dataset.type);
  } else if (button.dataset.catalogAction === "toggle-role-scope") {
    state.roleScope = state.roleScope === "all" ? "published" : "all";
    updateDirectory("roles");
  } else if (button.dataset.catalogAction === "starred-roles") {
    toggleStarredFilter(button, "roles", "roleStarred");
  } else if (button.dataset.catalogAction === "starred-scripts") {
    toggleStarredFilter(button, "scripts", "scriptStarred");
  }
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-star]");
  if (!button || !toggleFavorite(button.dataset.star)) {
    return;
  }

  syncFavorites(app);
  // With 只看收藏 on, what was just taken off the list goes. Neither draws anything on the other pages.
  if (state.roleStarred) renderRoles();
  if (state.scriptStarred) renderScripts();
});

document.addEventListener("click", (event) => {
  // detail 是 0：键盘或读屏软件点的。
  if (suppressSavedSwipeClick && event.detail !== 0 && event.target.closest(".notes-saved-item")) {
    suppressSavedSwipeClick = false;
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  const button = event.target.closest("[data-notes-action]");
  if (!button) {
    return;
  }

  if (button.type !== "checkbox") {
    event.preventDefault();
  }
  notesRoute?.handleNotesAction(button);
});

// The search boxes of the directories: which directory, and where in `state` its text is kept.
const directorySearches = new Map([
  ["searchInput", { name: "roles", field: "roleQuery" }],
  ["scriptSearchInput", { name: "scripts", field: "scriptQuery" }],
  ["termSearchInput", { name: "terms", field: "termQuery" }],
]);

document.addEventListener("input", (event) => {
  const search = directorySearches.get(event.target.id);
  if (search) {
    state[search.field] = event.target.value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(updateDirectory, 180, search.name);
    return;
  }

  if (event.target.closest(".notes-setup, .notes-shell, .notes-home, .profile-account")) {
    notesRoute?.handleNotesFieldChange(event.target);
  }
});

// Enter in a lone text field would submit the create form and reload the page; creating is a button.
document.addEventListener("submit", (event) => {
  if (event.target.id === "notesSetupForm") {
    event.preventDefault();
    return;
  }

  // 云同步 card: Enter (or the keyboard's Go) sends the code / logs in without reloading the page.
  if (event.target.matches?.("[data-cloud-form]")) {
    event.preventDefault();
    notesRoute?.handleCloudFormSubmit(event.target);
  }
});

// 速记：按回车就是点「写入」。输入法组字时的回车是在选字（Safari 先结束组字再报告按键，只剩 229 认得出来）；按住不放的不算，
// 不然会替用户答了接着弹出的确认框。
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.repeat || !event.target.matches?.(".notes-brief input")) return;
  event.preventDefault();
  event.target.closest(".notes-brief").querySelector('[data-notes-action="brief"]').click();
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-notes-script-import]")) {
    void notesRoute?.handleSetupScriptImportFile(event.target);
    return;
  }

  if (["scriptStatusFilter", "scriptSort"].includes(event.target.id)) {
    state[event.target.id] = event.target.value;
    updateDirectory("scripts");
    return;
  }

  if (event.target.closest(".notes-setup, .notes-shell, .notes-home")) {
    notesRoute?.handleNotesFieldChange(event.target, true);
  }
});

// A name being typed waits until it is final (notes-name-typing.js).
for (const type of ["compositionstart", "compositionupdate", "compositionend"]) {
  document.addEventListener(type, (event) => notesRoute?.noteComposition(event));
}
document.addEventListener("focusout", (event) => notesRoute?.handleNotesFieldLeave(event.target));
function saveBeforeLeaving(when) {
  notesRoute?.saveTypedName(when);
  flushNotesState();
}
document.addEventListener("visibilitychange", () => {
  // The phone may close a page in the background without another event.
  if (document.visibilityState === "hidden") saveBeforeLeaving("hidden");
});

// Role-info segment and stepper buttons, and the buttons of a game's bars, a 玩家 list row, the ring, the sheets of a player
// and of 「记一条信息」 or the night guide (typing a claim or extra info and then tapping a seat number, status, tag or the
// next phase) keep focus where it is: blurring a typed field would fire `change`, re-render the page before the tap's
// click, and drop the click. The `input` event has already saved what was typed, or handleNotesAction does (a name).
// Only while something is being typed in: a button that never got the focus makes the browser take the tap for a key, and
// draw its ring around whatever the sheet it opens puts the focus on.
document.addEventListener("mousedown", (event) => {
  if (!document.activeElement?.matches?.("input, textarea, select")) return;
  if (event.target.closest('.notes-game-bar button, .notes-dock button, .notes-roleinfo-step, .notes-roleinfo-segment, .notes-roleinfo-ability-toggle, .story-truth-chip, .notes-seat-row button, .notes-ring button, .notes-seat-panel button, .notes-column button, .notes-player-sheet button, .notes-player-sheet summary, .notes-record-sheet button, .notes-record-sheet summary, .story-player-sheet button, [data-guide] button')) {
    event.preventDefault();
  }
});

document.addEventListener("pointerdown", (event) => {
  suppressSavedSwipeClick = false;
  const swipe = event.target.closest("[data-swipe-game-id]");
  if (
    !swipe ||
    event.target.closest(".notes-saved-star, .notes-saved-more")
  ) {
    return;
  }

  savedSwipeState = {
    swipe,
    gameId: swipe.dataset.swipeGameId,
    startX: event.clientX,
    startY: event.clientY,
    deltaX: 0,
    dragging: false,
    pointerId: event.pointerId,
  };
});

document.addEventListener("pointermove", (event) => {
  if (!savedSwipeState || savedSwipeState.pointerId !== event.pointerId) {
    return;
  }

  const deltaX = event.clientX - savedSwipeState.startX;
  const deltaY = event.clientY - savedSwipeState.startY;
  if (!savedSwipeState.dragging && Math.abs(deltaX) < 12) {
    return;
  }

  if (!savedSwipeState.dragging && Math.abs(deltaY) > Math.abs(deltaX)) {
    savedSwipeState = null;
    return;
  }

  savedSwipeState.dragging = true;
  savedSwipeState.deltaX = Math.max(-120, Math.min(120, deltaX));
  savedSwipeState.swipe.classList.add("is-swiping");
  savedSwipeState.swipe.style.transform = `translateX(${savedSwipeState.deltaX}px)`;
});

document.addEventListener("pointerup", (event) => {
  if (!savedSwipeState || savedSwipeState.pointerId !== event.pointerId) {
    return;
  }

  const { swipe, gameId, deltaX, dragging } = savedSwipeState;
  savedSwipeState = null;
  swipe.classList.remove("is-swiping");
  swipe.style.transform = "";

  if (dragging) {
    suppressSavedSwipeClick = true;
  }

  if (!dragging || Math.abs(deltaX) < 72) {
    return;
  }

  if (!notesRoute) {
    return;
  }
  const notes = ensureNotesState();
  if (deltaX > 0) {
    notesRoute.toggleGameFavorite(notes, gameId);
  } else {
    notesRoute.deleteSavedGames(notes, [gameId], "删除这个对局？");
  }
});

window.addEventListener("popstate", (event) => {
  // 对局页里的一步（关弹层、回列表）：页面还是同一页，不重画，也不让别处当成换了页（notes-back.js）。
  if (notesRoute?.handleNotesPop?.()) {
    event.stopImmediatePropagation();
    return;
  }
  // 页面画好（或加载失败）后，点按时叫出键盘的占位输入框就没用了（keyboard-proxy.js）。
  renderRoute({ returning: true }).catch(showLoadError).finally(releaseKeyboard);
});

window.addEventListener("scroll", () => {
  scrolledTo = window.scrollY;
}, { passive: true });

window.addEventListener("pagehide", () => saveBeforeLeaving("closing"));

// A 云同步 login link from the email (#access_token=... or #error=...) lands on Supabase's Site URL, which
// may be the home page rather than /notes: open /notes with it, where notes-cloud.js signs in.
function redirectAuthLinkToNotes() {
  const hash = String(window.location.hash || "");
  if (/^#(?:.*&)?(access_token|error_description|error)=/.test(hash) && !isNotesPath(window.location.pathname)) {
    window.history.replaceState({}, "", `/notes${hash}`);
  }
}

export function startApp() {
  watchDoubleTaps();
  if (!captureGoogleReturn()) redirectAuthLinkToNotes();
  watchScriptImages();
  initSiteSearch();
  loadInitialCatalog();
}

// 站点的页头和导航（index.html）：哪一项亮着，哪些页面不显示。宽屏上导航在页头里，手机上固定在屏幕底部（base.css）。
import { LEGAL_PAGES, TEAM_TABS, getTeamView, isStudioHash } from "./page-routes.js";
import { PROFILE_SCREENS, getProfileScreen } from "./profile/screens.js";

/** 这一页算在导航的哪一项下面；空的是哪一项都不亮。 */
export function getNavSection(route) {
  const page = route.page === "detail" ? route.kind : route.page;
  if (["roles", "scripts", "terms"].includes(page)) {
    return "wiki"; // 百科没有自己的网址，导航指向角色目录
  }
  return ["home", "notes", "teams", "profile"].includes(page) ? page : "";
}

export function syncNavCurrent(section) {
  document.querySelectorAll?.(".nav a[data-nav]").forEach((link) => {
    if (link.dataset.nav === section) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

// 页头和导航显示多少。除了 "none"，说的都是手机，宽屏上页头总是在：
// - "all"：都有；
// - "tabs"：只有底部导航。百科：目录页最上面就是「角色 / 板子 / 术语」，详情页最上面是返回和收藏；组队的四个标签；「我的」：最上面就是昵称。404 页也是；
// - "wide"：都没有，最上面是自己的返回。自制剧本、小队详情、创建和编辑小队、/puzzle（下面都是自己的按钮）、「我的」下面的几屏、隐私政策和使用条款；
// - "none"：宽屏上也没有。对局里面、创建对局、收到的对局和 /board：它们有自己的工具栏和返回。
const HIDING_CLASSES = {
  all: [],
  tabs: ["hide-site-header"],
  wide: ["hide-site-header", "hide-site-tabs"],
  none: ["hide-site-chrome"],
};

/** <body> 上的类（base.css）。服务端下发页面时就写好（backend/pages.js），不等脚本跑完再把页头藏掉。 */
export function getSiteNavClasses(shown) {
  return HIDING_CLASSES[shown];
}

export function setSiteNav(shown) {
  const classes = getSiteNavClasses(shown);
  for (const name of new Set(Object.values(HIDING_CLASSES).flat())) {
    document.body?.classList?.toggle(name, classes.includes(name));
  }
}

/**
 * 不在对局页时，一页显示多少。hash 只有浏览器知道。search 只看是组队的哪一页，不写到别处。
 * 对局页要画出来才知道是大厅还是对局里面，由 notes-shell.js 设。
 */
export function getSiteNavOf(route, hash = "", search = "") {
  const { page } = route;
  if (page === "board") {
    return "none";
  }
  const isScreen = (page === "scripts" && isStudioHash(hash)) || (page === "profile" && PROFILE_SCREENS.has(getProfileScreen(hash)));
  if (isScreen || page === "puzzle" || LEGAL_PAGES.includes(page)) {
    return "wide";
  }
  if (page === "teams") {
    return TEAM_TABS.includes(getTeamView(search)) ? "tabs" : "wide";
  }
  return page === "profile" || page === "not-found" || getNavSection(route) === "wiki" ? "tabs" : "all";
}

// 三个目录共用的标签：导航里只有「百科」一项，从这里换到板子和术语。
const WIKI_TABS = [
  { page: "roles", label: "角色" },
  { page: "scripts", label: "板子" },
  { page: "terms", label: "术语" },
];

export function renderWikiTabs(current) {
  return `
    <nav class="wiki-tabs" aria-label="百科目录">
      ${WIKI_TABS.map(({ page, label }) => `<a href="/${page}" data-link${page === current ? ' aria-current="page"' : ""}>${label}</a>`).join("")}
    </nav>
  `;
}

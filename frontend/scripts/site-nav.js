// 站点的页头和导航（index.html）：哪一项亮着，哪些页面不显示。宽屏上导航在页头里，手机上固定在屏幕底部（base.css）。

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

/**
 * 页头和导航显示多少：
 * - "all"：都有；
 * - "header"：手机上没有底部导航，页头照旧。/puzzle：提交答案的按钮条在那里；
 * - "none"：都没有。对局里面、创建对局、收到的对局和 /board：它们有自己的工具栏和返回。
 */
export function setSiteNav(shown) {
  const { classList } = document.body || {};
  classList?.toggle("hide-site-chrome", shown === "none");
  classList?.toggle("hide-site-tabs", shown === "header");
}

/** 不在对局页时，一页显示多少。对局页要画出来才知道是大厅还是对局里面，由 notes-shell.js 设。 */
export function getSiteNavOf(route) {
  if (route.page === "board") {
    return "none";
  }
  return route.page === "puzzle" ? "header" : "all";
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

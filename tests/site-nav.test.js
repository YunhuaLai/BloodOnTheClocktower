// 站点的页头和导航（index.html、site-nav.js）：写死在 index.html 里的那一份和模块画的一致，哪一项亮着，哪些页面不显示。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const FRONTEND = path.resolve(__dirname, "../frontend");
const read = (file) => fs.readFileSync(path.join(FRONTEND, file), "utf8").replaceAll("\r\n", "\n");
const load = (name) => import(`../frontend/scripts/${name}`);

test("index.html 里写死的导航图标和外观按钮，和模块画的一字不差", async () => {
  const [{ icon }, { renderThemeToggle }] = await Promise.all([load("icons.js"), load("theme.js")]);
  const html = read("index.html");
  const links = [...html.matchAll(/<a href="([^"]+)" data-link data-nav="([^"]+)">(<svg.*?<\/svg>)([^<]+)<\/a>/g)];
  assert.deepEqual(
    links.map(([, href, name, , label]) => [name, href, label]),
    [["home", "/", "首页"], ["wiki", "/roles", "百科"], ["notes", "/notes", "对局"], ["teams", "/teams", "组队"], ["profile", "/profile", "我的"]],
  );
  links.forEach(([, , name, svg]) => assert.equal(svg, icon(name), name));
  assert.ok(html.includes(renderThemeToggle()));
});

// 地址：[亮着的一项, 显示多少]。对局页要画出来才知道是大厅还是对局里面，见 tests/notes-split-layout.test.js。
const PAGES = {
  "/": ["home", "all"],
  "/notes": ["notes", "all"],
  "/teams": ["teams", "all"],
  "/profile": ["profile", "all"],
  "/board": ["", "none"],
  "/puzzle": ["", "header"],
  "/roles": ["wiki", "all"],
  "/scripts": ["wiki", "all"],
  "/terms": ["wiki", "all"],
  "/privacy": ["", "all"],
  "/terms-of-service": ["", "all"],
  "/roles/r001": ["wiki", "all"],
  "/scripts/s001": ["wiki", "all"],
  "/terms/day": ["wiki", "all"],
  "/no-such-page": ["", "all"],
};

test("每个页面亮哪一项、显示多少：角色、板子、术语的目录和详情页都算百科", async () => {
  const [{ PAGE_ROUTES, matchRoute }, { getNavSection, getSiteNavOf }] = await Promise.all([load("page-routes.js"), load("site-nav.js")]);
  PAGE_ROUTES.forEach(({ path: address }) => assert.ok(PAGES[address], `${address} 要写进这张表`));
  for (const [address, expected] of Object.entries(PAGES)) {
    const route = matchRoute(address);
    assert.deepEqual([getNavSection(route), getSiteNavOf(route)], expected, address);
  }
});

test("显示多少写成 body 的类名，样式按类名收起页头和底部导航", async (t) => {
  const { setSiteNav } = await load("site-nav.js");
  const previous = global.document;
  t.after(() => { global.document = previous; });
  const classes = new Set();
  global.document = { body: { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } } };
  const after = (shown) => {
    setSiteNav(shown);
    return [...classes];
  };
  assert.deepEqual([after("none"), after("header"), after("all")], [["hide-site-chrome"], ["hide-site-tabs"], []]);

  const styles = read("styles/base.css");
  assert.match(styles, /\.hide-site-chrome \.topbar[^{]*\{\s*display: none;/);
  assert.match(styles, /\.hide-site-tabs \.nav[^{]*\{\s*display: none;/);
});

test("目录页顶上的三个标签：当前的一个标出来", async () => {
  const { renderWikiTabs } = await load("site-nav.js");
  const tabs = (current) => [...renderWikiTabs(current).matchAll(/<a href="([^"]+)" data-link( aria-current="page")?>([^<]+)<\/a>/g)];
  assert.deepEqual(tabs("scripts").map(([, href, , label]) => [href, label]), [["/roles", "角色"], ["/scripts", "板子"], ["/terms", "术语"]]);
  for (const current of ["roles", "scripts", "terms"]) {
    assert.deepEqual(tabs(current).filter(([, , isCurrent]) => isCurrent).map(([, href]) => href), [`/${current}`]);
  }
});

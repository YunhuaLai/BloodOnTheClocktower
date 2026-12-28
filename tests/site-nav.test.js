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

// 地址：[亮着的一项, 显示多少]。对局页还要看参数，见下面；画出来以后再设一次，见 tests/notes-split-layout.test.js。
const PAGES = {
  "/": ["home", "all"],
  "/notes": ["notes", "tabs"],
  "/teams": ["teams", "tabs"],
  "/profile": ["profile", "tabs"],
  "/board": ["", "none"],
  "/puzzle": ["", "wide"],
  "/roles": ["wiki", "tabs"],
  "/scripts": ["wiki", "tabs"],
  "/terms": ["wiki", "tabs"],
  "/rules": ["wiki", "tabs"],
  "/privacy": ["", "wide"],
  "/terms-of-service": ["", "wide"],
  "/roles/r001": ["wiki", "tabs"],
  "/scripts/s001": ["wiki", "tabs"],
  "/terms/day": ["wiki", "tabs"],
  "/no-such-page": ["", "tabs"],
};

test("每个页面亮哪一项、显示多少：角色、板子、术语的目录、详情页和规则都算百科，手机上只有底部导航", async () => {
  const [{ PAGE_ROUTES, matchRoute }, { getNavSection, getSiteNavOf }] = await Promise.all([load("page-routes.js"), load("site-nav.js")]);
  PAGE_ROUTES.forEach(({ path: address }) => assert.ok(PAGES[address], `${address} 要写进这张表`));
  for (const [address, expected] of Object.entries(PAGES)) {
    const route = matchRoute(address);
    assert.deepEqual([getNavSection(route), getSiteNavOf(route)], expected, address);
  }
});

test("网址要打开一局对局、创建对局或收到的对局时，一开始就没有导航，先有返回；大厅和别的页面照旧", async () => {
  const [{ matchRoute }, { getSiteNavOf, renderPageLoading }] = await Promise.all([load("page-routes.js"), load("site-nav.js")]);
  const notes = matchRoute("/notes");
  const back = /<a class="notes-icon-button" href="\/notes" aria-label="返回对局列表">/; // 没有 data-link：不靠脚本
  for (const [search, shown] of Object.entries({
    "?game=G1": "none", "?game=G1&panel=share": "none", "?create=1": "none", "?create=1&script=G1": "none", "?share=G1": "none", "?share=": "none",
    "": "tabs", "?import=1": "tabs", "?game=": "tabs", "?create=0": "tabs", "?utm_source=G1": "tabs",
  })) {
    assert.equal(getSiteNavOf(notes, "", search), shown, search);
    const html = renderPageLoading(notes, "", search);
    assert.equal(back.test(html), shown === "none", search);
    assert.match(html, /aria-busy="true"[^]*正在加载资料…/, search);
    assert.ok(!html.includes("G1"), "参数不写进页面");
  }

  const tabs = /<nav class="wiki-tabs"/;
  for (const [address, hash, hasTabs] of [["/roles", "", true], ["/scripts", "", true], ["/terms", "", true], ["/rules", "", true], ["/scripts", "#studio", false], ["/roles/r001", "", false], ["/", "", false]]) {
    const route = matchRoute(address);
    assert.equal(getSiteNavOf(route, hash, "?game=G1&share=G1"), getSiteNavOf(route, hash), address);
    const html = renderPageLoading(route, hash, "?game=G1&share=G1");
    assert.deepEqual([tabs.test(html), back.test(html)], [hasTabs, false], address + hash);
  }
});

test("自制剧本在板子目录的地址里，手机上整屏显示", async () => {
  const [{ isStudioHash, matchRoute }, { getSiteNavOf }, { getPageMeta }] = await Promise.all([load("page-routes.js"), load("site-nav.js"), load("page-meta.js")]);
  const scripts = matchRoute("/scripts");
  for (const hash of ["#studio", "#studio=name=%E5%89%A7%E6%9C%AC&ids=r001"]) {
    assert.ok(isStudioHash(hash), hash);
    assert.equal(getSiteNavOf(scripts, hash), "wide", hash);
    assert.equal(getPageMeta(scripts, "", hash).title, "自制剧本 · 血染钟楼百科", hash);
  }
  for (const hash of ["", "#", "#studio-old", "#scripts"]) {
    assert.ok(!isStudioHash(hash), hash);
    assert.equal(getSiteNavOf(scripts, hash), "tabs", hash);
  }
  assert.equal(getSiteNavOf(matchRoute("/roles"), "#studio"), "tabs");
});

test("组队是一个地址带不同参数：四个标签下面有导航，小队详情、创建和编辑手机上整屏显示", async () => {
  const [{ TEAM_TABS, getTeamView, matchRoute }, { getSiteNavOf }] = await Promise.all([load("page-routes.js"), load("site-nav.js")]);
  const teams = matchRoute("/teams");
  const views = {
    "": ["all", "tabs"], "?mine": ["mine", "tabs"], "?inbox": ["inbox", "tabs"], "?crews": ["crews", "tabs"], "?id=": ["all", "tabs"], "?utm_source=qr": ["all", "tabs"],
    "?id=a": ["detail", "wide"], "?id=a&edit": ["edit", "wide"], "?new": ["new", "wide"], "?new&crew=c": ["new", "wide"], "?again=a": ["new", "wide"], "?round=r": ["round", "wide"],
  };
  for (const [search, expected] of Object.entries(views)) {
    assert.deepEqual([getTeamView(search), getSiteNavOf(teams, "", search)], expected, search);
    assert.equal(TEAM_TABS.includes(expected[0]), expected[1] === "tabs", search);
  }
  assert.equal(getSiteNavOf(matchRoute("/"), "", "?id=a"), "all", "别的页面不看这些参数");
});

test("「我的」下面的几屏手机上整屏显示；主页、编辑资料的弹层和不认识的井号留着底部导航", async () => {
  const [{ matchRoute }, { getSiteNavOf }, { PROFILE_SCREENS, PROFILE_EDIT }, { getPageMeta }] = await Promise.all([
    load("page-routes.js"), load("site-nav.js"), load("profile/screens.js"), load("page-meta.js"),
  ]);
  const profile = matchRoute("/profile");
  assert.equal(PROFILE_SCREENS.size, 8);
  for (const [id, title] of PROFILE_SCREENS) {
    assert.equal(getSiteNavOf(profile, `#${id}`), "wide", id);
    assert.equal(getPageMeta(profile, "", `#${id}`).title, `${title} · 血染钟楼对局房间`, id);
  }
  for (const hash of ["", "#", `#${PROFILE_EDIT}`, "#nothing"]) {
    assert.equal(getSiteNavOf(profile, hash), "tabs", hash);
    assert.equal(getPageMeta(profile, "", hash).title, "我的 · 血染钟楼对局房间", hash);
  }
  assert.equal(getSiteNavOf(matchRoute("/teams"), "#account"), "tabs", "别的页面不看井号");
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
  assert.deepEqual(
    [after("none"), after("tabs"), after("wide"), after("all")],
    [["hide-site-chrome"], ["hide-site-header"], ["hide-site-header", "hide-site-tabs"], []],
  );

  const styles = read("styles/base.css");
  assert.match(styles, /\.hide-site-chrome \.topbar[^{]*\{\s*display: none;/);
  assert.match(styles, /\.hide-site-tabs \.nav[^{]*\{\s*display: none;/);
  // 底部导航在页头里面，所以页头不能整个 display: none，只能把自己的东西收起来。
  assert.match(styles, /body\.hide-site-header \.topbar \{\s*min-height: 0;/);
  assert.doesNotMatch(styles, /\.hide-site-header \.topbar[^{]*\{[^}]*display: none;/);
});

test("目录页和规则顶上的四个标签：当前的一个标出来", async () => {
  const { renderWikiTabs } = await load("site-nav.js");
  const tabs = (current) => [...renderWikiTabs(current).matchAll(/<a href="([^"]+)" data-link( aria-current="page")?>([^<]+)<\/a>/g)];
  assert.deepEqual(tabs("scripts").map(([, href, , label]) => [href, label]), [["/roles", "角色"], ["/scripts", "板子"], ["/terms", "术语"], ["/rules", "规则"]]);
  for (const current of ["roles", "scripts", "terms", "rules"]) {
    assert.deepEqual(tabs(current).filter(([, , isCurrent]) => isCurrent).map(([, href]) => href), [`/${current}`]);
  }
});

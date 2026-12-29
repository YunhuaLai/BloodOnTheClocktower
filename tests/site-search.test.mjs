// 搜索资料：页头和首页上的同一个搜索框（site-search.js）。页面画在假 DOM 上（fixtures/mini-dom.mjs）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createPage } from "./fixtures/mini-dom.mjs";

const page = createPage();
let pending = null; // 停下来不打字之后要做的事
globalThis.window = {
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  setTimeout: (callback) => { pending = callback; return 1; },
  clearTimeout: () => { pending = null; },
  addEventListener: () => {},
};
globalThis.document = page.document;
const { closeSiteSearch, initSiteSearch, renderSiteSearch, searchCatalog, takeDirectorySearch } = await import("../frontend/scripts/site-search.js");
const { state } = await import("../frontend/scripts/state.js");
initSiteSearch();

const role = (id, name, more = {}) => ({ id, name, type: "townsfolk", ability: "", scriptIds: ["s1"], ...more });
const script = (id, name, more = {}) => ({ id, name, status: "published", tags: [], ...more });
const term = (id, name, more = {}) => ({ id, name, category: "流程", summary: "", ...more });
const CATALOG = {
  rules: [], jinxes: [],
  scripts: [
    script("s1", "暗流涌动", { englishName: "Trouble Brewing", level: "入门", tags: ["推荐首局", "低混乱"] }),
    script("s2", "占卜师之夜", { status: "draft", level: "民间自定义剧本", author: "小熊" }),
  ],
  roles: [
    role("r1", "占卜师", { hasIcon: true, englishName: "fortune-teller", ability: "每个夜晚，你要选择两名玩家。" }),
    role("r2", "占卜师学徒", { scriptIds: ["s2"] }),
    role("r3", "大占卜师", { type: "demon" }),
    role("r4", "酒鬼", { type: "outsider", ability: "你以为你是占卜师。" }),
    role("r5", "占卜师", { type: "minion", scriptIds: ["s2"] }),
    ...[6, 7, 8].map((number) => role(`r${number}`, `骑士${number}`, { ability: "和占卜师一起行动。" })),
  ],
  terms: [
    term("night", "夜晚", { aliases: ["黑天"], summary: "占卜师在这时行动。" }),
    term("day", "白天"),
    term("ghost-vote", "死亡投票", { englishName: "Ghost vote", summary: "死亡以后还有一票。" }),
    term("voting", "投票", { englishName: "Vote", summary: "举手<表决>。" }),
  ],
};

// 取资料：答应哪些地址、等不等。
let requests = [];
let isOnline = true;
let release = null; // 有它时请求先等着，调用它才答
globalThis.fetch = async (url) => {
  requests.push(url);
  if (release) await new Promise((resolve) => { release = resolve; });
  if (!isOnline) throw new TypeError("offline");
  return { ok: true, status: 200, json: async () => structuredClone(CATALOG) };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const fire = (type, target, more = {}) => {
  const event = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...more };
  (page.listeners[type] || []).forEach((listener) => listener(event));
  return event;
};

page.app.innerHTML = `<h1>首页</h1>${renderSiteSearch("header")}${renderSiteSearch("home")}`;
function openBox(place) {
  const box = page.app.querySelector(`[data-site-search="${place}"]`);
  const input = box.querySelector("input");
  const find = (selector) => box.querySelector(selector);
  return {
    box, input, find,
    focus() { input.focus(); fire("focusin", input); },
    // 点页面上别的地方。
    leave() { fire("pointerdown", page.app.querySelector("h1")); input.blur(); },
    async type(text, more) {
      input.value = text;
      fire("input", input, more);
      const isWaiting = Boolean(pending);
      pending?.();
      pending = null;
      await settle();
      return isWaiting;
    },
    // 打了字，还没等到结果就走了。
    async typeAndLeave(text) {
      this.focus();
      input.value = text;
      fire("input", input);
      pending();
      const wasOpen = this.isOpen();
      this.leave();
      await settle();
      return wasOpen;
    },
    key: (key, target = input, more) => fire("keydown", target, { key, ...more }),
    isOpen: () => !find(".site-search-panel").hidden,
    status: () => find(".site-search-status").textContent,
    links: () => box.querySelectorAll(".site-search-panel a"),
  };
}
const header = openBox("header");
const home = openBox("home");
// 打开了哪些结果。
const opened = [];
[header, home].forEach(({ box }) => box.addEventListener("click", ({ target }) => opened.push(target.closest("a").getAttribute("href"))));
const names = (text) => searchCatalog(text).map(({ kind, hits }) => [kind, ...hits.map(({ item }) => item.id)]);

test("页头里的搜索框写死在 index.html，和模块画的一字不差", () => {
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.ok(html.includes(renderSiteSearch("header")));
});

test("点进搜索框才取资料；没取到时说明并给重试", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.deepEqual(requests, [], "页面打开时不取");
  isOnline = false;
  home.focus();
  await settle();
  assert.ok(requests.length > 0);
  assert.equal(home.isOpen(), false, "还没打字，不打扰");

  await home.type("占卜师");
  assert.equal(home.status(), "资料没能加载，可能是网络断开了。");
  assert.equal(home.find("[data-search-retry]").textContent, "重试");
  assert.equal(await header.typeAndLeave("占卜师"), true);
  assert.equal(header.isOpen(), false, "已经点到别处，没取到也不弹出来");
  header.focus();
  header.key("Enter");
  await settle();
  assert.equal(header.status(), "资料没能加载，可能是网络断开了。");

  isOnline = true;
  release = () => {};
  fire("click", home.find("[data-search-retry]"));
  assert.equal(home.status(), "正在加载资料…");
  await settle();
  release();
  release = null;
  await settle();
  assert.equal(home.status(), "找到 8 个角色、1 个板子、1 个术语");
  fire("click", header.find("[data-search-retry]"));
  await settle();
  assert.equal(header.status(), "找到 8 个角色、1 个板子、1 个术语");
  assert.deepEqual(opened, [], "之前那一下回车没取到就算了，重试是要看结果");

  // 取到了就不再取。
  requests = [];
  header.focus();
  await home.type("白天");
  assert.equal(home.status(), "找到 1 个术语");
  assert.deepEqual(requests, []);
});

test("分三组：一模一样的名字在最前，再是名字里有的，最后是别处有的；已上架的先列", () => {
  assert.deepEqual(names("占卜师"), [
    ["roles", "r1", "r5", "r3", "r2", "r4", "r6", "r7", "r8"],
    ["scripts", "s2"],
    ["terms", "night"],
  ]);
  assert.deepEqual(names("Fortune Teller"), [["roles", "r1"]], "英文名不分大小写，空格和连字符一样");
  assert.deepEqual(names("黑天"), [["terms", "night"]], "别名");
  assert.deepEqual(names("暗流涌动")[0], ["scripts", "s1"], "名字一模一样的一组在前，角色是因为在这个板子里才列出来的");
  assert.deepEqual(names("低混乱"), [["scripts", "s1"]]);
  assert.deepEqual([names("  "), names("没有这个")], [[], []]);
});

test("每组列五个，再给一条去目录页看全部；同名的靠类型和板子分开，草稿标出来", async () => {
  await home.type("占卜师");
  const [roles, scripts] = home.box.querySelectorAll("ul");
  const text = (element) => element.textContent.replace(/\s+/g, " ").trim();
  assert.equal(roles.getAttribute("aria-label"), "角色");
  // 名字前面是图标；没有图标的是写着首字的圆，颜色从外面的 data-type 来。读屏软件都不念。
  assert.deepEqual(roles.querySelectorAll(".role-icon").map((icon) => icon.getAttribute("src") || icon.textContent), ["/assets/roles/small/r1.webp", "占", "大", "占", "酒"]);
  assert.equal(roles.querySelectorAll("li")[1].getAttribute("data-type"), "minion");
  roles.querySelectorAll("span.role-icon").forEach((icon) => {
    assert.equal(icon.getAttribute("aria-hidden"), "true");
    icon.remove();
  });
  assert.deepEqual(roles.querySelectorAll("a").map((link) => [link.getAttribute("href"), text(link)]), [
    ["/roles/r1", "占卜师镇民 · 暗流涌动"],
    ["/roles/r5", "占卜师爪牙 · 占卜师之夜"],
    ["/roles/r3", "大占卜师恶魔 · 暗流涌动"],
    ["/roles/r2", "占卜师学徒镇民 · 占卜师之夜"],
    ["/roles/r4", "酒鬼外来者 · 暗流涌动"],
    [`/roles#search=${encodeURIComponent("占卜师")}`, "全部 8 个角色"],
  ]);
  assert.equal(text(scripts), "占卜师之夜草稿 · 小熊");
});

test("术语按英文名也找得到，对得准的在前；名字下面写的是它的意思", async () => {
  assert.deepEqual(names("vote"), [["terms", "voting", "ghost-vote"]]);
  assert.deepEqual(names("Ghost Vote"), [["terms", "ghost-vote"]]);
  await home.type("vote");
  const rows = home.box.querySelectorAll("li a");
  assert.deepEqual(rows.map((link) => [link.getAttribute("href"), link.textContent.replace(/\s+/g, " ").trim()]), [
    ["/terms/voting", "投票举手<表决>。"],
    ["/terms/ghost-vote", "死亡投票死亡以后还有一票。"],
  ]);
});

test("「全部 N 个」的链接自己带着要搜的字：新标签页里打开也有，点它的那一页不动", async () => {
  const filters = { roleQuery: "投毒者", activeFilter: "demon", roleScope: "published", roleStarred: true };
  Object.assign(state, filters);
  const read = () => Object.fromEntries(Object.keys(filters).map((key) => [key, state[key]]));
  await home.type("占卜师");
  const link = home.find(".site-search-all");
  fire("click", link, { ctrlKey: true });
  assert.deepEqual(read(), filters, "按住 Ctrl 点：换的是另一个标签页");

  // 路由打开这个地址时：目录页上列出来的就是这 8 个，类型和范围放开。
  const open = (address) => takeDirectorySearch(new URL(address, "https://site.test"));
  assert.equal(open(link.getAttribute("href")), true);
  assert.deepEqual(read(), { roleQuery: "占卜师", activeFilter: "all", roleScope: "all", roleStarred: false });

  Object.assign(state, { scriptQuery: "", scriptStatusFilter: "draft", scriptStarred: true });
  assert.equal(open(`/scripts#${new URLSearchParams({ search: "a & b=1 #%" })}`), true);
  assert.deepEqual([state.scriptQuery, state.scriptStatusFilter, state.scriptStarred], ["a & b=1 #%", "all", false]);

  for (const address of ["/roles", "/roles#search=", "/roles#search", "/roles/r1#search=x", "/#search=x", "/terms#search=x", "/scripts#studio=name=x&ids=r1"]) {
    assert.equal(open(address), false, address);
  }
  assert.deepEqual([state.roleQuery, state.scriptQuery], ["占卜师", "a & b=1 #%"]);
});

test("按旧名字也找得到，写着原名；现在就叫这个名字的在前，别的时候不写", () => {
  const before = state.roles;
  state.roles = [
    role("n1", "气球驾驶员", { formerNames: ["热气球"] }),
    role("n2", "热气球", { scriptIds: [] }),
  ];
  const find = (text) => searchCatalog(text).flatMap(({ hits }) => hits).map(({ item, note, describe }) => [item.id, describe(item, note)]);
  const present = '<b data-type="townsfolk">镇民</b> · 暗流涌动';
  assert.deepEqual(find("热气球"), [
    ["n1", present.replace(" · ", " · 原名 热气球 · ")], ["n2", '<b data-type="townsfolk">镇民</b> · 未归属板子'],
  ], "没有板子用的旧角色在后面");
  assert.equal(find("热气")[0][1], present.replace(" · ", " · 原名 热气球 · "));
  assert.deepEqual(find("气球驾驶"), [["n1", present]]);
  assert.deepEqual(find("气球").find(([id]) => id === "n1"), ["n1", present], "现名里就有");

  state.roles = [role("n1", "气球驾驶员", { formerNames: ["热气球"] }), role("n3", "热气球")];
  assert.deepEqual(find("热气球").map(([id]) => id), ["n3", "n1"]);
  state.roles = before;
});

test("什么都没有时说一声；清空就收起；拼音没选完不搜", async () => {
  await home.type("没有这个");
  assert.equal(home.status(), "没有匹配的角色、板子或术语。");
  assert.equal(home.links().length, 0);
  await home.type("");
  assert.equal(home.isOpen(), false);
  assert.equal(await home.type("zhan", { isComposing: true }), false);
  assert.equal(home.isOpen(), false);
  home.input.value = "占卜师";
  fire("compositionend", home.input);
  pending();
  await settle();
  assert.equal(home.isOpen(), true);
});

test("键盘：上下键走结果，回车打开第一个，Esc 清空", async () => {
  await header.type("占卜师");
  const links = header.links();
  const pressed = (key, target) => {
    assert.equal(header.key(key, target).defaultPrevented, true);
    return page.focused;
  };
  assert.equal(pressed("ArrowDown"), links[0]);
  assert.equal(pressed("ArrowDown", links[0]), links[1]);
  assert.equal(pressed("ArrowUp", links[0]), header.input);
  assert.equal(pressed("ArrowDown", links.at(-1)), links.at(-1), "到底了就停住");

  header.focus();
  header.key("Enter", header.input, { isComposing: true });
  header.key("Enter", header.input, { keyCode: 229 }); // Safari
  assert.deepEqual(opened, [], "这一下回车是把拼音上屏");
  header.key("Enter");
  assert.deepEqual(opened.splice(0), ["/roles/r1"]);

  assert.equal(pressed("Escape", links[0]), header.input);
  assert.deepEqual([header.input.value, header.isOpen()], ["", false]);
  header.key("Enter");
  assert.deepEqual(opened, [], "什么都没打");
});

test("改完字马上按回车或上下键：按现在的字找，不用上一个词的结果", async () => {
  // 打完字，还没停够时间，列着的是上一个词的结果。
  const typeOver = async (before, text) => {
    header.focus();
    await header.type(before);
    header.input.value = text;
    fire("input", header.input);
    assert.ok(pending);
  };
  await typeOver("白天", "占卜师");
  assert.deepEqual(header.links().map((link) => link.getAttribute("href")), ["/terms/day"]);
  header.key("Enter");
  assert.deepEqual(opened.splice(0), ["/roles/r1"]);
  assert.equal(pending, null, "找过了，不再等着找一遍");

  await typeOver("占卜师", "没有这个");
  header.key("Enter");
  assert.deepEqual([opened, header.status()], [[], "没有匹配的角色、板子或术语。"]);

  await typeOver("占卜师", "白天");
  header.key("ArrowDown");
  assert.equal(page.focused, header.links()[0]);
  assert.equal(page.focused.getAttribute("href"), "/terms/day");

  // 点的地方没有拿走焦点，结果收起来了；还在搜索框里，回车照样找。
  await typeOver("白天", "占卜师");
  fire("pointerdown", page.app.querySelector("h1"));
  header.key("Enter");
  assert.deepEqual(opened.splice(0), ["/roles/r1"]);
  closeSiteSearch();
});

test("资料还没取到就按了回车：取到了再打开；等的时候改了字、走开、清空、换了页，就不打开了", async () => {
  const enter = async (meanwhile = () => {}) => {
    state.catalog.bootstrapLoaded = false;
    header.focus();
    header.input.value = "占卜师";
    fire("input", header.input);
    header.key("Enter");
    const waiting = [header.status(), opened.length];
    meanwhile();
    await settle();
    state.catalog.bootstrapLoaded = true;
    assert.deepEqual(waiting, ["正在加载资料…", 0]);
    return opened.splice(0);
  };
  const retype = (more) => {
    header.input.value = "白天";
    fire("input", header.input, more);
  };
  assert.deepEqual(await enter(), ["/roles/r1"]);
  assert.deepEqual(await enter(() => header.key("Enter")), ["/roles/r1"], "按了两下，只打开一次");
  assert.deepEqual(await enter(() => header.leave()), []);
  assert.equal(header.isOpen(), false);
  assert.deepEqual(await enter(() => { header.leave(); header.focus(); }), [], "走开又回来：看得到结果，不自己打开");
  assert.equal(header.status(), "找到 8 个角色、1 个板子、1 个术语");
  assert.deepEqual(await enter(() => header.key("Escape")), []);
  assert.deepEqual(await enter(closeSiteSearch), []);
  assert.deepEqual(await enter(() => retype({ isComposing: true })), [], "拼音还没选完，也是改了字");
  assert.deepEqual(await enter(retype), []);
  assert.equal(header.status(), "找到 1 个术语");
  closeSiteSearch();
});

test("宽屏上没等到结果就点到别处：取到了也不弹出来，点回来才有", async () => {
  const load = (isLoaded) => { state.catalog.bootstrapLoaded = isLoaded; };
  load(false);
  assert.equal(await header.typeAndLeave("占卜师"), true, "点开时写着正在加载");
  assert.equal(header.isOpen(), false);

  // 刚打完字、还没开始找就走了；拼音是在走的时候才上屏的。
  load(true);
  header.focus();
  fire("input", header.input);
  header.leave();
  fire("compositionend", header.input);
  pending();
  await settle();
  assert.equal(header.isOpen(), false);

  header.focus();
  await settle();
  assert.equal(header.isOpen(), true);
  // 点的地方没有拿走焦点：接着打字还是有结果。
  fire("pointerdown", page.app.querySelector("h1"));
  assert.equal(header.isOpen(), false);
  await header.type("白天");
  assert.equal(header.status(), "找到 1 个术语");
  closeSiteSearch();

  // 手机上回车是收起键盘看结果，不算走开。
  load(false);
  home.input.value = "占卜师";
  home.focus();
  home.key("Enter");
  home.leave();
  await settle();
  load(true);
  assert.equal(home.status(), "找到 8 个角色、1 个板子、1 个术语");
  assert.deepEqual(opened, []);
});

test("宽屏的结果是下拉的：点到别处或换了页就收起；手机上搜索时搜索框移到最上面，回车收起键盘", async () => {
  header.focus();
  await header.type("占卜师");
  fire("pointerdown", header.links()[0]);
  assert.equal(header.isOpen(), true, "点的是结果");
  header.leave();
  assert.deepEqual([header.isOpen(), header.input.value], [false, "占卜师"], "字留着");
  header.focus();
  await settle();
  assert.equal(header.isOpen(), true, "点回来又有了");
  closeSiteSearch();
  assert.deepEqual([header.isOpen(), header.input.value], [false, ""]);

  const { scrolled } = home.box;
  home.input.value = "";
  home.focus();
  assert.equal(home.box.scrolled, scrolled + 1);
  assert.ok(home.box.classList.contains("is-open"));
  home.key("Enter");
  assert.equal(page.focused, null);
  fire("focusout", home.input);
  assert.ok(!home.box.classList.contains("is-open"), "什么都没打，放回原处");
  home.input.value = "占卜师";
  home.focus();
  fire("focusout", home.input);
  assert.ok(home.box.classList.contains("is-open"), "有结果时留在上面");
});

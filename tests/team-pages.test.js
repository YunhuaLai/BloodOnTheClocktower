// 组队的页面：地址是哪一页、详情里每种身份能做什么、表单交出去什么、名单怎么筛。真的点一遍见 scripts/check-team-live.mjs。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const load = (name) => import(`../frontend/scripts/${name}`);
const DAY = 86400000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const plain = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

global.location = { pathname: "/teams", search: "", origin: "https://example.org" };
global.document = { hidden: true, querySelector: () => null, addEventListener() {}, removeEventListener() {} }; // hidden：不连实时更新
global.window = { location, localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {} };
global.fetch = async () => { throw Error("测试里不连网"); };
global.WebSocket = undefined; // Node 22 起自带：大厅的实时更新会真的去连

const TEAM = {
  id: "t1", title: "周六<局>", mode: "线下", area: "静安区", fee: "AA", details: "", intro: "欢迎新人", leader: "阿钟", host: "",
  starts: at(2), ends: at(2.2), players: 1, capacity: 12, minimum: 5, goal: 10, waiting: 1, review: false, script: "s001",
  members: [
    { seat: 1, name: "阿钟", kind: "organizer", leader: true, confirmed: true },
    { seat: 2, name: "小雨", kind: "player", confirmed: false },
    { seat: 3, name: "老王", kind: "wait" },
  ],
};
const FIVE = [1, 2, 3, 4, 5].map((seat) => ({ seat, name: `玩家${seat}`, kind: "player", confirmed: seat < 3 }));

async function setUp() {
  const [detail, { state }, { ensureNotesState }] = await Promise.all([load("routes/team-detail.js"), load("state.js"), load("notes-state.js")]);
  if (state.notes) state.notes.games = [];
  ensureNotesState();
  state.scripts = [{ id: "s001", name: "暗流涌动" }, { id: "s002", name: "黯月初升" }, { id: "s003", name: "梦陨春宵" }];
  const view = (changes, { signed = true, arrivals = null, leaving = {} } = {}) => detail.detailView({ ...TEAM, ...changes },
    { signed, arrivals, leaving, login: '<a href="/profile">登录后组队</a>', nickname: '<label>公开昵称<input name="nickname"></label>' });
  return { ...detail, state, view };
}

/** 这一页上能点的，按出现的先后，名单里重复的只算一次。 */
const actionsOf = (html) => [...new Set([...html.matchAll(/<(a|button|summary)\b[^>]*>([^]*?)<\/\1>/g)].map(([, , label]) => plain(label)))];

test("地址决定是哪一页：四个标签有「组队」和标签，别的有返回", async () => {
  const [{ mountTeams }, { getTeamView }] = await Promise.all([load("routes/teams.js"), load("page-routes.js")]);
  (await load("notes-state.js")).ensureNotesState();
  const views = { "": "all", "?mine": "mine", "?inbox": "inbox", "?crews": "crews", "?id=": "all", "?id=a": "detail", "?id=a&edit": "edit",
    "?new": "new", "?new&crew=c": "new", "?again=a": "new", "?round=r": "round" };
  for (const [search, expected] of Object.entries(views)) {
    assert.equal(getTeamView(search), expected, search);
    location.search = search;
    const app = { innerHTML: "", querySelector: () => ({ querySelector: () => ({}), remove() {} }) };
    mountTeams(app, () => {})();
    const tabs = [...app.innerHTML.matchAll(/<a data-link href="(\/teams[^"]*)" (aria-current="page")?>([^<]+)/g)].map(([, href, isCurrent, label]) => label + href.slice(6) + (isCurrent ? "*" : ""));
    if (["all", "mine", "inbox", "crews"].includes(expected)) {
      const names = { all: "全部小队", mine: "我的小队?mine", inbox: "消息?inbox", crews: "车队?crews" };
      assert.deepEqual(tabs, Object.entries(names).map(([name, text]) => text + (name === expected ? "*" : "")), search);
      assert.match(app.innerHTML, /<h1>组队<\/h1>/);
      assert.match(app.innerHTML, /data-op="reload">刷新</);
      assert.match(app.innerHTML, /href="\/profile\?return=[^"]*#account"[^>]*>登录后组队</, "没登录");
      assert.doesNotMatch(app.innerHTML, /data-op="back"/);
    } else {
      assert.deepEqual(tabs, []);
      assert.match(app.innerHTML, /data-op="back" href="\/teams" aria-label="返回组队大厅"/);
      assert.match(app.innerHTML, /data-op="share"[^>]* hidden/, "分享等小队读到了再出现");
    }
  }
});

test("没读到的时候也有「刷新」：名单的在底下，单独一个小队的写在那句话下面", async () => {
  const { mountTeams } = await load("routes/teams.js");
  for (const [search, isList] of [["", true], ["?crews", true], ["?id=a", false], ["?id=a&edit", false]]) {
    location.search = search;
    const parts = {};
    const page = { isConnected: true, remove() {}, querySelector: (selector) => (parts[selector] ||= { innerHTML: "", querySelector: () => null }) };
    const app = { innerHTML: "", querySelector: () => page };
    const close = mountTeams(app, () => {});
    const frame = app.innerHTML;
    for (let wait = 0; wait < 200 && !parts[".team-body"].innerHTML; wait += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    close();
    const body = parts[".team-body"].innerHTML;
    if (search === "?crews") {
      assert.match(body, /登录后组队/, "没登录看不到车队，不会去问");
    } else {
      assert.match(body, /加载失败，正在重试/, search);
    }
    assert.deepEqual([frame, body].map((html) => html.includes('data-op="reload"')), [isList, !isList], search);
  }
});

test("在昵称里按回车等于按主按钮：表单的第一个提交按钮是加入或候补，不是报名说书人", async () => {
  const { view } = await setUp();
  const submits = (changes) => [...view(changes).matchAll(/<button\b(?![^>]*type="button")[^>]*form="team-join"[^>]*value="(\w+)"/g)].map(([, value]) => value);
  assert.deepEqual(submits({}), ["player", "host"]);
  assert.deepEqual(submits({ review: true }), ["player", "host"]);
  assert.deepEqual(submits({ players: 12 }), ["wait", "host"]);
  assert.deepEqual(submits({ host: "阿岚" }), ["player"]);
  const css = fs.readFileSync(path.join(__dirname, "../frontend/styles/teams.css"), "utf8");
  assert.match(css, /\.team-bar \[value="host"\] \{\s*order: -1;/, "看起来还是主按钮在右边");
});

test("从详情返回大厅：先画出来的名单，请求失败也留着，读到了照常更新", async (t) => {
  const { mountTeams } = await load("routes/teams.js");
  await setUp();
  const previous = { fetch: global.fetch, setTimeout: global.setTimeout, setInterval: global.setInterval, hidden: document.hidden };
  const history = window.history;
  t.after(() => {
    const { hidden, ...globals } = previous;
    Object.assign(global, globals);
    document.hidden = hidden;
    window.history = history;
    location.search = "";
  });
  const soon = []; // 隔一会儿再看的
  let poll = () => {};
  // 只收下 team-live.js 要的。别的（页面等到开局的、Node 自己的）交给原来的，还回去的也是真的定时器。
  const isLive = () => Error().stack.includes("team-live.js");
  const idle = () => previous.setTimeout(() => {}, 0);
  global.setTimeout = (callback, ...rest) => {
    if (!isLive()) return previous.setTimeout(callback, ...rest);
    soon.push(callback);
    return idle();
  };
  global.setInterval = (callback, ...rest) => {
    if (!isLive()) return previous.setInterval(callback, ...rest);
    poll = callback;
    return idle();
  };
  const wait = () => new Promise((resolve) => previous.setTimeout(resolve, 30));
  let answer = () => [TEAM];
  global.fetch = async (url) => {
    const body = String(url).includes("team_lobby") ? answer() : [];
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const mount = (scroll) => {
    location.search = "";
    window.history = { state: scroll === undefined ? {} : { teamsScroll: scroll }, replaceState() {} };
    window.scrollTo = () => {};
    // 名单画在 <ul> 里；整块换掉以后，旧的 <ul> 就不在页面上了。
    const element = () => ({ innerHTML: "", textContent: "", value: "", dataset: {}, classList: { toggle() {} }, setAttribute() {}, focus() {}, querySelectorAll: () => [], querySelector: () => element() });
    let html = "", list;
    const body = { get innerHTML() { return html + (list?.innerHTML || ""); }, set innerHTML(next) { html = next; list = undefined; },
      querySelector: (selector) => (selector === ".team-grid" ? (list = element()) : { ...element(), querySelector: () => element(), querySelectorAll: () => [] }) };
    const parts = { ".team-body": body };
    const page = { remove() {}, querySelector: (selector) => (parts[selector] ||= element()) };
    const close = mountTeams({ innerHTML: "", querySelector: () => page }, () => {});
    return { body, close, live: () => parts["[data-live]"].textContent };
  };
  const first = mount();
  await wait();
  assert.match(first.body.innerHTML, /周六&lt;局&gt;/);
  first.close();

  answer = () => { throw Error("断网"); };
  document.hidden = false;
  const back = mount(700);
  assert.match(back.body.innerHTML, /周六&lt;局&gt;/, "先照内存里的画");
  await wait();
  assert.match(back.body.innerHTML, /周六&lt;局&gt;/, "没读到也留着");
  assert.doesNotMatch(back.body.innerHTML, /加载失败/);
  assert.match(back.live(), /同步延迟，正在重试/);
  answer = () => [{ ...TEAM, title: "新的名字" }];
  poll();
  soon.splice(0).forEach((callback) => callback());
  await wait();
  assert.match(back.body.innerHTML, /新的名字/, "恢复以后更新的是页面上的名单");
  back.close();
});

test("复制：不给用剪贴板接口时，文本框放在打开着的弹层里；没选中就不说已复制", async (t) => {
  const { copyText } = await load("copy-text.js");
  const previous = { ...document };
  t.after(() => {
    for (const key of ["createElement", "querySelectorAll", "body", "activeElement", "execCommand"]) delete document[key];
    Object.assign(document, previous);
  });
  const button = { focus() { document.activeElement = button; } };
  const copied = [];
  // 有弹层开着时，外面的都没有焦点，也选不中。
  const box = (name) => ({ name, append(area) { area.host = this; } });
  const dialog = box("dialog"), body = box("body");
  const setPage = ({ open, isBroken = false }) => Object.assign(document, {
    body, activeElement: button, querySelectorAll: (selector) => (selector === "dialog[open]" && open ? [dialog] : []),
    createElement: () => ({ value: "", selectionStart: 0, selectionEnd: 0, remove() { document.activeElement = body; },
      focus() { if (!isBroken && (!open || this.host === dialog)) document.activeElement = this; },
      select() { if (document.activeElement === this) this.selectionEnd = this.value.length; } }),
    execCommand() { copied.push([document.activeElement.host?.name, document.activeElement.value]); return true; }, // 没选中也说成功
  });
  for (const open of [true, false]) {
    setPage({ open });
    assert.equal(await copyText("链接"), true);
    assert.deepEqual(copied.pop(), [open ? "dialog" : "body", "链接"]);
    assert.equal(document.activeElement, button, "焦点还给按钮");
  }
  setPage({ open: true, isBroken: true });
  assert.equal(await copyText("链接"), false);
  setPage({ open: true });
  assert.equal(await copyText(""), false);
  assert.deepEqual(copied, []);
});

test("历史里只记滚到哪里、前一页是哪种页面，不记是哪个小队", async () => {
  const { mountTeams } = await load("routes/teams.js");
  const written = [];
  window.scrollY = 640.4;
  window.history = { state: { other: 1 }, replaceState(state) { written.push(state); this.state = state; } };
  const visit = (search) => {
    location.search = search;
    const page = { querySelector: () => ({}), remove() {} };
    return { page, close: mountTeams({ querySelector: () => page }, () => {}) };
  };
  const list = visit("");
  const link = { pathname: "/teams", search: "?id=secret-team" };
  const click = { target: { closest: (selector) => (selector.startsWith("a[data-link]") ? link : null) } };
  list.page.onclick({ ...click, ctrlKey: true }); // 在新标签页里打开，这一页没有离开
  assert.deepEqual(written, []);
  list.page.onclick(click);
  list.close();
  window.history.state = null; // 新的一条
  visit("?id=secret-team").close();
  assert.deepEqual(written, [{ other: 1, teamsScroll: 640 }, { teamsFrom: "all" }]);
  delete window.history;
});

test("左上角的返回写着去哪里：从哪个标签进来的就回哪里，直接打开的回大厅；从小队里进来的编辑和再约回那个小队", async (t) => {
  const { mountTeams } = await load("routes/teams.js");
  t.after(() => { delete window.history; location.search = ""; });
  const pages = {
    hall: ["返回组队大厅", "/teams"], mine: ["返回我的小队", "/teams?mine"], inbox: ["返回消息", "/teams?inbox"], crews: ["返回车队", "/teams?crews"], team: ["返回小队", "/teams?id=t1"],
  };
  const cases = [
    ["?id=t1", undefined, "hall", false], ["?id=t1", "all", "hall", true], ["?id=t1", "mine", "mine", true], ["?id=t1", "inbox", "inbox", true], ["?id=t1", "crews", "crews", true],
    ["?id=t1", "page", "hall", false], // 前一页可能是刚交过的表单
    ["?id=t1", "list", "hall", false], // 上一版留在历史里的，不知道是哪个标签
    ["?id=t1&edit", undefined, "hall", false], ["?id=t1&edit", "page", "team", true], ["?again=t1", "page", "team", true], ["?new", "mine", "mine", true], ["?new&crew=c", "crews", "crews", true], ["?new", undefined, "hall", false],
  ];
  for (const [search, from, to, goesBack] of cases) {
    location.search = search;
    let backs = 0, held = 0;
    window.history = { state: from ? { teamsFrom: from } : {}, replaceState() {}, back() { backs += 1; } };
    const page = { querySelector: () => ({}), remove() {} };
    const app = { innerHTML: "", querySelector: () => page };
    const close = mountTeams(app, () => {});
    const [, href, name] = app.innerHTML.match(/data-op="back" href="([^"]*)" aria-label="([^"]*)"/);
    assert.deepEqual([name, href], pages[to], `${search} ${from}`);
    const back = { closest: (selector) => (selector === "[data-op]" ? { dataset: { op: "back" } } : null) };
    page.onclick({ target: back, preventDefault() { held += 1; }, stopPropagation() {} });
    assert.deepEqual([backs, held], goesBack ? [1, 1] : [0, 0], `${search} ${from}：不退回去的，就照链接走`);
    page.onclick({ target: back, ctrlKey: true, preventDefault() { held += 1; }, stopPropagation() {} });
    assert.equal(backs, goesBack ? 1 : 0, "在新标签页里打开，这一页不动");
    close();
  }
});

test("候选剧本：加了一个，焦点在「加一个」上；加满了在整组上；不会落在「去掉」上", async (t) => {
  const { wireEditor, editorView } = await load("routes/team-editor.js");
  const { state } = await setUp();
  const scripts = state.scripts;
  const real = global.FormData;
  t.after(() => { global.FormData = real; state.scripts = scripts; });
  state.scripts = Array.from({ length: 8 }, (_, index) => ({ id: "s" + index, name: "板子" + index }));
  assert.match(editorView(), /data-candidates role="group" aria-label="候选剧本" tabindex="-1"/);
  let picked = [], focused = "";
  global.FormData = class { getAll() { return picked; } [Symbol.iterator]() { return [][Symbol.iterator](); } };
  const holder = {
    html: "", get innerHTML() { return this.html; },
    set innerHTML(html) { this.html = html; picked = [...html.matchAll(/name="candidate" value="(\w+)"/g)].map(([, id]) => id); },
    focus() { focused = "group"; },
    querySelector(selector) {
      const [first] = [...this.html.matchAll(/<(select|button)\b/g)].map(([, tag]) => tag).filter((tag) => selector.split(", ").includes(tag));
      return first ? { focus() { focused = first; } } : null;
    },
  };
  const form = { dataset: {}, addEventListener() {}, querySelector: (selector) => (selector === "[data-candidates]" ? holder : { textContent: "" }) };
  wireEditor(form);
  for (let index = 0; index < 6; index += 1) {
    focused = "";
    form.onchange({ target: { value: "s" + index, matches: () => true } });
    assert.equal(picked.length, index + 1);
    assert.equal(focused, index < 5 ? "select" : "group");
  }
  form.onclick({ target: { closest: () => ({ dataset: { drop: "s2" } }) } });
  assert.deepEqual([picked, focused], [["s0", "s1", "s3", "s4", "s5"], "select"]);
});

test("名单还没读到就点搜索：留在这一页，读到了搜索框就是展开的，光标也在里面", async (t) => {
  const { mountTeams } = await load("routes/teams.js");
  await setUp();
  const previous = { fetch: global.fetch, history: window.history };
  let answer;
  global.fetch = async () => {
    await new Promise((resolve) => { answer = resolve; });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => [TEAM], text: async () => JSON.stringify([TEAM]) };
  };
  window.history = { state: {}, replaceState() {} };
  t.after(() => { global.fetch = previous.fetch; window.history = previous.history; location.search = ""; });
  const visit = (search) => {
    location.search = search;
    const gone = [], classes = new Set();
    let focused = 0;
    const element = () => ({ innerHTML: "", textContent: "", value: "", dataset: {}, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) }, setAttribute() {}, focus() { focused += 1; }, querySelectorAll: () => [], querySelector: () => element() });
    const parts = {};
    const page = { remove() {}, querySelector: (selector) => (parts[selector] ||= element()) };
    const close = mountTeams({ innerHTML: "", querySelector: () => page }, (url) => gone.push(url));
    const press = () => page.onclick({ target: { closest: (selector) => (selector === "[data-op]" ? { dataset: { op: "search" } } : null) } });
    return { close, press, gone, seen: () => [classes.has("is-searching"), focused] };
  };
  // 消息、车队没有名单：去大厅
  const inbox = visit("?inbox");
  inbox.press();
  assert.deepEqual(inbox.gone, ["/teams"]);
  inbox.close();
  const hall = visit("");
  hall.press();
  assert.deepEqual([hall.gone, hall.seen()], [[], [false, 0]]);
  for (let wait = 0; wait < 100 && !answer; wait += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  answer();
  for (let wait = 0; wait < 100 && !hall.seen()[0]; wait += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([hall.gone, hall.seen()], [[], [true, 1]]);
  hall.press();
  assert.equal(hall.seen()[0], false, "读到以后照常展开、收起");
  hall.close();
});

test("小队详情：每种身份能做的都在，不能做的没有", async () => {
  const { view, state } = await setUp();
  const voting = { script: "", candidates: ["s001", "s002"], tally: { s001: 2 } };
  const applicants = [...TEAM.members, { seat: 4, name: "新人", kind: "pending" }, { seat: 5, name: "想主持的", kind: "pending_host" }];
  const cases = [
    ["没登录", {}, ["暗流涌动", "登录后组队"], { signed: false }],
    ["没报名", {}, ["暗流涌动", "加入玩家", "报名说书人"]],
    ["没报名，有说书人、要审核", { host: "老李", review: true }, ["暗流涌动", "申请加入"]],
    ["没报名，满员", { host: "老李", players: 12 }, ["暗流涌动", "申请候补"]],
    ["等审核", { mine: "pending" }, ["暗流涌动", "撤回申请"]],
    ["等审核的说书人", { mine: "pending_host" }, ["暗流涌动", "撤回申请"]],
    ["候补", { mine: "wait", ...voting }, ["", "退出小队"]],
    ["被移出", { mine: "removed" }, ["暗流涌动"]],
    ["成员，还没确认", { mine: "player", details: "88 号" }, ["暗流涌动", "退出小队", "确认参加"]],
    ["成员，确认过", { mine: "player", confirmed: true }, ["暗流涌动", "退出小队", "撤销确认"]],
    ["成员，投票中", { mine: "player", confirmed: true, ...voting }, ["暗流涌动 2 票 投票", "", "黯月初升 0 票 投票", "退出小队", "撤销确认"]],
    ["成员，投过了", { mine: "player", confirmed: true, vote: "s001", ...voting }, ["", "黯月初升 0 票 改投", "退出小队", "撤销确认"]],
    ["房主", { mine: "organizer", owner: true, confirmed: true, members: applicants, ...voting }, [
      "拒绝", "通过", "暗流涌动 2 票 投票", "", "黯月初升 0 票 投票", "定为最终剧本", "暗流涌动", "黯月初升", "撤销确认",
      "玩家 小雨 待确认", "转让房主", "移除", "候补 1 老王", "更新公告", "选择好友", "原班再约", "组建固定车队", "邀请正式成员", "取消活动", "编辑小队"]],
    ["说书人，人数不够", { mine: "host", host: "老李", confirmed: true }, ["暗流涌动", "退出小队", "撤销确认"]],
    ["说书人，人齐了", { mine: "host", host: "老李", confirmed: true, members: FIVE }, ["暗流涌动", "退出小队", "撤销确认", "一键开局"]],
    ["房主兼说书人，人齐了，还没确认", { mine: "host", owner: true, members: FIVE }, [
      "暗流涌动", "确认参加", "玩家 玩家1 已确认", "转让房主", "移除", "玩家 玩家2 已确认", "玩家 玩家3 待确认", "玩家 玩家4 待确认", "玩家 玩家5 待确认",
      "更新公告", "选择好友", "原班再约", "组建固定车队", "邀请正式成员", "取消活动", "编辑小队", "一键开局"]],
    ["取消了，成员", { mine: "player", cancelled: true }, ["暗流涌动"]],
    ["取消了，房主", { mine: "player", owner: true, cancelled: true }, ["暗流涌动", "原班再约", "组建固定车队", "邀请正式成员"]],
    ["结束了，没报名", { starts: at(-1), ends: at(-0.9) }, ["暗流涌动"]],
  ];
  for (const [name, changes, expected, options] of cases) assert.deepEqual(actionsOf(view(changes, options)), expected, name);

  // 开过局的
  const round = { id: "r1", room: "room-1", started: at(-0.1), finished: false, host: false, winner: "", recap: "" };
  const played = { mine: "player", confirmed: true, played: true, starts: at(-0.2), members: FIVE };
  const FINISH = ["发布战绩与复盘"];
  assert.deepEqual(actionsOf(view({ ...played, rounds: [round] })), ["暗流涌动", "进入公共圆桌"], "成员，正在打");
  assert.match(view({ ...played, rounds: [round] }), /href="\/board#room-room-1"/);
  assert.deepEqual(actionsOf(view({ ...played, rounds: [{ ...round, room: "" }] })), ["暗流涌动"], "房间关了");
  assert.deepEqual(actionsOf(view({ ...played, mine: "host", rounds: [{ ...round, host: true }] })), ["结束并发布复盘", ...FINISH, "暗流涌动"], "说书人，这台设备上没有那一局");
  state.notes.games = [{ id: "team-r1", mode: "storyteller", endedAt: "" }];
  assert.deepEqual(actionsOf(view({ ...played, mine: "host", rounds: [{ ...round, host: true }] })), ["我的对局", "历史回放", "结束并发布复盘", ...FINISH, "暗流涌动", "继续主持"]);
  assert.deepEqual(actionsOf(view({ ...played, mine: "host", rounds: [{ ...round, host: true, finished: true, winner: "good" }] })), ["我的对局", "历史回放", "修改复盘", ...FINISH, "暗流涌动", "再开一局"]);
  state.notes.games = [{ id: "seat-team-r1", mode: "player" }];
  assert.deepEqual(actionsOf(view({ ...played, rounds: [{ ...round, finished: true, winner: "evil" }] })), ["我的对局", "暗流涌动"], "成员在手机上建的那一局");
});

test("小队详情：该写的都写着，集合信息、公告、票数和谁进了房间只写收到的", async () => {
  const { view } = await setUp();
  const text = (...args) => plain(view(...args));
  const stranger = text({});
  assert.match(stranger, /^招募说书人 周六&lt;局&gt; (?:\d{4} 年 )?\d+ 月 \d+ 日周[日一二三四五六]，\d\d:\d\d 至 .* 线下，静安区，AA 详细地址或会议链接仅房主与正式成员可见。/);
  assert.match(stranger, /玩家 1 \/ 12 说书人 0 \/ 1 候补 1/);
  assert.match(stranger, /介绍 欢迎新人 房主 阿钟 说书人 招募中 人数 最低 5，目标 10 加入方式 直接加入/);
  assert.match(stranger, /报名 公开昵称 人数仅统计玩家。满员后开放候补，空位按顺序递补。/);
  assert.doesNotMatch(stranger, /集合信息|房主公告|已确认|待确认|票/);
  const member = text({ mine: "player", details: "某某路 88 号", announcement: "带水杯", confirmed: false, vote: "s001", script: "s002", candidates: ["s001", "s002"], tally: { s001: 1, s002: 3 },
    dates: [{ id: "t1", starts: at(2) }, { id: "t2", starts: at(9), cancelled: true }] });
  assert.match(member, /集合信息 某某路 88 号/);
  assert.match(member, /房主公告 带水杯/);
  assert.match(member, /剧本已确定 暗流涌动 我的选择 1 票 黯月初升 已选定 3 票/);
  assert.match(member, /我的报名 玩家，待确认 退出小队 时间或地点发生变化后需重新确认。/);
  assert.match(member, /出席确认 1\/2/);
  assert.match(member, /系列活动 .* · 已取消/);
  const round = { id: "r1", room: "room-1", started: at(-0.1), finished: false, winner: "", recap: "恶魔藏得好" };
  const live = text({ mine: "host", played: true, members: FIVE, rounds: [round] }, { arrivals: { total: 5, absent: [{ seat: 2, name: "小雨" }] } });
  assert.match(live, /已开局 说书人/);
  assert.match(live, /善良胜 0 · 邪恶胜 0 · 未记录 0/);
  assert.match(live, /第 1 局 .* 进行中 恶魔藏得好 已进房间 4\/5，还没进：2 号 · 小雨/);
  assert.match(text({ mine: "host", script: "", candidates: ["s001", "s002"], members: FIVE }), /按报名顺序入座 · 2\/5 已确认 请房主先锁定剧本。/);
  const leaving = { teams: { t1: [{ name: "阿钟", owner: true, due: at(1) }] } };
  assert.match(text({}, { leaving }), /房主「阿钟」的账号将在 .*删除，这个小队也会跟着消失。/);
});

test("分享：链接和刷新一直在，招募文案和日历只在还能报名时有", async () => {
  const { shareView } = await setUp();
  const url = "https://example.org/teams?id=t1";
  const open = shareView(TEAM, url);
  assert.deepEqual(actionsOf(open), ["关闭", "复制链接", "复制招募文案", "导出日历", "刷新"]);
  assert.ok(open.includes(url) && /<img alt="小队二维码" src="data:image/.test(open));
  assert.deepEqual(actionsOf(shareView({ ...TEAM, cancelled: true }, url)), ["关闭", "复制链接", "刷新"]);
});

test("创建小队：填的整理成原来那几样，没填对的说原来的话", async (t) => {
  const { readEditor, editorView } = await load("routes/team-editor.js");
  await setUp();
  const real = global.FormData;
  t.after(() => { global.FormData = real; });
  global.FormData = class extends real {
    constructor(form) { super(); form.fields.forEach(([name, value]) => this.append(name, value)); }
  };
  const FIELDS = { title: "周六局", mode: "线下", day: "2030-01-05", from: "19:30", to: "23:00", endDay: "", area: "静安", details: "88 号", plan: "set", script: "s001",
    minimum: "7", goal: "10", capacity: "12", kind: "host", nickname: "阿钟", fee: "AA", intro: "", review: "false", crew: "", count: "1", interval: "7" };
  const read = (changes = {}, candidates = [], dataset = {}) => readEditor({ dataset, fields: [...Object.entries({ ...FIELDS, ...changes }), ...candidates.map((id) => ["candidate", id])] }, Date.parse("2030-01-01"));
  const { data } = read();
  assert.deepEqual(data, { title: "周六局", mode: "线下", area: "静安", details: "88 号", script: "s001", minimum: "7", goal: "10", capacity: "12", kind: "host", nickname: "阿钟", fee: "AA",
    intro: "", review: "false", crew: "", count: "1", interval: "7", candidates: [], starts: new Date("2030-01-05T19:30").toISOString(), ends: new Date("2030-01-05T23:00").toISOString() });
  const endOf = (changes) => read(changes).data?.ends;
  assert.equal(endOf({ to: "01:30" }), new Date("2030-01-06T01:30").toISOString(), "跨过零点算第二天");
  assert.equal(endOf({ to: "12:00", endDay: "2030-01-07" }), new Date("2030-01-07T12:00").toISOString());
  // 剧本已定时不带候选；投票时不带剧本，锁定过的除外
  assert.deepEqual([read({}, ["s001", "s002"]).data.candidates, read({}, ["s001", "s002"]).data.script], [[], "s001"]);
  const vote = read({ plan: "vote" }, ["s001", "s002"]).data;
  assert.deepEqual([vote.candidates, vote.script], [["s001", "s002"], ""]);
  assert.equal(read({ plan: "vote" }, ["s001", "s002"], { locked: "" }).data.script, "s001");
  const wrong = [
    [read({ plan: "vote" }), "请选 2 至 6 个不同剧本"],
    [read({ plan: "vote" }, ["s001"]), "请选 2 至 6 个不同剧本，或清空候选项"],
    [read({ plan: "vote" }, ["s001", "s001"]), "请选 2 至 6 个不同剧本，或清空候选项"],
    [read({ plan: "vote" }, ["s002", "s003"], { locked: "" }), "发起投票请将剧本设为暂未决定，或指定候选范围内的最终剧本"],
    [read({ day: "2029-12-31" }), "请选择未来的开始时间，结束时间须晚于开始时间"],
    [read({ to: "19:30" }), "请选择未来的开始时间，结束时间须晚于开始时间"],
    [read({ day: "" }), "请选择未来的开始时间，结束时间须晚于开始时间"],
    [read({ goal: "13" }), "人数应满足最低 ≤ 目标 ≤ 上限"],
  ];
  for (const [answer, error] of wrong) assert.deepEqual(answer, { error });

  // 「更多设置」里有填过的就展开
  const isOpen = (team, options) => /<details class="[^"]*team-more[^"]*" open>/.test(editorView(team, options));
  assert.equal(isOpen(), false, "空的");
  const saved = { id: "t1", mine: "host", mode: "线上", starts: at(2), ends: at(2.1), candidates: [], script: "s001" };
  const evening = { ...saved, starts: "2030-01-05T19:30", ends: "2030-01-05T23:00" };
  assert.deepEqual([evening, { ...evening, fee: "AA" }, { ...evening, intro: "介绍" }, { ...evening, review: true }, { ...evening, ends: "2030-01-07T12:00" }].map((team) => isOpen(team)), [false, true, true, true, true]);
  assert.deepEqual([isOpen({}, { selected: "c1" }), isOpen({}, { isRebooking: true })], [true, true]);
  // 编辑时没有昵称、身份、车队和期数；再约时有「邀请原班正式成员」
  const namesIn = (html) => new Set([...html.matchAll(/ name="([^"]+)"/g)].map(([, name]) => name));
  const nickname = '<input name="nickname">';
  const fresh = namesIn(editorView({}, { nickname }));
  for (const name of Object.keys(FIELDS)) assert.ok(fresh.has(name), name);
  assert.deepEqual([...fresh].filter((name) => !namesIn(editorView(evening, { nickname })).has(name)), ["kind", "nickname", "crew", "count", "interval"]);
  assert.ok(namesIn(editorView({}, { isRebooking: true })).has("reinvite"));
});

test("名单：搜索和筛选，一行里写清楚是哪天、几个人、现在怎样、我是什么", async () => {
  const { openSearchLater, renderTeamList, isThisWeek } = await load("routes/team-list.js");
  await setUp();
  const { dayValue } = await load("routes/team-format.js");
  const classes = new Set();
  const fields = { mode: { dataset: { filter: "mode" }, value: "" }, date: { dataset: { filter: "date" }, value: "" }, need: { dataset: { filter: "need" }, value: "0" }, day: { dataset: { filter: "day" }, value: "" } };
  const search = { value: "", focus() { this.focused = true; } };
  const filters = { querySelector: () => search, querySelectorAll: () => Object.values(fields), classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
  const list = { innerHTML: "" };
  const root = { querySelector: (selector) => (selector === ".team-filters" ? filters : list) };
  const toggle = { setAttribute(name, value) { this[name] = value; } };
  const teams = [
    { ...TEAM, id: "a", title: "线下局", players: 6 },
    { ...TEAM, id: "b", title: "线上局", mode: "线上", area: "腾讯会议", host: "老李", players: 12, starts: at(400), ends: at(400.2), script: "s002", mine: "wait" },
    { ...TEAM, id: "c", title: "我的局", owner: true, mine: "host", host: "我", leader: "我", players: 5, starts: at(9), ends: at(9.2) },
    { ...TEAM, id: "d", title: "老局", mine: "player", host: "老李", starts: at(-9), ends: at(-8.8) },
  ];
  const view = renderTeamList(root, { kind: "all", teams, leaving: {}, toggle });
  const shown = () => [...list.innerHTML.matchAll(/href="\/teams\?id=(\w)"/g)].map(([, id]) => id).join("");
  const pick = (changes) => {
    search.value = changes.query || "";
    for (const [name, field] of Object.entries(fields)) field.value = changes[name] ?? (name === "need" ? "0" : "");
    filters.oninput();
    return shown();
  };
  assert.equal(shown(), "abcd");
  assert.deepEqual([pick({ mode: "线上" }), pick({ need: "1" }), pick({ need: "2" }), pick({ date: "day", day: dayValue(at(9)) }), pick({ date: "day" })], ["b", "acd", "a", "c", "abcd"]);
  assert.deepEqual([pick({ query: "腾讯" }), pick({ query: "黯月" }), pick({ query: " 我 " }), pick({ query: "没有的" })], ["b", "b", "c", ""]);
  assert.match(list.innerHTML, /暂无符合条件的小队/);
  assert.equal(pick({ date: "week" }), teams.filter((team) => isThisWeek(team.starts)).map(({ id }) => id).join(""));

  pick({});
  const rows = list.innerHTML.split("<li>").slice(1).map(plain);
  const place = ({ starts }) => new Date(starts);
  assert.match(rows[0], new RegExp(`${place(teams[0]).getDate()} 周. \\d\\d:\\d\\d 线下局 暗流涌动，线下 玩家 6 / 12，候补 1 招募说书人$`));
  assert.match(rows[1], new RegExp(`${place(teams[1]).getFullYear()}\\.${place(teams[1]).getMonth() + 1} .* 玩家 12 / 12，候补 1 已满员 候补$`), "不在今年附近的写明年月");
  assert.match(rows[2], /已成团 房主，说书人$/);
  assert.match(rows[3], /已结束 玩家$/);

  // 展开搜索：写着字时不收起。名单更新时筛选不动
  view.toggleSearch();
  assert.deepEqual([classes.has("is-searching"), toggle["aria-expanded"], search.focused], [true, "true", true]);
  view.toggleSearch();
  assert.equal(classes.has("is-searching"), false);
  pick({ query: "局", mode: "线上" });
  view.toggleSearch();
  assert.equal(classes.has("is-searching"), true);
  view.update(teams.slice(0, 1).concat({ ...teams[1], id: "e" }), {});
  assert.equal(shown(), "e");

  // 在消息、车队里点了搜索：大厅打开时已经展开，光标在里面，只有这一次
  pick({});
  view.toggleSearch();
  search.focused = false;
  openSearchLater("all");
  renderTeamList(root, { kind: "all", teams, leaving: {}, toggle });
  assert.deepEqual([classes.has("is-searching"), search.focused], [true, true]);
  search.focused = false;
  renderTeamList(root, { kind: "all", teams, leaving: {}, toggle });
  assert.deepEqual([classes.has("is-searching"), search.focused], [true, false]);

  // 我的小队：换成按身份筛，各记各的
  const mine = renderTeamList(root, { kind: "mine", teams, leaving: {}, toggle });
  assert.equal(shown(), "abcd");
  assert.deepEqual(["1", "2", "3", "4"].map((need) => pick({ need })), ["c", "ad", "b", "d"]);
  mine.update([], {});
  assert.match(list.innerHTML, /暂无符合条件的小队/);

  // 换了账号：上一个人的搜索词和筛选都不留；同一个账号里还在
  const { switchNotesSpace } = await load("notes-state.js");
  const drawn = (kind) => {
    renderTeamList(root, { kind, teams, leaving: {}, toggle });
    return [shown(), /value="别人找的"/.test(root.innerHTML), classes.has("is-searching")];
  };
  renderTeamList(root, { kind: "all", teams, leaving: {}, toggle });
  pick({ query: "别人找的", mode: "线上", date: "day", day: dayValue(at(9)) });
  assert.deepEqual(drawn("all"), ["", true, true]);
  switchNotesSpace("22222222-2222-4222-8222-222222222222");
  assert.deepEqual([drawn("all"), drawn("mine")], [["abcd", false, false], ["abcd", false, false]]);
  assert.doesNotMatch(root.innerHTML, new RegExp(dayValue(at(9))));
  assert.equal([...root.innerHTML.matchAll(/ selected/g)].length, 3, "三个下拉框都在第一项");
  switchNotesSpace("");
  assert.deepEqual(drawn("all"), ["abcd", false, false], "换回来也不再有");
});

test("「本周」从星期一到星期日", async () => {
  const { isThisWeek } = await load("routes/team-list.js");
  const sunday = new Date(2026, 11, 27, 23, 0); // 星期日
  const inWeek = (month, date) => isThisWeek(new Date(2026, month, date, 12), sunday);
  assert.deepEqual([inWeek(11, 20), inWeek(11, 21), inWeek(11, 27), inWeek(11, 28)], [false, true, true, false]);
  assert.equal(isThisWeek(new Date(2027, 0, 3, 23, 59), new Date(2026, 11, 28)), true, "跨年");
});

test("消息和车队：每种情形的动作都在", async () => {
  const [{ inboxView }, { crewList }] = await Promise.all([load("routes/team-management.js"), load("routes/team-sessions.js")]);
  await setUp();
  const message = { id: 9, team: "t1", title: "有人报名", body: "「新人」申请加入", sent: at(0), seen: false };
  const inbox = inboxView([message, { ...message, id: 8, seen: true }]);
  assert.match(inbox, /1 条未读/);
  assert.match(inbox, /data-op="read" data-through="9">全部已读/);
  assert.equal([...inbox.matchAll(/href="\/teams\?id=t1"/g)].length, 2);
  assert.equal([...inbox.matchAll(/aria-label="未读"/g)].length, 1);
  assert.doesNotMatch(inboxView([{ ...message, seen: true }]), /全部已读/);
  assert.match(inboxView([]), /还没有组队消息/);

  const crew = { id: "c1", title: "老班底", members: [{ name: "阿钟", leader: true }, { name: "小雨", joined: true }, { name: "新人" }], events: [{ id: "t2", title: "下周", starts: at(7) }] };
  const captain = crewList([{ ...crew, captain: true }]);
  assert.deepEqual(actionsOf(captain).slice(1), ["解散车队", "安排活动"]);
  assert.match(captain, /href="\/teams\?new&crew=c1"/);
  assert.match(captain, /href="\/teams\?id=t2"/);
  assert.match(plain(captain), /老班底 我是队长 阿钟（队长）、小雨、新人（待加入）/);
  assert.deepEqual(actionsOf(crewList([{ ...crew, joined: true }])).slice(1), ["退出车队"]);
  assert.deepEqual(actionsOf(crewList([crew])).slice(1), ["拒绝", "加入车队"]);
  assert.match(crewList([]), /房主可从小队详情邀请原班成员组建车队/);
});

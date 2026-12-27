// 手机的返回键在 /notes 上先关弹层、再回对局列表、最后才离开（notes-back.js）。这里用真的 routes/notes.js 和对局页，
// 配一份假的浏览器历史记录：go() 是异步的，和浏览器一样，之后才派发 popstate。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const ORIGIN = "http://localhost:3000";
// Lets a chain of up to eight short timers run out: ours and the browser's. (A sleep of 2 ms is 15 ms on Windows.)
const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) {
    const until = performance.now() + 2;
    do await new Promise(setImmediate); while (performance.now() < until);
  }
};

function createHistory(onPop) {
  const entries = [{ state: null, url: "/" }];
  let index = 0;
  const timing = { delay: 1 }; // how long a go() takes; Infinity: the browser never does it
  const location = { origin: ORIGIN, pathname: "/", search: "", hash: "" };
  const show = () => {
    const { pathname, search, hash } = new URL(entries[index].url, ORIGIN);
    Object.assign(location, { pathname, search, hash });
  };
  const history = {
    scrollRestoration: "auto",
    get state() { return entries[index].state; },
    get length() { return entries.length; },
    pushState(state, _title, url) {
      entries.splice(index + 1, Infinity, { state: structuredClone(state), url: url ?? entries[index].url });
      index += 1;
      show();
    },
    replaceState(state, _title, url) {
      entries[index] = { state: structuredClone(state), url: url ?? entries[index].url };
      show();
    },
    go(delta) {
      if (timing.delay === Infinity) return;
      setTimeout(() => {
        if (!entries[index + delta]) return;
        index += delta;
        show();
        onPop();
      }, timing.delay);
    },
    back() { history.go(-1); },
    forward() { history.go(1); },
  };
  return { history, location, entries, timing, at: () => index };
}

async function openPage(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-back-"));
  const previous = { window: global.window, document: global.document, MutationObserver: global.MutationObserver };
  const storage = new Map();
  const session = new Map();
  const store = (map) => ({
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  });
  const page = { dialogs: [], renders: [], app: { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] } };
  let watchDialogs = () => {};
  global.MutationObserver = class {
    constructor(callback) { watchDialogs = callback; }
    observe() {}
    disconnect() { watchDialogs = () => {}; }
  };

  // What router.js does with a popstate, and with a link.
  let shownPath = "/";
  const draw = () => {
    const from = shownPath;
    shownPath = page.location.pathname;
    page.renders.push(shownPath);
    if (shownPath === "/notes") page.route.renderNotesRoute(from);
    else {
      page.app.innerHTML = "";
      page.route.releaseNotesSheet();
      page.route.leaveNotesBack();
    }
  };
  const browser = createHistory(() => { if (!page.route.handleNotesPop()) draw(); });
  Object.assign(page, browser);
  page.visit = async (url) => {
    browser.history.pushState({}, "", url);
    draw();
    await settle();
  };

  global.window = {
    clearTimeout, setTimeout, scrollY: 0, confirm: () => true, alert: () => {}, scrollTo: () => {},
    addEventListener: () => {}, dispatchEvent: () => {},
    location: browser.location, history: browser.history, localStorage: store(storage), sessionStorage: store(session),
  };
  const press = (action, dataset = {}) => page.route.handleNotesAction({
    dataset: { notesAction: action, ...dataset }, closest: () => null, matches: () => false,
  });
  // The sheet the page has just drawn, as far as the back button looks at it.
  const drawnSheet = () => {
    const id = page.app.innerHTML.match(/data-notes-sheet="([^"]+)"/)?.[1];
    if (!id) return null;
    const close = page.app.innerHTML.split("<button").find((markup) => markup.split(">")[0].includes("data-sheet-close"));
    assert.ok(close, `the sheet ${id} has a button that closes it`);
    const action = close.match(/data-notes-action="([^"]+)"/)[1];
    return {
      dataset: { notesSheet: id }, contains: () => true, querySelectorAll: () => [],
      querySelector: (selector) => (selector === "[data-sheet-close]" ? { click: () => press(action) } : null),
    };
  };
  global.document = {
    title: "", visibilityState: "visible", body: {}, activeElement: null, addEventListener: () => {}, getElementById: () => null,
    querySelector: (selector) => (selector === "#app" ? page.app : selector === "[data-notes-sheet]" ? drawnSheet() : null),
    querySelectorAll: (selector) => (selector === "dialog[open]" ? page.dialogs : []),
  };
  page.openDialog = ({ refuses = false } = {}) => {
    const dialog = {
      open: true, cancels: 0,
      dispatchEvent(event) { dialog.cancels += 1; assert.equal(event.type, "cancel"); return !refuses; },
      close() { dialog.open = false; page.dialogs = page.dialogs.filter((each) => each !== dialog); watchDialogs(); },
    };
    page.dialogs = [...page.dialogs, dialog];
    watchDialogs();
    return dialog;
  };
  page.press = async (...args) => { press(...args); await settle(); };
  page.back = async () => { browser.history.back(); await settle(); };
  page.forward = async () => { browser.history.forward(); await settle(); };
  page.level = () => browser.history.state?.notesLevel;
  page.sheet = () => drawnSheet()?.dataset.notesSheet || "";

  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  page.load = load;
  page.state = (await load("state.js")).state;
  page.notes = await load("notes-state.js");
  page.route = await load("routes/notes.js");
  page.state.roles = [];
  page.state.scripts = [];
  page.notes.ensureNotesState();
  page.screen = () => page.state.notes.ui.screen;
  page.addGame = (title, setup = {}) => {
    const game = page.notes.createGameFromSetup({ title, scriptMode: "free", playerCount: 7, ...setup });
    page.state.notes.games.push(game);
    return game;
  };
  t.after(async () => {
    page.route.leaveNotesBack();
    page.notes.flushNotesState();
    Object.assign(global, previous);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  return page;
}

test("返回键：先关座位弹层，再回列表，再离开；页面不重新加载", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("秘密的局名");
  await page.visit("/notes");
  assert.equal(page.screen(), "home");
  assert.equal(page.level(), 0);
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: game.players[1].id });
  assert.equal(page.sheet(), "player");
  assert.equal(page.level(), 2);
  assert.equal(page.history.scrollRestoration, "manual", "closing a sheet does not scroll the page behind it");

  const drawn = page.renders.length;
  await page.back();
  assert.equal(page.sheet(), "");
  assert.equal(page.screen(), "game");
  assert.equal(page.state.notes.ui.playerEditSession, null, "closed the same way as with 完成");
  await page.back();
  assert.equal(page.screen(), "home");
  assert.equal(page.location.pathname, "/notes");
  assert.equal(page.renders.length, drawn, "steps inside the page do not go through the router");
  await page.back();
  assert.equal(page.location.pathname, "/");
  assert.equal(page.history.scrollRestoration, "auto");

  // The entries hold two numbers: no game, no id, no title.
  for (const { state } of page.entries.filter((entry) => entry.state?.notesLevel !== undefined)) {
    assert.deepEqual(Object.keys(state).sort(), ["notesLevel", "notesRun"]);
    assert.ok(Object.values(state).every(Number.isInteger));
  }
});

test("用页面上的按钮关掉，不留下多余的历史记录；开关多少次都一样", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  for (let round = 0; round < 3; round += 1) {
    await page.press("open-game", { gameId: game.id });
    for (const [open, close, data] of [
      ["open-player", "close-player-sheet", { playerId: game.players[0].id }],
      ["open-menu", "close-menu", { menu: "more" }],
      ["open-menu", "close-menu", { menu: "script" }],
      ["open-record", "close-record"],
      ["open-phase-picker", "close-phase-picker"],
      ["share-game", "share-close", { gameId: game.id }],
    ]) {
      await page.press(open, data);
      assert.equal(page.level(), 2, open);
      await page.press(close);
      assert.equal(page.level(), 1, close);
    }
    await page.press("go-home");
    assert.equal(page.level(), 0);
    assert.equal(page.at(), 1, "back on the entry the page was opened with");
  }
  assert.ok(page.entries.length <= 4, `at most the levels gone back over are left to go forward to (${page.entries.length})`);
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("前进键：从列表回到刚才那一局；那一局删掉了就留在列表，不会卡住", async (t) => {
  const page = await openPage(t);
  const [first, second] = [page.addGame("第一局"), page.addGame("第二局")];
  await page.visit("/notes");
  await page.press("open-game", { gameId: second.id });
  await page.press("open-player", { playerId: second.players[0].id });
  await page.back();
  // Forward to the entry of a sheet that is closed: stays where it is, on the right entry.
  await page.forward();
  assert.equal(page.sheet(), "");
  assert.equal(page.level(), 1);

  await page.back();
  assert.equal(page.screen(), "home");
  await page.forward();
  assert.equal(page.screen(), "game");
  assert.equal(page.state.notes.activeGameId, second.id);
  assert.equal(page.level(), 1);

  await page.back();
  await page.press("delete-saved-game", { gameId: second.id });
  assert.deepEqual(page.state.notes.games.map((game) => game.id), [first.id]);
  await page.forward();
  assert.equal(page.screen(), "home", "not another game in its place");
  assert.equal(page.level(), 0);
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("新建对局的表单也是一层：返回回到列表，填了一半的留着；建好之后返回到列表而不是表单", async (t) => {
  const page = await openPage(t);
  await page.visit("/notes?create=1");
  assert.equal(page.screen(), "setup");
  assert.equal(page.location.search, "");
  assert.equal(page.level(), 1);
  page.state.notes.ui.setupDraft.title = "周五的局";
  page.state.notes.ui.setupDraftDirty = true;
  await page.back();
  assert.equal(page.screen(), "home");
  await page.forward();
  assert.equal(page.screen(), "setup");
  assert.equal(page.state.notes.ui.setupDraft.title, "周五的局");

  Object.assign(page.state.notes.ui.setupDraft, { scriptMode: "free" });
  await page.press("create-game");
  assert.equal(page.screen(), "game");
  assert.equal(page.level(), 1);
  await page.back();
  assert.equal(page.screen(), "home");
});

test("首页的「导入备份」（?import=1）：总是打开列表，填了一半的创建表单留着；返回就回首页", async (t) => {
  const page = await openPage(t);
  await page.visit("/notes?create=1");
  page.state.notes.ui.setupDraft.title = "周五的局";
  page.state.notes.ui.setupDraftDirty = true;
  await page.visit("/"); // 从页面上的「首页」离开，没有先回列表
  assert.equal(page.screen(), "setup");

  await page.visit("/notes?import=1");
  assert.equal(page.screen(), "home");
  assert.match(page.app.innerHTML, /data-notes-action="import-games"><svg[^]*?<\/svg>导入备份</);
  assert.deepEqual([page.location.search, page.level()], ["", 0]);
  await page.back();
  assert.equal(page.location.pathname, "/");

  await page.visit("/notes?import=1");
  await page.press("new-game");
  assert.equal(page.state.notes.ui.setupDraft.title, "周五的局");
});

test("?game= 直接打开的对局：返回先到列表，再回来时的那一页", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit(`/notes?game=${game.id}`);
  assert.equal(page.screen(), "game");
  assert.ok(page.entries.every(({ url }) => !url.includes(game.id)), "the address is clean in every entry");
  await page.back();
  assert.equal(page.screen(), "home");
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("第一眼按网址定的导航，和画出来的一致；要打开的对局不在时是大厅，导航都在", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  const { getSiteNavClasses, getSiteNavOf, setSiteNav } = await page.load("site-nav.js");
  const classes = new Set();
  document.body.classList = { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) };
  const lobby = ["hide-site-header"];
  const own = ["hide-site-chrome"];
  for (const [search, first, drawn] of [
    ["", lobby, lobby], ["?import=1", lobby, lobby],
    [`?game=${game.id}`, own, own], ["?create=1", own, own], ["?share=not-a-token", own, own],
    ["?game=not-here", own, lobby],
  ]) {
    const shown = getSiteNavOf({ page: "notes" }, "", search);
    assert.deepEqual(getSiteNavClasses(shown), first, search);
    page.state.notes.ui.screen = "home"; // 刚打开的网页，不是接着上一屏
    setSiteNav(shown); // router.js，资料来之前
    await page.visit(`/notes${search}`);
    assert.deepEqual([...classes], drawn, search);
    await page.visit("/");
  }
});

test("?share= 的预览不加历史记录，令牌只在它自己的地址里；返回就离开", async (t) => {
  const page = await openPage(t);
  page.addGame("一局");
  await page.visit("/notes?share=not-a-token");
  assert.equal(page.entries.length, 2);
  assert.ok(!JSON.stringify(page.entries.map(({ state }) => state)).includes("not-a-token"));
  await page.press("share-cancel");
  assert.equal(page.location.search, "");
  assert.equal(page.entries.length, 2);
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("去百科再返回：回到原来那一局；再返回是列表", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.visit("/roles");
  await page.back();
  assert.equal(page.location.pathname, "/notes");
  assert.equal(page.screen(), "game");
  assert.equal(page.level(), 1);
  await page.back();
  assert.equal(page.screen(), "home");
  // From the list on to the encyclopedia and back by two steps: the list again.
  await page.visit("/roles");
  await page.back();
  assert.equal(page.screen(), "home");
  assert.equal(page.level(), 0);
});

test("刷新：弹层没了，多出来的历史记录退掉，返回照常", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: game.players[0].id });
  // A fresh load of the page: the entry is still marked, there is no previous page, nothing is open.
  page.route.leaveNotesBack();
  Object.assign(page.state.notes.ui, { screen: "home", playerSheetOpen: false, playerEditSession: null });
  page.route.renderNotesRoute("");
  await settle();
  assert.equal(page.screen(), "home");
  assert.equal(page.level(), 0);
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("对话框：返回只关最上面一个，和按 Esc 一样；正在发送的不让关，历史记录补回来", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  const below = page.openDialog();
  await settle();
  const top = page.openDialog();
  await settle();
  assert.equal(page.level(), 3);
  await page.back();
  assert.deepEqual([below.open, top.open, page.level()], [true, false, 2]);
  below.close(); // its own button
  await settle();
  assert.equal(page.level(), 1);

  const busy = page.openDialog({ refuses: true });
  await settle();
  await page.back();
  assert.deepEqual([busy.open, busy.cancels, page.level(), page.screen()], [true, 1, 2, "game"]);
  await page.back();
  assert.deepEqual([busy.open, busy.cancels, page.level(), page.screen()], [true, 2, 2, "game"]);
});

test("弹层上面开着对话框：返回先关对话框，再关弹层", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: game.players[0].id });
  const dialog = page.openDialog();
  await settle();
  assert.equal(page.level(), 3);
  await page.back();
  assert.deepEqual([dialog.open, page.sheet(), page.level()], [false, "player", 2]);
  await page.back();
  assert.deepEqual([page.sheet(), page.screen(), page.level()], ["", "game", 1]);
});

test("地址里带着无关的参数（微信转发会加 from=）：返回照样一层一层关", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  const address = "?from=groupmessage&isappinstalled=0&room=1&game=";
  await page.visit(`/notes${address}`);
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: game.players[0].id });
  const dialog = page.openDialog();
  await settle();
  assert.equal(page.level(), 3);

  const drawn = page.renders.length;
  await page.back();
  assert.deepEqual([dialog.open, page.sheet(), page.level()], [false, "player", 2]);
  await page.back();
  assert.deepEqual([page.sheet(), page.screen(), page.level()], ["", "game", 1]);
  await page.back();
  assert.deepEqual([page.screen(), page.level(), page.location.search], ["home", 0, address]);
  assert.equal(page.renders.length, drawn, "none of these went through the router");
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("退到带着 share、game、create、import 的地址：交给路由去画", async (t) => {
  const page = await openPage(t);
  const [first, second] = [page.addGame("第一局"), page.addGame("第二局")];
  const { isIncomingShareActive } = await page.load("notes/notes-share.js");
  for (const [query, check] of [
    ["?share=not-a-token&from=timeline", () => assert.ok(isIncomingShareActive())],
    [`?game=${second.id}`, () => assert.deepEqual([page.screen(), page.state.notes.activeGameId], ["game", second.id])],
    ["?create=1", () => assert.equal(page.screen(), "setup")],
    ["?import=1", () => assert.equal(page.screen(), "home")],
  ]) {
    await page.visit(`/notes${query}`);
    // The route takes game, create and import out of the address: put them back, as in an entry that still has them.
    page.history.replaceState(page.history.state, "", `/notes${query}`);
    const index = page.at();
    await page.visit("/notes");
    await page.press("go-home");
    await page.press("open-game", { gameId: first.id });
    const drawn = page.renders.length;
    page.history.go(index - page.at());
    await settle();
    assert.equal(page.renders.length, drawn + 1, query);
    check();
  }
});

test("从板子页「用这个板子开一局」进来：返回先到列表，再回板子页", async (t) => {
  const page = await openPage(t);
  page.state.scripts = [{ id: "s001", name: "暗流涌动", roles: [] }];
  await page.visit("/scripts/s001");
  await page.visit("/notes?create=1&script=s001");
  assert.equal(page.screen(), "setup");
  assert.equal(page.state.notes.ui.setupDraft.scriptId, "s001");
  assert.deepEqual([page.location.search, page.level()], ["", 1]);
  await page.back();
  assert.deepEqual([page.screen(), page.level()], ["home", 0]);
  await page.back();
  assert.equal(page.location.pathname, "/scripts/s001");
});

test("自己退的那一步还没到：不会再退一次，也不会把刚打开的关掉", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  const arrived = () => new Promise((resolve) => setTimeout(resolve, 150)).then(settle);

  await page.press("open-player", { playerId: game.players[0].id });
  page.timing.delay = 100;
  await page.press("close-player-sheet");
  assert.equal(page.level(), 2, "still on its way");
  await page.press("set-player-view", { view: "table" }); // drawn again meanwhile
  await arrived();
  assert.deepEqual([page.screen(), page.level()], ["game", 1]);

  page.timing.delay = 1;
  await page.press("open-player", { playerId: game.players[0].id });
  page.timing.delay = 100;
  await page.press("close-player-sheet");
  await page.press("open-phase-picker");
  await arrived();
  assert.deepEqual([page.sheet(), page.level()], ["phase-picker", 2]);
  page.timing.delay = 1;
  await page.back();
  assert.deepEqual([page.sheet(), page.screen(), page.level()], ["", "game", 1]);
});

test("浏览器没有理会我们退的那一步：过一会儿就按现在的样子接着来", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: game.players[0].id });
  page.timing.delay = Infinity;
  await page.press("close-player-sheet");
  assert.equal(page.level(), 2);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(page.level(), 1);
  page.timing.delay = 1;
  await page.press("open-player", { playerId: game.players[0].id });
  assert.equal(page.level(), 2);
  await page.back();
  assert.deepEqual([page.sheet(), page.screen(), page.level()], ["", "game", 1]);
});

test("正在打字时按返回：先离开输入框，打的字记下来", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  const player = game.players[0];
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  // On the page itself, not in a sheet. Like in a browser, its change is reported when the focus leaves it.
  const field = {
    value: "投毒者", defaultValue: "", type: "text", dataset: { owner: player.id, claimField: "guess" }, closest: () => null,
    matches: (selector) => selector === "input, textarea",
    blur() {
      document.activeElement = null;
      page.route.handleNotesFieldChange(field, true);
    },
  };
  document.activeElement = field;
  await page.back();
  assert.deepEqual([player.guessedRole, page.screen(), document.activeElement], ["投毒者", "home", null]);
});

test("防窥时返回到列表，再打开那一局还是遮着的", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: game.players[0].id });
  await page.press("privacy");
  assert.equal(page.level(), 1, "the sheet is hidden with the page");
  await page.back();
  assert.equal(page.screen(), "home");
  await page.press("open-game", { gameId: game.id });
  assert.ok(page.app.innerHTML.includes("notes-private"));
});

test("连着的两段 /notes（登录后回来）：返回经过前一段时停在列表，不会又把对局打开", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await new Promise((resolve) => setTimeout(resolve, 5)); // another run, told apart by its start time
  await page.visit("/profile?return=x");
  page.history.replaceState({}, "", `/notes?game=${game.id}`);
  page.route.leaveNotesBack();
  page.route.renderNotesRoute("/profile");
  await settle();
  assert.equal(page.screen(), "game");
  await page.back();
  assert.equal(page.screen(), "home");
  await page.back();
  assert.equal(page.screen(), "home");
  assert.equal(page.level(), 0);
  await page.back();
  assert.equal(page.location.pathname, "/");
});

test("弹层里从一栏点到下一栏：等焦点到了再重画；按钮按下前先收下正在填的", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  const player = game.players[0];
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: player.id });
  const field = (value, dataset) => {
    const input = {
      value, defaultValue: "", type: "text", dataset, blur: () => {},
      matches: (selector) => selector.startsWith(".notes-player-sheet"),
      closest: (selector) => (dataset.field && selector === "[data-player-id][data-field]" ? input : null),
    };
    return input;
  };
  const guess = (value) => field(value, { owner: player.id, claimField: "guess" });
  const drawn = () => page.app.innerHTML;

  const before = drawn();
  page.route.handleNotesFieldChange(field("厨师", { playerId: player.id, field: "claim" }), true);
  assert.equal(drawn(), before, "the field tapped next is still in the page");
  await settle();
  assert.equal(player.claim, "厨师");
  assert.notEqual(drawn(), before);

  // A button of the sheet leaves the focus in the field: its text has reported no change yet.
  document.activeElement = guess("投毒者");
  await page.press("cycle-player-field", { playerId: player.id, field: "alignment" });
  assert.deepEqual([player.guessedRole, player.alignment], ["投毒者", "good"]);

  // Closed right after typing: kept, and part of the one entry this visit to the seat leaves in the timeline.
  page.route.handleNotesFieldChange(guess("小恶魔"), true);
  document.activeElement = null;
  await page.press("close-player-sheet");
  assert.equal(player.guessedRole, "小恶魔");
  assert.equal(page.sheet(), "");
  assert.equal(game.timeline.filter((entry) => entry.text.includes(" 更新：")).length, 1);
});

test("弹层开着时重画：正在用的那一栏换成新画出来的同一栏，焦点和光标还在", async (t) => {
  const page = await openPage(t);
  const game = page.addGame("一局");
  const player = game.players[0];
  await page.visit("/notes");
  await page.press("open-game", { gameId: game.id });
  await page.press("open-player", { playerId: player.id });

  // Every drawing of the page makes new controls, as innerHTML does.
  let markup = null;
  let controls = [];
  const control = (claimField) => {
    const element = {
      tagName: "INPUT", id: "", name: "", value: "", defaultValue: "", dataset: { owner: player.id, claimField },
      selectionStart: 0, selectionEnd: 0, matches: () => false, closest: () => null, getBoundingClientRect: () => ({ top: 0 }),
      focus() { document.activeElement = element; },
      setSelectionRange(start, end) { Object.assign(element, { selectionStart: start, selectionEnd: end }); },
    };
    return element;
  };
  const { querySelector } = document;
  document.querySelector = (selector) => {
    const sheet = querySelector(selector);
    if (selector !== "[data-notes-sheet]" || !sheet) return sheet;
    if (markup !== page.app.innerHTML) {
      markup = page.app.innerHTML;
      controls = [control("reason"), control("guess")];
    }
    return { ...sheet, contains: (element) => controls.includes(element), querySelectorAll: () => controls };
  };
  document.querySelector("[data-notes-sheet]");
  const used = controls[1];
  used.focus();
  used.setSelectionRange(1, 2);
  await page.press("cycle-player-field", { playerId: player.id, field: "alignment" });
  assert.equal(player.alignment, "good");
  assert.notEqual(controls[1], used, "drawn again");
  assert.equal(document.activeElement, controls[1]);
  assert.deepEqual([controls[1].selectionStart, controls[1].selectionEnd], [1, 2]);
});

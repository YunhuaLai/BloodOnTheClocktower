// 对局分享（notes-share.js / notes-share-render.js / notes-share-actions.js、notes-state.js 的 importSharedGame）：
// 对着一个假的 Supabase（fetch 桩，含 create_notes_share / get_notes_share 两个 RPC）走一遍生成链接、
// 匿名读取、预览、导入为新对局 / 更新同 id / 另存副本，以及各种失败提示。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const USER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002";
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";

function createFakeSupabase() {
  const shares = new Map();
  const rows = new Map();
  const otherRows = new Map();
  const accounts = new Map();
  const calls = [];
  let tokenCount = 0;
  const control = { offline: false, createError: null, readError: null, beforeCreate: null, beforeRead: null };

  const json = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  });

  async function fetch(url, init = {}) {
    const parsed = new URL(url);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    const headers = init.headers || {};
    calls.push({ method, path: parsed.pathname, body, headers });
    assert.ok(headers.apikey, "every request carries the publishable key");
    if (control.offline) {
      throw new TypeError("Failed to fetch");
    }

    if (parsed.pathname === "/auth/v1/otp") {
      return json(200, {});
    }
    if (parsed.pathname === "/auth/v1/verify") {
      const token = `access-${++tokenCount}`;
      const userId = body.email === "other@example.com" ? OTHER_USER_ID : USER_ID;
      accounts.set(`Bearer ${token}`, userId);
      return json(200, {
        access_token: token,
        refresh_token: `refresh-${tokenCount}`,
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: userId, email: body.email },
      });
    }

    if (parsed.pathname === "/rest/v1/rpc/list_notes_shares") {
      return json(200,Array.from(shares.keys(),token => ({token})));
    }
    if (parsed.pathname === "/rest/v1/rpc/revoke_notes_share") {
      return json(200,shares.delete(body.share_token));
    }
    if (parsed.pathname === "/rest/v1/rpc/create_notes_share") {
      assert.match(headers.Authorization || "", /^Bearer access-\d+$/);
      if (control.beforeCreate) await control.beforeCreate();
      if (control.createError) {
        return json(control.createError.status, control.createError.body);
      }
      const token = `${TOKEN.slice(0, 40)}${String(shares.size).padStart(3, "0")}`;
      const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
      shares.set(token, { data: body.game, created_at: new Date().toISOString(), expires_at: expiresAt });
      return json(200, [{ token, expires_at: expiresAt }]);
    }
    if (parsed.pathname === "/rest/v1/rpc/get_notes_share") {
      assert.equal(headers.Authorization, undefined, "reading a share needs no login");
      if (control.beforeRead) await control.beforeRead();
      if (control.readError) {
        return json(control.readError.status, control.readError.body);
      }
      const share = shares.get(body.share_token);
      return json(200, share && Date.parse(share.expires_at) > Date.now() ? [share] : []);
    }

    const accountRows = accounts.get(headers.Authorization) === OTHER_USER_ID ? otherRows : rows;
    if (parsed.pathname === "/rest/v1/notes_games") {
      if (method === "GET") {
        const columns = parsed.searchParams.get("select").split(",");
        const filter = parsed.searchParams.get("game_id");
        let list = [...accountRows.values()];
        if (filter?.startsWith("gt.")) {
          list = list.filter((row) => row.game_id > filter.slice(3));
        } else if (filter) {
          const ids = JSON.parse(`[${filter.replace(/^in\.\(/, "").replace(/\)$/, "")}]`);
          list = list.filter((row) => ids.includes(row.game_id));
        }
        if (parsed.searchParams.get("order") === "game_id.asc") {
          list.sort((a, b) => (a.game_id < b.game_id ? -1 : a.game_id > b.game_id ? 1 : 0));
        }
        const offset = Number(parsed.searchParams.get("offset") || 0);
        const limit = parsed.searchParams.has("limit") ? Number(parsed.searchParams.get("limit")) : Infinity;
        list = list.slice(offset, offset + limit);
        return json(200, list.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))));
      }
      throw new Error("Direct write to notes_games");
    }
    if (parsed.pathname === "/rest/v1/rpc/write_notes_game" && method === "POST") {
      const previous = accountRows.get(body.p_game_id);
      assert.equal(body.p_expected_revision, previous?.revision ?? null);
      const revision = (previous?.revision ?? 0) + 1;
      accountRows.set(body.p_game_id, {
        game_id: body.p_game_id, revision, schema_version: body.p_schema_version,
        deleted: body.p_deleted, client_updated_at: body.p_client_updated_at,
        updated_at: new Date().toISOString(),
        data: body.p_deleted ? previous.data : body.p_data,
      });
      return json(200, revision);
    }
    return json(404, { message: "not found" });
  }

  return { shares, rows, calls, control, fetch };
}

async function loadFrontend(t, { search = "" } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-share-"));
  const previous = { window: global.window, document: global.document, fetch: global.fetch };
  const storage = new Map();
  const session = new Map();
  const supabase = createFakeSupabase();
  const appStub = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  const replaced = [];
  const pushed = [];
  const dispatched = [];
  const alerts = [];

  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: (text) => alerts.push(text),
    addEventListener: () => {},
    dispatchEvent: (event) => dispatched.push(event.type),
    scrollTo: () => {},
    location: { origin: "http://localhost:3000", pathname: "/notes", search, hash: "" },
    history: {
      state: null,
      pushState(_state, _title, url) {
        pushed.push(url);
      },
      replaceState(_state, _title, url) {
        replaced.push(url);
        const next = new URL(url, "http://localhost:3000");
        global.window.location.pathname = next.pathname;
        global.window.location.search = next.search;
      },
    },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    sessionStorage: {
      getItem: (key) => (session.has(key) ? session.get(key) : null),
      setItem: (key, value) => session.set(key, String(value)),
      removeItem: (key) => session.delete(key),
    },
  };
  global.document = {
    title: "",
    visibilityState: "visible",
    addEventListener: () => {},
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  global.fetch = supabase.fetch;

  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    load,
    storage,
    supabase,
    app: appStub,
    replaced,
    pushed,
    dispatched,
    alerts,
    state: (await load("state.js")).state,
    notesStorageKey: (await load("state.js")).notesStorageKey,
    notes: await load("notes-state.js"),
    cloud: await load("notes/notes-cloud.js"),
    share: await load("notes/notes-share.js"),
    render: await load("notes/notes-share-render.js"),
    actions: await load("notes-actions.js"),
    route: await load("routes/notes.js"),
  };
  modules.state.roles = [];
  modules.state.scripts = [];
  modules.notes.ensureNotesState();

  t.after(async () => {
    modules.share.resetShareForTests();
    modules.cloud.resetCloudSyncForTests();
    modules.notes.flushNotesState();
    global.window = previous.window;
    global.document = previous.document;
    global.fetch = previous.fetch;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  return modules;
}

function addGame(modules, title, { updatedAt = "2026-12-10T09:00:00.000Z", mode = "player", id } = {}) {
  const game = modules.notes.createGameFromSetup({ title, scriptMode: "custom", playerCount: 7, selfSeat: 1, mode });
  if (id) game.id = id;
  game.updatedAt = updatedAt;
  modules.state.notes.games.unshift(game);
  modules.state.notes.activeGameId = game.id;
  return game;
}

async function signIn(modules, email = "player@example.com") {
  await modules.cloud.requestEmailCode(email);
  await modules.cloud.verifyEmailCode("123456");
  assert.equal(modules.cloud.getCloudState().signedIn, true);
  await modules.cloud.syncNow();
}

function sharedPayload(modules, game) {
  return JSON.parse(JSON.stringify(modules.share.createSharePayload(game)));
}

function storeShare(modules, data, { expiresAt = new Date(Date.now() + 86400000).toISOString() } = {}) {
  modules.supabase.shares.set(TOKEN, { data, created_at: "2026-12-10T08:00:00.000Z", expires_at: expiresAt });
}

function button(dataset) {
  return { dataset, type: "button" };
}

test("/notes?create=1 (home page, 我的 page, app shortcut) opens the setup form, not the list of games", async t => {
  const m = await loadFrontend(t);
  addGame(m, "已有对局");
  global.window.location.search = "?create=1";
  m.route.renderNotesRoute("/");
  assert.equal(m.state.notes.ui.screen, "setup");
  assert.match(m.app.innerHTML, /notesSetupForm/);
  assert.equal(m.replaced.at(-1), "/notes");
});

test("/notes?create=1&script=<id> (用这个板子开一局 on a script's page) has that script chosen", async t => {
  const m = await loadFrontend(t);
  m.state.scripts = [...m.state.scripts, { id: "s900", name: "草稿板子", status: "draft", roleIds: [] }];
  addGame(m, "已有对局");
  const open = search => {
    global.window.location.search = search;
    m.route.renderNotesRoute("/scripts/s900");
    assert.equal(m.state.notes.ui.screen, "setup");
    assert.equal(m.replaced.at(-1), "/notes", "the address is cleaned");
    return m.state.notes.ui.setupDraft;
  };
  const usual = { ...open("?create=1") };
  const draft = open("?create=1&script=s900");
  assert.deepEqual([draft.scriptMode, draft.scriptId, draft.scriptName], ["script", "s900", "草稿板子"]);
  assert.equal(draft.playerCount, usual.playerCount);
  assert.match(m.app.innerHTML, /已选：草稿板子/);
  assert.deepEqual(open("?create=1&script=nope"), usual, "an unknown one is ignored");

  // A form that was being filled in keeps the rest.
  m.state.notes.ui.setupDraft = { ...usual, title: "写了一半", scriptMode: "custom", playerCount: 7 };
  m.state.notes.ui.setupDraftDirty = true;
  const kept = open("?create=1&script=s900");
  assert.deepEqual([kept.title, kept.playerCount, kept.scriptMode, kept.scriptId], ["写了一半", 7, "script", "s900"]);
});

test("从多人房间去登录再回来：以前回答过导入问题的账号，也能只把这一局带过来", async t => {
  const m = await loadFrontend(t);
  const game = addGame(m, "今晚这局", { mode: "storyteller" });
  addGame(m, "别的游客对局");
  m.notes.saveNotesState({ immediate: true });
  await signIn(m);
  m.notes.resolveNotesImport("guest", false);
  assert.equal(m.notes.getNotesImportOptions().guest || 0, 0, "这个账号不会再看到导入的问题");

  const back = () => {
    global.window.location.search = `?game=${game.id}&room=1`;
    m.route.renderNotesRoute("/profile");
  };
  const asked = [];
  let answer = false;
  global.window.confirm = text => { asked.push(text); return answer; };
  back();
  assert.match(asked[0], /「今晚这局」还在游客空间/);
  assert.equal(m.state.notes.games.length, 0, "选取消就什么都不动");
  assert.equal(m.replaced.at(-1), "/notes");

  answer = true;
  back();
  assert.deepEqual(m.state.notes.games.map(({ title }) => title), ["今晚这局"], "只带这一局");
  assert.equal(m.state.notes.activeGameId, game.id);
  assert.equal(m.state.notes.ui.screen, "game");
  assert.equal(m.state.notes.ui.activeTab, "storyteller");
  assert.match(m.app.innerHTML, /data-notes-action="host-room"/);

  // 已经在账号里了：直接打开，不再问。
  asked.length = 0;
  m.state.notes.ui.screen = "home";
  back();
  assert.deepEqual(asked, []);
  assert.equal(m.state.notes.ui.screen, "game");

  // 哪里都没有这一局：说明原因，不会不声不响地落到列表。
  m.alerts.length = 0;
  global.window.location.search = "?game=game-elsewhere&room=1";
  m.route.renderNotesRoute("/profile");
  assert.match(m.alerts[0], /当前账号里没有刚才那一局/);
});

test("从多人房间去登录，在登录页就选了「导入并同步」：回来直接打开那一份，不会导入两份", async t => {
  const m = await loadFrontend(t);
  const game = addGame(m, "今晚这局", { mode: "storyteller" });
  m.notes.saveNotesState({ immediate: true });
  await signIn(m);
  // 账号里删过同一个 id 的对局，导入的就换了新 id。
  m.state.notes.deletedGameIds = [game.id];
  assert.equal(m.notes.resolveNotesImport("guest", true), true);
  const [copy] = m.state.notes.games;
  assert.notEqual(copy.id, game.id);

  const asked = [];
  global.window.confirm = text => { asked.push(text); return true; };
  for (let index = 0; index < 2; index += 1) {
    m.state.notes.ui.screen = "home";
    global.window.location.search = `?game=${game.id}&room=1`;
    m.route.renderNotesRoute("/profile");
    assert.deepEqual(asked, []);
    assert.deepEqual(m.state.notes.games.map(({ id }) => id), [copy.id]);
    assert.equal(m.state.notes.activeGameId, copy.id);
    assert.equal(m.state.notes.ui.screen, "game");
  }
  assert.deepEqual(m.alerts, []);
});

test("刷新后回到有房间的那一局，遮着的笔记仍然遮着；没有房间的从列表开始", async t => {
  const m = await loadFrontend(t);
  addGame(m, "没有房间的一局", { mode: "storyteller" });
  const game = addGame(m, "有房间的一局", { mode: "storyteller" });
  addGame(m, "后来又开的一局", { mode: "storyteller" });
  m.notes.saveNotesState({ immediate: true });
  const status = await m.load("rooms/status.js");
  const refresh = open => {
    global.window.sessionStorage.setItem("notes-room-open", JSON.stringify(open));
    Object.assign(m.state.notes.ui, { screen: "home", activeTab: "players", hiddenGame: "" });
    m.app.innerHTML = "";
    global.window.location.search = "";
    m.route.renderNotesRoute("");
  };
  refresh([game.id, false]);
  assert.equal(m.state.notes.ui.screen, "home", "没有房间");

  global.window.localStorage.setItem(status.roomKey(game.id), "0f8fad5b-d9cb-469f-a165-70867728950e");
  refresh([game.id, false]);
  assert.deepEqual([m.state.notes.ui.screen, m.state.notes.ui.activeTab, m.state.notes.activeGameId], ["game", "storyteller", game.id]);
  assert.match(m.app.innerHTML, /data-notes-action="host-room"/);

  refresh([game.id, true]);
  assert.equal(m.state.notes.ui.screen, "game");
  assert.equal(global.document.title, "笔记已遮挡");
  assert.match(m.app.innerHTML, /显示笔记/);
  assert.doesNotMatch(m.app.innerHTML, /data-notes-action="host-room"/, "遮着的内容一眼都不能露");
  // status.js 会自己去加载它；等加载完再收尾，不然删临时目录时文件还开着。
  await m.load("rooms/host.js");
  await new Promise(resolve => setTimeout(resolve, 0));
});

test("truth preview matches IDs, filters private fields and imports only settlement", async t => {
  const m = await loadFrontend(t);
  const game = addGame(m,"对照");
  game.endedAt = new Date().toISOString();
  game.players[0].notes = "私人笔记";
  game.players[0].guessedRole = "我的判断";
  game.settlement = { reflection:"私人总结",players:[] };
  const host = { ...game,mode:"storyteller",settlement:{ winner:"evil",storyteller:"私人备注",
    reflection:"私人总结",reason:"<unsafe>",players:game.players.map(p => ({
      id:p.id,seat:p.seat,finalRole:"真实身份",notes:"私人内容",
    })) } };
  assert.throws(() => m.share.createSharePayload(game,"truth"));
  const truth = m.share.createSharePayload(host,"truth");
  assert.doesNotMatch(JSON.stringify(truth),/私人|我的判断/);
  const full = m.share.createSharePayload(host,"full");
  assert.match(JSON.stringify(full),/私人笔记/);
  assert.equal(full.scope,"full");
  assert.doesNotMatch(JSON.stringify(m.share.createSharePayload(host)),/真实身份|私人/);
  storeShare(m,truth);
  await m.share.loadIncomingShare(TOKEN);
  m.render.renderShareReceivePage();
  assert.match(m.app.innerHTML,/我的判断 \/ 真实身份/);
  assert.match(m.app.innerHTML,/&lt;unsafe&gt;/);
  assert.match(m.app.innerHTML,/<h2>说书人结算 · 对照<\/h2>/);
  assert.match(m.app.innerHTML,/导入结算/);
  window.confirm = () => false;
  m.actions.handleNotesAction(button({notesAction:"share-import"}));
  assert.equal(m.state.notes.games[0].settlement.winner,undefined);
  window.confirm = () => true;
  m.actions.handleNotesAction(button({notesAction:"share-import"}));
  const saved = m.state.notes.games[0];
  assert.equal(saved.settlement.winner,"evil");
  assert.equal(saved.settlement.reflection,"私人总结");
  assert.equal(saved.players[0].notes,"私人笔记");
  assert.equal(saved.players[0].guessedRole,"我的判断");
  assert.equal(saved.mode,"player");
});

test("revocation drops cached links and non-public links never become defaults",async t => {
  const m = await loadFrontend(t);
  await signIn(m);
  const game = addGame(m,"管理");
  const original = await m.share.createShareLink(game.id);
  await m.share.createShareLink(game.id,"full");
  m.share.openSharePanel(game.id);
  assert.equal(m.share.getSharePanelState().url,original.url);
  assert.equal((await m.share.listShares()).length,2);
  await m.share.revokeShare(original.token);
  assert.equal(m.share.getSharePanelState().url,"");
  assert.equal((await m.share.listShares()).length,1);
  assert.equal((await m.share.loadIncomingShare(original.token)).status,"error");
});

function gate() {
  let release;
  let start;
  const stopped = new Promise((resolve) => { start = resolve; });
  const resumed = new Promise((resolve) => { release = resolve; });
  return {
    stopped,
    release,
    wait() {
      start();
      return resumed;
    },
  };
}

test("signed in: 分享 makes a link from a snapshot of the game, without its star", async (t) => {
  const modules = await loadFrontend(t);
  await signIn(modules);
  const game = addGame(modules, "周五局");
  game.favorite = true;
  game.players[0].notes = "私人备注";
  game.players[0].trueRole = "保密身份";
  game.players[0].name = "保密昵称";

  const result = await modules.share.createShareLink(game.id);
  assert.equal(result.ok, true, result.error);
  assert.match(result.url, /^http:\/\/localhost:3000\/notes\?share=[A-Za-z0-9_-]{16,}$/);

  const call = modules.supabase.calls.find((item) => item.path === "/rest/v1/rpc/create_notes_share");
  assert.equal(call.method, "POST");
  assert.equal(call.body.game.type, "botc-game-backup");
  assert.doesNotMatch(JSON.stringify(call.body.game), /私人备注|保密身份|保密昵称/);
  assert.equal(call.body.game.game.id, game.id, "the game keeps its id");
  assert.equal(call.body.game.game.title, "周五局");
  assert.equal("favorite" in call.body.game.game, false, "the star stays on this device");
  assert.equal(game.favorite, true, "the local game is untouched");

  // The panel shows the link, with the copy fallback and the snapshot notes.
  modules.share.openSharePanel(game.id);
  const panel = modules.share.getSharePanelState();
  assert.equal(panel.status, "ready", "an unchanged game reuses the link just made");
  assert.equal(panel.url, result.url);
  assert.equal(modules.supabase.calls.filter((item) => item.path === "/rest/v1/rpc/create_notes_share").length, 1);
  const html = modules.render.renderSharePanel();
  assert.match(html, /data-share-link-input/);
  assert.match(html, /链接 30 天后失效/);
  assert.match(html, /这是当前的快照，之后的修改需要重新分享/);
  assert.doesNotMatch(html, /包含全部|真实身份/);
});

test("signed out: no request is sent, and the panel offers the file instead", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "离线局");

  const result = await modules.share.createShareLink(game.id);
  assert.equal(result.ok, false);
  assert.equal(result.code, "signed-out");
  modules.share.openSharePanel(game.id);
  assert.equal(modules.supabase.calls.length, 0);

  const html = modules.render.renderSharePanel();
  assert.match(html, /登录云同步后，可以生成一个链接/);
  assert.match(html, /data-notes-action="share-download-file"/);
  assert.match(html, /data-notes-action="share-sign-in"/);
  // Node has no navigator.canShare: 发送文件 only shows where the system can share files.
  assert.doesNotMatch(html, /share-send-file/);
});

test("signed out: 去登录云同步 closes the panel and opens the login card at the top of 我的", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "去登录");
  modules.share.openSharePanel(game.id);
  assert.equal(modules.share.getSharePanelState().open, true);

  const { history } = global.window;
  const { pushState } = history;
  history.pushState = (entry, ...rest) => {
    assert.deepEqual(entry, { inside: true }, "返回 on the login page comes back to this game");
    pushState(entry, ...rest);
  };
  modules.actions.handleNotesAction(button({ notesAction: "share-sign-in" }));
  assert.equal(modules.share.getSharePanelState().open, false);
  // 登录后回到这一局，并重新打开分享面板。
  const back = `/notes?game=${encodeURIComponent(game.id)}&panel=share`;
  assert.deepEqual(modules.pushed, [`/profile?return=${encodeURIComponent(back)}#account`]);
  assert.deepEqual(modules.dispatched, ["popstate"]);
});

test("coming back with ?game=<id>&panel=share opens that game with the 分享 panel, and cleans the address", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "回来分享");
  modules.share.openSharePanel(game.id);
  modules.actions.handleNotesAction(button({ notesAction: "share-sign-in" }));
  modules.state.notes.activeGameId = "";
  modules.state.notes.ui.screen = "home";
  global.window.location.search = `?game=${encodeURIComponent(game.id)}&panel=share`;

  modules.route.renderNotesRoute("/profile");
  assert.equal(modules.state.notes.activeGameId, game.id);
  const panel = modules.share.getSharePanelState();
  assert.equal(panel.open, true);
  assert.equal(panel.gameId, game.id);
  assert.equal(modules.replaced.at(-1), "/notes");
});

test("a ?panel=share link this tab did not start opens the game but not the 分享 panel", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "别人拼的链接");
  modules.state.notes.activeGameId = "";
  global.window.location.search = `?game=${encodeURIComponent(game.id)}&panel=share`;

  modules.route.renderNotesRoute("");
  assert.equal(modules.state.notes.activeGameId, game.id);
  assert.equal(modules.share.getSharePanelState().open, false);
});

test("a ?game= that is not in this space lands on the game list with a clean address", async (t) => {
  const modules = await loadFrontend(t);
  global.window.sessionStorage.setItem("botc-share-return", "guest-only-game");
  global.window.location.search = "?game=guest-only-game&panel=share";

  modules.route.renderNotesRoute("/profile");
  assert.equal(modules.state.notes.ui.screen, "home");
  assert.equal(modules.share.getSharePanelState().open, false);
  assert.equal(modules.replaced.at(-1), "/notes");  // The return marker is used up even though the game was not here.
  assert.equal(global.window.sessionStorage.getItem("botc-share-return"), null);
});

test("storyteller shares only public information", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "说书局", { mode: "storyteller" });
  modules.share.openSharePanel(game.id);
  assert.match(modules.render.renderSharePanel(), /仅含公开信息/);
});

test("creating a link: the 50-link limit, a missing table and a lost connection are reported in Chinese", async (t) => {
  const modules = await loadFrontend(t);
  await signIn(modules);
  const game = addGame(modules, "上限");

  modules.supabase.control.createError = { status: 400, body: { code: "P0001", message: "notes_share_limit_reached" } };
  let result = await modules.share.createShareLink(game.id);
  assert.match(result.error, /50 个未过期的分享链接/);

  modules.supabase.control.createError = {
    status: 404,
    body: { code: "PGRST202", message: "Could not find the function public.create_notes_share(game)" },
  };
  result = await modules.share.createShareLink(game.id);
  assert.match(result.error, /还没有开通对局分享/);

  modules.supabase.control.createError = { status: 400, body: { code: "54000", message: "notes_share_too_large" } };
  result = await modules.share.createShareLink(game.id);
  assert.match(result.error, /太大/);

  modules.supabase.control.createError = null;
  modules.supabase.control.offline = true;
  modules.share.openSharePanel(game.id);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const panel = modules.share.getSharePanelState();
  assert.equal(panel.status, "error");
  assert.match(panel.error, /连不上云端/);
  assert.match(modules.render.renderSharePanel(), /share-retry/);
});

test("微信里没有「下载文件」：生成不了链接、发不出文件时，说的是「复制对局文字」", async (t) => {
  const modules = await loadFrontend(t);
  await signIn(modules);
  const game = addGame(modules, "太长");
  const errors = async () => {
    const seen = [];
    for (const [offline, message] of [[false, "notes_share_too_large"], [false, "notes_share_limit_reached"], [true, ""]]) {
      Object.assign(modules.supabase.control, { offline, createError: { status: 400, body: { code: "P0001", message } } });
      seen.push((await modules.share.createShareLink(game.id)).error);
    }
    Object.assign(modules.supabase.control, { offline: false, createError: null });
    game.title = "长".repeat(3_500_001); // 太大的在本机就拦下
    seen.push((await modules.share.createShareLink(game.id)).error);
    game.title = "太长";
    return seen;
  };
  const elsewhere = await errors();
  assert.deepEqual(elsewhere.map((text) => /改用(.+)。$/.exec(text)[1]), ["发送文件或下载文件", "发送文件", "发送文件", "发送文件或下载文件"]);

  global.window.navigator = { userAgent: "Mozilla/5.0 (Linux; Android 15) MicroMessenger/8.0.60" };
  assert.deepEqual((await errors()).map((text) => /改用(.+)。$/.exec(text)[1]), Array(4).fill("「复制对局文字」"));
});

test("switching accounts clears cached links and drops an older account's delayed link", async (t) => {
  const modules = await loadFrontend(t);
  await signIn(modules);
  const game = addGame(modules, "账号甲的对局");
  const firstLink = await modules.share.createShareLink(game.id);
  assert.equal(firstLink.ok, true);
  modules.share.openSharePanel(game.id);
  assert.equal(modules.share.getSharePanelState().url, firstLink.url);

  const delayed = gate();
  modules.supabase.control.beforeCreate = delayed.wait;
  const oldRequest = modules.share.createShareLink(game.id);
  await delayed.stopped;

  await modules.cloud.signOut();
  assert.equal(modules.share.getSharePanelState().open, false);
  await signIn(modules, "other@example.com");
  const other = addGame(modules, "账号乙的对局", { id: game.id });
  modules.share.openSharePanel(other.id);
  assert.equal(modules.share.getSharePanelState().status, "creating");
  assert.equal(modules.share.getSharePanelState().url, "");

  delayed.release();
  assert.equal((await oldRequest).code, "space-changed");
  await new Promise((resolve) => setImmediate(resolve));
  const panel = modules.share.getSharePanelState();
  assert.equal(panel.status, "ready");
  assert.equal(panel.game.title, "账号乙的对局");
  assert.notEqual(panel.url, firstLink.url);
  const token = new URL(panel.url).searchParams.get("share");
  assert.equal(modules.supabase.shares.get(token)?.data.game.title, "账号乙的对局");
});

test("switching spaces closes an open share preview and ignores the delayed download", async (t) => {
  const modules = await loadFrontend(t, { search: `?share=${TOKEN}` });
  await signIn(modules);
  const source = addGame(modules, "还在读取的私人快照");
  storeShare(modules, sharedPayload(modules, source));

  const delayed = gate();
  modules.supabase.control.beforeRead = delayed.wait;
  modules.route.renderNotesRoute("");
  await delayed.stopped;
  assert.match(modules.app.innerHTML, /正在读取分享的对局/);

  await modules.cloud.signOut();
  assert.equal(global.window.location.search, "");
  assert.equal(modules.share.isIncomingShareActive(), false);
  await signIn(modules, "other@example.com");
  delayed.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(modules.share.isIncomingShareActive(), false);
  assert.doesNotMatch(modules.app.innerHTML, /还在读取的私人快照|收到的对局/);
  assert.equal(modules.state.notes.games.length, 0);
});

test("reading a share needs no login; the preview escapes what was shared", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "<img src=x onerror=alert(1)>");
  const payload = sharedPayload(modules, game);
  modules.state.notes.games = [];
  storeShare(modules, payload);

  const share = await modules.share.loadIncomingShare(TOKEN);
  assert.equal(share.status, "ready", share.error);
  const call = modules.supabase.calls.find((item) => item.path === "/rest/v1/rpc/get_notes_share");
  assert.deepEqual(call.body, { share_token: TOKEN });
  assert.equal(call.headers.Authorization, undefined);

  modules.render.renderShareReceivePage();
  assert.doesNotMatch(modules.app.innerHTML, /<img/);
  assert.match(modules.app.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(modules.app.innerHTML, /保存到本机并打开/);
  assert.match(modules.app.innerHTML, /7 人/);
  assert.equal(modules.state.notes.games.length, 0, "nothing is imported by opening the link");
});

test("an expired or unknown link, a malformed link and a lost connection each say so", async (t) => {
  const modules = await loadFrontend(t);

  let share = await modules.share.loadIncomingShare(TOKEN);
  assert.equal(share.status, "error");
  assert.match(share.error, /已失效或不存在/);

  const game = addGame(modules, "过期");
  storeShare(modules, sharedPayload(modules, game), { expiresAt: "2026-01-01T00:00:00.000Z" });
  share = await modules.share.loadIncomingShare(TOKEN, { force: true });
  assert.match(share.error, /已失效或不存在/);

  const calls = modules.supabase.calls.length;
  share = await modules.share.loadIncomingShare("bad token!");
  assert.match(share.error, /不完整或格式不对/);
  assert.equal(modules.supabase.calls.length, calls, "a malformed token is not sent");

  modules.supabase.control.offline = true;
  share = await modules.share.loadIncomingShare(TOKEN, { force: true });
  assert.match(share.error, /连不上云端/);
  assert.equal(share.retryable, true);
  modules.render.renderShareReceivePage();
  assert.match(modules.app.innerHTML, /share-retry-load/);
  assert.match(modules.app.innerHTML, /返回对局列表<\/button>/);
});

test("invalid shared data is refused, and nothing is saved", async (t) => {
  const modules = await loadFrontend(t);
  storeShare(modules, { type: "botc-game-backup", schemaVersion: 3, game: { title: "没有玩家" } });
  const share = await modules.share.loadIncomingShare(TOKEN);
  assert.equal(share.status, "error");
  assert.match(share.error, /数据无效/);

  assert.throws(() => modules.notes.importSharedGame({ nope: true }), /备份文件格式无效|没有可恢复的对局/);
  assert.throws(() => modules.notes.importSharedGame({ type: "botc-game-backup", schemaVersion: 99, game: { players: [] } }), /更新版本/);
  assert.equal(modules.state.notes.games.length, 0);

  // A response that is far too big is not even parsed.
  modules.supabase.control.readError = { status: 200, body: [{ data: { pad: "x".repeat(8000001) } }] };
  const big = await modules.share.loadIncomingShare(TOKEN, { force: true });
  assert.match(big.error, /太大/);
});

// A share made by a newer version of the app is not broken data: its text stays in the cloud and this
// device can open it after an update. The preview says so instead of 「数据无效」, and saves nothing.
test("a share from a newer version asks for an update, and is never saved", async (t) => {
  const modules = await loadFrontend(t, { search: `?share=${TOKEN}` });
  const player = { seat: 1, name: "青" };

  for (const [what, data] of [
    ["外层", { type: "botc-game-backup", schemaVersion: 99, game: { id: "g-future", title: "未来局", players: [player] } }],
    ["单局", { type: "botc-game-backup", schemaVersion: 3, game: { id: "g-future", title: "未来局", schemaVersion: 99, players: [player] } }],
  ]) {
    storeShare(modules, data);
    const share = await modules.share.loadIncomingShare(TOKEN, { force: true });
    assert.equal(share.status, "error", what);
    assert.match(share.error, /更新版本的应用创建/, what);
    assert.doesNotMatch(share.error, /数据无效/, what);
    assert.equal(share.game, null, what);
    // Retrying the same link cannot help: the page has to be refreshed or the app updated.
    assert.equal(share.retryable, false, what);

    modules.render.renderShareReceivePage();
    assert.match(modules.app.innerHTML, /更新版本的应用创建/, what);
    assert.ok(!modules.app.innerHTML.includes("保存到本机"), what);
    assert.equal(modules.state.notes.games.length, 0, what);
    assert.equal(modules.storage.get(modules.notesStorageKey), undefined, what);
  }
});

test("/notes?share=: preview, then 保存到本机并打开 imports it as a new game and clears the link", async (t) => {
  const modules = await loadFrontend(t, { search: `?share=${TOKEN}` });
  const source = addGame(modules, "朋友的局", { updatedAt: "2026-12-09T10:00:00.000Z" });
  const payload = sharedPayload(modules, source);
  modules.state.notes.games = [];
  modules.state.notes.activeGameId = "";
  storeShare(modules, payload);

  modules.route.renderNotesRoute("");
  assert.match(modules.app.innerHTML, /正在读取分享的对局/);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(modules.app.innerHTML, /朋友的局/);
  assert.match(modules.app.innerHTML, /保存到本机并打开/);
  assert.match(modules.app.innerHTML, /保存在本机游客空间/);

  const before = Date.now();
  modules.actions.handleNotesAction(button({ notesAction: "share-import", shareMode: "auto" }));
  const games = modules.state.notes.games;
  assert.equal(games.length, 1);
  assert.equal(games[0].id, source.id, "a new game keeps the shared id");
  assert.equal(games[0].title, "朋友的局");
  assert.ok(Date.parse(games[0].updatedAt) >= before, "marked as changed now, so 云同步 uploads it");
  assert.equal(modules.state.notes.activeGameId, source.id);
  assert.equal(modules.state.notes.ui.screen, "game");
  assert.deepEqual(modules.replaced.slice(-1), ["/notes"], "?share= is taken out of the address");
  assert.equal(modules.share.isIncomingShareActive(), false);
  modules.notes.flushNotesState();
  assert.equal(readStoredNotes(modules.storage, modules.notesStorageKey).games[0].id, source.id);

  // Reloading /notes (no ?share= any more) imports nothing again.
  modules.route.renderNotesRoute("");
  assert.equal(modules.state.notes.games.length, 1);
});

test("same id: 更新本机这一局 replaces it in place, and warns first when the local copy is newer", async (t) => {
  const modules = await loadFrontend(t);
  const local = addGame(modules, "本机版本", { updatedAt: "2026-12-10T09:30:00.000Z" });
  local.favorite = true;
  const other = addGame(modules, "另一局");
  const payload = sharedPayload(modules, { ...local, title: "分享版本", updatedAt: "2026-12-10T09:00:00.000Z" });
  storeShare(modules, payload);

  await modules.share.loadIncomingShare(TOKEN);
  modules.render.renderShareReceivePage();
  const html = modules.app.innerHTML;
  assert.match(html, /更新本机这一局/);
  assert.match(html, /另存为副本/);
  assert.match(html, /本机这一局比分享的版本更新/);
  assert.match(html, /覆盖本机较新的记录/);
  assert.doesNotMatch(html, /保存到本机并打开/);

  const before = Date.now();
  const game = modules.notes.importSharedGame(payload, { mode: "replace" });
  const games = modules.state.notes.games;
  assert.equal(games.length, 2);
  assert.equal(game.id, local.id);
  assert.equal(games.find((item) => item.id === local.id).title, "分享版本");
  assert.equal(games[1].id, local.id, "kept in its place in the list");
  assert.equal(games[0].id, other.id);
  assert.equal(game.favorite, true, "the local star is kept");
  assert.ok(Date.parse(game.updatedAt) >= before, "the timestamp describes the local replacement");
});

test("same id: 另存为副本 adds a copy with a new id and keeps the local game", async (t) => {
  const modules = await loadFrontend(t);
  const local = addGame(modules, "原局");
  const payload = sharedPayload(modules, { ...local, title: "原局" });

  const copy = modules.notes.importSharedGame(payload, { mode: "copy" });
  const games = modules.state.notes.games;
  assert.equal(games.length, 2);
  assert.notEqual(copy.id, local.id);
  assert.equal(copy.title, "原局（副本）");
  assert.equal(copy.favorite, false);
  assert.equal(games.find((item) => item.id === local.id).title, "原局");
  assert.equal(modules.state.notes.activeGameId, copy.id);
});

test("saving from a share belongs to the current account and uploads during sync", async (t) => {
  const modules = await loadFrontend(t, { search: `?share=${TOKEN}` });
  const source = addGame(modules, "同步中导入");
  const payload = sharedPayload(modules, source);
  modules.state.notes.games = [];
  modules.state.notes.activeGameId = "";
  modules.state.notes.ui.screen = "home";
  await signIn(modules);
  storeShare(modules, payload);
  await modules.share.loadIncomingShare(TOKEN);
  modules.route.renderNotesRoute("");
  assert.match(modules.app.innerHTML, /保存在当前账号的空间/);

  const running = modules.cloud.syncNow();
  modules.actions.handleNotesAction(button({ notesAction: "share-import", shareMode: "auto" }));
  const [game] = modules.state.notes.games;
  await running;
  await modules.cloud.syncNow();
  assert.equal(modules.state.notes.games.length, 1);
  assert.equal(modules.supabase.rows.get(game.id)?.data?.title, "同步中导入");
  assert.equal(modules.cloud.getCloudState().status, "idle", modules.cloud.getCloudState().error);
  await modules.cloud.signOut();
  assert.equal(modules.state.notes.games.length, 0, "the share was not saved into the guest space");
});

test("取消 leaves the games alone and takes ?share= out of the address", async (t) => {
  const modules = await loadFrontend(t, { search: `?share=${TOKEN}` });
  const game = addGame(modules, "不要");
  storeShare(modules, sharedPayload(modules, { ...game, id: "game-shared" }));
  modules.route.renderNotesRoute("");
  await new Promise((resolve) => setTimeout(resolve, 0));

  modules.actions.handleNotesAction(button({ notesAction: "share-cancel" }));
  assert.equal(modules.state.notes.games.length, 1);
  assert.equal(modules.share.isIncomingShareActive(), false);
  assert.deepEqual(modules.replaced.slice(-1), ["/notes"]);
  assert.match(modules.app.innerHTML, /<h1>对局<\/h1>/);
});

test("a settlement without its game here says nothing of the internal id", async t => {
  const m = await loadFrontend(t);
  const game = addGame(m,"对照",{mode:"storyteller",id:"game-1a2b3c"});
  game.endedAt = new Date().toISOString();
  game.settlement = { winner:"good",reason:"处决恶魔",players:game.players.map(p => ({ id:p.id,seat:p.seat,finalRole:"士兵" })) };
  storeShare(m,m.share.createSharePayload(game,"truth"));
  m.state.notes.games = [];
  await m.share.loadIncomingShare(TOKEN);
  m.render.renderShareReceivePage();
  assert.match(m.app.innerHTML,/<h2>说书人结算<\/h2>/);
  assert.doesNotMatch(m.app.innerHTML,/game-1a2b3c/);
});

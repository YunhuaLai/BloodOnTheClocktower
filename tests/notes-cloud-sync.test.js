// 用内存 Supabase 模拟条件写入、账号隔离和请求期间的并发编辑。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const yaml = require("js-yaml");
const { createFakeIndexedDB } = require("./fixtures/fake-indexeddb.js");
const { playLargeGame } = require("./fixtures/large-game.js");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const CLOUD_KEY = "botc-notes-cloud-session-v3";
const LEGACY_AUTH_KEY = "botc-notes-cloud-v1";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002";
const accountKey = (id = USER_ID) => `botc-game-notes-v3:account:${id}`;
const GUEST_KEY = "botc-game-notes-v3:guest";

// A stand-in for the Supabase project: auth (otp / verify / refresh / logout) and the notes_games table.
function createFakeSupabase() {
  const rows = new Map();
  const otherRows = new Map();
  const tokens = new Map([["link-access", USER_ID]]);
  const calls = [];
  let tokenCount = 0;
  const control = { failRest: false, expireNextToken: false };

  const issueSession = (id = USER_ID, email = "player@example.com") => {
    tokenCount += 1;
    tokens.set(`access-${tokenCount}`, id);
    tokens.set(`refresh-${tokenCount}`, id);
    return {
      access_token: `access-${tokenCount}`,
      refresh_token: `refresh-${tokenCount}`,
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + (control.expireNextToken ? -10 : 3600),
      user: { id, email },
    };
  };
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
    const call = { method, path: parsed.pathname, search: parsed.search, body, headers };
    calls.push(call);
    assert.ok(headers.apikey, "every request carries the publishable key");
    await control.beforeRequest?.(call);

    if (parsed.pathname === "/auth/v1/otp") {
      return json(200, {});
    }
    if (parsed.pathname === "/auth/v1/verify") {
      if (body.token !== "123456") {
        return json(403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
      }
      const session = issueSession(body.email === "other@example.com" ? OTHER_USER_ID : USER_ID, body.email);
      control.expireNextToken = false;
      return json(200, session);
    }
    if (parsed.pathname === "/auth/v1/token") {
      return json(200, issueSession(tokens.get(body.refresh_token)));
    }
    if (parsed.pathname === "/auth/v1/user") {
      return headers.Authorization === "Bearer link-access"
        ? json(200, { id: USER_ID, email: "player@example.com" })
        : json(401, { msg: "invalid JWT" });
    }
    if (parsed.pathname === "/auth/v1/logout") {
      return json(204);
    }

    const account = tokens.get(headers.Authorization?.replace(/^Bearer /, ""));
    const scopedRows = account === OTHER_USER_ID ? otherRows : rows;
    if (parsed.pathname === "/rest/v1/rpc/write_notes_game" && method === "POST") {
      assert.ok(account);
      assert.equal(body.p_user_id, account);
      const old = scopedRows.get(body.p_game_id);
      assert.equal(body.p_schema_version, 9);
      if ((old?.revision ?? null) !== body.p_expected_revision || old?.schema_version > body.p_schema_version) {
        return json(409, { message: "conflict" });
      }
      const revision = (old?.revision ?? 0) + 1;
      scopedRows.set(body.p_game_id, {
        game_id: body.p_game_id, revision, schema_version: body.p_schema_version,
        client_updated_at: body.p_client_updated_at, deleted: body.p_deleted,
        data: body.p_deleted ? old.data : body.p_data,
        updated_at: new Date().toISOString(),
      });
      return json(200, revision);
    }
    if (parsed.pathname === "/rest/v1/notes_games") {
      assert.ok(account);
      if (control.failRest) {
        return json(404, { code: "PGRST205", message: "Could not find the table 'public.notes_games'" });
      }
      if (method === "GET") {
        const filter = parsed.searchParams.get("game_id");
        let list = [...scopedRows.values()];
        if (filter?.startsWith("in.")) {
          const ids = JSON.parse(`[${filter.replace(/^in\.\(/, "").replace(/\)$/, "")}]`);
          list = list.filter((row) => ids.includes(row.game_id));
        }
        if (filter?.startsWith("gt.")) list = list.filter((row) => row.game_id > filter.slice(3));
        if (parsed.searchParams.get("order") === "game_id.asc") {
          list.sort((a, b) => (a.game_id < b.game_id ? -1 : a.game_id > b.game_id ? 1 : 0));
        }
        const limit = parsed.searchParams.has("limit") ? Number(parsed.searchParams.get("limit")) : Infinity;
        list = list.slice(0, Math.min(limit, control.maxRows ?? Infinity));
        const columns = parsed.searchParams.get("select").split(",");
        return json(200, list.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))));
      }

    }
    return json(404, { message: "not found" });
  }

  return { rows, otherRows, calls, control, fetch, issueSession };
}

// A clock that stands still until it is moved, and runs the page's timers when it is. Everything that happens
// without moving it happens in the same millisecond.
function createClock() {
  const RealDate = Date;
  let now = RealDate.parse("2026-12-20T10:00:00.000Z");
  let timers = [];
  const clock = {
    onWait: null, // called whenever the page has nothing to do until its next timer
    Date: class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    setTimeout(run, delay = 0) {
      const timer = { run, at: now + delay };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) { timers = timers.filter((item) => item !== timer); },
    advance(milliseconds) {
      const until = now + milliseconds;
      for (;;) {
        const next = timers.filter(({ at }) => at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        clock.clearTimeout(next);
        now = Math.max(now, next.at);
        next.run();
      }
      now = until;
    },
    /** Lets what has begun run on, and moves to the next timer whenever everything waits for one, until `done()`. */
    async runUntil(done) {
      for (let turn = 0; ; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
        if (done(timers.length)) return;
        assert.ok(timers.length && turn < 1000, "the page waits for something that never comes");
        clock.onWait?.();
        if (timers.length) clock.advance(Math.min(...timers.map(({ at }) => at)) - now);
      }
    },
    async finish(promise) {
      let over = false;
      const end = () => { over = true; };
      promise.then(end, end);
      await clock.runUntil(() => over);
      return promise;
    },
  };
  return clock;
}

// interruptible: the sync gives way to the page after every small step, not only once it has taken some milliseconds.
// clock: the page's timers and dates follow this one (see createClock), and giving way takes no time.
async function loadFrontend(t, { storage = new Map(), signedIn = false, interruptible = false, clock = null } = {}) {
  const pages = [];
  const previous = { window: global.window, document: global.document, fetch: global.fetch, Date };
  if (clock) {
    global.Date = clock.Date;
    globalThis.scheduler = { yield: async () => {} };
    t.after(() => { delete globalThis.scheduler; });
  }
  const supabase = createFakeSupabase();
  if (signedIn) storage.set(CLOUD_KEY, JSON.stringify({ session: supabase.issueSession() }));
  const panel = { innerHTML: "", querySelector: () => null };
  const events = new Map();

  global.window = {
    clearTimeout: clock?.clearTimeout ?? clearTimeout,
    setTimeout: clock?.setTimeout ?? setTimeout,
    confirm: () => true,
    alert: () => {},
    addEventListener(type, listener) {
      if (!events.has(type)) events.set(type, []);
      events.get(type).push(listener);
    },
    navigator: { onLine: true },
    location: { origin: "http://localhost:3000", pathname: "/notes", search: "", hash: "" },
    history: { state: null, replaceState() {} },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      get length() {
        return storage.size;
      },
      key: (index) => [...storage.keys()][index] ?? null,
    },
  };
  global.document = {
    title: "",
    visibilityState: "visible",
    addEventListener: () => {},
    querySelector: (selector) => (selector === "[data-cloud-panel]" ? panel : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  global.fetch = supabase.fetch;

  const leave = ({ cloud, notes }) => {
    cloud.resetCloudSyncForTests();
    notes.flushNotesState();
  };
  const openPage = async (roles) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-cloud-sync-"));
    fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
    if (interruptible) {
      const file = path.join(directory, "notes/notes-pace.js");
      const source = fs.readFileSync(file, "utf8");
      const patched = source.replace("const SLICE_MS = 8;", "const SLICE_MS = -1;");
      assert.notEqual(patched, source);
      fs.writeFileSync(file, patched);
    }
    const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
    const modules = {
      directory,
      storage,
      supabase,
      panel,
      state: (await load("state.js")).state,
      notes: await load("notes-state.js"),
      cloud: await load("notes/notes-cloud.js"),
      render: await load("notes/notes-cloud-render.js"),
      players: await load("notes/notes-player-actions.js"),
      replay: await load("notes/notes-replay.js"),
      digest: (await load("notes/notes-cloud-merge.js")).getGameDigest,
      dispatch(type, event) { for (const listener of events.get(type) || []) listener(event); },
      /** The page opened again: fresh modules that read the same storage and talk to the same server. */
      reload() {
        leave(modules);
        events.clear();
        return openPage(modules.state.roles);
      },
    };
    pages.push(modules);
    modules.state.roles = roles;
    modules.state.scripts = [];
    modules.notes.ensureNotesState();
    return modules;
  };

  t.after(async () => {
    leave(pages.at(-1));
    Object.assign(global, previous);
    for (const { directory } of pages) {
      const resolved = path.resolve(directory);
      assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
      await removeTempDirectory(resolved);
    }
  });
  return openPage([]);
}

function addGame(modules, title, updatedAt) {
  const game = modules.notes.createGameFromSetup({ title, scriptMode: "custom", playerCount: 5, selfSeat: 1, mode: "player" });
  game.updatedAt = updatedAt;
  modules.state.notes.games.unshift(game);
  modules.state.notes.activeGameId = game.id;
  return game;
}

async function signIn(modules, address = "player@example.com") {
  await modules.cloud.requestEmailCode(address);
  assert.equal(modules.cloud.getCloudState().step, "code");
  await modules.cloud.verifyEmailCode("123456");
  assert.equal(modules.cloud.getCloudState().signedIn, true);
  await modules.cloud.syncNow();
}

test("the email's login link (no code) signs in on /notes and starts a sync", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "链接登录", "2026-12-10T09:00:00.000Z");
  storeGames(modules);
  const replaced = [];
  window.history.replaceState = (_state, _title, url) => replaced.push(url);
  window.location.hash = "#access_token=link-access&refresh_token=link-refresh&expires_in=3600&token_type=bearer&type=magiclink";

  const changes = new Promise((resolve) => {
    modules.cloud.onCloudChange(() => {
      if (modules.cloud.getCloudState().signedIn) resolve();
    });
  });
  modules.cloud.initCloudSync();
  await changes;

  // The tokens are taken out of the address bar.
  assert.deepEqual(replaced, ["/notes"]);
  const state = modules.cloud.getCloudState();
  assert.equal(state.signedIn, true);
  assert.equal(state.accountEmail, "player@example.com");
  assert.equal(state.guestImport, 1);
  assert.equal(modules.supabase.rows.has(game.id), false);
  await modules.cloud.syncNow();
});

test("an expired login link says so", async (t) => {
  const modules = await loadFrontend(t);
  window.location.hash = "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
  const changed = new Promise((resolve) => modules.cloud.onCloudChange(resolve));
  modules.cloud.initCloudSync();
  await changed;
  assert.equal(modules.cloud.getCloudState().signedIn, false);
  assert.equal(modules.cloud.getCloudState().message.text, "登录链接已失效，请重新发送登录邮件。");
});

test("a wrong code, an expired token and a missing table are reported in Chinese", async (t) => {
  const modules = await loadFrontend(t);
  await modules.cloud.requestEmailCode("player@example.com");
  assert.equal(await modules.cloud.verifyEmailCode("000000"), false);
  assert.equal(modules.cloud.getCloudState().message.text, "验证码错误或已过期，请重新获取。");
  assert.equal(modules.cloud.getCloudState().signedIn, false);

  assert.equal(await modules.cloud.requestEmailCode("not-an-email"), false);
  assert.equal(modules.cloud.getCloudState().message.text, "请输入正确的邮箱地址。");

  // An access token that has run out is refreshed before the next request.
  modules.supabase.control.expireNextToken = true;
  await modules.cloud.requestEmailCode("player@example.com");
  await modules.cloud.verifyEmailCode("123456");
  await modules.cloud.syncNow();
  assert.ok(modules.supabase.calls.some((call) => call.path === "/auth/v1/token"));
  assert.equal(modules.cloud.getCloudState().status, "idle");

  modules.supabase.control.failRest = true;
  await modules.cloud.syncNow();
  const state = modules.cloud.getCloudState();
  assert.equal(state.status, "error");
  assert.match(state.error, /notes_games/);

  // The card shows it.
  assert.match(modules.render.renderCloudPanel(), /notes_games/);

  await modules.cloud.signOut();
  assert.equal(modules.cloud.getCloudState().signedIn, false);
  assert.equal(JSON.parse(modules.storage.get(CLOUD_KEY)).session, null);
});

test("the server's CSP lets the page reach the Supabase project in cloud-config.js", async (t) => {
  const source = fs.readFileSync(path.resolve(__dirname, "../frontend/scripts/cloud-config.js"), "utf8");
  const url = source.match(/SUPABASE_URL\s*=\s*"([^"]+)"/)[1];
  const { server } = require("../backend/server.js");
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const csp = await new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path: "/no-such-file.txt" }, (response) => {
        response.resume();
        resolve(response.headers["content-security-policy"]);
      })
      .on("error", reject);
  });
  const connectSrc = csp.split(";").map((part) => part.trim()).find((part) => part.startsWith("connect-src"));
  assert.equal(connectSrc, `connect-src 'self' ${new URL(url).origin} wss://${new URL(url).host}`);
});


function storeGames(modules) {
  modules.notes.saveNotesState({ immediate: true, touch: false });
}

function localGame(modules, id) {
  return modules.notes.ensureNotesState().games.find((game) => game.id === id);
}

function seedRemote(modules, game, overrides = {}) {
  const row = {
    game_id: game.id, schema_version: 3, revision: 1, deleted: false, data: structuredClone(game),
    client_updated_at: game.updatedAt || "2026-12-10T00:00:00.000Z", updated_at: new Date().toISOString(),
    ...overrides,
  };
  modules.supabase.rows.set(game.id, row);
  return row;
}

function remoteEdit(modules, id, change, overrides = {}) {
  const old = modules.supabase.rows.get(id);
  const data = structuredClone(old.data);
  change(data);
  return seedRemote(modules, data, { revision: old.revision + 1, ...overrides });
}

function isDetail(call) {
  return call.path === "/rest/v1/notes_games" && new URLSearchParams(call.search).get("select").endsWith(",data");
}

test("guest games remain local by default, with a durable decline per account and explicit import for another", async (t) => {
  const modules = await loadFrontend(t);
  const guest = addGame(modules, "游客记录");
  storeGames(modules);
  await signIn(modules);
  assert.equal(modules.cloud.getCloudState().guestImport, 1);
  assert.match(modules.render.renderCloudPanel(), /仅留在游客空间/);
  assert.equal(modules.state.notes.games.length, 0);
  assert.equal(modules.supabase.rows.size, 0);
  assert.equal(modules.cloud.decideGuestImport(false), true);
  await modules.cloud.signOut();
  assert.equal(localGame(modules, guest.id).title, "游客记录");
  await signIn(modules);
  assert.equal(modules.cloud.getCloudState().guestImport, 0);
  assert.equal(modules.supabase.rows.size, 0);
  await modules.cloud.signOut();
  await signIn(modules, "other@example.com");
  assert.equal(modules.cloud.decideGuestImport(true), true);
  await modules.cloud.syncNow();
  assert.equal(modules.supabase.otherRows.get(guest.id).data.title, "游客记录");
  assert.equal(modules.supabase.rows.size, 0);
  assert.equal(readStoredNotes(modules.storage, GUEST_KEY).games[0].title, "游客记录");
});

test("an active game stays in place until the user leaves it", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "本地");
  storeGames(modules);
  await modules.cloud.syncNow();
  remoteEdit(modules, game.id, (data) => { data.title = "设备二"; },
    { client_updated_at: "2001-01-01T00:00:00.000Z" });
  modules.state.notes.ui.screen = "game";
  await modules.cloud.syncNow();
  assert.equal(localGame(modules, game.id).title, "本地");
  assert.equal(modules.notes.getNotesSyncMetadata().bases[game.id].revision, 1);
  modules.state.notes.ui.screen = "home";
  await modules.cloud.syncNow();
  assert.equal(localGame(modules, game.id).title, "设备二");
  assert.equal(modules.notes.getNotesSyncMetadata().bases[game.id].revision, 2);
});

test("both devices edit while offline and a simultaneous write is reread; both copies survive exactly once", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "原局");
  storeGames(modules);
  await modules.cloud.syncNow();
  localGame(modules, game.id).players[0].name = "本机座位";
  storeGames(modules);
  let rushed = false;
  modules.supabase.control.beforeRequest = (call) => {
    if (call.body?.p_game_id === game.id && !rushed) {
      rushed = true;
      remoteEdit(modules, game.id, (data) => { data.players[1].name = "云端座位"; },
        { client_updated_at: "2000-01-01T00:00:00.000Z" });
    }
  };
  await modules.cloud.syncNow();
  const cloud = modules.cloud.getCloudState();
  assert.equal(cloud.status, "idle", cloud.error);
  assert.deepEqual(cloud.conflicts.map(({ id }) => id), [game.id]);
  assert.match(modules.render.renderCloudPanel(), /保留两份/);
  assert.equal(modules.notes.getNotesSyncMetadata().bases[game.id].revision, 1);
  assert.equal(localGame(modules, game.id).players[0].name, "本机座位");
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "both"), true);
  await modules.cloud.syncNow();
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().conflicts.length, 0);
  assert.equal(localGame(modules, game.id).players[1].name, "云端座位");
  const copy = modules.state.notes.games.find((entry) => entry.id !== game.id);
  assert.equal(copy.players[0].name, "本机座位");
  assert.equal(modules.state.notes.games.length, 2);
  assert.equal(modules.supabase.rows.size, 2);
  assert.equal(modules.supabase.rows.get(copy.id).data.players[0].name, "本机座位");
});

test("both copies of a conflict are under the shield that the game has on this device", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const { isStoryShielded, toggleStoryShield } = await import(pathToFileURL(path.join(modules.directory, "notes/notes-story-shield.js")).href);
  for (const isOn of [true, false]) {
    const game = Object.assign(addGame(modules, `遮罩 ${isOn}`), { mode: "storyteller" });
    storeGames(modules);
    await modules.cloud.syncNow();
    if (isOn) toggleStoryShield(game);
    localGame(modules, game.id).players[0].name = "本机座位";
    storeGames(modules);
    remoteEdit(modules, game.id, (data) => { data.players[1].name = "云端座位"; });
    await modules.cloud.syncNow();
    assert.equal(await modules.cloud.resolveCloudConflict(game.id, "both"), true);
    const copy = modules.state.notes.games.find(({ title }) => title === `遮罩 ${isOn}（冲突副本）`);
    assert.deepEqual([localGame(modules, game.id), copy].map(isStoryShielded), [isOn, isOn]);
  }
});

test("editing again during details download creates a conflict even with an older device clock", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "初始");
  storeGames(modules);
  await modules.cloud.syncNow();
  remoteEdit(modules, game.id, (data) => { data.title = "设备二"; },
    { client_updated_at: "2098-02-03T04:05:06.000Z" });
  modules.supabase.control.beforeRequest = (call) => {
    if (!isDetail(call)) return;
    localGame(modules, game.id).title = "下载期间编辑";
    localGame(modules, game.id).updatedAt = "2000-01-01T00:00:00.000Z";
    modules.notes.saveNotesState({ touch: false });
    delete modules.supabase.control.beforeRequest;
  };
  await modules.cloud.syncNow();
  const [conflict] = modules.cloud.getCloudState().conflicts;
  assert.equal(conflict.localTitle, "下载期间编辑");
  assert.equal(conflict.remoteTitle, "设备二");
  assert.equal(localGame(modules, game.id).title, "下载期间编辑");
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "local"), true);
  await modules.cloud.syncNow();
  assert.equal(modules.supabase.rows.get(game.id).data.title, "下载期间编辑");
});

test("a debounced edit while the manifest is loading is included in that sync", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "整理中");
  storeGames(modules);
  await modules.cloud.syncNow();
  modules.supabase.control.beforeRequest = (call) => {
    if (call.path !== "/rest/v1/notes_games" || isDetail(call)) return;
    delete modules.supabase.control.beforeRequest;
    localGame(modules, game.id).title = "新编辑";
    modules.notes.saveNotesState({ touch: false });
  };
  await modules.cloud.syncNow();
  assert.equal(modules.supabase.rows.get(game.id).data.title, "新编辑");
  assert.equal(modules.cloud.getCloudState().status, "idle");
});

test("a cloud delete and a local edit wait for a choice; both preserves the tombstone and syncs a copy", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "删除冲突");
  storeGames(modules);
  await modules.cloud.syncNow();
  remoteEdit(modules, game.id, () => {}, { deleted: true });
  localGame(modules, game.id).players[0].name = "幸存的编辑";
  storeGames(modules);
  await modules.cloud.syncNow();
  const [conflict] = modules.cloud.getCloudState().conflicts;
  assert.equal(conflict.remoteDeleted, true);
  assert.equal(modules.supabase.rows.get(game.id).deleted, true);
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "both"), true);
  await modules.cloud.syncNow();
  assert.equal(localGame(modules, game.id), undefined);
  assert.equal(modules.supabase.rows.get(game.id).deleted, true);
  assert.equal(modules.state.notes.games[0].players[0].name, "幸存的编辑");
  assert.equal(modules.supabase.rows.get(modules.state.notes.games[0].id).deleted, false);
});

test("local delete concurrent with a remote edit makes a durable conflict and accepting cloud cancels deletion", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "原局");
  storeGames(modules);
  await modules.cloud.syncNow();
  modules.state.notes.games = [];
  storeGames(modules);
  remoteEdit(modules, game.id, (data) => { data.title = "另一个设备的新版"; });
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().conflicts[0].localDeleted, true);
  assert.equal(readStoredNotes(modules.storage, accountKey()).sync.conflicts[game.id].remote.title, "另一个设备的新版");
  await modules.cloud.signOut();
  await signIn(modules);
  assert.equal(modules.cloud.getCloudState().conflicts[0].remoteTitle, "另一个设备的新版");
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "cloud"), true);
  await modules.cloud.syncNow();
  assert.equal(localGame(modules, game.id).title, "另一个设备的新版");
  assert.equal(modules.notes.getNotesDeletedGameIds().has(game.id), false);
  assert.equal(modules.supabase.rows.get(game.id).deleted, false);
});

test("choosing the cloud version right after a sync writes no body to localStorage, and works with it full", async (t) => {
  globalThis.indexedDB = createFakeIndexedDB().factory;
  t.after(() => { delete globalThis.indexedDB; });
  const modules = await loadFrontend(t, { signedIn: true });
  const game = playLargeGame(modules, { title: "原局", rounds: 2 });
  modules.state.notes.games.unshift(game);
  modules.state.notes.activeGameId = game.id;
  storeGames(modules);
  await modules.cloud.syncNow();
  game.title = "这台设备的新版";
  storeGames(modules);
  remoteEdit(modules, game.id, (data) => { data.title = "另一个设备的新版"; });
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().conflicts.length, 1);

  // Every value may be replaced by one that is no longer, and nothing else fits.
  const { setItem } = window.localStorage;
  window.localStorage.setItem = (key, value) => {
    if (value.length > (modules.storage.get(key)?.length || 0)) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    setItem(key, value);
  };
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "cloud"), true, modules.cloud.getCloudState().message?.text);
  assert.equal(localGame(modules, game.id).title, "另一个设备的新版");
  assert.equal(modules.notes.getNotesSaveProblem(), "");
  const [entry] = JSON.parse(modules.storage.get(accountKey())).games;
  assert.equal("body" in entry, false);
  assert.equal(modules.storage.has(`${accountKey()}:game:${entry.rev}`), false);
});

test("retrying a conflicted deletion reuses the copy saved before the remote write", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "删除中的对局");
  storeGames(modules);
  await modules.cloud.syncNow();
  modules.state.notes.games = [];
  storeGames(modules);
  remoteEdit(modules, game.id, (data) => { data.title = "要留下的改动"; });
  await modules.cloud.syncNow();
  modules.supabase.control.beforeRequest = (call) => {
    if (call.body?.p_game_id === game.id && call.body.p_deleted) {
      delete modules.supabase.control.beforeRequest;
      remoteEdit(modules, game.id, () => {});
    }
  };
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "both"), false);
  await modules.cloud.syncNow();
  const [copy] = modules.state.notes.games;
  assert.match(copy.title, /要留下的改动.*冲突副本/);
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "both"), true);
  await modules.cloud.syncNow();
  assert.deepEqual(modules.state.notes.games.map(({ id }) => id), [copy.id]);
  assert.equal(modules.supabase.rows.get(game.id).deleted, true);
  assert.equal(modules.supabase.rows.get(copy.id).deleted, false);
});

test("soft deletion retains data and a recent deletion can be restored, leaving expired tombstones alone", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "误删");
  const expired = addGame(modules, "超期");
  modules.state.notes.games = [game];
  seedRemote(modules, expired, { deleted: true, updated_at: "2001-01-01T00:00:00.000Z" });
  storeGames(modules);
  await modules.cloud.syncNow();
  modules.state.notes.games = [];
  storeGames(modules);
  await modules.cloud.syncNow();
  assert.equal(modules.supabase.rows.get(game.id).deleted, true);
  assert.equal(modules.supabase.rows.get(game.id).data.title, "误删");
  assert.deepEqual(modules.cloud.getCloudState().recoverable.map(({ id }) => id), [game.id]);
  assert.equal(await modules.cloud.restoreCloudGame(game.id), true);
  await modules.cloud.syncNow();
  assert.equal(localGame(modules, game.id).title, "误删");
  assert.equal(modules.supabase.rows.get(game.id).deleted, false);
  assert.equal(await modules.cloud.restoreCloudGame(expired.id), false);
  assert.equal(modules.supabase.rows.get(expired.id).deleted, true);
});

test("without a baseline, equal normalized business data matches and a tombstone never resurrects automatically", async (t) => {
  const legacyBases = '{"userId":"old","syncedVersions":{"missing":"2026-01-01"}}';
  const storage = new Map([["botc-notes-cloud-base-v2", legacyBases]]);
  const modules = await loadFrontend(t, { storage, signedIn: true });
  const equal = addGame(modules, "一致", "2026-12-10T08:00:00.000Z");
  const deleted = addGame(modules, "未同步");
  const differing = addGame(modules, "仅本机的修改");
  const cloudOnly = addGame(modules, "只有云端");
  modules.state.notes.games = [equal, deleted, differing];
  storeGames(modules);
  seedRemote(modules, { ...equal, updatedAt: "2025-01-01T00:00:00.000Z" }, { revision: 11 });
  seedRemote(modules, deleted, { deleted: true, data: null });
  seedRemote(modules, { ...differing, title: "不同的云端内容" });
  seedRemote(modules, cloudOnly);
  await modules.cloud.syncNow();
  assert.equal(modules.notes.getNotesSyncMetadata().bases[equal.id].revision, 11);
  assert.equal(localGame(modules, cloudOnly.id).title, "只有云端");
  assert.deepEqual(new Set(modules.cloud.getCloudState().conflicts.map(({ id }) => id)), new Set([deleted.id, differing.id]));
  assert.equal(writes(modules).length, 0);
  assert.equal(modules.storage.get("botc-notes-cloud-base-v2"), legacyBases);
});

test("an account switch fences an in-flight manifest and never uploads the previous account's games", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const original = addGame(modules, "A 专用");
  storeGames(modules);
  const privateCloud = { ...original, id: "private-a", title: "A 云端" };
  seedRemote(modules, privateCloud);
  let open;
  let arrived;
  const blocked = new Promise((resolve) => { open = resolve; });
  const started = new Promise((resolve) => { arrived = resolve; });
  modules.supabase.control.beforeRequest = async (call) => {
    if (call.path === "/rest/v1/notes_games") {
      delete modules.supabase.control.beforeRequest;
      arrived();
      await blocked;
    }
  };
  const pending = modules.cloud.syncNow();
  await started;
  await modules.cloud.signOut();
  await signIn(modules, "other@example.com");
  const b = addGame(modules, "B 专用");
  storeGames(modules);
  await modules.cloud.syncNow();
  open();
  await pending;
  assert.deepEqual(modules.state.notes.games.map(({ title }) => title), ["B 专用"]);
  assert.deepEqual([...modules.supabase.otherRows.keys()], [b.id]);
  assert.equal(readStoredNotes(modules.storage, accountKey()).games[0].title, "A 专用");
  assert.equal(modules.cloud.getCloudState().accountEmail, "other@example.com");
});

test("the previous client cannot see a new login after the old session is moved", async (t) => {
  const existing = { access_token: "old-access", refresh_token: "old-refresh", user: { id: USER_ID } };
  const storage = new Map([[LEGACY_AUTH_KEY, JSON.stringify({ session: existing, syncedVersions: { game: "old" } })]]);
  const modules = await loadFrontend(t, { storage });
  window.navigator.onLine = false;
  assert.equal(modules.cloud.getCloudState().signedIn, true);
  assert.equal(JSON.parse(storage.get(CLOUD_KEY)).session.user.id, USER_ID);
  assert.equal(JSON.parse(storage.get(LEGACY_AUTH_KEY)).session, null);
  assert.deepEqual(JSON.parse(storage.get(LEGACY_AUTH_KEY)).syncedVersions, { game: "old" });
  await modules.cloud.signOut();
  window.navigator.onLine = true;
  await signIn(modules, "other@example.com");
  assert.equal(JSON.parse(storage.get(CLOUD_KEY)).session.user.id, OTHER_USER_ID);
  assert.equal(JSON.parse(storage.get(LEGACY_AUTH_KEY)).session, null);
});

test("an expired token's late refresh cannot reenter the previous account", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const shared = JSON.parse(modules.storage.get(CLOUD_KEY));
  shared.session.expires_at = 0;
  modules.storage.set(CLOUD_KEY, JSON.stringify(shared));
  let open;
  let arrived;
  const blocked = new Promise((resolve) => { open = resolve; });
  const started = new Promise((resolve) => { arrived = resolve; });
  modules.supabase.control.beforeRequest = async (call) => {
    if (call.path === "/auth/v1/token") {
      arrived();
      await blocked;
    }
  };
  const pending = modules.cloud.syncNow();
  await started;
  await modules.cloud.signOut();
  await signIn(modules, "other@example.com");
  open();
  await pending;
  assert.equal(JSON.parse(modules.storage.get(CLOUD_KEY)).session.user.id, OTHER_USER_ID);
  assert.equal(modules.cloud.getCloudState().accountEmail, "other@example.com");
});

test("newer manifest and detail formats are protected alongside compatible data", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const local = addGame(modules, "正常上传");
  const newer = addGame(modules, "保留本机");
  const detailsOnly = addGame(modules, "详情版本过新");
  modules.state.notes.games = [local, newer];
  storeGames(modules);
  seedRemote(modules, newer, { schema_version: 99 });
  seedRemote(modules, { ...detailsOnly, schemaVersion: 99 });
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().skipped, 2);
  assert.equal(modules.supabase.rows.get(newer.id).schema_version, 99);
  assert.equal(localGame(modules, newer.id).title, "保留本机");
  assert.equal(localGame(modules, detailsOnly.id), undefined);
  assert.equal(modules.supabase.rows.get(local.id).data.title, "正常上传");
});

test("a failed local pull cannot advance its baseline; retry applies game and revision together", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "旧局");
  storeGames(modules);
  await modules.cloud.syncNow();
  remoteEdit(modules, game.id, (data) => { data.title = "云端新局"; });
  const save = window.localStorage.setItem;
  window.localStorage.setItem = (key, value) => {
    if (key === accountKey()) throw new Error("quota");
    save(key, value);
  };
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().status, "error");
  assert.equal(localGame(modules, game.id).title, "旧局");
  assert.equal(modules.notes.getNotesSyncMetadata().bases[game.id].revision, 1);
  window.localStorage.setItem = save;
  await modules.cloud.syncNow();
  assert.equal(localGame(modules, game.id).title, "云端新局");
  assert.equal(modules.notes.getNotesSyncMetadata().bases[game.id].revision, 2);
});

test("offline is separate from errors and the signed-in account's cached games stay editable", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addGame(modules, "离线草稿");
  storeGames(modules);
  window.navigator.onLine = false;
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().status, "offline");
  assert.match(modules.render.renderCloudPanel(), /离线 · 当前账号的本机对局仍可编辑/);
  assert.equal(modules.supabase.calls.length, 0);
  localGame(modules, game.id).title = "离线编辑完成";
  storeGames(modules);
  window.navigator.onLine = true;
  await modules.cloud.syncNow();
  assert.equal(modules.supabase.rows.get(game.id).data.title, "离线编辑完成");
});

test("a no-op sync updates its time without rewriting the account's notes envelope", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  addGame(modules, "已同步");
  storeGames(modules);
  await modules.cloud.syncNow();
  const save = window.localStorage.setItem;
  const keys = [];
  window.localStorage.setItem = (key, value) => { keys.push(key); save(key, value); };
  await modules.cloud.syncNow();
  assert.deepEqual(keys, [accountKey() + ":last-sync"]);
  assert.ok(modules.cloud.getCloudState().lastSyncedAt);
});

const roleDirectory = path.resolve(__dirname, "../backend/data/library/roles");
const readRole = (id) => yaml.load(fs.readFileSync(
  path.join(roleDirectory, fs.readdirSync(roleDirectory).find((name) => name.startsWith(`${id}-`))), "utf8"));

// The page writes records without every key that reading them back fills in (an ability record's acquiredAbilityId).
for (const mode of ["player", "storyteller"]) {
  test(`a game with a night result, untouched since the last sync, takes the other device's change (${mode})`, async (t) => {
    let page = await loadFrontend(t, { signedIn: true });
    const empath = readRole("r005");
    page.state.roles = [empath];
    const game = addGame(page, "原标题");
    Object.assign(game, { mode, customRoleIds: [empath.id], phaseType: "night", phaseNumber: 2 });
    Object.assign(game.players[0], mode === "player" ? { claim: empath.name } : { trueRole: empath.name, trueAlignment: "good" });
    storeGames(page);
    page = await page.reload();
    const record = (value) => {
      page.state.notes.ui.activeTab = mode === "player" ? "players" : "storyteller";
      const { id } = localGame(page, game.id).players[0];
      const field = empath.abilityData.interactionSchema.result.fields[0].key;
      page.players.beginPlayerEdit(id);
      page.players.updatePlayerDraftRoleInfo(id, "result", 0, field, value, { phaseType: "night", phaseNumber: 2 });
      page.players.persistPlayerDraft(id);
      page.players.finishPlayerEdit();
      assert.deepEqual(localGame(page, game.id).dayRecords.flatMap((day) => day.abilityRecords).map((item) => item.playerId), [id]);
    };
    record("1");
    await page.cloud.syncNow();

    page = await page.reload();
    remoteEdit(page, game.id, (data) => { data.title = "另一台设备改的标题"; });
    page.state.notes.ui.screen = "list";
    await page.cloud.syncNow();
    assert.deepEqual(page.cloud.getCloudState().conflicts, []);
    assert.equal(localGame(page, game.id).title, "另一台设备改的标题");

    // Another result, and the page opened again without a change: nothing to upload.
    record("2");
    await page.cloud.syncNow();
    assert.equal(page.supabase.rows.get(game.id).revision, 3);
    page = await page.reload();
    await page.cloud.syncNow();
    assert.equal(page.supabase.rows.get(game.id).revision, 3);

    // The same with the page left open: the game in memory is still the one the result was written into.
    record("0");
    page.state.notes.ui.screen = "list";
    await page.cloud.syncNow();
    remoteEdit(page, game.id, (data) => { data.title = "又改了一次"; });
    await page.cloud.syncNow();
    assert.deepEqual(page.cloud.getCloudState().conflicts, []);
    assert.equal(localGame(page, game.id).title, "又改了一次");
  });
}

test("list pagination works with a server row cap smaller than the requested page size", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  modules.supabase.control.maxRows = 2;
  for (let index = 0; index < 5; index += 1) {
    const id = "expired-" + index;
    seedRemote(modules, { id }, { deleted: true, data: null, updated_at: "2001-01-01T00:00:00.000Z" });
  }
  await modules.cloud.syncNow();
  assert.equal(Object.keys(modules.notes.getNotesSyncMetadata().bases).length, 5);
  const queries = modules.supabase.calls.filter((call) => call.path.endsWith("/notes_games")).map((call) => new URLSearchParams(call.search).get("game_id"));
  assert.deepEqual(queries, [null, "gt.expired-1", "gt.expired-3", "gt.expired-4"]);
});

// ---- 摘要缓存和分段计算：不论中途发生什么，都不能把改过的当成没改 ----

// A game with a few phases behind it: its snapshots are only looked at closely where it matters.
function addPlayedGame(modules, title) {
  const game = addGame(modules, title);
  modules.replay.advance(game, { phaseType: "day", phaseNumber: 1 }, null);
  modules.replay.advance(game, { phaseType: "night", phaseNumber: 2 }, null);
  modules.replay.rememberSeats(game, null);
  storeGames(modules);
  return game;
}

const editSnapshot = (game, text) => { Object.values(game.phaseSnapshots)[0].players[0].notes = text; };
const writes = (modules) => modules.supabase.calls.filter((call) => call.path.endsWith("/write_notes_game"));

// What was recorded as synced is what the cloud holds.
function assertBaselinesMatchCloud(modules) {
  const { bases } = modules.notes.getNotesSyncMetadata();
  for (const row of modules.supabase.rows.values()) {
    if (row.deleted) continue;
    assert.equal(bases[row.game_id].revision, row.revision);
    assert.equal(bases[row.game_id].digest, modules.digest(modules.notes.normalizeGame(row.data, 0)), row.data.title);
  }
}

test("a past phase changed in place, in a game that is not being played and without a save, is still uploaded", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addPlayedGame(modules, "上一局");
  addPlayedGame(modules, "这一局");
  await modules.cloud.syncNow();
  await modules.cloud.syncNow();
  assert.equal(writes(modules).length, 2);
  editSnapshot(game, "事后改的");
  await modules.cloud.syncNow();
  assert.equal(writes(modules).length, 3);
  assert.equal(Object.values(modules.supabase.rows.get(game.id).data.phaseSnapshots)[0].players[0].notes, "事后改的");
  assertBaselinesMatchCloud(modules);
});

test("a past phase changed in place while the other device's version downloads is a conflict, not overwritten", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addPlayedGame(modules, "上一局");
  addPlayedGame(modules, "这一局");
  await modules.cloud.syncNow();
  remoteEdit(modules, game.id, (data) => { data.title = "设备二"; });
  modules.supabase.control.beforeRequest = (call) => {
    if (!isDetail(call)) return;
    delete modules.supabase.control.beforeRequest;
    editSnapshot(game, "下载期间改的");
  };
  await modules.cloud.syncNow();
  assert.equal(modules.cloud.getCloudState().conflicts.length, 1);
  assert.equal(Object.values(localGame(modules, game.id).phaseSnapshots)[0].players[0].notes, "下载期间改的");
  assert.equal(await modules.cloud.resolveCloudConflict(game.id, "local"), true);
  await modules.cloud.syncNow();
  assert.equal(Object.values(modules.supabase.rows.get(game.id).data.phaseSnapshots)[0].players[0].notes, "下载期间改的");
});

test("a past phase changed in place while another game uploads goes up with its own digest", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const games = ["一", "二"].map((title) => addPlayedGame(modules, title));
  addPlayedGame(modules, "在玩的");
  await modules.cloud.syncNow();
  for (const game of games) game.title += "·改过";
  storeGames(modules);
  let changed = null;
  modules.supabase.control.beforeRequest = (call) => {
    if (!call.path.endsWith("write_notes_game")) return;
    delete modules.supabase.control.beforeRequest;
    changed = games.find((game) => game.id !== call.body.p_game_id);
    editSnapshot(changed, "别的对局上传期间改的");
  };
  await modules.cloud.syncNow();
  assert.ok(changed);
  assert.equal(Object.values(modules.supabase.rows.get(changed.id).data.phaseSnapshots)[0].players[0].notes, "别的对局上传期间改的");
  assertBaselinesMatchCloud(modules);
  const before = writes(modules).length;
  await modules.cloud.syncNow();
  assert.equal(writes(modules).length, before);
});

test("undoing back to what was uploaded uploads nothing more, and redoing does", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addPlayedGame(modules, "原标题");
  const { history } = await import(pathToFileURL(path.join(modules.directory, "notes/notes-history.js")).href);
  await modules.cloud.syncNow();
  history.open(game);
  game.title = "改过";
  editSnapshot(game, "改过");
  modules.notes.saveNotesState({ immediate: true });
  history.move(game, "undo");
  storeGames(modules);
  await modules.cloud.syncNow();
  assert.equal(writes(modules).length, 1);
  history.move(game, "redo");
  storeGames(modules);
  await modules.cloud.syncNow();
  assert.equal(writes(modules).length, 2);
  assert.equal(modules.supabase.rows.get(game.id).data.title, "改过");
  assertBaselinesMatchCloud(modules);
});

test("a reloaded catalog that no longer knows a role is taken into account, as it was before", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const roles = [{ id: "r1", name: "洗衣妇", type: "townsfolk" }, { id: "r2", name: "共情者", type: "townsfolk" }];
  modules.state.roles = roles;
  const game = addPlayedGame(modules, "自定义板子");
  game.customRoleIds = ["r1", "r2"];
  storeGames(modules);
  await modules.cloud.syncNow();
  modules.state.roles = roles.slice(0, 1);
  await modules.cloud.syncNow();
  assert.deepEqual(modules.supabase.rows.get(game.id).data.customRoleIds, ["r1"]);
  assertBaselinesMatchCloud(modules);
});

test("a game pulled from the cloud, edited and pulled again is stored with its latest content each time", async (t) => {
  let page = await loadFrontend(t, { signedIn: true });
  const game = addPlayedGame(page, "初始");
  await page.cloud.syncNow();
  page.state.notes.ui.screen = "list";
  remoteEdit(page, game.id, (data) => { data.title = "设备二"; });
  await page.cloud.syncNow();
  const pulled = localGame(page, game.id);
  assert.equal(pulled.title, "设备二");
  // The edit goes into the pulled game itself, whose stored text was prepared before it arrived in the list.
  editSnapshot(pulled, "拉下来以后改的");
  pulled.players[0].notes = "拉下来以后改的";
  storeGames(page);
  page = await page.reload();
  assert.equal(localGame(page, game.id).players[0].notes, "拉下来以后改的");
  assert.equal(Object.values(localGame(page, game.id).phaseSnapshots)[0].players[0].notes, "拉下来以后改的");
  await page.cloud.syncNow();
  assert.equal(page.supabase.rows.get(game.id).data.players[0].notes, "拉下来以后改的");
  assert.deepEqual(page.cloud.getCloudState().conflicts, []);
  assertBaselinesMatchCloud(page);
});

test("a pending conflict keeps up with later edits, in memory, on disk and after reopening", async (t) => {
  let page = await loadFrontend(t, { signedIn: true });
  const game = addPlayedGame(page, "初始");
  const other = addPlayedGame(page, "另一局");
  await page.cloud.syncNow();
  remoteEdit(page, game.id, (data) => { data.title = "设备二"; });
  const stored = () => readStoredNotes(page.storage, accountKey()).sync.conflicts?.[game.id];
  const edit = async (title) => {
    localGame(page, game.id).title = title;
    storeGames(page);
    await page.cloud.syncNow();
  };
  await edit("本机一");
  assert.equal(stored().local.title, "本机一");
  // An edit elsewhere writes the same conflict again.
  localGame(page, other.id).title = "另一局改过";
  storeGames(page);
  assert.equal(stored().local.title, "本机一");
  await edit("本机二");
  assert.equal(stored().local.title, "本机二");
  assert.equal(stored().remote.title, "设备二");
  page = await page.reload();
  await edit("本机三");
  assert.equal(stored().local.title, "本机三");
  assert.equal(await page.cloud.resolveCloudConflict(game.id, "both"), true);
  assert.equal(stored(), undefined);
  assert.deepEqual(page.notes.ensureNotesState().games.map(({ title }) => title).sort(), ["另一局改过", "本机三（冲突副本）", "设备二"].sort());
});

test("what is uploaded is the game as it was compared, not what it becomes while the login is being renewed", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true });
  const game = addPlayedGame(modules, "上传的内容");
  // The login runs out between the comparison and the upload.
  let renewals = 0;
  modules.supabase.control.beforeRequest = (call) => {
    if (call.path === "/auth/v1/token") {
      renewals += 1;
      editSnapshot(game, "续期时改的");
      game.storyteller.nights = { 1: { note: "续期时改的" } };
      return;
    }
    if (call.path !== "/rest/v1/notes_games" || renewals) return;
    const record = JSON.parse(modules.storage.get(CLOUD_KEY));
    record.session.expires_at = 1;
    modules.storage.set(CLOUD_KEY, JSON.stringify(record));
  };
  await modules.cloud.syncNow();
  assert.equal(renewals, 1);
  delete modules.supabase.control.beforeRequest;
  assertBaselinesMatchCloud(modules);
  await modules.cloud.syncNow();
  assert.equal(modules.supabase.rows.get(game.id).data.storyteller.nights[1].note, "续期时改的");
  assertBaselinesMatchCloud(modules);
});

// Runs `act(count)` every time the sync gives way to the page.
function onEveryPause(t, act) {
  let count = 0;
  globalThis.scheduler = { yield: async () => {
    count += 1;
    await act(count);
  } };
  t.after(() => { delete globalThis.scheduler; });
  return () => count;
}

test("typing while the sync prepares loses nothing, and the last edit reaches the cloud", async (t) => {
  const clock = createClock();
  const modules = await loadFrontend(t, { signedIn: true, interruptible: true, clock });
  const games = ["一", "二", "三"].map((title) => addPlayedGame(modules, title));
  await clock.finish(modules.cloud.syncNow());
  const played = games.at(-1);
  let typed = "";
  const pauses = onEveryPause(t, (count) => {
    if (count > 40 || count % 2) return;
    typed += count % 10;
    played.players[0].notes = typed;
    if (count % 6 === 0) editSnapshot(played, typed);
    modules.notes.saveNotesState();
  });
  remoteEdit(modules, games[0].id, (data) => { data.title = "设备二"; });
  await clock.finish(modules.cloud.syncNow());
  assert.ok(pauses() > 40, `the edits were made during the sync (${pauses()})`);
  assert.equal(modules.cloud.getCloudState().error, "");
  await clock.finish(modules.cloud.syncNow());
  assert.equal(modules.cloud.getCloudState().status, "idle");
  assert.deepEqual(modules.cloud.getCloudState().conflicts, []);
  assert.equal(localGame(modules, played.id), played);
  assert.equal(played.players[0].notes, typed);
  assert.equal(modules.supabase.rows.get(played.id).data.players[0].notes, typed);
  assert.equal(localGame(modules, games[0].id).title, "设备二");
  assertBaselinesMatchCloud(modules);
});

// Every moment at which something else can run during a sync: each step it takes, each request, each wait for a timer.
// The page's own timers (the delayed save, the delayed upload) come due exactly where the test says, and the clock
// stands still otherwise, so every edit of a run has the same timestamp.
const DURING_A_SYNC = {
  "an edit, not saved until later": [({ type }) => type()],
  "an edit, saved at once": [({ type, clock }) => { type(); clock.advance(250); }],
  "an edit, saved one moment later": [({ type }) => type(), ({ clock }) => clock.advance(250)],
  "an edit, saved three moments later": [({ type }) => type(), null, null, ({ clock }) => clock.advance(250)],
  "an edit at each of three moments": [({ type }) => type(), ({ type }) => type(), ({ type }) => type()],
  "a letter, deleted one moment later": [({ type }) => type(), ({ erase }) => erase()],
  "a letter, deleted two moments later, saved in between": [({ type }) => type(), ({ clock }) => clock.advance(250), ({ erase }) => erase()],
  "a past phase corrected twice": [({ type }) => type("phase"), ({ type }) => type("phase")],
  "an edit, and the delayed upload comes due": [({ type, clock }) => { type(); clock.advance(4250); }],
  "an edit, and the delayed upload comes due one moment later": [({ type, clock }) => { type(); clock.advance(250); }, ({ clock }) => clock.advance(4000)],
  "an edit between two more syncs that are asked for": [({ sync }) => sync(), ({ type, sync }) => { type(); sync(); }],
};

for (const position of ["first", "last"]) {
  test(`whatever comes at any moment of a sync, the sync succeeds and the edit gets there (the game played is ${position})`, async (t) => {
    const clock = createClock();
    const modules = await loadFrontend(t, { signedIn: true, interruptible: true, clock });
    const games = ["一", "二", "三", "四"].map((title) => addPlayedGame(modules, title)).reverse();
    const played = position === "first" ? games[0] : games.at(-1);
    const [pulled, pushed] = games.filter((game) => game !== played).map(({ id }) => id);
    modules.state.notes.activeGameId = played.id;
    storeGames(modules);
    modules.cloud.initCloudSync();
    const settled = () => clock.runUntil((timers) => !timers && modules.cloud.getCloudState().status !== "syncing");
    await settled();

    let moment = null;
    onEveryPause(t, () => moment?.());
    modules.supabase.control.beforeRequest = () => moment?.();
    clock.onWait = () => moment?.();
    let round = 0;
    let typed = "";
    const type = (phase) => {
      typed += "字";
      played.players[0].notes = typed;
      if (phase) editSnapshot(played, typed);
      modules.notes.saveNotesState();
    };
    const erase = () => {
      typed = typed.slice(0, -1);
      played.players[0].notes = typed;
      modules.notes.saveNotesState();
    };
    for (const [name, actions] of Object.entries(DURING_A_SYNC)) {
      for (let from = 1, reached = from; reached >= from; from += 1) {
        // Something to download and something to upload, besides what is typed.
        round += 1;
        typed = `第 ${round} 轮`;
        remoteEdit(modules, pulled, (data) => { data.title = `设备二 ${round}`; });
        localGame(modules, pushed).title = `本机 ${round}`;
        storeGames(modules);
        const what = `${name}, at moment ${from}`;
        assert.ok(from < 300, "a sync takes about the same number of moments every time");
        const syncs = [];
        let asked = "";
        const sync = () => {
          if (syncs.length) asked = played.players[0].notes;
          syncs.push(modules.cloud.syncNow());
        };
        reached = 0;
        moment = () => {
          reached += 1;
          actions[reached - from]?.({ type, erase, clock, sync });
        };
        sync();
        await clock.finish(syncs[0]);
        moment = null;
        assert.equal(modules.cloud.getCloudState().error, "", what);
        for (const other of syncs) await clock.finish(other);
        // A sync that was asked for during another one brings what was there when it was asked for.
        if (asked) assert.equal(modules.supabase.rows.get(played.id).data.players[0].notes, asked, what);
        // From here on only the page's own timers: nobody asks for another sync.
        await settled();
        const cloud = modules.cloud.getCloudState();
        assert.deepEqual([cloud.status, cloud.error, cloud.conflicts], ["idle", "", []], what);
        assert.equal(localGame(modules, played.id), played, what);
        const copies = [modules.supabase.rows.get(played.id).data, readStoredNotes(modules.storage, accountKey()).games.find(({ id }) => id === played.id)];
        for (const copy of copies) {
          assert.equal(copy.players[0].notes, played.players[0].notes, what);
          assert.deepEqual(copy.phaseSnapshots, JSON.parse(JSON.stringify(played.phaseSnapshots)), what);
        }
        assert.equal(localGame(modules, pulled).title, `设备二 ${round}`, what);
        assert.equal(modules.supabase.rows.get(pushed).data.title, `本机 ${round}`, what);
        assertBaselinesMatchCloud(modules);
      }
    }
    assert.ok(round > 100, `every moment was tried (${round})`);
  });
}

test("a game with changes to upload goes up in this sync, whenever something more is typed into it", async (t) => {
  const modules = await loadFrontend(t, { signedIn: true, interruptible: true });
  const games = ["一", "二"].map((title) => addPlayedGame(modules, title));
  const played = games.at(-1);
  modules.state.notes.activeGameId = played.id;
  await modules.cloud.syncNow();
  let moment = null;
  onEveryPause(t, () => moment?.());
  modules.supabase.control.beforeRequest = () => moment?.();
  for (let from = 1, reached = from; reached >= from; from += 1) {
    assert.ok(from < 200, "a sync takes about the same number of moments every time");
    played.title = `改动 ${from}`;
    storeGames(modules);
    reached = 0;
    moment = () => {
      reached += 1;
      if (reached !== from) return;
      played.players[0].notes = `途中打的 ${from}`;
      modules.notes.saveNotesState({ immediate: true });
    };
    await modules.cloud.syncNow();
    moment = null;
    assert.equal(modules.supabase.rows.get(played.id).data.title, `改动 ${from}`, `moment ${from}`);
    await modules.cloud.syncNow();
    assert.equal(modules.supabase.rows.get(played.id).data.players[0].notes, played.players[0].notes, `moment ${from}`);
    assertBaselinesMatchCloud(modules);
  }
});

test("a game edited or deleted while the sync prepares to replace it is not replaced", async (t) => {
  for (const pause of [1, 2, 4, 7, 11, 16, 22, 30]) {
    await t.test(`at pause ${pause}`, async (t) => {
      const modules = await loadFrontend(t, { signedIn: true, interruptible: true });
      const [edited, removed] = [addPlayedGame(modules, "要改的"), addPlayedGame(modules, "要删的")];
      const played = addPlayedGame(modules, "在玩的");
      await modules.cloud.syncNow();
      for (const game of [edited, removed]) remoteEdit(modules, game.id, (data) => { data.title += "·设备二"; });
      let done = false;
      onEveryPause(t, (count) => {
        if (count !== pause) return;
        done = true;
        // Whatever is in the list at that moment: the other device's version may have arrived already.
        localGame(modules, edited.id).players[1].notes = "分段期间改的";
        modules.state.notes.games = modules.state.notes.games.filter((game) => game.id !== removed.id);
        modules.notes.saveNotesState({ immediate: true, touch: false });
      });
      await modules.cloud.syncNow();
      assert.ok(done);
      const kept = [localGame(modules, edited.id), ...modules.cloud.getCloudState().conflicts];
      assert.equal(kept[0].players[1].notes, "分段期间改的");
      assert.equal(localGame(modules, removed.id), undefined);
      assert.equal(localGame(modules, played.id), played);
      await modules.cloud.syncNow();
      assert.equal(modules.cloud.getCloudState().status, "idle");
      assert.equal(localGame(modules, edited.id).players[1].notes, "分段期间改的");
    });
  }
});

test("a past phase changed in place, without a save, while the sync prepares to replace the game survives", async (t) => {
  for (let pause = 1; pause <= 19; pause += 3) {
    await t.test(`at pause ${pause}`, async (t) => {
      const modules = await loadFrontend(t, { signedIn: true, interruptible: true });
      const game = addPlayedGame(modules, "上一局");
      addPlayedGame(modules, "在玩的");
      await modules.cloud.syncNow();
      remoteEdit(modules, game.id, (data) => { data.title = "设备二"; });
      let done = false;
      onEveryPause(t, (count) => {
        if (count !== pause) return;
        done = true;
        editSnapshot(localGame(modules, game.id), "分段期间就地改的");
      });
      await modules.cloud.syncNow();
      assert.ok(done);
      await modules.cloud.syncNow();
      assert.equal(Object.values(localGame(modules, game.id).phaseSnapshots)[0].players[0].notes, "分段期间就地改的");
    });
  }
});

test("a past phase changed in place, without a save, at any moment of an upload: the baseline is what was uploaded", async (t) => {
  const clock = createClock();
  const modules = await loadFrontend(t, { signedIn: true, interruptible: true, clock });
  const games = ["一", "二"].map((title) => addPlayedGame(modules, title));
  addPlayedGame(modules, "在玩的");
  await clock.finish(modules.cloud.syncNow());
  let moment = null;
  onEveryPause(t, () => moment?.());
  modules.supabase.control.beforeRequest = () => moment?.();
  for (const [index, changed] of games.entries()) {
    for (let at = 1, reached = at; reached >= at; at += 1) {
      const text = `第 ${index} 局第 ${at} 步`;
      assert.ok(at < 300, "a sync takes about the same number of moments every time");
      for (const game of games) game.title = text;
      storeGames(modules);
      reached = 0;
      moment = () => {
        reached += 1;
        if (reached === at) editSnapshot(changed, text);
      };
      await clock.finish(modules.cloud.syncNow());
      moment = null;
      assert.equal(modules.cloud.getCloudState().error, "", text);
      assertBaselinesMatchCloud(modules);
      if (reached < at) break;
      await clock.finish(modules.cloud.syncNow());
      assert.equal(Object.values(modules.supabase.rows.get(changed.id).data.phaseSnapshots)[0].players[0].notes, text);
      assertBaselinesMatchCloud(modules);
    }
  }
});

test("a catalog that arrives at any moment of a download is the one the downloaded games are read with", async (t) => {
  const clock = createClock();
  const modules = await loadFrontend(t, { signedIn: true, interruptible: true, clock });
  const roles = [{ id: "r1", name: "洗衣妇", type: "townsfolk" }, { id: "r2", name: "共情者", type: "townsfolk" }];
  modules.state.roles = roles;
  const known = addPlayedGame(modules, "两边都改");
  known.customRoleIds = ["r1", "r2"];
  storeGames(modules);
  addPlayedGame(modules, "在玩的");
  await clock.finish(modules.cloud.syncNow());
  const synced = structuredClone(modules.supabase.rows.get(known.id).data);
  let moment = null;
  onEveryPause(t, () => moment?.());
  modules.supabase.control.beforeRequest = () => moment?.();
  let tried = 0;
  for (let at = 1, reached = at; reached >= at; at += 1) {
    // One game to download, and one that changed on both devices. This page does not know the second role yet.
    const id = `只在云端-${at}`;
    assert.ok(at < 300, "a sync takes about the same number of moments every time");
    seedRemote(modules, { ...structuredClone(synced), id, title: id });
    localGame(modules, known.id).title = `本机 ${at}`;
    storeGames(modules);
    remoteEdit(modules, known.id, (data) => { data.title = `设备二 ${at}`; });
    modules.state.roles = roles.slice(0, 1);
    reached = 0;
    moment = () => {
      reached += 1;
      if (reached === at) modules.state.roles = [...roles];
    };
    await clock.finish(modules.cloud.syncNow());
    moment = null;
    if (reached < at) break;
    tried += 1;
    assert.equal(modules.cloud.getCloudState().error, "");
    assert.deepEqual(localGame(modules, id).customRoleIds, ["r1", "r2"], `downloaded, moment ${at}`);
    const { conflicts } = modules.notes.getNotesSyncMetadata();
    assert.deepEqual(conflicts[known.id].remote.customRoleIds, ["r1", "r2"], `in conflict, moment ${at}`);
    assert.equal(conflicts[known.id].remote.title, `设备二 ${at}`);
    await clock.finish(modules.cloud.syncNow());
    assert.deepEqual(modules.supabase.rows.get(id).data.customRoleIds, ["r1", "r2"]);
    assert.equal(modules.supabase.rows.get(id).revision, 1);
    // Gone again on both sides, so that every round takes the same number of moments.
    modules.state.notes.games = modules.state.notes.games.filter((game) => game.id !== id);
    storeGames(modules);
    modules.supabase.rows.delete(id);
  }
  assert.ok(tried > 10, `every moment was tried (${tried})`);
});

test("signing out or changing accounts while the sync prepares stops it, whatever step it was at", async (t) => {
  for (const pause of [1, 3, 8, 15, 24]) {
    await t.test(`at pause ${pause}`, async (t) => {
      const modules = await loadFrontend(t, { signedIn: true, interruptible: true });
      const mine = addPlayedGame(modules, "A 专用");
      addPlayedGame(modules, "A 专用二");
      await modules.cloud.syncNow();
      remoteEdit(modules, mine.id, (data) => { data.title = "设备二"; });
      seedRemote(modules, { ...structuredClone(mine), id: "only-in-cloud", title: "只在云端" });
      const before = writes(modules).length;
      let switched = null;
      onEveryPause(t, async (count) => {
        if (count !== pause) return;
        await modules.cloud.signOut();
        switched = signIn(modules, "other@example.com");
      });
      await modules.cloud.syncNow();
      assert.ok(switched);
      await switched;
      await modules.cloud.syncNow();
      assert.equal(modules.cloud.getCloudState().accountEmail, "other@example.com");
      assert.deepEqual(modules.state.notes.games, []);
      assert.equal(modules.supabase.otherRows.size, 0);
      assert.equal(writes(modules).length, before);
      assert.equal(readStoredNotes(modules.storage, accountKey()).games.length, 2);
    });
  }
});

test("the number of guest games to import follows what another tab adds", async (t) => {
  const modules = await loadFrontend(t);
  addGame(modules, "游客一");
  storeGames(modules);
  const guest = modules.storage.get(GUEST_KEY);
  const record = JSON.parse(guest);
  await signIn(modules);
  assert.equal(modules.cloud.getCloudState().guestImport, 1);
  assert.equal(modules.cloud.getCloudState().guestImport, 1);
  modules.storage.set(GUEST_KEY, JSON.stringify({ ...record, games: [record.games[0], { ...record.games[0], id: "second" }] }));
  assert.equal(modules.cloud.getCloudState().guestImport, 2);
  modules.storage.delete(GUEST_KEY);
  assert.equal(modules.cloud.getCloudState().guestImport, 0);
});

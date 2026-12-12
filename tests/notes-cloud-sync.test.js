// 云同步（notes-cloud.js / notes-cloud-merge.js）：合并规则，以及对着一个假的 Supabase（fetch 桩）
// 走一遍验证码登录、上传、下载、删除同步、令牌刷新。CSP 要放行 cloud-config.js 里的 Supabase 地址。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const NOTES_KEY = "botc-game-notes-v2";
const CLOUD_KEY = "botc-notes-cloud-v1";
const BASE_KEY = "botc-notes-cloud-base-v2";
const USER_ID = "00000000-0000-4000-8000-000000000001";

// A stand-in for the Supabase project: auth (otp / verify / refresh / logout) and the notes_games table.
function createFakeSupabase() {
  const rows = new Map();
  const calls = [];
  let tokenCount = 0;
  const control = { failRest: false, expireNextToken: false };

  const issueSession = () => {
    tokenCount += 1;
    return {
      access_token: `access-${tokenCount}`,
      refresh_token: `refresh-${tokenCount}`,
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + (control.expireNextToken ? -10 : 3600),
      user: { id: USER_ID, email: "player@example.com" },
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
    calls.push({ method, path: parsed.pathname, search: parsed.search, body, headers });
    assert.ok(headers.apikey, "every request carries the publishable key");

    if (parsed.pathname === "/auth/v1/otp") {
      return json(200, {});
    }
    if (parsed.pathname === "/auth/v1/verify") {
      if (body.token !== "123456") {
        return json(403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
      }
      const session = issueSession();
      control.expireNextToken = false;
      return json(200, session);
    }
    if (parsed.pathname === "/auth/v1/token") {
      return json(200, issueSession());
    }
    if (parsed.pathname === "/auth/v1/user") {
      return headers.Authorization === "Bearer link-access"
        ? json(200, { id: USER_ID, email: "player@example.com" })
        : json(401, { msg: "invalid JWT" });
    }
    if (parsed.pathname === "/auth/v1/logout") {
      return json(204);
    }

    if (parsed.pathname === "/rest/v1/rpc/write_notes_game" && method === "POST") {
      const old = rows.get(body.p_game_id);
      assert.equal(body.p_user_id, USER_ID);
      assert.equal(body.p_schema_version, 3);
      if ((old?.revision ?? null) !== body.p_expected_revision || old?.schema_version > body.p_schema_version) {
        return json(409, { message: "conflict" });
      }
      const revision = (old?.revision ?? 0) + 1;
      rows.set(body.p_game_id, {
        game_id: body.p_game_id, revision, schema_version: body.p_schema_version,
        client_updated_at: body.p_client_updated_at, deleted: body.p_deleted,
        data: body.p_deleted ? old.data : body.p_data,
      });
      return json(200, revision);
    }
    if (parsed.pathname === "/rest/v1/notes_games") {
      assert.match(headers.Authorization || "", /^Bearer (access-\d+|link-access)$/);
      if (control.failRest) {
        return json(404, { code: "PGRST205", message: "Could not find the table 'public.notes_games'" });
      }
      if (method === "GET") {
        const filter = parsed.searchParams.get("game_id");
        let list = [...rows.values()];
        if (filter) {
          const ids = JSON.parse(`[${filter.replace(/^in\.\(/, "").replace(/\)$/, "")}]`);
          list = list.filter((row) => ids.includes(row.game_id));
        }
        if (parsed.searchParams.get("order") === "game_id.asc") {
          list.sort((a, b) => (a.game_id < b.game_id ? -1 : a.game_id > b.game_id ? 1 : 0));
        }
        const offset = Number(parsed.searchParams.get("offset") || 0);
        const limit = parsed.searchParams.has("limit") ? Number(parsed.searchParams.get("limit")) : Infinity;
        list = list.slice(offset, offset + limit);
        const columns = parsed.searchParams.get("select").split(",");
        return json(200, list.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))));
      }

    }
    return json(404, { message: "not found" });
  }

  return { rows, calls, control, fetch };
}

async function loadFrontend(t, { storage = new Map() } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-cloud-sync-"));
  const previous = { window: global.window, document: global.document, fetch: global.fetch };
  const supabase = createFakeSupabase();
  const panel = { innerHTML: "", querySelector: () => null };

  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: () => {},
    addEventListener: () => {},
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

  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    storage,
    supabase,
    panel,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    cloud: await load("notes/notes-cloud.js"),
    render: await load("notes/notes-cloud-render.js"),
    merge: await load("notes/notes-cloud-merge.js"),
  };
  modules.state.roles = [];
  modules.state.scripts = [];
  modules.notes.ensureNotesState();

  t.after(() => {
    modules.cloud.resetCloudSyncForTests();
    modules.notes.flushNotesState();
    global.window = previous.window;
    global.document = previous.document;
    global.fetch = previous.fetch;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return modules;
}

function addGame(modules, title, updatedAt) {
  const game = modules.notes.createGameFromSetup({ title, scriptMode: "custom", playerCount: 5, selfSeat: 1, mode: "player" });
  game.updatedAt = updatedAt;
  modules.state.notes.games.unshift(game);
  modules.state.notes.activeGameId = game.id;
  return game;
}

async function signIn(modules) {
  await modules.cloud.requestEmailCode("player@example.com");
  assert.equal(modules.cloud.getCloudState().step, "code");
  await modules.cloud.verifyEmailCode("123456");
  assert.equal(modules.cloud.getCloudState().signedIn, true);
  await modules.cloud.syncNow();
}

test("planCloudSync: newer side wins, local deletions become tombstones, cloud tombstones delete", async (t) => {
  const { merge } = await loadFrontend(t);
  const at = (minute) => `2026-12-10T10:${String(minute).padStart(2, "0")}:00.000Z`;
  const plan = merge.planCloudSync({
    localGames: [
      { id: "same", updatedAt: at(1) },
      { id: "local-newer", updatedAt: at(5) },
      { id: "remote-newer", updatedAt: at(1) },
      { id: "local-only", updatedAt: at(1) },
      { id: "deleted-remotely", updatedAt: at(1) },
      { id: "edited-after-delete", updatedAt: at(9) },
    ],
    remoteRows: [
      { game_id: "same", deleted: false, client_updated_at: at(1) },
      { game_id: "local-newer", deleted: false, client_updated_at: at(2) },
      { game_id: "remote-newer", deleted: false, client_updated_at: at(3) },
      { game_id: "deleted-remotely", deleted: true, client_updated_at: at(4) },
      { game_id: "edited-after-delete", deleted: true, client_updated_at: at(4) },
      { game_id: "deleted-here", deleted: false, client_updated_at: at(1) },
      { game_id: "new-elsewhere", deleted: false, client_updated_at: at(1) },
      { game_id: "changed-after-local-delete", deleted: false, client_updated_at: at(7) },
      { game_id: "old-tombstone", deleted: true, client_updated_at: at(1) },
    ],
    syncedVersions: { "deleted-here": at(1), "changed-after-local-delete": at(1) },
    now: at(30),
  });

  assert.deepEqual(plan.push.sort(), ["edited-after-delete", "local-newer", "local-only"]);
  assert.deepEqual(plan.pull.sort(), ["changed-after-local-delete", "new-elsewhere", "remote-newer"]);
  assert.deepEqual(plan.removeLocal, ["deleted-remotely"]);
  assert.deepEqual(plan.pushDeletes, [{ game_id: "deleted-here", client_updated_at: at(30) }]);
  assert.deepEqual(Object.keys(plan.inSync), ["same"]);
});

test("log in with the emailed code, upload local games and download the cloud's", async (t) => {
  const modules = await loadFrontend(t);
  const local = addGame(modules, "本机对局", "2026-12-10T09:00:00.000Z");
  modules.supabase.rows.set("game-remote", {
    revision: 1, schema_version: 3, user_id: USER_ID,
    game_id: "game-remote",
    deleted: false,
    client_updated_at: "2026-12-09T20:00:00.000Z",
    data: { id: "game-remote", title: "另一台设备的对局", playerCount: 5, players: [] },
  });

  await signIn(modules);

  const state = modules.cloud.getCloudState();
  assert.equal(state.status, "idle", state.error);
  assert.equal(state.accountEmail, "player@example.com");
  assert.ok(state.lastSyncedAt);
  assert.equal(modules.supabase.rows.get(local.id).data.title, "本机对局");
  assert.equal(modules.supabase.rows.get(local.id).client_updated_at, "2026-12-10T09:00:00.000Z");

  const downloaded = modules.state.notes.games.find((game) => game.id === "game-remote");
  assert.equal(downloaded?.title, "另一台设备的对局");
  assert.equal(downloaded.updatedAt, "2026-12-09T20:00:00.000Z");
  assert.equal(modules.cloud.takeCloudDataChange(), true);

  // Both games survive a reload: they are in localStorage, and the session is kept separately.
  const saved = JSON.parse(modules.storage.get(NOTES_KEY));
  assert.deepEqual(saved.games.map((game) => game.id).sort(), [local.id, "game-remote"].sort());
  assert.equal(JSON.parse(modules.storage.get(CLOUD_KEY)).session.user.id, USER_ID);
  const cloudStored = JSON.parse(modules.storage.get(BASE_KEY));
  assert.equal(cloudStored.userId, USER_ID);
  assert.deepEqual(Object.keys(cloudStored.syncedVersions).sort(), [local.id, "game-remote"].sort());

  // Nothing new: a second sync uploads nothing.
  const posts = modules.supabase.calls.filter((call) => call.method === "POST" && call.path === "/rest/v1/rpc/write_notes_game").length;
  await modules.cloud.syncNow();
  assert.equal(
    modules.supabase.calls.filter((call) => call.method === "POST" && call.path === "/rest/v1/rpc/write_notes_game").length,
    posts,
  );
});

test("a game deleted here is deleted in the cloud, and one deleted elsewhere is deleted here", async (t) => {
  const modules = await loadFrontend(t);
  const keep = addGame(modules, "保留", "2026-12-10T09:00:00.000Z");
  const drop = addGame(modules, "删掉", "2026-12-10T09:01:00.000Z");
  modules.state.notes.ui.screen = "home";
  await signIn(modules);

  modules.state.notes.games = modules.state.notes.games.filter((game) => game.id !== drop.id);
  modules.notes.saveNotesState({ immediate: true, touch: false });
  await modules.cloud.syncNow();
  const tombstone = modules.supabase.rows.get(drop.id);
  assert.equal(tombstone.deleted, true);
  assert.equal(tombstone.data.id, drop.id);

  // Another device deletes the other one later.
  modules.supabase.rows.set(keep.id, {
    ...modules.supabase.rows.get(keep.id),
    deleted: true,
    data: null,
    client_updated_at: "2026-12-10T11:00:00.000Z",
  });
  await modules.cloud.syncNow();
  assert.equal(modules.state.notes.games.length, 0);
  assert.equal(modules.state.notes.activeGameId, "");
});

test("the game open on screen is not replaced; it is updated once the user leaves it", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "旧标题", "2026-12-10T09:00:00.000Z");
  modules.state.notes.ui.screen = "home";
  await signIn(modules);

  modules.supabase.rows.set(game.id, {
    ...modules.supabase.rows.get(game.id),
    data: { ...modules.supabase.rows.get(game.id).data, title: "新标题" },
    client_updated_at: "2026-12-10T12:00:00.000Z",
  });
  modules.state.notes.ui.screen = "game";
  await modules.cloud.syncNow();
  assert.equal(modules.state.notes.games[0].title, "旧标题");

  modules.state.notes.ui.screen = "home";
  await modules.cloud.syncNow();
  assert.equal(modules.state.notes.games[0].title, "新标题");
});

test("the email's login link (no code) signs in on /notes and starts a sync", async (t) => {
  const modules = await loadFrontend(t);
  const game = addGame(modules, "链接登录", "2026-12-10T09:00:00.000Z");
  const replaced = [];
  window.history.replaceState = (_state, _title, url) => replaced.push(url);
  window.location.hash = "#access_token=link-access&refresh_token=link-refresh&expires_in=3600&token_type=bearer&type=magiclink";

  const changes = new Promise((resolve) => {
    modules.cloud.onCloudChange(() => {
      if (modules.supabase.rows.has(game.id)) resolve();
    });
  });
  modules.cloud.initCloudSync();
  await changes;

  // The tokens are taken out of the address bar.
  assert.deepEqual(replaced, ["/notes"]);
  const state = modules.cloud.getCloudState();
  assert.equal(state.signedIn, true);
  assert.equal(state.accountEmail, "player@example.com");
  assert.equal(modules.supabase.rows.get(game.id).data.title, "链接登录");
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
  assert.equal(connectSrc, `connect-src 'self' ${new URL(url).origin}`);
});

test("migration retries without losing mixed versions or replaying a later legacy rewrite", async (t) => {
  const legacy = "botc-game-notes-v1";
  const future = { id: "future", schemaVersion: 4, players: [], opaque: { field: [1, 2] } };
  const source = JSON.stringify({ games: [future, { id: "ok", title: "old", players: [] }] });
  const storage = new Map([[legacy, source]]);
  const set = storage.set.bind(storage);
  storage.set = (key, value) => {
    if (key === NOTES_KEY) throw new Error("interrupted");
    return set(key, value);
  };
  const m = await loadFrontend(t, { storage });
  // The copy did not fit: the old notes are shown read-only, nothing is written anywhere.
  assert.equal(m.notes.getNotesSaveProblem(), "migrate-blocked");
  assert.deepEqual(m.state.notes.games.map((g) => g.id), ["ok"]);
  m.state.notes.games[0].title = "not saved";
  m.notes.saveNotesState({ immediate: true });
  assert.equal(storage.has(NOTES_KEY), false);
  assert.equal(storage.get(legacy), source);
  storage.set = set;
  m.state.notes.loaded = false;
  const notes = m.notes.ensureNotesState();
  assert.deepEqual(notes.games.map((g) => g.id), ["ok"]);
  assert.equal(storage.get(NOTES_KEY), source);
  assert.throws(() => m.notes.importNotesBackup({ games: [future] }), /更新/);
  storage.set(legacy, '{"games":[]}');
  notes.games[0].title = "edited";
  m.notes.saveNotesState({ immediate: true });
  assert.equal(m.notes.getNotesSaveProblem(), "legacy-changed");
  const saved = JSON.parse(storage.get(NOTES_KEY));
  assert.deepEqual(saved.games[1], future);
  assert.equal(saved.games[0].title, "edited");
  assert.equal(storage.get(legacy), '{"games":[]}');
  m.supabase.rows.set("future", {
    game_id: "future", schema_version: 3, revision: 1, deleted: false,
    client_updated_at: "2026-01-01T00:00:00Z", data: { players: [] },
  });
  await signIn(m);
  assert.equal(m.supabase.rows.get("future").revision, 1);
  assert.equal(m.supabase.rows.get("ok").data.title, "edited");
  assert.deepEqual(notes.games.map((g) => g.id), ["ok"]);
  const copy = m.notes.importSharedGame({ id: "future", players: [] }, { mode: "replace" });
  assert.notEqual(copy.id, "future");
  assert.deepEqual(JSON.parse(storage.get(NOTES_KEY)).games.find((g) => g.id === "future"), future);
});

test("manifest and detail versions independently protect games while compatible uploads continue", async (t) => {
  const m = await loadFrontend(t);
  const local = addGame(m, "keep", "2026-12-11T00:00:00Z");
  const ok = addGame(m, "upload", "2026-12-11T00:00:00Z");
  const remote = { game_id: local.id, schema_version: 4, revision: 2, deleted: false,
    client_updated_at: "2026-01-01T00:00:00Z", data: { players: [], extra: true } };
  m.supabase.rows.set(local.id, remote);
  m.supabase.rows.set("detail", { ...remote, game_id: "detail", schema_version: 3 });
  global.fetch = (url, init) => {
    if (new URL(url).searchParams.has("game_id")) m.supabase.rows.get("detail").schema_version = 4;
    return m.supabase.fetch(url, init);
  };
  await signIn(m);
  assert.equal(m.cloud.getCloudState().status, "idle");
  assert.equal(m.cloud.getCloudState().skipped, 2);
  assert.match(m.render.renderCloudPanel(), /有 2 局对局由更新版本的应用保存/);
  assert.equal(m.supabase.rows.get(local.id), remote);
  assert.equal(m.supabase.rows.get(ok.id).revision, 1);
  assert.equal(m.state.notes.games.some((g) => g.id === "detail"), false);
  assert.equal(m.supabase.calls.some((c) => c.body?.p_game_id === local.id), false);
});

test("a newer local envelope stays untouched on save and sync", async (t) => {
  const raw = '{"schemaVersion":4,"games":[],"unknown":42}';
  const m = await loadFrontend(t, { storage: new Map([[NOTES_KEY, raw]]) });
  addGame(m, "unsaved", "2026-12-11T00:00:00Z");
  m.notes.saveNotesState({ immediate: true });
  await signIn(m);
  assert.equal(m.storage.get(NOTES_KEY), raw);
  assert.equal(m.supabase.rows.size, 0);
  assert.equal(m.cloud.getCloudState().status, "error");
  assert.match(m.cloud.getCloudState().error, /导出备份/);
});

test("planCloudSync: a game saved in a newer format is left alone on both sides; the rest sync", async (t) => {
  const { merge } = await loadFrontend(t);
  const at = (minute) => `2026-12-10T10:${String(minute).padStart(2, "0")}:00.000Z`;
  const plan = merge.planCloudSync({
    localGames: [
      // (a) older format here but edited later than the cloud's copy
      { id: "newer-format", updatedAt: at(9) },
      { id: "newer-format-tombstone", updatedAt: at(1) },
      { id: "plain-local-newer", updatedAt: at(5) },
      { id: "unversioned", updatedAt: at(1) },
      { id: "blocked-here", updatedAt: at(9) },
    ],
    remoteRows: [
      { game_id: "newer-format", deleted: false, client_updated_at: at(2), schema_version: 4 },
      { game_id: "newer-format-tombstone", deleted: true, client_updated_at: at(4), schema_version: 4 },
      // (b) only in the cloud, and synced here before: not pulled, and not taken as deleted here
      { game_id: "newer-format-remote-only", deleted: false, client_updated_at: at(1), schema_version: 4 },
      { game_id: "newer-format-new", deleted: false, client_updated_at: at(1), schema_version: 4 },
      // (c) ordinary games in the same pass
      { game_id: "plain-local-newer", deleted: false, client_updated_at: at(2), schema_version: 3 },
      { game_id: "plain-remote-only", deleted: false, client_updated_at: at(1), schema_version: 3 },
      // (d) a row with no version information syncs as before
      { game_id: "unversioned", deleted: false, client_updated_at: at(3) },
      { game_id: "not-a-version", deleted: false, client_updated_at: at(1), schema_version: "4" },
      { game_id: "blocked-here", deleted: false, client_updated_at: at(1), schema_version: 3 },
    ],
    syncedVersions: { "newer-format-remote-only": at(1), "newer-format": at(1) },
    now: at(30),
    supportedVersion: 3,
    blockedIds: ["blocked-here"],
  });

  assert.deepEqual(plan.skipped, [
    "blocked-here",
    "newer-format",
    "newer-format-new",
    "newer-format-remote-only",
    "newer-format-tombstone",
    "not-a-version",
  ]);
  assert.deepEqual(plan.push, ["plain-local-newer"]);
  assert.deepEqual(plan.pull.sort(), ["plain-remote-only", "unversioned"]);
  assert.deepEqual(plan.pushDeletes, []);
  assert.deepEqual(plan.removeLocal, []);
  assert.deepEqual(plan.inSync, {});

  // Without supportedVersion (the old behaviour) nothing is skipped.
  const unchecked = merge.planCloudSync({
    localGames: [{ id: "newer-format", updatedAt: at(9) }],
    remoteRows: [{ game_id: "newer-format", deleted: false, client_updated_at: at(2), schema_version: 4 }],
    now: at(30),
  });
  assert.deepEqual(unchecked.push, ["newer-format"]);
  assert.deepEqual(unchecked.skipped, []);
});

test("a newer-format game synced here before and gone locally is not deleted in the cloud, and keeps its base", async (t) => {
  const m = await loadFrontend(t);
  const plain = addGame(m, "plain", "2026-12-11T00:00:00.000Z");
  const future = {
    game_id: "future", schema_version: 4, revision: 3, deleted: false,
    client_updated_at: "2026-12-01T00:00:00.000Z", data: { id: "future", schemaVersion: 4, players: [], extra: 1 },
  };
  await signIn(m);
  // It was synced here once (it is in the base) and is not in the local list now.
  const cloudStored = JSON.parse(m.storage.get(BASE_KEY));
  cloudStored.syncedVersions.future = "2026-12-01T00:00:00.000Z";
  m.storage.set(BASE_KEY, JSON.stringify(cloudStored));
  m.cloud.resetCloudSyncForTests();
  m.supabase.rows.set("future", future);
  await m.cloud.syncNow();

  assert.equal(m.supabase.rows.get("future"), future, "neither overwritten nor turned into a tombstone");
  assert.equal(m.supabase.calls.some((call) => call.body?.p_game_id === "future"), false);
  assert.equal(m.state.notes.games.some((game) => game.id === "future"), false);
  assert.equal(m.supabase.rows.get(plain.id).revision, 1);
  const stored = JSON.parse(m.storage.get(BASE_KEY));
  assert.equal(stored.syncedVersions.future, "2026-12-01T00:00:00.000Z");
  assert.equal(m.cloud.getCloudState().skipped, 1);
});

test("an old page's later changes to the old key are offered for export, never merged, until marked handled", async (t) => {
  const legacy = "botc-game-notes-v1";
  const storage = new Map([[legacy, JSON.stringify({ schemaVersion: 3, games: [{ id: "a", title: "A", players: [] }] })]]);
  const m = await loadFrontend(t, { storage });
  assert.equal(m.notes.getNotesSaveProblem(), "");
  assert.equal(m.notes.getLegacyNotesBackup().games.length, 1);

  // An old tab keeps writing the old key.
  const later = JSON.stringify({ schemaVersion: 3, games: [
    { id: "a", title: "A2", players: [], updatedAt: new Date(Date.now() + 60000).toISOString() },
    { id: "b", title: "B", players: [] },
    { id: "untouched", title: "untouched since the copy", players: [], updatedAt: "2020-01-01T00:00:00.000Z" },
  ] });
  storage.set(legacy, later);
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  assert.equal(m.notes.getNotesSaveProblem(), "legacy-changed");
  assert.deepEqual(m.state.notes.games.map((game) => game.title), ["A"], "not merged by itself");

  const backup = m.notes.getLegacyNotesBackup();
  assert.equal(backup.type, "botc-notes-backup");
  assert.deepEqual(backup.games.map((game) => game.title), ["A2", "B"], "only what the old page changed after the copy");
  m.notes.importNotesBackup(backup);
  assert.equal(m.state.notes.games.length, 3, "the taken id comes in as a new game");

  assert.equal(m.notes.acknowledgeLegacyNotesChange(), true);
  assert.equal(m.notes.getNotesSaveProblem(), "");
  m.notes.saveNotesState({ immediate: true });
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  assert.equal(m.notes.getNotesSaveProblem(), "");
  assert.equal(storage.get(legacy), later, "the old key is only ever read");

  storage.set(legacy, JSON.stringify({ games: [] }));
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  assert.equal(m.notes.getNotesSaveProblem(), "legacy-changed", "a further change warns again");
});

test("a save after another tab saved leaves that tab's notes alone and says why", async (t) => {
  const m = await loadFrontend(t);
  const game = addGame(m, "mine", "2026-12-11T00:00:00.000Z");
  m.notes.saveNotesState({ immediate: true });
  const theirs = JSON.stringify({ schemaVersion: 3, games: [{ id: "theirs", players: [] }] });
  m.storage.set(NOTES_KEY, theirs);
  game.title = "edited";
  m.notes.saveNotesState({ immediate: true });
  assert.equal(m.storage.get(NOTES_KEY), theirs);
  assert.equal(m.notes.getNotesSaveProblem(), "other-tab");
});

test("「已处理」 for the old key keeps the notice about games this version cannot read", async (t) => {
  const legacy = "botc-game-notes-v1";
  const future = { id: "future", schemaVersion: 4, players: [] };
  const storage = new Map([[legacy, JSON.stringify({ schemaVersion: 3, games: [future] })]]);
  const m = await loadFrontend(t, { storage });
  assert.equal(m.notes.getNotesSaveProblem(), "upgrade");
  storage.set(legacy, JSON.stringify({ schemaVersion: 3, games: [] }));
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  assert.equal(m.notes.getNotesSaveProblem(), "legacy-changed");
  assert.equal(m.notes.getLegacyNotesBackup(), null, "nothing to export");
  m.notes.acknowledgeLegacyNotesChange();
  assert.equal(m.notes.getNotesSaveProblem(), "upgrade");
});

test("a failed record of the copy leaves the notes read-only instead of blank", async (t) => {
  const legacy = "botc-game-notes-v1";
  const source = JSON.stringify({ schemaVersion: 3, games: [{ id: "a", title: "A", players: [] }] });
  const storage = new Map([[legacy, source]]);
  const set = storage.set.bind(storage);
  storage.set = (key, value) => {
    if (key === `${NOTES_KEY}-source`) throw new Error("quota");
    return set(key, value);
  };
  const m = await loadFrontend(t, { storage });
  assert.equal(m.notes.getNotesSaveProblem(), "migrate-blocked");
  assert.deepEqual(m.state.notes.games.map((game) => game.title), ["A"]);
  storage.set = set;
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  assert.equal(m.notes.getNotesSaveProblem(), "");
  assert.equal(storage.has(`${NOTES_KEY}-source`), true);
});

test("the sync base is this version's own: an older page's base never turns a cloud game into a tombstone", async (t) => {
  const m = await loadFrontend(t);
  addGame(m, "mine", "2026-12-11T00:00:00.000Z");
  await signIn(m);
  const own = JSON.parse(m.storage.get(BASE_KEY));
  assert.equal(own.userId, USER_ID);

  // An older page (it reads and writes only the old notes key) synced a game it created, and stored its base
  // in the shared key. This page has never seen that game.
  const shared = JSON.parse(m.storage.get(CLOUD_KEY));
  shared.syncedVersions = { "old-page-game": "2026-12-11T01:00:00.000Z" };
  m.storage.set(CLOUD_KEY, JSON.stringify(shared));
  m.supabase.rows.set("old-page-game", {
    game_id: "old-page-game", schema_version: 3, revision: 1, deleted: false,
    client_updated_at: "2026-12-11T01:00:00.000Z", data: { id: "old-page-game", title: "旧页面新建", players: [] },
  });
  m.cloud.resetCloudSyncForTests();
  await m.cloud.syncNow();

  assert.equal(m.supabase.rows.get("old-page-game").deleted, false, "pulled, not deleted");
  assert.equal(m.state.notes.games.some((game) => game.id === "old-page-game"), true);
  assert.deepEqual(JSON.parse(m.storage.get(CLOUD_KEY)).syncedVersions, shared.syncedVersions, "the older page's base is left as it was");
});

test("the first run of this version starts from the base the older page kept", async (t) => {
  const storage = new Map([[CLOUD_KEY, JSON.stringify({ session: null, syncedVersions: { kept: "2026-12-01T00:00:00.000Z" }, lastSyncedAt: "x" })]]);
  const m = await loadFrontend(t, { storage });
  m.cloud.resetCloudSyncForTests();
  assert.equal(m.cloud.getCloudState().lastSyncedAt, "x");
});

test("the cloud list is read in pages", async (t) => {
  const m = await loadFrontend(t);
  for (let index = 0; index < 501; index += 1) {
    const id = `remote-${String(index).padStart(4, "0")}`;
    m.supabase.rows.set(id, {
      game_id: id, schema_version: 3, revision: 1, deleted: true,
      client_updated_at: "2026-12-01T00:00:00.000Z", data: null,
    });
  }
  const local = addGame(m, "本机", "2026-12-11T00:00:00.000Z");
  m.supabase.rows.set(local.id, {
    game_id: local.id, schema_version: 3, revision: 4, deleted: false,
    client_updated_at: "2026-12-10T00:00:00.000Z", data: { id: local.id, players: [] },
  });
  await signIn(m);
  const lists = m.supabase.calls.filter((call) => call.path === "/rest/v1/notes_games" && !call.search.includes("game_id="));
  // Signing in syncs, and signIn syncs once more: each pass reads both pages.
  assert.deepEqual(lists.slice(0, 2).map((call) => new URLSearchParams(call.search).get("offset")), ["0", "500"]);
  assert.equal(m.cloud.getCloudState().status, "idle");
  assert.equal(m.supabase.rows.get(local.id).revision, 5, "updated against the revision it read, not created anew");
});

test("the base inherited from an older page is taken once, and only for games this page has", async (t) => {
  const legacy = "botc-game-notes-v1";
  const A = "2026-12-01T00:00:00.000Z";
  const session = {
    access_token: "access-90", refresh_token: "refresh-90",
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: USER_ID, email: "player@example.com" },
  };
  const row = (id, at) => ({
    game_id: id, schema_version: 3, revision: 1, deleted: false, client_updated_at: at,
    data: { id, title: id, players: [] },
  });
  const storage = new Map([
    [legacy, JSON.stringify({ schemaVersion: 3, games: [{ id: "a", title: "a", players: [], updatedAt: A }] })],
    [CLOUD_KEY, JSON.stringify({ session, syncedVersions: { a: A, "deleted-before": A }, lastSyncedAt: A })],
  ]);
  const m = await loadFrontend(t, { storage });
  m.supabase.rows.set("a", row("a", A));

  // The first sync fails: the inherited base is stored anyway.
  m.supabase.control.failRest = true;
  await m.cloud.syncNow();
  assert.deepEqual(JSON.parse(storage.get(BASE_KEY)).syncedVersions, { a: A });

  // The older page, still open, creates x and syncs it (its base, in the shared key, now has x).
  const X = new Date().toISOString();
  m.supabase.rows.set("x", row("x", X));
  const shared = JSON.parse(storage.get(CLOUD_KEY));
  shared.syncedVersions = { a: A, x: X };
  storage.set(CLOUD_KEY, JSON.stringify(shared));

  // This page reloads and syncs: x is new to it, so it is pulled, never taken as deleted here.
  m.supabase.control.failRest = false;
  m.cloud.resetCloudSyncForTests();
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  await m.cloud.syncNow();
  assert.equal(m.supabase.rows.get("x").deleted, false);
  assert.equal(m.state.notes.games.some((game) => game.id === "x"), true);
});

test("「导出旧版数据」 leaves out what the old page only pulled from this one", async (t) => {
  const legacy = "botc-game-notes-v1";
  const storage = new Map([[legacy, JSON.stringify({ schemaVersion: 3, games: [{ id: "a", title: "a", players: [], updatedAt: "2026-12-01T00:00:00.000Z" }] })]]);
  const m = await loadFrontend(t, { storage });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const game = m.state.notes.games[0];
  game.title = "edited here";
  game.updatedAt = new Date().toISOString();
  m.notes.saveNotesState({ immediate: true, touch: false });
  // The old page syncs and pulls that same version into the old key, and also creates a game of its own.
  const own = { id: "old-only", title: "old page", players: [], updatedAt: new Date(Date.now() + 1000).toISOString() };
  storage.set(legacy, JSON.stringify({ schemaVersion: 3, games: [{ ...game }, own] }));
  m.state.notes.loaded = false;
  m.notes.ensureNotesState();
  assert.equal(m.notes.getNotesSaveProblem(), "legacy-changed");
  assert.deepEqual(m.notes.getLegacyNotesBackup().games.map((item) => item.id), ["old-only"]);
});

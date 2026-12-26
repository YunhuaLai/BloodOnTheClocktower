// 删除账号：申请、冷静期、撤销，到期以后设备怎么知道，以及账号留在本机的对局搬走或删掉。数据库那一半见 scripts/check-account-deletion.mjs。
const test = require("node:test");
const assert = require("node:assert/strict");
const { clone, createDevice, KEY: GUEST_KEY, largeGames, oldRecord } = require("./fixtures/notes-device.js");

const AUTH_KEY = "botc-notes-cloud-session-v3";
const LIST_KEY = "botc-notes-deleted-accounts";
const PENDING_KEY = "botc-game-notes-v3:pending";
const USER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const spaceKey = (id) => `botc-game-notes-v3:account:${id}`;
const COUNTS = { games: 2, shares: 0, friends: 0, teams: 0, crews: 0 };
const DUE = new Date(new Date().getFullYear() + 1, 0, 10, 4, 10).toISOString();
const DAY = `${new Date().getFullYear() + 1} 年 1 月 10 日`;

/** 云端：对局表、删除账号的几个函数和登录续期。accounts 是还在的账号；respond(call) 可以抢先回答，返回 undefined 就照常。 */
function createCloud(t, accounts = [USER, OTHER]) {
  const cloud = { accounts: new Set(accounts), rows: new Map(), calls: [], counts: COUNTS, due: new Map(), respond: () => undefined };
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  cloud.reply = reply;
  const previous = global.fetch;
  t.after(() => { global.fetch = previous; });
  global.fetch = async (url, { method = "GET", body, headers }) => {
    const { pathname, searchParams } = new URL(url);
    const call = { method, path: pathname, body: body ? JSON.parse(body) : undefined, user: headers.Authorization?.replace("Bearer access-", "") };
    cloud.calls.push(call);
    const answer = await cloud.respond(call);
    if (answer) return answer;
    const exists = cloud.accounts.has(call.user);
    if (pathname.endsWith("/account_gone")) return reply(200, !cloud.accounts.has(call.body.account));
    if (pathname.endsWith("/account_deletion")) {
      if (!exists) return reply(200, { gone: true });
      if (call.body.op === "request" && !cloud.due.has(call.user)) cloud.due.set(call.user, DUE);
      if (call.body.op === "cancel") cloud.due.delete(call.user);
      return reply(200, { ...cloud.counts, due: cloud.due.get(call.user) ?? null, until: DUE });
    }
    if (pathname.endsWith("/account_leaving")) return reply(200, cloud.due.has(call.user) ? { me: cloud.due.get(call.user) } : {});
    if (pathname === "/auth/v1/token") return reply(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    if (pathname.endsWith("/write_notes_game")) {
      if (!exists) return reply(409, { code: "23503", message: "violates foreign key constraint" });
      const { p_game_id: id, p_data: data, p_expected_revision: expected } = call.body;
      cloud.rows.set(call.user + id, { user: call.user, game_id: id, revision: (expected ?? 0) + 1, schema_version: 9, deleted: false,
        client_updated_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z", data });
      return reply(200, (expected ?? 0) + 1);
    }
    if (pathname === "/rest/v1/notes_games") {
      const [after, wanted] = [searchParams.get("order") ? searchParams.get("game_id")?.slice(3) || "" : null, searchParams.get("game_id")];
      return reply(200, [...cloud.rows.values()].filter((row) => row.user === call.user && (after === null ? wanted.includes(row.game_id) : row.game_id > after))
        .sort((a, b) => (a.game_id < b.game_id ? -1 : 1)));
    }
    return reply(204);
  };
  cloud.asked = (op) => cloud.calls.filter(({ path, body }) => path.endsWith("/account_deletion") && body.op === op).length;
  /** 到期清理过了。 */
  cloud.purge = (id = USER) => {
    cloud.accounts.delete(id);
    for (const [key, row] of cloud.rows) if (row.user === id) cloud.rows.delete(key);
  };
  return cloud;
}

const session = (id, expires = Math.floor(Date.now() / 1000) + 3600) => JSON.stringify({ session: {
  access_token: "access-" + id, refresh_token: "refresh-" + id, expires_at: expires, user: { id, email: "player@example.com" } } });

/** 打开一个页面，带上云同步的模块。 */
async function openPage(device) {
  const page = await device.open();
  window.navigator = { onLine: true };
  page.cloud = await page.load("notes/notes-cloud.js");
  page.render = await page.load("notes/notes-cloud-render.js");
  page.spaces = await page.load("notes/notes-spaces.js");
  page.card = () => page.render.renderCloudPanel();
  // 请求和 IndexedDB 要等，页面自己的定时器也要走。
  page.run = async (promise) => {
    let over = false;
    promise.then(() => { over = true; }, () => { over = true; });
    for (let round = 0; !over; round += 1) {
      assert.ok(round < 200, "the page waits for something that never comes");
      await device.settle(50);
    }
    return promise;
  };
  page.request = async () => {
    await page.run(page.cloud.openAccountDeletion());
    page.cloud.setCloudDraft("agree", true);
    await page.run(page.cloud.requestAccountDeletion());
  };
  return page;
}

/** 账号到期删掉了，这台设备的登录跟着失效，同步时发现。 */
async function expire(device, cloud, page) {
  cloud.purge();
  device.write(AUTH_KEY, session(USER, 1));
  await page.run(page.cloud.syncNow());
  assert.equal(page.cloud.getCloudState().signedIn, false);
}

/** 一台登录着、已经同步好两局的设备。 */
async function signedInDevice(t, { guest = [] } = {}) {
  const device = createDevice(t);
  const cloud = createCloud(t);
  const games = await largeGames(device, 2 + guest.length);
  device.storage.clear();
  if (guest.length) device.write(GUEST_KEY, oldRecord(games.slice(2).map((game, index) => ({ ...game, ...guest[index] }))));
  device.write(spaceKey(USER), oldRecord(games.slice(0, 2), { imports: { guest: "declined" } }));
  device.write(AUTH_KEY, session(USER));
  const page = await openPage(device);
  await page.run(page.cloud.syncNow());
  assert.equal(cloud.rows.size, 2);
  await device.settle(6000); // 不在玩的那局搬进 IndexedDB
  assert.ok(device.cold.bodies().some((key) => key.startsWith(spaceKey(USER))));
  return { device, cloud, page };
}

/** 这台设备上名字里还带着这个账号的一切。 */
const traces = (device, id = USER) => [...device.storage.keys(), ...device.cold.bodies(), ...device.cold.backups().map(({ key }) => key[0])]
  .filter((key) => key.includes(id));
const digests = (page) => page.games().map((game) => page.digest(page.notes.normalizeGame(game, 0))).sort();

test("nothing is requested before the box is ticked, and the card says when, who sees it and what goes", async (t) => {
  const { cloud, page } = await signedInDevice(t);
  assert.match(page.card(), /data-notes-action="account-delete-open"/);
  cloud.counts = { games: 7, shares: 3, friends: 4, teams: 2, crews: 1 };
  await page.run(page.cloud.openAccountDeletion());
  const card = page.card();
  for (const words of [`保留到 <strong>${DAY}</strong>`, "随时可以在这里撤销", "会看到你的账号哪天删除", "7 局对局、3 个分享链接", "4 位好友", "2 个小队", "1 支车队", "先备份全部"]) {
    assert.ok(card.includes(words), words);
  }

  await page.run(page.cloud.requestAccountDeletion());
  assert.match(page.card(), /请先勾选/);
  assert.equal(cloud.asked("request"), 0);
  page.cloud.setCloudDraft("agree", true);
  assert.match(page.card(), /data-cloud-field="agree" checked/);
  page.cloud.closeAccountDeletion();
  assert.equal(page.cloud.getCloudState().deletion, null);

  // 数到零的不提，也不会记得上次勾过。
  cloud.counts = COUNTS;
  await page.run(page.cloud.openAccountDeletion());
  assert.doesNotMatch(page.card().split("data-account-deletion")[1], /你发起的|支车队|分享链接|位好友|agree" checked/);
});

test("while it is pending everything goes on, every device shows the day, and it can be called off", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  await page.request();
  let state = page.cloud.getCloudState();
  assert.deepEqual([state.signedIn, state.deletion, state.leavingAt, state.leftover], [true, null, DUE, 0]);
  assert.ok(page.card().includes(`账号将在 ${DAY}删除`));
  assert.match(page.card(), /account-delete-cancel/);
  assert.doesNotMatch(page.card(), /account-delete-open/);
  assert.ok(page.render.renderCloudSummary().includes(`账号将在 ${DAY}删除`), "on the notes page too");
  page.games()[0].title = "冷静期里改的";
  page.save();
  await page.run(page.cloud.syncNow());
  assert.ok([...cloud.rows.values()].some(({ data }) => data.title === "冷静期里改的"));

  // 别的设备（这里是重新打开的页面）同步一次就看得到，也能在那里撤销。
  const other = await openPage(device);
  assert.equal(other.cloud.getCloudState().leavingAt, "");
  await other.run(other.cloud.syncNow());
  await device.settle();
  assert.equal(other.cloud.getCloudState().leavingAt, DUE);
  await other.run(other.cloud.cancelAccountDeletion());
  state = other.cloud.getCloudState();
  assert.deepEqual([state.leavingAt, state.restoring, state.message], ["", false, { tone: "info", text: "已撤销，账号会一直保留。" }]);
  assert.match(other.card(), /account-delete-open/);
  assert.equal(cloud.due.size, 0);
  assert.equal(other.games().length, 2);
});

test("asking who is leaving: once in a while with the syncs, never when the database does not know it", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  const asked = () => cloud.calls.filter(({ path }) => path.endsWith("/account_leaving")).length;
  await device.settle();
  assert.equal(asked(), 1);
  await page.run(page.cloud.syncNow());
  assert.equal(asked(), 1, "asked a moment ago");
  await device.settle(11 * 60 * 1000);
  await page.run(page.cloud.syncNow());
  await device.settle();
  assert.equal(asked(), 2);
  cloud.respond = ({ path }) => (path.endsWith("/account_leaving") ? cloud.reply(404, { code: "PGRST202", message: "Could not find the function" }) : undefined);
  assert.deepEqual(await page.run(page.cloud.loadLeaving({ fresh: true })), {});
  assert.deepEqual(await page.run(page.cloud.loadLeaving({ fresh: true })), {});
  assert.equal(asked(), 3);
});

test("an answer from before the request does not hide it", async (t) => {
  const { cloud, page } = await signedInDevice(t);
  let answer;
  cloud.respond = ({ path }) => (path.endsWith("/account_leaving") ? new Promise((resolve) => { answer = () => resolve(cloud.reply(200, {})); }) : undefined);
  const early = page.cloud.loadLeaving({ fresh: true });
  await page.request();
  answer();
  await page.run(early);
  assert.equal(page.cloud.getCloudState().leavingAt, DUE);
});

test("once the account is gone the games wait on this device, and move to the guest space whole", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  const before = digests(page);
  device.write(`${spaceKey(USER)}:roster-v1`, JSON.stringify([{ name: "常客", group: "", script: "" }]));
  device.write(`player-profile:v1:${USER}`, JSON.stringify({ name: "阿钟", bio: "" }));
  device.write(`player-profile:v1:${USER}:club`, JSON.stringify({ days: ["2026-12-01"], book: {} }));
  device.write(`notes-room:${USER}:game`, "code");
  await expire(device, cloud, page);

  let state = page.cloud.getCloudState();
  assert.deepEqual([state.signedIn, state.leftover, state.message.tone], [false, 2, "info"]);
  assert.match(state.message.text, /这个账号已经删除/);
  assert.equal(page.notes.getNotesSpaceId(), "");
  assert.equal(page.games().length, 0);
  assert.match(page.card(), /那个账号的 2 局对局/);

  // 刷新以后还在问。
  const reopened = await openPage(device);
  assert.equal(reopened.cloud.getCloudState().leftover, 2);
  await reopened.run(reopened.cloud.settleLeftoverGames(true));
  state = reopened.cloud.getCloudState();
  assert.deepEqual([state.leftover, state.message.text], [0, "已把 2 局对局搬到游客空间。"]);
  assert.deepEqual(digests(reopened), before);
  assert.deepEqual(traces(device), []);
  assert.equal(device.storage.has(LIST_KEY), false);
  assert.equal(JSON.parse(device.storage.get(`${GUEST_KEY}:roster-v1`))[0].name, "常客");
  assert.equal(JSON.parse(device.storage.get("player-profile:v1:guest")).name, "阿钟");
  assert.deepEqual(JSON.parse(device.storage.get("player-profile:v1:guest:club")).days, ["2026-12-01"]);

  const last = await openPage(device);
  assert.deepEqual(digests(last), before, "and they are on disk");
});

test("deleting them here too leaves nothing of the account, and everything of the others", async (t) => {
  const { device, cloud, page } = await signedInDevice(t, { guest: [{ id: "guest-game", title: "游客的一局" }] });
  device.write(`player-profile:v1:${USER}`, JSON.stringify({ name: "阿钟", bio: "" }));
  device.write(`${spaceKey(OTHER)}:roster-v1`, "[]");
  await expire(device, cloud, page);
  const guest = digests(page);
  assert.equal(guest.length, 1);
  await device.settle(6000);
  assert.ok(traces(device).length > 3);
  await page.run(page.cloud.settleLeftoverGames(false));
  assert.deepEqual(traces(device), []);
  assert.equal(page.cloud.getCloudState().leftover, 0);
  assert.deepEqual(traces(device, OTHER), [`${spaceKey(OTHER)}:roster-v1`]);
  assert.deepEqual(digests(await openPage(device)), guest);
});

test("a request or a cancellation that fails says so, and can be repeated", async (t) => {
  const { cloud, page } = await signedInDevice(t);
  const fail = (op, how) => { cloud.respond = ({ path, body }) => (path.endsWith("/account_deletion") && body.op === op ? how() : undefined); };
  const refuse = () => cloud.reply(500, { message: "deadlock detected" });
  const lose = () => { throw new TypeError("Failed to fetch"); };
  fail("request", refuse);
  await page.request();
  const { deletion, leavingAt } = page.cloud.getCloudState();
  assert.deepEqual([deletion.busy, deletion.agreed, leavingAt], ["", true, ""]);
  assert.match(page.card(), /没有申请成功/);
  fail("request", lose);
  await page.run(page.cloud.requestAccountDeletion());
  assert.match(page.card(), /不确定有没有申请上/);
  cloud.respond = () => undefined;
  await page.run(page.cloud.requestAccountDeletion());
  assert.equal(page.cloud.getCloudState().leavingAt, DUE);

  for (const [how, words] of [[refuse, /没有撤销成功/], [lose, /还没有确认撤销/]]) {
    fail("cancel", how);
    await page.run(page.cloud.cancelAccountDeletion());
    const state = page.cloud.getCloudState();
    assert.deepEqual([state.leavingAt, state.restoring, state.message.tone], [DUE, false, "error"]);
    assert.match(state.message.text, words);
  }
});

test("requested on another device: opening the confirmation shows the day instead", async (t) => {
  const { cloud, page } = await signedInDevice(t);
  cloud.due.set(USER, DUE);
  await page.run(page.cloud.openAccountDeletion());
  const { deletion, leavingAt } = page.cloud.getCloudState();
  assert.deepEqual([deletion, leavingAt], [null, DUE]);
});

test("too late to call it off: the login still works for a while, but the account is gone", async (t) => {
  const { cloud, page } = await signedInDevice(t);
  await page.request();
  cloud.purge();
  await page.run(page.cloud.cancelAccountDeletion());
  const { signedIn, leftover, message } = page.cloud.getCloudState();
  assert.deepEqual([signedIn, leftover], [false, 2]);
  assert.match(message.text, /这个账号已经删除/);
});

test("a database without the function: said before anything can be ticked", async (t) => {
  const { cloud, page } = await signedInDevice(t);
  cloud.respond = ({ path }) => (path.includes("/rpc/account_") ? cloud.reply(404, { code: "PGRST202", message: "Could not find the function" }) : undefined);
  await page.run(page.cloud.openAccountDeletion());
  const { deletion, message, signedIn } = page.cloud.getCloudState();
  assert.deepEqual([deletion, signedIn], [null, true]);
  assert.match(message.text, /还没有开放删除账号/);
});

test("what was changed after the last sync is kept when the account turns out to be gone", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  page.games()[0].title = "还没同步的改动";
  page.save();
  await expire(device, cloud, page);
  await page.run(page.cloud.settleLeftoverGames(true));
  assert.ok(page.games().some(({ title }) => title === "还没同步的改动"));
});

test("another device finds out when its login is refused, and when its synced games are all gone", async (t) => {
  for (const expired of [true, false]) {
    const { device, cloud, page } = await signedInDevice(t);
    cloud.purge();
    if (expired) device.write(AUTH_KEY, session(USER, 1));
    await page.run(page.cloud.syncNow());
    const { signedIn, leftover, message } = page.cloud.getCloudState();
    assert.deepEqual([signedIn, leftover], [false, 2], `expired: ${expired}`);
    assert.match(message.text, /这个账号已经删除/);
  }
});

test("a login that merely expired is no deletion, whether or not the cloud can tell", async (t) => {
  for (const known of [true, false]) {
    const { device, cloud, page } = await signedInDevice(t);
    if (!known) cloud.respond = ({ path }) => (path.endsWith("/account_gone") ? cloud.reply(404, { code: "PGRST202" }) : undefined);
    device.write(AUTH_KEY, session(USER, 1));
    await page.run(page.cloud.syncNow());
    const { signedIn, leftover, message } = page.cloud.getCloudState();
    assert.deepEqual([signedIn, leftover], [false, 0]);
    assert.match(message.text, /登录已过期/);
    assert.equal(device.storage.has(LIST_KEY), false);
  }
});

test("a device that had signed out before the day still finds out, and asks no more than once a day", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  const before = digests(page);
  await page.request();
  await page.run(page.cloud.signOut());
  const visit = async () => {
    const next = await openPage(device);
    next.cloud.initCloudSync();
    await device.settle();
    return next;
  };
  const asked = () => cloud.calls.filter(({ path }) => path.endsWith("/account_gone")).length;
  cloud.calls.length = 0;
  for (let round = 0; round < 2; round += 1) assert.equal((await visit()).cloud.getCloudState().leftover, 0);
  assert.equal(asked(), 1, "still there");
  cloud.purge();
  await device.settle(25 * 60 * 60 * 1000);
  // 连不上的时候不算问过。
  cloud.respond = () => { throw new TypeError("Failed to fetch"); };
  assert.equal((await visit()).cloud.getCloudState().leftover, 0);
  cloud.respond = () => undefined;
  // 同一个邮箱重新登录是另一个账号，也一样找得到。
  device.write(AUTH_KEY, session(OTHER));
  const back = await visit();
  assert.equal(back.cloud.getCloudState().leftover, 2);
  assert.match(back.card(), /leftover-keep/);
  await back.run(back.cloud.settleLeftoverGames(true));
  assert.deepEqual(digests(back), before);
  assert.deepEqual(traces(device), []);
});

test("a login refused while the cloud could not tell: found out on the next visit", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  cloud.respond = ({ path }) => { if (path.endsWith("/account_gone")) throw new TypeError("Failed to fetch"); };
  await expire(device, cloud, page);
  assert.equal(page.cloud.getCloudState().leftover, 0);
  cloud.respond = () => undefined;
  const next = await openPage(device);
  next.cloud.initCloudSync();
  await device.settle();
  assert.equal(next.cloud.getCloudState().leftover, 2);
});

test("a database without the function is not asked on every visit", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  await page.run(page.cloud.signOut());
  cloud.calls.length = 0;
  cloud.respond = ({ path }) => (path.endsWith("/account_gone") ? cloud.reply(404, { code: "PGRST202" }) : undefined);
  for (let round = 0; round < 3; round += 1) {
    (await openPage(device)).cloud.initCloudSync();
    await device.settle();
  }
  assert.equal(cloud.calls.filter(({ path }) => path.endsWith("/account_gone")).length, 1);
});

test("both versions of an unsettled conflict are moved, once", async (t) => {
  const device = createDevice(t);
  createCloud(t, []);
  const [game] = await largeGames(device, 1);
  device.storage.clear();
  const conflicts = { [game.id]: { kind: "edit", local: game, remote: { ...game, title: "云端那一版" }, revision: 2, detectedAt: "2026-12-20T00:00:00Z" } };
  device.write(spaceKey(USER), oldRecord([game, { ...game, id: "newer", schemaVersion: 99 }], { sync: { bases: {}, conflicts } }));
  device.write(LIST_KEY, JSON.stringify([USER]));
  const page = await openPage(device);
  for (let round = 0; round < 2; round += 1) {
    await page.run(page.cloud.settleLeftoverGames(true));
    assert.deepEqual(page.games().map(({ title }) => title).sort(), [game.title, "云端那一版（冲突副本）"].sort());
  }
});

test("the cloud's version of a game that was deleted here counts as something left", async (t) => {
  const device = createDevice(t);
  createCloud(t, []);
  const [game] = await largeGames(device, 1);
  device.storage.clear();
  const conflicts = { [game.id]: { kind: "edit", local: null, remote: { ...game, title: "云端那一版" }, revision: 2, detectedAt: "2026-12-20T00:00:00Z" } };
  device.write(spaceKey(USER), oldRecord([], { sync: { bases: {}, conflicts } }));
  const page = await openPage(device);
  page.cloud.initCloudSync();
  await device.settle();
  assert.equal(page.cloud.getCloudState().leftover, 1);
  await page.run(page.cloud.settleLeftoverGames(true));
  assert.deepEqual(page.games().map(({ title }) => title), ["云端那一版（冲突副本）"]);
  assert.deepEqual(traces(device), []);
});

test("an account listed by mistake is off the list once it syncs", async (t) => {
  const { device, page } = await signedInDevice(t);
  device.write(LIST_KEY, JSON.stringify([USER, OTHER]));
  await page.run(page.cloud.syncNow());
  assert.deepEqual(JSON.parse(device.storage.get(LIST_KEY)), [OTHER]);
  assert.equal(page.games().length, 2);
});

test("an account without games here asks nothing and is cleared, an interrupted clearing goes on next time", async (t) => {
  const device = createDevice(t);
  const cloud = createCloud(t);
  device.write(AUTH_KEY, session(USER));
  device.write(`player-profile:v1:${USER}`, "{}");
  const page = await openPage(device);
  await expire(device, cloud, page);
  await device.settle();
  assert.doesNotMatch(page.card(), /已删除账号的对局/);
  assert.deepEqual(traces(device), []);
  assert.equal(device.storage.has(LIST_KEY), false);

  device.write(LIST_KEY, JSON.stringify([USER]));
  device.write(`player-profile:v1:${USER}`, "{}");
  (await openPage(device)).cloud.initCloudSync();
  await device.settle();
  assert.deepEqual(traces(device), []);
  assert.equal(device.storage.has(LIST_KEY), false);
});

test("games that do not fit stay where they are and can be moved later", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  const before = digests(page);
  await expire(device, cloud, page);
  await device.settle(6000);
  const stored = clone(traces(device));
  device.failKeys = (key) => key === GUEST_KEY || key.startsWith(`${GUEST_KEY}:`);
  await page.run(page.cloud.settleLeftoverGames(true));
  const { leftover, message, settling } = page.cloud.getCloudState();
  assert.deepEqual([leftover, message.tone, settling], [2, "error", false]);
  assert.deepEqual(traces(device).sort(), stored.sort());
  device.failKeys = null;
  await page.run(page.cloud.settleLeftoverGames(true));
  assert.deepEqual(digests(page), before);
  assert.deepEqual(traces(device), []);
});

test("a game saved by a newer version is kept, the others move once", async (t) => {
  const device = createDevice(t);
  createCloud(t, []);
  const [game] = await largeGames(device, 1);
  device.storage.clear();
  device.write(spaceKey(USER), oldRecord([game, { ...game, id: "newer", schemaVersion: 99 }]));
  device.write(LIST_KEY, JSON.stringify([USER]));
  const page = await openPage(device);
  for (let round = 0; round < 2; round += 1) {
    await page.run(page.cloud.settleLeftoverGames(true));
    assert.equal(page.games().length, 1);
    assert.match(page.cloud.getCloudState().message.text, /有 1 局读不出来，先留着/);
    assert.ok(device.storage.has(spaceKey(USER)));
  }
});

test("moved into the account that is signed in now, they are uploaded; games already here are not doubled", async (t) => {
  const { device, cloud, page } = await signedInDevice(t);
  const before = digests(page);
  const same = clone(page.games()[0]);
  await expire(device, cloud, page);
  device.write(spaceKey(OTHER), oldRecord([same], { imports: { guest: "declined" } }));
  device.write(AUTH_KEY, session(OTHER));
  const next = await openPage(device);
  assert.match(next.card(), /搬到当前账号并同步/);
  await next.run(next.cloud.settleLeftoverGames(true));
  await next.run(next.cloud.syncNow());
  assert.deepEqual(digests(next), before);
  assert.deepEqual([...cloud.rows.values()].map(({ user }) => user), [OTHER, OTHER]);
  assert.deepEqual(traces(device), []);
});

test("the old notes the account had claimed go the same way as its games", async (t) => {
  for (const keep of [true, false]) {
    const device = createDevice(t);
    createCloud(t, []);
    const [game] = await largeGames(device, 1);
    device.storage.clear();
    device.write("botc-game-notes-v2", oldRecord([game]));
    device.write(AUTH_KEY, session(USER));
    let page = await openPage(device);
    page.cloud.claimUnownedGames();
    assert.equal(JSON.parse(device.storage.get(PENDING_KEY)).owner, USER);
    device.write(AUTH_KEY, JSON.stringify({ session: null }));
    device.write(LIST_KEY, JSON.stringify([USER]));
    page = await openPage(device);
    await page.run(page.cloud.settleLeftoverGames(keep));
    const { unclaimed, legacyCleanup } = page.cloud.getCloudState();
    assert.deepEqual([page.games().length, unclaimed, legacyCleanup?.ready], keep ? [1, 0, true] : [0, 0, undefined]);
    assert.equal(device.storage.has("botc-game-notes-v2"), keep);
  }
});

// 删除账号（supabase/migrations/20261230000000_account_deletion.sql）：只能申请删自己的，冷静期里什么也不少、随时能撤销，只有好友、
// 队友和同房间的人看得到；到期后云端一行不剩，别人的东西还在，删掉的账号写不回来，以后新加的表也会级联，和 docs/login.md 里的回滚
// 语句。只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-account-deletion.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const FILE = "20261230000000_account_deletion.sql";
const migration = fs.readFileSync("supabase/migrations/" + FILE, "utf8");
const user = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [LEAVER, FRIEND, HOST, WAITING, OTHER] = [1, 2, 3, 4, 5];
const NOTHING = { games: 0, shares: 0, friends: 0, teams: 0, crews: 0 };
const DAY = 24 * 60 * 60 * 1000;

const admin = async (sql, args) => { await db.exec("reset role"); return (await db.query(sql, args)).rows; };
/** 以某个账号（0 是没登录）调用一个公开函数。 */
async function as(n, name, args = [], { guest = false } = {}) {
  await db.exec(`reset role; set request.jwt.claims='${n ? JSON.stringify({ sub: user(n), is_anonymous: guest }) : ""}'; set role ${n ? "authenticated" : "anon"}`);
  const marks = args.map((_, index) => "$" + (index + 1)).join(",");
  return (await db.query(`select public.${name}(${marks}) as answer`, args)).rows[0].answer;
}
/** 定时任务做的事：没有登录身份。 */
const purge = async () => { await db.exec("reset role; set request.jwt.claims=''"); return (await db.query("select public.purge_deleted_accounts() as n")).rows[0].n; };
/** 五个账号各自看到身边谁要走。 */
const around = async () => { const seen = []; for (const n of [1, 2, 3, 4, 5]) seen.push(await as(n, "account_leaving", [null])); return seen; };
const lobby = (n, op, target = null, payload = {}) => as(n, "team_lobby", [op, target, JSON.stringify(payload)]);
const board = { players: [1, 2, 3, 4, 5].map((seat) => ({ seat, name: "玩家" + seat, dead: false, vote: true })), day: false, number: 1, highest: 0, threshold: 3, end: 0, left: 0 };
const activity = { nickname: "发起人", kind: "organizer", mode: "线下", title: "周末局", area: "市中心", details: "某街 1 号", starts: "2099-01-01", ends: "2099-01-02", minimum: 1, goal: 1, capacity: 1 };

/** 每张表里提到这个账号的行数，一行都没有的不列。账号写在哪一列、哪段 JSON 里都算。 */
async function tracesOf(n) {
  const tables = await admin(`select format('%I.%I', schemaname, tablename) as name from pg_tables
    where schemaname in ('auth', 'public', 'player_private', 'team_private', 'room_private') order by 1`);
  assert.ok(tables.length > 20, "all the migrations are in");
  const found = {};
  for (const { name } of tables) {
    const [{ rows }] = await admin(`select count(*)::int as rows from ${name} t where t::text like $1`, [`%${user(n)}%`]);
    if (rows) found[name] = rows;
  }
  return found;
}

const saveGame = (n, id) => as(n, "write_notes_game", [user(n), id, 9, null, false, JSON.stringify({ id, schemaVersion: 9, players: [] }), new Date().toISOString()]);

/** 五个账号，LEAVER 在每一种表里都有东西。 */
async function fill() {
  await admin("insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 5) i");
  for (const n of [LEAVER, FRIEND]) {
    await saveGame(n, "game-a");
    await as(n, "create_notes_share", [JSON.stringify({ type: "botc-game-backup", schemaVersion: 9, game: { id: "game-a", players: [] } })]);
    await as(n, "notes_profiles_sync", [0, JSON.stringify([{ name: "常客" }])]);
    await as(n, "player_social", ["save", null, "昵称" + n, "签名"]);
  }
  const { profile } = await as(FRIEND, "player_social", ["load", null, null, null]);
  await as(LEAVER, "player_social", ["send", profile.code, null, null]);
  const { links } = await as(FRIEND, "player_social", ["load", null, null, null]);
  await as(FRIEND, "player_social", ["accept", links[0].id, null, null]);
  // 申请了好友、还没通过的，不算好友。
  await as(OTHER, "player_social", ["save", null, "陌生人", ""]);
  const { profile: { code } } = await as(LEAVER, "player_social", ["load", null, null, null]);
  await as(OTHER, "player_social", ["send", code, null, null]);

  // 自己发起的小队和车队，里面有别人；别人的小队，自己占着唯一的名额，后面有人候补。
  const own = (await lobby(LEAVER, "create", null, activity)).id;
  await lobby(FRIEND, "join", own, { nickname: "朋友", kind: "player" });
  await lobby(LEAVER, "new_crew", own, { title: "周五车队" });
  const joined = (await lobby(HOST, "create", null, activity)).id;
  await lobby(LEAVER, "join", joined, { nickname: "要走的人", kind: "player" });
  await lobby(WAITING, "join", joined, { nickname: "候补", kind: "wait" });

  // 主持着一间房，又坐在别人的房间里。
  const hosted = await as(LEAVER, "notes_room", ["create", null, JSON.stringify(board), null, null]);
  await as(FRIEND, "notes_room", ["claim", hosted, null, 1, null]);
  const visited = await as(HOST, "notes_room", ["create", null, JSON.stringify(board), null, null]);
  await as(LEAVER, "notes_room", ["claim", visited, null, 2, null]);
  await as(LEAVER, "notes_room", ["save", visited, null, null, "私人笔记"]);
  return { own, joined, hosted, visited };
}

try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    create schema realtime;
    create table realtime.signals(body jsonb, event text, topic text, private boolean);
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ insert into realtime.signals values($1,$2,$3,$4) $$;`);
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (file !== FILE) await db.exec(fs.readFileSync("supabase/migrations/" + file, "utf8"));
  }

  // 有表会挡住删除：迁移整份放弃，说出是哪张表。
  await db.exec("create table public.forgotten(owner uuid references auth.users)");
  await assert.rejects(db.exec(migration), /forgotten/);
  await db.exec("rollback; drop table public.forgotten");
  assert.equal((await admin("select to_regclass('player_private.deletions') as name"))[0].name, null);
  // 执行的角色看不全 auth.users：还在的账号会被当成删掉了，也整份放弃。
  await db.exec(`create role plain; grant usage on schema auth to plain; grant select, delete on auth.users to plain;
    alter table auth.users enable row level security; set role plain`);
  await assert.rejects(db.exec(migration), /行级安全/);
  await db.exec("rollback; reset role; alter table auth.users disable row level security; revoke all on auth.users from plain; revoke all on schema auth from plain; drop role plain");
  // 最早那份没有冷静期、调用就删的函数，执行过的话会被去掉。
  await db.exec("create function public.account_deletion(confirmed boolean default false) returns jsonb language sql as 'select null::jsonb'");
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual(await admin("select oidvectortypes(proargtypes) as args from pg_proc where proname = 'account_deletion'"), [{ args: "text" }]);
  // 每一张引用账号的表都跟着删；set null 会留下没有主人的行。
  assert.deepEqual(await admin(`select c.conrelid::regclass::text as name from pg_constraint c
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and c.confdeltype <> 'c'`), []);

  const { own, joined, hosted, visited } = await fill();

  // 没登录的、扫码进来的匿名身份都不行，也没有参数可以指定别人；清理的函数谁也不能调用。
  await assert.rejects(as(0, "account_deletion", ["request"]), { code: "42501" });
  for (const op of ["look", "request", "cancel"]) await assert.rejects(as(OTHER, "account_deletion", [op], { guest: true }), { code: "PT403" });
  for (const op of ["delete", null]) await assert.rejects(as(OTHER, "account_deletion", [op]), /invalid action/);
  for (const n of [0, OTHER]) await assert.rejects(as(n, "purge_deleted_accounts"), { code: "42501" });
  await assert.rejects(as(0, "account_leaving", [null]), { code: "42501" });
  await assert.rejects(as(OTHER, "account_deletion", ["look"]).then(() => db.query("select * from player_private.deletions")), { code: "42501" });
  await db.exec("rollback").catch(() => {});

  // 只看：数得对，什么也没动。
  const before = await tracesOf(LEAVER);
  const gamesBefore = await as(LEAVER, "player_social", ["load", null, null, null]);
  assert.ok(Object.keys(before).length >= 12, "the account is in most tables: " + Object.keys(before).join(" "));
  const { until, ...counts } = await as(LEAVER, "account_deletion", ["look"]);
  assert.deepEqual(counts, { due: null, games: 1, shares: 1, friends: 1, teams: 1, crews: 1 });
  const isDue = (time) => { const wait = Date.parse(time) - Date.now(); return wait > 14 * DAY - 60000 && wait <= 15 * DAY && new Date(time).toISOString().slice(11, 16) === "20:10"; };
  assert.ok(isDue(until), until);
  assert.deepEqual({ ...await as(OTHER, "account_deletion", ["look"]), until: 0 }, { ...NOTHING, due: null, until: 0 });
  assert.deepEqual(await tracesOf(LEAVER), before);
  assert.deepEqual(await around(), [{}, {}, {}, {}, {}], "nobody is leaving yet");

  // 申请：什么也没删，只多一行。再申请一次，日子不变。
  const { due } = await as(LEAVER, "account_deletion", ["request"]);
  assert.equal(Date.parse(due), Date.parse(until));
  assert.equal((await as(LEAVER, "account_deletion", ["request"])).due, due);
  assert.deepEqual(await tracesOf(LEAVER), { ...before, "player_private.deletions": 1 });
  assert.equal(await purge(), 0, "not due yet");
  assert.deepEqual(await as(LEAVER, "player_social", ["load", null, null, null]), gamesBefore);
  await saveGame(LEAVER, "game-b");

  // 谁看得到：自己、好友、同一个小队和车队的人、同房间的人。没关系的人什么也看不到。
  const { links: [friendship] } = await as(FRIEND, "player_social", ["load", null, null, null]);
  const [{ id: crew }] = await lobby(FRIEND, "crews");
  assert.deepEqual(await around(), [
    { me: due },
    { friends: { [friendship.id]: due }, teams: { [own]: [{ name: "发起人", owner: true, due }] }, crews: { [crew]: [{ name: "发起人", captain: true, due }] } },
    { teams: { [joined]: [{ name: "要走的人", owner: false, due }] } },
    { teams: { [joined]: [{ name: "要走的人", owner: false, due }] } },
    {},
  ]);
  const inRoom = (n, room, options) => as(n, "account_leaving", [room], options);
  assert.deepEqual(await inRoom(FRIEND, hosted), { host: due }, "sits in the room of someone who leaves");
  assert.deepEqual(await inRoom(HOST, visited), { seats: { 2: due } }, "hosts someone who leaves");
  for (const room of [hosted, visited]) assert.deepEqual(await inRoom(OTHER, room), {}, "only an onlooker");
  assert.deepEqual(await inRoom(LEAVER, hosted), {});
  assert.deepEqual(await inRoom(LEAVER, visited), {});
  // 匿名认领了座位的也看得到同桌，但问不到别的。
  await as(OTHER, "notes_room", ["claim", visited, null, 3, null], { guest: true });
  assert.deepEqual(await inRoom(OTHER, visited, { guest: true }), { seats: { 2: due } });
  assert.deepEqual(await as(FRIEND, "account_leaving", [null], { guest: true }), {});
  await admin("delete from public.notes_seats where member = $1", [user(OTHER)]);
  // 退出、被移出、待审核、取消、结束的小队不算；已经过期的房间也不算。
  const teamsOf = async (n) => (await as(n, "account_leaving", [null])).teams;
  for (const [change, back] of [["members set kind = 'removed' where player = $1", "members set kind = 'player' where player = $1"],
    ["members set kind = 'pending' where player = $1", "members set kind = 'player' where player = $1"]]) {
    await admin("update team_private." + change, [user(FRIEND)]);
    assert.equal(await teamsOf(FRIEND), undefined);
    await admin("update team_private." + back, [user(FRIEND)]);
  }
  for (const [change, back] of [["cancelled = true", "cancelled = false"], ["starts = '2020-01-01', ends = '2020-01-02'", "starts = '2099-01-01', ends = '2099-01-02'"]]) {
    await admin(`update team_private.teams set ${change} where id = $1`, [own]);
    assert.equal(await teamsOf(FRIEND), undefined);
    assert.equal((await as(LEAVER, "account_deletion", ["look"])).teams, 0);
    await admin(`update team_private.teams set ${back} where id = $1`, [own]);
  }
  await admin("update public.notes_rooms set expires = now() where code = $1", [hosted]);
  assert.deepEqual(await inRoom(FRIEND, hosted), {});
  await admin("update public.notes_rooms set expires = now() + interval '1 day' where code = $1", [hosted]);
  // 到那天之前就结束的小队不会跟着消失。
  await admin("update team_private.teams set starts = now() + interval '1 day', ends = now() + interval '2 days' where id = $1", [own]);
  assert.equal((await as(LEAVER, "account_deletion", ["look"])).teams, 0);
  assert.equal((await teamsOf(FRIEND))[own].length, 1);
  await admin("update team_private.teams set starts = '2099-01-01', ends = '2099-01-02' where id = $1", [own]);
  // 还没答应加入车队的人只看得到队长。
  await as(FRIEND, "account_deletion", ["request"]);
  assert.equal((await as(LEAVER, "account_leaving", [null])).crews[crew][0].name, "朋友");
  await admin("update team_private.crew_members set joined = false where player = $1", [user(LEAVER)]);
  assert.equal((await as(LEAVER, "account_leaving", [null])).crews, undefined);
  await admin("update team_private.crew_members set joined = true where player = $1", [user(LEAVER)]);
  await as(FRIEND, "account_deletion", ["cancel"]);

  // 撤销：到期以后、还没清理之前也行。撤销完就和没申请过一样。
  await admin("update player_private.deletions set due = now() - interval '1 hour'");
  assert.equal((await as(LEAVER, "account_deletion", ["cancel"])).due, null);
  assert.equal(await purge(), 0);
  assert.deepEqual(await around(), [{}, {}, {}, {}, {}]);
  assert.deepEqual(await tracesOf(LEAVER), { ...before, "public.notes_games": 2 });

  // 到期：只删到期的，一行不剩。有一个删不掉，不耽误别的，下次再试。
  for (const n of [LEAVER, OTHER, HOST]) await as(n, "account_deletion", ["request"]);
  await admin("update player_private.deletions set due = now() - interval '1 hour' where account = any($1)", [[user(LEAVER), user(OTHER)]]);
  await db.exec(`reset role; create function public.stuck() returns trigger language plpgsql as $$ begin if old.id = '${user(OTHER)}' then raise exception 'stuck'; end if; return old; end $$;
    create trigger stuck before delete on auth.users for each row execute function public.stuck();`);
  assert.equal(await purge(), 1);
  assert.deepEqual(await tracesOf(LEAVER), {});
  assert.deepEqual(await tracesOf(OTHER), { "auth.users": 1, "player_private.deletions": 1, "player_private.players": 1 });
  await db.exec("drop trigger stuck on auth.users; drop function public.stuck()");
  assert.equal(await purge(), 1);
  assert.deepEqual(await tracesOf(OTHER), {});
  assert.equal((await admin("select current_setting('request.jwt.claims') as claims"))[0].claims, "", "does not keep acting as someone else");
  assert.equal(await as(0, "account_gone", [user(LEAVER)]), true);
  assert.equal(await as(FRIEND, "account_gone", [user(FRIEND)]), false);
  assert.equal(await as(0, "account_gone", [null]), null);
  assert.equal((await as(HOST, "account_deletion", ["cancel"])).due, null);
  // 撤销正好撞上清理：等到那一行的时候账号已经没了，不能说成撤销了。这里用触发器装成那样。
  await db.exec("reset role");
  await admin("insert into auth.users values($1)", [user(6)]);
  await as(6, "account_deletion", ["request"]);
  await db.exec(`reset role; create function public.meanwhile() returns trigger language plpgsql security definer as $$ begin delete from auth.users where id = old.account; return null; end $$;
    create trigger meanwhile after delete on player_private.deletions for each row execute function public.meanwhile();`);
  assert.deepEqual(await as(6, "account_deletion", ["cancel"]), { gone: true });
  await db.exec("reset role; drop trigger meanwhile on player_private.deletions; drop function public.meanwhile()");

  // 别人的都在：对局、分享、档案；好友名单里少一个人。
  assert.deepEqual({ ...await as(FRIEND, "account_deletion", ["look"]), until: 0 }, { ...NOTHING, games: 1, shares: 1, due: null, until: 0 });
  const { profile, links } = await as(FRIEND, "player_social", ["load", null, null, null]);
  assert.deepEqual([profile.name, links], ["昵称2", []]);
  // 他发起的小队和房间没有了；他报名的小队里候补递补上来，房主和递补的人都收到消息。
  assert.deepEqual(await lobby(FRIEND, "detail", own), []);
  await assert.rejects(as(FRIEND, "notes_room", ["read", hosted, null, null, null]), /unavailable/);
  const [team] = await lobby(WAITING, "detail", joined);
  assert.deepEqual([team.mine, team.players, team.waiting, team.details], ["player", 1, 0, "某街 1 号"]);
  assert.match((await lobby(HOST, "inbox"))[0].body, /有成员退出/);
  assert.ok((await lobby(WAITING, "inbox")).some(({ body }) => /递补/.test(body)));
  assert.deepEqual((await as(HOST, "notes_room", ["read", visited, null, null, null])).taken, []);

  // 访问令牌还没过期的那一小时里：读不到东西，也写不回来。
  for (const op of ["look", "request", "cancel"]) assert.deepEqual(await as(LEAVER, "account_deletion", [op]), { gone: true });
  assert.deepEqual(await as(LEAVER, "account_leaving", [null]), {});
  await assert.rejects(saveGame(LEAVER, "game-b"), { code: "23503" });
  await assert.rejects(as(LEAVER, "player_social", ["save", null, "回来了", ""]), { code: "23503" });
  await assert.rejects(as(LEAVER, "notes_room", ["create", null, JSON.stringify(board), null, null]), { code: "23503" });
  await assert.rejects(lobby(LEAVER, "create", null, activity), { code: "23503" });
  assert.deepEqual(await tracesOf(LEAVER), {});

  const functions = await admin("select proname as name, prosecdef as definer, proconfig as config from pg_proc where proname like 'account\\_%' or proname = 'purge_deleted_accounts' order by 1");
  assert.deepEqual(functions, ["account_deletion", "account_gone", "account_leaving", "purge_deleted_accounts"].map((name) => ({ name, definer: true, config: ['search_path=""'] })));

  // 回滚语句（docs/login.md）。
  await db.exec("reset role");
  await db.exec(fs.readFileSync("docs/login.md", "utf8").match(/<!-- rollback:account_deletion -->\s*```sql\r?\n([\s\S]*?)```/)[1]);
  assert.deepEqual(await admin("select proname from pg_proc where proname like 'account\\_%' or proname like '%delet%' and pronamespace <> 'pg_catalog'::regnamespace"), []);
  assert.equal((await admin("select to_regclass('player_private.deletions') as name"))[0].name, null);
  await db.exec(migration);
  console.log("Account deletion checks passed");
} finally {
  await db.close();
}

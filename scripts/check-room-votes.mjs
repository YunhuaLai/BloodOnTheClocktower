// 多人房间：手机提名和举手（supabase/migrations/20261227000000_room_votes.sql）。谁能做、谁看得到，和释放、换座、重认、入夜交错时
// 不会记到别人头上，锁定以后不再变，重复和晚到的请求不会记两次，别人的动作看不出来，缺前面的迁移、重复执行和回滚。
// 只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-room-votes.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const SEATS = "20261224000000_room_seats.sql";
const LETTERS = "20261225000000_room_letters.sql";
const TELLS = "20261226000000_room_notes_tells.sql";
const VOTES = "20261227000000_room_votes.sql";
const read = (file) => fs.readFileSync("supabase/migrations/" + file, "utf8");
const migration = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : read(VOTES);
const docs = fs.readFileSync("docs/rooms.md", "utf8");
const rollbackOf = (name) => docs.match(new RegExp(`<!-- rollback:${name} -->\\s*\`\`\`sql\\r?\\n([\\s\\S]*?)\`\`\``))[1];
/** docs/rooms.md 里的确认语句，照原样执行：[说书人的函数, 手机的函数, 圆桌的字段是这一份里的]。 */
const ready = async () => {
  const [row] = await admin(docs.match(/select to_regprocedure\('public\.notes_room_floor[^;]*;/)[0]);
  return [row.floor_ready, row.play_ready, row.board_ready];
};
const user = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const HOST = 1, OTHER = 2, ANON = 0;
const GUEST = [21, 22, 23, 24, 25]; // 扫码进来的匿名身份

async function login(n) {
  await db.exec(`reset role; set role ${n ? "authenticated" : "anon"};
    set app.uid='${n ? user(n) : ""}'; set app.guest='${n >= 20}';`);
}
const value = async (sql, args = []) => (await db.query(`select ${sql} as value`, args.map((arg) =>
  arg && typeof arg === "object" ? JSON.stringify(arg) : arg))).rows[0].value;
const admin = async (sql, args) => { await db.exec("reset role"); return (await db.query(sql, args)).rows; };
const run = async (sql) => { await db.exec("reset role"); await db.exec(sql); };
/** 和 check-room-letters.mjs 里的一样：迁移和回滚在第一次改表之前，已经按先房间、后座位锁好了两张表。 */
async function locksFirst(sql, name) {
  await db.exec("reset role");
  await db.exec(sql.slice(0, sql.search(/^(alter table|update|delete|create table|create trigger|drop trigger|drop table|drop function) /m)));
  const held = await db.query(`select c.relname from pg_locks l join pg_class c on c.oid = l.relation
    where l.granted and l.mode = 'AccessExclusiveLock' and c.relname in ('notes_rooms','notes_seats') order by 1`);
  await db.exec("rollback");
  assert.deepEqual(held.rows.map(({ relname }) => relname), ["notes_rooms", "notes_seats"], name + "：改表之前先锁好两张表");
  assert.match(sql, /^lock table public\.notes_rooms, public\.notes_seats /m, name + "：先房间、后座位");
}
const rpc = (name) => async (n, action, room, payload = {}) => {
  await login(n);
  return value(`public.${name}($1,$2,$3)`, [action, room, payload]);
};
const host = rpc("notes_room_host");
const phone = rpc("notes_room_phone");
const guest = rpc("notes_room_guest");
const send = rpc("notes_room_send");
const tell = rpc("notes_room_tell");
const floor = rpc("notes_room_floor");
const asPlayer = rpc("notes_room_play");
/** 手机的写操作都带着自己看到的认领。没写明的，照现在坐着的填。 */
const play = async (n, action, room, payload = {}) => {
  if (!["nominate", "withdraw", "hand"].includes(action) || "claim" in payload) return asPlayer(n, action, room, payload);
  const [mine] = await admin("select claim from public.notes_seats where room = $1 and right(member::text, 12) = lpad($2::text, 12, '0')", [room, n]);
  return asPlayer(n, action, room, { ...payload, claim: mine?.claim });
};
const old = async (n, action, room) => {
  await login(n);
  return value("public.notes_room($1,$2,null,null,null)", [action, room]);
};
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const people = (order = [1, 2, 3, 4, 5]) => order.map((who, index) =>
  ({ id: "secret-" + who, seat: index + 1, name: NAMES[who - 1] || "旅" + who, dead: false, vote: false }));
const board = (players, day = true, number = 1) => ({ day, number, highest: 0, threshold: 3, end: 0, left: 0, players });
const id = () => crypto.randomUUID();
/** 圆桌上留哪些字段的那个函数，不看换行和缩进。 */
const boardFilter = async () => (await admin("select prosrc from pg_proc where oid = to_regprocedure('room_private.public_board(jsonb)')"))[0]?.prosrc.replace(/\s+/g, " ").trim();
let filterBefore; // 执行这一份之前的
const MARKS = { by: [], of: [], travellers: [] };

/** 一间开着的房间：说书人的页面 tab-1，前几台手机按顺序坐在 1、2、3 …… 号。 */
async function openRoom(phones = 0) {
  let turn = 0, room = null, table = people(), when = [true, 1];
  const next = () => { turn += 1; return turn; };
  const publish = async (players = table, page = "tab-1", action = room ? "publish" : "create", extra = {}) => {
    table = players;
    const result = await host(HOST, action, room, { page, turn: next(), board: board(players, ...when), ...extra });
    room ??= result.room;
    return result;
  };
  await publish();
  const st = {
    room, publish, next,
    /** 入夜、天亮。 */
    async phase(day, number) {
      when = [day, number];
      await publish();
    },
    async sit(n, seat) {
      const seen = await play(n, "state", room);
      const { name } = seen.board.players.find((player) => player.seat === seat);
      return play(n, "claim", room, { seat, name, layout: seen.layout });
    },
    async claimOf(who) {
      const { seats } = await host(HOST, "seats", room);
      return seats.find((seat) => seat.player === "secret-" + who).claim;
    },
    host: (action, payload = {}, n = HOST) => floor(n, action, room, { page: "tab-1", turn: next(), ...payload }),
    open: (marks = {}, day = when[1]) => st.host("open", { day, marks: { ...MARKS, ...marks } }),
    list: () => floor(HOST, "list", room),
    /** 说书人看到的待确认提名：[几号玩家, 提谁]。 */
    calls: async () => (await st.list()).calls.map(({ player, target }) => [player, target].map((name) => Number(name.slice(7)))),
    ballot: (target, extra = {}) => {
      const ballot = extra.id || id();
      return st.host("ballot", { id: ballot, day: when[1], nomination: "n-" + ballot.slice(0, 8), caller: "secret-1", target: "secret-" + target, exile: false, ...extra })
        .then((answer) => ({ ...answer, id: ballot }));
    },
    see: async (n, payload) => (await play(n, "state", room, payload)).floor,
    async nominate(n, seat, extra = {}) {
      const seen = await play(n, "state", room);
      const { name } = seen.board.players.find((player) => player.seat === seat);
      return (await play(n, "nominate", room, { id: id(), day: seen.board.number, seat, name, layout: seen.layout, ...extra })).floor;
    },
    /** 照手机上现在看到的那一版举手、放下。 */
    async hand(n, up, extra = {}) {
      const { ballot } = await st.see(n);
      return (await play(n, "hand", room, { ballot: ballot?.id, up, version: ballot?.version, ...extra })).floor;
    },
    /** 说书人看到的手：{ 玩家: 举没举 }。没有的是手机还没收到。 */
    hands: async (answer) => Object.fromEntries(((answer || await st.list()).ballot?.hands || []).map(({ player, up }) => [player.slice(7), up])),
  };
  for (let index = 0; index < phones; index += 1) await st.sit(GUEST[index], index + 1);
  return st;
}

const checks = {
  // ---------------------------------------------------------------------------------------------------
  // 提名

  async "a nomination, and what everybody sees of it"() {
    const st = await openRoom(3);
    assert.deepEqual(await st.see(GUEST[0]), { open: false }, "closed until the storyteller opens it");
    assert.equal((await st.nominate(GUEST[0], 2)).refused, "closed");
    const opened = await st.open({ by: ["secret-3"], of: ["secret-1", "secret-9", "secret-1", 7, null, ""], travellers: ["secret-5", "secret-5"], extra: "酒鬼" });
    assert.deepEqual(opened, { day: 1, open: true, calls: [], ballot: null });
    const marks = { by: [3], of: [1], travellers: [5] };
    for (const n of [GUEST[0], GUEST[4], ANON]) assert.deepEqual(await st.see(n), { open: true, marks }, "the same for all: " + n);
    assert.deepEqual((await admin("select marks from room_private.floors"))[0].marks, { by: ["secret-3"], of: ["7", "secret-1", "secret-9"], travellers: ["secret-5"] });

    const mine = await st.nominate(GUEST[0], 2);
    assert.deepEqual([mine.refused, mine.call.to, mine.call.state], [undefined, 2, "pending"]);
    const { calls } = await st.list();
    assert.deepEqual(calls, [{ id: mine.call.id, player: "secret-1", target: "secret-2" }]);
    assert.equal((await st.nominate(GUEST[0], 3)).refused, "pending", "one at a time");
    // 收回，再提一次；说书人不采用，再提一次；采用。
    assert.equal((await play(GUEST[0], "withdraw", st.room, { id: mine.call.id })).floor.call.state, "withdrawn");
    assert.deepEqual(await st.calls(), []);
    const second = (await st.nominate(GUEST[0], 1)).call;
    assert.equal(second.to, 1, "one may nominate oneself");
    const declined = await st.host("answer", { id: second.id, ok: false });
    assert.deepEqual([declined.was, declined.calls], ["pending", []]);
    assert.equal((await st.see(GUEST[0])).call.state, "declined");
    assert.equal((await play(GUEST[0], "withdraw", st.room, { id: second.id })).floor.refused, "late");
    const third = (await st.nominate(GUEST[0], 5)).call;
    assert.equal((await st.host("answer", { id: third.id, ok: true })).was, "pending");
    assert.equal((await st.see(GUEST[0])).call.state, "taken");
    // 停止之后不收，已经等着的还在。
    await st.nominate(GUEST[1], 4);
    assert.equal((await st.host("close")).open, false);
    assert.deepEqual(await st.see(ANON), { open: false });
    assert.equal((await st.nominate(GUEST[2], 4)).refused, "closed");
    assert.deepEqual(await st.calls(), [[2, 4]]);
    // 个数和长度都有上限
    await st.open({ by: [...Array.from({ length: 60 }, (_, index) => "p" + String(index).padStart(2, "0")), "a".repeat(101), ""] });
    const [{ by }] = await admin("select marks->'by' by from room_private.floors");
    assert.deepEqual([by.length, by[0], by.at(-1)], [40, "p00", "p39"]);
  },

  async "nominations sent again, late, or by the wrong one"() {
    const st = await openRoom(2);
    await st.open();
    const one = id();
    await st.nominate(GUEST[0], 2, { id: one });
    assert.equal((await st.nominate(GUEST[0], 3, { id: one })).call.to, 2, "the same id is the same nomination");
    assert.deepEqual(await st.calls(), [[1, 2]]);
    assert.equal((await st.nominate(GUEST[1], 3, { id: one })).refused, "changed", "somebody else's id");
    assert.equal((await play(GUEST[1], "withdraw", st.room, { id: one })).floor.refused, "late", "nobody takes back another one's");
    assert.equal((await play(GUEST[1], "withdraw", st.room, { id: id() })).floor.refused, "late");
    assert.deepEqual(await st.calls(), [[1, 2]]);
    // 答复过的，同一条晚到也不会再出现；再答复一次也不变。
    await st.host("answer", { id: one, ok: true });
    await st.nominate(GUEST[0], 2, { id: one });
    assert.deepEqual(await st.calls(), []);
    assert.equal((await st.host("answer", { id: one, ok: false })).was, "taken");
    assert.equal((await st.see(GUEST[0])).call.state, "taken");
    // 说书人记进对局的同时他收回了：以对局为准，说书人知道。
    const two = (await st.nominate(GUEST[1], 3)).call.id;
    for (const what of ["收回", "没等到回答，再按一次"]) {
      const { refused, call } = (await play(GUEST[1], "withdraw", st.room, { id: two })).floor;
      assert.deepEqual([refused, call.state], [undefined, "withdrawn"], what);
    }
    assert.equal((await play(GUEST[0], "withdraw", st.room, { id: two })).floor.refused, "late", "still not somebody else's");
    assert.equal((await st.host("answer", { id: two, ok: true })).was, "withdrawn");
    assert.equal((await st.see(GUEST[1])).call.state, "taken");
    assert.equal((await play(GUEST[1], "withdraw", st.room, { id: two })).floor.refused, "late");
    // 已经告诉他不采用了，不能再变成采用
    const three = (await st.nominate(GUEST[1], 3)).call.id;
    await st.host("answer", { id: three, ok: false });
    assert.equal((await st.host("answer", { id: three, ok: true })).was, "declined");
    assert.equal((await st.see(GUEST[1])).call.state, "declined");
    assert.equal((await play(GUEST[1], "withdraw", st.room, { id: three })).floor.refused, "late");
    assert.equal((await st.host("answer", { id: id(), ok: true })).refused, "gone");
    // 看到的样子对不上
    for (const wrong of [{ name: "丁" }, { layout: 0 }, { seat: 9 }, { seat: null }]) {
      assert.equal((await st.nominate(GUEST[0], 3, wrong)).refused, "changed", JSON.stringify(wrong));
    }
    await st.publish(people([1, 3, 2, 4, 5]));
    assert.equal((await play(GUEST[0], "nominate", st.room, { id: id(), day: 1, seat: 2, name: "丙", layout: 1 })).floor.refused, "changed", "an old picture of the table");
    await rejects(play(GUEST[0], "nominate", st.room, { day: 1, seat: 2 }), /invalid id/);
  },

  async "a nomination stays with the person"() {
    const st = await openRoom(3);
    await st.open();
    await st.nominate(GUEST[0], 2);
    await st.nominate(GUEST[1], 3);
    await st.nominate(GUEST[2], 1);
    // 说书人换座：跟着人走，几号都是现在的
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual(await st.calls(), [[1, 2], [2, 3], [3, 1]]);
    assert.equal((await st.see(GUEST[0])).call.to, 1);
    // 退出：没有了；别人坐下，不算他的；自己回来也不算
    await play(GUEST[0], "leave", st.room);
    assert.deepEqual(await st.calls(), [[2, 3], [3, 1]]);
    await st.sit(GUEST[3], 2);
    assert.deepEqual([(await st.see(GUEST[3])).call, await st.calls()], [undefined, [[2, 3], [3, 1]]]);
    assert.equal((await play(GUEST[0], "nominate", st.room, { id: id(), day: 1, seat: 1, name: "乙", layout: 9 })).floor.refused, "seat");
    // 自己换座位
    await st.sit(GUEST[1], 4);
    assert.deepEqual([(await st.see(GUEST[1])).call, await st.calls()], [undefined, [[3, 1]]]);
    // 释放
    await host(HOST, "release", st.room, { claim: await st.claimOf(3) });
    assert.deepEqual(await st.calls(), []);
    // 被提名的旅行者离场
    await st.publish(people([2, 1, 3, 4, 5, 6]));
    await st.nominate(GUEST[1], 6);
    assert.deepEqual(await st.calls(), [[4, 6]]);
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual([await st.calls(), (await st.see(GUEST[1])).call], [[], undefined]);
  },

  async "night falls"() {
    const st = await openRoom(2);
    await st.open();
    const { id: ballot } = await st.ballot(2);
    await st.nominate(GUEST[0], 2);
    await st.hand(GUEST[0], true);
    // 说书人的「停止」没有发到，只有圆桌入夜了
    await st.phase(false, 2);
    for (const n of [GUEST[0], ANON]) assert.deepEqual(await st.see(n), { open: false });
    assert.equal((await play(GUEST[0], "hand", st.room, { ballot, up: false, version: 1 })).floor.refused, "late");
    assert.equal((await st.nominate(GUEST[1], 1, { day: 1 })).refused, "closed");
    assert.deepEqual([(await st.list()).open, await st.calls()], [false, []]);
    assert.equal((await st.ballot(2)).refused, "night");
    assert.deepEqual([(await st.open()).refused, (await st.open({}, null)).refused], ["night", "night"]);
    // 第二天：默认关着，昨天的不会冒出来，也不挡住今天的
    await st.phase(true, 2);
    assert.deepEqual(await st.see(GUEST[0]), { open: false });
    assert.equal((await st.nominate(GUEST[0], 2, { day: 1 })).refused, "closed");
    assert.equal((await st.ballot(1, { day: 1 })).refused, "night", "a late request of yesterday");
    assert.equal((await st.open({}, 1)).refused, "night");
    await st.open();
    assert.equal((await st.nominate(GUEST[0], 2, { day: 1 })).refused, "closed");
    assert.deepEqual([(await st.nominate(GUEST[0], 1)).call.to, await st.calls()], [1, [[1, 1]]]);
    assert.equal((await st.ballot(1)).ballot.target, "secret-1");
    assert.deepEqual((await admin("select state from room_private.ballots order by opened")).map(({ state }) => state), ["cancelled", "open"]);
    // 退回昨天的白天：那次举手已经取消，他昨天那条也早就让位给今天的了
    await st.phase(true, 1);
    const back = await st.see(GUEST[0]);
    assert.deepEqual([back.open, back.ballot, back.call.state, await st.calls()], [false, undefined, "withdrawn", []]);
  },

  // ---------------------------------------------------------------------------------------------------
  // 举手

  async "raising hands, locking, recording"() {
    const st = await openRoom(3);
    const { id: ballot, ballot: started } = await st.ballot(2);
    assert.deepEqual(started, { id: ballot, day: 1, nomination: "n-" + ballot.slice(0, 8), target: "secret-2", exile: false, state: "open", hands: [] });
    const seen = { id: ballot, from: 1, to: 2, exile: false, state: "open" };
    assert.deepEqual((await st.see(ANON)).ballot, seen);
    assert.deepEqual(await st.hands(), {}, "somebody watching is not counted");
    // 不用先开放手机提名
    assert.deepEqual(await st.see(GUEST[0]), { open: false, ballot: { ...seen, up: false, version: 0 } });
    assert.deepEqual(await st.hands(), { 1: false }, "the storyteller sees which phones have it");
    assert.deepEqual((await st.hand(GUEST[0], true)).ballot, { ...seen, up: true, version: 1 });
    await st.hand(GUEST[1], true);
    await st.hand(GUEST[1], false);
    await st.see(GUEST[2]);
    assert.deepEqual(await st.hands(), { 1: true, 2: false, 3: false });
    await admin("update room_private.hands set at = now() - interval '10 seconds' where player = 'secret-1'");
    const locked = await st.host("lock", { id: ballot });
    assert.deepEqual([locked.ballot.state, locked.ballot.hands], ["locked", [
      { player: "secret-1", up: true, fresh: false }, { player: "secret-2", up: false, fresh: true }, { player: "secret-3", up: false, fresh: false }]]);
    // 锁定以后：谁也改不动，再锁一次、再看多少次都是这一份
    for (const n of [GUEST[0], GUEST[2]]) assert.equal((await st.hand(n, n !== GUEST[0])).refused, "late");
    assert.deepEqual((await st.see(GUEST[0])).ballot, { ...seen, state: "locked", up: true, version: 1 });
    await admin("update room_private.hands set up = true");
    await play(GUEST[1], "leave", st.room);
    assert.deepEqual((await st.host("lock", { id: ballot })).ballot, locked.ballot);
    assert.deepEqual((await st.list()).ballot, locked.ballot);
    // 记进对局：手机上没有了，谁举过手也不留
    assert.equal((await st.host("finish", { id: ballot })).ballot, null);
    assert.deepEqual(await st.see(GUEST[0]), { open: false });
    assert.deepEqual(await admin("select h.* from room_private.hands h"), []);
    assert.deepEqual(await admin("select state, result from room_private.ballots"), [{ state: "done", result: null }]);
    for (const again of ["finish", "cancel"]) assert.equal((await st.host(again, { id: ballot })).refused, undefined, again);
    assert.equal((await admin("select state from room_private.ballots"))[0].state, "done");
    assert.equal((await st.host("lock", { id: ballot })).refused, "gone");
  },

  async "hands sent again, late, from two tabs"() {
    const st = await openRoom(2);
    const { id: ballot } = await st.ballot(2);
    const raw = async (up, version, n = GUEST[0], which = ballot) => {
      const seen = (await play(n, "hand", st.room, { ballot: which, up, version })).floor;
      return [seen.refused ?? "", seen.ballot?.up, seen.ballot?.version];
    };
    assert.deepEqual(await raw(true, 0), ["", true, 1]);
    assert.deepEqual(await raw(true, 0), ["", true, 1], "no answer came, so it was sent once more");
    assert.deepEqual(await raw(false, 0), ["stale", true, 1], "another tab, which has not seen it yet");
    assert.deepEqual(await raw(false, 1), ["", false, 2]);
    assert.deepEqual(await raw(true, 0), ["stale", false, 2], "the first one, held up on the way");
    // 和现在一样的也算一次：版本照样往上走，路上更早的那一次再到就对不上了。
    assert.deepEqual(await raw(false, 2), ["", false, 3], "nothing to change");
    assert.deepEqual(await raw(false, 2), ["", false, 3], "sent once more");
    assert.deepEqual(await raw(true, null), ["stale", false, 3]);
    assert.deepEqual(await raw(null, 3), ["", false, 4]);
    assert.deepEqual(await raw(true, 4), ["", true, 5]);
    assert.equal((await admin("select count(*)::int n from room_private.hands"))[0].n, 1, "one hand each");
    // 上一次举手的请求，不能算到这一次里
    await st.host("cancel", { id: ballot });
    assert.deepEqual(await raw(true, 5), ["late", undefined, undefined]);
    const { id: next } = await st.ballot(2);
    assert.deepEqual(await raw(true, 0), ["late", false, 0]);
    assert.deepEqual(await raw(true, 0, GUEST[1], next), ["", true, 1]);
    assert.deepEqual(await st.hands(), { 1: false, 2: true });
  },

  // 上一次按的还在路上，他又按了相反的，先到的是后一次：锁定时算他最后按的。
  async "what he pressed last is what counts"() {
    const st = await openRoom(2);
    const lastly = async (up, before, version) => {
      const { id: ballot } = await st.ballot(2);
      const raw = async (raised, seen) => (await play(GUEST[0], "hand", st.room, { ballot, up: raised, version: seen })).floor;
      if (before) await st.hand(GUEST[0], true);
      const answered = await raw(up, version);
      assert.deepEqual([answered.refused, answered.ballot.up], [undefined, up]);
      assert.equal((await raw(!up, version)).refused, "stale", "the older one gets here now");
      assert.equal((await raw(up, version)).refused, undefined, "his own, sent once more");
      const { ballot: { hands } } = await st.host("lock", { id: ballot });
      assert.deepEqual(hands.find(({ player }) => player === "secret-1").up, up);
      await st.host("finish", { id: ballot });
    };
    await lastly(false, false, 0);
    await lastly(true, true, 1);
  },

  async "a hand that did not change is not marked as just changed"() {
    const st = await openRoom(2);
    const { id: ballot } = await st.ballot(2);
    await st.hand(GUEST[0], true);
    await st.see(GUEST[1]);
    await admin("update room_private.hands set at = now() - interval '10 seconds'");
    await st.hand(GUEST[0], true);
    await st.hand(GUEST[1], true);
    const { ballot: { hands } } = await st.host("lock", { id: ballot });
    assert.deepEqual(hands.map(({ player, up, fresh }) => [player, up, fresh]), [["secret-1", true, false], ["secret-2", true, true]]);
  },

  async "a hand stays with the person"() {
    const st = await openRoom(4);
    const { id: ballot } = await st.ballot(5);
    for (const n of GUEST.slice(0, 4)) await st.hand(n, true);
    // 说书人换座：跟着人走
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual(await st.hands(), { 1: true, 2: true, 3: true, 4: true });
    assert.equal((await st.see(GUEST[0])).ballot.up, true);
    // 退出；别人坐到他的位置上，不带着他的手
    await play(GUEST[0], "leave", st.room);
    assert.deepEqual(await st.hands(), { 2: true, 3: true, 4: true });
    const sat = await st.sit(GUEST[4], 2);
    assert.deepEqual([sat.mine.seat, sat.floor.ballot.up, sat.floor.ballot.version], [2, false, 0]);
    assert.deepEqual(await st.hands(), { 2: true, 3: true, 4: true }, "nor before his phone asks again");
    assert.equal((await st.see(GUEST[4])).ballot.up, false);
    assert.deepEqual(await st.hands(), { 1: false, 2: true, 3: true, 4: true });
    assert.equal((await play(GUEST[0], "hand", st.room, { ballot, up: true, version: 1 })).floor.refused, "seat");
    // 自己换到别的座位：是另一名玩家了
    await st.sit(GUEST[1], 5);
    assert.deepEqual(await st.hands(), { 1: false, 3: true, 4: true });
    // 释放之后同一台手机又坐回来，要重新举
    await host(HOST, "release", st.room, { claim: await st.claimOf(3) });
    assert.deepEqual(await st.hands(), { 1: false, 4: true });
    await st.sit(GUEST[2], 3);
    assert.equal((await st.see(GUEST[2])).ballot.up, false);
    assert.equal((await admin("select count(*)::int n from room_private.hands where player = 'secret-3'"))[0].n, 1, "what the old claim left is gone");
    // 坐在以前的座位上发的，晚到了：不算到新的座位上，什么也没变
    const before = await st.claimOf(3);
    await host(HOST, "release", st.room, { claim: before });
    await st.sit(GUEST[2], 3);
    assert.notEqual(await st.claimOf(3), before);
    await st.see(GUEST[2]);
    await st.open();
    for (const claim of [before, undefined]) {
      for (const [action, more] of [["hand", { ballot, up: true, version: 0 }], ["nominate", { id: id(), day: 1, seat: 1, name: "乙", layout: 9 }]]) {
        const late = (await play(GUEST[2], action, st.room, { ...more, claim })).floor;
        assert.deepEqual([late.refused, late.ballot.up, late.ballot.version, late.call], ["seat", false, 0, undefined], action);
      }
    }
    assert.deepEqual([await st.hands(), await st.calls()], [{ 1: false, 3: false, 4: true }, []]);
    // 锁定的那一刻，只算还坐着的：4 号换了一个人，新来的手机还没问过
    await play(GUEST[3], "leave", st.room);
    await st.sit(GUEST[0], 4);
    assert.deepEqual(await st.hands(await st.host("lock", { id: ballot })), { 1: false, 3: false });
  },

  async "one ballot at a time"() {
    const st = await openRoom(1);
    const first = await st.ballot(2);
    assert.equal((await st.ballot(3)).refused, "busy", "a second one, by another id");
    const again = await st.ballot(4, { id: first.id });
    assert.deepEqual([again.refused, again.ballot.target], [undefined, "secret-2"], "the same id is the same ballot");
    await st.host("lock", { id: first.id });
    const locked = await st.ballot(2, { id: first.id });
    assert.deepEqual([locked.refused, locked.ballot.id, locked.ballot.state], [undefined, first.id, "locked"], "sent again after it was locked: it is still going on");
    assert.equal((await st.ballot(3)).refused, "busy");
    await st.host("cancel", { id: first.id });
    const cancelled = await st.ballot(3, { id: first.id });
    assert.deepEqual([cancelled.ballot, cancelled.refused], [null, "gone"], "a cancelled one does not come back, and says so");
    assert.equal((await st.ballot(9)).refused, "changed");
    const exile = await st.ballot(3, { exile: true, caller: null });
    assert.deepEqual((await st.see(ANON)).ballot, { id: exile.id, to: 3, exile: true, state: "open" });
    await st.host("finish", { id: exile.id });
    for (const nomination of [null, "", "x".repeat(101)]) await rejects(st.ballot(3, { nomination }), /invalid nomination/);
    await rejects(st.host("lock"), /invalid id/);
    await admin(`insert into room_private.ballots(id, room, day, nomination, target, exile, state) select gen_random_uuid(), $1, 1, 'x', 'secret-1', false, 'done'
      from generate_series(1, 299)`, [st.room]);
    assert.equal((await st.ballot(3)).refused, "many");
  },

  async "limits for one phone"() {
    const st = await openRoom(2);
    await st.open();
    for (let index = 1; index <= 20; index += 1) {
      const { call, refused } = await st.nominate(GUEST[0], 2);
      assert.equal(refused, undefined, "第" + index);
      await play(GUEST[0], "withdraw", st.room, { id: call.id });
    }
    assert.equal((await st.nominate(GUEST[0], 2)).refused, "many");
    assert.equal((await st.nominate(GUEST[1], 1)).refused, undefined, "the others can still do it");
    // 他退出、别人坐下来：不替他背着，旧的也清掉
    await play(GUEST[0], "leave", st.room);
    await st.sit(GUEST[2], 1);
    assert.equal((await st.nominate(GUEST[2], 2)).refused, undefined);
    assert.equal((await admin("select count(*)::int n from room_private.calls where player = 'secret-1'"))[0].n, 1);
  },

  // ---------------------------------------------------------------------------------------------------
  // 谁能做，谁看得到

  // 甲做每一件事的前后，乙、没认领的、没登录的人拿到的整个回答逐字相同；大家都收得到通知的那两张表也没有被改过。
  async "nobody can tell that somebody else did something"() {
    const st = await openRoom(3);
    await st.open({ by: ["secret-3"] });
    const { id: ballot } = await st.ballot(2);
    const others = [GUEST[1], GUEST[2], GUEST[4], OTHER, HOST, ANON];
    const look = async () => {
      const answers = [];
      for (const n of others) answers.push(await play(n, "state", st.room), await play(n, "state", st.room, { sit: true }), await phone(n, "state", st.room));
      const rows = await admin(`select 'room' t, n.xmin::text, n::text from public.notes_rooms n union all select 'floor', f.xmin::text, f::text from room_private.floors f
        union all select 'ballot', b.xmin::text, b::text from room_private.ballots b
        union all select 'seat', s.xmin::text, s::text from public.notes_seats s order by 1, 3`);
      return JSON.stringify([answers, rows]);
    };
    await look();
    const before = await look();
    assert.match(before, /"open":\s*true/);
    assert.equal(before.match(/"t":"seat"/g).length, 3);
    const same = async (what) => assert.equal(await look(), before, what);
    await st.see(GUEST[0]);
    await same("看到了举手");
    const { call } = await st.nominate(GUEST[0], 2);
    await same("提名");
    await play(GUEST[0], "withdraw", st.room, { id: call.id });
    await same("收回");
    const second = (await st.nominate(GUEST[0], 3)).call.id;
    await st.host("answer", { id: second, ok: false });
    await same("说书人不采用");
    const third = (await st.nominate(GUEST[0], 3)).call.id;
    await st.host("answer", { id: third, ok: true });
    await same("说书人答复采用，圆桌还没发布");
    await st.hand(GUEST[0], true);
    await same("举手");
    await st.hand(GUEST[0], false);
    await same("放下");
    await play(GUEST[0], "hand", st.room, { ballot, up: true, version: 0 });
    await st.nominate(GUEST[0], 9 - 4, { layout: 0 });
    await same("没做成的");
    // 说书人又发了一遍同样的内容，也不算有变化
    await st.open({ by: ["secret-3"] });
    await same("marks 没变");
  },

  async "who may do what"() {
    const st = await openRoom(2);
    await st.open();
    const { id: ballot } = await st.ballot(2);
    const nominate = (n) => play(n, "nominate", st.room, { id: id(), day: 1, seat: 2, name: "乙", layout: 1 });
    const hand = (n) => play(n, "hand", st.room, { ballot, up: true, version: 0 });
    for (const act of [nominate, hand, (n) => play(n, "withdraw", st.room, { id: id() })]) {
      await rejects(act(ANON), /identity required/);
      for (const n of [GUEST[4], OTHER, HOST]) assert.equal((await act(n)).floor.refused, "seat", "not seated: " + n);
    }
    assert.deepEqual([await st.calls(), await st.hands()], [[], {}]);
    for (const [action, payload] of [["list"], ["open", { day: 1 }], ["close"], ["answer", { id: id() }], ["ballot", { id: id(), day: 1, nomination: "x", target: "secret-1" }],
      ["lock", { id: ballot }], ["cancel", { id: ballot }], ["finish", { id: ballot }]]) {
      await rejects(st.host(action, payload, ANON), { code: "42501" }, action);
      await rejects(st.host(action, payload, GUEST[0]), /account required/, action);
      await rejects(st.host(action, payload, OTHER), /unavailable/, action);
      if (action !== "list") {
        assert.deepEqual(await st.host(action, { ...payload, page: "tab-2" }), { superseded: true }, action);
        assert.deepEqual(await st.host(action, { ...payload, turn: 1 }), { stale: true }, action);
        await rejects(st.host(action, { ...payload, turn: null }), /invalid turn/, action);
      }
    }
    for (const action of ["steal", null]) await rejects(st.host(action), /invalid action/);
    assert.equal((await st.list()).ballot.state, "open", "none of these did anything");
    await rejects(play(GUEST[0], "steal", st.room), /invalid action/);
    for (const table of ["floors", "calls", "ballots", "hands"]) for (const n of [ANON, GUEST[0], HOST]) {
      await login(n);
      await rejects(db.query(`select * from room_private.${table}`), { code: "42501" });
    }
    // 说书人收到的、手机收到的，都没有别的东西
    await st.hand(GUEST[0], true);
    assert.doesNotMatch(JSON.stringify(await play(GUEST[0], "state", st.room)), /secret-|n-/, "no identifiers of the storyteller's game");
    assert.doesNotMatch(JSON.stringify(await st.list()), /0000-4000/, "no accounts");
  },

  async "a late start does not come back after it was cancelled"() {
    const st = await openRoom(1);
    const late = st.next();
    const lateOpen = st.next();
    const ballot = id();
    assert.equal((await st.host("cancel", { id: ballot })).refused, "gone");
    assert.deepEqual(await st.host("ballot", { id: ballot, turn: late, day: 1, nomination: "n", target: "secret-2" }), { stale: true });
    assert.deepEqual(await st.host("open", { turn: lateOpen, day: 1, marks: MARKS }), { stale: true });
    assert.deepEqual(await st.list(), { day: null, open: false, calls: [], ballot: null });
    // 发身份、发夜间信息各数各的
    const turn = st.next();
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ claim: await st.claimOf(1), player: "secret-1", content: { name: "厨师" } }] });
    assert.equal((await st.host("open", { turn, day: 1, marks: MARKS })).open, true);
    // 换到别的页面又换回来：换走之前的不再算；开着的举手还在，接着锁得了
    const { id: kept } = await st.ballot(2);
    await st.hand(GUEST[0], true);
    const before = st.next();
    await st.publish(people(), "tab-2", "open", { force: true });
    assert.deepEqual(await st.hands(await st.host("lock", { id: kept, page: "tab-2" })), { 1: true });
    await st.publish(people(), "tab-1", "open", { force: true });
    assert.deepEqual(await st.host("cancel", { id: kept, turn: before }), { stale: true });
    assert.equal((await st.list()).ballot.state, "locked");
  },

  async "an expired room"() {
    const st = await openRoom(1);
    await st.open();
    const { id: ballot } = await st.ballot(2);
    await st.nominate(GUEST[0], 2);
    await st.hand(GUEST[0], true);
    await admin("update public.notes_rooms set expires = now() - interval '1 second' where code = $1", [st.room]);
    for (const [action, payload] of [["state"], ["nominate", { id: id(), day: 1, seat: 2, name: "乙", layout: 1 }], ["withdraw", { id: id() }], ["hand", { ballot, up: false, version: 1 }]]) {
      await rejects(play(GUEST[0], action, st.room, payload), /unavailable/, action);
    }
    for (const [action, payload] of [["list"], ["open", { day: 1 }], ["close"], ["answer", { id: id(), ok: true }], ["ballot", { id: id(), day: 1, nomination: "x", target: "secret-1" }],
      ["lock", { id: ballot }], ["cancel", { id: ballot }], ["finish", { id: ballot }]]) {
      await rejects(st.host(action, payload), /unavailable/, action);
    }
    assert.deepEqual(await admin("select b.state, h.up, c.state call from room_private.ballots b, room_private.hands h, room_private.calls c"), [{ state: "open", up: true, call: "pending" }]);
    await db.exec("reset role");
    assert.equal(await value("public.purge_notes_rooms()"), 1);
    for (const table of ["floors", "calls", "ballots", "hands"]) assert.deepEqual(await admin(`select * from room_private.${table}`), [], table + " go with the room");
  },

  // 同一位说书人开着两间房，同一台手机两间都坐着：一间里的编号，在另一间里什么也做不了。
  async "another room"() {
    const [here, there] = [await openRoom(1), await openRoom(1)];
    for (const st of [here, there]) await st.open();
    const { id: ballot } = await here.ballot(2);
    const { call } = await here.nominate(GUEST[0], 2);
    for (const action of ["lock", "cancel", "finish"]) assert.equal((await there.host(action, { id: ballot })).refused, "gone", action);
    assert.equal((await there.ballot(3, { id: ballot })).refused, "gone");
    for (const ok of [true, false]) assert.equal((await there.host("answer", { id: call.id, ok })).refused, "gone");
    assert.equal((await play(GUEST[0], "hand", there.room, { ballot, up: true, version: 0 })).floor.refused, "late");
    assert.equal((await play(GUEST[0], "withdraw", there.room, { id: call.id })).floor.refused, "late");
    assert.equal((await there.nominate(GUEST[0], 3, { id: call.id })).refused, "changed");
    assert.deepEqual([await there.calls(), (await there.list()).ballot, (await there.see(GUEST[0])).ballot], [[], null, undefined]);
    assert.deepEqual([await here.calls(), (await here.list()).ballot.state, await here.hands()], [[[1, 2]], "open", { 1: false }]);
    await old(HOST, "close", there.room);
    assert.equal((await here.list()).ballot.state, "open");
  },

  // 内存数据库只有一个连接，演不出真正的同时。这里看锁有没有按说好的顺序拿：先房间，再座位，再写；平时的刷新不锁房间。
  async "the room is locked before anything is written"() {
    const st = await openRoom(2);
    const locks = async (n, name, action, payload) => {
      await login(n);
      await db.exec("begin");
      await db.query(`select public.${name}($1,$2,$3)`, [action, st.room, JSON.stringify(payload)]);
      await db.exec("reset role");
      const { rows } = await db.query("select n.xmax::text = (pg_current_xact_id()::text::bigint % 4294967296)::text locked from public.notes_rooms n where n.code = $1", [st.room]);
      await db.exec("commit");
      return rows[0].locked;
    };
    await st.open();
    assert.equal(await locks(GUEST[0], "notes_room_play", "state", {}), false, "just looking");
    const { id: ballot } = await st.ballot(2);
    assert.equal(await locks(GUEST[0], "notes_room_play", "state", {}), true, "the first look at a ballot is noted");
    assert.equal(await locks(GUEST[0], "notes_room_play", "state", {}), false, "only the first");
    assert.equal(await locks(GUEST[4], "notes_room_play", "state", {}), false, "somebody without a seat");
    assert.equal(await locks(GUEST[0], "notes_room_play", "hand", { ballot, up: true, version: 0 }), true);
    assert.equal(await locks(GUEST[0], "notes_room_play", "nominate", { id: id(), day: 1, seat: 2, name: "乙", layout: 1 }), true);
    assert.equal(await locks(HOST, "notes_room_floor", "list", {}), false);
    assert.equal(await locks(HOST, "notes_room_floor", "lock", { id: ballot, page: "tab-1", turn: st.next() }), true);
    await st.host("cancel", { id: ballot });
    await st.ballot(2);
    await st.phase(false, 2);
    assert.equal(await locks(GUEST[1], "notes_room_play", "state", {}), false, "what was left open overnight does not keep every phone locking");
    const [{ prosrc }] = await admin("select prosrc from pg_proc where proname = 'notes_room_play'");
    const at = (text) => {
      assert.ok(prosrc.indexOf(text) > 0, text);
      return prosrc.indexOf(text);
    };
    for (const write of ["room_private.hands(", "room_private.calls(", "update room_private.hands", "update room_private.calls", "public.notes_room_phone("]) {
      assert.ok(at("for no key update") < at(write), write);
    }
    // 迁移和回滚先锁房间、座位，再动别的表：每个函数最先用到的表也是房间，才不会互相等死。
    for (const name of ["notes_room_play", "notes_room_floor"]) {
      const [{ body }] = await admin("select prosrc body from pg_proc where proname = $1", [name]);
      const first = body.slice(body.indexOf("\nbegin")).match(/\b(?:from|join|update|into)\s+((?:public|room_private)\.\w+)/)[1];
      assert.equal(first, "public.notes_rooms", name);
    }
    assert.ok(at("update room_private.hands") < at("public.notes_room_phone("), "that one may lock the seat, so it comes last");
  },

  // docs/rooms.md 里的回滚语句：前三份的内容都在；之后可以重新执行。
  async "the board says who was executed today, and nothing more"() {
    const st = await openRoom(1);
    const seen = async (n) => (await play(n, "state", st.room)).board;
    const plain = people();
    plain[1] = { ...plain[1], dead: true, vote: true };
    await st.publish(plain);
    const before = await seen(ANON);
    assert.deepEqual(before.players, plain.map(({ seat, name, dead, vote }) => ({ seat, name, dead, vote })), "没有这样的人时，和原来一字不差");
    const marked = structuredClone(plain);
    Object.assign(marked[1], { today: true, why: "处女" });
    Object.assign(marked[2], { today: false });
    Object.assign(marked[3], { today: null, trueRole: "小恶魔", name: "丁".repeat(81) });
    await st.publish(marked);
    before.players[1].today = true;
    before.players[3].name = "丁".repeat(80);
    for (const n of [ANON, GUEST[0], GUEST[3]]) assert.deepEqual(await seen(n), before, "大家看到的一样：" + n);
    assert.deepEqual((await guest(ANON, "state", st.room)).board, before, "还没刷新的旧手机也读得到，多的一项它不看");
    // 前面那一份单独重跑：这一项没有了，别的照常；再跑一次这一份就好。
    await run(read(SEATS));
    await st.publish(marked);
    delete before.players[1].today;
    assert.deepEqual(await seen(GUEST[0]), before);
    for (const file of [read(LETTERS), read(TELLS), migration]) await run(file);
    await st.publish(marked);
    assert.equal((await seen(GUEST[0])).players[1].today, true);
  },

  async "rolling back and running it again"() {
    const st = await openRoom(1);
    await play(GUEST[0], "save", st.room, { memo: "回滚也在" });
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ claim: await st.claimOf(1), player: "secret-1", content: { name: "厨师" } }] });
    await st.open();
    await st.ballot(2);
    await st.hand(GUEST[0], true);
    await locksFirst(migration, "迁移");
    await locksFirst(rollbackOf("room_votes"), "回滚");
    await run(rollbackOf("room_votes"));
    for (const [call, n] of [[floor, HOST], [play, GUEST[0]]]) await rejects(call(n, "state", st.room), { code: "42883" });
    const seen = await phone(GUEST[0], "state", st.room);
    assert.deepEqual([seen.mine.memo, seen.letters.map(({ content }) => content.name), seen.floor], ["回滚也在", ["厨师"], undefined]);
    assert.deepEqual((await admin("select kind from room_private.sendings order by kind")).map(({ kind }) => kind), ["", "role"]);
    const left = () => admin(`select p.oid::regprocedure::text name from pg_proc p where p.proname in ('is_today','player_ids','seats_of','notes_room_floor','notes_room_play')
      union all select c.relname from pg_class c where c.relname in ('floors','calls','ballots','hands')`);
    assert.deepEqual(await left(), []);
    assert.equal(await boardFilter(), filterBefore, "圆桌的字段也改回去了");
    assert.deepEqual(await ready(), [false, false, false]);
    await run(migration);
    await st.open();
    assert.equal((await st.nominate(GUEST[0], 2)).call.state, "pending");

    // 只回滚阶段 3 的那一份：提名和举手照常；前两份的回滚把这一份一起去掉，不留下用不了的函数。
    await run(rollbackOf("room_notes_tells"));
    assert.equal((await st.see(GUEST[0])).call.state, "pending");
    await run(read(TELLS));
    for (const [name, files] of [["room_letters", [LETTERS, TELLS]], ["room_seats", [SEATS, LETTERS, TELLS]]]) {
      await run(rollbackOf(name));
      assert.deepEqual(await left(), [], name);
      assert.equal(await boardFilter(), name === "room_seats" ? undefined : filterBefore, name + "：圆桌的字段也回到座位那一份里的样子");
      assert.deepEqual(await ready(), [false, false, false], name);
      for (const file of files) await run(read(file));
      await run(migration);
    }
    const again = await openRoom(1);
    await again.ballot(2);
    assert.equal((await again.hand(GUEST[0], true)).ballot.up, true);
  },
};

async function prepare() {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 30) i;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true) = 'true') $$;
    grant usage on schema auth to anon, authenticated;
    create schema realtime;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ select $$;`);
  // 缺前面的迁移：用中文说清楚先执行哪几份，什么也不改。
  const refuses = async (pattern) => {
    await rejects(db.exec(migration), pattern);
    await db.exec("rollback");
    assert.deepEqual(await admin("select proname from pg_proc where proname in ('notes_room_floor','notes_room_play','is_today')"), []);
  };
  const [seats, letters, tells] = [/请先执行 20261224000000_room_seats\.sql（座位）、20261225000000_room_letters\.sql/, /请先执行 20261225000000_room_letters\.sql（手机发身份）和 20261226000000/,
    /请先执行 20261226000000_room_notes_tells\.sql（自己的对局和夜间信息），再执行这一份/];
  await refuses(seats);
  assert.deepEqual(await ready(), [false, false, false], "确认语句：什么也没执行，也不报错");
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (!file.includes("purge") && file < SEATS) await db.exec(read(file));
  }
  await refuses(seats);
  await db.exec(read(SEATS));
  await refuses(letters);
  await db.exec(read(LETTERS));
  await refuses(tells);
  await db.exec(read(TELLS));
  assert.deepEqual(await ready(), [false, false, false], "确认语句：这一份还没执行");
  filterBefore = await boardFilter();
  // 就算数据库默认把新表开放给大家，这几张表也没人能直接读。
  await run("alter default privileges in schema room_private grant all on tables to anon, authenticated;");

  // 执行前就开着的房间：认领、笔记都留着，执行之后就能用。
  const next = { turn: 100 };
  const { room } = await host(HOST, "create", null, { page: "tab-1", turn: 1, board: board(people()) });
  await phone(GUEST[0], "claim", room, { seat: 1, name: "甲", layout: 1 });
  await phone(GUEST[0], "save", room, { memo: "升级前写的" });
  await run(migration);
  assert.deepEqual(await ready(), [true, true, true], "确认语句：执行好了");
  await run(read(SEATS));
  assert.deepEqual(await ready(), [true, true, false], "确认语句：单独重跑「座位」，圆桌的字段变回去了");
  await run(migration);
  assert.deepEqual(await ready(), [true, true, true], "确认语句：再执行一次这一份就好");
  const act = (action, payload) => floor(HOST, action, room, { page: "tab-1", turn: ++next.turn, ...payload });
  const ballot = id();
  await act("open", { day: 1, marks: MARKS });
  await act("ballot", { id: ballot, day: 1, nomination: "n", caller: "secret-1", target: "secret-2" });
  await play(GUEST[0], "hand", room, { ballot, up: true, version: 0 });
  // 重复执行这一份和前三份，正在进行的都在，手机也不用改用别的函数。
  for (const file of [migration, read(SEATS), read(LETTERS), read(TELLS), migration]) await run(file);
  const seen = await play(GUEST[0], "state", room);
  assert.deepEqual([seen.mine.memo, seen.tells, seen.floor.open, seen.floor.ballot.up], ["升级前写的", true, true, true]);

  const functions = await admin(`select p.oid::regprocedure::text name, array_to_string(p.proconfig,';') config, p.prosecdef definer
    from pg_proc p where p.proname in ('is_today','player_ids','seats_of','notes_room_floor','notes_room_play')`);
  assert.equal(functions.length, 5);
  for (const who of ["anon", "authenticated"]) assert.equal((await admin("select has_function_privilege($1,'room_private.public_board(jsonb)','execute') may", [who]))[0].may, false);
  for (const { name, config, definer } of functions) {
    assert.equal(config, 'search_path=""', name);
    const may = async (who) => (await admin("select has_function_privilege($1,$2,'execute') may", [who, name]))[0].may;
    assert.deepEqual([definer, await may("anon"), await may("authenticated")], /notes_room_play/.test(name) ? [true, true, true]
      : /notes_room_floor/.test(name) ? [true, false, true] : [false, false, false], name);
  }
  for (const who of ["anon", "authenticated"]) for (const table of ["floors", "calls", "ballots", "hands"]) {
    assert.equal((await admin("select has_table_privilege($1,$2,'select,insert,update,delete') may", [who, "room_private." + table]))[0].may, false, `${who} ${table}`);
    assert.equal((await admin("select relrowsecurity r from pg_class where oid = $1::regclass", ["room_private." + table]))[0].r, true, table);
  }
}

let failed = 0;
try {
  await prepare();
  for (const [name, check] of Object.entries(checks)) {
    try {
      await admin("delete from public.notes_rooms"); // 每账号最多 10 个房间
      await check();
    } catch (error) {
      failed += 1;
      await db.exec("rollback").catch(() => {});
      console.error(`✗ ${name}\n  ${String(error.stack).split("\n").slice(0, 12).join("\n  ")}${error.where ? "\n  " + error.where : ""}`);
    }
  }
} catch (error) {
  failed += 1;
  console.error("✗ setup\n ", error.message, error.detail || "", error.where || "", String(error.stack).split("\n").slice(1, 4).join("\n"));
} finally {
  await db.close();
}
if (failed) process.exitCode = 1;
else console.log("Room votes OK");

// 多人房间：通知、等候室和公开举手（supabase/migrations/20261228000000_room_live.sql）。逐种动作核对每个频道响了几次：私密的动作
// 房间频道必须是 0，被瞒着的人和别人一样；换座位、退出、被释放、重新认领以后旧频道再也不响；通知发不出去时原来的操作照常；
// 等候室和公开举手的规则；缺前面的迁移、重复执行、总开关和每一段回滚。
// 只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-room-push.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const BEFORE = { room_seats: "20261224000000_room_seats.sql", room_letters: "20261225000000_room_letters.sql",
  room_notes_tells: "20261226000000_room_notes_tells.sql", room_votes: "20261227000000_room_votes.sql" };
const LIVE = "20261228000000_room_live.sql";
const read = (file) => fs.readFileSync("supabase/migrations/" + file, "utf8");
const migration = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : read(LIVE);
const docs = fs.readFileSync("docs/rooms.md", "utf8");
const sqlOf = (mark) => docs.match(new RegExp(`<!-- ${mark} -->\\s*\`\`\`sql\\r?\\n([\\s\\S]*?)\`\`\``))[1];
const rollbackOf = (name) => sqlOf("rollback:" + name);
/** docs/rooms.md 里的确认语句，照原样执行。 */
const ready = async () => Object.values((await admin(sqlOf("ready:room_live")))[0]);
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
const rpc = (name) => async (n, action, room, payload = {}) => {
  await login(n);
  return value(`public.${name}($1,$2,$3)`, [action, room, payload]);
};
const host = rpc("notes_room_host");
const send = rpc("notes_room_send");
const tell = rpc("notes_room_tell");
const setup = rpc("notes_room_setup");
const floor = rpc("notes_room_floor");
const live = rpc("notes_room_live");
const play = rpc("notes_room_play");
const visit = rpc("notes_room_visit");
const old = async (n, action, room, chosen = null, message = null) => {
  await login(n);
  return value("public.notes_room($1,$2,null,$3,$4)", [action, room, chosen, message]);
};
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const people = (order = [1, 2, 3, 4, 5]) => order.map((who, index) =>
  ({ id: "secret-" + who, seat: index + 1, name: NAMES[who - 1] || "旅" + who, dead: false, vote: false }));
const id = () => crypto.randomUUID();
const SCRIPT = { match: "game-1", residents: 5, script: { mode: "script", id: "s001", name: "暗流涌动", roles: [], fabled: [] }, travellers: {} };

/** 从上次叫它到现在，哪个频道响了几次：{ room, host, 几号: 次数 }；认不出是谁的写在 lost 里。 */
async function rings(st) {
  const signals = await admin("delete from realtime.signals returning *");
  const [{ names }] = await admin(`select jsonb_object_agg(t.topic, t.name) names from (
    select room_private.line(n.line, k) topic, k name from public.notes_rooms n, unnest('{room,host}'::text[]) k where n.code = $1
    union all select room_private.line(n.line, s.claim::text), s.seat::text from public.notes_rooms n join public.notes_seats s on s.room = n.code where n.code = $1) t`, [st.room]);
  const heard = {};
  for (const { body, event, topic, private: isPrivate } of signals) {
    assert.deepEqual([body, event, isPrivate], [{}, "changed", false], "通知里没有内容");
    const name = names?.[topic] || "lost";
    heard[name] = (heard[name] || 0) + 1;
  }
  return heard;
}

/** 一间开着的房间：说书人的页面 tab-1，前几台手机按顺序坐在 1、2、3 …… 号。 */
async function openRoom(phones = 0, when = [true, 1]) {
  let turn = 0, table = people();
  const st = { room: null, next: () => { turn += 1; return turn; },
    async publish(players = table, extra = {}) {
      table = players;
      const [day, number] = when;
      const result = await host(HOST, st.room ? "publish" : "create", st.room, { page: "tab-1", turn: st.next(),
        board: { day, number, highest: 0, threshold: 3, end: 0, left: 0, players, ...extra } });
      st.room ??= result.room;
      return result;
    },
    async phase(day, number) {
      when = [day, number];
      await st.publish();
    },
    write: (call, action, payload = {}) => call(HOST, action, st.room, { page: "tab-1", turn: st.next(), ...payload }),
    async sit(n, seat) {
      const { board, layout } = await visit(n, "state", st.room);
      return visit(n, "claim", st.room, { seat, name: board.players[seat - 1].name, layout });
    },
    see: (n, payload) => visit(n, "state", st.room, payload),
    claimOf: async (seat) => (await admin("select claim from public.notes_seats where room = $1 and seat = $2", [st.room, seat]))[0]?.claim,
    async items(...seats) {
      return Promise.all(seats.map(async (seat) => ({ claim: await st.claimOf(seat), player: table[seat - 1].id })));
    },
    async role(content, ...seats) {
      return st.write(send, "send", { items: (await st.items(...seats)).map((item, index) => ({ ...item, content: Array.isArray(content) ? content[index] : content })) });
    },
    tell: async (slot, ...seats) => st.write(tell, "send", { slot, number: 1, text: "你得知 2 号是厨师。", to: await st.items(...seats) }),
    async nominate(n, seat, call = id()) {
      const { board, layout, mine } = await st.see(n);
      return visit(n, "nominate", st.room, { id: call, day: board.number, seat, name: board.players[seat - 1].name, layout, claim: mine.claim });
    },
    async ballot(target, ballot = id()) {
      await st.write(floor, "ballot", { id: ballot, day: when[1], nomination: "n-1", caller: "secret-1", target: "secret-" + target });
      return ballot;
    },
    async hand(n, up) {
      const { mine, floor: { ballot } } = await st.see(n);
      return visit(n, "hand", st.room, { ballot: ballot.id, up, version: ballot.version, claim: mine.claim });
    },
    rings: () => rings(st),
  };
  await st.publish();
  for (let index = 0; index < phones; index += 1) await st.sit(GUEST[index], index + 1);
  await rings(st);
  return st;
}
const SLOT = "a".repeat(32), SLOT2 = "b".repeat(32);

const checks = {
  // ---------------------------------------------------------------------------------------------------
  // 谁听得到什么

  async "the channel names: who gets which, and nothing to guess them from"() {
    const st = await openRoom(2);
    const other = await openRoom(1);
    const nobody = await st.see(ANON);
    assert.equal(nobody.lines.length, 1, "没坐下的只有房间那一个");
    const [first, second] = [await st.see(GUEST[0]), await st.see(GUEST[1])];
    assert.deepEqual([first.lines.length, second.lines.length], [2, 2]);
    assert.deepEqual([first.lines[0], second.lines[0], (await st.see(GUEST[3])).lines], [nobody.lines[0], nobody.lines[0], nobody.lines], "房间那一个大家都一样");
    const { line } = await live(HOST, "look", st.room);
    const all = [...first.lines, second.lines[1], line, ...(await other.see(GUEST[0])).lines, (await live(HOST, "look", other.room)).line];
    assert.equal(new Set(all).size, 7, "每间房、每次认领、说书人都不同");
    for (const name of all) assert.match(name, /^room-[0-9a-f]{32}$/, "看名字分不出是哪一种");
    // 除了自己的那几个，别的从哪里都拿不到；算名字用的随机值更是谁也没有。
    const [{ line: secret }] = await admin("select line from public.notes_rooms where code = $1", [st.room]);
    const told = JSON.stringify([nobody, first, await play(GUEST[0], "state", st.room), await host(HOST, "seats", st.room), await send(HOST, "list", st.room),
      await tell(HOST, "list", st.room), await floor(HOST, "list", st.room), await live(HOST, "look", st.room), await old(ANON, "read", st.room), await setup(GUEST[0], "read", st.room)]);
    assert.ok(!told.includes(secret) && !told.includes(second.lines[1]));
    assert.ok(!JSON.stringify([nobody, first, second]).includes(line), "手机拿不到说书人的");
    for (const n of [OTHER, GUEST[0]]) await rejects(live(n, "look", st.room), n === OTHER ? /unavailable/ : /account required/);
    await rejects(live(ANON, "look", st.room), { code: "42501" });
    for (const who of ["anon", "authenticated"]) {
      assert.equal((await admin("select has_table_privilege($1,'public.notes_rooms','select') may", [who]))[0].may, false);
    }
  },

  async "what rings where: only what the listener would find anyway"() {
    const st = await openRoom();
    const heard = async (what, expected) => assert.deepEqual(await st.rings(), expected, what);
    await st.publish();
    await heard("心跳：什么也没变", {});
    await st.publish(people(), { end: 12345 });
    await heard("圆桌变了", { room: 1 });
    await st.sit(GUEST[0], 1);
    await heard("认领", { room: 1, host: 1 });
    for (const [index, n] of GUEST.slice(1).entries()) await st.sit(n, index + 2);
    await st.rings();
    await visit(GUEST[0], "save", st.room, { memo: "只有我自己看的" });
    await st.see(GUEST[0]);
    await st.see(ANON);
    await heard("保存私人笔记、刷新", {});
    await st.write(setup, "write", SCRIPT);
    await heard("座位表：不在等候室时要坐下的人自己去读", {});

    // 发身份：每人自己的那一个响一次，房间一次也没有。
    await st.role({ name: "厨师", ability: "……" }, 1, 2, 3, 4, 5);
    await heard("给大家发身份", { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 });
    await st.role({ name: "共情者" }, 5);
    await heard("只重发给 5 号", { 5: 1 });
    await st.tell(SLOT, 3);
    await heard("夜间信息只发给 3 号", { 3: 1 });
    await st.tell(SLOT, 3, 4);
    await heard("这一步重发给 3、4 号", { 3: 1, 4: 1 });
    const { letters } = await st.see(GUEST[2]);
    await heard("只是看", {});
    await st.see(GUEST[2], { letters: letters.map((letter) => letter.id) });
    await heard("手机收到了", { host: 1 });
    await st.see(GUEST[2], { letters: letters.map((letter) => letter.id), seen: letters.map((letter) => letter.id) });
    await heard("看过了", { host: 1 });
    await st.see(GUEST[2], { letters: letters.map((letter) => letter.id), seen: letters.map((letter) => letter.id) });
    await heard("再报一遍", {});
    await st.write(send, "recall", { claim: await st.claimOf(5) });
    await heard("撤回 5 号的身份", { 5: 1 });
    await st.write(send, "recall", { claim: await st.claimOf(5) });
    await heard("没有可撤回的", {});
    await st.write(tell, "recall", { slot: SLOT });
    await heard("撤回这一步", { 3: 1, 4: 1 });

    // 提名和举手
    await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
    await heard("开放手机提名", { room: 1 });
    await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
    await heard("再说一遍，没有变", {});
    const call = id();
    await st.nominate(GUEST[1], 3, call);
    await heard("2 号用手机提名", { host: 1, 2: 1 });
    await st.nominate(GUEST[1], 3, call);
    await heard("没等到回答，又发一次", {});
    await visit(GUEST[1], "withdraw", st.room, { id: call, claim: await st.claimOf(2) });
    await heard("收回", { host: 1, 2: 1 });
    const [taken, declined] = [id(), id()];
    await st.nominate(GUEST[1], 3, taken);
    await st.nominate(GUEST[3], 3, declined);
    await st.rings();
    await st.write(floor, "answer", { id: taken, ok: true });
    await heard("说书人确认", { host: 1, 2: 1 });
    await st.write(floor, "answer", { id: declined, ok: false });
    await heard("说书人不采用", { host: 1, 4: 1 });
    const ballot = await st.ballot(3);
    await heard("开始举手", { room: 1 });
    await st.see(GUEST[0]);
    await heard("手机收到这次举手", { host: 1 });
    await st.see(GUEST[0]);
    await heard("再看一眼", {});
    await st.see(GUEST[1]);
    await st.rings();
    await st.hand(GUEST[1], true);
    await heard("举手", { host: 1, 2: 1 });
    await st.hand(GUEST[1], true);
    await heard("已经举着", {});
    await st.hand(GUEST[1], false);
    await heard("放下", { host: 1, 2: 1 });
    await st.write(floor, "lock", { id: ballot });
    await heard("锁定", { room: 1 });
    await st.write(floor, "finish", { id: ballot });
    await heard("记入", { room: 1 });
    await st.write(floor, "close");
    await heard("停止手机提名", { room: 1 });

    await host(HOST, "lock", st.room, { open: false });
    await heard("停止认领", { room: 1 });
    await st.publish();
    await st.rings();
    await admin("update public.notes_rooms set seen = now() - interval '40 seconds', beat_at = now() - interval '40 seconds' where code = $1", [st.room]);
    await heard("离线太久", {});
    await st.publish();
    await heard("说书人又连上了：手机上写着他离线", { room: 1 });
    await host(HOST, "open", st.room, { page: "tab-2", turn: 1, board: { day: true, number: 1, highest: 0, threshold: 3, end: 0, left: 0, players: people() }, force: true });
    await heard("换到另一个页面同步", {});
    assert.deepEqual((await admin("select room_private.line(line,'room') room, room_private.line(line,'host') host from public.notes_rooms where code = $1", [st.room])).length, 1);
    const [names] = await admin("select room_private.line(line,'room') room, room_private.line(line,'host') host from public.notes_rooms where code = $1", [st.room]);
    await old(HOST, "close", st.room);
    assert.deepEqual((await admin("delete from realtime.signals returning topic")).map(({ topic }) => topic).sort(), [names.room, names.host].sort(), "关房：大家和说书人的别的页面各一次");
  },

  async "nobody can tell who is being fooled, or that somebody got something"() {
    const st = await openRoom(5);
    // 酒鬼、疯子、绮月、提线木偶收到的是他以为的角色；数据库看不出来，响的次数和顺序也一样。
    const contents = ["厨师", "共情者", "小恶魔", "守夜人", "占卜师"].map((name) => ({ name }));
    await st.role(contents, 1, 2, 3, 4, 5);
    assert.deepEqual(await st.rings(), { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 });
    // 别人收到、看过、提名、举手的前后，旁人拿到的整个回答一字不差。
    await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
    await st.ballot(3);
    for (const n of GUEST) await st.see(n);
    const others = async () => JSON.stringify([await st.see(GUEST[4]), await st.see(ANON)]);
    const before = await others();
    const stamps = () => admin(`select 'rooms' t, xmin::text from public.notes_rooms union all select 'seats', string_agg(xmin::text, ',' order by seat) from public.notes_seats
      union all select 'floors', xmin::text from room_private.floors union all select 'ballots', xmin::text from room_private.ballots`);
    const rows = await stamps();
    await st.rings();
    const { letters } = await st.see(GUEST[0]);
    const steps = {
      "发": () => st.tell(SLOT2, 1), "重发": () => st.tell(SLOT2, 1),
      "收到": () => st.see(GUEST[0], { letters: letters.map((letter) => letter.id) }),
      "看过": () => st.see(GUEST[0], { seen: letters.map((letter) => letter.id) }),
      "撤回": () => st.write(tell, "recall", { slot: SLOT2 }),
      "提名": () => st.nominate(GUEST[0], 2), "举手": () => st.hand(GUEST[0], true), "放下": () => st.hand(GUEST[0], false),
    };
    for (const [what, step] of Object.entries(steps)) {
      await step();
      const heard = await st.rings();
      assert.deepEqual([heard.room, heard.lost, heard[5]], [undefined, undefined, undefined], what + "：只有他和说书人");
      assert.equal(await others(), before, what + "：旁人的回答一字不差");
      assert.deepEqual(await stamps(), rows, what + "：公开的四张表没有动过");
    }
  },

  // 换座位、退出、被释放、重新认领以后，原来的频道再也不响；说书人换座时跟着人走。
  async "an ended claim's channel never rings again"() {
    const st = await openRoom(3);
    const lineOf = async (n) => (await st.see(n)).lines[1];
    const quiet = async (line, what) => {
      const signals = await admin("delete from realtime.signals returning topic");
      assert.ok(signals.every(({ topic }) => topic !== line), what);
    };
    await st.role({ name: "厨师" }, 1, 2, 3);
    await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
    const left = id();
    await st.nominate(GUEST[0], 2, left);
    const first = await lineOf(GUEST[0]);
    await st.rings();

    // 说书人换座：频道跟着人走，不是跟着号码。
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual(await st.rings(), { room: 1, host: 1 });
    assert.equal(await lineOf(GUEST[0]), first);
    await st.role({ name: "图书管理员" }, 2);
    assert.deepEqual((await admin("delete from realtime.signals returning topic")).map(({ topic }) => topic), [first], "发给现在坐 2 号的甲");

    // 自己换座位：手上有身份，换的那一下原来的频道也不响。
    await st.sit(GUEST[0], 4);
    await quiet(first, "换座位的那一刻");
    const second = await lineOf(GUEST[0]);
    assert.notEqual(second, first);
    await st.write(floor, "answer", { id: left, ok: false });
    await quiet(first, "说书人答复了换座之前的提名");
    await st.sit(GUEST[4], 2);
    await quiet(first, "别人坐到他原来的座位上");
    await st.role({ name: "僧侣" }, 2, 4);
    const heard = (await admin("delete from realtime.signals returning topic")).map(({ topic }) => topic);
    assert.ok(heard.length === 2 && heard.includes(second) && !heard.includes(first), "新坐下的人用的是另一个频道");

    // 释放、退出；重新坐回去也是新的。
    for (const [n, seat, end] of [[GUEST[0], 4, async () => host(HOST, "release", st.room, { claim: await st.claimOf(4) })], [GUEST[2], 3, () => visit(GUEST[2], "leave", st.room)]]) {
      const before = await lineOf(n);
      await st.rings();
      await end();
      await quiet(before, "结束认领的那一刻");
      assert.equal((await st.see(n)).lines.length, 1, "只剩房间那一个");
      await st.sit(n, seat);
      await st.role({ name: "士兵" }, seat);
      await quiet(before, "重新认领之后");
      assert.notEqual(await lineOf(n), before);
    }
    // 旅行者离场：人和认领都没了。
    const gone = await lineOf(GUEST[2]);
    await st.publish(people([2, 1, 6, 4, 5]));
    await quiet(gone, "玩家被移除");
  },

  // ---------------------------------------------------------------------------------------------------
  // 通知出问题时，原来的操作照常

  async "everything still works when notifications cannot be sent"() {
    const drive = async (what) => {
      const st = await openRoom(2);
      await st.role({ name: "厨师" }, 1, 2);
      await st.tell(SLOT, 1);
      const { letters } = await st.see(GUEST[0]);
      assert.equal(letters.length, 2, what);
      await st.see(GUEST[0], { seen: letters.map((letter) => letter.id) });
      assert.equal((await send(HOST, "list", st.room)).claims[0].role.seen, true, what);
      await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
      assert.equal((await st.nominate(GUEST[0], 2)).floor.call.state, "pending", what);
      const ballot = await st.ballot(2);
      assert.equal((await st.hand(GUEST[0], true)).floor.ballot.up, true, what);
      assert.deepEqual((await st.write(floor, "lock", { id: ballot })).ballot.hands.map(({ up }) => up), [true], what);
      await st.write(floor, "finish", { id: ballot });
      assert.equal((await visit(GUEST[1], "leave", st.room)).mine, undefined, what);
      assert.equal((await host(HOST, "release", st.room, { claim: await st.claimOf(1) })).seats[0].claim, null, what);
      await st.publish(people([2, 1, 3, 4, 5]));
      await old(HOST, "close", st.room);
      await rejects(st.see(ANON), /unavailable/);
    };
    await run("alter schema realtime rename to realtime_off");
    await run("create schema realtime; create table realtime.signals(body jsonb, event text, topic text, private boolean)");
    await drive("没有 realtime.send（项目没开 Realtime）");
    await run("create function realtime.send(jsonb,text,text,boolean) returns void language plpgsql as $$ begin raise exception 'quota'; end $$");
    await drive("realtime.send 报错");
    await run("drop schema realtime cascade; alter schema realtime_off rename to realtime");
    assert.deepEqual(await admin("select * from realtime.signals"), []);
    await drive("恢复以后");
  },

  async "one statement turns all of it off, and on again"() {
    const st = await openRoom(2);
    await run(sqlOf("push:off"));
    for (const n of [ANON, GUEST[0]]) assert.deepEqual((await st.see(n)).lines, [], "手机不再连");
    assert.deepEqual(await live(HOST, "look", st.room), { waiting: false, hands: false }, "说书人也是");
    await st.role({ name: "厨师" }, 1, 2);
    await st.sit(GUEST[2], 3);
    await st.publish(people(), { end: 5 });
    assert.deepEqual(await admin("select * from realtime.signals"), []);
    assert.equal((await st.see(GUEST[0])).letters.length, 1, "内容照常");
    for (const who of ["anon", "authenticated"]) assert.equal((await admin("select has_function_privilege($1,'room_private.push_on()','execute') may", [who]))[0].may, false);
    assert.deepEqual(await ready(), [true, true, true, true, false], "确认语句看得出是关着的");
    await run(sqlOf("push:on"));
    assert.equal((await st.see(GUEST[0])).lines.length, 2);
    await st.role({ name: "厨师" }, 1);
    assert.deepEqual(await st.rings(), { 1: 1 });
    assert.deepEqual(await ready(), [true, true, true, true, true]);
  },

  // ---------------------------------------------------------------------------------------------------
  // 等候室

  async "the waiting room: only when asked for, and it never comes back"() {
    const st = await openRoom(1, [false, 1]);
    assert.equal("lobby" in await st.see(ANON), false, "旧页面开的、没说要等的房间照旧");
    await rejects(live(HOST, "wait", st.room, { page: "tab-1", turn: st.next() }), /invalid action/);
    assert.deepEqual((({ waiting, refused }) => [waiting, refused])(await st.write(live, "wait", { on: true })), [true, undefined]);
    assert.deepEqual(await st.rings(), { room: 1 });
    assert.deepEqual((await st.see(ANON)).lobby, {}, "剧本还没发来");
    await st.write(setup, "write", SCRIPT);
    assert.deepEqual(await st.rings(), { room: 1 }, "剧本名来了");
    const { residents, ...rest } = SCRIPT;
    await st.write(setup, "write", { ...rest, residents: 4, travellers: { "secret-5": "" } });
    assert.deepEqual(await st.rings(), {}, "手机上写着的没有变");
    for (const n of [ANON, GUEST[0], GUEST[3]]) assert.deepEqual((await st.see(n)).lobby, { mode: "script", name: "暗流涌动" }, "大家看到的一样");
    assert.equal("lobby" in await play(GUEST[0], "state", st.room), false, "没更新的旧手机照旧看圆桌");
    // 等着的时候可以认领、发身份。
    await st.sit(GUEST[1], 2);
    await st.role({ name: "厨师" }, 1, 2);
    assert.deepEqual(await st.rings(), { room: 1, host: 1, 1: 1, 2: 1 });
    // 没坐满也能开始；开始以后还能认领。
    assert.equal((await st.write(live, "wait", { on: false })).waiting, false);
    assert.deepEqual(await st.rings(), { room: 1 });
    assert.equal("lobby" in await st.see(ANON), false);
    assert.equal((await st.sit(GUEST[2], 3)).mine.seat, 3);

    // 忘了点「开始对局」：进到第 1 天就结束，撤销回第 1 夜也不再回来。
    await st.write(live, "wait", { on: true });
    await st.phase(true, 1);
    assert.equal("lobby" in await st.see(ANON), false);
    await st.phase(false, 1);
    assert.equal("lobby" in await st.see(ANON), false, "撤销回第 1 夜");
    assert.equal((await live(HOST, "look", st.room)).waiting, false);
    await st.phase(false, 2);
    assert.deepEqual((({ waiting, refused }) => [waiting, refused])(await st.write(live, "wait", { on: true })), [false, "started"]);
    // 旧的说书人页面把圆桌改到白天，也一样结束。
    const late = await openRoom(0, [false, 1]);
    await late.write(live, "wait", { on: true });
    await admin("update public.notes_rooms set beat_at = now() - interval '40 seconds' where code = $1", [late.room]);
    await login(HOST);
    await value("public.notes_room('publish',$1,$2,null,null)", [late.room, { day: true, number: 1, highest: 0, threshold: 3, end: 0, left: 0, players: people() }]);
    assert.equal((await live(HOST, "look", late.room)).waiting, false);
  },

  async "only the page that syncs may start or open the hands, and late requests do nothing"() {
    const st = await openRoom(1, [false, 1]);
    const turn = st.next();
    await st.write(live, "wait", { on: true });
    await st.write(live, "wait", { on: false });
    assert.deepEqual(await live(HOST, "wait", st.room, { page: "tab-1", turn, on: true }), { stale: true }, "晚到的不能把等候室又打开");
    assert.deepEqual(await live(HOST, "wait", st.room, { page: "tab-9", turn: 99, on: true }), { superseded: true });
    assert.equal((await live(HOST, "look", st.room)).waiting, false);
    await rejects(live(HOST, "start", st.room, { page: "tab-1", turn: 100, on: true }), /invalid action/);
    await rejects(live(HOST, null, st.room, { page: "tab-1", turn: 100, on: true }), /invalid action/);
    await rejects(live(HOST, "wait", st.room, { page: "tab-1", on: true }), /invalid turn/);
    for (const n of [OTHER, GUEST[0]]) await rejects(live(n, "hands", st.room, { page: "tab-1", turn: 100, on: true }), n === OTHER ? /unavailable/ : /account required/);
    await admin("update public.notes_rooms set expires = now() where code = $1", [st.room]);
    for (const action of ["look", "wait"]) await rejects(live(HOST, action, st.room, { page: "tab-1", turn: 101, on: true }), /unavailable/);
    await rejects(st.see(ANON), /unavailable/);
  },

  // ---------------------------------------------------------------------------------------------------
  // 公开举手

  async "public hands: off by default, never changed in the middle of a vote"() {
    const st = await openRoom(3);
    let ballot = await st.ballot(2);
    for (const n of GUEST.slice(0, 3)) await st.see(n);
    await st.hand(GUEST[0], true);
    for (const n of [ANON, GUEST[0], GUEST[1]]) assert.equal("hands" in await st.see(n), false, "关着时没有这一项");
    assert.ok(!JSON.stringify(await st.see(GUEST[1])).includes('"up":true'), "也看不出别处有人举手");
    await st.rings();
    const refusal = async (on) => (({ refused, hands }) => [refused, hands])(await st.write(live, "hands", { on }));
    assert.deepEqual(await refusal(true), ["voting", false], "已经举了的不能中途让人看见");
    await st.write(floor, "lock", { id: ballot });
    assert.deepEqual(await refusal(true), ["voting", false], "锁定以后、记入之前也不行");
    await st.write(floor, "finish", { id: ballot });
    await st.rings();
    assert.deepEqual(await refusal(true), [undefined, true]);
    assert.deepEqual(await st.rings(), { room: 1 });
    assert.equal("hands" in await st.see(ANON), false, "没有在举手");

    ballot = await st.ballot(3);
    assert.deepEqual((await st.see(GUEST[1])).hands, [], "举手之前手机就知道大家都看得到");
    for (const n of [GUEST[0], GUEST[2]]) await st.see(n);
    await st.rings();
    await st.hand(GUEST[2], true);
    assert.deepEqual(await st.rings(), { room: 1, host: 1, 3: 1 });
    await st.hand(GUEST[0], true);
    for (const n of [ANON, GUEST[1], GUEST[4]]) assert.deepEqual((await st.see(n)).hands, [1, 3], "大家看到的一样");
    assert.equal("hands" in await play(GUEST[1], "state", st.room), false, "没更新的旧手机没有这一项");
    await st.hand(GUEST[2], false);
    assert.deepEqual((await st.see(ANON)).hands, [1]);
    assert.deepEqual(await refusal(false), ["voting", true]);
    // 换座跟着人走；离开的不算；锁定以后就是那一刻的。
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual((await st.see(ANON)).hands, [2]);
    await st.hand(GUEST[1], true);
    await visit(GUEST[1], "leave", st.room);
    assert.deepEqual((await st.see(ANON)).hands, [2]);
    await st.write(floor, "lock", { id: ballot });
    await host(HOST, "release", st.room, { claim: await st.claimOf(2) });
    assert.deepEqual((await st.see(ANON)).hands, [2], "和说书人核对的是同一份");
    await st.phase(false, 2);
    assert.equal("hands" in await st.see(ANON), false, "入夜就没有了");
    await st.write(floor, "cancel", { id: ballot });
    assert.deepEqual(await refusal(false), [undefined, false]);
  },

  async "the phone's answer is the one from before, with nothing changed and nothing else added"() {
    const st = await openRoom(2);
    await st.role({ name: "厨师" }, 1);
    await st.ballot(2);
    for (const n of [ANON, GUEST[0], GUEST[1], GUEST[4], HOST]) {
      await st.see(n);
      const [before, now] = [await play(n, "state", st.room), await st.see(n)];
      const { lines, ...rest } = now;
      assert.deepEqual(rest, before);
      assert.ok(Array.isArray(lines));
    }
    assert.deepEqual((await visit(GUEST[0], "save", st.room, { memo: "记一笔" })).mine.memo, "记一笔");
    await rejects(visit(ANON, "save", st.room, { memo: "x" }), /identity required/);
    await rejects(visit(GUEST[0], "peek", st.room), /invalid action/);
    await rejects(visit(GUEST[0], "state", id()), /unavailable/);
  },

  // ---------------------------------------------------------------------------------------------------
  // docs/rooms.md 里的回滚：每一段都把这一份一起去掉，回到那个阶段的样子；之后可以重新执行。

  async "rolling back, each of them, and running it again"() {
    const files = Object.entries(BEFORE);
    for (const [name, sql] of [["迁移", migration], ["回滚", rollbackOf("room_live")]]) await locksFirst(sql, name);
    for (const name of ["room_live", ...Object.keys(BEFORE).reverse()]) {
      const st = await openRoom(1);
      await visit(GUEST[0], "save", st.room, { memo: "回滚也在" });
      await st.write(live, "hands", { on: true });
      await run(rollbackOf(name));
      assert.deepEqual(await leftovers(), [], name + "：不留下触发器、函数和列");
      assert.deepEqual((await ready()).slice(0, 3), [false, false, false], name);
      await admin("delete from realtime.signals");
      const kept = name === "room_live" ? files.length : files.findIndex(([key]) => key === name);
      const phone = { room_seats: (n, action, room) => old(n, "read", room), room_letters: rpc("notes_room_guest"), room_votes: rpc("notes_room_phone") }[name] || play;
      const seen = await phone(GUEST[0], "state", st.room);
      assert.equal(seen.board.players.length, 5, name);
      if (kept) assert.equal(seen.mine.memo, "回滚也在", name);
      if (kept) await host(HOST, "publish", st.room, { page: "tab-1", turn: 90, board: { day: true, number: 2, players: people() } });
      else await old(ANON, "read", st.room);
      assert.deepEqual(await admin("select * from realtime.signals"), [], name + "：不再有通知");
      await admin("delete from public.notes_rooms");
      for (const [, file] of files.slice(kept)) await run(read(file));
      await run(migration);
      assert.deepEqual(await ready(), [true, true, true, true, true], name);
    }
    const again = await openRoom(1);
    await again.role({ name: "厨师" }, 1);
    assert.deepEqual(await again.rings(), { 1: 1 });
  },
};

/** 和 check-room-letters.mjs 里的一样：迁移和回滚在第一次改表之前，已经按先房间、后座位锁好了两张表。 */
async function locksFirst(sql, name) {
  await db.exec("reset role");
  await db.exec(sql.slice(0, sql.search(/^(alter table|update|delete|create table|create trigger|create or replace|drop trigger|drop table|drop function) /m)));
  const held = await db.query(`select c.relname from pg_locks l join pg_class c on c.oid = l.relation
    where l.granted and l.mode = 'AccessExclusiveLock' and c.relname in ('notes_rooms','notes_seats') order by 1`);
  await db.exec("rollback");
  assert.deepEqual(held.rows.map(({ relname }) => relname), ["notes_rooms", "notes_seats"], name + "：改表之前先锁好两张表");
  assert.match(sql, /^lock table public\.notes_rooms, public\.notes_seats /m, name + "：先房间、后座位");
}

const OWN = ["push_on", "line", "ring", "live_changed", "is_first_night", "live_started", "notes_room_live", "notes_room_visit"];
/** 这一份加的东西还剩哪些。 */
const leftovers = async () => (await admin(`select p.proname::text name from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where p.proname = any($1) and s.nspname in ('public','room_private')
  union all select t.tgname::text from pg_trigger t where t.tgname like 'live\\_%'
  union all select a.attname::text from pg_attribute a where a.attrelid = 'public.notes_rooms'::regclass and a.attname in ('line','waiting','hands_open') and not a.attisdropped`, [OWN])).map(({ name }) => name);

async function prepare() {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 30) i;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true) = 'true') $$;
    grant usage on schema auth to anon, authenticated;
    create schema realtime;
    create table realtime.signals(body jsonb, event text, topic text, private boolean);
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ insert into realtime.signals values($1,$2,$3,$4) $$;`);
  // 缺前面的迁移：用中文说清楚先执行哪几份，什么也不改。
  const refuses = async (names) => {
    await rejects(db.exec(migration), (error) => {
      assert.match(error.message, /^请先按顺序执行 .+，再执行这一份。这一次什么也没有改。$/);
      for (const file of Object.values(BEFORE)) assert.equal(error.message.includes(file), names.includes(file), file + "\n" + error.message);
      return true;
    });
    await db.exec("rollback");
    assert.deepEqual((await admin("select proname from pg_proc where proname = any($1)", [OWN.filter((name) => name !== "line")])), []);
  };
  const files = Object.values(BEFORE);
  await refuses(files);
  assert.deepEqual(await ready(), [false, false, false, false, false], "确认语句：什么也没执行，也不报错");
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (!file.includes("purge") && file < files[0]) await db.exec(read(file));
  }
  for (const [index, file] of files.entries()) {
    await refuses(files.slice(index));
    await db.exec(read(file));
  }
  assert.deepEqual(await ready(), [false, false, false, true, false], "确认语句：这一份还没执行");
  await run("alter default privileges in schema room_private grant all on tables to anon, authenticated;");

  // 执行前就开着的房间：什么都留着，执行之后就有通知；每间房的随机值各不相同。
  const boards = { day: false, number: 1, players: people() };
  const [{ room }, second] = [await host(HOST, "create", null, { page: "tab-1", turn: 1, board: boards }), await host(HOST, "create", null, { page: "tab-1", turn: 1, board: boards })];
  await play(GUEST[0], "claim", room, { seat: 1, name: "甲", layout: 1 });
  await run(migration);
  assert.deepEqual(await ready(), [true, true, true, true, true], "确认语句：执行好了");
  assert.equal((await admin("select count(distinct line)::int n from public.notes_rooms"))[0].n, 2);
  const before = await visit(GUEST[0], "state", room);
  assert.deepEqual([before.mine.seat, before.lines.length, "lobby" in before], [1, 2, false], "执行前开的房间没有等候室");
  await live(HOST, "wait", room, { page: "tab-1", turn: 2, on: true });
  await live(HOST, "hands", second.room, { page: "tab-1", turn: 2, on: true });
  // 重复执行这一份和前四份，正在用的都在，频道也不换。
  for (const sql of [migration, ...files.map(read), migration]) await run(sql);
  const after = await visit(GUEST[0], "state", room);
  assert.deepEqual([after.lines, "lobby" in after, (await live(HOST, "look", second.room)).hands], [before.lines, true, true]);
  // 只重跑「座位」或「手机发身份」那一份：圆桌的字段、手机的回答变回去了，确认语句看得出来。
  for (const file of files.slice(0, 2)) {
    await run(read(file));
    assert.deepEqual(await ready(), [true, true, true, false, true], file);
  }
  for (const file of files.slice(2)) await run(read(file));
  assert.deepEqual(await ready(), [true, true, true, true, true]);

  const functions = await admin(`select p.oid::regprocedure::text name, array_to_string(p.proconfig,';') config, p.prosecdef definer
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace where p.proname = any($1) and s.nspname in ('public','room_private')`, [OWN]);
  assert.equal(functions.length, OWN.length);
  for (const { name, config, definer } of functions) {
    assert.equal(config, 'search_path=""', name);
    const may = async (who) => (await admin("select has_function_privilege($1,$2,'execute') may", [who, name]))[0].may;
    assert.deepEqual([await may("anon"), await may("authenticated")], [/notes_room_visit/.test(name), /notes_room_(visit|live)/.test(name)], name);
    assert.equal(definer, /notes_room_|ring|live_/.test(name), name);
  }
  // 每个函数最先用到的表都是房间：和迁移、回滚的锁一个顺序。
  for (const name of ["notes_room_live", "notes_room_visit"]) {
    const [{ body }] = await admin("select prosrc body from pg_proc where proname = $1", [name]);
    assert.equal(body.match(/\b(?:from|join|update|into)\s+((?:public|room_private)\.\w+)/)[1], name === "notes_room_visit" ? "room_private.setups" : "public.notes_rooms", name);
  }
}

let failed = 0;
try {
  await prepare();
  for (const [name, check] of Object.entries(checks)) {
    try {
      await admin("delete from public.notes_rooms"); // 每账号最多 10 个房间
      await admin("delete from realtime.signals");
      await check();
    } catch (error) {
      failed += 1;
      await db.exec("rollback").catch(() => {});
      console.error(`✗ ${name}\n  ${String(error.stack).split("\n").slice(0, 24).join("\n  ")}${error.where ? "\n  " + error.where : ""}`);
    }
  }
} catch (error) {
  failed += 1;
  console.error("✗ setup\n ", error.message, error.detail || "", error.where || "", String(error.stack).split("\n").slice(1, 6).join("\n"));
} finally {
  await db.close();
}
if (failed) process.exitCode = 1;
else console.log("Room push OK");

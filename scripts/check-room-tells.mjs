// 多人房间：玩家建自己的对局用的座位表，和发到手机上的夜间信息（supabase/migrations/20261226000000_room_notes_tells.sql）。谁能写、
// 谁能看，和释放、换座、重认交错时内容不会留下来或到别人手上，条数和长度的上限，晚到的旧请求，缺前面的迁移、重复执行和回滚。
// 只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-room-tells.mjs [另一份迁移文件]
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
const read = (file) => fs.readFileSync("supabase/migrations/" + file, "utf8");
const migration = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : read(TELLS);
const rollbackOf = (name) => fs.readFileSync("docs/rooms.md", "utf8").match(new RegExp(`<!-- rollback:${name} -->\\s*\`\`\`sql\\r?\\n([\\s\\S]*?)\`\`\``))[1];
/** docs/rooms.md 里的确认语句，照原样执行：[座位表, 夜间信息, 手机用的函数是这一份里的]。 */
const ready = async () => {
  const [sql] = fs.readFileSync("docs/rooms.md", "utf8").match(/select to_regprocedure\('public\.notes_room_setup[^;]*;/);
  const [row] = await admin(sql);
  return [row.setup_ready, row.tell_ready, row.phone_ready];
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
const guest = rpc("notes_room_guest");
const send = rpc("notes_room_send");
const phone = rpc("notes_room_phone");
const setup = rpc("notes_room_setup");
const tell = rpc("notes_room_tell");
const old = async (n, action, room) => {
  await login(n);
  return value("public.notes_room($1,$2,null,null,null)", [action, room]);
};
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const people = (order = [1, 2, 3, 4, 5]) => order.map((who, index) =>
  ({ id: "secret-" + who, seat: index + 1, name: NAMES[who - 1] || "旅" + who, dead: false, vote: false }));
const board = (players) => ({ day: true, number: 1, highest: 0, threshold: 3, end: 0, left: 0, players });
const role = (name) => ({ name, type: "townsfolk", alignment: "good", ability: `${name}的能力。` });
const slot = (n) => String(n).padStart(32, "0");
const SCRIPT = { mode: "custom", id: "", name: "自选板子", roles: ["r001", "r002", "r003", "r004", "r005", "r006"], fabled: ["r700"] };
const MATCH = "game-secret-match";
const hash = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 32);

/** 一间开着的房间：说书人的页面 tab-1，前几台手机按顺序坐在 1、2、3 …… 号。 */
async function openRoom(phones = 0) {
  let turn = 0, room = null;
  const next = () => { turn += 1; return turn; };
  const publish = async (players = people(), page = "tab-1", action = room ? "publish" : "create", extra = {}) => {
    const result = await host(HOST, action, room, { page, turn: next(), board: board(players), ...extra });
    room ??= result.room;
    return result;
  };
  await publish();
  const st = {
    room, publish, next,
    async sit(n, seat) {
      const seen = await phone(n, "state", room);
      const { name } = seen.board.players.find((player) => player.seat === seat);
      return phone(n, "claim", room, { seat, name, layout: seen.layout });
    },
    async at(who) {
      const { seats } = await host(HOST, "seats", room);
      const { claim, player } = seats.find((seat) => seat.player === "secret-" + who);
      return { claim, player };
    },
    write: (extra = {}, n = HOST) => setup(n, "write", room, { page: "tab-1", turn: next(), match: MATCH, residents: 5, script: SCRIPT, travellers: {}, ...extra }),
    recall: (what) => tell(HOST, "recall", room, { page: "tab-1", turn: next(), ...what }),
    list: async () => (await tell(HOST, "list", room)).claims,
    /** 说书人看到的这个人的几条：每条是「没收到 / 收到 / 看过」。 */
    async states(who) {
      const { claim } = await st.at(who);
      return (await st.list()).find((item) => item.claim === claim).tells.map(({ got, seen }) => (seen ? "seen" : got ? "got" : "sent"));
    },
  };
  st.tell = async (mark, text, whos, extra = {}) => {
    const to = [];
    for (const who of [whos].flat()) to.push(await st.at(who));
    return tell(HOST, "send", room, { page: "tab-1", turn: next(), slot: slot(mark), day: false, number: 1, text, to, ...extra });
  };
  for (let index = 0; index < phones; index += 1) await st.sit(GUEST[index], index + 1);
  return st;
}
const tells = async (n, room, extra) => ((await phone(n, "state", room, extra)).letters || []).filter(({ kind }) => kind === "tell");
const texts = async (n, room) => (await tells(n, room)).map(({ content }) => content.text);
const count = async () => (await admin("select count(*)::int n from room_private.letters where kind = 'tell'"))[0].n;

const checks = {
  // ---------------------------------------------------------------------------------------------------
  // 建自己的对局

  async "what a seated player gets for their own game"() {
    const st = await openRoom(2);
    assert.deepEqual(await setup(GUEST[0], "read", st.room), { ready: false }, "the storyteller has not sent it yet");
    assert.deepEqual(await st.write({ title: "酒鬼是 3 号", script: { ...SCRIPT, hint: "x" }, storyteller: { bluffs: ["僧侣"] } }), { saved: true });
    const first = await setup(GUEST[0], "read", st.room);
    assert.deepEqual(first, { ready: true, game: hash(MATCH), mine: hash(MATCH + ":secret-1"), script: SCRIPT,
      players: people().map(({ id, seat, name }) => ({ key: hash(`${MATCH}:${id}`), seat, name })) });
    assert.doesNotMatch(JSON.stringify(first), /secret|酒鬼|僧侣/, "no identifiers of the storyteller's game, nothing but what was asked for");
    const [{ content }] = await admin("select content from room_private.setups");
    assert.doesNotMatch(JSON.stringify(content), /酒鬼|僧侣|hint/);
    // 说书人换座、改名：同一个人还是同一个标识，不用再发一份。
    await st.publish(people([3, 2, 1, 4, 5]).map((player) => (player.id === "secret-2" ? { ...player, name: "阿乙" } : player)));
    const moved = await setup(GUEST[0], "read", st.room);
    assert.equal(moved.mine, first.mine);
    assert.deepEqual(moved.players.map(({ key, name }) => [key, name]), [[3, "丙"], [2, "阿乙"], [1, "甲"], [4, "丁"], [5, "戊"]]
      .map(([who, name]) => [hash(`${MATCH}:secret-${who}`), name]));
    // 玩家自己换到别的座位：就是另一名玩家了。
    await st.sit(GUEST[0], 4);
    assert.equal((await setup(GUEST[0], "read", st.room)).mine, hash(MATCH + ":secret-4"));
  },

  async "travellers, and a setup that has not caught up"() {
    const st = await openRoom(1);
    await st.write();
    await st.publish(people([1, 2, 3, 4, 5, 6]));
    assert.deepEqual(await setup(GUEST[0], "read", st.room), { ready: false }, "a traveller nobody has said is one");
    await st.write({ travellers: { "secret-6": "r130", "secret-9": "r131" } });
    const { players } = await setup(GUEST[0], "read", st.room);
    assert.deepEqual(players[5], { key: hash(MATCH + ":secret-6"), seat: 6, name: "旅6", traveller: true, role: "r130" });
    assert.equal(players.length, 6, "somebody who is not at the table is not there");
    await st.publish(people());
    assert.equal((await setup(GUEST[0], "read", st.room)).players.length, 5, "the traveller has left");
    await st.write({ travellers: { "secret-6": "<b>" } });
    await st.publish(people([1, 2, 3, 4, 5, 6]));
    assert.equal((await setup(GUEST[0], "read", st.room)).players[5].role, "");
  },

  async "who may write and read the setup"() {
    const st = await openRoom(2);
    await st.write();
    await rejects(setup(ANON, "read", st.room), { code: "42501" });
    await rejects(setup(ANON, "write", st.room), { code: "42501" });
    for (const n of [GUEST[3], OTHER, HOST]) assert.deepEqual(await setup(n, "read", st.room), { ready: false }, "not seated: " + n);
    await rejects(st.write({}, GUEST[0]), /account required/);
    await rejects(st.write({}, OTHER), /unavailable/);
    await rejects(setup(HOST, "steal", st.room), /invalid action/);
    await phone(GUEST[1], "leave", st.room);
    assert.deepEqual(await setup(GUEST[1], "read", st.room), { ready: false });
    // 别的页面、晚到的旧请求
    assert.deepEqual(await st.write({ page: "tab-2" }), { superseded: true });
    assert.deepEqual(await st.write({ turn: 1, match: "game-late" }), { stale: true });
    assert.equal((await setup(GUEST[0], "read", st.room)).game, hash(MATCH));
    for (const bad of [{ script: null }, { script: { mode: "x" } }, { residents: 0 }, { residents: null }, { travellers: null }, { travellers: [] }, { match: "" }, { match: null },
      { match: "x".repeat(201) }]) {
      await rejects(st.write(bad), /invalid setup/, JSON.stringify(bad));
    }
    await st.write({ script: { mode: "custom", name: "长".repeat(200), roles: ["r1", "r1", "<i>", null, 7, ...Array.from({ length: 400 }, (_, index) => "r" + index)], fabled: "r1", short: true } });
    const { script } = await setup(GUEST[0], "read", st.room);
    assert.deepEqual([script.name.length, script.roles.length, script.roles[0], script.fabled, script.short], [80, 300, "r1", [], true]);
    assert.ok(!script.roles.includes("<i>"));
    await old(HOST, "close", st.room);
    await rejects(setup(GUEST[0], "read", st.room), /unavailable/);
    assert.deepEqual(await admin("select * from room_private.setups"), []);
  },

  async "a team game is told by its round"() {
    const st = await openRoom(1);
    const round = "0f8fad5b-d9cb-469f-a165-70867728950e";
    await st.write({ match: "team-" + round });
    assert.equal((await setup(GUEST[0], "read", st.room)).game, "team-" + round);
    // 看起来像、但不是的，照样算成看不出原文的编号。
    for (const match of ["team-secret", `team-${round}-x`, "x-team-" + round, `team-${round}\n`]) {
      await st.write({ match });
      assert.equal((await setup(GUEST[0], "read", st.room)).game, hash(match));
    }
  },

  // ---------------------------------------------------------------------------------------------------
  // 夜间信息

  async "sending, receiving, seeing, sending again"() {
    const st = await openRoom(3);
    const sent = await st.tell(1, "3号、5号\n共情者", [1, 2]);
    assert.deepEqual([sent.refused, sent.full], [[], []]);
    assert.doesNotMatch(JSON.stringify(sent), /共情者/, "the answer does not repeat what was sent");
    const [letter] = await tells(GUEST[0], st.room);
    assert.deepEqual({ ...letter, id: "" }, { id: "", kind: "tell", slot: slot(1), again: false, seen: false, content: { day: false, number: 1, text: "3号、5号\n共情者" } });
    assert.deepEqual(await tells(GUEST[2], st.room), []);
    assert.deepEqual([await st.states(1), await st.states(2), await st.states(3)], [["sent"], ["sent"], []]);
    await st.tell(2, "1", 1, { number: 2 });
    const both = await tells(GUEST[0], st.room);
    assert.deepEqual(both.map(({ content }) => [content.number, content.text]), [[1, "3号、5号\n共情者"], [2, "1"]]);
    await phone(GUEST[0], "state", st.room, { letters: both.map(({ id }) => id) });
    assert.deepEqual(await st.states(1), ["got", "got"]);
    await phone(GUEST[0], "state", st.room, { letters: both.map(({ id }) => id), seen: [both[0].id] });
    assert.deepEqual(await st.states(1), ["seen", "got"]);
    // 改过再发：同一步只留最后一次，要重新看
    await st.tell(1, "4号、5号\n共情者", 1);
    assert.deepEqual(await texts(GUEST[0], st.room), ["1", "4号、5号\n共情者"]);
    // 手机带着收过的 id 来看：换过的那条是新的 id，内容要再给一次，不然他一直看着旧的那段。
    const known = await tells(GUEST[0], st.room, { letters: both.map(({ id }) => id) });
    assert.deepEqual(known.map(({ id, content }) => [both.some((item) => item.id === id), content?.text]), [[true, undefined], [false, "4号、5号\n共情者"]]);
    assert.deepEqual(await st.states(1), ["got", "sent"]);
    assert.equal((await tells(GUEST[0], st.room))[1].again, true);
    assert.deepEqual(await texts(GUEST[1], st.room), ["3号、5号\n共情者"], "the other one still has what they were sent");
    // 身份是另外一条，互不影响；说书人看得到这台手机核对过没有
    const { claim, player } = await st.at(3);
    assert.equal((await st.list()).find((item) => item.claim === claim).known, false);
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ claim, player, content: role("厨师") }] });
    await st.tell(3, "0", 3);
    assert.deepEqual((await phone(GUEST[2], "state", st.room)).letters.map(({ kind }) => kind), ["role", "tell"]);
    assert.equal((await st.list()).find((item) => item.claim === claim).known, true);
    const { claims } = await send(HOST, "list", st.room);
    assert.deepEqual(claims.map((item) => item.role?.name ?? null), [null, null, "厨师"], "what phase 2 answers has not changed");
    // 手机按这一项决定显不显示「夜间信息」：坐下的都一样，看不出谁收到过。
    assert.deepEqual([(await phone(GUEST[2], "state", st.room)).tells, (await st.sit(GUEST[3], 4)).tells], [true, true]);
  },

  async "an expired room"() {
    const st = await openRoom(1);
    const { claim, player } = await st.at(1);
    await st.write();
    await st.tell(1, "过期之前", 1);
    await admin("update public.notes_rooms set expires = now() - interval '1 second' where code = $1", [st.room]);
    await rejects(st.write({ match: "game-too-late" }), /unavailable/);
    await rejects(setup(GUEST[0], "read", st.room), /unavailable/);
    const step = { page: "tab-1", slot: slot(1) };
    for (const [action, payload] of [["list"], ["recall", { ...step, turn: 98 }], ["send", { ...step, turn: 99, day: false, number: 1, text: "过期之后", to: [{ claim, player }] }]]) {
      await rejects(tell(HOST, action, st.room, payload), /unavailable/, action);
    }
    assert.deepEqual((await admin("select match from room_private.setups")).map(({ match }) => match), [MATCH]);
    assert.deepEqual((await admin("select content->>'text' text from room_private.letters")).map(({ text }) => text), ["过期之前"]);
    await db.exec("reset role");
    assert.equal(await value("public.purge_notes_rooms()"), 1);
    assert.deepEqual([await count(), (await admin("select * from room_private.setups")).length], [0, 0], "both go with the room");
  },

  // 同一位说书人开着两间房：一间里的认领，在另一间里发不出去。
  async "a claim of another room"() {
    const [here, there] = [await openRoom(1), await openRoom()];
    const { claim, player } = await here.at(1);
    const send = (st) => tell(HOST, "send", st.room, { page: "tab-1", turn: st.next(), slot: slot(1), day: false, number: 1, text: "发错了房间", to: [{ claim, player }] });
    const { refused, full, claims } = await send(there);
    assert.deepEqual([refused, full, claims], [[claim], [], []]);
    assert.equal(await count(), 0);
    assert.deepEqual(await tells(GUEST[0], here.room), []);
    assert.deepEqual((await send(here)).refused, [], "the same one is good in its own room");
  },

  async "nobody else learns anything"() {
    const st = await openRoom(3);
    const others = [ANON, GUEST[1], GUEST[4], OTHER, HOST];
    const look = async (n) => JSON.stringify([await phone(n, "state", st.room), await phone(n, "state", st.room, { sit: true }), await guest(n, "state", st.room),
      ...(n ? [await setup(n, "read", st.room)] : [])]);
    const before = [];
    for (const n of others) before.push(await look(n));
    await st.tell(1, "只有甲知道", 1);
    const after = [];
    for (const n of others) after.push(await look(n));
    assert.deepEqual(after, before);
    for (const n of [GUEST[0], ANON]) await rejects(tell(n, "list", st.room), n ? /account required/ : { code: "42501" });
    await rejects(tell(OTHER, "list", st.room), /unavailable/);
    const [{ id }] = await tells(GUEST[0], st.room);
    await phone(GUEST[1], "state", st.room, { letters: [id], seen: [id] });
    assert.deepEqual(await st.states(1), ["sent"], "somebody else's phone cannot report it");
    // 和自己的一起报也不行。
    await st.tell(2, "只有乙知道", 2);
    const [{ id: own }] = await tells(GUEST[1], st.room);
    await phone(GUEST[1], "state", st.room, { letters: [own, id], seen: [own, id] });
    assert.deepEqual([await st.states(1), await st.states(2)], [["sent"], ["seen"]]);
    for (const table of ["letters", "setups", "sendings"]) for (const n of [ANON, GUEST[0], HOST]) {
      await login(n);
      await rejects(db.query(`select * from room_private.${table}`), { code: "42501" });
    }
  },

  async "the sending goes with the claim"() {
    const st = await openRoom(3);
    for (const who of [1, 2, 3]) await st.tell(who, "给" + NAMES[who - 1], who);
    // 说书人换座：跟着人走
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual(await texts(GUEST[0], st.room), ["给甲"]);
    // 释放，别人坐下；原来的人再坐回来
    const { claim } = await st.at(1);
    await host(HOST, "release", st.room, { claim });
    assert.deepEqual(await texts(GUEST[0], st.room), []);
    await st.sit(GUEST[3], 2);
    assert.deepEqual(await texts(GUEST[3], st.room), []);
    // 自己退出再回来，自己换座位
    await phone(GUEST[1], "leave", st.room);
    await st.sit(GUEST[1], 1);
    assert.deepEqual(await texts(GUEST[1], st.room), []);
    assert.deepEqual(await texts(GUEST[2], st.room), ["给丙"]);
    await st.sit(GUEST[2], 5);
    assert.deepEqual(await texts(GUEST[2], st.room), []);
    assert.equal(await count(), 0);
    // 核对之后人换了：不发给现在坐在那里的人，说清楚是哪一次认领
    const gone = await st.at(4);
    const late = await st.tell(9, "迟了", 1, { to: [{ claim, player: "secret-1" }, { ...await st.at(2), player: "secret-1" }, await st.at(2), gone] });
    assert.deepEqual([late.refused.length, late.refused[0], await count()], [3, claim, 1]);
    // 离场、关房
    await st.publish(people([1, 3, 4, 5]));
    assert.equal(await count(), 0);
    await st.tell(1, "最后", 1);
    await old(HOST, "close", st.room);
    assert.equal(await count(), 0);
  },

  async "taking it back"() {
    const st = await openRoom(3);
    await st.tell(1, "第一步", [1, 2]);
    await st.tell(2, "第二步", [1, 3]);
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ ...await st.at(1), content: role("厨师") }] });
    const [first] = await tells(GUEST[0], st.room);
    await phone(GUEST[0], "state", st.room, { letters: [first.id], seen: [first.id] });
    const step = await st.recall({ slot: slot(1) });
    assert.deepEqual([step.recalled, step.watched], [2, 1]);
    assert.deepEqual([await texts(GUEST[0], st.room), await texts(GUEST[1], st.room), await texts(GUEST[2], st.room)], [["第二步"], [], ["第二步"]]);
    await st.tell(3, "第三步", 1);
    const person = await st.recall({ claim: (await st.at(1)).claim });
    assert.deepEqual([person.recalled, person.watched], [2, 0]);
    assert.deepEqual((await phone(GUEST[0], "state", st.room)).letters.map(({ kind }) => kind), ["role"], "the role stays");
    assert.deepEqual(await texts(GUEST[2], st.room), ["第二步"]);
    assert.deepEqual([(await st.recall({ slot: slot(1) })).recalled, (await st.recall({ slot: slot(2), claim: (await st.at(2)).claim })).recalled], [0, 0]);
    // 别的房间里同样的编号不受影响
    const other = await openRoom(1);
    await other.tell(2, "另一间", 1);
    await st.recall({ slot: slot(2) });
    await st.recall({ claim: (await other.at(1)).claim });
    assert.deepEqual(await texts(GUEST[0], other.room), ["另一间"]);
    for (const bad of [{}, { slot: "" }, { slot: "x" }, { slot: '["player-1","r015"]' }]) await rejects(other.recall(bad), /invalid slot/);
  },

  async "late and foreign requests change nothing"() {
    const st = await openRoom(1);
    await st.tell(1, "新的", 1);
    assert.deepEqual(await st.tell(1, "旧的", 1, { turn: 2 }), { stale: true });
    assert.deepEqual(await st.recall({ slot: slot(1), turn: 2 }), { stale: true });
    assert.deepEqual(await st.tell(1, "别的页面", 1, { page: "tab-2" }), { superseded: true });
    assert.deepEqual(await st.recall({ slot: slot(1), page: "tab-2" }), { superseded: true });
    for (const turn of [0, -1, null]) await rejects(st.tell(1, "没有序号", 1, { turn }), /invalid turn/);
    assert.deepEqual(await texts(GUEST[0], st.room), ["新的"]);
    // 发身份、写座位表各数各的：不会让路上的夜间信息作废，反过来也一样
    const turn = st.next();
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ ...await st.at(1), content: role("厨师") }] });
    await st.write();
    await st.tell(2, "路上慢了一点", 1, { turn });
    assert.deepEqual(await texts(GUEST[0], st.room), ["新的", "路上慢了一点"]);
    // 换到别的页面又换回来：换走之前的不再算
    const late = st.next();
    await st.publish(people(), "tab-2", "open", { force: true });
    await st.publish(people(), "tab-1", "open", { force: true });
    assert.deepEqual(await st.tell(3, "换走之前的", 1, { turn: late }), { stale: true });
  },

  async "limits"() {
    const st = await openRoom(2);
    for (const bad of [{ text: "" }, { text: " \n　" }, { text: null }, { text: 7 }, { text: "长".repeat(301) }, { number: 0 }, { number: 100 }, { number: null }]) {
      await rejects(st.tell(1, "x", 1, bad), /invalid letter/, JSON.stringify(bad));
    }
    for (const bad of [{ slot: null }, { slot: "" }, { slot: '["secret-1","r015"]' }, { slot: "A".repeat(32) }]) await rejects(st.tell(1, "x", 1, bad), /invalid slot/);
    for (const to of [null, {}, [], Array(31).fill(await st.at(1))]) await rejects(st.tell(1, "x", 1, { to }), /invalid items/);
    await st.tell(1, "长".repeat(300), 1, { day: true, number: 99, seat: 3, role: "酒鬼" });
    const [{ content }] = await admin("select content from room_private.letters");
    assert.deepEqual(Object.keys(content).sort(), ["day", "number", "text"], "nothing else is kept");
    assert.deepEqual([content.day, content.number, content.text.length], [true, 99, 300]);
    // 身份不占这 30 条
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ ...await st.at(1), content: role("厨师") }] });
    for (let index = 2; index <= 30; index += 1) assert.deepEqual((await st.tell(index, "第" + index, 1)).full, [], "第" + index);
    const { full, refused } = await st.tell(31, "满了", [1, 2]);
    assert.deepEqual([full, refused], [[(await st.at(1)).claim], []], "said who did not get it; the other one did");
    assert.deepEqual([(await tells(GUEST[0], st.room)).length, await texts(GUEST[1], st.room)], [30, ["满了"]]);
    assert.deepEqual((await st.tell(30, "改过的可以重发", 1)).full, []);
    await st.recall({ slot: slot(5) });
    assert.deepEqual((await st.tell(31, "空出一条", 1)).full, []);
  },

  // 内存数据库只有一个连接，演不出真正的同时。这里看锁有没有按说好的顺序拿：动同一次认领的几条内容之前，先锁住它的座位。
  async "the seat is locked before several letters of it are touched"() {
    const st = await openRoom(2);
    const lockedBy = async (n, run) => {
      await login(n);
      await db.exec("begin");
      await run();
      await db.exec("reset role");
      const { rows } = await db.query(`select s.seat, s.xmax::text = (pg_current_xact_id()::text::bigint % 4294967296)::text locked from public.notes_seats s where s.room = $1 order by s.seat`, [st.room]);
      await db.exec("commit");
      return rows.map(({ locked }) => locked);
    };
    const inside = (name, args) => db.query(`select public.${name}($1,$2,$3)`, args.map((arg) => (typeof arg === "object" ? JSON.stringify(arg) : arg)));
    await st.tell(1, "一", [1, 2]);
    await st.tell(2, "二", 1);
    const ids = (await tells(GUEST[0], st.room)).map(({ id }) => id);
    assert.deepEqual(await lockedBy(GUEST[0], () => inside("notes_room_phone", ["state", st.room, {}])), [false, false], "just looking takes no lock");
    assert.deepEqual(await lockedBy(GUEST[0], () => inside("notes_room_phone", ["state", st.room, { letters: ids }])), [true, false]);
    assert.deepEqual(await lockedBy(GUEST[0], () => inside("notes_room_phone", ["state", st.room, { letters: ids }])), [false, false], "nothing new to note");
    const { claim } = await st.at(1);
    const turn = st.next();
    assert.deepEqual(await lockedBy(HOST, () => inside("notes_room_tell", ["recall", st.room, { page: "tab-1", turn, claim }])), [true, false]);
    for (const [name, first, then] of [["notes_room_phone", "for no key update", "update room_private.letters"], ["notes_room_tell", "for no key update", "from public.notes_seats"],
      ["notes_room_setup", "for no key update", "insert into room_private.setups"]]) {
      const [{ prosrc }] = await admin("select prosrc from pg_proc where proname = $1", [name]);
      assert.ok(prosrc.indexOf(first) > 0 && prosrc.indexOf(first) < prosrc.indexOf(then), name);
    }
  },

  // docs/rooms.md 里的回滚语句：身份、认领、笔记都在，回到阶段 2；之后可以重新执行。
  async "rolling back and running it again"() {
    const st = await openRoom(1);
    await phone(GUEST[0], "save", st.room, { memo: "回滚也在" });
    await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ ...await st.at(1), content: role("厨师") }] });
    await st.write();
    await st.tell(1, "会删掉", 1);
    await locksFirst(migration, "迁移");
    await locksFirst(rollbackOf("room_notes_tells"), "回滚");
    await run(rollbackOf("room_notes_tells"));
    for (const call of [setup, tell]) await rejects(call(HOST, "list", st.room), { code: "42883" });
    const seen = await phone(GUEST[0], "state", st.room);
    assert.deepEqual([seen.mine.memo, seen.letters.map(({ content }) => content.name)], ["回滚也在", ["厨师"]]);
    assert.equal(seen.tells, false, "手机不再显示「夜间信息」");
    assert.deepEqual((await admin("select kind from room_private.sendings order by kind")).map(({ kind }) => kind), ["", "role"]);
    assert.deepEqual(await admin("select p.oid::regprocedure::text name from pg_proc p where p.proname in ('role_ids','setup_content','tell_letter')"), []);
    assert.equal((await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ ...await st.at(1), content: role("僧侣") }] })).refused.length, 0);
    await run(migration);
    await st.write();
    await st.tell(1, "又能发了", 1);
    assert.deepEqual(await texts(GUEST[0], st.room), ["又能发了"]);

    // 前两份的回滚都把这一份一起去掉，不留下用不了的函数。
    for (const [name, files] of [["room_letters", [LETTERS]], ["room_seats", [SEATS, LETTERS]]]) {
      await run(rollbackOf(name));
      for (const call of [setup, tell]) await rejects(call(HOST, "list", st.room), { code: "42883" });
      assert.equal((await admin("select to_regclass('room_private.setups') t"))[0].t, null);
      for (const file of files) await run(read(file));
      await run(migration);
    }
    const again = await openRoom(1);
    await again.write();
    await again.tell(1, "重新来过", 1);
    assert.deepEqual([await texts(GUEST[0], again.room), (await setup(GUEST[0], "read", again.room)).ready], [["重新来过"], true]);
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
  // 缺前面的迁移：用中文说清楚先执行哪一份，什么也不改。
  const refuses = async (pattern) => {
    await rejects(db.exec(migration), pattern);
    await db.exec("rollback");
    assert.deepEqual(await admin("select proname from pg_proc where proname in ('notes_room_setup','notes_room_tell','tell_letter')"), []);
  };
  await refuses(/请先执行 20261224000000_room_seats\.sql（座位）和 20261225000000_room_letters\.sql/);
  assert.deepEqual(await ready(), [false, false, false], "确认语句：什么也没执行，也不报错");
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (!file.includes("purge") && file < SEATS) await db.exec(read(file));
  }
  await refuses(/请先执行 20261224000000_room_seats\.sql（座位）和 20261225000000_room_letters\.sql/);
  await db.exec(read(SEATS));
  await refuses(/请先执行 20261225000000_room_letters\.sql（手机发身份）/);
  await db.exec(read(LETTERS));
  assert.deepEqual(await ready(), [false, false, false], "确认语句：这一份还没执行");
  // 就算数据库默认把新表开放给大家，座位表也没人能直接读。
  await run("alter default privileges in schema room_private grant all on tables to anon, authenticated;");

  // 执行前就开着的房间：认领、笔记、发过的身份都留着，执行之后就能用。
  const st = await openRoom(1);
  await phone(GUEST[0], "save", st.room, { memo: "升级前写的" });
  await send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items: [{ ...await st.at(1), content: role("厨师") }] });
  await run(migration);
  await st.write();
  await st.tell(1, "升级后发的", 1);
  // 重复执行这一份和前两份，发过的都在。
  assert.deepEqual(await ready(), [true, true, true], "确认语句：执行好了");
  for (const file of [migration, read(SEATS), read(LETTERS)]) await run(file);
  assert.deepEqual(await ready(), [true, true, false], "确认语句：重跑了发身份的那一份，还没补跑这一份");
  await run(migration);
  assert.deepEqual(await ready(), [true, true, true]);
  const seen = await phone(GUEST[0], "state", st.room);
  assert.deepEqual([seen.mine.memo, seen.letters.map(({ kind }) => kind), (await setup(GUEST[0], "read", st.room)).ready], ["升级前写的", ["role", "tell"], true]);

  const functions = await admin(`select p.oid::regprocedure::text name, array_to_string(p.proconfig,';') config
    from pg_proc p where p.proname in ('role_ids','setup_content','tell_letter','notes_room_setup','notes_room_tell','notes_room_phone')`);
  assert.equal(functions.length, 6);
  for (const { name, config } of functions) assert.equal(config, 'search_path=""', name);
  for (const name of ["room_private.role_ids(jsonb,int)", "room_private.setup_content(jsonb)", "room_private.tell_letter(jsonb)"]) for (const who of ["anon", "authenticated"]) {
    assert.equal((await admin("select has_function_privilege($1,$2,'execute') may", [who, name]))[0].may, false, `${who} ${name}`);
  }
  for (const who of ["anon", "authenticated"]) for (const table of ["setups", "letters"]) {
    assert.equal((await admin("select has_table_privilege($1,$2,'select,insert,update,delete') may", [who, "room_private." + table]))[0].may, false, `${who} ${table}`);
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
else console.log("Room notes and tells OK");

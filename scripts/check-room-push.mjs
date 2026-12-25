// 多人房间：通知、等候室和公开举手（supabase/migrations/20261228000000_room_live.sql）。逐种动作核对每个频道响了几次：私密的动作
// 房间频道必须是 0，被瞒着的人和别人一样；换座位、退出、被释放、重新认领以后旧频道再也不响；通知发不出去时原来的操作照常；
// 等候室和公开举手的规则；缺前面的迁移、重复执行、总开关和每一段回滚。
// 只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-room-push.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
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
const admin = async (sql, args) => {
  if (!/^select (?!public\.)|realtime\.signals/.test(sql)) seen = null;
  await db.exec("reset role");
  return (await db.query(sql, args)).rows;
};
const run = async (sql) => { seen = null; await db.exec("reset role"); await db.exec(sql); };
const rpc = (name) => (n, action, room, payload = {}) => audit(room, `${name} ${action}`, async () => {
  await login(n);
  return value(`public.${name}($1,$2,$3)`, [action, room, payload]);
}, n);
const host = rpc("notes_room_host");
const send = rpc("notes_room_send");
const tell = rpc("notes_room_tell");
const setup = rpc("notes_room_setup");
const floor = rpc("notes_room_floor");
const live = rpc("notes_room_live");
const play = rpc("notes_room_play");
const visit = rpc("notes_room_visit");
const old = (n, action, room, chosen = null, message = null) => audit(room, `notes_room ${action}`, async () => {
  await login(n);
  return value("public.notes_room($1,$2,null,$3,$4)", [action, room, chosen, message]);
}, n);
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const people = (order = [1, 2, 3, 4, 5]) => order.map((who, index) =>
  ({ id: "secret-" + who, seat: index + 1, name: NAMES[who - 1] || "旅" + who, dead: false, vote: false }));
const id = () => crypto.randomUUID();
const SCRIPT = { match: "game-1", residents: 5, script: { mode: "script", id: "s001", name: "暗流涌动", roles: [], fabled: [] }, travellers: {} };

// ---------------------------------------------------------------------------------------------------
// 规则本身：收到通知的人，自己去查也会看到同一个变化。下面每调用一次接口，都拿前后每个人去查会看到的比一比：响了的频道，听它的人
// 看到的必须真的变了；反过来，看到的变了，也必须响过。所有检查都这样过一遍，不用每处自己写。

/** 现在每个人去查会看到什么：没坐下的人、每台手机、说书人。在子事务里问，问完撤掉：第一次看到举手时记的那一笔也不留下。 */
const PROBE = `create schema probe;
  create function probe.ask(call text, n int, room uuid, action text) returns jsonb language plpgsql as $$
  declare answer jsonb;
  begin
    perform set_config('app.uid', case when n = 0 then '' else '00000000-0000-4000-8000-' || lpad(n::text, 12, '0') end, true),
      set_config('app.guest', (n >= 20)::text, true);
    execute format('select public.%I($1,$2,$3)', call) into answer using action, room, '{}'::jsonb;
    return answer;
  exception when others then return to_jsonb(sqlerrm);
  end $$;
  create function probe.views(room uuid) returns jsonb language plpgsql as $$
  declare views jsonb;
  begin
    begin
      -- 先问说书人：手机一问，他那边就多一笔「收到了」。
      views := jsonb_build_object('host', jsonb_build_array(probe.ask('notes_room_host', 1, room, 'seats'), probe.ask('notes_room_send', 1, room, 'list'),
          probe.ask('notes_room_tell', 1, room, 'list'), probe.ask('notes_room_floor', 1, room, 'list')),
        'line', probe.ask('notes_room_live', 1, room, 'look')->'line');
      views := views || jsonb_build_object('anon', probe.ask('notes_room_visit', 0, room, 'state'),
        'phones', (select jsonb_object_agg(n, probe.ask('notes_room_visit', n, room, 'state')) from generate_series(21, 26) n));
      raise exception using errcode = 'P0999';
    exception when sqlstate 'P0999' then null;
    end;
    return views;
  end $$;`;
/** 上一次问到的，还没有别的改动就接着用。隔久了重新问：说书人离线是自己变的。 */
let seen = null;
async function peek(room, after = null) {
  if (!after && seen?.room === room && Date.now() - seen.at < 5000) return seen;
  const [answer] = await admin(`select probe.views($1) views, (select last_value from realtime.signals_id_seq) last,
    (select coalesce(jsonb_agg(topic order by id), '[]') from realtime.signals where id > $2) rung`, [room, after?.last || 0]);
  seen = { ...answer, room, at: Date.now() };
  return seen;
}
const same = (a, b) => isDeepStrictEqual(a, b);
/** 谁都看得到的。说书人离线是过了一会儿自己变的，没有人动过什么，不会响。 */
const shared = ({ lines, online, ...rest }) => ({ ...rest, taken: [...(rest.taken || [])].sort() });
/** 只有他自己看得到的。笔记和「看过」他另一台设备要等下一次核对，按规定不响；version 只是用来认晚到的请求。 */
const personal = ({ mine, letters, floor }) => ({ claim: mine?.claim, seat: mine?.seat, letters: letters?.map(({ seen: watched, ...rest }) => rest),
  call: floor?.call, up: floor?.ballot?.up });

let auditing = false;
const heardOf = {}; // 哪一步响过哪些频道，随机步骤用它确认各种情况都真的走到了
async function audit(room, what, act, who) {
  if (!auditing || !room) return act();
  const start = await peek(room);
  seen = null;
  const result = await act();
  const { views: after, rung } = await peek(room, start);
  const before = start.views;
  assert.equal(new Set(rung).size, rung.length, what + "：同一个频道响了不止一次");
  const [was, now] = [before, after].map(({ anon }) => (typeof anon === "string" ? anon : shared(anon)));
  const isGone = typeof after.anon === "string";
  const back = !isGone && before.anon.online === false && after.anon.online;
  const left = new Set(rung);
  const check = (topic, name, changed, mustRing) => {
    const rang = left.delete(topic);
    if (rang) assert.ok(changed, `${what}：${name}响了，去查却没有变化`);
    else if (mustRing) assert.fail(`${what}：${name}没有响，看到的却变了\n${JSON.stringify([before, after])}`);
    if (rang) (heardOf[what] ||= new Set()).add(name.slice(0, 2));
    return rang;
  };
  const isPublic = !same(was, now) || back;
  const roomRang = check((before.anon.lines || after.anon.lines || [])[0], "房间频道", isPublic, isPublic);
  for (const n of Object.keys(after.phones)) {
    const [mine, theirs] = [after.phones[n], before.phones[n]];
    const line = mine.lines?.[1];
    if (!line) continue; // 已经结束的认领：它的频道再响，就会留在 left 里
    const changed = !same(personal(mine), personal(theirs));
    check(line, `座位频道（${n}）`, changed, changed && !roomRang);
  }
  const hostChanged = !same(before.host, after.host);
  check(before.line || after.line, "说书人频道", hostChanged, hostChanged && who !== HOST);
  assert.deepEqual([...left], [], what + "：响了一个谁也不该再听的频道");
  if (!rung.length) (heardOf[what] ||= new Set()).add("没响");
  return result;
}

/** 从上次叫它到现在，哪个频道响了几次：{ room, host, 几号: 次数 }；认不出是谁的写在 lost 里。 */
async function rings(st) {
  const signals = await admin("delete from realtime.signals returning *");
  const [{ names }] = await admin(`select jsonb_object_agg(t.topic, t.name) names from (
    select room_private.line($1, k) topic, k name from unnest('{room,host}'::text[]) k
    union all select room_private.line($1, s.claim::text), s.seat::text from public.notes_seats s where s.room = $1) t`, [st.room]);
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
    const [{ secret }] = await admin("select secret from room_private.line_key");
    const told = JSON.stringify([nobody, first, await play(GUEST[0], "state", st.room), await host(HOST, "seats", st.room), await send(HOST, "list", st.room),
      await tell(HOST, "list", st.room), await floor(HOST, "list", st.room), await live(HOST, "look", st.room), await old(ANON, "read", st.room), await setup(GUEST[0], "read", st.room)]);
    assert.ok(!told.includes(secret) && !told.includes(second.lines[1]));
    assert.ok(!JSON.stringify([nobody, first, second]).includes(line), "手机拿不到说书人的");
    // 每个名字都用到了它：换一个随机值，同一间房、同一次认领的名字就全变了，光凭邀请码和认领的编号算不出来。
    const named = async () => (await admin("select room_private.line($1, k) name from unnest(array['room', 'host', $2]) k", [st.room, first.mine.claim])).map(({ name }) => name);
    assert.deepEqual(await named(), [first.lines[0], line, first.lines[1]]);
    await run("begin");
    await admin("update room_private.line_key set secret = gen_random_uuid()");
    const others = await named();
    await run("rollback");
    for (const name of others) assert.ok(!all.includes(name));
    for (const n of [OTHER, GUEST[0]]) await rejects(live(n, "look", st.room), n === OTHER ? /unavailable/ : /account required/);
    await rejects(live(ANON, "look", st.room), { code: "42501" });
    for (const who of ["anon", "authenticated"]) {
      for (const table of ["public.notes_rooms", "room_private.line_key"]) {
        assert.equal((await admin("select has_table_privilege($1,$2,'select') may", [who, table]))[0].may, false, table);
      }
    }
    assert.equal((await admin("select relrowsecurity from pg_class where oid = 'room_private.line_key'::regclass"))[0].relrowsecurity, true, "以后有人误给了权限，也还是读不到");
    // 圆桌太大，约束拦下来时报错里带着房间的整行：里面也不能有它，也算不出频道的名字。
    const large = people().map((player) => ({ ...player, name: "长".repeat(80) }));
    const refusal = await st.publish(Array.from({ length: 200 }, (_, index) => ({ ...large[0], id: "p-" + index, seat: index + 1 }))).then(() => null, (error) => error);
    assert.equal(refusal?.code, "23514");
    assert.ok(refusal.detail.includes(st.room), "报错里真的带着整行");
    assert.ok(!JSON.stringify({ ...refusal, message: refusal.message }).includes(secret));
    for (const name of all) assert.ok(!refusal.detail.includes(name));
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
    const [names] = await admin("select room_private.line($1,'room') room, room_private.line($1,'host') host", [st.room]);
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

  // 随机走几百步，每一步都由 audit 核对规则。种子固定；换一批：SEED=7 node scripts/check-room-push.mjs
  async "hundreds of random steps: no ring without something to see, no change without a ring"() {
    let state = Number(process.env.SEED) || 20261228;
    const random = () => { // mulberry32
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (list) => list[Math.floor(random() * list.length)];
    const maybe = (chance) => random() < chance;
    const PHONES = [21, 22, 23, 24, 25, 26];
    let st, table, phase, left = 0; // phase：第 1 夜、第 1 天、第 2 夜……
    const when = () => ({ day: phase % 2 === 0, number: Math.ceil(phase / 2) });
    // 说书人和手机手上的东西都可能是旧的：结束了的认领、提名、举手也接着用。
    let claims, calls, ballots;
    const publish = async () => {
      table = table.map((player, index) => ({ ...player, seat: index + 1 }));
      await st.write(host, "publish", { board: { ...when(), highest: 0, threshold: 3, end: 0, left, players: table } });
    };
    const seated = () => admin("select claim, player, member from public.notes_seats where room = $1 order by seat", [st.room]);
    const running = () => (maybe(0.8) ? ballots.at(-1) : pick(ballots)) || id();
    const look = async (n) => {
      const seen = await st.see(n, maybe(0.5) ? { letters: (await st.see(n)).letters?.map((letter) => letter.id) } : {});
      if (seen.mine && !claims.get(n).includes(seen.mine.claim)) claims.get(n).push(seen.mine.claim);
      return seen;
    };
    const claimOf = (n) => (maybe(0.9) ? claims.get(n).at(-1) : pick(claims.get(n))) || id();
    const steps = {
      // 说书人
      phase: async () => { phase = Math.max(1, phase + (maybe(0.65) ? 1 : -1)); await publish(); },
      undo: async () => { phase = Math.max(1, phase - 1); await publish(); },
      same: publish,
      swap: async () => { const [a, b] = [0, 0].map(() => Math.floor(random() * table.length)); [table[a], table[b]] = [table[b], table[a]]; await publish(); },
      rename: async () => { pick(table).name = pick(["甲", "乙", "新名字", "旅人", ""]); await publish(); },
      dies: async () => { const player = pick(table); player.dead = !player.dead; await publish(); },
      comes: async () => { if (table.length < 7) table.push({ id: "secret-" + (6 + Math.floor(random() * 4)) + "-" + st.next(), name: "旅人", dead: false, vote: false }); await publish(); },
      leaves: async () => { if (table.length > 4) table.splice(Math.floor(random() * table.length), 1); await publish(); },
      clock: async () => { left += 1; await publish(); },
      offline: () => admin("update public.notes_rooms set seen = now() - interval '40 seconds', beat_at = now() - interval '40 seconds' where code = $1", [st.room]),
      lock: () => host(HOST, "lock", st.room, { open: maybe(0.7) }),
      release: async () => host(HOST, "release", st.room, { claim: (pick(await seated()) || { claim: id() }).claim }),
      role: async () => { const items = (await seated()).filter(() => maybe(0.5)); if (items.length) await st.write(send, "send", { items: items.map(({ claim, player }) => ({ claim, player, content: { name: pick(["厨师", "共情者"]) } })) }); },
      unrole: async () => st.write(send, "recall", { claim: (pick(await seated()) || { claim: id() }).claim }),
      tell: async () => { const to = (await seated()).filter(() => maybe(0.4)); if (to.length) await st.write(tell, "send", { slot: pick([SLOT, SLOT2]), number: 1, text: "你得知 2 号是厨师。", to: to.map(({ claim, player }) => ({ claim, player })) }); },
      untell: () => st.write(tell, "recall", { slot: pick([SLOT, SLOT2]) }),
      setup: () => st.write(setup, "write", { match: "game-1", residents: 5, travellers: maybe(0.5) ? { [pick(table).id]: "" } : {},
        script: { mode: pick(["script", "script", "custom"]), id: "s001", name: pick(["暗流涌动", "暗流涌动", "自选"]), roles: pick([[], ["r001"], ["r002"]]), fabled: [], short: maybe(0.5) } }),
      wait: () => st.write(live, "wait", { on: maybe(0.7) }),
      hands: () => st.write(live, "hands", { on: maybe(0.7) }),
      open: () => st.write(floor, "open", { day: maybe(0.9) ? when().number : 1, marks: { by: table.filter(() => maybe(0.2)).map((player) => player.id),
        of: maybe(0.3) ? ["secret-1", "已经走了的旅人"] : [], travellers: maybe(0.2) ? [pick(["已经走了的旅人", "另一个走了的"])] : [] } }),
      close: () => st.write(floor, "close"),
      answer: () => st.write(floor, "answer", { id: (maybe(0.7) ? calls.at(-1) : pick(calls))?.call || id(), ok: maybe(0.5) }),
      ballot: async () => {
        const ballot = id();
        const { refused } = await st.write(floor, "ballot", { id: ballot, day: when().number, nomination: "n-1", caller: pick(table).id, target: pick(table).id });
        if (!refused) ballots.push(ballot);
      },
      freeze: () => st.write(floor, "lock", { id: running() }),
      finish: () => st.write(floor, "finish", { id: running() }),
      cancel: () => st.write(floor, "cancel", { id: running() }),
      // 手机
      sit: async () => { const n = pick(PHONES); await look(n); await st.sit(n, 1 + Math.floor(random() * table.length)); await look(n); },
      oldSit: async () => {
        await admin("update room_private.players set came = null where room = $1", [st.room]); // 刚换过人的 45 秒：不看真实时间，每次才走得一样
        await old(pick(PHONES), "claim", st.room, 1 + Math.floor(random() * table.length));
      },
      leave: () => visit(pick(PHONES), "leave", st.room, maybe(0.5) ? { memo: "走了" } : {}),
      save: () => visit(pick(PHONES), "save", st.room, { memo: pick(["一", "二"]) }),
      look: () => look(pick(PHONES)),
      watch: async () => { const n = pick(PHONES); await st.see(n, { seen: (await look(n)).letters?.map((letter) => letter.id) }); },
      nominate: async () => {
        const n = pick(PHONES), call = id();
        const { board, layout } = await look(n), { seat, name } = pick(board.players);
        const { floor: { refused } } = await visit(n, "nominate", st.room, { id: call, day: board.number, seat, name, layout, claim: claimOf(n) });
        if (!refused) calls.push({ call, n });
      },
      withdraw: async () => {
        const { call, n } = (maybe(0.7) ? calls.at(-1) : pick(calls)) || { call: id(), n: pick(PHONES) };
        await visit(n, "withdraw", st.room, { id: call, claim: claimOf(n) });
      },
      hand: async () => { const n = pick(PHONES), { floor: { ballot } } = await look(n); await visit(n, "hand", st.room, { ballot: ballot?.id || running(), up: maybe(0.7), version: ballot?.version || 0, claim: claimOf(n) }); },
    };
    // 白天的事多走几遍，不然大多数时候没人坐着、没在举手。
    const often = { sit: 5, hand: 8, look: 3, ballot: 4, open: 4, nominate: 6, answer: 4, freeze: 3, finish: 2, cancel: 3, close: 2, withdraw: 3, phase: 3, setup: 3, hands: 3, role: 2, unrole: 3, tell: 2, untell: 3 };
    const names = Object.keys(steps).flatMap((name) => Array(often[name] || 1).fill(name));
    const broken = new Set();
    for (const what of Object.keys(heardOf)) delete heardOf[what];
    for (let step = 0; step < 800; step += 1) {
      if (step % 100 === 0) { // 换一间房，从第 1 夜的等候室开始
        st = await openRoom(0, [false, 1]);
        [table, phase, claims, calls, ballots] = [people().map((player) => ({ ...player })), 1, new Map(PHONES.map((n) => [n, []])), [], []];
        await st.write(live, "wait", { on: true });
        await st.write(live, "hands", { on: maybe(0.6) });
        for (const [index, n] of PHONES.slice(0, 4).entries()) await st.sit(n, index + 1);
      }
      const name = pick(names);
      try { await steps[name](); }
      catch (error) {
        if (error.code === "ERR_ASSERTION") broken.add(`${name} → ${error.message.split("\n")[0]}`);
        else assert.match(error.message, /^(no seat|claims closed|seat just moved)$|notes_seats_pkey/, name);
      }
    }
    assert.deepEqual([...broken], []);
    // 各种情况都真的走到了，不是什么也没发生才没有问题。
    const met = { "notes_room_host publish": "房间 没响", "notes_room_host release": "房间 说书", "notes_room_visit claim": "房间 说书", "notes_room_visit leave": "房间 说书 没响",
      "notes_room_send send": "座位", "notes_room_send recall": "座位 没响", "notes_room_tell send": "座位", "notes_room_tell recall": "座位 没响",
      "notes_room_setup write": "房间 没响", "notes_room_live wait": "房间 没响", "notes_room_live hands": "没响", "notes_room_floor open": "房间 没响",
      "notes_room_floor close": "房间 没响", "notes_room_floor cancel": "房间 没响", "notes_room_floor finish": "房间 没响", "notes_room_floor lock": "房间 没响",
      "notes_room_floor ballot": "房间 没响", "notes_room_floor answer": "座位 说书 没响", "notes_room_visit nominate": "座位 说书 没响",
      "notes_room_visit withdraw": "座位 说书 没响", "notes_room_visit hand": "房间 座位 说书 没响", "notes_room_visit state": "说书 没响" };
    const unmet = Object.entries(met).flatMap(([what, kinds]) => kinds.split(" ").filter((kind) => !heardOf[what]?.has(kind)).map((kind) => `${what}：${kind}`));
    if (process.env.SEED) console.log("没走到：" + (unmet.join("、") || "没有"));
    else assert.deepEqual(unmet, []);
    assert.deepEqual([...heardOf["notes_room_live hands"]], ["没响"]);
  },

  // 入夜以后，提名和举手手机上本来就没有了：补发的「停止」「取消」和答复一声不响。撤销回白天时，圆桌那一响就让大家看到现在的样子。
  async "the night has already hidden it: what arrives late is silent, and undoing it shows the truth"() {
    const marks = { by: [], of: [], travellers: [] };
    const floorOf = async (n) => (await st.see(n)).floor;
    const st = await openRoom(3);
    const heard = async (what, expected) => assert.deepEqual(await st.rings(), expected, what);
    const begin = async () => {
      const call = id();
      await st.write(floor, "open", { day: 1, marks });
      await st.nominate(GUEST[1], 3, call);
      const ballot = await st.ballot(3);
      for (const n of GUEST.slice(0, 3)) await st.see(n);
      await st.rings();
      return { call, ballot };
    };
    // 圆桌先到夜里，别的后到。
    let { call, ballot } = await begin();
    await st.phase(false, 2);
    await heard("入夜", { room: 1 });
    assert.deepEqual(await floorOf(GUEST[1]), { open: false });
    await st.write(floor, "cancel", { id: ballot });
    await st.write(floor, "close");
    await st.write(floor, "answer", { id: call, ok: false });
    await heard("入夜以后才到的取消、停止、不采用", {});
    await st.phase(true, 1);
    await heard("撤销回白天", { room: 1 });
    assert.deepEqual(await floorOf(GUEST[1]), { open: false, call: { id: call, to: 3, state: "declined" } });
    assert.deepEqual(await floorOf(ANON), { open: false });
    // 取消先到，入夜后到：两声都看得到东西。
    ({ call, ballot } = await begin());
    await st.write(floor, "cancel", { id: ballot });
    await heard("取消", { room: 1 });
    await st.phase(false, 2);
    await heard("入夜", { room: 1 });
    // 什么也没补发，直接撤销：又都在了。
    await st.phase(true, 1);
    ballot = await st.ballot(3);
    await st.rings();
    await st.phase(false, 2);
    await st.phase(true, 1);
    assert.deepEqual([(await floorOf(ANON)).open, (await floorOf(ANON)).ballot.id], [true, ballot]);
    await st.write(floor, "open", { day: 1, marks });
    await heard("入夜又撤销，两次同步各一声，再开放一次没有变", { room: 2 });
    // 昨天的没收尾，第二天开始。
    await st.phase(false, 2);
    await st.phase(true, 2);
    await st.rings();
    assert.deepEqual(await floorOf(ANON), { open: false });
    assert.equal((await st.write(floor, "ballot", { id: id(), day: 2, nomination: "n-1", target: "没有这个人" })).refused, "changed");
    await heard("只取消了昨天那次", {});
    await st.write(floor, "open", { day: 2, marks });
    await heard("第二天开放", { room: 1 });
    await st.ballot(3);
    await heard("第二天开始举手", { room: 1 });
    // 走了的旅行者：圆桌那一响大家就看不到他了，标记里再去掉他，没有可看的。
    await st.write(floor, "finish", { id: (await floorOf(ANON)).ballot.id });
    await st.publish([...people(), { id: "traveller", seat: 6, name: "旅人", dead: false, vote: false }]);
    await st.write(floor, "open", { day: 2, marks: { ...marks, travellers: ["traveller"] } });
    await st.rings();
    await st.publish(people());
    await heard("旅行者离场", { room: 1 });
    await st.write(floor, "open", { day: 2, marks });
    await heard("标记里去掉他", {});
    // 正在表决的人离场：举手在手机上就没有了，后到的举手、锁定、取消，看的人都没有变化；说书人那边照旧看得到谁举了手。
    const traveller = { id: "secret-6", seat: 6, name: "旅6", dead: false, vote: false };
    for (const [end, expected] of [["lock", "locked"], ["cancel", "cancelled"]]) {
      await st.publish([...people(), traveller]);
      ballot = await st.ballot(6);
      const seen = await st.see(GUEST[0]);
      await st.see(GUEST[1]);
      await st.rings();
      await st.publish(people());
      await heard("被提名的人离场", { room: 1 });
      assert.equal("ballot" in (await st.see(GUEST[0])).floor, false);
      await visit(GUEST[0], "hand", st.room, { ballot, up: true, version: seen.floor.ballot.version, claim: seen.mine.claim });
      const late = await st.rings();
      assert.ok(!late.room && !late["1"], "他离场以后才到的举手");
      await st.write(floor, end, { id: ballot });
      assert.equal((await admin("select state from room_private.ballots where id = $1", [ballot]))[0].state, expected);
      await heard("他离场以后才" + end, {});
      if (end === "lock") await st.write(floor, "cancel", { id: ballot });
      await st.rings();
    }
  },

  // 提了 3 号又收回、改提 4 号，说书人这时才点「采用」3 号那条：手机上写着的一直是 4 号那条。
  async "a late answer to an earlier nomination changes nothing he can see"() {
    const st = await openRoom(2);
    await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
    const [earlier, later] = [id(), id()];
    await st.nominate(GUEST[0], 3, earlier);
    await visit(GUEST[0], "withdraw", st.room, { id: earlier, claim: await st.claimOf(1) });
    await st.nominate(GUEST[0], 4, later);
    await st.rings();
    await st.write(floor, "answer", { id: earlier, ok: true });
    assert.equal((await admin("select state from room_private.calls where id = $1", [earlier]))[0].state, "taken");
    assert.deepEqual(await st.rings(), {});
    assert.deepEqual((await st.see(GUEST[0])).floor.call, { id: later, to: 4, state: "pending" });
    await st.write(floor, "answer", { id: later, ok: true });
    assert.deepEqual(await st.rings(), { 1: 1, host: 1 });
  },

  // 提名以后退出，别人坐上了同一个座位，说书人这时才答复：提名的人没有人在听了，说书人的单子上也早就没有这一条。
  async "answering a nomination whose claim has ended rings nobody"() {
    const st = await openRoom(2);
    await st.write(floor, "open", { day: 1, marks: { by: [], of: [], travellers: [] } });
    for (const ok of [true, false]) {
      const [call, other] = ok ? [GUEST[0], GUEST[2]] : [GUEST[2], GUEST[0]];
      const left = id();
      await st.nominate(call, 3, left);
      await visit(call, "leave", st.room);
      await st.sit(other, 1);
      assert.deepEqual((await floor(HOST, "list", st.room)).calls, []);
      await st.rings();
      await st.write(floor, "answer", { id: left, ok });
      assert.equal((await admin("select state from room_private.calls where id = $1", [left]))[0].state, ok ? "taken" : "declined");
      assert.deepEqual(await st.rings(), {});
    }
  },

  // 单连接也看得出有没有先锁住房间：锁过的行，xmax 就是这个事务。不锁的话，说书人打开开关的同时可以有一次举手开始。
  async "switching locks the room first, like starting a vote does"() {
    const st = await openRoom(1);
    for (const [call, action, payload] of [[live, "hands", { on: false }], [live, "wait", { on: false }]]) {
      await st.write(call, action, payload); // 第一次要新记一行序号，外键检查也会锁住房间
      await run("begin");
      auditing = false;
      await st.write(call, action, payload);
      auditing = true;
      const [{ locked }] = await admin("select n.xmax::text = pg_current_xact_id()::xid::text locked from public.notes_rooms n where n.code = $1", [st.room]);
      await run("commit");
      assert.equal(locked, true, action);
    }
  },

  // 过期的房间早就打不开了，清理时不用告诉谁；还开着的关掉要告诉。
  async "clearing expired rooms is silent"() {
    const st = await openRoom(2);
    await st.role({ name: "厨师" }, 1, 2);
    await st.rings();
    await admin("update public.notes_rooms set expires = now() where code = $1", [st.room]);
    assert.equal((await admin("select public.purge_notes_rooms() n"))[0].n, 1);
    assert.deepEqual(await admin("select * from realtime.signals"), []);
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
      assert.deepEqual(await st.rings(), { room: 1, host: 1 }, "几号空出来了，大家都看得到；他自己的频道不响");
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
    for (const more of [{ roles: ["r001"] }, { fabled: ["r500"] }, { short: true }]) {
      await st.write(setup, "write", { ...SCRIPT, script: { ...SCRIPT.script, ...more } });
      assert.deepEqual(await st.rings(), {}, "剧本里手机上不写的：" + Object.keys(more));
    }
    await st.write(setup, "write", { ...SCRIPT, script: { ...SCRIPT.script, name: "黯月初升" } });
    assert.deepEqual(await st.rings(), { room: 1 }, "换了剧本");
    await st.write(setup, "write", SCRIPT);
    await st.rings();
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
    assert.equal("hands" in await st.see(ANON), false, "没有在举手");
    assert.deepEqual(await st.rings(), {}, "下一次举手开始才看得出来，那时本来就会响");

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
    // 举着手换了座位，别人马上坐进原来的座位：那只手谁的也不是。
    await st.sit(GUEST[0], 4);
    await st.sit(GUEST[4], 1);
    assert.deepEqual((await st.see(ANON)).hands, []);
    await visit(GUEST[4], "leave", st.room);
    await st.sit(GUEST[0], 1);
    await st.hand(GUEST[0], true);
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

const OWN = ["push_on", "line", "ring", "floor_shown", "live_changed", "is_first_night", "live_started", "notes_room_live", "notes_room_visit"];
/** 这一份加的东西还剩哪些。 */
const leftovers = async () => (await admin(`select p.proname::text name from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where p.proname = any($1) and s.nspname in ('public','room_private')
  union all select t.tgname::text from pg_trigger t where t.tgname like 'live\\_%'
  union all select c.relname::text from pg_class c where c.relname = 'line_key'
  union all select a.attname::text from pg_attribute a where a.attrelid = 'public.notes_rooms'::regclass and a.attname in ('line','waiting','hands_open') and not a.attisdropped`, [OWN])).map(({ name }) => name);

async function prepare() {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 30) i;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true) = 'true') $$;
    grant usage on schema auth to anon, authenticated;
    create schema realtime;
    create table realtime.signals(id bigserial, body jsonb, event text, topic text, private boolean);
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$
      insert into realtime.signals(body, event, topic, private) values($1,$2,$3,$4) $$;`);
  await db.exec(PROBE);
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
  const [{ secret }] = await admin("select secret from room_private.line_key");
  const before = await visit(GUEST[0], "state", room);
  assert.deepEqual([before.mine.seat, before.lines.length, "lobby" in before], [1, 2, false], "执行前开的房间没有等候室");
  await live(HOST, "wait", room, { page: "tab-1", turn: 2, on: true });
  await live(HOST, "hands", second.room, { page: "tab-1", turn: 2, on: true });
  // 重复执行这一份和前四份，正在用的都在，频道也不换。
  for (const sql of [migration, ...files.map(read), migration]) await run(sql);
  const after = await visit(GUEST[0], "state", room);
  assert.deepEqual(await admin("select secret from room_private.line_key"), [{ secret }]);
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
      auditing = !/notifications cannot be sent|turns all of it off|rolling back/.test(name); // 这几处通知本来就发不出去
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

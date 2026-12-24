// 多人房间发身份（supabase/migrations/20261225000000_room_letters.sql）：谁能发、谁能看，和释放、换座、重认交错时内容不会
// 留下来或到别人手上，重发、撤回、已看，过期清理，重复执行和回滚。只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-room-letters.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const SEATS = "20261224000000_room_seats.sql";
const LETTERS = "20261225000000_room_letters.sql";
const read = (file) => fs.readFileSync("supabase/migrations/" + file, "utf8");
const migration = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : read(LETTERS);
const rollbackOf = (name) => fs.readFileSync("docs/rooms.md", "utf8").match(new RegExp(`<!-- rollback:${name} -->\\s*\`\`\`sql\\r?\\n([\\s\\S]*?)\`\`\``))[1];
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
/**
 * 运行中的函数都是先锁房间、后锁座位。迁移和回滚的顺序要一样，否则房间开着时执行会互相等死。这里只有一个连接，演不出来，
 * 所以只执行到第一次改表之前，看这时两张表的锁是不是已经拿到，再全部退回。
 */
async function locksFirst(sql, name) {
  await db.exec("reset role");
  await db.exec(sql.slice(0, sql.search(/^(alter table|update|create table|create trigger|drop trigger|drop table) /m)));
  const held = await db.query(`select c.relname from pg_locks l join pg_class c on c.oid = l.relation
    where l.granted and l.mode = 'AccessExclusiveLock' and c.relname in ('notes_rooms','notes_seats') order by 1`);
  await db.exec("rollback");
  assert.deepEqual(held.rows.map(({ relname }) => relname), ["notes_rooms", "notes_seats"], name + "：改表之前先锁好两张表");
  assert.match(sql, /^lock table public\.notes_rooms, public\.notes_seats /m, name + "：先房间、后座位");
}
const run = async (sql) => { await db.exec("reset role"); await db.exec(sql); };
const old = async (n, action, room, { snapshot = null, chosen = null, message = null } = {}) => {
  await login(n);
  return value("public.notes_room($1,$2,$3,$4,$5)", [action, room, snapshot, chosen, message]);
};
const rpc = (name) => async (n, action, room, payload = {}) => {
  await login(n);
  return value(`public.${name}($1,$2,$3)`, [action, room, payload]);
};
const host = rpc("notes_room_host");
const guest = rpc("notes_room_guest"); // 阶段 1 的手机页面
const send = rpc("notes_room_send");
const phone = rpc("notes_room_phone");
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const people = (order = [1, 2, 3, 4, 5]) => order.map((who, index) =>
  ({ id: "secret-" + who, seat: index + 1, name: NAMES[who - 1], dead: false, vote: false }));
const board = (players = people()) => ({ day: true, number: 1, highest: 0, threshold: 3, end: 0, left: 0, players });
const withoutIds = (snapshot) => ({ ...snapshot, players: snapshot.players.map(({ id, ...rest }) => rest) });
const role = (name, extra = {}) => ({ name, type: "townsfolk", alignment: "good", ability: `${name}的能力。`, ...extra });

/** 一间开着的房间：说书人的页面 tab-1，前几台手机按顺序坐在 1、2、3 …… 号。 */
async function openRoom(phones = 0) {
  let turn = 0, room = null;
  const publish = async (players = people(), page = "tab-1", action = room ? "publish" : "create", extra = {}) => {
    turn += 1;
    const result = await host(HOST, action, room, { page, turn, board: board(players), ...extra });
    room ??= result.room;
    return result;
  };
  await publish();
  const st = {
    room, publish,
    async sit(n, seat) {
      const seen = await phone(n, "state", room);
      const { name } = seen.board.players.find((player) => player.seat === seat);
      return phone(n, "claim", room, { seat, name, layout: seen.layout });
    },
    /** 说书人核对时看到的：几号玩家、哪一次认领。 */
    async item(who, content = role("厨师" + who)) {
      const { seats } = await host(HOST, "seats", room);
      const { claim, player } = seats.find((seat) => seat.player === "secret-" + who);
      return { claim, player, content };
    },
    /** 说书人页的下一个序号：同步、发送、撤回共用一个计数。 */
    next: () => { turn += 1; return turn; },
    send: (...items) => send(HOST, "send", room, { page: "tab-1", turn: st.next(), items }),
    recall: (claim) => send(HOST, "recall", room, { page: "tab-1", turn: st.next(), claim }),
    list: async () => (await send(HOST, "list", room)).claims,
    async sentTo(who) {
      const { claim } = await st.item(who);
      return (await st.list()).find((item) => item.claim === claim)?.role;
    },
  };
  for (let index = 0; index < phones; index += 1) await st.sit(GUEST[index], index + 1);
  return st;
}
/** 手机现在看得到的身份名；没有就是 null。 */
const shown = async (n, room) => (await phone(n, "state", room)).letters?.[0]?.content.name ?? null;
const letters = async () => (await admin("select count(*)::int n from room_private.letters"))[0].n;

const checks = {
  async "sending, receiving, seeing"() {
    const st = await openRoom(2);
    assert.deepEqual((await phone(GUEST[0], "state", st.room)).letters, []);
    assert.deepEqual((await st.list()).map((item) => [item.sure, item.role]), [[true, null], [true, null]]);
    const sent = await st.send(await st.item(1), await st.item(2, role("小恶魔", { type: "demon", alignment: "evil" })));
    assert.deepEqual(sent.refused, []);
    assert.deepEqual(sent.claims.map((item) => item.role), [
      { name: "厨师1", alignment: "good", got: false, seen: false }, { name: "小恶魔", alignment: "evil", got: false, seen: false }]);

    const [letter] = (await phone(GUEST[0], "state", st.room)).letters;
    assert.deepEqual({ ...letter, id: undefined }, { id: undefined, kind: "role", slot: "", again: false, seen: false, content: role("厨师1") });
    assert.equal((await st.sentTo(1)).got, false, "asking is not yet having it");
    // 手机说它已经拿到了：不再带内容，说书人看到「收到」
    const [held] = (await phone(GUEST[0], "state", st.room, { letters: [letter.id] })).letters;
    assert.deepEqual([held.id, held.content, held.seen], [letter.id, undefined, false]);
    assert.deepEqual(await st.sentTo(1), { name: "厨师1", alignment: "good", got: true, seen: false });
    const [seen] = (await phone(GUEST[0], "state", st.room, { letters: [letter.id], seen: [letter.id] })).letters;
    assert.equal(seen.seen, true);
    assert.deepEqual(await st.sentTo(1), { name: "厨师1", alignment: "good", got: true, seen: true });
    const [{ at }] = await admin("select seen at from room_private.letters where id = $1", [letter.id]);
    await phone(GUEST[0], "state", st.room, { seen: [letter.id] });
    assert.deepEqual((await admin("select seen at from room_private.letters where id = $1", [letter.id]))[0].at, at, "the first time counts");
    assert.deepEqual(await st.sentTo(2), { name: "小恶魔", alignment: "evil", got: false, seen: false });
    // 认领、保存笔记的回答里也带着
    assert.equal((await phone(GUEST[0], "save", st.room, { memo: "笔记", letters: [] })).letters[0].content.name, "厨师1");
  },

  async "nobody else learns anything"() {
    const st = await openRoom(3);
    const others = [ANON, GUEST[1], GUEST[3], OTHER, HOST]; // 没登录、别的玩家、没坐下的、别的账号、房主自己
    const look = async (n, extra) => JSON.stringify([await phone(n, "state", st.room, extra), await phone(n, "state", st.room, { sit: true, ...extra }),
      await guest(n, "state", st.room), await old(n, "read", st.room), ...(n ? [await old(n, "mine", st.room)] : [])]);
    const before = [];
    for (const n of others) before.push(await look(n));
    await st.send(await st.item(1, role("只有甲知道")));
    const { claim } = await st.item(1);
    const [{ id }] = (await phone(GUEST[0], "state", st.room)).letters;
    // 有没有发过、发给了谁，都看不出来；拿着别人的 id 去问、去标已看，也和没有这个 id 一样
    for (const [index, n] of others.entries()) {
      assert.equal(await look(n), before[index], `user ${n}`);
      assert.equal(await look(n, { letters: [id, claim], seen: [id, claim] }), before[index], `user ${n} with the id`);
    }
    assert.deepEqual(await st.sentTo(1), { name: "只有甲知道", alignment: "good", got: false, seen: false });
    // 只认座位的人自己：阶段 1 的手机、旧手机都看不到，说书人看得出它没收到
    for (const seen of [await guest(GUEST[0], "state", st.room), await old(GUEST[0], "mine", st.room)]) assert.ok(!JSON.stringify(seen).includes("只有甲知道"));

    // 发、撤回、看发送情况只给房主
    const item = await st.item(1);
    for (const [n, reason] of [[OTHER, /^error: unavailable$/i], [GUEST[0], /account required/], [ANON, /permission denied/]]) {
      for (const [action, payload] of [["list"], ["send", { page: "tab-1", turn: 99, items: [item] }], ["recall", { page: "tab-1", turn: 99, claim }], ["peek"], [null]]) {
        await rejects(send(n, action, st.room, payload), reason);
      }
    }
    const theirs = await host(OTHER, "create", null, { page: "tab-x", turn: 1, board: board() });
    assert.deepEqual((await send(OTHER, "send", theirs.room, { page: "tab-x", turn: 2, items: [item] })).refused, [claim], "a claim of another room");
    assert.equal((await send(OTHER, "recall", theirs.room, { page: "tab-x", turn: 3, claim })).recalled, undefined);
    assert.equal(await shown(GUEST[0], st.room), "只有甲知道");
    // 表和内部函数不开放
    for (const n of [ANON, GUEST[0], OTHER, HOST]) {
      await login(n);
      await rejects(db.query("select * from room_private.letters"), { code: "42501" });
      await rejects(db.query("delete from room_private.letters"), { code: "42501" });
      await rejects(db.query("select * from room_private.sendings"), { code: "42501" });
      await rejects(db.query("select room_private.role_letter('{}')"), { code: "42501" });
      await rejects(db.query("select sure from public.notes_seats"), { code: "42501" });
    }
    // 说书人的回答里没有账号，也没有能力原文
    const list = JSON.stringify(await send(HOST, "list", st.room));
    for (const secret of ["的能力", ...GUEST.map(user), user(HOST)]) assert.ok(!list.includes(secret), secret);
  },

  async "a letter follows the person, not the seat"() {
    const st = await openRoom(2);
    await st.send(await st.item(1), await st.item(2));
    // 说书人换座：还是同一次认领，内容跟着人走
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual([await shown(GUEST[0], st.room), await shown(GUEST[1], st.room)], ["厨师1", "厨师2"]);
    // 玩家自己换座：旧的内容没了，新座位上没有，坐回去也没有
    const [{ id }] = (await phone(GUEST[0], "state", st.room)).letters;
    assert.deepEqual((await st.sit(GUEST[0], 4)).letters, []);
    assert.equal(await letters(), 1);
    assert.deepEqual((await st.sit(GUEST[0], 2)).letters, []);
    assert.deepEqual((await phone(GUEST[0], "state", st.room, { letters: [id], seen: [id] })).letters, []);
    await st.send(await st.item(1));
    // 换座位没成功的，不算换
    assert.equal((await st.sit(GUEST[0], 1)).error, "taken");
    assert.equal(await shown(GUEST[0], st.room), "厨师1");
    // 退出后看不到，重新坐回来也看不到，别人坐下来更看不到
    assert.equal((await phone(GUEST[0], "leave", st.room)).letters, undefined);
    assert.equal(await shown(GUEST[0], st.room), null);
    assert.deepEqual((await st.sit(GUEST[2], 2)).letters, []);
    await phone(GUEST[2], "leave", st.room);
    assert.deepEqual((await st.sit(GUEST[0], 2)).letters, []);
    // 被释放、玩家离场
    await st.send(await st.item(1));
    await host(HOST, "release", st.room, { claim: (await st.item(1)).claim });
    assert.equal(await shown(GUEST[0], st.room), null);
    await st.publish(people([1, 3, 4, 5]));
    assert.equal(await shown(GUEST[1], st.room), null);
    assert.equal(await letters(), 0, "nothing is left behind");
    // 旧接口也能退到同一条路上：旧手机认领别人空出来的座位
    await admin("update room_private.players set came = null");
    await old(GUEST[3], "claim", st.room, { chosen: 1 });
    assert.deepEqual((await phone(GUEST[3], "state", st.room)).letters, []);
  },

  async "what the storyteller checked must still hold"() {
    const st = await openRoom(3);
    const checked = [await st.item(1), await st.item(2), await st.item(3)];
    // 核对之后：1 号被释放又被别人认领，2 号自己换到了 4 号
    await host(HOST, "release", st.room, { claim: checked[0].claim });
    await st.sit(GUEST[3], 1);
    await st.sit(GUEST[1], 4);
    const sent = await st.send(...checked);
    assert.deepEqual(sent.refused, [checked[0].claim, checked[1].claim]);
    assert.deepEqual([await shown(GUEST[3], st.room), await shown(GUEST[1], st.room), await shown(GUEST[2], st.room)], [null, null, "厨师3"]);
    // 认领还是那一次，但说书人以为那是别人
    assert.equal((await st.send({ ...await st.item(3), player: "secret-1" })).refused.length, 1);
    for (const missing of [{ player: null }, { player: undefined }, { claim: null }, { claim: undefined }, { claim: "x" }]) {
      assert.equal((await st.send({ ...await st.item(3, role("不该发")), ...missing })).refused.length, 1, JSON.stringify(missing));
    }
    assert.equal(await shown(GUEST[2], st.room), "厨师3");
    // 说书人换座不影响：还是那个人
    const item = await st.item(3, role("占卜师"));
    await st.publish(people([3, 2, 1, 4, 5]));
    assert.deepEqual((await st.send(item)).refused, []);
    assert.equal(await shown(GUEST[2], st.room), "占卜师");
    // 同步换到别的页面（那边的魔典可能更新）：先前的页面不能再发
    await st.publish(people([3, 2, 1, 4, 5]), "tab-2", "open", { force: true });
    for (const page of ["tab-1", null, undefined]) {
      assert.deepEqual(await send(HOST, "send", st.room, { page, turn: 99, items: [await st.item(3, role("旧的"))] }), { superseded: true });
      assert.deepEqual(await send(HOST, "recall", st.room, { page, turn: 99, claim: (await st.item(3)).claim }), { superseded: true });
    }
    assert.equal(await shown(GUEST[2], st.room), "占卜师");
    // 房间还没有新页面同步过：不知道谁是谁，什么都不发
    const plain = await old(HOST, "create", null, { snapshot: withoutIds(board()) });
    await old(GUEST[4], "claim", plain, { chosen: 1 });
    for (const page of ["tab-1", null, undefined]) assert.deepEqual(await send(HOST, "send", plain, { page, turn: 1, items: [item] }), { superseded: true });
    assert.deepEqual((await send(HOST, "list", plain)).claims, []);
  },

  async "sending again and taking back"() {
    const st = await openRoom(2);
    await st.send(await st.item(1), await st.item(2));
    const first = (await phone(GUEST[0], "state", st.room)).letters[0];
    await phone(GUEST[0], "state", st.room, { letters: [first.id], seen: [first.id] });
    await st.send(await st.item(1, role("共情者")));
    // 手上那份旧的不算数了：带来新内容，看过旧的不等于看过新的
    const [next] = (await phone(GUEST[0], "state", st.room, { letters: [first.id], seen: [first.id] })).letters;
    assert.deepEqual([next.content.name, next.again, next.seen], ["共情者", true, false]);
    assert.notEqual(next.id, first.id);
    assert.deepEqual(await st.sentTo(1), { name: "共情者", alignment: "good", got: false, seen: false });
    assert.equal(await letters(), 2, "one for each person, the former one is gone");
    await phone(GUEST[0], "state", st.room, { seen: [next.id] });
    // 撤回：立刻看不到，说书人知道他看没看过；再撤一次、撤没发过的都没有事
    const { claim } = await st.item(1);
    const taken = await st.recall(claim);
    assert.deepEqual([taken.recalled, taken.claims[0].role, taken.claims[1].role.name], [true, null, "厨师2"]);
    assert.deepEqual((await phone(GUEST[0], "state", st.room, { letters: [next.id], seen: [next.id] })).letters, []);
    assert.equal((await st.recall(claim)).recalled, undefined);
    assert.equal((await st.recall((await st.item(2)).claim)).recalled, false);
    for (const wrong of [undefined, null, "x"]) assert.equal((await st.recall(wrong)).recalled, undefined);
    assert.equal(await letters(), 0);
    await st.send(await st.item(1));
    assert.equal((await phone(GUEST[0], "state", st.room)).letters[0].again, false);
  },

  async "only a phone that already had one is told that it changed"() {
    const st = await openRoom(1);
    const again = async (payload) => (await phone(GUEST[0], "state", st.room, payload)).letters[0].again;
    await st.send(await st.item(1));
    await st.send(await st.item(1, role("共情者")));
    assert.equal(await again(), false, "the first one never arrived");
    // 同一批里同一次认领出现两次：只留后一份，也不算重发
    await st.send(await st.item(1, role("占卜师")), await st.item(1, role("士兵")));
    assert.equal(await shown(GUEST[0], st.room), "士兵");
    assert.equal(await again(), false);
    const [{ id }] = (await phone(GUEST[0], "state", st.room)).letters;
    await phone(GUEST[0], "state", st.room, { letters: [id] });
    await st.send(await st.item(1, role("僧侣")));
    assert.equal(await again(), true);
    // 收到过第一份，中间那份没收到：对他来说还是有更新
    await st.send(await st.item(1, role("镇长")));
    assert.equal(await again(), true);
  },

  async "a late request changes nothing"() {
    const st = await openRoom(2);
    const { claim } = await st.item(1);
    const request = async (action, extra) => {
      const payload = { page: "tab-1", turn: st.next(), ...extra };
      return () => send(HOST, action, st.room, payload);
    };
    // 先发 A，A 在路上耽搁了，改发 B
    const a = await request("send", { items: [await st.item(1, role("甲方案"))] });
    const b = await request("send", { items: [await st.item(1, role("乙方案"))] });
    assert.deepEqual((await b()).refused, []);
    const [{ id }] = (await phone(GUEST[0], "state", st.room)).letters;
    assert.deepEqual(await a(), { stale: true });
    assert.deepEqual(await b(), { stale: true }, "the same request twice counts once");
    assert.equal((await phone(GUEST[0], "state", st.room)).letters[0].id, id);
    // 撤回之后才到的发送：不会又出现
    const c = await request("send", { items: [await st.item(1, role("丙方案"))] });
    assert.equal((await st.recall(claim)).recalled, false);
    for (const late of [a, b, c]) assert.deepEqual(await late(), { stale: true });
    assert.equal(await letters(), 0);
    // 晚到的撤回：收不走后来发的
    const recall = await request("recall", { claim });
    await st.send(await st.item(1, role("丁方案")));
    assert.deepEqual(await recall(), { stale: true });
    assert.equal(await shown(GUEST[0], st.room), "丁方案");
    // 同步圆桌用同一个计数，但先到后到不影响发送
    const between = await request("send", { items: [await st.item(1, role("戊方案"))] });
    await st.publish(people([2, 1, 3, 4, 5]));
    assert.deepEqual((await between()).refused, []);

    // 同步换到别的页面又换回来：换走之前耽搁的那次也不算
    const before = await request("send", { items: [await st.item(1, role("换走之前"))] });
    const undo = await request("recall", { claim });
    await host(HOST, "open", st.room, { page: "tab-2", turn: 1, board: board(), force: true });
    assert.deepEqual((await send(HOST, "send", st.room, { page: "tab-2", turn: 2, items: [await st.item(1, role("另一页"))] })).refused, []);
    for (const late of [before, undo]) assert.deepEqual(await late(), { superseded: true });
    await st.publish(people(), "tab-1", "open", { force: true });
    for (const late of [before, undo]) assert.deepEqual(await late(), { stale: true });
    assert.equal(await shown(GUEST[0], st.room), "另一页");
    assert.deepEqual((await st.send(await st.item(1))).refused, []);
    assert.equal((await st.recall(claim)).recalled, false);

    // 没带序号的不收；看名单不用带
    for (const turn of [undefined, null, 0, -1, "5"]) {
      for (const action of ["send", "recall"]) {
        await rejects(send(HOST, action, st.room, { page: "tab-1", turn, claim, items: [await st.item(1)] }), /invalid turn|cannot cast jsonb/);
      }
    }
    // 整批被拒绝的不占用序号，改好以后能用同一个序号再发
    const turn = st.next();
    await rejects(send(HOST, "send", st.room, { page: "tab-1", turn, items: [await st.item(1, {})] }), /invalid letter/);
    assert.deepEqual((await send(HOST, "send", st.room, { page: "tab-1", turn, items: [await st.item(1)] })).refused, []);
    await admin("delete from public.notes_rooms");
    assert.equal((await admin("select count(*)::int n from room_private.sendings"))[0].n, 0);
  },

  async "the content is rebuilt, and refused without repeating it"() {
    const st = await openRoom(1);
    const long = await st.item(1, { name: "名".repeat(90), type: "demon", alignment: "evil", ability: "能".repeat(3000),
      trueRole: "酒鬼", storytellerNotes: "是酒鬼", nested: { note: "是酒鬼" } });
    await st.send({ ...long, note: "是酒鬼" });
    const [{ content }] = (await phone(GUEST[0], "state", st.room)).letters;
    assert.deepEqual(content, { name: "名".repeat(80), type: "demon", alignment: "evil", ability: "能".repeat(2000) });
    assert.ok(!JSON.stringify(await admin("select * from room_private.letters")).includes("酒鬼"));
    // 不认识的类型和阵营不留；没有阵营、没有能力也可以
    for (const extra of [{}, { ability: null }, { type: { note: "是酒鬼" }, alignment: ["evil"] }]) {
      await st.send(await st.item(1, { name: "\u3000\n乞丐 ", type: "beggar", alignment: "是酒鬼", ...extra }));
      assert.deepEqual((await phone(GUEST[0], "state", st.room)).letters[0].content, { name: "乞丐" });
    }

    const quiet = async (promise, pattern) => {
      const error = await promise.then(() => assert.fail("not refused"), (reason) => reason);
      assert.match(error.message, pattern);
      const said = [error.message, error.detail, error.hint, error.where].join(" ");
      for (const secret of ["乞丐", "机密", "secret-1", user(GUEST[0]), long.claim]) assert.ok(!said.includes(secret), said);
    };
    const good = await st.item(1, role("不该发"));
    for (const broken of [{}, null, [], "机密", { name: "" }, { name: "  " }, { name: null, ability: "机密" },
      { name: { trueRole: "机密" } }, { name: ["机密"] }, { name: 7 }, { name: true }, { name: "\n" }, { name: "\u3000" }, { name: " \t\r\n\u00a0\u3000\ufeff" },
      { name: "乞丐", ability: { trueRole: "机密" } }, { name: "乞丐", ability: ["机密"] }, { name: "乞丐", ability: 7 }]) {
      // 有一份不对就整批不发
      await quiet(st.send(good, { ...good, content: broken }), /invalid letter/);
    }
    for (const items of [null, undefined, "机密", {}, [], Array(101).fill(good)]) {
      await quiet(send(HOST, "send", st.room, { page: "tab-1", turn: st.next(), items }), /invalid items/);
    }
    for (const action of ["机密", null, "Send"]) await quiet(send(HOST, action, st.room, { page: "tab-1", turn: st.next(), items: [good] }), /invalid action/);
    for (const n of [ANON, GUEST[0]]) await quiet(phone(n, null, st.room), /invalid action|identity required/);
    for (const value of [null, "x", {}, 7, [null, 7, {}]]) {
      assert.equal((await phone(GUEST[0], "state", st.room, { letters: value, seen: value })).letters[0].content.name, "乞丐", JSON.stringify(value));
    }
    assert.deepEqual(await st.sentTo(1), { name: "乞丐", alignment: null, got: false, seen: false });
  },

  async "claims made before anyone knew who was who are marked"() {
    // 旧说书人页面开的房间：新旧手机的认领都没有可靠的标识
    const room = await old(HOST, "create", null, { snapshot: withoutIds(board()) });
    await old(GUEST[0], "claim", room, { chosen: 1 });
    const seen = await phone(GUEST[1], "state", room);
    await phone(GUEST[1], "claim", room, { seat: 2, name: "乙", layout: seen.layout });
    await host(HOST, "open", room, { page: "tab-1", turn: 1, board: board(), force: true });
    const sure = async () => (await send(HOST, "list", room)).claims.map((item) => item.sure);
    assert.deepEqual(await sure(), [false, false]);
    // 旧手机只说几号，不说它看到的是谁，什么时候认领都要核对；新手机自己换过座位就清楚了
    await old(GUEST[2], "claim", room, { chosen: 3 });
    assert.deepEqual(await sure(), [false, false, false]);
    const now = await phone(GUEST[1], "state", room);
    await phone(GUEST[1], "claim", room, { seat: 4, name: "丁", layout: now.layout });
    assert.deepEqual(await sure(), [false, false, true]); // 按座位排：1、3、4 号
    await host(HOST, "publish", room, { page: "tab-1", turn: 2, board: board(people([2, 1, 3, 4, 5])) });
    assert.deepEqual(await sure(), [false, false, true], "moving people changes nothing about it");

    // 旧手机照着换座之前的画面认领 1 号，记到了换过来的人身上
    const st = await openRoom();
    await st.publish(people([2, 1, 3, 4, 5]));
    await admin("update room_private.players set came = now() - interval '46 seconds'");
    await old(GUEST[0], "claim", st.room, { chosen: 1 });
    assert.deepEqual((await host(HOST, "seats", st.room)).seats[0].player, "secret-2");
    assert.deepEqual((await st.list()).map((item) => item.sure), [false]);
    await st.sit(GUEST[1], 2);
    assert.deepEqual((await st.list()).map((item) => item.sure), [false, true]);
  },

  async "a team member's letter comes to the account"() {
    const [LEAD, ...MEMBERS] = [11, 12, 13, 14, 15, 16];
    const lobby = async (n, op, target, payload = {}) => { await login(n); return value("public.team_lobby($1,$2,$3)", [op, target, payload]); };
    const { id } = await lobby(LEAD, "create", null, { nickname: "说书人", kind: "host", mode: "线下", title: "周五局", area: "静安", details: "", fee: "",
      script: "s001", intro: "", starts: "2099-01-01", ends: "2099-01-02", minimum: 5, goal: 5, capacity: 5 });
    for (const n of MEMBERS) await lobby(n, "join", id, { kind: "player", nickname: "队员" + n });
    const seats = (await lobby(LEAD, "detail", id))[0].members.filter((m) => m.kind === "player").map((m) => m.seat);
    const { round, room } = await lobby(LEAD, "start", id, { seats, script: "s001" });
    const roster = MEMBERS.map((n, index) => ({ id: `player-${round}-${index + 1}`, seat: index + 1, name: "队员" + n, dead: false, vote: false }));
    await host(LEAD, "open", room, { page: "tab-1", turn: 1, board: board(roster) });
    const { mine } = await phone(MEMBERS[0], "state", room, { sit: true });
    const { claims } = await send(LEAD, "send", room, { page: "tab-1", turn: 2, items: [{ claim: mine.claim, player: roster[0].id, content: role("市长") }] });
    assert.deepEqual(claims.map((item) => [item.sure, item.role.name]), [[true, "市长"]]);
    assert.equal((await phone(MEMBERS[0], "state", room, { sit: true })).letters[0].content.name, "市长");
    assert.ok(!JSON.stringify(await phone(MEMBERS[1], "state", room, { sit: true })).includes("市长"));
  },

  async "everything goes with the room"() {
    const st = await openRoom(2);
    await st.send(await st.item(1), await st.item(2));
    await admin("update public.notes_rooms set expires = now() - interval '1 second' where code = $1", [st.room]);
    await rejects(phone(GUEST[0], "state", st.room), /unavailable/);
    for (const [action, payload] of [["list"], ["recall", { page: "tab-1", turn: 99 }], ["send", { page: "tab-1", turn: 99, items: [] }]]) await rejects(send(HOST, action, st.room, payload), /unavailable/);
    assert.equal(await letters(), 2);
    await db.exec("reset role");
    assert.equal(await value("public.purge_notes_rooms()"), 1);
    assert.equal(await letters(), 0);
    const closed = await openRoom(1);
    await closed.send(await closed.item(1));
    await old(HOST, "close", closed.room);
    assert.equal(await letters(), 0);
    await rejects(phone(GUEST[0], "state", closed.room), /unavailable/);
    // 玩家的账号被清理：认领没了，内容也没了
    const gone = await openRoom(1);
    await gone.send(await gone.item(1));
    await admin("delete from auth.users where id = $1", [user(GUEST[0])]);
    assert.equal(await letters(), 0);
    await admin("insert into auth.users values ($1)", [user(GUEST[0])]);
  },

  // docs/rooms.md 里的回滚语句：房间、认领、笔记都在，回到阶段 1；之后可以重新执行。
  async "rolling back and running it again"() {
    const st = await openRoom(1);
    await phone(GUEST[0], "save", st.room, { memo: "回滚也在" });
    await st.send(await st.item(1));
    await locksFirst(migration, "迁移");
    await locksFirst(rollbackOf("room_letters"), "回滚");
    await run(rollbackOf("room_letters"));
    for (const n of [ANON, GUEST[0]]) await rejects(phone(n, "state", st.room), { code: "42883" });
    await rejects(send(HOST, "list", st.room), { code: "42883" });
    assert.deepEqual(await admin("select to_regclass('room_private.letters') t, to_regclass('room_private.sendings') s"), [{ t: null, s: null }]);
    const { mine } = await guest(GUEST[0], "state", st.room);
    assert.deepEqual([mine.seat, mine.memo], [1, "回滚也在"]);
    const seen = await guest(GUEST[0], "state", st.room);
    assert.equal((await guest(GUEST[0], "claim", st.room, { seat: 3, name: "丙", layout: seen.layout })).mine.seat, 3);
    assert.ok((await st.publish()).seats);
    await run(migration);
    assert.equal(await shown(GUEST[0], st.room), null, "what was sent before is gone");
    await st.send(await st.item(3));
    assert.equal(await shown(GUEST[0], st.room), "厨师3");

    // 连座位的迁移一起回滚也不留下半截；按顺序重新执行就都回来了
    await run(rollbackOf("room_seats"));
    for (const name of ["notes_room_phone", "notes_room_send", "notes_room_guest"]) await rejects(rpc(name)(HOST, "state", st.room), { code: "42883" });
    assert.equal((await old(GUEST[0], "mine", st.room)).memo, "回滚也在");
    assert.equal((await old(GUEST[1], "claim", st.room, { chosen: 2 })).seat, 2);
    await run(read(SEATS));
    await run(migration);
    const again = await openRoom(1);
    await again.send(await again.item(1));
    assert.equal(await shown(GUEST[0], again.room), "厨师1");
  },
};

async function setup() {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 30) i;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true) = 'true') $$;
    grant usage on schema auth to anon, authenticated;
    create schema realtime;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ select $$;`);
  // 一张表都没有的数据库：也是这句中文，不是表不存在的英文报错。
  await rejects(db.exec(migration), /请先执行 20261224000000_room_seats\.sql/);
  await db.exec("rollback");
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (!file.includes("purge") && file < SEATS) await db.exec(read(file));
  }
  // 座位的迁移还没执行：说清楚先执行哪一份，什么也不改。
  await rejects(db.exec(migration), /请先执行 20261224000000_room_seats\.sql/);
  await db.exec("rollback");
  assert.deepEqual(await admin("select column_name from information_schema.columns where table_name = 'notes_seats' and column_name = 'sure'"), []);
  assert.equal((await admin("select to_regproc('public.notes_room_send') f, to_regproc('public.notes_room_phone') g, to_regnamespace('room_private') n"))[0].n, null);

  await db.exec(read(SEATS));
  // 执行前就开着的房间：认领和笔记都留着，但说不准当时知不知道是谁。
  const { room } = await host(HOST, "create", null, { page: "tab-1", turn: 1, board: board() });
  await guest(GUEST[0], "claim", room, { seat: 2, name: "乙", layout: 1 });
  await guest(GUEST[0], "save", room, { memo: "升级前写的" });
  await run(migration);
  const { claims: [{ claim, sure }] } = await send(HOST, "list", room);
  assert.equal(sure, false);
  await send(HOST, "send", room, { page: "tab-1", turn: 2, items: [{ claim, player: "secret-2", content: role("厨师") }] });
  // 重复执行：发过的还在；再执行一遍座位的迁移也一样。
  await run(migration);
  await run(read(SEATS));
  const seen = await phone(GUEST[0], "state", room);
  assert.deepEqual([seen.mine.claim, seen.mine.memo, seen.letters[0].content.name], [claim, "升级前写的", "厨师"]);

  const functions = await admin(`select p.oid::regprocedure::text name, array_to_string(p.proconfig,';') config, p.prosecdef definer
    from pg_proc p where p.proname in ('claim_checked','role_letter','page_changed','take_turn','notes_room_send','notes_room_phone')`);
  assert.equal(functions.length, 6);
  for (const { name, config } of functions) assert.equal(config, 'search_path=""', name);
  for (const name of ["claim_checked()", "role_letter(jsonb)", "page_changed()", "take_turn(uuid,text,bigint)"]) for (const who of ["anon", "authenticated"]) {
    assert.equal((await admin("select has_function_privilege($1,$2,'execute') may", [who, "room_private." + name]))[0].may, false, `${who} ${name}`);
  }
  // 内存数据库只有一个连接，演不出真正的同时；这里确认发送先锁住房间再看认领，和换座、释放、认领一致。
  const [{ prosrc: source }] = await admin("select prosrc from pg_proc where proname = 'notes_room_send'");
  assert.ok(source.indexOf("for no key update") > 0 && source.indexOf("for no key update") < source.indexOf("notes_seats"));
}

let failed = 0;
try {
  await setup();
  for (const [name, check] of Object.entries(checks)) {
    try {
      await admin("delete from public.notes_rooms"); // 每账号最多 10 个房间
      await check();
    } catch (error) {
      failed += 1;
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
else console.log("Room letters OK");

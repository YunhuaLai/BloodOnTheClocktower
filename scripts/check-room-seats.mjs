// 多人房间的座位（supabase/migrations/20261224000000_room_seats.sql）：认领跟着玩家走、释放、停止认领、退出和换座、
// 小队自动入座、新旧页面混用、过期清理和回滚。只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-room-seats.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const MIGRATION = "20261224000000_room_seats.sql";
const user = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const HOST = 1, OTHER = 2, ANON = 0;
const GUEST = [21, 22, 23, 24, 25, 26]; // 扫码进来的匿名身份

async function login(n) {
  await db.exec(`reset role; set role ${n ? "authenticated" : "anon"};
    set app.uid='${n ? user(n) : ""}'; set app.guest='${n >= 20}';`);
}
const value = async (sql, args = []) => (await db.query(`select ${sql} as value`, args.map((arg) =>
  arg && typeof arg === "object" ? JSON.stringify(arg) : arg))).rows[0].value;
const admin = async (sql, args) => { await db.exec("reset role"); return (await db.query(sql, args)).rows; };
// 旧页面用的接口
const old = async (n, action, room, { snapshot = null, chosen = null, message = null } = {}) => {
  await login(n);
  return value("public.notes_room($1,$2,$3,$4,$5)", [action, room, snapshot, chosen, message]);
};
const host = async (n, action, room, payload = {}) => {
  await login(n);
  return value("public.notes_room_host($1,$2,$3)", [action, room, payload]);
};
const guest = async (n, action, room, payload = {}) => {
  await login(n);
  return value("public.notes_room_guest($1,$2,$3)", [action, room, payload]);
};
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const people = (order = [1, 2, 3, 4, 5], names = NAMES) => order.map((who, index) =>
  ({ id: "secret-" + who, seat: index + 1, name: names[who - 1] ?? "", dead: false, vote: false }));
const board = (players = people()) => ({ day: true, number: 1, highest: 0, threshold: 3, end: 0, left: 0, private: "secret-role", players });
const withoutIds = (snapshot) => ({ ...snapshot, players: snapshot.players.map(({ id, ...rest }) => rest) });

// 说书人的一个页面：发第几次由它自己数。
const page = (n, name, room) => {
  let turn = 0;
  return {
    get room() { return room; },
    async send(action, players = people(), extra = {}) {
      turn += 1;
      const result = await host(n, action, room, { page: name, turn, board: board(players), ...extra });
      room ??= result.room;
      return result;
    },
  };
};
const claim = async (n, room, seat, seen) => {
  seen ??= await guest(n, "state", room);
  const name = seen.board.players.find((player) => player.seat === seat)?.name || "";
  return guest(n, "claim", room, { seat, name, layout: seen.layout });
};
const at = async (n, room) => { const { mine } = await guest(n, "state", room); return mine ? `${mine.seat} ${mine.name}` : null; };
const seatOf = (result, player) => result.seats.find((item) => item.player === "secret-" + player);

const checks = {
  async "swapping, rotating and removing players"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    const { room } = st;
    for (const [index, seat] of [1, 2, 3, 4].entries()) assert.equal((await claim(GUEST[index], room, seat)).mine.seat, seat);
    await guest(GUEST[0], "save", room, { memo: "甲的笔记" });
    const before = (await guest(GUEST[0], "state", room)).mine;

    // 两座互换：都有人认领，不能撞主键
    await st.send("publish", people([2, 1, 3, 4, 5]));
    assert.equal(await at(GUEST[0], room), "2 甲");
    assert.equal(await at(GUEST[1], room), "1 乙");
    const after = (await guest(GUEST[0], "state", room, { mark: before.mark })).mine;
    assert.equal(after.claim, before.claim, "a swap is still the same claim");
    assert.equal(after.memo, undefined, "a memo the phone already has is not sent again");
    assert.equal((await guest(GUEST[0], "state", room)).mine.memo, "甲的笔记");
    // 三人轮换
    await st.send("publish", people([3, 2, 1, 4, 5]));
    await st.send("publish", people([1, 3, 2, 4, 5]));
    assert.deepEqual([await at(GUEST[0], room), await at(GUEST[1], room), await at(GUEST[2], room)], ["1 甲", "3 乙", "2 丙"]);
    // 和没人认领的座位换
    await st.send("publish", people([5, 3, 2, 4, 1]));
    assert.equal(await at(GUEST[0], room), "5 甲");
    assert.deepEqual((await guest(ANON, "state", room)).taken.sort(), [2, 3, 4, 5]);

    // 玩家离场：后面的人往前挪，他自己的认领失效，笔记留给他自己
    await guest(GUEST[2], "save", room, { memo: "丙的笔记" });
    await st.send("publish", people([5, 2, 4, 1]));
    assert.deepEqual([await at(GUEST[0], room), await at(GUEST[1], room), await at(GUEST[3], room)], ["4 甲", "2 乙", "3 丁"]);
    const removed = await guest(GUEST[2], "state", room);
    assert.equal(removed.mine, undefined);
    assert.deepEqual(removed.was, { reason: "removed", memo: "丙的笔记" });
    await st.send("publish", people([5, 2, 4, 1, 3]));
    assert.equal(await at(GUEST[2], room), null, "coming back does not bring the claim back");
    assert.equal((await claim(GUEST[2], room, 5)).mine.memo, "丙的笔记");

    // 改名字
    await st.send("publish", people([5, 2, 4, 1, 3], ["甲甲", ...NAMES.slice(1)]));
    assert.equal(await at(GUEST[0], room), "4 甲甲");
  },

  async "claiming while the storyteller moves people"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    const { room } = st;
    const seen = await guest(GUEST[0], "state", room);
    await st.send("publish", people([2, 1, 3, 4, 5]));
    // 手机上看到的还是 1 号甲
    const late = await guest(GUEST[0], "claim", room, { seat: 1, name: "甲", layout: seen.layout });
    assert.equal(late.error, "changed");
    assert.equal(late.mine, undefined);
    assert.equal(late.board.players[0].name, "乙", "the answer carries the new seats");
    assert.equal((await claim(GUEST[0], room, 3, seen)).mine.name, "丙", "a seat nobody moved from is fine");
    // 说书人把这个座位改成了别人的名字
    await st.send("publish", people([2, 1, 3, 4, 5], [...NAMES.slice(0, 3), "新来的", "戊"]));
    assert.equal((await claim(GUEST[1], room, 4, seen)).error, "changed");
    // 没填名字时只能靠座位表的版本分辨
    const blank = page(HOST, "tab-1");
    await blank.send("create", people(undefined, []));
    const unnamed = await guest(GUEST[1], "state", blank.room);
    await blank.send("publish", people([2, 1, 3, 4, 5], []));
    assert.equal((await claim(GUEST[1], blank.room, 1, unnamed)).error, "changed");
    // 换来换去回到原位，人还是那个人
    await blank.send("publish", people(undefined, []));
    assert.equal((await claim(GUEST[1], blank.room, 1)).mine.seat, 1);
    await blank.send("publish", people([2, 1, 3, 4, 5], []));
    assert.equal(await at(GUEST[1], blank.room), "2 ");

    // 旧手机只说座位号：刚换过人的位置先不让认，别的照常
    const busy = page(HOST, "tab-1");
    await busy.send("create");
    await busy.send("publish", people([2, 1, 3, 4, 5]));
    await rejects(old(GUEST[2], "claim", busy.room, { chosen: 1 }), /seat just moved/);
    assert.deepEqual(await old(GUEST[2], "claim", busy.room, { chosen: 3 }), { seat: 3, memo: "" });
    await admin("update room_private.players set came = now() - interval '1 minute' where room = $1", [busy.room]);
    assert.equal((await old(GUEST[3], "claim", busy.room, { chosen: 1 })).seat, 1);
    await busy.send("publish");
    assert.equal((await old(GUEST[3], "mine", busy.room)).seat, 2, "an old phone's seat follows its player too");
    // 名单里已经没有的座位
    await busy.send("publish", people([1, 2, 3, 4]));
    await rejects(old(GUEST[4], "claim", busy.room, { chosen: 5 }), /invalid action/);
  },

  async "one seat for each person, one person for each seat"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    const { room } = st;
    await claim(GUEST[0], room, 1);
    assert.equal((await claim(GUEST[1], room, 1)).error, "taken");
    await rejects(old(GUEST[1], "claim", room, { chosen: 1 }), /duplicate key/);
    assert.equal((await claim(GUEST[1], room, 9)).error, "changed");
    assert.equal((await claim(GUEST[1], room, 2)).mine.seat, 2);
    // 玩家自己换座：笔记带着走，认领是新的一次；占着的换不过去
    await guest(GUEST[1], "save", room, { memo: "我的" });
    const first = (await guest(GUEST[1], "state", room)).mine.claim;
    const blocked = await claim(GUEST[1], room, 1);
    assert.equal(blocked.error, "taken");
    assert.equal(blocked.mine.seat, 2);
    const moved = (await claim(GUEST[1], room, 4)).mine;
    assert.deepEqual([moved.seat, moved.name, moved.memo], [4, "丁", "我的"]);
    assert.notEqual(moved.claim, first, "what was sent to the former claim stays behind");
    assert.equal((await claim(GUEST[1], room, 4)).mine.claim, moved.claim, "claiming the own seat again changes nothing");
    assert.deepEqual((await guest(ANON, "state", room)).taken.sort(), [1, 4]);
    // 旧手机再认领一次还是原来的座位
    assert.equal((await old(GUEST[1], "claim", room, { chosen: 3 })).seat, 4);
  },

  async "releasing, leaving and closing the claims"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    const { room } = st;
    await claim(GUEST[0], room, 1);
    await guest(GUEST[0], "save", room, { memo: "第一个人的" });
    const taken = seatOf(await host(HOST, "seats", room), 1);
    assert.equal(taken.team, false);
    await rejects(host(OTHER, "release", room, { claim: taken.claim }), /unavailable/);
    await rejects(host(GUEST[1], "release", room, { claim: taken.claim }), /account required/);
    assert.equal(seatOf(await host(HOST, "release", room, { claim: taken.claim }), 1).claim, null);

    const out = await guest(GUEST[0], "state", room);
    assert.equal(out.mine, undefined);
    assert.deepEqual(out.was, { reason: "released", memo: "第一个人的" });
    assert.equal((await guest(GUEST[0], "save", room, { memo: "偷偷写" })).error, "no seat");
    await rejects(old(GUEST[0], "save", room, { message: "偷偷写" }), /no seat/);
    assert.deepEqual(await old(GUEST[0], "mine", room), { seat: null, memo: null });

    // 释放后换人认领：新的认领标识，读不到上一个人的笔记；说书人手里的旧标识放不掉新的人
    const next = (await claim(GUEST[1], room, 1)).mine;
    assert.equal(next.memo, "");
    assert.notEqual(next.claim, taken.claim);
    await host(HOST, "release", room, { claim: taken.claim });
    assert.equal(await at(GUEST[1], room), "1 甲");
    await guest(GUEST[1], "save", room, { memo: "第二个人的" });
    assert.ok(!JSON.stringify(await guest(GUEST[0], "state", room)).includes("第二个人的"));

    // 停止认领：新旧手机都认不了，也换不了座；已经坐下的照常用；说书人能重新开放
    assert.equal((await host(HOST, "lock", room, { open: false })).open, false);
    assert.equal((await guest(ANON, "state", room)).open, false);
    assert.equal((await claim(GUEST[0], room, 2)).error, "closed");
    assert.equal((await claim(GUEST[1], room, 2)).error, "closed");
    await rejects(old(GUEST[0], "claim", room, { chosen: 2 }), /claims closed/);
    assert.equal((await old(GUEST[1], "claim", room, { chosen: 1 })).seat, 1);
    assert.equal((await guest(GUEST[1], "save", room, { memo: "还能写" })).error, undefined);
    await rejects(host(OTHER, "lock", room, { open: true }), /unavailable/);
    await st.send("publish", people([2, 1, 3, 4, 5]));
    assert.equal((await guest(ANON, "state", room)).open, false, "a new board does not open the claims");
    await host(HOST, "lock", room, { open: true });

    // 退出时把没保存的一起带上；回来还在
    const left = await guest(GUEST[1], "leave", room, { memo: "退出前的草稿" });
    assert.deepEqual(left.was, { reason: "left", memo: "退出前的草稿" });
    assert.equal((await claim(GUEST[1], room, 3)).mine.memo, "退出前的草稿");
    assert.equal((await old(GUEST[0], "claim", room, { chosen: 4 })).memo, "第一个人的");
  },

  async "nobody reads what is not theirs"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    const { room } = st;
    await claim(GUEST[0], room, 1);
    await guest(GUEST[0], "save", room, { memo: "只有我能看" });
    for (const n of [ANON, GUEST[1], OTHER, HOST]) {
      const seen = JSON.stringify([await guest(n, "state", room), await guest(n, "state", room, { sit: true }), await old(n, "read", room)]);
      for (const secret of ["只有我能看", "secret", user(GUEST[0]), user(HOST), "claim"]) assert.ok(!seen.includes(secret), secret);
    }
    const own = JSON.stringify(await guest(GUEST[0], "state", room));
    assert.ok(own.includes("只有我能看") && !own.includes("secret") && !own.includes(user(GUEST[0])));
    const list = JSON.stringify(await host(HOST, "seats", room));
    for (const secret of ["只有我能看", user(GUEST[0]), user(HOST), "secret-role"]) assert.ok(!list.includes(secret), secret);
    // 名单和操作只给房主
    for (const [n, reason] of [[OTHER, /unavailable/], [GUEST[0], /account required/], [ANON, /permission denied/]]) {
      for (const [action, payload] of [["seats"], ["release", {}], ["lock", { open: false }], ["open", { page: "x", turn: 1, board: board(), force: true }]]) {
        await rejects(host(n, action, room, payload), reason);
      }
    }
    for (const action of ["claim", "save", "leave"]) await rejects(guest(ANON, action, room, { seat: 2, name: "乙", layout: 1 }), /identity required/);
    // 表和内部函数一律不开放
    for (const n of [ANON, GUEST[0], OTHER]) {
      await login(n);
      for (const table of ["public.notes_seats", "public.notes_rooms", "room_private.players", "room_private.past", "room_private.round_seats"]) {
        await rejects(db.query(`select * from ${table}`), { code: "42501" });
      }
      for (const call of ["public.purge_notes_rooms()", `room_private.end_claim('${room}','${user(GUEST[0])}','left')`,
        `room_private.set_players('${room}','[]','[]')`, `room_private.follow_names('${room}','[]','[]',true)`]) {
        await rejects(db.query(`select ${call}`), { code: "42501" });
      }
    }
    await rejects(guest(GUEST[0], "peek", room), /invalid action/);
    await rejects(host(HOST, "peek", room), /invalid action/);
  },

  async "one page at a time sends the board"() {
    const a = page(HOST, "tab-a");
    await a.send("create");
    const { room } = a;
    const b = page(HOST, "tab-b", room);
    // 另一台设备上还在发：不抢，除非说书人点了；同一个浏览器里后打开的页面直接接手
    assert.deepEqual(await b.send("open", people([2, 1, 3, 4, 5]), { last: "tab-z" }), { superseded: true });
    assert.equal((await b.send("open", people([2, 1, 3, 4, 5]), { last: "tab-a" })).seats[0].name, "乙");
    assert.deepEqual(await a.send("publish"), { superseded: true });
    assert.equal((await guest(ANON, "state", room)).board.players[0].name, "乙", "the older tab did not write");
    // 睡了一觉的旧标签页也一样，哪怕接手的那个已经关了
    await admin("update public.notes_rooms set beat_at = now() - interval '10 minutes', seen = now() - interval '10 minutes' where code = $1", [room]);
    assert.deepEqual(await a.send("publish"), { superseded: true });
    assert.equal((await a.send("open")).seats[0].name, "甲");
    assert.equal((await b.send("open", people(), { force: true })).superseded, undefined);
    // 超时后晚到的旧请求
    const send = (turn, order) => host(HOST, "publish", room, { page: "tab-b", turn, board: board(people(order)) });
    await send(9, [3, 1, 2, 4, 5]);
    await send(8, [1, 2, 3, 4, 5]);
    assert.equal((await guest(ANON, "state", room)).board.players[0].name, "丙");
    for (const players of [[], null, [{ seat: 1 }], [{ id: "a", seat: 1 }, { id: "a", seat: 2 }], [{ id: "a", seat: 1 }, { id: "b", seat: 1 }]]) {
      await rejects(host(HOST, "publish", room, { page: "tab-b", turn: 99, board: { ...board(), players } }), /empty board|invalid players/);
    }
  },

  async "old and new pages together"() {
    // 旧说书人页面 + 新旧手机：没有玩家标识，跟着名字走
    const room = await old(HOST, "create", null, { snapshot: withoutIds(board()) });
    assert.equal((await claim(GUEST[0], room, 1)).mine.name, "甲");
    await old(GUEST[1], "claim", room, { chosen: 2 });
    await old(GUEST[2], "claim", room, { chosen: 3 });
    await old(GUEST[1], "save", room, { message: "乙的" });
    await old(HOST, "publish", room, { snapshot: withoutIds(board(people([2, 3, 1, 4, 5]))) });
    assert.deepEqual([await at(GUEST[0], room), await at(GUEST[1], room), await at(GUEST[2], room)], ["3 甲", "1 乙", "2 丙"]);
    // 改名留在原位；说不清是谁的，结束认领
    await old(HOST, "publish", room, { snapshot: withoutIds(board(people([2, 3, 1, 4, 5], ["甲甲", ...NAMES.slice(1)]))) });
    assert.equal(await at(GUEST[0], room), "3 甲甲");
    await old(HOST, "publish", room, { snapshot: withoutIds(board(people([2, 3, 4, 5]))) });
    const lost = await guest(GUEST[0], "state", room);
    assert.deepEqual([lost.mine, lost.was.reason], [undefined, "moved"]);
    assert.equal((await claim(GUEST[0], room, 1)).error, "taken");
    // 看到的名字对不上就不认
    assert.equal((await guest(GUEST[0], "claim", room, { seat: 4, name: "丁", layout: 0 })).error, "changed");

    // 说书人刷新成新页面：第一次收到标识，同时还换了座
    const st = page(HOST, "tab-1", room);
    await st.send("open", people([3, 2, 4, 5]));
    assert.deepEqual([await at(GUEST[1], room), await at(GUEST[2], room)], ["2 乙", "1 丙"]);
    assert.equal((await guest(GUEST[1], "state", room)).mine.memo, "乙的");
    await st.send("publish", people([2, 3, 4, 5]));
    assert.deepEqual([await at(GUEST[1], room), await at(GUEST[2], room)], ["1 乙", "2 丙"]);

    // 旧标签页还开着：新页面在发时不收；新页面关了，也不收换过座位的
    const stale = withoutIds(board(people([5, 4, 3, 2])));
    assert.equal(await old(HOST, "publish", room, { snapshot: stale }), room);
    assert.equal((await old(ANON, "read", room)).board.players[0].name, "乙");
    await admin("update public.notes_rooms set beat_at = now() - interval '1 minute', seen = now() - interval '1 minute' where code = $1", [room]);
    await old(HOST, "publish", room, { snapshot: stale });
    const offline = await old(ANON, "read", room);
    assert.deepEqual([offline.board.players[0].name, offline.online], ["乙", false]);
    const night = { ...withoutIds(board(people([2, 3, 4, 5]))), day: false };
    await old(HOST, "publish", room, { snapshot: night });
    assert.deepEqual([(await old(ANON, "read", room)).board.day, (await old(ANON, "read", room)).online], [false, true]);

    // 第一次收到标识时名字对不上：不猜
    const unsure = await old(HOST, "create", null, { snapshot: withoutIds(board()) });
    await old(GUEST[0], "claim", unsure, { chosen: 1 });
    await old(GUEST[1], "claim", unsure, { chosen: 2 });
    await page(HOST, "tab-1", unsure).send("open", people(undefined, ["新来的", ...NAMES.slice(1)]));
    assert.deepEqual([await at(GUEST[0], unsure), await at(GUEST[1], unsure)], [null, "2 乙"]);
    await old(HOST, "close", unsure);
    await rejects(guest(GUEST[1], "state", unsure), /unavailable/);
  },

  async "team members find their own seats"() {
    const [LEAD, ...MEMBERS] = [11, 12, 13, 14, 15, 16];
    const WAITING = 17;
    const lobby = async (n, op, target, payload = {}) => { await login(n); return value("public.team_lobby($1,$2,$3)", [op, target, payload]); };
    const activity = { nickname: "说书人", kind: "host", mode: "线下", title: "周五局", area: "静安", details: "", fee: "", script: "s001", intro: "",
      starts: "2099-01-01", ends: "2099-01-02", minimum: 5, goal: 5, capacity: 5 };
    const { id } = await lobby(LEAD, "create", null, activity);
    for (const n of MEMBERS) assert.ok((await lobby(n, "join", id, { kind: "player", nickname: "队员" + n })).id);
    assert.ok((await lobby(WAITING, "join", id, { kind: "wait", nickname: "候补" })).id);
    const seats = (await lobby(LEAD, "detail", id))[0].members.filter((m) => m.kind === "player").map((m) => m.seat);
    const { round, room } = await lobby(LEAD, "start", id, { seats, script: "s001" });
    const names = MEMBERS.map((n) => "队员" + n);
    const roster = (order = [1, 2, 3, 4, 5]) => order.map((who, index) =>
      ({ id: `player-${round}-${who}`, seat: index + 1, name: names[who - 1], dead: false, vote: false }));
    const sit = (n, extra = {}) => guest(n, "state", room, { sit: true, ...extra });

    // 说书人的页面还没连上：不猜，等着
    assert.equal((await sit(MEMBERS[0])).team.status, "waiting");
    assert.equal((await sit(MEMBERS[0])).mine, undefined);
    // 队员第一次打开之前已经换过座
    const st = page(LEAD, "tab-1", room);
    await st.send("open", roster([2, 1, 3, 4, 5]));
    const mine = (await sit(MEMBERS[0])).mine;
    assert.deepEqual([mine.seat, mine.name, mine.team], [2, "队员12", true]);
    assert.equal((await guest(MEMBERS[1], "state", room)).mine, undefined, "only with the account's own page asking for it");
    // 不是正式成员、没登录、匿名身份都对不上
    for (const n of [WAITING, OTHER, LEAD, GUEST[0], ANON]) {
      const seen = await sit(n);
      assert.deepEqual([seen.mine, seen.team], [undefined, undefined], String(n));
    }
    // 座位先被别人匿名占了：不抢，说书人释放之后自己坐回来
    await claim(GUEST[0], room, 1);
    const taken = await sit(MEMBERS[1]);
    assert.deepEqual([taken.mine, taken.team], [undefined, { status: "taken", seat: 1, name: "队员13" }]);
    const list = await host(LEAD, "seats", room);
    assert.deepEqual(list.seats.map((seat) => [seat.name, Boolean(seat.claim), seat.team]),
      [["队员13", true, false], ["队员12", true, true], ["队员14", false, null], ["队员15", false, null], ["队员16", false, null]]);
    await host(LEAD, "release", room, { claim: list.seats[0].claim });
    assert.equal((await sit(MEMBERS[1])).mine.seat, 1);
    // 停止认领之后也不自动入座
    await host(LEAD, "lock", room, { open: false });
    assert.equal((await sit(MEMBERS[2])).team.status, "closed");
    await host(LEAD, "lock", room, { open: true });
    // 自己退出或被释放后不会马上又坐回去，要自己点
    await guest(MEMBERS[1], "leave", room, {});
    assert.equal((await sit(MEMBERS[1])).team.status, "left");
    assert.equal((await sit(MEMBERS[1], { again: true })).mine.team, true);
    await host(LEAD, "release", room, { claim: (await host(LEAD, "seats", room)).seats[0].claim });
    assert.deepEqual([(await sit(MEMBERS[1])).mine, (await sit(MEMBERS[1])).was.reason], [undefined, "released"]);
    // 用账号去认领别人的座位，不算成员本人；认回自己的才算
    assert.equal((await claim(MEMBERS[1], room, 5)).mine.team, false);
    assert.equal((await claim(MEMBERS[1], room, 1)).mine.team, true);
    await st.send("publish", roster([5, 4, 3, 2, 1]));
    assert.equal((await sit(MEMBERS[0])).mine.seat, 5);
    // 账号标识不出现在任何人的结果里
    for (const seen of [await host(LEAD, "seats", room), await guest(ANON, "state", room), await sit(OTHER), await sit(MEMBERS[0]), await old(ANON, "read", room)]) {
      for (const n of [LEAD, ...MEMBERS]) assert.ok(!JSON.stringify(seen).includes(user(n)));
    }
    // 同一小队再开一局是另一份名单；赛后入口撤下就不再自动入座，已坐下的不受影响
    await lobby(LEAD, "finish", id, { round, winner: "good" });
    assert.equal((await guest(MEMBERS[0], "state", room, { sit: true })).mine.seat, 5);
    assert.deepEqual([(await sit(MEMBERS[2])).mine, (await sit(MEMBERS[2])).team], [undefined, undefined]);
    const again = await lobby(LEAD, "start", id, { seats, script: "s001" });
    assert.notEqual(again.room, room);
    assert.deepEqual((await admin("select pos, member from room_private.round_seats where round = $1 order by pos", [again.round])).map((row) => row.member),
      MEMBERS.map(user));
  },

  async "another device asks before it takes over"() {
    // 小队说书人在另一台设备上点「继续主持」：那台设备没同步过这个房间，last 是空的
    for (const last of [null, undefined]) {
      const a = page(HOST, "tab-a");
      await a.send("create", people([1, 2, 3]));
      const { room } = a;
      await claim(GUEST[0], room, 3);
      const b = page(HOST, "tab-b", room);
      assert.deepEqual(await b.send("open", people([1, 2]), { last, force: null }), { superseded: true });
      assert.equal(await at(GUEST[0], room), "3 丙", "nobody lost the seat");
      assert.equal((await guest(ANON, "state", room)).board.players.length, 3);
      assert.equal((await a.send("publish", people([1, 2, 3]))).seats.length, 3, "the first page goes on");
      // 说书人点了，或者先前的页面已经不发了，才换过来
      assert.equal((await b.send("open", people([1, 2, 3]), { last, force: true })).seats.length, 3);
      await admin("update public.notes_rooms set beat_at = now() - interval '1 minute' where code = $1", [room]);
      assert.equal((await a.send("open", people([1, 2, 3]), { last })).seats.length, 3);
    }
  },

  async "an old phone never gets someone it does not show"() {
    const names = [...NAMES.slice(0, 3), "旅"];
    // 3 号空过一版，又来了别人：还显示「3 丙」的旧手机不能认到旅行者
    const st = page(HOST, "tab-1");
    await st.send("create", people([1, 2, 3]));
    await st.send("publish", people([1, 2]));
    await st.send("publish", people([1, 2, 4], names));
    await rejects(old(GUEST[0], "claim", st.room, { chosen: 3 }), /seat just moved/);
    assert.equal((await old(GUEST[0], "claim", st.room, { chosen: 1 })).seat, 1, "nobody moved there");
    // 第一次带标识的发布同时换了座
    const first = await old(HOST, "create", null, { snapshot: withoutIds(board(people([1, 2, 3]))) });
    await page(HOST, "tab-1", first).send("open", people([2, 1, 3]));
    await rejects(old(GUEST[0], "claim", first, { chosen: 1 }), /seat just moved/);
    await admin("update room_private.players set came = now() - interval '1 minute' where room = $1", [first]);
    assert.equal((await old(GUEST[0], "claim", first, { chosen: 1 })).seat, 1);
    // 旧页面刚换过座，说书人就刷新成了新页面：收到标识时座位表看着没变
    const swapped = await old(HOST, "create", null, { snapshot: withoutIds(board(people([1, 2, 3]))) });
    await old(HOST, "publish", swapped, { snapshot: withoutIds(board(people([2, 1, 3]))) });
    await page(HOST, "tab-1", swapped).send("open", people([2, 1, 3]));
    await rejects(old(GUEST[0], "claim", swapped, { chosen: 1 }), /seat just moved/);
    // 没换座就不拦：刚开的房间、说书人刷新成新页面，名字再长也一样
    for (const wanted of [NAMES, ["长".repeat(90), ...NAMES.slice(1)]]) {
      const fresh = page(HOST, "tab-1");
      await fresh.send("create", people(undefined, wanted));
      assert.equal((await old(GUEST[0], "claim", fresh.room, { chosen: 1 })).seat, 1);
      const same = await old(HOST, "create", null, { snapshot: withoutIds(board(people(undefined, wanted))) });
      await page(HOST, "tab-1", same).send("open", people(undefined, wanted));
      assert.equal((await old(GUEST[0], "claim", same, { chosen: 1 })).seat, 1);
    }
  },

  async "names that say nothing are not guessed from"() {
    const bind = async (names, order, chosen) => {
      const room = await old(HOST, "create", null, { snapshot: withoutIds(board(people(names.map((_, index) => index + 1), names))) });
      for (const [index, seat] of chosen.entries()) await old(GUEST[index], "claim", room, { chosen: seat });
      const { seats } = await page(HOST, "tab-1", room).send("open", people(order, names));
      const now = [];
      for (const index of chosen.keys()) now.push(await at(GUEST[index], room));
      return { whose: seats.filter((seat) => seat.claim).map((seat) => seat.player), now, room };
    };
    // 三个没填名字的，第一个走了：1 号、2 号的手机不能认到后面的人头上
    const unnamed = await bind(["", "", ""], [2, 3], [1, 2]);
    assert.deepEqual([unnamed.whose, unnamed.now], [[], [null, null]]);
    assert.equal((await guest(GUEST[0], "state", unnamed.room)).was.reason, "moved");
    // 重名的也一样；名字只有一个的照样跟着走
    const twice = await bind(["甲", "甲", "乙"], [2, 3], [1, 2, 3]);
    assert.deepEqual([twice.whose, twice.now], [["secret-3"], [null, null, "2 乙"]]);
    // 整张座位表都没变，就还是原来的人
    for (const names of [["", "", ""], ["甲", "甲", "乙"], ["长".repeat(90), "长".repeat(90), ""]]) {
      const same = await bind(names, [1, 2, 3], [1, 2, 3]);
      assert.deepEqual(same.whose, ["secret-1", "secret-2", "secret-3"]);
    }
  },

  async "missing and oversized values are refused quietly"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    const { room } = st;
    await claim(GUEST[0], room, 1);
    await guest(GUEST[0], "save", room, { memo: "留着" });
    // 约束自己报错时会带出整行，里面有账号和玩家标识
    const quiet = async (promise, pattern) => {
      const error = await promise.then(() => assert.fail("not refused"), (reason) => reason);
      assert.match(error.message, pattern);
      const said = [error.message, error.detail, error.hint, error.where].join(" ");
      for (const secret of [user(GUEST[0]), user(HOST), "secret-1", "留着"]) assert.ok(!said.includes(secret), said);
    };
    for (const memo of [null, undefined, "字".repeat(10001)]) await quiet(guest(GUEST[0], "save", room, { memo }), /invalid memo/);
    await quiet(guest(GUEST[0], "leave", room, { memo: "字".repeat(10001) }), /invalid memo/);
    assert.equal((await guest(GUEST[0], "state", room)).mine.memo, "留着", "still seated, nothing lost");
    assert.equal((await guest(GUEST[0], "save", room, { memo: "字".repeat(10000) })).error, undefined);
    assert.equal((await guest(GUEST[0], "save", room, { memo: "" })).mine.memo, "", "an emptied memo is fine");
    assert.equal((await guest(GUEST[0], "leave", room)).was.reason, "left");
    // 说书人那边：缺了序号、开关或动作
    for (const turn of [null, undefined, 0]) {
      for (const name of ["tab-1", "tab-2"]) {
        await quiet(host(HOST, "open", room, { page: name, turn, board: board(), force: true }), /invalid page/);
      }
    }
    await host(HOST, "lock", room, { open: false });
    assert.equal((await host(HOST, "lock", room, {})).open, false, "not said: nothing changes");
    await quiet(host(HOST, null, room), /invalid action/);
    for (const n of [ANON, GUEST[0]]) await quiet(guest(n, null, room), /invalid action|identity required/);
  },

  async "expired rooms go every hour"() {
    const st = page(HOST, "tab-1");
    await st.send("create");
    await claim(GUEST[0], st.room, 1);
    await claim(GUEST[1], st.room, 2);
    await guest(GUEST[1], "leave", st.room, { memo: "留底" });
    const keep = page(HOST, "tab-1");
    await keep.send("create");
    await admin("update public.notes_rooms set expires = now() - interval '1 second' where code = $1", [st.room]);
    await rejects(guest(GUEST[0], "state", st.room), /unavailable/);
    await rejects(st.send("publish"), /unavailable/);
    await db.exec("reset role");
    assert.equal(await value("public.purge_notes_rooms()"), 1);
    for (const table of ["public.notes_seats", "room_private.players", "room_private.past"]) {
      assert.equal((await admin(`select count(*)::int n from ${table} where room = $1`, [st.room]))[0].n, 0, table);
    }
    assert.ok((await guest(ANON, "state", keep.room)).board);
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
  for (const file of fs.readdirSync("supabase/migrations").sort()) {
    if (file.includes("purge") || file > MIGRATION) continue;
    if (file !== MIGRATION) {
      await db.exec(fs.readFileSync("supabase/migrations/" + file, "utf8"));
      continue;
    }
    const sql = fs.readFileSync(process.argv[2] || "supabase/migrations/" + file, "utf8");
    // 执行前就开着的房间、认领和笔记都留着；重复执行也一样。
    const room = await old(HOST, "create", null, { snapshot: withoutIds(board()) });
    await old(GUEST[0], "claim", room, { chosen: 2 });
    await old(GUEST[0], "save", room, { message: "升级前写的" });
    await db.exec("reset role");
    await db.exec(sql);
    const { claim: first } = (await guest(GUEST[0], "state", room)).mine;
    await db.exec("reset role");
    await db.exec(sql);
    const { mine } = await guest(GUEST[0], "state", room);
    assert.deepEqual([mine.seat, mine.name, mine.memo, mine.claim], [2, "乙", "升级前写的", first]);
  }
  const functions = await admin(`select p.oid::regprocedure::text name, array_to_string(p.proconfig,';') config
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'room_private' or p.proname in ('notes_room_host','notes_room_guest','purge_notes_rooms')`);
  assert.ok(functions.length > 8);
  for (const { name, config } of functions) assert.equal(config, 'search_path=""', name);
  // 内存数据库只有一个连接，演不出真正的同时；这里只确认会改座位的三处都先锁住房间再看座位表。
  const locking = await admin("select proname from pg_proc where prosrc like '%for no key update%' order by proname");
  assert.deepEqual(locking.map((row) => row.proname), ["notes_room_guest", "notes_room_host", "seat_claimed"]);
}

// docs/rooms.md 里的回滚语句：回到旧接口，房间、认领和笔记都还在；之后可以重新执行迁移。
async function rollback() {
  const st = page(HOST, "tab-1");
  await st.send("create");
  await claim(GUEST[0], st.room, 1);
  await guest(GUEST[0], "save", st.room, { memo: "回滚也在" });
  const sql = fs.readFileSync("docs/rooms.md", "utf8").match(/<!-- rollback:room_seats -->\s*```sql\r?\n([\s\S]*?)```/)[1];
  await db.exec("reset role");
  await db.exec(sql);
  await rejects(guest(ANON, "state", st.room), { code: "42883" });
  assert.deepEqual(await old(GUEST[0], "mine", st.room), { seat: 1, memo: "回滚也在" });
  assert.equal((await old(GUEST[1], "claim", st.room, { chosen: 2 })).seat, 2);
  await old(HOST, "publish", st.room, { snapshot: withoutIds(board(people([2, 1, 3, 4, 5]))) });
  assert.equal((await old(ANON, "read", st.room)).board.players[0].name, "乙");
  assert.ok(await old(HOST, "create", null, { snapshot: withoutIds(board()) }));
  await db.exec("reset role");
  await db.exec(fs.readFileSync(process.argv[2] || "supabase/migrations/" + MIGRATION, "utf8"));
  assert.equal((await guest(GUEST[0], "state", st.room)).mine.memo, "回滚也在");
}

let failed = 0;
try {
  await setup();
  for (const [name, run] of Object.entries({ ...checks, "rolling back": rollback })) {
    try {
      // 每账号最多 10 个房间
      await admin("delete from public.notes_rooms");
      await run();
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
else console.log("Room seats OK");

// From the repository root, run npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3
// then node scripts/check-player-social.mjs. Only an in-memory database is used.
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
await db.exec(`
  create role authenticated;
  create role anon;
  create schema auth;
  create function auth.jwt() returns jsonb language sql as
    $$ select jsonb_build_object('is_anonymous',current_setting('test.guest',true)='true') $$;
  create table auth.users(id uuid primary key);
  create table public.notes_rooms(code uuid primary key,host uuid references auth.users,expires timestamptz);
  create function auth.uid() returns uuid language sql as
    $$ select current_setting('test.uid')::uuid $$;
  insert into auth.users select md5(i::text)::uuid from generate_series(1,3) i;
`);
await db.exec(fs.readFileSync("supabase/migrations/20261219125916_player_social.sql", "utf8"));
await db.exec(fs.readFileSync("supabase/migrations/20261219131346_friend_room_invites.sql", "utf8"));
// social_limits wraps both the friend and the team functions, so it needs the team migrations first.
for (const file of ["20261219135815_teams", "20261219222500_team_management", "20261219224731_team_sessions",
  "20261222000000_social_limits"]) {
  await db.exec(fs.readFileSync(`supabase/migrations/${file}.sql`, "utf8"));
}
const room = (await db.query("insert into public.notes_rooms values(gen_random_uuid(),md5('1')::uuid,now()+interval '1 hour') returning code")).rows[0].code;
await db.exec("set role authenticated");

async function call(user, op = "load", target = "") {
  await db.query("select set_config('test.uid',md5($1),false)", [String(user)]);
  const result = await db.query("select public.player_social($1,$2,$3,'bio') as data",
    [op, target, "玩家" + user]);
  return result.rows[0].data;
}

assert.equal((await call(1)).profile, null);
async function social(user, op = "pulse", target = null) {
  await db.query("select set_config('test.uid',md5($1),false)", [String(user)]);
  return (await db.query("select public.player_room_social($1,$2,$3) as data", [op,target,room])).rows[0].data;
}
const alice = (await call(1, "save")).profile.code;
const bob = (await call(2, "save")).profile.code;
await call(3, "save");
assert.equal((await call(1, "save")).profile.code, alice);
assert((await call(1, "send", alice)).error);
for (const op of ["cancel", "decline", "accept"]) {
  const id = (await call(1, "send", bob)).links[0].id;
  assert((await social(1, "invite", id)).error);
  assert.deepEqual((await social(1)).friends, []);
  assert((await call(2, "send", alice)).error);
  assert((await call(1, "accept", id)).error);
  assert((await call(3, op, id)).error);
  assert.equal((await call(3)).links.length, 0);
  assert.deepEqual((await call(2)).links, [{ id, name: "玩家1", bio: "bio", state: "received" }]);
  assert(!(await call(op === "cancel" ? 1 : 2, op, id)).error);
  if (op === "accept") {
    assert.equal((await social(1)).friends[0].online, false);
    assert.equal((await social(2)).friends[0].online, true);
    assert.equal((await social(1)).friends[0].online, true);
    assert((await social(2,"invite",id)).error);
    assert((await social(3,"invite",id)).error);
    assert((await social(1,"invite",id)).ok);
    assert((await social(1,"invite",id)).error);
    assert.deepEqual(await social(3), {friends:[],invites:[]});
    const invite = (await social(2)).invites[0];
    assert.deepEqual(Object.keys(invite).sort(), ["id","name"]);
    assert((await social(3,"join",invite.id)).error);
    assert((await social(2,"decline",invite.id)).ok);
    assert((await social(2,"join",invite.id)).error);
    await social(1,"invite",id);
    const next = (await social(2)).invites[0];
    assert.equal((await social(2,"join",next.id)).room,room);
    assert((await social(2,"join",next.id)).error);
    await social(1,"invite",id);
    await db.exec("reset role; update player_private.players set seen_at=now()-interval '2 minutes'; update player_private.room_invites set sent_at=now()-interval '11 minutes'; set role authenticated");
    assert.deepEqual((await social(2)).invites, []);
    assert.equal((await social(2)).friends[0].online,false);
    assert((await social(1,"invite",id)).ok);
    await db.exec("reset role; delete from public.notes_rooms; set role authenticated");
    assert.deepEqual((await social(2)).invites, []);
    await db.exec("reset role");
    await db.query("insert into public.notes_rooms values($1,md5('1')::uuid,now()-interval '1 minute')",[room]);
    await db.exec("set role authenticated");
    assert((await social(1,"invite",id)).error);
    await db.exec("reset role; update public.notes_rooms set expires=now()+interval '1 hour'; set role authenticated");
    assert((await social(1,"invite",id)).ok);
    assert((await call(1, "cancel", id)).error);
    assert((await call(3, "remove", id)).error);
    assert.equal((await call(1)).links[0].state, "friend");
    await call(2, "remove", id);
    assert.deepEqual((await social(2)).invites, []);
  }
  assert.equal((await call(1)).links.length, 0);
}
await assert.rejects(db.query("select * from player_private.players"), { code: "42501" });
await assert.rejects(db.query("select * from player_private.room_invites"), { code: "42501" });
await db.exec("set test.guest='true'");
await assert.rejects(social(1), /account required/);
// Anonymous sessions (players who claimed a seat) have a user id, but no friends: not even their own row.
for (const op of ["load", "save", "send"]) {
  assert.deepEqual(await call(3, op, alice), { error: "请用邮箱账号登录后再使用好友功能" });
}
await assert.rejects(db.query("select player_private.social_v1('load','','','')"), { code: "42501" });
await db.exec("set role anon");
await assert.rejects(call(1), { code: "42501" });
await assert.rejects(social(1), { code: "42501" });
await db.close();
console.log("Player social checks passed");

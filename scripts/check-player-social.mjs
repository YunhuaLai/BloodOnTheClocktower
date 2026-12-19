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
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql as
    $$ select current_setting('test.uid')::uuid $$;
  insert into auth.users select md5(i::text)::uuid from generate_series(1,3) i;
`);
await db.exec(fs.readFileSync("supabase/migrations/20261219125916_player_social.sql", "utf8"));
await db.exec("set role authenticated");

async function call(user, op = "load", target = "") {
  await db.query("select set_config('test.uid',md5($1),false)", [String(user)]);
  const result = await db.query("select public.player_social($1,$2,$3,'bio') as data",
    [op, target, "玩家" + user]);
  return result.rows[0].data;
}

assert.equal((await call(1)).profile, null);
const alice = (await call(1, "save")).profile.code;
const bob = (await call(2, "save")).profile.code;
await call(3, "save");
assert.equal((await call(1, "save")).profile.code, alice);
assert((await call(1, "send", alice)).error);
for (const op of ["cancel", "decline", "accept"]) {
  const id = (await call(1, "send", bob)).links[0].id;
  assert((await call(2, "send", alice)).error);
  assert((await call(1, "accept", id)).error);
  assert((await call(3, op, id)).error);
  assert.equal((await call(3)).links.length, 0);
  assert.deepEqual((await call(2)).links, [{ id, name: "玩家1", bio: "bio", state: "received" }]);
  assert(!(await call(op === "cancel" ? 1 : 2, op, id)).error);
  if (op === "accept") {
    assert((await call(1, "cancel", id)).error);
    assert((await call(3, "remove", id)).error);
    assert.equal((await call(1)).links[0].state, "friend");
    await call(2, "remove", id);
  }
  assert.equal((await call(1)).links.length, 0);
}
await assert.rejects(db.query("select * from player_private.players"), { code: "42501" });
await db.exec("set role anon");
await assert.rejects(call(1), { code: "42501" });
await db.close();
console.log("Player social checks passed");

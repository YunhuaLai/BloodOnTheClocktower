// From the repository root, run npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3
// then node scripts/check-notes-rooms.js. Only an in-memory database is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
// NODE_PATH is still searched when tmp/social-test has no copy.
const { PGlite } = createRequire(path.join(__dirname, "../tmp/social-test/package.json"))("@electric-sql/pglite");
async function run() {
  const db = new PGlite();
  const id = n => "00000000-0000-4000-8000-00000000000" + n;
  const login = (n, guest = false) => db.exec(`reset role; set role ${n ? "authenticated" : "anon"};
    set app.uid='${n ? id(n) : ""}'; set app.guest='${guest}';`);
  const query = async (sql, ...params) => (await db.query("select " + sql + " as value", params.map(p => p && typeof p === "object" ? JSON.stringify(p) : p))).rows[0].value;
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${id(1)}'),('${id(2)}'),('${id(3)}'),('${id(4)}');
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('is_anonymous', current_setting('app.guest',true)) $$;
      grant usage on schema auth to authenticated;`);
    for (const file of fs.readdirSync("supabase/migrations").sort()) {
      if (file.includes("purge")) continue;
      const sql = fs.readFileSync("supabase/migrations/" + file, "utf8");
      await db.exec(sql);
      if (file.startsWith("20261213")) await db.exec(sql);
    }
    await login(1);
    const board = { players: [{ seat: 1, name: "A", role: "secret" }, { seat: 2 }], private: "secret" };
    const code = await query("notes_room('create',null,$1)",board);
    const room = (action, seat = null, memo = null) => query("notes_room($1,$2,null,$3,$4)",action,code,seat,memo);
    await query("notes_profiles_sync(0,'[{\"name\":\"private\"}]')");
    await assert.rejects(query("notes_profiles_sync(0,'[]')"),/conflict/);
    await login(0);
    assert(!JSON.stringify(await room("read")).includes("secret"));
    await assert.rejects(room("claim",1),/identity/);
    await login(2,true);
    await assert.rejects(query("notes_profiles_sync()"),/account/);
    await assert.rejects(query("notes_room('create',null,$1)",board),/account/);
    await assert.rejects(query("write_notes_game($1,'g',4,null,false,$2,now())",id(2),{id:"g",schemaVersion:4}),/account/);
    await assert.rejects(room("claim",3),/invalid/);
    await room("claim",1);
    await room("save",null,"private");
    await login(3,true);
    await assert.rejects(room("claim",1),/duplicate/);
    assert.equal((await room("claim",2)).memo,"");
    await room("save",null,"other");
    await assert.rejects(db.query("select * from notes_seats"),/permission/);
    await assert.rejects(room("close"),/account/);
    await login(2,true);
    assert.deepEqual(await room("mine"),{seat:1,memo:"private"});
    await login(4);
    assert.deepEqual((await query("notes_profiles_sync()")).entries,[]);
    assert.equal((await room("mine")).memo,null);
    await assert.rejects(room("close"),/unavailable/);
    await assert.rejects(query("notes_room('publish',$1,$2)",code,board),/unavailable/);
    await login(1);
    assert.equal((await room("mine")).memo,null);
    await room("close");
    await assert.rejects(room("read"),/unavailable/);
    await login(2,true);
    for (const action of ["read", "mine", "claim", "save"]) {
      await assert.rejects(room(action,1,"late"),/unavailable/);
    }
    await login(1);
    const token = await query("(select token from create_notes_share($1))",{scope:"public",game:{id:"shared"}});
    assert.equal(await query("(select scope from list_notes_shares())"),"public");
    await login(2);
    assert.equal(await query("(select count(*) from list_notes_shares())"),0);
    assert.equal(await query("revoke_notes_share($1)",token),false);
    await login(3,true);
    await assert.rejects(query("(select token from create_notes_share($1))",{id:"other"}),/account/);
    await login(0);
    await assert.rejects(db.query("select * from list_notes_shares()"),/permission/);
    const read = () => query("(select count(*) from get_notes_share($1))",token);
    assert.equal(await read(),1);
    await login(1);
    assert.equal(await query("revoke_notes_share($1)",token),true);
    await login(0);
    assert.equal(await read(),0);
    await login(2,true);
    assert.equal(await read(),0);
    await login(4);
    assert.equal(await read(),0);
    console.log("Room isolation and share revocation OK");
  } finally { await db.close(); }
}
run().catch(error => { console.error(error.message, error.detail, error.where, error.query?.slice(0,150)); process.exitCode=1; });

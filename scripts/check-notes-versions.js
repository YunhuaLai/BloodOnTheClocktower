// Run with @electric-sql/pglite available on NODE_PATH. Uses an ephemeral DB only.
const { PGlite } = require("@electric-sql/pglite");
const assert = require("node:assert/strict");
const fs = require("node:fs");

async function verify() {
  const db = new PGlite();
  const uid = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  const migrate = (file) => db.exec(fs.readFileSync("supabase/migrations/" + file + ".sql", "utf8"));
  try {
    await db.exec(`create role anon; create role authenticated;
      create schema auth; create table auth.users(id uuid primary key);
      insert into auth.users values ('${uid}'), ('${other}');
      create function auth.uid() returns uuid language sql as $$ select '${uid}'::uuid $$;
      grant usage on schema auth to authenticated;`);
    await migrate("20261210000000_notes_games");
    await db.exec("insert into notes_games(game_id,data,client_updated_at) values ('legacy','{}',now())");
    // Every migration can be run again, and re-running the first one after the lockdown gives no write access back.
    await migrate("20261212000100_notes_versions");
    await migrate("20261212000100_notes_versions");
    await migrate("20261210000000_notes_games");
    await migrate("20261212000200_notes_lockdown");
    await migrate("20261212000200_notes_lockdown");
    await migrate("20261210000000_notes_games");
    await migrate("20261212000100_notes_versions");
    await db.exec("set role authenticated");
    const read = async () => (await db.query("select * from notes_games order by game_id")).rows;
    assert.equal((await read())[0].schema_version, 3);
    assert.equal((await read())[0].revision, 1);
    const write = async (version, revision, deleted, account = uid) => {
      const result = await db.query("select write_notes_game($1,'g',$2,$3,$4,$5,now()) as rev",
        [account, version, revision, deleted, deleted ? null : JSON.stringify({ id: "g", schemaVersion: version, extra: true })]);
      return result.rows[0].rev;
    };
    assert.equal(await write(4, null, false), 1);
    assert.equal(await write(4, 1, false), 2);
    const original = await read();
    for (const deleted of [false, true]) {
      for (const [version, revision] of [[null, 2], [3, 2], [4, 1], [4, null]]) {
        await assert.rejects(write(version, revision, deleted), /invalid version|conflict/);
      }
      await assert.rejects(write(4, 2, deleted, other), /wrong account/);
    }
    for (const sql of ["update notes_games set data='{}'", "delete from notes_games", "insert into notes_games default values"]) {
      await assert.rejects(db.exec(sql), /permission denied/);
    }
    assert.deepEqual(await read(), original);
    assert.equal(await write(4, 2, true), 3);
    assert.deepEqual((await read())[0].data, original[0].data);
    await assert.rejects(write(4, 2, false), /conflict/);
    assert.equal(await write(4, 3, false), 4);
    // Each write adds exactly one to revision (one trigger, whatever ran before).
    assert.equal(await write(4, 4, false), 5);
    console.log("PostgreSQL notes version checks passed");
  } finally {
    await db.close();
  }
}
verify().catch((error) => {
  console.error(error.message, error.stack.slice(0, 500));
  process.exitCode = 1;
});

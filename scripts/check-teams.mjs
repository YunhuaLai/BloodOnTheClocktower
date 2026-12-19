import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const user = n => "00000000-0000-4000-8000-00000000000"+n;
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ${[1,2,3,4,5].map(i=>"('"+user(i)+"')").join(",")};
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;`);
  await db.exec(fs.readFileSync("supabase/migrations/20261219135815_teams.sql","utf8"));
  let id = null;
  async function call(n,op,payload={}) {
    await db.exec(`reset role; set role ${n?"authenticated":"anon"}; set app.uid='${n?user(n):""}';`);
    return (await db.query("select public.team_lobby($1,$2,$3) as result",[op,id,JSON.stringify(payload)])).rows[0].result;
  }
  const data={nickname:"A",kind:"organizer",mode:"线上",title:"新手局",area:"平台",details:"secret",
    starts:"2099-01-01",ends:"2099-01-02",minimum:1,goal:1,capacity:1};
  assert.ok((await call(0,"create",data)).error);
  id=(await call(1,"create",data)).id;
  assert.ok(id);
  assert.equal((await call(0,"list"))[0].details,null);
  const join=(n,kind)=>call(n,"join",{kind,nickname:"member"+n});
  assert.equal((await join(2,"host")).id,id);
  assert.ok((await join(3,"host")).error);
  await join(3,"player");
  assert.ok((await join(4,"player")).error);
  await join(4,"wait");
  await join(5,"wait");
  const detail=async n=>(await call(n,"detail"))[0];
  assert.equal((await detail(4)).details,null);
  assert.equal((await detail(3)).details,"secret");
  assert.ok((await call(2,"cancel")).error);
  await call(3,"leave");
  assert.equal((await detail(4)).mine,"player");
  const seat=(await detail(4)).members.find(m=>m.self).seat;
  assert.ok((await call(5,"remove",{seat})).error);
  await call(1,"remove",{seat});
  assert.equal((await detail(4)).details,null);
  assert.equal((await detail(5)).mine,"player");
  assert.ok((await join(4,"wait")).error);
  await join(3,"wait");
  await call(1,"edit",{...data,capacity:2});
  assert.equal((await detail(3)).mine,"player");
  assert.ok((await call(1,"edit",data)).error);
  await call(1,"cancel");
  assert.equal((await call(0,"list")).length,0);
  assert.equal((await call(3,"mine"))[0].cancelled,true);
  console.log("Team lobby checks passed");
} finally { await db.close(); }

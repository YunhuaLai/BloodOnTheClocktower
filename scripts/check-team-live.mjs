// Run from the repository root with the isolated test dependencies listed in docs/teams.md.
// HTTP and WebSocket traffic to Supabase is intercepted before navigation.
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const user = n => "00000000-0000-4000-8000-00000000000"+n;
const {chromium}=require("playwright-core");
const {server}=createRequire(import.meta.url)("../backend/server.js");
let browser;
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ${[1,2,3,4,5].map(i=>"('"+user(i)+"')").join(",")};
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;`);
  await db.exec(fs.readFileSync("supabase/migrations/20261219135815_teams.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261219125916_player_social.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261219222500_team_management.sql","utf8"));
  await db.exec(`insert into player_private.players(owner_id,nickname,bio) values ('${user(1)}','A',''),('${user(2)}','B','');
    insert into player_private.links(sender,recipient,accepted) values ('${user(1)}','${user(2)}',true);`);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  await db.exec("create table public.notes_games(id uuid); create table public.notes_shares(id uuid);");
  await db.exec(fs.readFileSync("supabase/migrations/20261213000100_notes_rooms.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261219224731_team_sessions.sql","utf8"));
  await db.exec(`create schema realtime;
      create table realtime.signals(body jsonb,event text,topic text,private boolean);
      create function realtime.send(jsonb,text,text,boolean) returns void language sql as
      $$insert into realtime.signals values($1,$2,$3,$4)$$;`);
  await db.exec(fs.readFileSync("supabase/migrations/20261220082246_team_live.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261222000000_social_limits.sql","utf8"));

  // Relay only signals emitted by the migration, never infer changes from RPC names.
  const channels=new Set();
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
  // PGlite has one connection. Keep account selection and the RPC in the same serial job.
  let seq=Promise.resolve();
  const errors=[];
  async function session(n){
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:n===1?1280:360,height:820}});
  p.setDefaultTimeout(10000);
  await p.routeWebSocket('wss://**/*',ws=>{
    ws.onClose(()=>channels.delete(ws));
    ws.onMessage(raw=>{
      const {topic,event,ref}=JSON.parse(raw);
      if(event==='phx_join')channels.add(ws);
      ws.send(JSON.stringify({topic,event:'phx_reply',ref,payload:{status:'ok'}}));
    });
  });
  p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,130))});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  await p.route('https://**/*',async r=>{

  if(!r.request().url().includes('team_lobby'))return r.fulfill({json:[]});
  const {op,target,payload}=r.request().postDataJSON();
  seq=seq.then(async()=>{
  await db.exec("reset role; set role authenticated; set app.uid='"+user(n)+"';");
  const value=(await db.query("select public.team_lobby($1,$2,$3) as result",[op,target,JSON.stringify(payload)])).rows[0].result;
  if(value?.error)errors.push(value.error);
  await db.exec("reset role");
  for(const row of (await db.query("delete from realtime.signals returning *")).rows) {
   assert.deepEqual(row.body,{});
   for(const ws of channels)ws.send(JSON.stringify({topic:"realtime:"+row.topic,event:"broadcast",payload:{event:row.event,payload:row.body}}));
  }
  await r.fulfill({json:value}).catch(()=>{});
  }).catch(e=>errors.push(e.message));
  await seq;
  });
  await p.addInitScript(id=>localStorage.setItem('botc-notes-cloud-session-v3',JSON.stringify({session:{access_token:'test',refresh_token:'test',expires_at:Date.now()/1000+3600,user:{id,email:'test@example.com'}}})),user(n));
  return p;
  }
  const a=await session(1), b=await session(2);
  const click=(p,op)=>p.locator('[data-op="'+op+'"]').first().click();
  const field=(p,name)=>p.locator('[name="'+name+'"]');
  const mail=await session(2),lobby=await session(3);
  await mail.goto(origin+'/teams?inbox');
  await lobby.goto(origin+'/teams');
  await click(lobby,'search');
  await lobby.locator('.team-filters input[type=search]').fill("新手");
  await Promise.all([mail,lobby].map(p=>p.getByText("实时更新",{exact:true}).waitFor()));
  await a.goto(origin+'/teams?new');
  for(const [key,v] of Object.entries({title:'新手局',area:'静安区',nickname:'Ada',details:'集合秘密'}))await field(a,key).fill(v);
  await a.getByText('更多设置').click();
  await field(a,'review').selectOption("true");
  await a.getByText('让大家投票').click();
  for(let i=0;i<2;i++) await a.locator('[data-add-candidate]').selectOption({index:1});
  await a.getByText('发布小队',{exact:true}).click();
  await click(a,'friends');await click(a,'invite');
  await a.getByText('已邀请').waitFor();
  await mail.getByText(/好友邀请你加入小队/).waitFor();
  await lobby.locator('.team-grid').getByText("新手局").waitFor();
  await field(a,'text').fill('集合须知');
  await b.goto(origin+'/teams?inbox');
  await b.getByText(/好友邀请你加入小队/).click();
  await field(b,'nickname').fill('Bob');
  await b.getByText('申请加入',{exact:true}).click();
  await b.getByText('撤回申请').waitFor();
  assert.ok(!(await b.locator('body').innerText()).includes('集合秘密'));
  await a.locator('[data-op=approve]').waitFor();
  assert.equal(await field(a,'text').inputValue(),'集合须知');
  await click(a,'approve');
  await a.getByText(/Bob/).first().waitFor();
  await b.getByText(/集合秘密/).waitFor();
  assert.equal(await field(a,'text').inputValue(),'集合须知');
  await a.getByText('更新公告').click();
  await a.locator('p').filter({hasText:'集合须知'}).waitFor();

  await b.getByText(/集合秘密/).waitFor();
  await b.getByText('集合须知').waitFor();
  await click(b,'vote');await b.getByText(/我的选择/).waitFor();
  await click(b,'confirm');await b.getByText('撤销确认').waitFor();
  assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await a.getByText('1 票',{exact:true}).waitFor();
  await lobby.getByText(/玩家 1 \/ 12/).waitFor();
  assert.equal(await lobby.locator('.team-filters input[type=search]').inputValue(),'新手');
  await a.getByText('定为最终剧本').click();
  await click(a,'lock');await a.getByText('剧本已确定').waitFor();
  await b.getByText('剧本已确定').waitFor();
  await a.locator('.team-people summary').filter({hasText:'Bob'}).click();
  await click(a,'transfer');await a.locator('.team-facts').getByText('Bob').waitFor();
  await b.getByText("编辑小队").waitFor();
  await mail.getByText(/房主已变更/).waitFor();
  await b.goto(origin+'/teams?inbox');await click(b,'read');
  await mail.locator('[data-op=read]').waitFor({state:'detached'});
  await b.locator('[data-op=read]').waitFor({state:'detached'});
  await b.getByText(/房主已变更/).click();
  await b.getByText("编辑小队").waitFor();
  assert.deepEqual(errors,[]);
  console.log("Multi-user UI passed");
} finally {await browser?.close();server.closeAllConnections();server.close();await db.close();}

import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const user = n => "00000000-0000-4000-8000-"+String(n).padStart(12,"0");
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ${[1,2,3,4,5,6,7].map(i=>"('"+user(i)+"')").join(",")};
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql as
      $$ select jsonb_build_object('is_anonymous',current_setting('app.guest',true)='true') $$;`);
  await db.exec(fs.readFileSync("supabase/migrations/20261219135815_teams.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261219125916_player_social.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261219222500_team_management.sql","utf8"));
  await db.exec("create table public.notes_games(id uuid); create table public.notes_shares(id uuid);");
  await db.exec(fs.readFileSync("supabase/migrations/20261213000100_notes_rooms.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261219224731_team_sessions.sql","utf8"));
  await db.exec(`create schema realtime;
    create table realtime.signals(body jsonb,event text,topic text,private boolean);
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as
    $$insert into realtime.signals values($1,$2,$3,$4)$$;`);
  await db.exec(fs.readFileSync("supabase/migrations/20261220082246_team_live.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261222000000_social_limits.sql","utf8"));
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
  // Creating a team inserts both a team and an owner. Only one empty signal is sent.
  await db.exec("reset role");
  assert.deepEqual((await db.query("select * from realtime.signals")).rows,
    [{body:{},event:"changed",topic:"team-lobby-v1",private:false}]);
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
  id=(await call(1,"create",{...data,review:true,candidates:["s001","s002"]})).id;
  assert.ok(id);
  await db.exec(`reset role;
    insert into player_private.players(owner_id,nickname,bio) values ('${user(1)}','A',''),('${user(2)}','B','');
    insert into player_private.links(sender,recipient,accepted) values ('${user(1)}','${user(2)}',true);`);
  const link=(await call(1,"friends"))[0].id;
  assert.ok((await call(3,"invite",{link})).error);
  assert.ok((await call(1,"invite",{link})).id);
  assert.ok((await call(1,"invite",{link})).error);
  assert.equal((await call(2,"inbox"))[0].team,id);
  await join(2,"player");
  await join(3,"host");
  assert.equal((await detail(2)).mine,"pending");
  assert.equal((await detail(2)).details,null);
  assert.equal((await detail(0)).members.length,1);
  const pending=(await detail(1)).members;
  const player={seat:pending[1].seat};
  assert.ok((await call(3,"approve",player)).error);
  await call(1,"approve",player);
  await call(1,"reject",{seat:pending[2].seat});
  assert.equal((await detail(3)).mine,null);
  assert.equal((await detail(2)).details,"secret");
  await call(1,"announce",{text:"公告"});
  assert.equal((await detail(2)).announcement,"公告");
  assert.equal((await detail(0)).announcement,null);
  await call(2,"confirm",{value:true});
  assert.equal((await detail(2)).confirmed,true);
  await call(1,"edit",{...data,area:"new"});
  assert.equal((await detail(2)).confirmed,false);
  assert.ok((await call(3,"vote",{script:"s001"})).error);
  await call(2,"vote",{script:"s001"});
  await call(2,"vote",{script:"s002"});
  assert.deepEqual((await detail(1)).tally,{s002:1});
  await call(1,"lock",{script:"s002"});
  assert.ok((await call(2,"vote",{script:"s001"})).error);
  await call(1,"transfer",player);
  assert.equal((await detail(2)).owner,true);
  assert.ok((await call(1,"cancel")).error);
  const inbox=await call(2,"inbox");
  assert.ok(inbox.length>=4);
  await call(2,"read",{through:inbox[0].id});
  assert.ok((await call(2,"inbox")).every(m=>m.seen));
  const activity={...data,kind:"host",minimum:5,capacity:5,goal:5,script:"s001"};
  id=(await call(1,"create",activity)).id;
  for(let i=2;i<=6;i++) await join(i,"player");
  await join(7,"wait");
  const seats=(await detail(1)).members.filter(m=>m.kind==="player").map(m=>m.seat);
  const roster={seats,script:"s001"};
  assert.ok((await call(1,"start",{...roster,seats:[]})).error);
  assert.ok((await call(2,"start",roster)).error);
  const game=await call(1,"start",roster);
  assert.ok(game.room && game.round);
  assert.ok((await call(1,"start",roster)).error);
  assert.ok((await call(2,"leave")).error);
  assert.equal((await detail(0)).rounds,null);
  assert.equal((await detail(7)).rounds,null);
  assert.equal((await detail(2)).rounds[0].room,game.room);
  await db.query("select public.notes_room('claim',$1,null,1)",[game.room]);
  await db.query("select public.notes_room('save',$1,null,null,'private memo')",[game.room]);
  assert.equal((await call(1,"reconnect",game)).room,game.room);
  assert.ok((await call(2,"finish",{...game,winner:"good"})).error);
  assert.equal((await call(1,"finish",{...game,winner:"good",recap:"回顾"})).id,id);
  assert.equal((await detail(2)).rounds[0].recap,"回顾");
  assert.equal((await detail(2)).rounds[0].room,null);
  assert.equal((await db.query("select public.notes_room('mine',$1)->>'memo' as value",[game.room])).rows[0].value,"private memo");
  assert.ok((await call(1,"start",roster)).room);
  assert.equal((await detail(1)).rounds.length,2);
  assert.ok((await call(1,"new_crew",{title:"周五车队"})).ok);
  const crew=(await call(2,"crews"))[0].id;
  assert.equal((await call(7,"crews")).length,0);
  assert.ok((await call(2,"accept_crew",{crew})).ok);
  const dates=[{starts:"2099-01-03",ends:"2099-01-04"},{starts:"2099-01-10",ends:"2099-01-11"}];
  const schedule={...activity,dates,crew};
  assert.ok((await call(2,"schedule",schedule)).error);
  assert.ok((await call(1,"schedule",{...schedule,dates:[dates[0],{...dates[1],ends:"2000-01-01"}]})).error);
  assert.equal((await call(2,"crews"))[0].events,null);
  id=(await call(1,"schedule",schedule)).id;
  assert.equal((await detail(1)).dates.length,2);
  assert.equal((await detail(2)).mine,null);
  assert.equal((await call(2,"crews"))[0].events.length,2);
  assert.ok((await call(2,"leave_crew",{crew})).ok);
  assert.ok((await call(1,"disband",{crew})).ok);

  // Limits (20261222000000_social_limits.sql). Users 11 and up have no history.
  await db.exec("reset role; insert into auth.users select ('00000000-0000-4000-8000-0000000000'||i)::uuid from generate_series(11,19) i;");
  const sql=async(text,args=[])=>{ await db.exec("reset role"); return (await db.query(text,args)).rows; };
  const messagesTo=async(n,like="%")=>(await sql("select count(*)::int n from team_private.messages where recipient=$1 and body like $2",[user(n),like]))[0].n;
  const later=span=>sql("update team_private.actions set at=at-$1::interval",[span]);
  const plain={...data,kind:"organizer",capacity:5};

  // 小队数：招募中最多 20 个，取消后腾出名额，24 小时最多新建 30 个；周期活动按期数算。
  const made=[];
  for(let i=0;i<20;i++) made.push((await call(11,"create",plain)).id);
  assert.ok(made.every(Boolean));
  assert.match((await call(11,"create",plain)).error,/最多同时招募 20 个小队（现有 20 个）/);
  assert.equal((await sql("select count(*)::int n from team_private.teams where owner_id=$1",[user(11)]))[0].n,20);
  for(const team of made.slice(0,12)) { id=team; assert.ok((await call(11,"cancel")).id); }
  id=null;
  const weeks=n=>Array.from({length:n},(_,i)=>({starts:`2099-03-${i+10}T10:00Z`,ends:`2099-03-${i+10}T12:00Z`}));
  assert.match((await call(11,"schedule",{...plain,dates:weeks(11)})).error,/24 小时内最多创建 30 个/);
  assert.ok((await call(11,"schedule",{...plain,dates:weeks(10)})).id);
  assert.match((await call(11,"create",plain)).error,/24 小时内最多创建 30 个/);
  await later("25 hours");
  assert.match((await call(11,"schedule",{...plain,dates:weeks(3)})).error,/最多同时招募 20 个小队（现有 18 个）/);
  assert.ok((await call(11,"create",{...plain,title:""})).error);
  assert.ok((await call(11,"create",plain)).id, "a rejected attempt does not use up the allowance");
  assert.ok((await call(11,"create",plain)).id);

  // 加入再退出：同一小队每小时 3 次，之后仍能退出；房主只留一条同样的未读消息。
  id=(await call(12,"create",plain)).id;
  let refused=0;
  for(let i=0;i<20;i++) {
    if((await call(13,"join",{kind:"player",nickname:"访客"})).error) refused++;
    else assert.ok((await call(13,"leave")).id);
  }
  assert.equal(refused,17);
  assert.match((await call(13,"join",{kind:"player",nickname:"访客"})).error,/报名太频繁，请一小时后再试/);
  assert.equal(await messagesTo(12),2);
  await call(12,"read",{through:(await call(12,"inbox"))[0].id});
  await later("61 minutes");
  assert.ok((await join(13,"player")).id);
  assert.equal(await messagesTo(12),3, "a seen message is kept, news after it still arrives");

  // 每账号每小时的总数，换小队也算。
  const own=id;
  for(let i=0;i<20;i++) {
    id=(await sql("insert into team_private.teams select gen_random_uuid(),owner_id,title,starts,ends,mode,area,details,fee,script,intro,minimum,goal,capacity from team_private.teams where id=$1 returning id",[own]))[0].id;
    const answer=await join(14,"player");
    assert.equal(!!answer.error,false);
  }
  id=own;
  assert.match((await join(14,"player")).error,/报名太频繁/);
  await sql("delete from team_private.teams where owner_id=$1 and id<>$2",[user(12),own]);

  // 公告：同一小队每小时 5 次，成员只收到一条未读提醒。
  let announced=0;
  for(let i=0;i<30;i++) if((await call(12,"announce",{text:"公告"+i})).id) announced++;
  assert.equal(announced,5);
  assert.match((await call(12,"announce",{text:"再来"})).error,/更新公告太频繁/);
  assert.equal((await detail(13)).announcement,"公告4");
  assert.equal(await messagesTo(13,"房主更新了公告"),1);

  // 转让不能用来腾名额：对方已满 20 个时拒绝；非房主仍得到原来的权限提示。
  const seat13=(await detail(12)).members.find(m=>m.name==="member13").seat;
  await sql("insert into team_private.teams select gen_random_uuid(),$2,title,starts,ends,mode,area,details,fee,script,intro,minimum,goal,capacity from team_private.teams,generate_series(1,20) where id=$1",[own,user(13)]);
  assert.match((await call(12,"transfer",{seat:seat13})).error,/对方招募中的小队已达上限/);
  assert.equal((await call(13,"transfer",{seat:seat13})).error,"仅房主可操作");
  await sql("delete from team_private.teams where owner_id=$1",[user(13)]);
  assert.ok((await call(12,"transfer",{seat:seat13})).id);

  // 消息保留 60 天，收到新消息时清理。
  await sql("update team_private.messages set sent=now()-interval '61 days',seen=true where recipient=$1",[user(13)]);
  await sql("insert into team_private.messages(recipient,team,body) values($1,$2,'新消息')",[user(13),own]);
  assert.equal(await messagesTo(13),1);

  // 匿名会话仍不能写；内层函数和记录表不对外。
  await sql("set app.guest='true'");
  assert.equal((await call(15,"create",plain)).error,"请先登录");
  await sql("set app.guest='false'");
  await db.exec("set role authenticated");
  for(const inner of ["lobby_v2","lobby_v3"]) {
    await assert.rejects(db.query(`select team_private.${inner}('list',null,'{}')`),{code:"42501"});
  }
  await assert.rejects(db.query("select * from team_private.actions"),{code:"42501"});
  await assert.rejects(db.query("select team_private.open_teams($1)",[user(11)]),{code:"42501"});

  // 所有 security definer 函数都显式固定 search_path：空，或者 pg_temp 在最后。
  const paths=await sql(`select p.oid::regprocedure::text name,array_to_string(p.proconfig,';') config
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.prosecdef and n.nspname in ('public','team_private','player_private')`);
  assert.ok(paths.length>5);
  for(const {name,config} of paths) assert.match(config||"",/search_path=(""|.*, pg_temp)$/,name);

  // 隐私政策写着：删除账号，小队、车队、报名、通知、资料、好友和房间都一起删掉。
  await db.exec("reset role; begin; delete from auth.users;");
  const owned=await sql(`select table_schema||'.'||table_name name from information_schema.tables
    where table_type='BASE TABLE' and (table_schema in ('team_private','player_private') or table_name in ('notes_rooms','notes_seats','notes_profiles'))`);
  assert.ok(owned.length>=12);
  for(const {name} of owned) assert.equal((await sql(`select count(*)::int n from ${name}`))[0].n,0,name);
  await db.exec("rollback");

  // 回滚语句（docs/teams.md）能恢复到旧接口。
  const rollback=fs.readFileSync("docs/teams.md","utf8").match(/<!-- rollback:social_limits -->\s*```sql\r?\n([\s\S]*?)```/)[1];
  await db.exec("reset role");
  await db.exec(rollback);
  id=own;
  for(let i=0;i<6;i++) assert.ok((await call(13,"announce",{text:"旧接口"})).id);
  assert.ok(Array.isArray(await call(0,"list")));
  console.log("Team lobby checks passed");
} finally { await db.close(); }

-- Keep private notes in notes_games. Only the storyteller's explicit recap is shared.
create table team_private.rounds (
 id uuid primary key default gen_random_uuid(),
 team uuid not null references team_private.teams on delete cascade,
 storyteller uuid not null references auth.users on delete cascade,
 room uuid references public.notes_rooms(code) on delete set null,
 started timestamptz not null default now(),
 finished timestamptz,
 winner text check(winner in ('good','evil','unknown')),
 recap text not null default ''
);
create unique index one_live_round on team_private.rounds(team) where finished is null;
create index rounds_team on team_private.rounds(team,started);

create table team_private.crews (
 id uuid primary key default gen_random_uuid(),
 captain uuid not null references auth.users on delete cascade,
 title text not null check(length(title) between 1 and 40)
);
create table team_private.crew_members (
 crew uuid references team_private.crews on delete cascade,
 player uuid references auth.users on delete cascade,
 nickname text not null,
 joined boolean not null default false,
 primary key(crew,player)
);
create index crew_players on team_private.crew_members(player);
create table team_private.schedule (
 team uuid primary key references team_private.teams on delete cascade,
 crew uuid references team_private.crews on delete set null,
 series uuid not null
);
create index schedule_series on team_private.schedule(series);
alter table team_private.rounds enable row level security;
alter table team_private.crews enable row level security;
alter table team_private.crew_members enable row level security;
alter table team_private.schedule enable row level security;
revoke all on team_private.rounds,team_private.crews,team_private.crew_members,team_private.schedule from public,anon,authenticated;

alter function team_private.team_lobby(text,uuid,jsonb) rename to lobby_v2;
revoke all on function team_private.lobby_v2(text,uuid,jsonb) from public,anon,authenticated;

create function team_private.team_lobby(op text, target uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,team_private as $$
declare
 u uuid:=auth.uid();
 t teams;
 m members;
 g rounds;
 c crews;
 result jsonb;
 first_id uuid;
 next_id uuid;
 series_id uuid:=gen_random_uuid();
 item jsonb;
 n int;
 party jsonb;
begin
 if coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then u:=null; end if;
 if op in ('list','mine','detail') then
   result:=lobby_v2(op,target,payload);
   if op='list' then
     return (select coalesce(jsonb_agg(v order by ord),'[]') from jsonb_array_elements(result) with ordinality a(v,ord)
       where not exists(select from rounds where team=(v->>'id')::uuid));
   end if;
   if op='mine' then
     return (select coalesce(jsonb_agg(v||jsonb_build_object('played',exists(select from rounds where team=(v->>'id')::uuid)) order by ord),'[]')
       from jsonb_array_elements(result) with ordinality a(v,ord));
   end if;
   if jsonb_array_length(result)=0 then return result; end if;
   select * into m from members where team=target and player=u;
   return jsonb_build_array(result->0 || jsonb_build_object(
     'played',exists(select from rounds where team=target),
     'rounds',case when m.kind in ('player','organizer','host') then
       (select jsonb_agg(jsonb_build_object('id',r.id,'started',r.started,'finished',r.finished,'winner',r.winner,
         'recap',r.recap,'room',b.code,'host',r.storyteller=u) order by r.started)
         from rounds r left join public.notes_rooms b on b.code=r.room and b.expires>now() and r.finished is null
         where r.team=target) end,
     'dates',(select jsonb_agg(jsonb_build_object('id',a.id,'starts',a.starts,'cancelled',a.cancelled) order by a.starts)
       from schedule s join teams a on a.id=s.team where s.series=(select series from schedule where team=target))));
 end if;
 if u is null then return '{"error":"请先登录"}'; end if;
 if op='crews' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'captain',a.captain=u,'joined',b.joined,
     'members',(select jsonb_agg(jsonb_build_object('name',x.nickname,'joined',x.joined,'leader',x.player=a.captain)
       order by x.player=a.captain desc,x.joined desc,x.nickname) from crew_members x where x.crew=a.id and (b.joined or x.player=a.captain)),
     'events',case when b.joined then (select jsonb_agg(jsonb_build_object('id',y.id,'title',y.title,'starts',y.starts) order by y.starts)
       from schedule s join teams y on s.team=y.id where s.crew=a.id and not y.cancelled and y.ends>now()) end)
     order by a.title),'[]') from crews a join crew_members b on b.crew=a.id where b.player=u);
 elsif op in ('accept_crew','leave_crew','disband') then
   select * into c from crews where id=(payload->>'crew')::uuid for update;
   if not found then return '{"error":"车队不存在"}'; end if;
   if op='disband' and c.captain=u then delete from crews where id=c.id;
   elsif op='leave_crew' and c.captain<>u then delete from crew_members where crew=c.id and player=u;
   elsif op='accept_crew' then update crew_members set joined=true where crew=c.id and player=u;
   else return '{"error":"无权处理车队"}'; end if;
   if not found then return '{"error":"没有此邀请"}'; end if;
   return '{"ok":true}';
 elsif op='schedule' then
   if payload->>'crew' is not null then
     select * into c from crews where id=(payload->>'crew')::uuid and captain=u for update;
     if not found then return '{"error":"仅队长可为车队安排活动"}'; end if;
   end if;
   if target is not null and not exists(select from teams where id=target and owner_id=u) then
     return '{"error":"仅原房主可邀请原班成员"}';
   end if;
   if coalesce(jsonb_array_length(payload->'dates'),0) not between 1 and 12 then return '{"error":"请选择 1 至 12 期"}'; end if;
   for item in select value from jsonb_array_elements(payload->'dates') loop
     result:=lobby_v2('create',null,payload||jsonb_build_object('starts',item->>'starts','ends',item->>'ends'));
     if result ? 'error' then raise exception 'invalid schedule' using errcode='P3001'; end if;
     next_id:=(result->>'id')::uuid;
     first_id:=coalesce(first_id,next_id);
     insert into schedule values(next_id,c.id,series_id);
   end loop;
   insert into messages(recipient,team,body)
     select p,first_id,case when c.id is null then '原房主邀请你再约一局' else '固定车队有新活动，请选择日期报名' end
     from (select player p from crew_members where crew=c.id and joined
       union select player from members where team=target and kind in ('host','player','organizer')) q where p<>u;
   return jsonb_build_object('id',first_id);
 elsif op='lookup' then
   return (select jsonb_build_object('id',team) from rounds where id=(payload->>'round')::uuid and storyteller=u);
 end if;

 if op in ('start','finish','new_crew','reconnect','edit','cancel','join','leave','approve','reject','remove','transfer','vote','lock','invite') then
   select * into t from teams where id=target for update;
   if not found then return '{"error":"找不到小队"}'; end if;
   select * into m from members where team=target and player=u;
   if op='new_crew' then
     if t.owner_id<>u or coalesce(length(trim(payload->>'title')),0) not between 1 and 40 then
       return '{"error":"请由房主填写 1 至 40 字的车队名"}'; end if;
     if (select count(*) from crews where captain=u)>=20 then return '{"error":"最多管理 20 支车队"}'; end if;
     insert into crews(captain,title) values(u,trim(payload->>'title')) returning * into c;
     insert into crew_members select c.id,player,nickname,player=u from members
       where team=target and kind in ('organizer','player','host');
     insert into messages(recipient,team,body) select player,target,'收到固定车队邀请，请在「车队」中处理'
       from crew_members where crew=c.id and player<>u;
     return '{"ok":true}';
   elsif op in ('start','finish','reconnect') then
     if m.kind is distinct from 'host' or t.cancelled then return '{"error":"仅本局说书人可操作"}'; end if;
     if op='start' then
       if now()>=t.ends then return '{"error":"活动已结束"}'; end if;
       if t.script='' and cardinality(t.candidates)>0 then return '{"error":"请房主先确定投票剧本"}'; end if;
       if exists(select from rounds where team=target and finished is null) then return '{"error":"已有进行中的对局，请刷新"}'; end if;
       select count(*),jsonb_agg(jsonb_build_object('seat',pos,'name',nickname,'dead',false,'vote',true) order by pos)
         into n,party from (select nickname,row_number() over(order by seat) pos from members where team=target and kind='player') p;
       if n not between greatest(5,t.minimum) and 15 then return '{"error":"请满足最低人数，正式玩家须为 5 至 15 人"}'; end if;
       if (select jsonb_agg(seat order by seat) from members where team=target and kind='player') is distinct from payload->'seats'
         or t.script is distinct from payload->>'script' then return '{"error":"名单或剧本变化，请刷新确认"}'; end if;
       insert into rounds(team,storyteller) values(target,u) returning * into g;
       insert into messages(recipient,team,body) select player,target,'对局已开始，请进入公共圆桌'
         from members where team=target and kind='player';
     else
       select * into g from rounds where team=target and id=(payload->>'round')::uuid and storyteller=u;
       if not found then return '{"error":"对局不存在"}'; end if;
     end if;
     if op='finish' then
       if coalesce(payload->>'winner','') not in ('good','evil','unknown') or length(payload->>'recap')>1500 then
         return '{"error":"请检查胜负及复盘长度"}'; end if;
       update rounds set finished=coalesce(finished,now()),winner=payload->>'winner',recap=coalesce(payload->>'recap','') where id=g.id;
       -- Retire the lobby link without cascading deletion of players' private seat notes.
       update rounds set room=null where id=g.id;
       insert into messages(recipient,team,body) select player,target,'说书人已发布赛后复盘'
         from members where team=target and kind in ('player','organizer');
       return jsonb_build_object('id',target);
     end if;
     if g.finished is not null then return '{"error":"本局已结束"}'; end if;
     if g.room is null or not exists(select from public.notes_rooms where code=g.room and expires>now()) then
       if op='reconnect' then
         select jsonb_agg(jsonb_build_object('seat',pos,'name',nickname,'dead',false,'vote',true) order by pos)
          into party from (select nickname,row_number() over(order by seat) pos from members where team=target and kind='player') p;
       end if;
       g.room:=(public.notes_room('create',null,jsonb_build_object('players',party,'day',false,'number',1,'highest',0,'end',0,'left',0))#>>'{}')::uuid;
       update rounds set room=g.room where id=g.id;
     end if;
     return jsonb_build_object('round',g.id,'room',g.room);
   elsif exists(select from rounds where team=target) then
     return '{"error":"已开局，名单及活动设置已锁定"}';
   end if;
 end if;
 return lobby_v2(op,target,payload);
exception when sqlstate 'P3001' then return result;
end $$;
revoke all on function team_private.team_lobby(text,uuid,jsonb) from public;
grant execute on function team_private.team_lobby(text,uuid,jsonb) to anon,authenticated;
create or replace function public.team_lobby(op text,target uuid default null,payload jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
 select team_private.team_lobby(op,target,payload);
$$;

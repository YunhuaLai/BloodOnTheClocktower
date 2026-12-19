create schema team_private;
revoke all on schema team_private from public, anon, authenticated;

create table team_private.teams (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users on delete cascade,
 title text not null, starts timestamptz not null, ends timestamptz not null,
 mode text not null, area text not null, details text not null,
 fee text not null, script text not null, intro text not null,
 minimum int not null, goal int not null, capacity int not null,
 cancelled boolean not null default false
);
create index teams_start on team_private.teams(starts);
create table team_private.members (
 seat bigint generated always as identity primary key,
 team uuid not null references team_private.teams on delete cascade,
 player uuid not null references auth.users on delete cascade,
 nickname text not null, kind text not null check(kind in ('player','host','wait','organizer','removed')),
 unique(team,player)
);
create unique index one_storyteller on team_private.members(team) where kind='host';
create index team_player on team_private.members(player);
alter table team_private.teams enable row level security;
alter table team_private.members enable row level security;

-- All membership changes take the team lock first. Never expose auth IDs.
create function team_private.team_lobby(op text, target uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, team_private as $$
declare
 uid uuid := auth.uid();
 t teams;
 nick text := trim(payload->>'nickname');
 role_choice text := payload->>'kind';
 victim bigint;
begin
 if coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then uid := null; end if;
 if op in ('list','mine','detail') then
   return (select coalesce(jsonb_agg(
     (to_jsonb(a) - 'owner_id' - 'details') ||
     jsonb_build_object('owner',coalesce(a.owner_id=uid,false),'mine',me.kind,
       'details',case when op='detail' and me.kind in ('organizer','player','host') then a.details end,
       'leader',m.leader,'players',m.players,'host',m.host,'waiting',m.waiting,'members',m.roster)
     order by a.starts),'[]'::jsonb)
   from teams a left join members me on me.team=a.id and me.player=uid
   cross join lateral (
     select count(*) filter(where kind='player') players, count(*) filter(where kind='wait') waiting,
       max(nickname) filter(where kind='host') host, max(nickname) filter(where player=a.owner_id) leader,
       case when op='detail' then jsonb_agg(jsonb_build_object('seat',seat,'name',nickname,'kind',kind,
         'leader',player=a.owner_id,'self',coalesce(player=uid,false)) order by seat) end roster
     from members where team=a.id and kind<>'removed'
   ) m
   where (op='list' and not a.cancelled and a.starts>now())
      or (op='mine' and me.kind<>'removed')
      or (op='detail' and a.id=target));
 end if;
 if uid is null then return '{"error":"请先登录"}'; end if;
 if op <> 'create' then
   select * into t from teams where id=target for update;
   if not found or t.cancelled or t.starts<=now() then return '{"error":"小队不存在、已取消或报名已结束"}'; end if;
   if op in ('edit','cancel','remove') and t.owner_id<>uid then return '{"error":"仅房主可操作"}'; end if;
 end if;
 if op in ('create','join') and coalesce(length(nick),0) not between 1 and 30 then
   return '{"error":"请填写 1 至 30 字的昵称"}';
 end if;
 if op in ('create','edit') then
   t.title := trim(payload->>'title');
   t.starts := (payload->>'starts')::timestamptz;
   t.ends := (payload->>'ends')::timestamptz;
   t.mode := payload->>'mode';
   t.area := trim(payload->>'area');
   t.details := coalesce(payload->>'details','');
   t.fee := coalesce(payload->>'fee','');
   t.script := coalesce(payload->>'script','');
   t.intro := coalesce(payload->>'intro','');
   t.minimum := (payload->>'minimum')::int;
   t.goal := (payload->>'goal')::int;
   t.capacity := (payload->>'capacity')::int;
   if (length(t.title) between 1 and 60 and length(t.area) between 1 and 80
     and t.mode in ('线上','线下') and t.starts>now() and t.ends>t.starts and isfinite(t.ends)
     and length(t.details)<=300 and length(t.intro)<=500 and length(t.fee)<=40 and length(t.script)<=100
     and t.minimum>=1 and t.minimum<=t.goal and t.goal<=t.capacity and t.capacity<=50) is not true then
     return '{"error":"请检查活动信息、起止时间及最低、目标、上限人数"}';
   end if;
   if op='create' then
     if coalesce(role_choice,'') not in ('player','host','organizer') then return '{"error":"请选择身份"}'; end if;
     t.id := gen_random_uuid();
     t.owner_id := uid;
     t.cancelled := false;
     insert into teams select t.*;
     insert into members(team,player,nickname,kind) values(t.id,uid,nick,role_choice);
   else
     if t.capacity < (select count(*) from members where team=t.id and kind='player') then
       return '{"error":"上限不能低于已报名玩家数"}';
     end if;
     update teams set title=t.title,starts=t.starts,ends=t.ends,mode=t.mode,area=t.area,
       details=t.details,fee=t.fee,script=t.script,intro=t.intro,minimum=t.minimum,goal=t.goal,capacity=t.capacity
       where id=t.id;
   end if;
 elsif op='join' then
   if exists(select from members where team=t.id and player=uid) then return '{"error":"已报名或已被移出"}'; end if;
   if role_choice='host' then
     if exists(select from members where team=t.id and kind='host') then return '{"error":"已有说书人"}'; end if;
   elsif role_choice in ('player','wait') then
     if (select count(*) from members where team=t.id and kind='player')>=t.capacity then
       if role_choice='player' then return '{"error":"刚刚满员，请刷新后申请候补"}'; end if;
     else role_choice := 'player'; end if;
   else return '{"error":"请选择报名身份"}'; end if;
   insert into members(team,player,nickname,kind) values(t.id,uid,nick,role_choice);
 elsif op='cancel' then
   update teams set cancelled=true where id=t.id;
 elsif op='leave' then
   delete from members where team=t.id and player=uid and player<>t.owner_id and kind<>'removed';
   if not found then return '{"error":"无法退出该小队"}'; end if;
 elsif op='remove' then
   victim := (payload->>'seat')::bigint;
   update members set kind='removed' where team=t.id and seat=victim and player<>t.owner_id and kind<>'removed';
   if not found then return '{"error":"无法移除该成员"}'; end if;
 else return '{"error":"未知操作"}'; end if;
 if op in ('leave','remove','edit') then
   update members set kind='player' where seat in (
     select seat from members where team=t.id and kind='wait' order by seat
     limit (t.capacity-(select count(*) from members where team=t.id and kind='player')));
 end if;
 return jsonb_build_object('id',t.id);
end $$;
revoke all on function team_private.team_lobby(text,uuid,jsonb) from public;
grant usage on schema team_private to anon, authenticated;
grant execute on function team_private.team_lobby(text,uuid,jsonb) to anon, authenticated;
create function public.team_lobby(op text, target uuid default null, payload jsonb default '{}')
returns jsonb language sql security invoker set search_path = '' as $$
  select team_private.team_lobby(op,target,payload);
$$;
revoke all on function public.team_lobby(text,uuid,jsonb) from public;
grant execute on function public.team_lobby(text,uuid,jsonb) to anon, authenticated;

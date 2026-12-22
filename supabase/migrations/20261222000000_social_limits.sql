-- 组队与好友的限频限量。沿用 team_sessions 的做法：旧函数改名留作内层，外面包一层新函数，
-- 不改动已有迁移，执行时不改已有数据。回滚语句见 docs/teams.md「限频限量」。
begin;

-- 只记成功的操作，用来数一段时间内做了几次。同一账号超过一天的记录在下次写入时清掉。
create table team_private.actions (
 player uuid not null references auth.users on delete cascade,
 op text not null,
 team uuid,
 at timestamptz not null default now()
);
create index actions_recent on team_private.actions(player,op,at);
alter table team_private.actions enable row level security;
revoke all on team_private.actions from public,anon,authenticated;

create index teams_owner on team_private.teams(owner_id,starts) where not cancelled;

-- 同一收件人、同一小队、同样内容的未读消息只留最新一条；已读的保留，之后的新消息照常提醒。
-- 消息保留 60 天，在该收件人收到新消息时清理。
create function team_private.tidy_messages() returns trigger
language plpgsql set search_path = '' as $$
begin
 delete from team_private.messages m where m.recipient=new.recipient
   and ((m.team=new.team and m.body=new.body and not m.seen) or m.sent<now()-interval '60 days');
 return new;
end $$;
revoke all on function team_private.tidy_messages() from public,anon,authenticated;
create trigger tidy_messages before insert on team_private.messages
 for each row execute function team_private.tidy_messages();

alter function team_private.team_lobby(text,uuid,jsonb) rename to lobby_v3;
revoke all on function team_private.lobby_v3(text,uuid,jsonb) from public,anon,authenticated;
-- 这两个函数体里用了不带架构名的表，不能设成空；显式把 pg_temp 放在最后，临时表就无法顶替。
alter function team_private.lobby_v2(text,uuid,jsonb) set search_path = pg_catalog, team_private, pg_temp;
alter function team_private.lobby_v3(text,uuid,jsonb) set search_path = pg_catalog, team_private, pg_temp;

-- 招募中的小队：会出现在公开大厅、并且房主随时可以取消的那些。
create function team_private.open_teams(account uuid) returns bigint
language sql stable set search_path = '' as $$
 select count(*) from team_private.teams t where t.owner_id=account and not t.cancelled and t.starts>now()
   and not exists(select from team_private.rounds r where r.team=t.id);
$$;
revoke all on function team_private.open_teams(uuid) from public,anon,authenticated;

create function team_private.team_lobby(op text, target uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 u uuid := auth.uid();
 open_limit constant int := 20;   -- 同时招募中的小队
 daily_limit constant int := 30;  -- 24 小时内新建的小队，周期活动按期数算
 hourly int;                      -- 每账号每小时
 per_team int;                    -- 每账号对同一小队每小时
 label text;
 fresh int := 1;
 owned int;
 result jsonb;
begin
 if coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then u := null; end if;
 -- 会给别人发消息或占用大厅的操作才限；没登录的交给内层返回「请先登录」。
 -- leave 比 join 多一次，所以这个限制不会把刚加入的人困在小队里。
 select l.hourly,l.per_team,l.label into hourly,per_team,label from (values
   ('join',20,3,'报名'), ('leave',20,4,'退出小队'), ('announce',20,5,'更新公告'), ('edit',40,20,'修改小队'),
   ('transfer',10,5,'转让房主'), ('new_crew',10,10,'组建车队'), ('finish',30,20,'发布复盘')
 ) l(op,hourly,per_team,label) where l.op=team_lobby.op;
 if u is null or (label is null and op not in ('create','schedule')) then
   return team_private.lobby_v3(op,target,payload);
 end if;

 -- 同一账号的这些操作排队执行，并发请求不能绕过计数。
 perform pg_advisory_xact_lock(hashtextextended('team-limits:'||u::text,0));
 delete from team_private.actions a where a.player=u and a.at<now()-interval '1 day';

 if op in ('create','schedule') then
   if op='schedule' and jsonb_typeof(payload->'dates')='array' then
     fresh := greatest(jsonb_array_length(payload->'dates'),1);
   end if;
   owned := team_private.open_teams(u);
   if owned+fresh>open_limit then
     return jsonb_build_object('error',format('最多同时招募 %s 个小队（现有 %s 个），请先取消不需要的活动',open_limit,owned));
   end if;
   if (select count(*) from team_private.actions a where a.player=u and a.op='create')+fresh>daily_limit then
     return jsonb_build_object('error',format('24 小时内最多创建 %s 个小队，请明天再试',daily_limit));
   end if;
 else
   if (select count(*) from team_private.actions a
       where a.player=u and a.op=team_lobby.op and a.at>now()-interval '1 hour')>=hourly
     or (select count(*) from team_private.actions a
       where a.player=u and a.op=team_lobby.op and a.team=target and a.at>now()-interval '1 hour')>=per_team then
     return jsonb_build_object('error',label||'太频繁，请一小时后再试');
   end if;
   -- 否则可以把小队不断转给别人来腾出名额。只对房主本人的转让回答这个问题。
   if op='transfer' and exists(select from team_private.teams t where t.id=target and t.owner_id=u)
     and team_private.open_teams((select m.player from team_private.members m
       where m.team=target and m.seat=(payload->>'seat')::bigint))>=open_limit then
     return jsonb_build_object('error','对方招募中的小队已达上限，无法转让');
   end if;
 end if;

 result := team_private.lobby_v3(op,target,payload);
 if not result ? 'error' then
   insert into team_private.actions(player,op,team)
     select u,case when label is null then 'create' else op end,target from generate_series(1,fresh);
 end if;
 return result;
end $$;
revoke all on function team_private.team_lobby(text,uuid,jsonb) from public;
grant execute on function team_private.team_lobby(text,uuid,jsonb) to anon,authenticated;
create or replace function public.team_lobby(op text,target uuid default null,payload jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
 select team_private.team_lobby(op,target,payload);
$$;

-- 匿名会话（扫码认领座位的玩家）也是 authenticated 角色，好友系统只给邮箱账号用。
alter function player_private.social(text,text,text,text) rename to social_v1;
revoke all on function player_private.social_v1(text,text,text,text) from public,anon,authenticated;
create function player_private.social(op text, target text, nickname text, signature text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 if coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then
   return '{"error":"请用邮箱账号登录后再使用好友功能"}';
 end if;
 return player_private.social_v1(op,target,nickname,signature);
end $$;
revoke all on function player_private.social(text,text,text,text) from public,anon;
grant execute on function player_private.social(text,text,text,text) to authenticated;
create or replace function public.player_social(op text, target text, nickname text, signature text)
returns jsonb language sql security invoker set search_path = '' as $$
  select player_private.social($1,$2,$3,$4);
$$;
commit;

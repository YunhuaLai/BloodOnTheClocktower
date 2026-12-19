alter table team_private.teams
 add column review boolean not null default false,
 add column announcement text not null default '',
 add column candidates text[] not null default '{}';
alter table team_private.members
 drop constraint members_kind_check,
 add constraint members_kind_check check(kind in ('player','host','wait','organizer','removed','pending','pending_host')),
 add column confirmed boolean not null default false,
 add column vote text;
create table team_private.messages (
 id bigint generated always as identity primary key,
 recipient uuid not null references auth.users on delete cascade,
 team uuid not null references team_private.teams on delete cascade,
 body text not null,
 sent timestamptz not null default now(),
 seen boolean not null default false
);
alter table team_private.messages enable row level security;
revoke all on team_private.messages from public,anon,authenticated;
create index messages_recipient on team_private.messages(recipient,id desc);

create or replace function team_private.team_lobby(op text, target uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, team_private as $$
declare
 uid uuid := auth.uid();
 t teams;
 nick text := trim(payload->>'nickname');
 role_choice text := payload->>'kind';
 victim bigint;
 peer uuid;
 member_row members;
 notice text;
 reset_confirm boolean;
 choices text[];
begin
 if coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then uid := null; end if;
 if op in ('list','mine','detail') then
   return (select coalesce(jsonb_agg(
     (to_jsonb(a) - 'owner_id' - 'details' - 'announcement') ||
     jsonb_build_object('owner',coalesce(a.owner_id=uid,false),'mine',me.kind,
       'announcement',case when op='detail' and me.kind in ('organizer','player','host','wait') then a.announcement end,
       'vote',me.vote,'confirmed',me.confirmed,
       'tally',case when op='detail' and me.kind in ('organizer','player','host') then
          (select jsonb_object_agg(vote,n) from (select vote,count(*) n from members
            where team=a.id and kind in ('organizer','player','host') and vote is not null group by vote) v) end,
       'details',case when op='detail' and me.kind in ('organizer','player','host') then a.details end,
       'leader',m.leader,'players',m.players,'host',m.host,'waiting',m.waiting,'members',m.roster)
     order by a.starts),'[]'::jsonb)
   from teams a left join members me on me.team=a.id and me.player=uid
   cross join lateral (
     select count(*) filter(where kind='player') players, count(*) filter(where kind='wait') waiting,
       max(nickname) filter(where kind='host') host, max(nickname) filter(where player=a.owner_id) leader,
       case when op='detail' then jsonb_agg(jsonb_build_object('seat',seat,'name',nickname,'kind',kind,
         'confirmed',case when me.kind in ('organizer','player','host') then confirmed end,
         'leader',player=a.owner_id,'self',coalesce(player=uid,false)) order by seat) end roster
     from members where team=a.id and kind<>'removed' and (kind not in ('pending','pending_host') or uid=a.owner_id or uid=player)
   ) m
   where (op='list' and not a.cancelled and a.starts>now())
      or (op='mine' and me.kind<>'removed')
      or (op='detail' and a.id=target));
 end if;
 if uid is null then return '{"error":"请先登录"}'; end if;
 if op='inbox' then
   insert into messages(recipient,team,body)
     select uid,a.id,'活动将在 24 小时内开始，请确认参加' from teams a join members m on a.id=m.team
     where m.player=uid and m.kind in ('host','player','organizer') and not m.confirmed
       and not a.cancelled and a.starts between now() and now()+interval '24 hours'
       and not exists(select from messages x where x.team=a.id and x.recipient=uid
         and x.body='活动将在 24 小时内开始，请确认参加' and x.sent>a.starts-interval '24 hours');
   return (select coalesce(jsonb_agg(row_to_json(x) order by id desc),'[]') from (
     select m.id,m.team,m.body,m.sent,m.seen,a.title from messages m join teams a on a.id=m.team
     where recipient=uid order by m.id desc limit 100) x);
 elsif op='read' then
   update messages set seen=true where recipient=uid and id<=(payload->>'through')::bigint;
   return '{"ok":true}';
 end if;
 if op <> 'create' then
   select * into t from teams where id=target for update;
   if not found or t.cancelled or t.starts<=now() then return '{"error":"小队不存在、已取消或报名已结束"}'; end if;
   if op in ('edit','cancel','remove','approve','reject','announce','transfer','lock','friends','invite') and t.owner_id<>uid then return '{"error":"仅房主可操作"}'; end if;
 end if;
 if op in ('create','join') and coalesce(length(nick),0) not between 1 and 30 then
   return '{"error":"请填写 1 至 30 字的昵称"}';
 end if;
 if op in ('create','edit') then
   reset_confirm := op='edit' and (t.starts is distinct from (payload->>'starts')::timestamptz
     or t.ends is distinct from (payload->>'ends')::timestamptz or t.area is distinct from trim(payload->>'area')
     or t.mode is distinct from payload->>'mode' or t.details is distinct from coalesce(payload->>'details',''));
   t.review := coalesce((payload->>'review')::boolean,t.review,false);
   t.announcement := coalesce(t.announcement,'');
   choices := coalesce(t.candidates,'{}');
   if payload ? 'candidates' then
     choices := array(select distinct value from jsonb_array_elements_text(payload->'candidates') where value is not null order by value);
   end if;
   if cardinality(choices)=1 or cardinality(choices)>6 or exists(select from unnest(choices) v where v !~ '^[A-Za-z0-9_-]{1,100}$') then
     return '{"error":"请选择 2 到 6 个候选剧本"}';
   end if;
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
   if cardinality(choices)>0 and t.script<>'' and not t.script=any(choices) then
     return '{"error":"最终剧本必须在候选范围内"}';
   end if;
   if op='create' then
     t.candidates := choices;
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
     if reset_confirm then
       update members set confirmed=false where team=t.id;
       notice := '时间或地点已变更，请重新确认参加';
     else notice := '房主更新了小队信息'; end if;
     if choices is distinct from t.candidates then update members set vote=null where team=t.id; end if;
     update teams set review=t.review,candidates=choices,title=t.title,starts=t.starts,ends=t.ends,mode=t.mode,area=t.area,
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
   if t.review then role_choice := case when role_choice='host' then 'pending_host' else 'pending' end; end if;
   insert into members(team,player,nickname,kind) values(t.id,uid,nick,role_choice);
   insert into messages(recipient,team,body) values(t.owner_id,t.id,nick||case when t.review then ' 提交了报名申请' else ' 加入了小队' end);
 elsif op='cancel' then
   notice := '房主取消了活动';
   update teams set cancelled=true where id=t.id;
 elsif op='leave' then
   delete from members where team=t.id and player=uid and player<>t.owner_id and kind<>'removed';
   if not found then return '{"error":"无法退出该小队"}'; end if;
   insert into messages(recipient,team,body) values(t.owner_id,t.id,'有成员退出或撤回申请');
 elsif op in ('approve','reject','remove','transfer') then
   victim := (payload->>'seat')::bigint;
   select * into member_row from members where team=t.id and seat=victim and player<>uid and kind<>'removed';
   if not found then return '{"error":"名单已变化，请刷新"}'; end if;
   peer := member_row.player;
   if op='transfer' then
     if member_row.kind not in ('player','host') then return '{"error":"仅可转让给正式玩家或说书人"}'; end if;
     update teams set owner_id=peer where id=t.id;
     if exists(select from members where team=t.id and player=uid and kind='organizer') then
       delete from members where team=t.id and player=uid;
     end if;
     notice := '房主已变更为 '||member_row.nickname;
   elsif op='remove' then
     update members set kind='removed',vote=null where seat=victim;
     insert into messages(recipient,team,body) values(peer,t.id,'房主已将你移出小队');
   elsif member_row.kind not in ('pending','pending_host') then return '{"error":"申请已处理"}';
   elsif op='reject' then
     delete from members where seat=victim;
     insert into messages(recipient,team,body) values(peer,t.id,'报名未通过');
   else
     if member_row.kind='pending_host' then
       if exists(select from members where team=t.id and kind='host') then return '{"error":"已有说书人"}'; end if;
       role_choice := 'host';
     elsif (select count(*) from members where team=t.id and kind='player')>=t.capacity then role_choice := 'wait';
     else role_choice := 'player'; end if;
     update members set kind=role_choice where seat=victim;
     insert into messages(recipient,team,body) values(peer,t.id,case when role_choice='wait' then '报名已通过，已进入候补' else '报名已通过，请确认参加' end);
   end if;
 elsif op='announce' then
   if length(coalesce(payload->>'text',''))>500 then return '{"error":"公告最多 500 字"}'; end if;
   update teams set announcement=trim(coalesce(payload->>'text','')) where id=t.id;
   notice := '房主更新了公告';
 elsif op='confirm' then
   update members set confirmed=(payload->>'value')::boolean where team=t.id and player=uid and kind in ('organizer','player','host');
   if not found then return '{"error":"仅正式成员可确认"}'; end if;
 elsif op in ('vote','lock') then
   if coalesce((payload->>'script')=any(t.candidates),false)=false or t.script<>'' then return '{"error":"投票已结束或选项已变更"}'; end if;
   if op='vote' then
     update members set vote=payload->>'script' where team=t.id and player=uid and kind in ('organizer','player','host');
     if not found then return '{"error":"仅正式成员可投票"}'; end if;
   else
     update teams set script=payload->>'script' where id=t.id;
     notice := '房主已确定最终剧本';
   end if;
 elsif op='friends' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',p.nickname) order by p.nickname),'[]')
     from player_private.links l join player_private.players p on p.owner_id=case when l.sender=uid then l.recipient else l.sender end
     where l.accepted and uid in (l.sender,l.recipient) and not exists(select from members where player=p.owner_id and team=t.id));
 elsif op='invite' then
   select case when sender=uid then recipient else sender end into peer from player_private.links
     where accepted and uid in (sender,recipient) and id=(payload->>'link')::uuid;
   if peer is null or exists(select from members where team=t.id and player=peer) then return '{"error":"请选择尚未报名的好友"}'; end if;
   if exists(select from messages where recipient=peer and team=t.id and body='好友邀请你加入小队' and sent>now()-interval '24 hours') then
     return '{"error":"24 小时内已邀请过该好友"}'; end if;
   insert into messages(recipient,team,body) values(peer,t.id,'好友邀请你加入小队');
 else return '{"error":"未知操作"}'; end if;
 if notice is not null then
   insert into messages(recipient,team,body)
     select player,t.id,notice from members where team=t.id and player<>uid and kind<>'removed';
 end if;
 if op in ('leave','remove','edit') then
   with promoted as (
     update members set kind='player' where seat in (
       select seat from members where team=t.id and kind='wait' order by seat
       limit (t.capacity-(select count(*) from members where team=t.id and kind='player')))
     returning player
   ) insert into messages(recipient,team,body) select player,t.id,'已从候补递补为正式玩家，请确认参加' from promoted;
 end if;
 return jsonb_build_object('id',t.id);
end $$;

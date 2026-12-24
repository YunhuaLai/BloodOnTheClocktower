-- 多人房间：认领跟着玩家走。说书人换座、旅行者离场后，已认领的手机还是对着原来那个人；说书人能看到、释放认领，
-- 能停止认领；玩家能退出、换座；小队成员用账号自动入座；过期房间每小时清理。
--
-- 不改 notes_room 的定义：旧页面、离线缓存的旧版本和 team_lobby 都在调用它。旧接口写进来的认领和圆桌由两个
-- 触发器接住（room_private.seat_claimed、room_private.board_published）。新页面用 notes_room_host / notes_room_guest。
-- 依赖前面全部迁移，可以重复执行。执行、确认和回滚见 docs/rooms.md「座位」。
begin;
-- 有人正在用房间时等不到表锁就整份放弃，什么也没改，稍后重跑即可。
set local lock_timeout = '5s';

-- 私有架构，不要加进公开 API。
create schema if not exists room_private;
revoke all on schema room_private from public, anon, authenticated;

alter table public.notes_rooms
  add column if not exists claims_open boolean not null default true,
  -- 座位表的版本：0 是还没收到玩家标识（说书人在用旧页面），之后每次有人换位置就加一。
  add column if not exists layout int not null default 0,
  -- layout 是 0 时，旧页面最近一次换座或改名的时间。
  add column if not exists reseated timestamptz,
  -- 正在同步的说书人页面（每次打开页面随机生成）和它发到第几次。
  add column if not exists page text,
  add column if not exists turn bigint not null default 0,
  -- 新接口每次发布都加一；旧接口不碰它，触发器靠它分辨是谁在写。
  add column if not exists beats bigint not null default 0,
  add column if not exists beat_at timestamptz;

alter table public.notes_seats
  -- 这一局里玩家的标识。空的是旧页面开的房间，只知道座位号。
  add column if not exists player text,
  -- 这一次认领。换人、换座位都会换新的，以后发给某次认领的内容就绑在它上面。
  add column if not exists claim uuid not null default gen_random_uuid(),
  -- 小队成员本人用账号坐到自己的座位上。
  add column if not exists team boolean not null default false;
create unique index if not exists notes_seats_player on public.notes_seats(room, player) where player is not null;
create unique index if not exists notes_seats_claim on public.notes_seats(claim);

-- 说书人发来的座位表。玩家标识只在这里和说书人自己的名单里出现。
create table if not exists room_private.players(
  room uuid not null references public.notes_rooms on delete cascade,
  player text not null check(length(player) between 1 and 100),
  seat int not null check(seat > 0),
  name text not null,
  -- 从哪一版座位表起坐在这里；手机认领时看到的版本更旧，就说明它看到的是别人。
  moved int not null,
  -- 这名玩家坐到这里的时间；房间里一开始就是这样坐的，是空的。旧手机认领时不说自己看到了什么，刚换过人、刚加上的
  -- 位置先不让它认（号码空过一版再用上，旧手机显示的也还是以前的人）。
  came timestamptz,
  primary key(room, player),
  constraint one_player_a_seat unique(room, seat) deferrable initially immediate
);

-- 退出、被释放、玩家离场之后，这个人自己写的笔记和原因。重新认领时笔记带回去，这一行删掉。
create table if not exists room_private.past(
  room uuid not null references public.notes_rooms on delete cascade,
  member uuid not null references auth.users on delete cascade,
  memo text not null default '',
  reason text not null check(reason in ('left','released','removed','moved')),
  ended timestamptz not null default now(),
  primary key(room, member)
);

-- 小队开局时的名单：第几位是哪个账号。之后名单怎么变都以它为准。
create table if not exists room_private.round_seats(
  round uuid not null references team_private.rounds on delete cascade,
  pos int not null,
  member uuid not null references auth.users on delete cascade,
  primary key(round, pos),
  unique(round, member)
);

alter table room_private.players enable row level security;
alter table room_private.past enable row level security;
alter table room_private.round_seats enable row level security;
revoke all on room_private.players, room_private.past, room_private.round_seats from public, anon, authenticated;

create or replace function room_private.remember_round() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into room_private.round_seats(round, pos, member)
    select new.id, row_number() over(order by m.seat), m.player
    from team_private.members m where m.team = new.team and m.kind = 'player'
    on conflict do nothing;
  return null;
end $$;
drop trigger if exists remember_round on team_private.rounds;
create trigger remember_round after insert on team_private.rounds
  for each row execute function room_private.remember_round();
-- 开局后名单是锁定的，所以还在进行的对局现在补记也是开局时的名单。
insert into room_private.round_seats(round, pos, member)
  select g.id, row_number() over(partition by g.id order by m.seat), m.player
  from team_private.rounds g join team_private.members m on m.team = g.team and m.kind = 'player'
  where g.finished is null
  on conflict do nothing;

-- 结束一次认领，这个人的笔记先放到一边。调用前要锁住房间。
create or replace function room_private.end_claim(code uuid, who uuid, why text) returns void
language sql security definer set search_path = '' as $$
  with gone as (
    delete from public.notes_seats s where s.room = code and s.member = who returning s.memo
  )
  insert into room_private.past(room, member, memo, reason) select code, who, g.memo, why from gone g
    on conflict(room, member) do update set memo = excluded.memo, reason = excluded.reason, ended = now();
$$;

-- 圆桌上的「几号是谁」，用来比较座位有没有变。
create or replace function room_private.seating(people jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_agg(jsonb_build_array((p->>'seat')::int, coalesce(left(p->>'name',80),'')) order by (p->>'seat')::int)
  from jsonb_array_elements(people) p;
$$;

-- 没有玩家标识时只能按名字认人：名字前后各只出现一次的，跟着名字走。其余的（没填名字、重名、改了名）说不清是谁：
--   careful（第一次收到标识，认错了就一直错下去）：整张座位表都没变才留在原位，否则结束认领；
--   不 careful（旧页面发布）：座位上的名字没变，或者新名字原来不在桌上、当成改名，就留在原位，否则结束认领。
create or replace function room_private.follow_names(code uuid, was jsonb, people jsonb, careful boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  same boolean := room_private.seating(was) is not distinct from room_private.seating(people);
  c record;
begin
  for c in
    with b as (
      select (p->>'seat')::int seat, coalesce(left(p->>'name',80),'') name,
        count(*) over(partition by coalesce(left(p->>'name',80),'')) n from jsonb_array_elements(was) p
    ), a as (
      select (p->>'seat')::int seat, coalesce(left(p->>'name',80),'') name,
        count(*) over(partition by coalesce(left(p->>'name',80),'')) n from jsonb_array_elements(people) p
    )
    select s.member, s.seat, coalesce(
      (select a.seat from b join a on a.name = b.name where b.seat = s.seat and b.name <> '' and a.n = 1 and b.n = 1),
      (select a.seat from b join a on a.seat = b.seat where b.seat = s.seat and (same or (not careful and
        (a.name = b.name or not exists(select from b other where other.name = a.name and a.name <> ''))))
      )) next,
      exists(select from a where a.seat = s.seat) still
    from public.notes_seats s where s.room = code and s.player is null
  loop
    if c.next is null then
      perform room_private.end_claim(code, c.member, case when c.still then 'moved' else 'removed' end);
    elsif c.next <> c.seat then
      -- 先放到负数上，两个座位互换时不会撞上 primary key(room,seat)。
      update public.notes_seats s set seat = -c.next where s.room = code and s.member = c.member;
    end if;
  end loop;
  update public.notes_seats s set seat = -s.seat where s.room = code and s.seat < 0;
end $$;

-- 换上说书人发来的座位表，已认领的座位跟着玩家走。调用前要锁住房间；was 是房间里原来的圆桌。
create or replace function room_private.set_players(code uuid, was jsonb, people jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  version int := (select n.layout from public.notes_rooms n where n.code = set_players.code);
  before jsonb;
  c record;
begin
  -- 每个玩家一行，座位和标识都不重复。
  if jsonb_typeof(people) is distinct from 'array' or exists(
    select from jsonb_array_elements(people) p
    where coalesce(length(p->>'id'),0) not between 1 and 100 or coalesce((p->>'seat')::int,0) < 1
  ) or (select count(*) <> count(distinct p->>'id') or count(*) <> count(distinct (p->>'seat')::int)
    from jsonb_array_elements(people) p) then
    raise exception 'invalid players';
  end if;

  if version = 0 then
    -- 房间是旧页面或 team_lobby 开的，第一次知道谁是谁。对不准的认领宁可结束，也不认到别人头上。
    perform room_private.follow_names(code, was, people, true);
    -- 收到标识的同时座位表也变了，或者旧页面刚换过：旧手机上显示的可能还是原来的人。
    insert into room_private.players(room, player, seat, name, moved, came)
      select code, p->>'id', (p->>'seat')::int, coalesce(left(p->>'name',80),''), 1,
        case when room_private.seating(was) is distinct from room_private.seating(people) then now()
          else (select n.reseated from public.notes_rooms n where n.code = set_players.code) end
      from jsonb_array_elements(people) p;
    update public.notes_seats s set player = p.player
      from room_private.players p where s.room = code and p.room = code and p.seat = s.seat;
    update public.notes_rooms n set layout = 1 where n.code = set_players.code;
    return;
  end if;

  select coalesce(jsonb_object_agg(p.player, p.seat),'{}') into before from room_private.players p where p.room = code;
  update room_private.players o set name = coalesce(left(p->>'name',80),'')
    from jsonb_array_elements(people) p where o.room = code and o.player = p->>'id'
      and o.name is distinct from coalesce(left(p->>'name',80),'');
  if before = (select jsonb_object_agg(p->>'id', (p->>'seat')::int) from jsonb_array_elements(people) p) then
    return;
  end if;

  version := version + 1;
  for c in select s.member from public.notes_seats s where s.room = code
    and not exists(select from jsonb_array_elements(people) p where p->>'id' = s.player)
  loop
    perform room_private.end_claim(code, c.member, 'removed');
  end loop;
  delete from room_private.players o where o.room = code
    and not exists(select from jsonb_array_elements(people) p where p->>'id' = o.player);
  insert into room_private.players as o (room, player, seat, name, moved, came)
    select code, p->>'id', (p->>'seat')::int, coalesce(left(p->>'name',80),''), version, now()
    from jsonb_array_elements(people) p
    on conflict(room, player) do update set seat = excluded.seat, moved = excluded.moved, came = excluded.came
      where o.seat <> excluded.seat;
  -- 分两步，互换和轮换都不会撞上 primary key(room,seat)。
  update public.notes_seats s set seat = -p.seat from room_private.players p
    where s.room = code and p.room = code and p.player = s.player and p.seat <> s.seat;
  update public.notes_seats s set seat = -s.seat where s.room = code and s.seat < 0;
  update public.notes_rooms n set layout = version where n.code = set_players.code;
end $$;

-- 旧接口写进来的认领只有座位号：在锁住房间之后，按现在的座位表认到玩家上。
create or replace function room_private.seat_claimed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.notes_rooms;
  spot room_private.players;
  kept text;
begin
  if new.player is null then
    select * into r from public.notes_rooms n where n.code = new.room for no key update;
    if not found then raise exception 'unavailable'; end if;
    -- 已经有座位的人再认领，notes_room 什么也不做。
    if exists(select from public.notes_seats s where s.room = new.room and s.member = new.member) then return null; end if;
    if not r.claims_open then raise exception 'claims closed'; end if;
    if r.layout > 0 then
      select * into spot from room_private.players p where p.room = new.room and p.seat = new.seat;
      -- 旧手机每 2 秒刷新一次，断网时最慢 30 秒，再加 12 秒超时：它看到的可能还是换座前的人。
      if not found or coalesce(spot.came > now() - interval '45 seconds', false) then raise exception 'seat just moved'; end if;
      new.player := spot.player;
    end if;
  end if;
  delete from room_private.past p where p.room = new.room and p.member = new.member returning p.memo into kept;
  if new.memo = '' then new.memo := coalesce(kept,''); end if;
  return new;
end $$;
drop trigger if exists seat_claimed on public.notes_seats;
create trigger seat_claimed before insert on public.notes_seats
  for each row execute function room_private.seat_claimed();

-- 旧接口发布的圆桌没有玩家标识。
create or replace function room_private.board_published() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  same boolean := room_private.seating(new.board->'players') is not distinct from room_private.seating(old.board->'players');
begin
  if new.beats <> old.beats then return new; end if;
  if old.layout > 0 then
    -- 新页面同步过的房间：新页面还在发，或者旧页面换了座位、改了名字，就不收，手机上显示说书人离线。
    if not same or coalesce(old.beat_at > now() - interval '35 seconds', false) then
      new.board := old.board;
      new.seen := old.seen;
    end if;
  elsif not same then
    perform room_private.follow_names(new.code, old.board->'players', new.board->'players', false);
    new.reseated := now();
  end if;
  return new;
end $$;
drop trigger if exists board_published on public.notes_rooms;
create trigger board_published before update of board on public.notes_rooms
  for each row execute function room_private.board_published();

-- 只留公共屏幕用的字段。和 notes_room 里的那一段一致，改一处要改两处。
create or replace function room_private.public_board(snapshot jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('day',(snapshot->>'day')::boolean,'number',(snapshot->>'number')::int,
    'highest',(snapshot->>'highest')::int,'threshold',(snapshot->>'threshold')::int,
    'end',(snapshot->>'end')::bigint,'left',(snapshot->>'left')::bigint,
    'nomination',case when snapshot->'nomination'->>'to' is not null then
      jsonb_build_object('from',(snapshot#>>'{nomination,from}')::int,'to',(snapshot#>>'{nomination,to}')::int,
        'votes',(snapshot#>>'{nomination,votes}')::int) end,
    'players',(select jsonb_agg(jsonb_build_object('seat',(p->>'seat')::int,'name',left(p->>'name',80),
      'dead',(p->>'dead')::boolean,'vote',(p->>'vote')::boolean)) from jsonb_array_elements(snapshot->'players') p));
$$;

-- 说书人。payload：
--   create / open / publish：{ page, turn, board（players 多带 id）}，open 另有 last（这个浏览器上次同步用的 page）、force
--   seats：只看名单；release：{ claim }；lock：{ open }
-- 返回名单；另一个页面接手了同步时返回 { superseded: true }，什么也不写。
create or replace function public.notes_room_host(action text, invitation uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.notes_rooms;
  me text := payload->>'page';
  gone uuid;
begin
  if u is null or auth.jwt()->>'is_anonymous' = 'true' then raise exception 'account required'; end if;
  if action = 'create' then
    invitation := (public.notes_room('create', null, payload->'board')#>>'{}')::uuid;
  end if;
  select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now() for no key update;
  if not found then raise exception 'unavailable'; end if;

  if action in ('create','open','publish') then
    if coalesce(length(me),0) not between 1 and 100 or coalesce((payload->>'turn')::bigint,0) < 1 then
      raise exception 'invalid page';
    end if;
    -- 只有一个页面能发。后打开的接手：上次发的就是这个浏览器，或者那个页面已经不发了；否则要说书人点一下（force）。
    -- 没同步过这个房间的设备 last 是空的，和谁都不相同。r.page 是空的：还没有新页面发过，谁都可以。
    if r.page <> me and not (action = 'open' and (coalesce((payload->>'force')::boolean,false)
      or coalesce(r.page = payload->>'last', false) or coalesce(r.beat_at < now() - interval '35 seconds', true))) then
      return '{"superseded":true}';
    end if;
    -- 同一个页面超时重发后，晚到的旧请求不能盖掉新的。
    if r.page is distinct from me or r.turn < (payload->>'turn')::bigint then
      if jsonb_typeof(payload#>'{board,players}') is distinct from 'array' or payload#>'{board,players}' = '[]' then
        raise exception 'empty board';
      end if;
      perform room_private.set_players(invitation, r.board->'players', payload#>'{board,players}');
      update public.notes_rooms n set board = room_private.public_board(payload->'board'), seen = now(),
        beat_at = now(), beats = n.beats + 1, page = me, turn = (payload->>'turn')::bigint where n.code = invitation;
    end if;
  elsif action = 'release' then
    select s.member into gone from public.notes_seats s where s.room = invitation and s.claim = (payload->>'claim')::uuid;
    if found then perform room_private.end_claim(invitation, gone, 'released'); end if;
  elsif action = 'lock' then
    update public.notes_rooms n set claims_open = coalesce((payload->>'open')::boolean, n.claims_open) where n.code = invitation returning * into r;
  elsif action is distinct from 'seats' then
    raise exception 'invalid action';
  end if;

  -- 认领的人只分「小队成员本人」和其他，不给账号标识。
  return jsonb_build_object('room', invitation, 'open', r.claims_open, 'seats', (
    select jsonb_agg(jsonb_build_object('player',p.player,'seat',p.seat,'name',p.name,'claim',s.claim,'team',s.team) order by p.seat)
    from room_private.players p left join public.notes_seats s on s.room = p.room and s.player = p.player
    where p.room = invitation));
end $$;

-- 玩家。没登录也能看圆桌；座位和笔记只给持有这个身份的人。payload：
--   state：{ mark（手上笔记的 md5）, sit（用账号打开，自动对上小队座位）, again（自己退出或被释放后又要坐回去）}
--   claim：{ seat, name, layout }（看到的样子，对不上就不认）；save：{ memo }；leave：{ memo（还没保存的）}
create or replace function public.notes_room_guest(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.notes_rooms;
  mine public.notes_seats;
  spot room_private.players;
  own text;       -- 这个账号在小队里对应的玩家
  sitting boolean := action = 'state' and coalesce((payload->>'sit')::boolean,false);
  blocked text;   -- 小队成员没能自动入座的原因
  problem text;
  chosen int := (payload->>'seat')::int;
begin
  if u is null and action is distinct from 'state' then raise exception 'identity required'; end if;
  -- 先看笔记能不能存：让表上的约束来拦，报错里会带出整行。
  if action = 'save' and payload->>'memo' is null or length(payload->>'memo') > 10000 then
    raise exception 'invalid memo';
  end if;
  select * into r from public.notes_rooms n where n.code = invitation and n.expires > now();
  if not found then raise exception 'unavailable'; end if;
  if u is not null then
    select * into mine from public.notes_seats s where s.room = invitation and s.member = u;
    if auth.jwt()->>'is_anonymous' is distinct from 'true' and mine.seat is null then
      select 'player-'||q.round||'-'||q.pos into own from team_private.rounds g
        join room_private.round_seats q on q.round = g.id and q.member = u where g.room = invitation;
    end if;
  end if;

  sitting := sitting and own is not null;
  if action <> 'state' or sitting then
    -- 之后看到的都是说书人最后一次换座的结果，直到这次操作结束也不会再变。
    select * into r from public.notes_rooms n where n.code = invitation and n.expires > now() for no key update;
    if not found then raise exception 'unavailable'; end if;
    select * into mine from public.notes_seats s where s.room = invitation and s.member = u;
  end if;

  if action = 'state' then
    if sitting and mine.seat is null then
      select * into spot from room_private.players p where p.room = invitation and p.player = own;
      blocked := case
        when r.layout = 0 then 'waiting'
        when spot.player is null then 'gone'
        when exists(select from public.notes_seats s where s.room = invitation and s.player = own) then 'taken'
        when not r.claims_open then 'closed'
        when not coalesce((payload->>'again')::boolean,false)
          and exists(select from room_private.past p where p.room = invitation and p.member = u) then 'left' end;
      if blocked is null then
        insert into public.notes_seats(room, member, seat, player, team) values(invitation, u, spot.seat, own, true);
      end if;
    end if;
  elsif action = 'claim' then
    if r.layout > 0 then
      select * into spot from room_private.players p where p.room = invitation and p.seat = chosen
        and p.moved <= coalesce((payload->>'layout')::int,0) and p.name = coalesce(payload->>'name','');
      if not found then problem := 'changed'; end if;
    elsif not exists(select from jsonb_array_elements(r.board->'players') p
      where (p->>'seat')::int = chosen and coalesce(p->>'name','') = coalesce(payload->>'name','')) then
      problem := 'changed';
    end if;
    if problem is null and mine.seat is distinct from chosen then
      if not r.claims_open then problem := 'closed';
      elsif exists(select from public.notes_seats s where s.room = invitation and s.seat = chosen) then problem := 'taken';
      elsif mine.seat is null then
        insert into public.notes_seats(room, member, seat, player, team)
          values(invitation, u, chosen, spot.player, coalesce(spot.player = own,false));
      else
        -- 换到另一名玩家：笔记跟着人走，认领换新的，发给原来那名玩家的内容不能跟过来。
        update public.notes_seats s set seat = chosen, player = spot.player, claim = gen_random_uuid(),
          team = exists(select from team_private.rounds g join room_private.round_seats q on q.round = g.id
            and q.member = u where g.room = invitation and spot.player = 'player-'||q.round||'-'||q.pos)
          where s.room = invitation and s.member = u;
      end if;
    end if;
  elsif action = 'save' then
    update public.notes_seats s set memo = payload->>'memo' where s.room = invitation and s.member = u;
    if not found then problem := 'no seat'; end if;
  elsif action = 'leave' then
    if payload->>'memo' is not null then
      update public.notes_seats s set memo = payload->>'memo' where s.room = invitation and s.member = u;
    end if;
    perform room_private.end_claim(invitation, u, 'left');
  else
    raise exception 'invalid action';
  end if;

  return jsonb_strip_nulls(jsonb_build_object('error', problem,
    'team', case when blocked is not null then jsonb_build_object('status',blocked,'seat',spot.seat,'name',spot.name) end,
    'online', r.seen > now() - interval '35 seconds', 'open', r.claims_open, 'layout', r.layout,
    'mine', (select jsonb_build_object('claim',s.claim,'seat',s.seat,'team',s.team,'mark',md5(s.memo),
        'memo',case when md5(s.memo) is distinct from payload->>'mark' then s.memo end,
        'name',coalesce(p.name,(select b->>'name' from jsonb_array_elements(r.board->'players') b where (b->>'seat')::int = s.seat),''))
      from public.notes_seats s left join room_private.players p on p.room = s.room and p.player = s.player
      where s.room = invitation and s.member = u),
    'was', (select jsonb_build_object('reason',p.reason,'memo',p.memo) from room_private.past p
      where p.room = invitation and p.member = u)))
    || jsonb_build_object('board', r.board,
      'taken', coalesce((select jsonb_agg(s.seat) from public.notes_seats s where s.room = invitation),'[]'));
end $$;

-- 过期的房间每小时清一次，认领、笔记和名单一起删掉。以前只在有人下次建房时才删。
create or replace function public.purge_notes_rooms() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  purged integer;
begin
  delete from public.notes_rooms n where n.expires <= now();
  get diagnostics purged = row_count;
  return purged;
end $$;

revoke all on function room_private.remember_round(), room_private.end_claim(uuid,uuid,text),
  room_private.seating(jsonb), room_private.follow_names(uuid,jsonb,jsonb,boolean),
  room_private.set_players(uuid,jsonb,jsonb), room_private.seat_claimed(), room_private.board_published(),
  room_private.public_board(jsonb), public.purge_notes_rooms(),
  public.notes_room_host(text,uuid,jsonb), public.notes_room_guest(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.notes_room_host(text,uuid,jsonb) to authenticated;
grant execute on function public.notes_room_guest(text,uuid,jsonb) to anon, authenticated;

-- 需要 pg_cron 扩展：Supabase 上可用就自动启用并登记（同名任务会被覆盖，重跑不会重复登记）；没有 pg_cron 的库跳过
-- 这一步，可以在 SQL Editor 手动执行 select public.purge_notes_rooms();
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: run public.purge_notes_rooms() by hand';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.schedule('notes-rooms-purge-expired', '23 * * * *', 'select public.purge_notes_rooms()');
end $$;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

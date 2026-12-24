-- 多人房间：有变化时通知一声，页面早点去看一眼；临时局开局前的等候室；说书人可以让大家都看得到谁举了手。
--
-- 通知里没有内容，只说明「可以去查一次」，查得到什么照旧由 notes_room_* 按身份决定。规则只有一条：收到通知的人，本来自己
-- 去查，也会看到同一个变化。所以下面只问「谁的回答变了」，不问发生了什么；回答里看不到的（夜里才到的「停止提名」、已经离场的人、
-- 剧本里手机上不写的那些）一次也不响。三种频道，名字都是 room- 加 32 位十六进制，由房间、频道和一个随机值（room_private.line_key）
-- 算出来，看名字分不出是哪一种，也不能从邀请码或别的频道推出来：
--   房间：看得到这间房的人都有。只有圆桌、认领、开放认领、等候室、今天开没开放提名、一次举手的开始和结束会响
--   座位：只有这一次认领（notes_seats.claim）的手机有。发给他的内容、他自己的提名和手。换座位、退出、被释放、重新认领以后就是
--         另一个名字，原来的再也不响
--   说书人：只有说书人有。认领、手机收到或看过了、手机提名、举手
-- 发身份、夜间信息、提名、举手都是私密的，绝不能让房间频道响：谁都数得出「刚才有人动了」。
--
-- 通知只是锦上添花：发不出去、Supabase 没开 Realtime、整个关掉，原来的操作都照常，页面自己退回定时去看。
-- 一条语句就能全部关掉（页面不用刷新），把 true 换成 false 执行；再换回来就打开：
--   create or replace function room_private.push_on() returns boolean language sql stable set search_path = '' as 'select true';
--
-- 前四份的函数都不改。说书人用 notes_room_live；手机用 notes_room_visit，它就是 notes_room_play 多带几项。
-- 依赖 20261224000000_room_seats.sql、20261225000000_room_letters.sql、20261226000000_room_notes_tells.sql、
-- 20261227000000_room_votes.sql，可以重复执行。执行、确认和回滚见 docs/rooms.md「实时更新和等候室」。
begin;
-- 有人正在用房间时等不到表锁就整份放弃，什么也没改，稍后重跑即可。
set local lock_timeout = '5s';

do $$
declare
  lacks text[] := '{}';
begin
  if to_regprocedure('public.notes_room_guest(text,uuid,jsonb)') is null or to_regclass('room_private.players') is null then
    lacks := lacks || '20261224000000_room_seats.sql（座位）'::text;
  end if;
  if to_regprocedure('public.notes_room_phone(text,uuid,jsonb)') is null or to_regclass('room_private.letters') is null
    or to_regprocedure('room_private.take_turn(uuid,text,bigint)') is null then
    lacks := lacks || '20261225000000_room_letters.sql（手机发身份）'::text;
  end if;
  if to_regprocedure('public.notes_room_tell(text,uuid,jsonb)') is null or to_regclass('room_private.setups') is null then
    lacks := lacks || '20261226000000_room_notes_tells.sql（自己的对局和夜间信息）'::text;
  end if;
  if to_regprocedure('public.notes_room_play(text,uuid,jsonb)') is null or to_regclass('room_private.ballots') is null
    or to_regclass('room_private.hands') is null or to_regclass('room_private.calls') is null or to_regclass('room_private.floors') is null then
    lacks := lacks || '20261227000000_room_votes.sql（手机提名和举手）'::text;
  end if;
  if lacks <> '{}' then
    raise exception '请先按顺序执行 %，再执行这一份。这一次什么也没有改。', array_to_string(lacks, '、');
  end if;
end $$;

-- 改表之前先把两张表都锁好，顺序和运行中的函数一样：先房间、后座位。反过来的话，房间开着时会互相等死。
lock table public.notes_rooms, public.notes_seats in access exclusive mode;

alter table public.notes_rooms
  -- 临时局还在等人：手机上先不画圆桌。说书人点「开始对局」或圆桌进到第 1 天就结束，之后不会再回来。
  add column if not exists waiting boolean not null default false,
  -- 说书人打开以后，大家都看得到谁用手机举了手。默认只有说书人看得到。
  add column if not exists hands_open boolean not null default false;

-- 频道的名字由它算出来，全站一个。任何接口都不返回它；单独放一张没有人写的表，不放在房间那一行里：约束拦下一次写入时，报错里
-- 会带出整行。重复执行时不换，不然开着的页面要重新问一次频道的名字。
create table if not exists room_private.line_key(
  single boolean primary key default true check(single),
  secret uuid not null default gen_random_uuid()
);
alter table room_private.line_key enable row level security;
revoke all on room_private.line_key from public, anon, authenticated;
insert into room_private.line_key default values on conflict do nothing;

-- 总开关，见开头。关着时不发通知，也不把频道的名字给页面。
create or replace function room_private.push_on() returns boolean language sql stable set search_path = '' as 'select true';

create or replace function room_private.line(room uuid, name text) returns text
language sql stable set search_path = '' as $$
  select 'room-' || left(encode(sha256(convert_to(k.secret || ':' || line.room || ':' || line.name, 'UTF8')), 'hex'), 32) from room_private.line_key k;
$$;

-- 让这几个频道各响一次。同一个事务里同一个频道只响一次：发给十二个人，每个人也只收到自己的那一次。
create or replace function room_private.ring(room uuid, names text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  rung text := coalesce(current_setting('room_private.rung', true), '');
  topic text;
begin
  if not room_private.push_on() then return; end if;
  for topic in select room_private.line(ring.room, n) from unnest(names) n where n is not null loop
    continue when strpos(rung, topic) > 0;
    rung := rung || ' ' || topic;
    perform set_config('room_private.rung', rung, true);
    perform realtime.send('{}'::jsonb, 'changed', topic, false);
  end loop;
end $$;

-- 开没开放手机提名、几号提过被提过，照手机上看得到的写：没开放、已经不是那一天，是空的；已经离场的人不算。f 是 floors 的一行。
create or replace function room_private.floor_shown(board jsonb, f jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select case when (f->>'open')::boolean and room_private.is_today(board, (f->>'day')::int) then (
    select jsonb_agg(room_private.seats_of((f->>'room')::uuid, f->'marks'->k) order by k) from unnest('{by,of,travellers}'::text[]) k) end;
$$;

-- 哪张表的哪种变化，让谁知道。都是 AFTER 触发器，只看不写。home 找不到就谁也不响：已经结束的那次认领，它的频道再也不响。
create or replace function room_private.live_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  home uuid;      -- 哪间房
  own uuid;       -- 只告诉这一次认领
  names text[] := '{}';
  shown boolean;  -- 手机上看得到这次举手
begin
  if tg_table_name = 'notes_rooms' then
    -- 改了什么才算，见触发器的 when。整间删掉时说书人的另一个页面也要知道。
    perform room_private.ring(old.code, case tg_op when 'DELETE' then '{room,host}'::text[] else '{room}' end);
    return null;
  elsif tg_table_name = 'notes_seats' then
    -- 几号有人坐，本来就写在大家的回答里。
    if tg_op = 'UPDATE' and new.seat = old.seat and new.claim = old.claim then return null; end if;
    home := case tg_op when 'DELETE' then old.room else new.room end;
    names := '{room,host}';
  elsif tg_table_name = 'letters' then
    -- 不是说书人撤回的，是跟着认领一起删的（退出、换座位、被释放）：那次认领已经结束，它的频道不该再响。
    if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return null; end if;
    own := case tg_op when 'DELETE' then old.claim else new.claim end;
    select s.room into home from public.notes_seats s where s.claim = own;
    -- 每发一次换一个新的 id，那是给他的；其余只改「收到」「已看」，那是给说书人的。
    if tg_op = 'UPDATE' and new.id = old.id then own := null; names := '{host}'; end if;
  elsif tg_table_name = 'setups' then
    -- 等候室里写着剧本名；别的时候只有坐下的人主动去读。
    select n.code into home from public.notes_rooms n where n.code = new.room and n.waiting;
    names := '{room}';
  elsif tg_table_name = 'floors' then
    -- 入夜以后才到的「停止」，手机上早就没有了。
    select n.code into home from public.notes_rooms n where n.code = new.room
      and room_private.floor_shown(n.board, to_jsonb(old)) is distinct from room_private.floor_shown(n.board, to_jsonb(new));
    names := '{room}';
  elsif tg_table_name = 'ballots' then
    -- 入夜以后才到的「取消」，顺带取消的昨天那次，被提名的人已经离场的，也一样。
    select n.code into home from public.notes_rooms n join room_private.players p on p.room = n.code and p.player = new.target
      where n.code = new.room and room_private.is_today(n.board, new.day);
    names := '{room}';
  elsif tg_table_name = 'calls' then
    -- 两边都只看得到今天的、还坐着的人提的。说书人只看得到等着他答复的，手机只看得到自己最近的那一条。
    select n.code into home from public.notes_rooms n
      join public.notes_seats s on s.room = n.code and s.claim = new.claim and s.player = new.player
      join room_private.players p on p.room = n.code and p.player = new.target
      where n.code = new.room and room_private.is_today(n.board, new.day);
    if 'pending' in (old.state, new.state) then names := '{host}'; end if;
    if not exists(select from room_private.calls c join room_private.players p on p.room = c.room and p.player = c.target
        where c.room = new.room and c.claim = new.claim and c.player = new.player and c.day = new.day and c.made > new.made) then own := new.claim; end if;
  elsif tg_table_name = 'hands' then
    select b.room, exists(select from room_private.players p where p.room = b.room and p.player = b.target) into home, shown
      from room_private.ballots b where b.id = new.ballot;
    names := '{host}';
    -- 手机第一次看到这次举手时就有一行，说书人靠它知道「收到了」。举没举变了，才也告诉他自己的另一台设备。
    if tg_op = 'UPDATE' and shown then
      own := new.claim;
      if exists(select from public.notes_rooms n where n.code = home and n.hands_open) then names := '{host,room}'; end if;
    end if;
  end if;
  if own is not null then names := names || own::text; end if;
  -- 整间房删掉时跟着删的，没有人在看了。
  if exists(select from public.notes_rooms n where n.code = home) then perform room_private.ring(home, names); end if;
  return null;
exception when others then
  -- 通知发不出去，不能让认领、发身份、举手也跟着失败。
  raise warning 'room notification unavailable (%)', sqlstate;
  return null;
end $$;

-- 说书人的心跳（seen、beats）、保存私人笔记、换到别的页面同步，都不算变化。离线过又回来的那一次算：手机上写着「说书人暂时离线」。
-- 开、关「大家都看得到谁举了手」也不算：只有没在举手时能改，要到下一次举手，大家才看得出是哪一种。
drop trigger if exists live_changed on public.notes_rooms;
create trigger live_changed after update on public.notes_rooms for each row when (
  old.board is distinct from new.board or old.claims_open <> new.claims_open or old.layout <> new.layout
  or old.waiting <> new.waiting or (old.seen <= now() - interval '35 seconds' and new.seen > old.seen))
  execute function room_private.live_changed();
drop trigger if exists live_gone on public.notes_rooms;
create trigger live_gone after delete on public.notes_rooms for each row when (old.expires > now()) execute function room_private.live_changed();
drop trigger if exists live_changed on public.notes_seats;
create trigger live_changed after insert or delete or update of seat, claim on public.notes_seats
  for each row execute function room_private.live_changed();
drop trigger if exists live_changed on room_private.letters;
create trigger live_changed after insert or update or delete on room_private.letters
  for each row execute function room_private.live_changed();
drop trigger if exists live_added on room_private.setups;
create trigger live_added after insert on room_private.setups for each row
  when (coalesce(new.content#>>'{script,mode}', new.content#>>'{script,name}') is not null) execute function room_private.live_changed();
drop trigger if exists live_changed on room_private.setups;
create trigger live_changed after update on room_private.setups for each row
  when (old.content#>>'{script,mode}' is distinct from new.content#>>'{script,mode}'
    or old.content#>>'{script,name}' is distinct from new.content#>>'{script,name}') execute function room_private.live_changed();
drop trigger if exists live_changed on room_private.floors;
create trigger live_changed after insert or update on room_private.floors
  for each row execute function room_private.live_changed();
drop trigger if exists live_changed on room_private.ballots;
create trigger live_changed after insert or update of state on room_private.ballots
  for each row execute function room_private.live_changed();
drop trigger if exists live_changed on room_private.calls;
create trigger live_changed after insert or update of state on room_private.calls
  for each row execute function room_private.live_changed();
drop trigger if exists live_added on room_private.hands;
create trigger live_added after insert on room_private.hands for each row execute function room_private.live_changed();
drop trigger if exists live_changed on room_private.hands;
create trigger live_changed after update on room_private.hands for each row
  when (old.up <> new.up) execute function room_private.live_changed();

-- 等候室只在第 1 夜有：说书人忘了点「开始对局」，圆桌一到第 1 天就结束，撤销回夜里也不再回来。谁写的圆桌都一样，旧页面也算。
-- 名字要排在 board_published 后面（同一时机的触发器按名字先后执行）：它可能把旧页面发来的圆桌换回原来的。
create or replace function room_private.is_first_night(board jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(not (board->>'day')::boolean and (board->>'number')::int = 1, false);
$$;
create or replace function room_private.live_started() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not room_private.is_first_night(new.board) then new.waiting := false; end if;
  return new;
end $$;
drop trigger if exists live_started on public.notes_rooms;
create trigger live_started before update of board on public.notes_rooms
  for each row when (old.waiting) execute function room_private.live_started();

-- 说书人。payload：
--   look：不用带，只看
--   wait：{ page（正在同步的页面）, turn, on }，开着等候室，或者开始对局
--   hands：{ page, turn, on }，大家看不看得到谁举了手
-- turn 的用法和 notes_room_send 一样，按 'live' 单独记。同步已经换到别的页面返回 { superseded: true }，晚到的旧请求返回
-- { stale: true }，两种都什么也没写。其余返回现在的样子：{ line（说书人的频道，关掉时没有）, waiting, hands }。
-- 没做成时多一项 refused：started（已经过了第 1 夜，没有等候室了）、voting（正在举手：已经举了的不能中途让人看见）。
create or replace function public.notes_room_live(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.notes_rooms;
  wanted boolean := (payload->>'on')::boolean;
  refused text;
begin
  if u is null or auth.jwt()->>'is_anonymous' = 'true' then raise exception 'account required'; end if;
  if action = 'look' then
    select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now();
    if not found then raise exception 'unavailable'; end if;
  else
    -- 和开始举手、手机举手一样先锁住房间：之后看到的有没有在举手，直到做完都不会变。
    select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now() for no key update;
    if not found then raise exception 'unavailable'; end if;
    if action is null or action not in ('wait','hands') or wanted is null then raise exception 'invalid action'; end if;
    if r.page is null or r.page is distinct from payload->>'page' then return '{"superseded":true}'; end if;
    if not room_private.take_turn(invitation, 'live', (payload->'turn')::bigint) then return '{"stale":true}'; end if;
    if action = 'wait' then
      if wanted and not room_private.is_first_night(r.board) then refused := 'started';
      elsif r.waiting <> wanted then
        update public.notes_rooms n set waiting = wanted where n.code = invitation returning * into r;
      end if;
    elsif r.hands_open <> wanted then
      if exists(select from room_private.ballots b where b.room = invitation and b.state in ('open','locked')) then refused := 'voting';
      else
        update public.notes_rooms n set hands_open = wanted where n.code = invitation returning * into r;
      end if;
    end if;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('refused', refused, 'waiting', r.waiting, 'hands', r.hands_open,
    'line', case when room_private.push_on() then room_private.line(r.code, 'host') end));
end $$;

-- 玩家。和 notes_room_play 一样用，回答里多几项：
--   lines：要听的频道，房间的和自己这次认领的。整个关掉时是空的
--   lobby：还在等候室时才有，{ mode, name } 是剧本
--   hands：说书人打开了「大家都看得到」、又正在举手时才有，举着手的几号。没打开时没有这一项，里面也就没有别人的手
create or replace function public.notes_room_visit(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.notes_room_play(action, invitation, payload);
  own text := result#>>'{mine,claim}';
  voting uuid := (result#>>'{floor,ballot,id}')::uuid; -- 回答里写着的那一次举手
begin
  return result || coalesce((
    select jsonb_build_object('lines', case when room_private.push_on() then jsonb_build_array(room_private.line(n.code, 'room'))
          || case when own is null then '[]' else jsonb_build_array(room_private.line(n.code, own)) end else '[]' end)
      || case when n.waiting and room_private.is_first_night(n.board) then jsonb_build_object('lobby', coalesce(
          (select jsonb_strip_nulls(jsonb_build_object('mode', s.content#>'{script,mode}', 'name', s.content#>'{script,name}'))
            from room_private.setups s where s.room = n.code), '{}')) else '{}' end
      || coalesce((select jsonb_build_object('hands', coalesce(case when b.result is null
            then (select jsonb_agg(s.seat order by s.seat) from room_private.hands h
              join public.notes_seats s on s.room = b.room and s.claim = h.claim and s.player = h.player where h.ballot = b.id and h.up)
            -- 锁定以后就是锁定那一刻的，和说书人核对的同一份。
            else (select jsonb_agg(p.seat order by p.seat) from jsonb_array_elements(b.result) e
              join room_private.players p on p.room = b.room and p.player = e->>'player' where (e->>'up')::boolean) end, '[]'))
          from room_private.ballots b where n.hands_open and b.id = voting), '{}')
    from public.notes_rooms n where n.code = invitation), '{}');
end $$;

revoke all on function room_private.push_on(), room_private.line(uuid,text), room_private.ring(uuid,text[]), room_private.floor_shown(jsonb,jsonb),
  room_private.live_changed(),
  room_private.is_first_night(jsonb), room_private.live_started(), public.notes_room_live(text,uuid,jsonb),
  public.notes_room_visit(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.notes_room_live(text,uuid,jsonb) to authenticated;
grant execute on function public.notes_room_visit(text,uuid,jsonb) to anon, authenticated;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

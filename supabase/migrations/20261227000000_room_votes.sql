-- 多人房间：玩家用手机提名、举手，说书人确认以后才由他的页面写进对局。
--
-- 服务器不判断规则，只保证：是本人、是现在这次认领、是今天、还开着、没锁定、没记两次。能不能提名、票算不算数都由说书人决定。
-- 提名和手都绑在「这一次认领」（notes_seats.claim）和当时的玩家上：读的时候和现在的座位对，对不上的不算。所以说书人换座时
-- 跟着人走，玩家换座、退出、被释放、别人重新坐下，都不会算到别人头上。
-- 手机看不到别人的提名、别人的手、已经举了几人，也看不到任何会因此变化的数字。
-- 说书人用 notes_room_floor；手机用 notes_room_play，它就是 notes_room_phone 多带一项 floor。
-- 已有的函数只改 room_private.public_board 一处：圆桌多留一项 today，没有这一项时结果和原来一字不差。
-- 依赖 20261224000000_room_seats.sql、20261225000000_room_letters.sql、20261226000000_room_notes_tells.sql，可以重复执行。
-- 执行、确认和回滚见 docs/rooms.md「手机提名和举手」。
begin;
-- 有人正在用房间时等不到表锁就整份放弃，什么也没改，稍后重跑即可。
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.notes_room_guest(text,uuid,jsonb)') is null or to_regclass('room_private.players') is null then
    raise exception '请先执行 20261224000000_room_seats.sql（座位）、20261225000000_room_letters.sql（手机发身份）和 20261226000000_room_notes_tells.sql（自己的对局和夜间信息），再执行这一份。这一次什么也没有改。';
  end if;
  if to_regprocedure('public.notes_room_phone(text,uuid,jsonb)') is null or to_regprocedure('room_private.take_turn(uuid,text,bigint)') is null then
    raise exception '请先执行 20261225000000_room_letters.sql（手机发身份）和 20261226000000_room_notes_tells.sql（自己的对局和夜间信息），再执行这一份。这一次什么也没有改。';
  end if;
  if to_regprocedure('public.notes_room_tell(text,uuid,jsonb)') is null then
    raise exception '请先执行 20261226000000_room_notes_tells.sql（自己的对局和夜间信息），再执行这一份。这一次什么也没有改。';
  end if;
end $$;

-- 改表之前先把两张表都锁好，顺序和运行中的函数一样：先房间、后座位。反过来的话，房间开着时会互相等死。
lock table public.notes_rooms, public.notes_seats in access exclusive mode;

-- 今天开没开放手机提名。只放大家都看得到的：手机提名、说书人答复时不能碰这张表，也不能改 notes_rooms，
-- 以后按这两张表的变化通知所有手机，谁都数得出「刚才有人动了」。
create table if not exists room_private.floors(
  room uuid primary key references public.notes_rooms(code) on delete cascade,
  day int not null check(day between 1 and 99),
  open boolean not null,
  marks jsonb not null -- { by: 今天提过名的, of: 今天被提名过的, travellers: 旅行者 }，都是玩家标识
);

-- 手机发来的提名，等说书人答复。
create table if not exists room_private.calls(
  id uuid primary key, -- 手机自己取的：没等到回答再发一次，还是这一条
  room uuid not null references public.notes_rooms(code) on delete cascade,
  day int not null,
  claim uuid not null,
  player text not null,
  target text not null,
  state text not null default 'pending' check(state in ('pending','taken','declined','withdrawn')),
  made timestamptz not null default now()
);
create unique index if not exists calls_pending on room_private.calls(room, claim) where state = 'pending';
create index if not exists calls_room on room_private.calls(room, player);

-- 一次举手。开始、锁定、取消、记入都只改这一行的 state，这些是大家都看得到的。
create table if not exists room_private.ballots(
  id uuid primary key, -- 说书人的页面自己取的
  room uuid not null references public.notes_rooms(code) on delete cascade,
  day int not null check(day between 1 and 99),
  nomination text not null check(length(nomination) between 1 and 100), -- 说书人那一局里是哪一条提名，不给手机
  caller text,
  target text not null,
  exile boolean not null,
  state text not null default 'open' check(state in ('open','locked','done','cancelled')),
  result jsonb, -- 锁定那一刻的手：[{ player, up, fresh }]，之后再问多少次都是这一份
  opened timestamptz not null default now()
);
create unique index if not exists ballots_running on room_private.ballots(room) where state in ('open','locked');

-- 每次认领在一次举手里只有一行。手机第一次看到这次举手时就有了，说书人靠它知道「他的手机收到了」。
create table if not exists room_private.hands(
  ballot uuid not null references room_private.ballots on delete cascade,
  claim uuid not null,
  player text not null,
  up boolean not null default false,
  version int not null default 0, -- 改一次加一。手机要说出自己看到的是第几版，晚到的旧请求就改不动
  at timestamptz not null default now(),
  primary key(ballot, claim)
);

alter table room_private.floors enable row level security;
alter table room_private.calls enable row level security;
alter table room_private.ballots enable row level security;
alter table room_private.hands enable row level security;
revoke all on room_private.floors, room_private.calls, room_private.ballots, room_private.hands from public, anon, authenticated;

-- 只留公共屏幕用的字段，和 20261224000000_room_seats.sql 里的一样，只多一项 today：圆桌上写着死亡，但是当天才处决或流放的，
-- 这一天还照活人提名和投票。大家都看着他上的处决台。只有这样的人才带这一项。先重跑那一份的话，这一份也要再跑一次。
create or replace function room_private.public_board(snapshot jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('day',(snapshot->>'day')::boolean,'number',(snapshot->>'number')::int,
    'highest',(snapshot->>'highest')::int,'threshold',(snapshot->>'threshold')::int,
    'end',(snapshot->>'end')::bigint,'left',(snapshot->>'left')::bigint,
    'nomination',case when snapshot->'nomination'->>'to' is not null then
      jsonb_build_object('from',(snapshot#>>'{nomination,from}')::int,'to',(snapshot#>>'{nomination,to}')::int,
        'votes',(snapshot#>>'{nomination,votes}')::int) end,
    'players',(select jsonb_agg(jsonb_build_object('seat',(p->>'seat')::int,'name',left(p->>'name',80),
      'dead',(p->>'dead')::boolean,'vote',(p->>'vote')::boolean)
      || case when (p->>'today')::boolean then '{"today":true}'::jsonb else '{}' end) from jsonb_array_elements(snapshot->'players') p));
$$;

-- 圆桌上现在是不是这一天的白天。入夜以后就算「停止」没发到，手机的提名和手也收不进来。
create or replace function room_private.is_today(board jsonb, day int) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce((board->>'day')::boolean and (board->>'number')::int = day, false);
$$;

-- 玩家标识：不重复，限制个数和长度，别的一律丢掉。
create or replace function room_private.player_ids(ids jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(t.id order by t.id), '[]') from (
    select distinct e.id from jsonb_array_elements_text(case when jsonb_typeof(ids) = 'array' then ids else '[]' end) e(id)
      where length(e.id) between 1 and 100 order by e.id limit 40) t;
$$;

-- 这些玩家现在坐在几号。
create or replace function room_private.seats_of(room uuid, ids jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(p.seat order by p.seat), '[]') from room_private.players p where p.room = seats_of.room and ids ? p.player;
$$;

-- 说书人。payload：
--   list：不用带，只看
--   下面的都要带 { page（正在同步的页面）, turn }：
--   open：{ day, marks: { by, of, travellers } }，开放手机提名；开着时再发一次就是更新 marks。close：停止
--   answer：{ id, ok }：手机提名记进对局了，或者不采用
--   ballot：{ id, day, nomination, caller, target, exile }，开始举手；lock / cancel / finish：{ id }
-- turn 的用法和 notes_room_send 一样，按 'votes' 单独记。同步已经换到别的页面返回 { superseded: true }，晚到的旧请求返回
-- { stale: true }，两种都什么也没写。其余都返回现在的样子：
--   { day, open, calls: [{ id, player, target }], ballot: { id, day, nomination, target, exile, state, hands: [{ player, up, fresh }] } }
-- 没做成时多一项 refused：gone（没有这一条了，或已经结束）、night（圆桌上现在不是这一天的白天）、busy（还有一次没结束）、changed（对不上是谁）、many（太多了）。
-- answer 多一项 was：答复之前是什么样子。
create or replace function public.notes_room_floor(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.notes_rooms;
  mark uuid := (payload->>'id')::uuid;
  today int := (payload->>'day')::int;
  sent jsonb;
  was text;
  refused text;
begin
  if u is null or auth.jwt()->>'is_anonymous' = 'true' then raise exception 'account required'; end if;
  if action = 'list' then
    select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now();
    if not found then raise exception 'unavailable'; end if;
  else
    -- 和换座、释放、认领、手机举手一样先锁住房间：之后看到的认领和手，直到做完都不会变。
    select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now() for no key update;
    if not found then raise exception 'unavailable'; end if;
    if action is null or action not in ('open','close','answer','ballot','lock','cancel','finish') then raise exception 'invalid action'; end if;
    if r.page is null or r.page is distinct from payload->>'page' then return '{"superseded":true}'; end if;
    if not room_private.take_turn(invitation, 'votes', (payload->'turn')::bigint) then return '{"stale":true}'; end if;
    if action in ('answer','ballot','lock','cancel','finish') and mark is null then raise exception 'invalid id'; end if;
  end if;

  if action = 'open' then
    sent := jsonb_build_object('by', room_private.player_ids(payload#>'{marks,by}'), 'of', room_private.player_ids(payload#>'{marks,of}'),
      'travellers', room_private.player_ids(payload#>'{marks,travellers}'));
    if not room_private.is_today(r.board, today) then refused := 'night';
    else
      insert into room_private.floors as f values (invitation, today, true, sent)
        on conflict(room) do update set day = excluded.day, open = true, marks = excluded.marks
          where (f.day, f.open, f.marks) is distinct from (excluded.day, true, excluded.marks);
    end if;
  elsif action = 'close' then
    update room_private.floors f set open = false where f.room = invitation and f.open;
  elsif action = 'answer' then
    select c.state into was from room_private.calls c where c.id = mark and c.room = invitation;
    if not found then refused := 'gone';
    elsif (payload->>'ok')::boolean then
      -- 说书人记进对局的时候他刚好收回：以对局为准，was 让说书人知道。
      update room_private.calls c set state = 'taken' where c.id = mark and c.state in ('pending','withdrawn');
    else
      update room_private.calls c set state = 'declined' where c.id = mark and c.state = 'pending';
    end if;
  elsif action = 'ballot' then
    if coalesce(length(payload->>'nomination'),0) not between 1 and 100 then raise exception 'invalid nomination'; end if;
    -- 昨天没收尾的那次不能挡住今天的。
    update room_private.ballots b set state = 'cancelled', result = null
      where b.room = invitation and b.state in ('open','locked') and b.day <> today;
    if exists(select from room_private.ballots b where b.id = mark) then
      -- 没等到回答又发了一次。已经结束的（别的页面接手后取消了）不会再开始，要说出来。
      if not exists(select from room_private.ballots b where b.id = mark and b.room = invitation and b.state in ('open','locked')) then refused := 'gone'; end if;
    elsif not room_private.is_today(r.board, today) then refused := 'night';
    elsif not exists(select from room_private.players p where p.room = invitation and p.player = payload->>'target') then refused := 'changed';
    elsif exists(select from room_private.ballots b where b.room = invitation and b.state in ('open','locked')) then refused := 'busy';
    elsif (select count(*) from room_private.ballots b where b.room = invitation) >= 300 then refused := 'many';
    else
      insert into room_private.ballots(id, room, day, nomination, caller, target, exile) values (mark, invitation, today,
        payload->>'nomination', left(payload->>'caller',100), payload->>'target', coalesce((payload->>'exile')::boolean,false));
    end if;
  elsif action = 'lock' then
    -- 只算现在还坐着的人自己举的。换过座位、退出、被释放的那次认领对不上，不算。
    update room_private.ballots b set state = 'locked', result = coalesce((
        select jsonb_agg(jsonb_build_object('player', h.player, 'up', h.up, 'fresh', h.version > 0 and h.at > now() - interval '3 seconds') order by s.seat)
        from room_private.hands h join public.notes_seats s on s.room = b.room and s.claim = h.claim and s.player = h.player
        where h.ballot = b.id), '[]')
      where b.id = mark and b.room = invitation and b.state = 'open';
    if not exists(select from room_private.ballots b where b.id = mark and b.room = invitation and b.state = 'locked') then refused := 'gone'; end if;
  elsif action in ('cancel','finish') then
    update room_private.ballots b set state = case action when 'finish' then 'done' else 'cancelled' end, result = null
      where b.id = mark and b.room = invitation and b.state in ('open','locked');
    if not found and not exists(select from room_private.ballots b where b.id = mark and b.room = invitation) then refused := 'gone'; end if;
  end if;
  if action in ('ballot','cancel','finish') then
    -- 结束了的不留着谁举过手：要留的说书人已经记进对局了。
    delete from room_private.hands h using room_private.ballots b where b.room = invitation and h.ballot = b.id and b.state in ('done','cancelled');
  end if;

  return jsonb_strip_nulls(jsonb_build_object('refused', refused, 'was', was)) || (
    select jsonb_build_object('day', f.day, 'open', coalesce(f.open and room_private.is_today(r.board, f.day), false),
      'calls', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'player', c.player, 'target', c.target) order by c.made, c.id)
        from room_private.calls c join public.notes_seats s on s.room = c.room and s.claim = c.claim and s.player = c.player
          join room_private.players p on p.room = c.room and p.player = c.target
        where c.room = invitation and c.state = 'pending' and room_private.is_today(r.board, c.day)), '[]'),
      'ballot', (select jsonb_build_object('id', b.id, 'day', b.day, 'nomination', b.nomination, 'target', b.target, 'exile', b.exile, 'state', b.state,
          'hands', coalesce(b.result, (select jsonb_agg(jsonb_build_object('player', h.player, 'up', h.up) order by s.seat)
            from room_private.hands h join public.notes_seats s on s.room = b.room and s.claim = h.claim and s.player = h.player
            where h.ballot = b.id), '[]'))
        from room_private.ballots b where b.room = invitation and b.state in ('open','locked')))
    from (select) one left join room_private.floors f on f.room = invitation);
end $$;

-- 玩家。和 notes_room_phone 一样用，回答里多一项 floor：
--   { open, marks: { by, of, travellers }（几号，开放时才有）, ballot: { id, from, to, exile, state }（正在举手或刚锁定） }
-- 坐下的人另有自己的：call { id, to, state }，和 ballot 里的 up、version。别人提名、收回、举手、放下，说书人答复别人，这一项一个字也不变。
-- 另加三个动作，都要带 claim（手机上看到的 mine.claim）：和现在的认领不一样，就是换座位、重新坐下之前发的，晚到了，不认。
--   nominate：{ id, day, seat, name, layout }，看到的样子，对不上就不提
--   withdraw：{ id }
--   hand：{ ballot, up, version }，version 是手机上看到的那一版
-- 没做成时 floor 里多一项 refused：seat（没有座位了，或已经不是发的时候那次认领）、closed（没开放，或已经不是这一天）、changed（座位刚调整过）、pending（上一次还在等）、
-- many（今天提得太多）、late（已经锁定、结束，或说书人已经答复）、stale（另一个页面刚改过，或晚到的旧请求）。
create or replace function public.notes_room_play(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  most constant int := 20; -- 每次认领每天最多提名几次
  u uuid := auth.uid();
  acts boolean := coalesce(action in ('nominate','withdraw','hand'), false);
  r public.notes_rooms;
  me public.notes_seats;
  b room_private.ballots;
  h room_private.hands;
  spot room_private.players;
  mark uuid := (payload->>'id')::uuid;
  raised boolean := coalesce((payload->>'up')::boolean, false);
  seen int := (payload->>'version')::int;
  refused text;
  result jsonb;
begin
  if acts and u is null then raise exception 'identity required'; end if;
  -- 要写的都在这一段，而且先锁住房间、再看座位：和说书人锁定、换座、释放排好先后，也不会互相等死。平时的刷新不进来，
  -- 只有第一次看到一次举手时要记一笔「收到了」。
  -- 最先用到的表都是房间，再是座位，和迁移、回滚的锁一个顺序。
  if acts or (u is not null and exists(select from public.notes_rooms n
      join public.notes_seats s on s.room = n.code and s.member = u and s.player is not null
      join room_private.ballots q on q.room = n.code
    where n.code = invitation and q.state = 'open' and room_private.is_today(n.board, q.day)
      and not exists(select from room_private.hands w where w.ballot = q.id and w.claim = s.claim))) then
    select * into r from public.notes_rooms n where n.code = invitation and n.expires > now() for no key update;
    if not found then raise exception 'unavailable'; end if;
    select * into me from public.notes_seats s where s.room = invitation and s.member = u and s.player is not null;
    if acts and me.claim is distinct from (payload->>'claim')::uuid then
      me := null; -- 发的时候坐在别的座位上，晚到了：不能算到现在的座位上
    end if;
    if me.claim is not null then
      select * into b from room_private.ballots q where q.room = invitation and q.state = 'open' and room_private.is_today(r.board, q.day);
      if b.id is not null then
        -- 同一名玩家以前的认领留下的，已经不算数了。
        delete from room_private.hands w where w.ballot = b.id and w.player = me.player and w.claim <> me.claim;
        insert into room_private.hands(ballot, claim, player) values (b.id, me.claim, me.player) on conflict do nothing;
        select * into h from room_private.hands w where w.ballot = b.id and w.claim = me.claim;
      end if;
    elsif acts then
      refused := 'seat';
    end if;
  end if;

  if refused is not null then
    null;
  elsif action = 'nominate' then
    if mark is null then raise exception 'invalid id'; end if;
    update room_private.calls c set state = 'withdrawn' where c.room = invitation and c.claim = me.claim and c.state = 'pending'
      and not room_private.is_today(r.board, c.day);
    delete from room_private.calls c where c.room = invitation and c.player = me.player and c.claim <> me.claim and c.state <> 'taken';
    if exists(select from room_private.calls c where c.id = mark) then
      -- 没等到回答又发了一次：已经收到了。
      if not exists(select from room_private.calls c where c.id = mark and c.claim = me.claim) then refused := 'changed'; end if;
    elsif not exists(select from room_private.floors f where f.room = invitation and f.open and f.day = (payload->>'day')::int
      and room_private.is_today(r.board, f.day)) then refused := 'closed';
    elsif exists(select from room_private.calls c where c.room = invitation and c.claim = me.claim and c.state = 'pending') then refused := 'pending';
    elsif (select count(*) from room_private.calls c where c.room = invitation and c.claim = me.claim and c.day = (payload->>'day')::int) >= most then
      refused := 'many';
    else
      select * into spot from room_private.players p where p.room = invitation and p.seat = (payload->>'seat')::int
        and p.moved <= coalesce((payload->>'layout')::int,0) and p.name = coalesce(payload->>'name','');
      if spot.player is null then refused := 'changed';
      else
        insert into room_private.calls(id, room, day, claim, player, target)
          values (mark, invitation, (payload->>'day')::int, me.claim, me.player, spot.player);
      end if;
    end if;
  elsif action = 'withdraw' then
    update room_private.calls c set state = 'withdrawn' where c.id = mark and c.room = invitation and c.claim = me.claim and c.state = 'pending';
    -- 没等到回答又按了一次：已经收回了。
    if not found and not exists(select from room_private.calls c where c.id = mark and c.room = invitation and c.claim = me.claim and c.state = 'withdrawn') then
      refused := 'late';
    end if;
  elsif action = 'hand' then
    if b.id is null or b.id is distinct from (payload->>'ballot')::uuid then refused := 'late';
    elsif h.version = seen then
      -- 和现在一样也要升一版：他按了举手又放下，先到的可能是「放下」，路上那次「举手」再到时就对不上了。
      update room_private.hands w set up = raised, version = w.version + 1, at = case when w.up = raised then w.at else now() end
        where w.ballot = b.id and w.claim = me.claim;
    elsif h.version is distinct from seen + 1 or h.up <> raised then refused := 'stale'; -- 相等的是同一次又发了一遍
    end if;
  end if;

  result := public.notes_room_phone(case when acts then 'state' else action end, invitation, payload);
  select * into me from public.notes_seats s where s.room = invitation and s.claim = (result#>>'{mine,claim}')::uuid;
  return result || jsonb_build_object('floor', (
    select jsonb_strip_nulls(jsonb_build_object('refused', refused, 'open', t.open,
      'marks', case when t.open then jsonb_build_object('by', room_private.seats_of(n.code, f.marks->'by'), 'of', room_private.seats_of(n.code, f.marks->'of'),
        'travellers', room_private.seats_of(n.code, f.marks->'travellers')) end,
      'call', (select jsonb_build_object('id', c.id, 'to', p.seat, 'state', c.state)
        from room_private.calls c join room_private.players p on p.room = c.room and p.player = c.target
        where c.room = n.code and c.claim = me.claim and c.player = me.player and room_private.is_today(n.board, c.day)
        order by c.made desc, c.id limit 1),
      'ballot', (select jsonb_build_object('id', q.id, 'to', p.seat, 'exile', q.exile, 'state', q.state,
          'from', (select w.seat from room_private.players w where w.room = q.room and w.player = q.caller))
          || case when me.player is null then '{}' else jsonb_build_object('up', coalesce(w.up,false), 'version', coalesce(w.version,0)) end
        from room_private.ballots q join room_private.players p on p.room = q.room and p.player = q.target
          left join room_private.hands w on w.ballot = q.id and w.claim = me.claim and w.player = me.player
        where q.room = n.code and q.state in ('open','locked') and room_private.is_today(n.board, q.day))))
    from public.notes_rooms n left join room_private.floors f on f.room = n.code
      cross join lateral (select coalesce(f.open and room_private.is_today(n.board, f.day), false) open) t
    where n.code = invitation));
end $$;

revoke all on function room_private.is_today(jsonb,int), room_private.player_ids(jsonb), room_private.seats_of(uuid,jsonb),
  public.notes_room_floor(text,uuid,jsonb), public.notes_room_play(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.notes_room_floor(text,uuid,jsonb) to authenticated;
grant execute on function public.notes_room_play(text,uuid,jsonb) to anon, authenticated;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

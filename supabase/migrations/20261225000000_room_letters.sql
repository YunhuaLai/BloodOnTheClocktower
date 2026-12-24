-- 多人房间：说书人把身份发到已认领座位的手机上。云端只存发给每个人的那一条，不存整本魔典。
--
-- 内容绑在「这一次认领」（notes_seats.claim）上，不绑座位号：说书人换座时跟着人走；玩家退出、换座、被释放、
-- 离场，以及房间关闭、过期时，跟着那次认领一起删掉，不会到下一个人手上。
-- 旧接口 notes_room 和 room_seats 的 notes_room_host / notes_room_guest 都不改：说书人用 notes_room_send 发，
-- 手机用 notes_room_phone 看（它就是 notes_room_guest，多带上发给自己的内容）。
-- 依赖 20261224000000_room_seats.sql，可以重复执行。执行、确认和回滚见 docs/rooms.md「手机发身份」。
begin;
-- 有人正在用房间时等不到表锁就整份放弃，什么也没改，稍后重跑即可。
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.notes_room_guest(text,uuid,jsonb)') is null or to_regclass('room_private.players') is null then
    raise exception '请先执行 20261224000000_room_seats.sql（座位），再执行这一份。这一次什么也没有改。';
  end if;
end $$;

-- 改表之前先把两张表都锁好，顺序和运行中的函数一样：先房间、后座位。反过来的话，房间开着时会互相等死。
lock table public.notes_rooms, public.notes_seats in access exclusive mode;

-- 认领的时候，服务器知不知道这台手机看到的是哪位玩家。没更新的旧手机只说几号，它的画面可能是换座之前的；旧的说书人页面
-- 不带玩家标识，那时的认领是后来按名字对上的。这两种发身份之前都要请说书人当面核对。这份迁移执行之前就有的认领说不准，
-- 也要核对；小队成员是用账号对上的，不用。
alter table public.notes_seats add column if not exists sure boolean not null default false;
update public.notes_seats s set sure = true where s.team and not s.sure;

create table if not exists room_private.letters(
  -- 每发一次换一个新的，手机靠它知道有更新，「已看」也不会记到后来那一份上。
  id uuid primary key default gen_random_uuid(),
  claim uuid not null references public.notes_seats(claim) on delete cascade,
  -- 现在只有身份（role）。一次认领可以有多条：别的内容用别的 kind，同一种有几条时用 slot 分开。
  kind text not null,
  slot text not null default '',
  content jsonb not null,
  again boolean not null default false, -- 手机收到过一份以后又改发的
  sent timestamptz not null default now(),
  got timestamptz,                      -- 手机收到了
  seen timestamptz,                     -- 玩家第一次真正看到
  unique(claim, kind, slot)
);
alter table room_private.letters enable row level security;
revoke all on room_private.letters from public, anon, authenticated;

-- 说书人每次发送、撤回都带一个越来越大的序号，和同步圆桌的 turn 是同一个计数。在路上耽搁了的旧请求晚到时，不能盖掉后来
-- 发的，也不能让撤回了的又出现。这里记着每个房间最近生效的那一次；kind 是空的那一行，是换到现在这个页面同步时的序号。
create table if not exists room_private.sendings(
  room uuid not null references public.notes_rooms(code) on delete cascade,
  kind text not null,
  turn bigint not null,
  primary key(room, kind)
);
alter table room_private.sendings enable row level security;
revoke all on room_private.sendings from public, anon, authenticated;

-- 每个页面各数各的，换了页面就从头记。换走又换回来时，换走之前的旧请求也不能再生效。
create or replace function room_private.page_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from room_private.sendings d where d.room = new.code;
  insert into room_private.sendings values (new.code, '', new.turn);
  return null;
end $$;
drop trigger if exists page_changed on public.notes_rooms;
create trigger page_changed after update of page on public.notes_rooms
  for each row when (new.page is distinct from old.page) execute function room_private.page_changed();

-- 这一次比同一种内容上一次的新：记下来，返回 true。返回 false 就什么也不能写。
-- 调用前要锁住 notes_rooms 那一行，并核对过 page。不同 kind 各记各的，以后发别的内容也用它。
create or replace function room_private.take_turn(room uuid, kind text, turn bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(take_turn.turn,0) < 1 then raise exception 'invalid turn'; end if;
  if exists(select from room_private.sendings d
    where d.room = take_turn.room and d.kind in ('', take_turn.kind) and d.turn >= take_turn.turn) then return false; end if;
  insert into room_private.sendings values (take_turn.room, take_turn.kind, take_turn.turn)
    on conflict on constraint sendings_pkey do update set turn = excluded.turn;
  return true;
end $$;

-- 玩家自己换座位时，同一行换上新的认领：发给原来那次的内容删掉，不能跟过来。
-- 名字要排在 seat_claimed 前面（同一时机的触发器按名字先后执行）：旧接口写进来时还没有 player，是 seat_claimed 按号码补上的。
create or replace function room_private.claim_checked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    delete from room_private.letters l where l.claim = old.claim;
  end if;
  new.sure := new.player is not null;
  return new;
end $$;
drop trigger if exists claim_checked on public.notes_seats;
create trigger claim_checked before insert or update of claim on public.notes_seats
  for each row execute function room_private.claim_checked();

-- 只留身份用得到的几项，逐项重建、限制长度，别的一律丢掉。名字和能力必须是文字：套着别的内容的会原样变成文字存下来。
create or replace function room_private.role_letter(content jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  -- 和页面上的 String.trim() 去掉的一样，说书人页才对得上名字改没改过。
  spaces constant text := E' \t\n\u000b\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  name text := case when jsonb_typeof(content->'name') = 'string' then btrim(content->>'name', spaces) end;
begin
  if coalesce(name,'') = '' or coalesce(jsonb_typeof(content->'ability'),'null') not in ('string','null') then
    raise exception 'invalid letter';
  end if;
  return jsonb_strip_nulls(jsonb_build_object('name', left(name,80),
    'type', case when content->>'type' in ('townsfolk','outsider','minion','demon','traveller') then content->>'type' end,
    'alignment', case when content->>'alignment' in ('good','evil') then content->>'alignment' end,
    'ability', left(content->>'ability',2000)));
end $$;

-- 说书人。payload：
--   list：不用带，只看发送情况
--   send：{ page（正在同步的页面）, turn, items: [{ claim, player, content: { name, type, alignment, ability } }] }
--   recall：{ page, turn, claim }
-- turn 是这个页面的序号，每次都要更大。什么也没写时返回：同步已经换到别的页面 { superseded: true }；
-- 在它之后已经发过或撤回过 { stale: true }。
-- claim 和 player 是说书人核对时看到的，对不上了就不发，放在 refused 里。
-- 发身份的内容只回给说书人名字和阵营，用来看出后来有没有改过。
create or replace function public.notes_room_send(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.notes_rooms;
  item jsonb;
  body jsonb;
  refused jsonb := '[]';
  recalled boolean; -- 撤回的那一条玩家看过没有；没有可撤回的是空的
begin
  if u is null or auth.jwt()->>'is_anonymous' = 'true' then raise exception 'account required'; end if;
  -- 和换座、释放、认领一样先锁住房间：之后看到的认领，直到发完都不会变。
  select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now() for no key update;
  if not found then raise exception 'unavailable'; end if;

  if action in ('send','recall') then
    if r.page is null or r.page is distinct from payload->>'page' then return '{"superseded":true}'; end if;
    if not room_private.take_turn(invitation, 'role', (payload->'turn')::bigint) then return '{"stale":true}'; end if;
  end if;

  if action = 'send' then
    if jsonb_typeof(payload->'items') is distinct from 'array' then raise exception 'invalid items'; end if;
    if jsonb_array_length(payload->'items') not between 1 and 100 then raise exception 'invalid items'; end if;
    for item in select value from jsonb_array_elements(payload->'items') loop
      body := room_private.role_letter(item->'content');
      insert into room_private.letters as l(claim, kind, content)
        select s.claim, 'role', body from public.notes_seats s
          where s.room = invitation and s.claim::text = item->>'claim' and s.player = item->>'player'
        on conflict(claim, kind, slot) do update set id = gen_random_uuid(), content = excluded.content, again = l.again or l.got is not null,
          sent = now(), got = null, seen = null;
      if not found then refused := refused || jsonb_build_array(item->'claim'); end if;
    end loop;
  elsif action = 'recall' then
    delete from room_private.letters l using public.notes_seats s
      where s.room = invitation and s.claim = l.claim and s.claim::text = payload->>'claim' and l.kind = 'role'
      returning l.seen is not null into recalled;
  elsif action is distinct from 'list' then
    raise exception 'invalid action';
  end if;

  return jsonb_strip_nulls(jsonb_build_object('refused', refused, 'recalled', recalled))
    || jsonb_build_object('claims', coalesce((
      select jsonb_agg(jsonb_build_object('claim', s.claim, 'sure', s.sure, 'role', (
        select jsonb_build_object('name', l.content->'name', 'alignment', l.content->'alignment',
          'got', l.got is not null, 'seen', l.seen is not null)
        from room_private.letters l where l.claim = s.claim and l.kind = 'role')) order by s.seat)
      from public.notes_seats s where s.room = invitation and s.player is not null),'[]'));
end $$;

-- 玩家。和 notes_room_guest 一样用，回答里多一项 letters：发给这次认领的内容，没有座位时没有这一项。payload 另有：
--   letters：手上已经有的那几条的 id，这几条不再带内容，说书人看到「手机收到了」
--   seen：已经看过的 id，说书人看到「已看」。没存成功时手机下次再带上
create or replace function public.notes_room_phone(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.notes_room_guest(action, invitation, payload);
  own uuid := (result#>>'{mine,claim}')::uuid;
begin
  if own is null then return result; end if;
  -- 只动自己这次认领的：id 是别人的、已经撤回或重发过的，什么也不会发生，回答里也看不出来。
  update room_private.letters l set got = coalesce(l.got, now()),
      seen = case when payload->'seen' ? l.id::text then coalesce(l.seen, now()) else l.seen end
    where l.claim = own and ((l.got is null and payload->'letters' ? l.id::text)
      or (l.seen is null and payload->'seen' ? l.id::text));
  return result || jsonb_build_object('letters', coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', l.id, 'kind', l.kind, 'slot', l.slot, 'again', l.again,
      'seen', l.seen is not null, 'content', case when payload->'letters' ? l.id::text then null else l.content end))
      order by l.sent, l.id)
    from room_private.letters l where l.claim = own),'[]'));
end $$;

revoke all on function room_private.claim_checked(), room_private.role_letter(jsonb), room_private.page_changed(), room_private.take_turn(uuid,text,bigint),
  public.notes_room_send(text,uuid,jsonb), public.notes_room_phone(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.notes_room_send(text,uuid,jsonb) to authenticated;
grant execute on function public.notes_room_phone(text,uuid,jsonb) to anon, authenticated;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

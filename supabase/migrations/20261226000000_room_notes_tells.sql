-- 多人房间：玩家用房间里的座位表建自己的对局（notes_room_setup），说书人把夜间信息发到他手机上（notes_room_tell）。
--
-- 夜间信息和身份放在同一张表 room_private.letters 里（kind = 'tell'），所以同样绑在「这一次认领」上：换座时跟着人走，退出、
-- 换座位、被释放、离场、关房、过期时一起删掉。手机仍用 notes_room_phone 看。整本魔典、步骤是哪个角色的都不上传。
-- 旧接口和前两份迁移的函数，签名和行为都不变。依赖 20261224000000_room_seats.sql 和 20261225000000_room_letters.sql，
-- 可以重复执行。执行、确认和回滚见 docs/rooms.md「自己的对局和夜间信息」。
begin;
-- 有人正在用房间时等不到表锁就整份放弃，什么也没改，稍后重跑即可。
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.notes_room_guest(text,uuid,jsonb)') is null or to_regclass('room_private.players') is null then
    raise exception '请先执行 20261224000000_room_seats.sql（座位）和 20261225000000_room_letters.sql（手机发身份），再执行这一份。这一次什么也没有改。';
  end if;
  if to_regprocedure('public.notes_room_phone(text,uuid,jsonb)') is null or to_regclass('room_private.letters') is null
    or to_regprocedure('room_private.take_turn(uuid,text,bigint)') is null then
    raise exception '请先执行 20261225000000_room_letters.sql（手机发身份），再执行这一份。这一次什么也没有改。';
  end if;
end $$;

-- 改表之前先把两张表都锁好，顺序和运行中的函数一样：先房间、后座位。反过来的话，房间开着时会互相等死。
lock table public.notes_rooms, public.notes_seats in access exclusive mode;

-- 建自己的对局要用、公共圆桌上又没有的：剧本、哪几位是旅行者。座位和名字不另存，读的时候用现在的座位表。
create table if not exists room_private.setups(
  room uuid primary key references public.notes_rooms(code) on delete cascade,
  match text not null check(length(match) between 1 and 200), -- 说书人那一局的标识，不给任何人看
  content jsonb not null
);
alter table room_private.setups enable row level security;
revoke all on room_private.setups from public, anon, authenticated;

-- 角色的编号：不是编号的丢掉，不重复，限制个数。
create or replace function room_private.role_ids(ids jsonb, most int) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(t.id order by t.place), '[]') from (
    select e.id, min(e.place) place from jsonb_array_elements_text(case when jsonb_typeof(ids) = 'array' then ids else '[]' end)
      with ordinality e(id, place) where e.id ~ '^[A-Za-z0-9_-]{1,40}$' group by e.id order by min(e.place) limit most) t;
$$;

-- 只留用得到的几项，逐项重建、限制长度，别的一律丢掉。
create or replace function room_private.setup_content(payload jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  script jsonb := payload->'script';
begin
  if coalesce(script->>'mode','') not in ('script','custom','free') or coalesce((payload->>'residents')::int,0) not between 1 and 30
    or jsonb_typeof(payload->'travellers') is distinct from 'object' then
    raise exception 'invalid setup';
  end if;
  return jsonb_build_object('residents', (payload->>'residents')::int,
    'script', jsonb_strip_nulls(jsonb_build_object('mode', script->>'mode', 'id', left(script->>'id',40), 'name', left(script->>'name',80),
      'short', case when script->'short' = 'true' then true end)) || jsonb_build_object(
      'roles', room_private.role_ids(script->'roles', 300), 'fabled', room_private.role_ids(script->'fabled', 50)),
    -- 旅行者 { 玩家标识: 公开的角色编号 }
    'travellers', (select coalesce(jsonb_object_agg(t.key, case when t.value ~ '^[A-Za-z0-9_-]{1,40}$' then t.value else '' end),'{}')
      from (select e.key, e.value from jsonb_each_text(payload->'travellers') e where length(e.key) between 1 and 100 order by e.key limit 30) t));
end $$;

-- write：说书人，payload：{ page, turn, match, residents, script: { mode, id, name, short, roles, fabled }, travellers: { 玩家标识: 角色编号 } }
--   short：自定义名单太短，几乎就是在场角色，所以没有发名单。
-- read：已经坐下的人。返回 { ready: false }，或 { ready, game, mine, script, players: [{ key, seat, name, traveller, role }] }。
--   game 和 key 由说书人那一局的标识算出来：同一局、同一个人每次都一样，但看不出原来的标识。小队对局用这一场的编号。
create or replace function public.notes_room_setup(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.notes_rooms;
  s room_private.setups;
  own text;
  people jsonb;
begin
  if action = 'write' then
    if u is null or auth.jwt()->>'is_anonymous' = 'true' then raise exception 'account required'; end if;
    select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now() for no key update;
    if not found then raise exception 'unavailable'; end if;
    if r.page is null or r.page is distinct from payload->>'page' then return '{"superseded":true}'; end if;
    if not room_private.take_turn(invitation, 'setup', (payload->'turn')::bigint) then return '{"stale":true}'; end if;
    if coalesce(length(payload->>'match'),0) not between 1 and 200 then raise exception 'invalid setup'; end if;
    insert into room_private.setups values (invitation, payload->>'match', room_private.setup_content(payload))
      on conflict(room) do update set match = excluded.match, content = excluded.content;
    return '{"saved":true}';
  elsif action is distinct from 'read' then
    raise exception 'invalid action';
  end if;

  if u is null then raise exception 'identity required'; end if;
  if not exists(select from public.notes_rooms n where n.code = invitation and n.expires > now()) then raise exception 'unavailable'; end if;
  select q.player into own from public.notes_seats q where q.room = invitation and q.member = u;
  select * into s from room_private.setups t where t.room = invitation;
  if own is null or s.room is null then return '{"ready":false}'; end if;
  select jsonb_agg(jsonb_build_object('key', left(encode(sha256(convert_to(s.match||':'||p.player,'UTF8')),'hex'),32), 'seat', p.seat, 'name', p.name)
      || case when s.content->'travellers' ? p.player then jsonb_build_object('traveller', true, 'role', s.content->'travellers'->p.player) else '{}' end order by p.seat)
    into people from room_private.players p where p.room = invitation;
  -- 说书人刚加上、刚移走旅行者，这一份还没跟上：等下一份，免得把旅行者当成普通玩家。
  if (select count(*) from jsonb_array_elements(people) p where not p ? 'traveller') is distinct from (s.content->>'residents')::bigint then
    return '{"ready":false}';
  end if;
  return jsonb_build_object('ready', true, 'script', s.content->'script', 'players', people,
    'game', case when s.match ~ '^team-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then s.match
      else left(encode(sha256(convert_to(s.match,'UTF8')),'hex'),32) end,
    'mine', left(encode(sha256(convert_to(s.match||':'||own,'UTF8')),'hex'),32));
end $$;

-- 夜间信息只有第几夜（天）和说书人看到的那段文字。
create or replace function room_private.tell_letter(payload jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  body text := case when jsonb_typeof(payload->'text') = 'string' then payload->>'text' end;
begin
  if coalesce(btrim(body, E' \t\n\r\u3000'),'') = '' or length(body) > 300 or coalesce((payload->>'number')::int,0) not between 1 and 99 then
    raise exception 'invalid letter';
  end if;
  return jsonb_build_object('day', coalesce((payload->>'day')::boolean,false), 'number', (payload->>'number')::int, 'text', body);
end $$;

-- 说书人。payload：
--   list：不用带，只看发送情况
--   send：{ page（正在同步的页面）, turn, slot, day, number, text, to: [{ claim, player }] }
--   recall：{ page, turn, slot 和（或）claim }：这一步发给所有人的、发给这个人的全部，或者这一步发给这个人的那一条
-- slot 是说书人页给这一步随机取的编号，同一个人同一个 slot 只留最后一次。手机看得到它，所以不能写成角色或玩家的标识。
-- turn 的用法和 notes_room_send 一样，按 'tell' 单独记。回答不带发过的文字。
create or replace function public.notes_room_tell(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  most constant int := 30; -- 每次认领最多几条。没更新的旧手机每次刷新都会重新收一遍全部内容，不能多
  u uuid := auth.uid();
  r public.notes_rooms;
  item jsonb;
  body jsonb;
  mark text := payload->>'slot';
  target uuid;
  refused jsonb := '[]';
  too_many jsonb := '[]';
  recalled int;
  watched int; -- 撤回之前已经看过的
begin
  if u is null or auth.jwt()->>'is_anonymous' = 'true' then raise exception 'account required'; end if;
  -- 和换座、释放、认领一样先锁住房间：之后看到的认领，直到发完都不会变。
  select * into r from public.notes_rooms n where n.code = invitation and n.host = u and n.expires > now() for no key update;
  if not found then raise exception 'unavailable'; end if;

  if action in ('send','recall') then
    if r.page is null or r.page is distinct from payload->>'page' then return '{"superseded":true}'; end if;
    if not room_private.take_turn(invitation, 'tell', (payload->'turn')::bigint) then return '{"stale":true}'; end if;
    if mark is null and (action = 'send' or payload->>'claim' is null) or mark !~ '^[0-9a-f]{32}$' then raise exception 'invalid slot'; end if;
  end if;

  if action = 'send' then
    if jsonb_typeof(payload->'to') is distinct from 'array' then raise exception 'invalid items'; end if;
    if jsonb_array_length(payload->'to') not between 1 and 30 then raise exception 'invalid items'; end if;
    body := room_private.tell_letter(payload);
    for item in select value from jsonb_array_elements(payload->'to') loop
      select s.claim into target from public.notes_seats s
        where s.room = invitation and s.claim::text = item->>'claim' and s.player = item->>'player';
      if not found then
        refused := refused || jsonb_build_array(item->'claim');
      elsif (select count(*) from room_private.letters l where l.claim = target and l.kind = 'tell' and l.slot <> mark) >= most then
        too_many := too_many || jsonb_build_array(item->'claim');
      else
        insert into room_private.letters as l(claim, kind, slot, content) values (target, 'tell', mark, body)
          on conflict(claim, kind, slot) do update set id = gen_random_uuid(), content = excluded.content, again = l.again or l.got is not null,
            sent = now(), got = null, seen = null;
      end if;
    end loop;
  elsif action = 'recall' then
    -- 一次要删同一个人的好几条：先锁住他的座位，和手机、释放、换座的顺序一样，见 notes_room_phone。
    perform from public.notes_seats s where s.room = invitation and (payload->>'claim' is null or s.claim::text = payload->>'claim')
      order by s.seat for no key update;
    with gone as (
      delete from room_private.letters l using public.notes_seats s where s.room = invitation and s.claim = l.claim and l.kind = 'tell'
        and (mark is null or l.slot = mark) and (payload->>'claim' is null or s.claim::text = payload->>'claim')
        returning l.seen
    ) select count(*), count(gone.seen) into recalled, watched from gone;
  elsif action is distinct from 'list' then
    raise exception 'invalid action';
  end if;

  return jsonb_strip_nulls(jsonb_build_object('refused', refused, 'full', too_many, 'recalled', recalled, 'watched', watched))
    || jsonb_build_object('claims', coalesce((
      select jsonb_agg(jsonb_build_object('claim', s.claim, 'sure', s.sure,
        -- 发过身份：说书人已经当面核对过这台手机。
        'known', exists(select from room_private.letters l where l.claim = s.claim and l.kind = 'role'),
        'tells', (select coalesce(jsonb_agg(jsonb_build_object('slot', l.slot, 'got', l.got is not null, 'seen', l.seen is not null) order by l.sent, l.id),'[]')
          from room_private.letters l where l.claim = s.claim and l.kind = 'tell')) order by s.seat)
      from public.notes_seats s where s.room = invitation and s.player is not null),'[]'));
end $$;

-- 和 20261225000000_room_letters.sql 里的一样用，多一步加锁，回答里多一项 tells：有没有夜间信息这个功能。坐下的人都一样，手机按它
-- 决定显不显示那一块，看不出谁收到过。一次认领现在有好几条内容：手机记「收到」「已看」要改其中
-- 几条，说书人撤回、释放、玩家换座要删掉同样的几条，先后不同就会互相等死。所以要动同一次认领的多条内容时，都先锁住
-- notes_seats 里的那一行（删座位、换认领本来就先锁它），再动内容。
create or replace function public.notes_room_phone(action text, invitation uuid, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.notes_room_guest(action, invitation, payload);
  own uuid := (result#>>'{mine,claim}')::uuid;
begin
  if own is null then return result; end if;
  -- 只动自己这次认领的：id 是别人的、已经撤回或重发过的，什么也不会发生，回答里也看不出来。
  if exists(select from room_private.letters l where l.claim = own and ((l.got is null and payload->'letters' ? l.id::text)
      or (l.seen is null and payload->'seen' ? l.id::text))) then
    perform from public.notes_seats s where s.claim = own for no key update;
    update room_private.letters l set got = coalesce(l.got, now()),
        seen = case when payload->'seen' ? l.id::text then coalesce(l.seen, now()) else l.seen end
      where l.claim = own and ((l.got is null and payload->'letters' ? l.id::text)
        or (l.seen is null and payload->'seen' ? l.id::text));
  end if;
  return result || jsonb_build_object('tells', to_regprocedure('public.notes_room_tell(text,uuid,jsonb)') is not null, 'letters', coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', l.id, 'kind', l.kind, 'slot', l.slot, 'again', l.again,
      'seen', l.seen is not null, 'content', case when payload->'letters' ? l.id::text then null else l.content end))
      order by l.sent, l.id)
    from room_private.letters l where l.claim = own),'[]'));
end $$;

revoke all on function room_private.role_ids(jsonb,int), room_private.setup_content(jsonb), room_private.tell_letter(jsonb),
  public.notes_room_setup(text,uuid,jsonb), public.notes_room_tell(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.notes_room_setup(text,uuid,jsonb), public.notes_room_tell(text,uuid,jsonb) to authenticated;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

-- 删除账号：用户在「我的」页自己申请，14 天冷静期里随时可以撤销，到期后每天清一次。见 docs/login.md「删除账号」。
-- 依赖前面全部迁移，可以重复执行。
--
-- 到期时删的是 auth.users 里的那一行，其余的表都引用着它并且级联删除：对局、分享、常用玩家、好友、小队、车队、房间、座位。
-- 登录会话也跟着没了；已经发出去的访问令牌最多还能用一小时，但写不回任何东西（外键对不上）。
-- 以后新建的表要引用 auth.users，也必须写 on delete cascade，scripts/check-account-deletion.mjs 会检查。
begin;

-- 有一样不满足，到期时就会删不掉，所以现在就停下，什么也不改。
do $$
declare
  blocking text;
begin
  if not has_table_privilege('auth.users', 'delete') then
    raise exception '当前角色不能删除 auth.users 里的行，请在 Supabase 的 SQL Editor 里用 postgres 执行';
  end if;
  -- 看不全 auth.users 的话，下面的函数会把还在的账号当成已经删掉。
  if row_security_active('auth.users') then
    raise exception '当前角色读 auth.users 受行级安全限制，请在 Supabase 的 SQL Editor 里用 postgres 执行';
  end if;
  select string_agg(c.conrelid::regclass::text, '、') into blocking from pg_constraint c
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and c.confdeltype in ('a', 'r');
  if blocking is not null then
    raise exception '这些表引用着 auth.users，又没有设级联删除，会挡住删除账号：%', blocking;
  end if;
end $$;

-- 这份迁移最早的写法：没有冷静期，调用就立刻删除。执行过的话要去掉。
drop function if exists public.account_deletion(boolean);

-- 申请了删除、还在冷静期里的账号。到期前撤销就删掉这一行。
create table if not exists player_private.deletions(
  account uuid primary key references auth.users on delete cascade,
  due timestamptz not null
);
create index if not exists deletions_due on player_private.deletions(due);
alter table player_private.deletions enable row level security;
revoke all on player_private.deletions from public, anon, authenticated;

-- 现在申请的话哪天到期。冷静期多长只写在这里，改了以后，已经申请的还按原来的日子。
-- 满 14 天之后，再顺延到下一个 20:10（UTC），也就是每天清理之前几分钟（见最下面）：页面上只写日期，写哪天就是哪天删。
create or replace function player_private.deletion_due() returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc('day', now() at time zone 'utc' + interval '14 days' - interval '20 hours 10 minutes')
    + interval '1 day 20 hours 10 minutes') at time zone 'utc';
$$;

-- 自己的账号。op：
--   look：只看；request：申请删除，已经申请过的日子不变；cancel：撤销
-- 返回 { due（到期的时间，没申请是空的）, until（到期的时间，没申请时是现在申请的话）, 到那天会一起消失的有多少 }。teams、crews 只数里面还有别人的，
-- teams 只数到那天还没结束的。账号已经删掉、令牌还没过期时返回 { gone: true }。
create or replace function public.account_deletion(op text default 'look') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  day timestamptz;
  until timestamptz;
begin
  if me is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise exception 'account required' using errcode = 'PT403';
  end if;
  if not exists(select from auth.users u where u.id = me) then return '{"gone":true}'; end if;

  if op = 'request' then
    insert into player_private.deletions(account, due) values(me, player_private.deletion_due()) on conflict do nothing;
  elsif op = 'cancel' then
    delete from player_private.deletions d where d.account = me;
    -- 正好撞上清理：等它做完，才知道有没有赶上。
    if not exists(select from auth.users u where u.id = me) then return '{"gone":true}'; end if;
  elsif op is distinct from 'look' then
    raise exception 'invalid action';
  end if;

  select d.due into day from player_private.deletions d where d.account = me;
  until := coalesce(day, player_private.deletion_due());
  return jsonb_build_object('due', day, 'until', until,
    'games', (select count(*) from public.notes_games g where g.user_id = me and not g.deleted),
    'shares', (select count(*) from public.notes_shares s where s.user_id = me and s.expires_at > now()),
    'friends', (select count(*) from player_private.links l where l.accepted and me in (l.sender, l.recipient)),
    'teams', (select count(*) from team_private.teams t where t.owner_id = me and not t.cancelled and t.ends > until
      and exists(select from team_private.members m where m.team = t.id and m.player <> me and m.kind <> 'removed')),
    'crews', (select count(*) from team_private.crews c where c.captain = me
      and exists(select from team_private.crew_members m where m.crew = c.id and m.player <> me)));
end $$;

-- 身边有谁的账号在冷静期里，好让他们知道。只说名字和到期的时间，不给账号标识；看得到谁，和各自的页面上一样。
-- 不带房间：{ me, friends: { 好友关系: 时间 }, teams: { 小队: [{ name, owner, due }] }, crews: { 车队: [{ name, captain, due }] } }。
--   小队只算自己是正式成员或候补、还没结束的。没有的项不写。
-- 带房间：{ host, seats: { 几号: 时间 } }，只有说书人和坐着的人问得到，匿名认领的也可以。
create or replace function public.account_leaving(invitation uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  kinds constant text[] := '{organizer,player,host,wait}';
begin
  if me is null then return '{}'; end if;
  if invitation is not null then
    return coalesce((select jsonb_strip_nulls(jsonb_build_object(
        'host', (select d.due from player_private.deletions d where d.account = r.host and r.host <> me),
        'seats', (select jsonb_object_agg(s.seat, d.due) from public.notes_seats s
          join player_private.deletions d on d.account = s.member where s.room = r.code and s.member <> me)))
      from public.notes_rooms r where r.code = invitation and r.expires > now()
        and (r.host = me or exists(select from public.notes_seats s where s.room = r.code and s.member = me))), '{}');
  end if;
  if auth.jwt()->>'is_anonymous' = 'true' then return '{}'; end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'me', (select d.due from player_private.deletions d where d.account = me),
    'friends', (select jsonb_object_agg(l.id, d.due) from player_private.links l
      join player_private.deletions d on d.account = case when l.sender = me then l.recipient else l.sender end
      where l.accepted and me in (l.sender, l.recipient)),
    'teams', (select jsonb_object_agg(x.team, x.people) from (
      select t.id as team, jsonb_agg(jsonb_build_object('name', m.nickname, 'owner', m.player = t.owner_id, 'due', d.due) order by m.seat) as people
      from team_private.members own join team_private.teams t on t.id = own.team
        join team_private.members m on m.team = t.id and m.player <> me and m.kind = any(kinds)
        join player_private.deletions d on d.account = m.player
      where own.player = me and own.kind = any(kinds) and not t.cancelled and t.ends > now() group by t.id) x),
    -- 还没答应加入的人，车队里只看得到队长。
    'crews', (select jsonb_object_agg(x.crew, x.people) from (
      select c.id as crew, jsonb_agg(jsonb_build_object('name', m.nickname, 'captain', m.player = c.captain, 'due', d.due) order by m.nickname) as people
      from team_private.crew_members own join team_private.crews c on c.id = own.crew
        join team_private.crew_members m on m.crew = c.id and m.player <> me and (own.joined or m.player = c.captain)
        join player_private.deletions d on d.account = m.player
      where own.player = me group by c.id) x)));
end $$;

-- 删除到期的账号，返回删了几个。一个删不掉不影响别的，明天再试。
create or replace function public.purge_deleted_accounts() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  was constant text := coalesce(current_setting('request.jwt.claims', true), '');
  who uuid;
  joined uuid;
  purged integer := 0;
begin
  for who in select d.account from player_private.deletions d where d.due <= now() order by d.due loop
    begin
      -- 先占住这一行：正好在撤销的话，等他撤销完就不删了。
      perform from player_private.deletions d where d.account = who and d.due <= now() for update;
      if not found then continue; end if;
      -- 直接级联的话，报了名的小队里空出来的位置没人递补，房主也不知道。以他的身份按平常的「退出」走一遍；用不限次数的内层，
      -- 已经开局的它会拒绝，那些留给级联。
      perform set_config('request.jwt.claims', jsonb_build_object('sub', who, 'role', 'authenticated')::text, true);
      for joined in
        select m.team from team_private.members m join team_private.teams t on t.id = m.team
          where m.player = who and m.kind <> 'removed' and t.owner_id <> who and not t.cancelled and t.starts > now()
          order by m.team
      loop
        perform team_private.lobby_v3('leave', joined, '{}');
      end loop;
      delete from auth.users u where u.id = who;
      purged := purged + 1;
    exception when others then
      raise warning 'could not delete an account: %', sqlerrm;
    end;
  end loop;
  perform set_config('request.jwt.claims', was, true);
  return purged;
end $$;

-- 这个账号是不是已经删掉了。别的设备登录过期时靠它分清「要重新登录」和「账号没了」。没登录也能问：账号的 id 是随机的，
-- 任何接口都不返回别人的，知道 id 的只有登录过的设备。
create or replace function public.account_gone(account uuid) returns boolean
language sql stable strict security definer set search_path = '' as $$
  select not exists(select from auth.users u where u.id = account_gone.account);
$$;

revoke all on function player_private.deletion_due(), public.account_deletion(text), public.account_leaving(uuid),
  public.purge_deleted_accounts(), public.account_gone(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion(text), public.account_leaving(uuid) to authenticated;
grant execute on function public.account_gone(uuid) to anon, authenticated;

-- 每天 20:17（UTC，北京时间凌晨 4:17）清一次，那时很少有人在开局。换时间的话，上面的 deletion_due 也要改。需要 pg_cron 扩展：Supabase 上可用就自动启用并登记（同名任务
-- 会被覆盖，重跑不会重复登记）；没有 pg_cron 的库跳过这一步，到期的账号要在 SQL Editor 手动执行 select public.purge_deleted_accounts();
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: run public.purge_deleted_accounts() by hand';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.schedule('accounts-purge-deleted', '17 20 * * *', 'select public.purge_deleted_accounts()');
end $$;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

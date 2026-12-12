-- 对局笔记云同步：每个用户的每个对局一行。
-- 在 Supabase 后台 SQL Editor 里执行一次即可（可重复执行）。
--
-- 同步规则（见 frontend/scripts/notes/notes-cloud-merge.js）：按对局 id 合并，
-- client_updated_at（对局在客户端的 updatedAt）较新的一方胜出；删除写成 deleted = true 的墓碑，
-- 这样别的设备下次同步时也会删掉它。

create table if not exists public.notes_games (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  game_id text not null check (char_length(game_id) between 1 and 200),
  -- 对局 JSON；删除后为 null
  data jsonb,
  deleted boolean not null default false,
  -- 客户端的修改时间，用来判断哪一方更新
  client_updated_at timestamptz not null,
  -- 服务器写入时间
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id),
  constraint notes_games_live_has_data check (deleted or data is not null),
  constraint notes_games_data_size check (data is null or pg_column_size(data) < 4000000)
);

create or replace function public.notes_games_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists notes_games_touch_updated_at on public.notes_games;
create trigger notes_games_touch_updated_at
  before update on public.notes_games
  for each row execute function public.notes_games_touch_updated_at();

-- 只有登录用户能读写，而且只能碰自己的行。
alter table public.notes_games enable row level security;

revoke all on public.notes_games from anon;
grant select on public.notes_games to authenticated;

drop policy if exists "notes_games_select_own" on public.notes_games;
create policy "notes_games_select_own" on public.notes_games
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- 直接写删的权限只在第一次建表时给。已执行过 20261212000100_notes_versions.sql（有 write_notes_game）
-- 的库，写入要走那个函数，重跑本脚本不能把 20261212000200_notes_lockdown.sql 收回的权限再给回去。
do $$
begin
  if to_regprocedure('public.write_notes_game(uuid,text,integer,bigint,boolean,jsonb,timestamptz)') is not null then
    return;
  end if;

  grant insert, update, delete on public.notes_games to authenticated;

  drop policy if exists "notes_games_insert_own" on public.notes_games;
  create policy "notes_games_insert_own" on public.notes_games
    for insert to authenticated
    with check ((select auth.uid()) = user_id);

  drop policy if exists "notes_games_update_own" on public.notes_games;
  create policy "notes_games_update_own" on public.notes_games
    for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

  drop policy if exists "notes_games_delete_own" on public.notes_games;
  create policy "notes_games_delete_own" on public.notes_games
    for delete to authenticated
    using ((select auth.uid()) = user_id);
end;
$$;

-- 第一步（兼容）：给对局加格式版本和服务端版本号，提供带版本校验的原子写入入口 write_notes_game。
-- 可重复执行。旧客户端的直接写入在这一步仍然可用；收紧在 20261212000200_notes_lockdown.sql，
-- 要等新版客户端上线并验证后再执行（见 docs/notes-version-rollout.md）。
--
-- schema_version：对局 JSON 的格式（前端 NOTES_SCHEMA_VERSION）。已有的行都是格式 3 的客户端写的，回填 3。
-- revision：服务端每次写入加一，写入时必须带上读到的 revision（乐观并发）。已有的行回填 1。
-- updated_at：已有的服务器写入时间，仅供展示，不参与比较。
begin;

alter table public.notes_games
  add column if not exists schema_version integer not null default 3 check (schema_version > 0);
alter table public.notes_games
  add column if not exists revision bigint not null default 1 check (revision > 0);

-- 和最初的建表脚本相同：只更新服务器写入时间（这份迁移的早期草稿曾让它也改 revision）。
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

-- revision 用自己的触发器，不改 notes_games_touch_updated_at：重跑旧建表脚本会覆盖那个函数，
-- 但不会碰这个。兼容期内旧客户端的直接更新也会让 revision 加一，新客户端据此发现冲突。
create or replace function public.notes_games_bump_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;

drop trigger if exists notes_games_bump_revision on public.notes_games;
create trigger notes_games_bump_revision
  before update on public.notes_games
  for each row execute function public.notes_games_bump_revision();

-- 唯一的写入入口（新建、更新、软删除、恢复）。成功返回新的 revision；冲突抛 PT409（HTTP 409），
-- 账号不符抛 PT403（HTTP 403）。
-- - 新建（p_expected_revision 为 null）：只在这一局还不存在时成功。
-- - 其余：必须匹配 p_expected_revision，而且云端的格式不能高于这次写入的格式（不降级）。
-- - 软删除保留原文和格式，只置 deleted；恢复时用新的正文覆盖。
create or replace function public.write_notes_game(
  p_user_id uuid,
  p_game_id text,
  p_schema_version integer,
  p_expected_revision bigint,
  p_deleted boolean,
  p_data jsonb,
  p_client_updated_at timestamptz
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_revision bigint;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception 'wrong account' using errcode = 'PT403';
  end if;
  if p_schema_version is null or p_schema_version < 3 or p_deleted is null
     or p_client_updated_at is null or p_game_id is null then
    raise exception 'invalid version or metadata';
  end if;
  if not p_deleted and (
    jsonb_typeof(p_data) is distinct from 'object'
    or p_data->>'id' is distinct from p_game_id
    or p_data->'schemaVersion' is distinct from to_jsonb(p_schema_version)
  ) then
    raise exception 'invalid game payload';
  end if;

  if p_expected_revision is null and not p_deleted then
    insert into public.notes_games (user_id, game_id, schema_version, data, client_updated_at)
      values (p_user_id, p_game_id, p_schema_version, p_data, p_client_updated_at)
      on conflict do nothing
      returning revision into next_revision;
  else
    update public.notes_games
      set deleted = p_deleted,
          client_updated_at = p_client_updated_at,
          data = case when p_deleted then data else p_data end,
          schema_version = case when p_deleted then schema_version else p_schema_version end
      where user_id = p_user_id
        and game_id = p_game_id
        and revision = p_expected_revision
        and schema_version <= p_schema_version
      returning revision into next_revision;
  end if;
  if next_revision is null then
    raise exception 'revision or schema conflict' using errcode = 'PT409';
  end if;
  return next_revision;
end;
$$;

revoke all on function public.write_notes_game(uuid, text, integer, bigint, boolean, jsonb, timestamptz) from public, anon;
grant execute on function public.write_notes_game(uuid, text, integer, bigint, boolean, jsonb, timestamptz) to authenticated;

commit;

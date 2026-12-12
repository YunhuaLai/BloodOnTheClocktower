-- Phase A. Existing rows were written by the v3 client (including null tombstones).
begin;
alter table public.notes_games
  add column schema_version integer not null default 3 check (schema_version > 0),
  add column revision bigint not null default 1 check (revision > 0);

-- Count legacy updates during the compatibility window too.
create or replace function public.notes_games_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  new.revision := old.revision + 1;
  return new;
end;
$$;

create function public.write_notes_game(
  p_user_id uuid, p_game_id text, p_schema_version integer,
  p_expected_revision bigint, p_deleted boolean, p_data jsonb,
  p_client_updated_at timestamptz
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  next_revision bigint;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception 'wrong account' using errcode = '42501';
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
    insert into public.notes_games(user_id, game_id, schema_version, data, client_updated_at)
      values(p_user_id, p_game_id, p_schema_version, p_data, p_client_updated_at)
      on conflict do nothing returning revision into next_revision;
  else
    update public.notes_games
      set deleted = p_deleted, client_updated_at = p_client_updated_at,
          data = case when p_deleted then data else p_data end,
          schema_version = case when p_deleted then schema_version else p_schema_version end
      where user_id = p_user_id and game_id = p_game_id
        and revision = p_expected_revision and schema_version <= p_schema_version
      returning revision into next_revision;
  end if;
  if next_revision is null then
    raise exception 'revision or schema conflict' using errcode = 'PT409';
  end if;
  return next_revision;
end;
$$;
revoke all on function public.write_notes_game(uuid,text,integer,bigint,boolean,jsonb,timestamptz) from public, anon;
grant execute on function public.write_notes_game(uuid,text,integer,bigint,boolean,jsonb,timestamptz) to authenticated;
commit;

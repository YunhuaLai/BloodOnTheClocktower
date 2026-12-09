-- 对局分享链接：登录用户把一局对局存成快照，得到一个不可猜的令牌；
-- 拿到链接 <站点>/notes?share=<令牌> 的人不用登录也能读取这份快照（30 天后失效）。
-- 在 Supabase 后台 SQL Editor 里执行一次即可（可重复执行）。前端见 frontend/scripts/notes/notes-share.js。
--
-- 表本身对 anon / authenticated 不开放任何权限：只能通过下面两个 security definer 函数访问，
-- 所以没有人能列举别人的分享，只能凭令牌读到那一条。

create table if not exists public.notes_shares (
  token text primary key check (char_length(token) between 16 and 128),
  user_id uuid not null references auth.users (id) on delete cascade,
  game_id text not null check (char_length(game_id) between 1 and 200),
  -- 和「导出」相同格式的对局 JSON（{ type: "botc-game-backup", schemaVersion, exportedAt, game }）
  data jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  constraint notes_shares_data_size check (pg_column_size(data) < 4000000)
);

create index if not exists notes_shares_user_expires_idx on public.notes_shares (user_id, expires_at);

alter table public.notes_shares enable row level security;

-- 没有任何 policy，也不给直接的表权限。
revoke all on public.notes_shares from public, anon, authenticated;

-- 生成一个分享。返回令牌和过期时间。
-- 错误（message 供前端识别）：
--   notes_share_not_authenticated：没有登录
--   notes_share_invalid：传进来的不是对象
--   notes_share_too_large：对局太大
--   notes_share_limit_reached：有效分享已有 50 条
create or replace function public.create_notes_share(game jsonb)
returns table (token text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  new_token text;
  new_expires_at timestamptz := now() + interval '30 days';
  shared_game_id text;
  active_count integer;
begin
  if uid is null then
    raise exception 'notes_share_not_authenticated' using errcode = '42501';
  end if;

  if game is null or jsonb_typeof(game) <> 'object' then
    raise exception 'notes_share_invalid' using errcode = '22023';
  end if;

  if pg_column_size(game) >= 4000000 then
    raise exception 'notes_share_too_large' using errcode = '54000';
  end if;

  -- 同一个用户同时生成多条时排队，保证 50 条的上限。
  perform pg_advisory_xact_lock(hashtextextended('notes_shares:' || uid::text, 0));

  delete from public.notes_shares s
  where s.user_id = uid and s.expires_at <= now();

  select count(*) into active_count
  from public.notes_shares s
  where s.user_id = uid;

  if active_count >= 50 then
    raise exception 'notes_share_limit_reached' using errcode = 'P0001';
  end if;

  shared_game_id := left(coalesce(nullif(game -> 'game' ->> 'id', ''), nullif(game ->> 'id', ''), 'unknown'), 200);

  -- 令牌：两个 gen_random_uuid()（强随机数，共 244 位随机）拼成 32 字节，转成 URL 安全的 base64（43 个字符）。
  new_token := rtrim(
    translate(
      encode(
        decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'),
        'base64'
      ),
      '+/',
      '-_'
    ),
    '='
  );

  insert into public.notes_shares (token, user_id, game_id, data, expires_at)
  values (new_token, uid, shared_game_id, game, new_expires_at);

  return query select new_token, new_expires_at;
end;
$$;

-- 按令牌读取一条未过期的分享；令牌不对或已过期时返回空。不提供任何列举方式。
create or replace function public.get_notes_share(share_token text)
returns table (data jsonb, created_at timestamptz, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.data, s.created_at, s.expires_at
  from public.notes_shares s
  where s.token = share_token
    and s.expires_at > now()
  limit 1;
$$;

-- 新函数默认对 public 开放执行权限（Supabase 还会默认授予 anon / authenticated），先全部收回再按需授予。
revoke all on function public.create_notes_share(jsonb) from public, anon, authenticated;
revoke all on function public.get_notes_share(text) from public, anon, authenticated;
grant execute on function public.create_notes_share(jsonb) to authenticated;
grant execute on function public.get_notes_share(text) to anon, authenticated;

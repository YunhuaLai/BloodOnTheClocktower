-- 前端报错：用户浏览器里没被接住的 JS 报错记到这张表，站长在 Supabase 后台看。前端见 frontend/scripts/error-report.js，
-- 存什么、怎么看、怎么关掉见 docs/client-errors.md。
--
-- 没登录的访客也能调这个函数，所以它是谁都能写的：每个字段限长，同一条报错只累加次数，一小时最多新增 30 条，超过 30 天没再
-- 出现的顺手清掉。不存账号和 IP。表本身对 anon / authenticated 不开放任何权限，读不到也改不了。
-- 不依赖前面的迁移，可以重复执行，已有的记录保留。
begin;

create table if not exists public.client_errors (
  -- 同一条报错：版本、页面、错误名、消息和堆栈第一行都一样。
  digest text primary key,
  version text not null,
  path text not null,
  name text not null,
  message text not null,
  stack text not null,
  agent text not null, -- 第一次报的那个浏览器
  times bigint not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists client_errors_first_seen on public.client_errors (first_seen);
create index if not exists client_errors_last_seen on public.client_errors (last_seen);

alter table public.client_errors enable row level security;
-- 没有任何 policy，也不给直接的表权限。
revoke all on public.client_errors from public, anon, authenticated;

-- report：{ version, path, name, message, stack, agent }，都是文字；别的字段不看。什么也不返回：收没收下、是不是第一次都一样。
create or replace function public.report_client_error(report jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- 先截短再写：表上不设长度约束，免得拦下来的报错带出整行。
  r_version text := left(coalesce(report ->> 'version', ''), 16);
  r_path text := left(coalesce(report ->> 'path', ''), 80);
  r_name text := left(coalesce(report ->> 'name', ''), 40);
  r_message text := left(coalesce(report ->> 'message', ''), 200);
  r_stack text := left(coalesce(report ->> 'stack', ''), 600);
  r_agent text := left(coalesce(report ->> 'agent', ''), 300);
  r_digest text;
begin
  -- 前端发来的一定有错误名和堆栈。
  if report is null or jsonb_typeof(report) <> 'object' or r_name = '' or r_stack = '' then
    return;
  end if;
  r_digest := md5(jsonb_build_array(r_version, r_path, r_name, r_message, split_part(r_stack, E'\n', 1))::text);

  -- 一个一个来：同时到的也不会超过上限，清理和累加也不会互相等锁。
  perform pg_advisory_xact_lock(hashtextextended('client_errors', 0));

  delete from public.client_errors e where e.last_seen < now() - interval '30 days';

  update public.client_errors e set times = e.times + 1, last_seen = now() where e.digest = r_digest;
  if found then
    return;
  end if;

  if (select count(*) from public.client_errors e where e.first_seen > now() - interval '1 hour') >= 30 then
    return;
  end if;

  insert into public.client_errors (digest, version, path, name, message, stack, agent)
  values (r_digest, r_version, r_path, r_name, r_message, r_stack, r_agent);
end;
$$;

revoke all on function public.report_client_error(jsonb) from public, anon, authenticated;
grant execute on function public.report_client_error(jsonb) to anon, authenticated;

-- 让接口马上认得新函数，不用等下一次刷新。
notify pgrst, 'reload schema';
commit;

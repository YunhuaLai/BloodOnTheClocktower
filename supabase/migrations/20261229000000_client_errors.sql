-- 前端报错：用户浏览器里没被接住的 JS 报错记到这张表，站长在 Supabase 后台看。前端见 frontend/scripts/error-report.js，
-- 存什么、怎么看、怎么关掉见 docs/client-errors.md。
--
-- 没登录的访客也能调这个函数，所以它是谁都能写的：长度或格式不对的整条丢弃，同一条报错只累加次数，一小时最多新增 30 行，每行
-- 从第一次出现算起留 30 天，重报也不延长，所以全表最多 21600 行。不存账号和 IP。表本身对 anon / authenticated 不开放任何
-- 权限，读不到也改不了。
-- 不依赖前面的迁移，可以重复执行，已有的记录保留。
begin;

create table if not exists public.client_errors (
  -- 同一条报错：版本、页面、错误名、消息和堆栈第一行都一样。所有角色页算一个页面，板子页、术语页也是。
  digest text primary key,
  version text not null,
  path text not null, -- 第一次报的那个页面，详情页带编号
  name text not null,
  message text not null,
  stack text not null,
  agent text not null, -- 第一次报的那个浏览器
  times bigint not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists client_errors_first_seen on public.client_errors (first_seen);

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
  r_version text := coalesce(report ->> 'version', '');
  r_path text := coalesce(report ->> 'path', '');
  r_name text := coalesce(report ->> 'name', '');
  r_message text := coalesce(report ->> 'message', '');
  r_stack text := coalesce(report ->> 'stack', '');
  r_agent text := coalesce(report ->> 'agent', '');
  r_digest text;
begin
  -- 前端发来的都是下面的样子，对不上的整条丢弃，不报错。前端清洗过了，这里再拦一道：带「?」「#」的地址存不进来。先看长度再看格式；
  -- 表上不设约束，免得拦下来的报错带出整行。
  if length(r_message) > 200 or length(r_stack) > 600 or length(r_agent) > 300 or length(r_path) > 40
    or r_version !~ '^([0-9a-f]{16})?$'
    or r_path !~ '^(not-found|/[a-z-]{0,20}|/(roles|scripts|terms)/([a-z0-9-]{1,20}|[*]))$'
    or r_name !~ '^[A-Za-z]{0,35}Error$'
    or r_message = '' or r_message ~ '[<>#]|://|[?](?![.])'
    or r_stack !~ '^scripts/[A-Za-z0-9_/-]+[.]js:[0-9]{1,7}:[0-9]{1,7}(\nscripts/[A-Za-z0-9_/-]+[.]js:[0-9]{1,7}:[0-9]{1,7}){0,7}$'
    or r_agent !~ '^[ -~]*$'
  then
    return;
  end if;
  -- 三千多个角色页上的同一个错只算一条，不会占满每小时的名额。
  r_digest := md5(jsonb_build_array(r_version, regexp_replace(r_path, '^(/[a-z]+/).*', '\1'), r_name, r_message, split_part(r_stack, E'\n', 1))::text);

  -- 一个一个来：同时到的也不会超过上限，清理和累加也不会互相等锁。
  perform pg_advisory_xact_lock(hashtextextended('client_errors', 0));

  -- 看第一次出现的时间：看最近一次的话，不断重报就能让旧行永远留着，表越来越大。一直在的报错每 30 天重新算一行。
  delete from public.client_errors e where e.first_seen < now() - interval '30 days';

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

-- 删除的对局在云端保留 7 天正文，之后清空正文（data 置 null），只留删除墓碑。可重复执行。
-- 和 20261212000100_notes_versions.sql 一起执行（在它之后），不依赖第二步收紧。
--
-- 为什么不删整行：墓碑让其他设备知道这一局被删了。整行删掉后，离线超过 7 天、本机还留着这一局的设备
-- 同步时会把它当成本机新对局重新上传。墓碑只剩 game_id、版本和时间，没有对局内容。
-- 7 天内在别的设备上又编辑了这一局，同步时照常用本机的正文恢复（write_notes_game 的恢复不需要旧正文）。
--
-- 时间以墓碑的 updated_at（服务器写入时间）为准，不信客户端时间。清空时 revision 照常加一，
-- 手里拿着旧 revision 的客户端会得到冲突，下一轮同步重新读取。
begin;

create or replace function public.purge_notes_game_tombstones(p_older_than interval default interval '7 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  purged integer;
begin
  update public.notes_games
    set data = null
    where deleted
      and data is not null
      and updated_at < now() - p_older_than;
  get diagnostics purged = row_count;
  return purged;
end;
$$;

-- 只给定时任务和后台手动执行用，前端不能调用。
revoke all on function public.purge_notes_game_tombstones(interval) from public, anon, authenticated;

-- 每天 03:17（UTC）执行一次。需要 pg_cron 扩展：Supabase 上可用就自动启用并登记（同名任务会被覆盖，
-- 重跑不会重复登记）；没有 pg_cron 的库跳过这一步，可以在 SQL Editor 手动执行
-- select public.purge_notes_game_tombstones();
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: run public.purge_notes_game_tombstones() by hand';
    return;
  end if;
  create extension if not exists pg_cron;
  perform cron.schedule(
    'notes-games-purge-tombstones',
    '17 3 * * *',
    'select public.purge_notes_game_tombstones()'
  );
end;
$$;

commit;

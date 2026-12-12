-- 第二步（收紧）：收回对 notes_games 的直接写删，只留读取；写入只能走 write_notes_game。可重复执行。
-- 要等新版客户端上线、确认请求都走 write_notes_game 之后再执行；回滚客户端时也保留这一步。
-- 执行后没有闸门的旧页面写不进云端（只会看到同步失败），这正是目的。
begin;
revoke all on public.notes_games from public, anon, authenticated;
grant select on public.notes_games to authenticated;
drop policy if exists "notes_games_insert_own" on public.notes_games;
drop policy if exists "notes_games_update_own" on public.notes_games;
drop policy if exists "notes_games_delete_own" on public.notes_games;
commit;

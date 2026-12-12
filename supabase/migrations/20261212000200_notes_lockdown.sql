-- Phase B. Deploy separately AFTER the RPC client. Keep in place on rollback.
begin;
revoke all on public.notes_games from public, anon, authenticated;
grant select on public.notes_games to authenticated;
drop policy if exists "notes_games_insert_own" on public.notes_games;
drop policy if exists "notes_games_update_own" on public.notes_games;
drop policy if exists "notes_games_delete_own" on public.notes_games;
commit;

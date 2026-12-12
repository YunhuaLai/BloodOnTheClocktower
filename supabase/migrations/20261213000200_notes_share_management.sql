begin;
create or replace function public.list_notes_shares()
returns table(token text, game_id text, scope text, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select s.token,s.game_id,case when s.data->>'type'='botc-truth' then 'truth'
    when s.data->>'scope' in ('public','full') then s.data->>'scope' else 'legacy' end,
    s.created_at,s.expires_at
  from public.notes_shares s where s.user_id=auth.uid() and s.expires_at>now()
    and (auth.jwt()->>'is_anonymous') is distinct from 'true'
  order by s.created_at desc
$$;
create or replace function public.revoke_notes_share(share_token text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  delete from public.notes_shares where user_id=auth.uid() and token=share_token
    and (auth.jwt()->>'is_anonymous') is distinct from 'true';
  return found;
end $$;
revoke all on function public.list_notes_shares(), public.revoke_notes_share(text) from public,anon;
grant execute on function public.list_notes_shares(), public.revoke_notes_share(text) to authenticated;
commit;

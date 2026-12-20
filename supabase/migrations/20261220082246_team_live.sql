-- Broadcast an invalidation only. Never put account, team, vote or message data
-- on this public channel. The original RPC remains the sole source of truth.
create function team_private.notify_lobby_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('team_private.notified',true) is distinct from 'yes' then
    perform set_config('team_private.notified','yes',true);
    begin
      perform realtime.send('{}'::jsonb,'changed','team-lobby-v1',false);
    exception when others then
      -- A Realtime outage must not prevent a signup or a vote.
      raise warning 'lobby notification unavailable (%)',sqlstate;
    end;
  end if;
  return null;
end;
$$;
revoke all on function team_private.notify_lobby_change() from public, anon, authenticated;

create trigger lobby_changed after insert or update or delete on team_private.teams
  for each row execute function team_private.notify_lobby_change();
create trigger lobby_changed after insert or update or delete on team_private.members
  for each row execute function team_private.notify_lobby_change();
create trigger lobby_changed after insert or update or delete on team_private.messages
  for each row execute function team_private.notify_lobby_change();
create trigger lobby_changed after insert or update or delete on team_private.rounds
  for each row execute function team_private.notify_lobby_change();
create trigger lobby_changed after insert or update or delete on team_private.crew_members
  for each row execute function team_private.notify_lobby_change();
create trigger lobby_changed after insert or update or delete on team_private.crews
  for each row execute function team_private.notify_lobby_change();
create trigger lobby_changed after insert or update or delete on team_private.schedule
  for each row execute function team_private.notify_lobby_change();

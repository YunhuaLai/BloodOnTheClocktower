alter table player_private.players add column seen_at timestamptz;

create table player_private.room_invites (
  id uuid primary key default gen_random_uuid(),
  room uuid not null references public.notes_rooms(code) on delete cascade,
  friendship uuid not null references player_private.links(id) on delete cascade,
  receiver uuid not null references player_private.players(owner_id) on delete cascade,
  sent_at timestamptz not null default now(),
  unique(room, friendship)
);
create index room_invites_receiver on player_private.room_invites(receiver);
create index room_invites_friendship on player_private.room_invites(friendship);
alter table player_private.room_invites enable row level security;
revoke all on player_private.room_invites from public, anon, authenticated;

create function player_private.room_social(op text, target uuid, room_code uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  destination uuid;
begin
  if me is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise exception 'account required';
  end if;
  if op = 'pulse' then
    update player_private.players set seen_at = now()
      where owner_id = me and (seen_at is null or seen_at < now() - interval '15 seconds');
    return jsonb_build_object(
      'friends',coalesce((select jsonb_agg(jsonb_build_object(
        'id',l.id,'name',p.nickname,'online',coalesce(p.seen_at > now() - interval '90 seconds',false)
      ) order by p.seen_at > now() - interval '90 seconds' desc nulls last,p.nickname,l.id)
      from player_private.links l join player_private.players p
        on p.owner_id = case when l.sender = me then l.recipient else l.sender end
      where l.accepted and me in (l.sender,l.recipient)), '[]'::jsonb),
      'invites',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',p.nickname)
        order by i.sent_at desc)
        from player_private.room_invites i
        join public.notes_rooms r on r.code=i.room
        join player_private.players p on p.owner_id=r.host
        where i.receiver=me and r.expires>now() and i.sent_at>now()-interval '10 minutes'),
        '[]'::jsonb));
  elsif op = 'invite' then
    insert into player_private.room_invites(room,friendship,receiver)
      select r.code,l.id,case when l.sender=me then l.recipient else l.sender end
      from public.notes_rooms r cross join player_private.links l
      where r.code=room_code and r.host=me and r.expires>now()
        and l.id=target and l.accepted and me in (l.sender,l.recipient)
      on conflict(room,friendship) do update set id=gen_random_uuid(),sent_at=now()
        where player_private.room_invites.sent_at <= now()-interval '10 minutes';
    if not found then return '{"error":"邀请已发送，或房间与好友关系已失效"}'; end if;
    return '{"ok":true}';
  elsif op in ('join','decline') then
    delete from player_private.room_invites i using public.notes_rooms r
      where i.id=target and i.receiver=me and i.room=r.code
        and r.expires>now() and i.sent_at>now()-interval '10 minutes'
      returning i.room into destination;
    if not found then return '{"error":"邀请已失效，请让房主重新邀请"}'; end if;
    if op='join' then return jsonb_build_object('room',destination); end if;
    return '{"ok":true}';
  end if;
  raise exception 'invalid action';
end $$;

create function public.player_room_social(op text, target uuid default null, room_code uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select player_private.room_social($1,$2,$3);
$$;
revoke execute on function player_private.room_social(text,uuid,uuid), public.player_room_social(text,uuid,uuid) from public,anon;
grant execute on function player_private.room_social(text,uuid,uuid), public.player_room_social(text,uuid,uuid) to authenticated;

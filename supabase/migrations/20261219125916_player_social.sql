create schema player_private;
revoke all on schema player_private from public, anon, authenticated;
grant usage on schema player_private to authenticated;

create table player_private.players (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  code text unique not null default upper(left(replace(gen_random_uuid()::text,'-',''),12)),
  nickname text not null check (length(nickname) between 1 and 20 and nickname ~ '[^[:space:]]'),
  bio text not null check (length(bio) <= 80)
);
create table player_private.links (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references player_private.players on delete cascade,
  recipient uuid not null references player_private.players on delete cascade,
  accepted boolean not null default false,
  created_at timestamptz not null default now(),
  check (sender <> recipient)
);
create unique index player_pair on player_private.links (least(sender,recipient), greatest(sender,recipient));
create index on player_private.links(sender);
create index on player_private.links(recipient);
alter table player_private.players enable row level security;
alter table player_private.links enable row level security;
revoke all on all tables in schema player_private from public, anon, authenticated;

create function player_private.social(op text, target text, nickname text, signature text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  peer uuid;
begin
  if me is null then raise exception 'Authentication required'; end if;
  if op = 'save' then
    insert into player_private.players(owner_id,nickname,bio)
      values(me,btrim(nickname),btrim(signature))
      on conflict(owner_id) do update set nickname = excluded.nickname, bio = excluded.bio;
  elsif op = 'send' then
    select owner_id into peer from player_private.players where code = upper(btrim(target));
    if peer is null then return '{"error":"未找到该好友码"}'; end if;
    if peer = me then return '{"error":"不能添加自己"}'; end if;
    insert into player_private.links(sender,recipient) values(me,peer) on conflict do nothing;
    if not found then return '{"error":"已有申请或已是好友，请刷新列表"}'; end if;
  elsif op in ('accept','decline','cancel','remove') then
    if op = 'accept' then
      update player_private.links set accepted = true
        where id = target::uuid and recipient = me and not accepted;
    else
      delete from player_private.links where id = target::uuid and (
        (op = 'decline' and recipient = me and not accepted) or
        (op = 'cancel' and sender = me and not accepted) or
        (op = 'remove' and me in (sender,recipient) and accepted));
    end if;
    if not found then return '{"error":"关系已变化，请刷新列表"}'; end if;
  elsif op is distinct from 'load' then
    raise exception 'Invalid action';
  end if;
  return jsonb_build_object(
    'profile', (select jsonb_build_object('name',p.nickname,'bio',p.bio,'code',p.code)
      from player_private.players p where p.owner_id = me),
    'links', coalesce((select jsonb_agg(jsonb_build_object(
      'id',l.id,'name',p.nickname,'bio',p.bio,
      'state',case when l.accepted then 'friend' when l.sender = me then 'sent' else 'received' end
    ) order by l.created_at desc)
    from player_private.links l join player_private.players p
      on p.owner_id = case when l.sender = me then l.recipient else l.sender end
    where me in (l.sender,l.recipient)), '[]'::jsonb));
end;
$$;

create function public.player_social(op text, target text, nickname text, signature text)
returns jsonb language sql security invoker set search_path = '' as $$
  select player_private.social($1,$2,$3,$4);
$$;
revoke execute on function player_private.social(text,text,text,text), public.player_social(text,text,text,text) from public, anon;
grant execute on function player_private.social(text,text,text,text), public.player_social(text,text,text,text) to authenticated;

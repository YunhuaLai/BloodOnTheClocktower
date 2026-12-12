begin;
-- Anonymous Auth sessions also have the authenticated role.
create or replace function public.notes_require_account() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then
    raise exception 'permanent account required';
  end if;
  return new;
end $$;
drop trigger if exists permanent_only on public.notes_games;
create trigger permanent_only before insert or update on public.notes_games
for each row execute function public.notes_require_account();
drop trigger if exists permanent_only on public.notes_shares;
create trigger permanent_only before insert or update on public.notes_shares
for each row execute function public.notes_require_account();

create table if not exists public.notes_rooms(
  code uuid primary key default gen_random_uuid(),
  host uuid not null references auth.users on delete cascade,
  board jsonb not null check(octet_length(board::text)<32768),
  expires timestamptz not null default now()+interval '24 hours',
  seen timestamptz not null default now()
);
create table if not exists public.notes_seats(
  room uuid references public.notes_rooms on delete cascade,
  member uuid not null references auth.users on delete cascade,
  seat int not null,
  memo text not null default '' check(length(memo)<=10000),
  primary key(room,seat), unique(room,member)
);
create table if not exists public.notes_profiles(
  owner uuid primary key references auth.users on delete cascade,
  profiles jsonb not null check(jsonb_typeof(profiles)='array' and octet_length(profiles::text)<262144),
  revision int not null default 1
);
alter table public.notes_rooms enable row level security;
alter table public.notes_seats enable row level security;
alter table public.notes_profiles enable row level security;
revoke all on public.notes_rooms,public.notes_seats,public.notes_profiles from public,anon,authenticated;

create or replace function public.notes_profiles_sync(expected int default null, entries jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); r public.notes_profiles;
begin
  if u is null or auth.jwt()->>'is_anonymous'='true' then raise exception 'account required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('profiles:'||u::text,0));
  select * into r from public.notes_profiles where owner=u;
  if entries is not null then
    if expected is distinct from coalesce(r.revision,0) then raise exception 'conflict'; end if;
    insert into public.notes_profiles values(u,entries,expected+1)
      on conflict(owner) do update set profiles=entries, revision=expected+1 returning * into r;
  end if;
  return jsonb_build_object('revision',coalesce(r.revision,0),'entries',coalesce(r.profiles,'[]'));
end $$;

create or replace function public.notes_room(action text, invitation uuid default null,
  snapshot jsonb default null, chosen int default null, message text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); r public.notes_rooms; mine public.notes_seats;
begin
  if action in ('create','publish','close') then
    if u is null or auth.jwt()->>'is_anonymous'='true' then raise exception 'account required'; end if;
    if action='close' then
      delete from public.notes_rooms where code=invitation and host=u;
      if not found then raise exception 'unavailable'; end if;
      return 'true'::jsonb;
    end if;
    -- Reconstruct only the fields used by the public screen.
    snapshot:=jsonb_build_object('day',(snapshot->>'day')::boolean,'number',(snapshot->>'number')::int,
      'highest',(snapshot->>'highest')::int,'threshold',(snapshot->>'threshold')::int,
      'end',(snapshot->>'end')::bigint,'left',(snapshot->>'left')::bigint,
      'nomination',case when snapshot->'nomination'->>'to' is not null then
        jsonb_build_object('from',(snapshot#>>'{nomination,from}')::int,'to',(snapshot#>>'{nomination,to}')::int,
          'votes',(snapshot#>>'{nomination,votes}')::int) end,
      'players',(select jsonb_agg(jsonb_build_object('seat',(p->>'seat')::int,'name',left(p->>'name',80),
        'dead',(p->>'dead')::boolean,'vote',(p->>'vote')::boolean)) from jsonb_array_elements(snapshot->'players') p));
    if snapshot->'players'='null' then raise exception 'empty board'; end if;
    if action='create' then
      perform pg_advisory_xact_lock(hashtextextended('rooms:'||u::text,0));
      delete from public.notes_rooms where expires<=now();
      if (select count(*) from public.notes_rooms where host=u)>=10 then raise exception 'room limit'; end if;
      insert into public.notes_rooms(host,board) values(u,snapshot) returning * into r;
    else
      update public.notes_rooms set board=snapshot,seen=now()
        where code=invitation and host=u and expires>now() returning * into r;
      if not found then raise exception 'unavailable'; end if;
    end if;
    return to_jsonb(r.code);
  end if;
  select * into r from public.notes_rooms where code=invitation and expires>now();
  if not found then raise exception 'unavailable'; end if;
  if action='read' then
    return jsonb_build_object('board',r.board,'online',r.seen>now()-interval '35 seconds',
      'taken',coalesce((select jsonb_agg(seat) from public.notes_seats where room=r.code),'[]'));
  end if;
  if u is null then raise exception 'identity required'; end if;
  if action='claim' and r.board->'players' @> jsonb_build_array(jsonb_build_object('seat',chosen)) then
    insert into public.notes_seats(room,member,seat) values(r.code,u,chosen) on conflict(room,member) do nothing;
  elsif action='save' then
    update public.notes_seats set memo=message where room=r.code and member=u;
    if not found then raise exception 'no seat'; end if;
  elsif action<>'mine' then raise exception 'invalid action'; end if;
  select * into mine from public.notes_seats where room=r.code and member=u;
  return jsonb_build_object('seat',mine.seat,'memo',mine.memo);
end $$;
revoke all on function public.notes_room(text,uuid,jsonb,int,text), public.notes_profiles_sync(int,jsonb) from public,anon,authenticated;
grant execute on function public.notes_room(text,uuid,jsonb,int,text) to anon,authenticated;
grant execute on function public.notes_profiles_sync(int,jsonb) to authenticated;
commit;

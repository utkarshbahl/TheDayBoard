-- Jam scheduled listening parties (v417 BIG) + Coding problem log
-- search/filter by platform (v417 SMALL).
-- A party is a future time plus a playlist/queue snapshot. Nothing
-- starts on its own: the host starts it at the time (a few minutes
-- early is allowed), which creates/uses their Jam room and queues
-- the snapshot; everyone else then joins that room from the party.
-- Upcoming parties are plain text for signed-in people; the room
-- code is only handed out by start/join, never in the list.
-- Coding log search is count-only: the record RPC bumps counters,
-- never the query or platform chosen.

insert into public.site_settings (key, value) values
  ('jam_parties_enabled', 'true'),
  ('coding_problem_log_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_listening_parties (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 60),
  starts_at timestamptz not null,
  playlist_id uuid references public.jam_playlists(id)
    on delete set null,
  source_name text not null default ''
    check (char_length(source_name) <= 80),
  items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(items) = 'array'),
  room_code text,
  started_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists jam_listening_parties_starts_idx
  on public.jam_listening_parties (starts_at)
  where cancelled_at is null;
create index if not exists jam_listening_parties_host_idx
  on public.jam_listening_parties (host_id, starts_at);
alter table public.jam_listening_parties enable row level security;
revoke all on public.jam_listening_parties
  from public, anon, authenticated;

create table if not exists public.jam_party_members (
  party_id uuid not null
    references public.jam_listening_parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create index if not exists jam_party_members_user_idx
  on public.jam_party_members (user_id, joined_at desc);
alter table public.jam_party_members enable row level security;
revoke all on public.jam_party_members
  from public, anon, authenticated;

create table if not exists public.jam_party_daily (
  day date primary key,
  scheduled bigint not null default 0 check (scheduled >= 0),
  started bigint not null default 0 check (started >= 0),
  joins bigint not null default 0 check (joins >= 0)
);
alter table public.jam_party_daily enable row level security;
revoke all on public.jam_party_daily from public, anon, authenticated;

create table if not exists public.coding_problem_log_search_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.coding_problem_log_search_daily
  enable row level security;
revoke all on public.coding_problem_log_search_daily
  from public, anon, authenticated;

create or replace function public.jam_parties_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_parties_enabled' and value = 'false');
$$;
revoke all on function public.jam_parties_enabled()
  from public, anon, authenticated;

-- Schedule a party. Source is either one of your playlists (owner
-- or editor, copied now so later playlist edits do not change the
-- party) or a queue snapshot sent by the client. Limits mirror
-- LISTENING.parties in scripts/config.js.
create or replace function public.create_jam_party(
  p_title text, p_starts_at timestamptz,
  p_playlist_id uuid default null, p_items jsonb default null)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_items jsonb := '[]'::jsonb;
  v_source text := '';
  v_row public.jam_listening_parties%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.jam_parties_enabled() then
    raise exception 'Listening parties are currently turned off';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 60 then
    raise exception 'Give the party a name';
  end if;
  if p_starts_at is null or p_starts_at <= now()
      or p_starts_at > now() + interval '30 days' then
    raise exception 'Pick a time in the next 30 days';
  end if;
  if (select count(*) from public.jam_listening_parties
      where host_id = v_me and cancelled_at is null
        and started_at is null and starts_at > now()) >= 5 then
    raise exception 'You already have 5 parties coming up';
  end if;
  if p_playlist_id is not null then
    if not public.can_edit_jam_playlist(p_playlist_id) then
      raise exception 'That playlist is not yours';
    end if;
    select name into v_source from public.jam_playlists
      where id = p_playlist_id;
    select coalesce(jsonb_agg(jsonb_build_object(
        'provider', 'youtube', 'video_id', video_id,
        'track_url', track_url, 'track_title', track_title,
        'track_subtitle', track_subtitle,
        'track_thumbnail', track_thumbnail,
        'duration_seconds', duration_seconds)
        order by position), '[]'::jsonb)
      into v_items
      from public.jam_playlist_items
      where playlist_id = p_playlist_id;
  elsif p_items is not null and jsonb_typeof(p_items) = 'array' then
    v_source := 'Room queue';
    select coalesce(jsonb_agg(clean order by ord), '[]'::jsonb)
      into v_items
      from (
        select ord, jsonb_build_object(
          'provider', 'youtube',
          'video_id', nullif(left(coalesce(item->>'video_id', ''), 32), ''),
          'track_url', left(item->>'track_url', 500),
          'track_title',
            nullif(left(coalesce(item->>'track_title', ''), 300), ''),
          'track_subtitle',
            nullif(left(coalesce(item->>'track_subtitle', ''), 300), ''),
          'track_thumbnail',
            nullif(left(coalesce(item->>'track_thumbnail', ''), 1000), ''),
          'duration_seconds',
            case when (item->>'duration_seconds') ~ '^\d{1,7}$'
              then (item->>'duration_seconds')::integer end) as clean
        from jsonb_array_elements(p_items)
          with ordinality as t(item, ord)
        where coalesce(item->>'track_url', '') <> ''
          and char_length(item->>'track_url') <= 500
      ) page;
  end if;
  if jsonb_array_length(v_items) < 1 then
    raise exception 'Pick a playlist or queue with songs in it';
  end if;
  if jsonb_array_length(v_items) > 500 then
    raise exception 'That is too many songs for one party';
  end if;
  insert into public.jam_listening_parties
    (host_id, title, starts_at, playlist_id, source_name, items)
  values (v_me, v_title, p_starts_at, p_playlist_id,
          coalesce(v_source, ''), v_items)
  returning * into v_row;
  insert into public.jam_party_daily (day, scheduled)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set scheduled = public.jam_party_daily.scheduled + 1;
  perform public.bump_lifetime_stat('jam_parties_scheduled');
  return jsonb_build_object('id', v_row.id, 'title', v_row.title,
    'startsAt', v_row.starts_at);
end;
$$;
revoke all on function
  public.create_jam_party(text, timestamptz, uuid, jsonb)
  from public, anon;
grant execute on function
  public.create_jam_party(text, timestamptz, uuid, jsonb)
  to authenticated;

-- Plain-text upcoming list for signed-in people: parties still to
-- start (kept visible a few hours past their time so a late host
-- can still start) and parties already live in a room. No room
-- code and no counts are returned; members are @usernames only.
create or replace function public.list_jam_parties()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.jam_parties_enabled() then
    return jsonb_build_object('parties', '[]'::jsonb);
  end if;
  return jsonb_build_object('parties', coalesce((
    select jsonb_agg(entry order by starts_at, created_at)
    from (
      select p.starts_at, p.created_at, jsonb_build_object(
        'id', p.id, 'title', p.title, 'startsAt', p.starts_at,
        'sourceName', p.source_name,
        'hostUsername', coalesce(hp.username, ''),
        'isHost', p.host_id = v_me,
        'started', p.started_at is not null,
        'roomLive', exists (select 1 from public.listening_rooms r
          where r.code = p.room_code and r.expires_at > now()),
        'members', coalesce((
          select jsonb_agg(coalesce(mp.username, '')
            order by m.joined_at)
          from public.jam_party_members m
          left join public.user_profiles mp on mp.id = m.user_id
          where m.party_id = p.id), '[]'::jsonb)) as entry
      from public.jam_listening_parties p
      left join public.user_profiles hp on hp.id = p.host_id
      where p.cancelled_at is null
        and ((p.started_at is null
              and p.starts_at > now() - interval '3 hours'
              and p.starts_at <= now() + interval '30 days')
          or (p.started_at is not null
              and p.started_at > now() - interval '3 hours'
              and exists (select 1 from public.listening_rooms r
                where r.code = p.room_code
                  and r.expires_at > now())))
    ) page), '[]'::jsonb));
end;
$$;
revoke all on function public.list_jam_parties() from public, anon;
grant execute on function public.list_jam_parties() to authenticated;

-- Host starts the party at its time (up to 5 minutes early, up to
-- 3 hours late). Creates the host's room if they do not have one,
-- queues the snapshot, and hands back the room code. Starting an
-- already-live party just returns its room.
create or replace function public.start_jam_party(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_party public.jam_listening_parties%rowtype;
  v_room public.listening_rooms%rowtype;
  v_name text;
  v_base double precision;
  v_queued integer := 0;
  v_first boolean;
  new_code text;
  attempt integer;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.jam_parties_enabled() then
    raise exception 'Listening parties are currently turned off';
  end if;
  select * into v_party from public.jam_listening_parties
    where id = p_id for update;
  if not found or v_party.cancelled_at is not null then
    raise exception 'That party is no longer on';
  end if;
  if v_party.host_id <> v_me then
    raise exception 'Only the host can start this party';
  end if;
  if now() < v_party.starts_at - interval '5 minutes' then
    raise exception 'This party has not reached its time yet';
  end if;
  if v_party.started_at is null
      and now() > v_party.starts_at + interval '3 hours' then
    raise exception 'This party time has passed';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_me::text, 0));
  select * into v_room from public.listening_rooms
    where code = v_party.room_code and expires_at > now();
  if not found then
    select * into v_room from public.listening_rooms
      where host_id = v_me and expires_at > now()
      order by created_at desc limit 1;
  end if;
  if not found then
    select '@' || username into v_name from public.user_profiles
      where id = v_me;
    for attempt in 1..20 loop
      new_code := lpad((floor(random() * 1000000))::integer::text,
        6, '0');
      begin
        insert into public.listening_rooms
          (code, host_id, host_name, expires_at, is_public)
        values (new_code, v_me, coalesce(v_name, 'Listener'),
          now() + interval '60 minutes', false)
        returning * into v_room;
        exit;
      exception when unique_violation then
        select * into v_room from public.listening_rooms
          where host_id = v_me and expires_at > now()
          order by created_at desc limit 1;
        if found then exit; end if;
      end;
    end loop;
    if v_room.code is null then
      raise exception 'Could not create a room right now';
    end if;
  end if;
  v_first := v_party.started_at is null;
  if v_first or v_party.room_code is distinct from v_room.code then
    select coalesce(max(sort_order),
      extract(epoch from now()) * 1000) into v_base
      from public.listening_queue where room_code = v_room.code;
    select '@' || username into v_name from public.user_profiles
      where id = v_me;
    insert into public.listening_queue
      (room_code, added_by, added_by_name, provider, video_id,
       track_url, track_title, track_subtitle, track_thumbnail,
       duration_seconds, sort_order)
    select v_room.code, v_me, coalesce(v_name, 'Listener'),
      'youtube', nullif(item->>'video_id', ''), item->>'track_url',
      nullif(item->>'track_title', ''),
      nullif(item->>'track_subtitle', ''),
      nullif(item->>'track_thumbnail', ''),
      case when (item->>'duration_seconds') ~ '^\d{1,7}$'
        then (item->>'duration_seconds')::integer end,
      v_base + ord * 1000
    from jsonb_array_elements(v_party.items)
      with ordinality as t(item, ord)
    where coalesce(item->>'track_url', '') <> ''
    on conflict do nothing;
    get diagnostics v_queued = row_count;
  end if;
  update public.jam_listening_parties
     set room_code = v_room.code,
         started_at = coalesce(started_at, now())
   where id = p_id;
  insert into public.jam_party_members (party_id, user_id)
  values (p_id, v_me) on conflict do nothing;
  if v_first then
    insert into public.jam_party_daily (day, started)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set started = public.jam_party_daily.started + 1;
    perform public.bump_lifetime_stat('jam_parties_started');
  end if;
  return jsonb_build_object('roomCode', v_room.code,
    'queued', v_queued, 'title', v_party.title);
end;
$$;
revoke all on function public.start_jam_party(uuid) from public, anon;
grant execute on function public.start_jam_party(uuid)
  to authenticated;

-- Join a started party: records you as a member and hands back the
-- room code. Before the host starts there is nothing to join.
create or replace function public.join_jam_party(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_party public.jam_listening_parties%rowtype;
  v_inserted integer;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.jam_parties_enabled() then
    raise exception 'Listening parties are currently turned off';
  end if;
  select * into v_party from public.jam_listening_parties
    where id = p_id;
  if not found or v_party.cancelled_at is not null then
    raise exception 'That party is no longer on';
  end if;
  if v_party.started_at is null or v_party.room_code is null
      or not exists (select 1 from public.listening_rooms
        where code = v_party.room_code and expires_at > now()) then
    raise exception 'The host has not started this party yet';
  end if;
  insert into public.jam_party_members (party_id, user_id)
  values (p_id, v_me) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 and v_party.host_id <> v_me then
    insert into public.jam_party_daily (day, joins)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set joins = public.jam_party_daily.joins + 1;
    perform public.bump_lifetime_stat('jam_party_joins');
  end if;
  return jsonb_build_object('roomCode', v_party.room_code,
    'title', v_party.title);
end;
$$;
revoke all on function public.join_jam_party(uuid) from public, anon;
grant execute on function public.join_jam_party(uuid)
  to authenticated;

-- Host can cancel before the party starts, even if parties are off.
create or replace function public.cancel_jam_party(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  update public.jam_listening_parties
     set cancelled_at = now()
   where id = p_id and host_id = v_me
     and started_at is null and cancelled_at is null;
end;
$$;
revoke all on function public.cancel_jam_party(uuid)
  from public, anon;
grant execute on function public.cancel_jam_party(uuid)
  to authenticated;

create or replace function public.admin_jam_party_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'partiesScheduled',
      public.lifetime_stat('jam_parties_scheduled'),
    'partiesScheduledToday', coalesce((select scheduled
      from public.jam_party_daily where day = ist_today), 0),
    'partiesUpcomingNow', (select count(*)
      from public.jam_listening_parties
      where cancelled_at is null and started_at is null
        and starts_at > now()),
    'partiesStarted', public.lifetime_stat('jam_parties_started'),
    'partiesStartedToday', coalesce((select started
      from public.jam_party_daily where day = ist_today), 0),
    'partyJoins', public.lifetime_stat('jam_party_joins'),
    'partyJoinsToday', coalesce((select joins
      from public.jam_party_daily where day = ist_today), 0),
    'partyHosts', (select count(distinct host_id)
      from public.jam_listening_parties));
end;
$$;
revoke all on function public.admin_jam_party_stats()
  from public, anon;
grant execute on function public.admin_jam_party_stats()
  to authenticated;

create or replace function public.record_coding_problem_log_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_problem_log_enabled',
                           'coding_problem_log_search_enabled')
               and value = 'false') then
    raise exception 'Problem log search is currently turned off';
  end if;
  insert into public.coding_problem_log_search_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.coding_problem_log_search_daily.uses + 1;
  perform public.bump_lifetime_stat('coding_problem_log_searches');
end;
$$;
revoke all on function public.record_coding_problem_log_search()
  from public, anon;
grant execute on function public.record_coding_problem_log_search()
  to authenticated;

create or replace function public.admin_coding_problem_log_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'problemLogSearches',
      public.lifetime_stat('coding_problem_log_searches'),
    'problemLogSearchesToday', coalesce((select uses
      from public.coding_problem_log_search_daily
      where day = ist_today), 0));
end;
$$;
revoke all on function
  public.admin_coding_problem_log_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_problem_log_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

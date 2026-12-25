-- Jam playlists + message drafts toggle/stats (v398).
-- Playlists: personal named song lists. Save a room queue or its
-- recently played, list your own, queue-all into any room you are
-- in, rename/delete, and share by code: another signed-in user
-- enters the code to import a copy into their own playlists.
-- Own rows only (RLS select); every write goes through an RPC that
-- checks the Admin toggle (and room membership for queue-all).
-- Message drafts stay on the device only: no draft text is ever
-- stored here, only a count (once per chat per visit, deduped by
-- the client) for Admin stats. Lifetime counters only ever bump.

insert into public.site_settings (key, value) values
  ('jam_playlists_enabled', 'true'),
  ('private_message_drafts_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  share_code text not null unique
    check (share_code ~ '^[A-Z0-9]{8}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jam_playlists_owner_idx
  on public.jam_playlists (owner_id, created_at desc);

create table if not exists public.jam_playlist_items (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null
    references public.jam_playlists(id) on delete cascade,
  position integer not null check (position >= 0),
  provider text not null check (provider in ('youtube')),
  video_id text check (video_id is null or char_length(video_id) <= 32),
  track_url text not null check (char_length(track_url) <= 500),
  track_title text check (track_title is null or char_length(track_title) <= 300),
  track_subtitle text check (track_subtitle is null or char_length(track_subtitle) <= 300),
  track_thumbnail text check (track_thumbnail is null or char_length(track_thumbnail) <= 1000),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  created_at timestamptz not null default now(),
  unique (playlist_id, position)
);
create index if not exists jam_playlist_items_playlist_idx
  on public.jam_playlist_items (playlist_id, position);

alter table public.jam_playlists enable row level security;
alter table public.jam_playlist_items enable row level security;
revoke all on public.jam_playlists from public, anon;
revoke all on public.jam_playlist_items from public, anon;
grant select on public.jam_playlists to authenticated;
grant select on public.jam_playlist_items to authenticated;
revoke insert, update, delete on public.jam_playlists from authenticated;
revoke insert, update, delete on public.jam_playlist_items from authenticated;
drop policy if exists "Own Jam playlists only" on public.jam_playlists;
create policy "Own Jam playlists only" on public.jam_playlists
  for select to authenticated
  using (owner_id = (select auth.uid()));
drop policy if exists "Own Jam playlist items only" on public.jam_playlist_items;
create policy "Own Jam playlist items only" on public.jam_playlist_items
  for select to authenticated
  using (exists (select 1 from public.jam_playlists p
                 where p.id = playlist_id
                   and p.owner_id = (select auth.uid())));

create table if not exists public.jam_playlist_daily (
  day date primary key,
  created bigint not null default 0 check (created >= 0),
  loaded bigint not null default 0 check (loaded >= 0),
  imported bigint not null default 0 check (imported >= 0)
);
alter table public.jam_playlist_daily enable row level security;
revoke all on public.jam_playlist_daily from public, anon, authenticated;

create table if not exists public.message_draft_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.message_draft_daily enable row level security;
revoke all on public.message_draft_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_playlists_created', 0),
  ('jam_playlists_loaded', 0),
  ('jam_playlists_imported', 0),
  ('message_drafts_saved', 0)
on conflict (stat_key) do nothing;

create or replace function public.jam_playlists_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_playlists_enabled' and value = 'false');
$$;
revoke all on function public.jam_playlists_enabled() from public, anon;
grant execute on function public.jam_playlists_enabled() to authenticated;

-- maxItems mirrors LISTENING.playlists.maxItems in scripts/config.js.
create or replace function public.create_jam_playlist(
  p_name text, p_items jsonb)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_id uuid; v_code text; v_count integer; v_name text := btrim(coalesce(p_name, ''));
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the playlist a name first'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 then
    raise exception 'There are no songs to save yet'; end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'That playlist is too long to save'; end if;
  loop
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from public.jam_playlists
                          where share_code = v_code);
  end loop;
  insert into public.jam_playlists (owner_id, name, share_code)
  values ((select auth.uid()), v_name, v_code) returning id into v_id;
  insert into public.jam_playlist_items
    (playlist_id, position, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds)
  select v_id, (row_number() over (order by ord)) - 1, 'youtube',
    nullif(left(item->>'video_id', 32), ''),
    left(item->>'track_url', 500),
    nullif(left(item->>'track_title', 300), ''),
    nullif(left(item->>'track_subtitle', 300), ''),
    nullif(left(item->>'track_thumbnail', 1000), ''),
    case when (item->>'duration_seconds') ~ '^\d+$'
      then (item->>'duration_seconds')::integer end
  from (
    select distinct on (coalesce(item->>'video_id', ''), item->>'track_url')
      item, ord
    from jsonb_array_elements(p_items) with ordinality as t(item, ord)
    where coalesce(item->>'track_url', '') <> ''
    order by coalesce(item->>'video_id', ''), item->>'track_url', ord
  ) deduped;
  select count(*) into v_count from public.jam_playlist_items
  where playlist_id = v_id;
  if v_count < 1 then raise exception 'There are no songs to save yet'; end if;
  insert into public.jam_playlist_daily (day, created)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set created = public.jam_playlist_daily.created + 1;
  perform public.bump_lifetime_stat('jam_playlists_created');
  return jsonb_build_object('id', v_id, 'name', v_name,
    'shareCode', v_code, 'count', v_count);
end; $$;
revoke all on function public.create_jam_playlist(text, jsonb) from public, anon;
grant execute on function public.create_jam_playlist(text, jsonb) to authenticated;

create or replace function public.rename_jam_playlist(
  p_id uuid, p_name text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Give the playlist a name first'; end if;
  update public.jam_playlists
  set name = btrim(p_name), updated_at = now()
  where id = p_id and owner_id = (select auth.uid());
  if not found then raise exception 'That playlist is not yours'; end if;
end; $$;
revoke all on function public.rename_jam_playlist(uuid, text) from public, anon;
grant execute on function public.rename_jam_playlist(uuid, text) to authenticated;

create or replace function public.delete_jam_playlist(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  delete from public.jam_playlists
  where id = p_id and owner_id = (select auth.uid());
  if not found then raise exception 'That playlist is not yours'; end if;
end; $$;
revoke all on function public.delete_jam_playlist(uuid) from public, anon;
grant execute on function public.delete_jam_playlist(uuid) to authenticated;

-- Queue-all into a room you are in. Songs already queued are
-- skipped by the queue duplicate index; returns how many landed.
create or replace function public.load_jam_playlist(
  p_id uuid, p_room_code text)
returns integer language plpgsql security definer
set search_path = public as $$
declare v_name text; v_base double precision; v_queued integer;
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  if not exists (select 1 from public.jam_playlists
                 where id = p_id and owner_id = (select auth.uid())) then
    raise exception 'That playlist is not yours'; end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first'; end if;
  select '@' || username into v_name from public.user_profiles
  where id = (select auth.uid());
  select coalesce(max(sort_order),
    extract(epoch from now()) * 1000) into v_base
  from public.listening_queue where room_code = p_room_code;
  insert into public.listening_queue
    (room_code, added_by, added_by_name, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds,
     sort_order)
  select p_room_code, (select auth.uid()), coalesce(v_name, 'Listener'),
    provider, video_id, track_url, track_title, track_subtitle,
    track_thumbnail, duration_seconds, v_base + (position + 1) * 1000
  from public.jam_playlist_items where playlist_id = p_id
  order by position
  on conflict do nothing;
  get diagnostics v_queued = row_count;
  insert into public.jam_playlist_daily (day, loaded)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set loaded = public.jam_playlist_daily.loaded + 1;
  perform public.bump_lifetime_stat('jam_playlists_loaded');
  return v_queued;
end; $$;
revoke all on function public.load_jam_playlist(uuid, text) from public, anon;
grant execute on function public.load_jam_playlist(uuid, text) to authenticated;

-- Import by share code: copies the playlist into your own list.
-- Your own code just returns your playlist (no copy, no count).
create or replace function public.import_jam_playlist(p_code text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_src public.jam_playlists%rowtype; v_id uuid; v_code text; v_count integer;
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  select * into v_src from public.jam_playlists
  where share_code = upper(btrim(coalesce(p_code, '')));
  if v_src.id is null then
    raise exception 'No playlist with that code'; end if;
  select count(*) into v_count from public.jam_playlist_items
  where playlist_id = v_src.id;
  if v_src.owner_id = (select auth.uid()) then
    return jsonb_build_object('id', v_src.id, 'name', v_src.name,
      'shareCode', v_src.share_code, 'count', v_count, 'own', true);
  end if;
  loop
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from public.jam_playlists
                          where share_code = v_code);
  end loop;
  insert into public.jam_playlists (owner_id, name, share_code)
  values ((select auth.uid()), v_src.name, v_code) returning id into v_id;
  insert into public.jam_playlist_items
    (playlist_id, position, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds)
  select v_id, position, provider, video_id, track_url,
    track_title, track_subtitle, track_thumbnail, duration_seconds
  from public.jam_playlist_items where playlist_id = v_src.id;
  insert into public.jam_playlist_daily (day, imported)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set imported = public.jam_playlist_daily.imported + 1;
  perform public.bump_lifetime_stat('jam_playlists_imported');
  return jsonb_build_object('id', v_id, 'name', v_src.name,
    'shareCode', v_code, 'count', v_count, 'own', false);
end; $$;
revoke all on function public.import_jam_playlist(text) from public, anon;
grant execute on function public.import_jam_playlist(text) to authenticated;

create or replace function public.admin_jam_playlist_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'playlistsCreated', public.lifetime_stat('jam_playlists_created'),
    'playlistsCreatedToday', coalesce((select created
      from public.jam_playlist_daily where day = ist_today), 0),
    'playlistsNow', (select count(*) from public.jam_playlists),
    'playlistSongsNow', (select count(*) from public.jam_playlist_items),
    'playlistPeople', (select count(distinct owner_id)
      from public.jam_playlists),
    'playlistsLoaded', public.lifetime_stat('jam_playlists_loaded'),
    'playlistsLoadedToday', coalesce((select loaded
      from public.jam_playlist_daily where day = ist_today), 0),
    'playlistsImported', public.lifetime_stat('jam_playlists_imported'),
    'playlistsImportedToday', coalesce((select imported
      from public.jam_playlist_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_jam_playlist_stats() from public, anon;
grant execute on function public.admin_jam_playlist_stats() to authenticated;

-- Drafts: count only, never the text (it never leaves the device).
create or replace function public.record_message_draft_saved()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_drafts_enabled'
               and value = 'false') then
    raise exception 'Message drafts are currently turned off'; end if;
  insert into public.message_draft_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.message_draft_daily.uses + 1;
  perform public.bump_lifetime_stat('message_drafts_saved');
end; $$;
revoke all on function public.record_message_draft_saved() from public, anon;
grant execute on function public.record_message_draft_saved() to authenticated;

create or replace function public.admin_message_draft_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'draftsSaved', public.lifetime_stat('message_drafts_saved'),
    'draftsSavedToday', coalesce((select uses
      from public.message_draft_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_message_draft_stats() from public, anon;
grant execute on function public.admin_message_draft_stats() to authenticated;

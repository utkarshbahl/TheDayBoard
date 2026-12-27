-- Jam collaborative playlist editing (v410 BIG) + Academics
-- timetable .ics export count (v410 SMALL).
-- Collab: a playlist owner invites editors by @username; editors
-- can see the playlist, add/remove songs and queue it into a room.
-- Owner keeps rename/delete/invite/remove-editor; an editor can
-- leave. RLS select is owner-or-editor; every write is RPC-only.
-- Export: the .ics file is built on the device (weekly classes,
-- no reminders); only an anonymous count is recorded here.
-- Lifetime counters only ever bump.

insert into public.site_settings (key, value) values
  ('jam_playlist_collab_enabled', 'true'),
  ('timetable_export_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_playlist_editors (
  playlist_id uuid not null
    references public.jam_playlists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  added_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (playlist_id, user_id)
);
create index if not exists jam_playlist_editors_user_idx
  on public.jam_playlist_editors (user_id, created_at desc);

create table if not exists public.jam_playlist_collab_daily (
  day date primary key,
  invites bigint not null default 0 check (invites >= 0),
  edits bigint not null default 0 check (edits >= 0)
);
create table if not exists public.timetable_export_daily (
  day date primary key,
  exports bigint not null default 0 check (exports >= 0)
);
alter table public.jam_playlist_collab_daily enable row level security;
alter table public.timetable_export_daily enable row level security;
revoke all on public.jam_playlist_collab_daily from public, anon, authenticated;
revoke all on public.timetable_export_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_playlist_editor_invites', 0),
  ('jam_playlist_collab_edits', 0),
  ('timetable_exports', 0)
on conflict (stat_key) do nothing;

create or replace function public.jam_playlist_collab_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_playlist_collab_enabled' and value = 'false');
$$;
revoke all on function public.jam_playlist_collab_enabled()
  from public, anon, authenticated;

create or replace function public.can_edit_jam_playlist(p_id uuid)
returns boolean language sql stable security definer
set search_path = public as $$
  select exists (select 1 from public.jam_playlists p
                 where p.id = p_id
                   and (p.owner_id = (select auth.uid())
                        or exists (select 1
                                   from public.jam_playlist_editors e
                                   where e.playlist_id = p.id
                                     and e.user_id = (select auth.uid()))));
$$;
revoke all on function public.can_edit_jam_playlist(uuid)
  from public, anon;
grant execute on function public.can_edit_jam_playlist(uuid)
  to authenticated;

alter table public.jam_playlist_editors enable row level security;
revoke all on public.jam_playlist_editors from public, anon;
grant select on public.jam_playlist_editors to authenticated;
revoke insert, update, delete on public.jam_playlist_editors
  from authenticated;
drop policy if exists "Playlist editors visible to owner and self"
  on public.jam_playlist_editors;
create policy "Playlist editors visible to owner and self"
  on public.jam_playlist_editors
  for select to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.jam_playlists p
                    where p.id = playlist_id
                      and p.owner_id = (select auth.uid())));

-- Playlists/items now readable by owner or invited editor.
drop policy if exists "Own Jam playlists only" on public.jam_playlists;
drop policy if exists "Owner or editor Jam playlists" on public.jam_playlists;
create policy "Owner or editor Jam playlists" on public.jam_playlists
  for select to authenticated
  using (public.can_edit_jam_playlist(id));
drop policy if exists "Own Jam playlist items only"
  on public.jam_playlist_items;
drop policy if exists "Owner or editor Jam playlist items"
  on public.jam_playlist_items;
create policy "Owner or editor Jam playlist items"
  on public.jam_playlist_items
  for select to authenticated
  using (public.can_edit_jam_playlist(playlist_id));

-- Owner/editor usernames for every playlist the caller can edit.
create or replace function public.jam_playlist_collab_info()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in required'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'isOwner', p.owner_id = me,
      'myUsername', (select username from public.user_profiles
                     where id = me),
      'ownerUsername', (select username from public.user_profiles
                        where id = p.owner_id),
      'editors', coalesce((
        select jsonb_agg(up.username order by e.created_at)
        from public.jam_playlist_editors e
        join public.user_profiles up on up.id = e.user_id
        where e.playlist_id = p.id), '[]'::jsonb)))
    from public.jam_playlists p
    where public.can_edit_jam_playlist(p.id)), '[]'::jsonb);
end; $$;
revoke all on function public.jam_playlist_collab_info()
  from public, anon;
grant execute on function public.jam_playlist_collab_info()
  to authenticated;

-- maxEditors mirrors LISTENING.playlists.collab.maxEditors.
create or replace function public.invite_jam_playlist_editor(
  p_id uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  target uuid; target_name text;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled()
     or not public.jam_playlist_collab_enabled() then
    raise exception 'Collaborative playlists are currently turned off';
  end if;
  if not exists (select 1 from public.jam_playlists
                 where id = p_id and owner_id = me) then
    raise exception 'That playlist is not yours'; end if;
  select id, username into target, target_name
  from public.user_profiles
  where lower(username) = lower(ltrim(btrim(coalesce(p_username, '')), '@'));
  if target is null then
    raise exception 'No one with that username'; end if;
  if target = me then
    raise exception 'You already own this playlist'; end if;
  if exists (select 1 from public.jam_playlist_editors
             where playlist_id = p_id and user_id = target) then
    return jsonb_build_object('username', target_name, 'already', true);
  end if;
  if (select count(*) from public.jam_playlist_editors
      where playlist_id = p_id) >= 20 then
    raise exception 'That playlist has enough editors'; end if;
  insert into public.jam_playlist_editors (playlist_id, user_id, added_by)
  values (p_id, target, me);
  insert into public.jam_playlist_collab_daily (day, invites)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set invites = public.jam_playlist_collab_daily.invites + 1;
  perform public.bump_lifetime_stat('jam_playlist_editor_invites');
  return jsonb_build_object('username', target_name, 'already', false);
end; $$;
revoke all on function public.invite_jam_playlist_editor(uuid, text)
  from public, anon;
grant execute on function public.invite_jam_playlist_editor(uuid, text)
  to authenticated;

-- Owner removes an editor; an editor removes themself (leave).
create or replace function public.remove_jam_playlist_editor(
  p_id uuid, p_username text)
returns void language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid()); target uuid;
begin
  if me is null then raise exception 'Sign in required'; end if;
  select id into target from public.user_profiles
  where lower(username) = lower(ltrim(btrim(coalesce(p_username, '')), '@'));
  if target is null then raise exception 'No one with that username'; end if;
  if target <> me and not exists (
       select 1 from public.jam_playlists
       where id = p_id and owner_id = me) then
    raise exception 'That playlist is not yours'; end if;
  delete from public.jam_playlist_editors
  where playlist_id = p_id and user_id = target;
  if not found then raise exception 'That person is not an editor'; end if;
end; $$;
revoke all on function public.remove_jam_playlist_editor(uuid, text)
  from public, anon;
grant execute on function public.remove_jam_playlist_editor(uuid, text)
  to authenticated;

-- Add songs (owner or editor). Duplicates already in the playlist
-- are skipped; returns how many landed. Editor adds are counted.
create or replace function public.add_jam_playlist_items(
  p_id uuid, p_items jsonb)
returns integer language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  is_owner boolean; base integer; added integer;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  select owner_id = me into is_owner from public.jam_playlists
  where id = p_id;
  if is_owner is null or not public.can_edit_jam_playlist(p_id) then
    raise exception 'That playlist is not yours to edit'; end if;
  if not is_owner and not public.jam_playlist_collab_enabled() then
    raise exception 'Collaborative playlists are currently turned off';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 then
    raise exception 'There are no songs to add yet'; end if;
  if (select count(*) from public.jam_playlist_items
      where playlist_id = p_id) + jsonb_array_length(p_items) > 500 then
    raise exception 'That playlist is too long'; end if;
  select coalesce(max(position), -1) into base
  from public.jam_playlist_items where playlist_id = p_id;
  insert into public.jam_playlist_items
    (playlist_id, position, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds)
  select p_id, base + row_number() over (order by ord), 'youtube',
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
      and not exists (
        select 1 from public.jam_playlist_items existing
        where existing.playlist_id = p_id
          and (existing.track_url = item->>'track_url'
               or (existing.video_id is not null
                   and existing.video_id = item->>'video_id')))
    order by coalesce(item->>'video_id', ''), item->>'track_url', ord
  ) fresh;
  get diagnostics added = row_count;
  update public.jam_playlists set updated_at = now() where id = p_id;
  if added > 0 and not is_owner then
    insert into public.jam_playlist_collab_daily (day, edits)
    values ((now() at time zone 'Asia/Kolkata')::date, added)
    on conflict (day) do update
      set edits = public.jam_playlist_collab_daily.edits + added;
    perform public.bump_lifetime_stat('jam_playlist_collab_edits', added);
  end if;
  return added;
end; $$;
revoke all on function public.add_jam_playlist_items(uuid, jsonb)
  from public, anon;
grant execute on function public.add_jam_playlist_items(uuid, jsonb)
  to authenticated;

create or replace function public.remove_jam_playlist_item(
  p_id uuid, p_item uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid()); is_owner boolean;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  select owner_id = me into is_owner from public.jam_playlists
  where id = p_id;
  if is_owner is null or not public.can_edit_jam_playlist(p_id) then
    raise exception 'That playlist is not yours to edit'; end if;
  if not is_owner and not public.jam_playlist_collab_enabled() then
    raise exception 'Collaborative playlists are currently turned off';
  end if;
  delete from public.jam_playlist_items
  where id = p_item and playlist_id = p_id;
  if not found then raise exception 'That song is not in this playlist'; end if;
  update public.jam_playlists set updated_at = now() where id = p_id;
  if not is_owner then
    insert into public.jam_playlist_collab_daily (day, edits)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set edits = public.jam_playlist_collab_daily.edits + 1;
    perform public.bump_lifetime_stat('jam_playlist_collab_edits');
  end if;
end; $$;
revoke all on function public.remove_jam_playlist_item(uuid, uuid)
  from public, anon;
grant execute on function public.remove_jam_playlist_item(uuid, uuid)
  to authenticated;

-- Queue-all now also works for editors (collab on), not just owner.
create or replace function public.load_jam_playlist(
  p_id uuid, p_room_code text)
returns integer language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  v_name text; v_base double precision; v_queued integer;
  is_owner boolean;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.jam_playlists_enabled() then
    raise exception 'Playlists are currently turned off'; end if;
  select owner_id = me into is_owner from public.jam_playlists
  where id = p_id;
  if is_owner is null or not public.can_edit_jam_playlist(p_id) then
    raise exception 'That playlist is not yours'; end if;
  if not is_owner and not public.jam_playlist_collab_enabled() then
    raise exception 'Collaborative playlists are currently turned off';
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first'; end if;
  select '@' || username into v_name from public.user_profiles
  where id = me;
  select coalesce(max(sort_order),
    extract(epoch from now()) * 1000) into v_base
  from public.listening_queue where room_code = p_room_code;
  insert into public.listening_queue
    (room_code, added_by, added_by_name, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds,
     sort_order)
  select p_room_code, me, coalesce(v_name, 'Listener'),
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
revoke all on function public.load_jam_playlist(uuid, text)
  from public, anon;
grant execute on function public.load_jam_playlist(uuid, text)
  to authenticated;

create or replace function public.admin_jam_playlist_collab_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'collabInvites', public.lifetime_stat('jam_playlist_editor_invites'),
    'collabInvitesToday', coalesce((select invites
      from public.jam_playlist_collab_daily where day = ist_today), 0),
    'collabEdits', public.lifetime_stat('jam_playlist_collab_edits'),
    'collabEditsToday', coalesce((select edits
      from public.jam_playlist_collab_daily where day = ist_today), 0),
    'collabEditorsNow', (select count(*) from public.jam_playlist_editors),
    'collabPlaylistsNow', (select count(distinct playlist_id)
      from public.jam_playlist_editors));
end; $$;
revoke all on function public.admin_jam_playlist_collab_stats()
  from public, anon;
grant execute on function public.admin_jam_playlist_collab_stats()
  to authenticated;

-- Timetable export: count only, file built on device, no reminders.
create or replace function public.timetable_export_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'timetable_export_enabled' and value = 'false');
$$;
revoke all on function public.timetable_export_enabled()
  from public, anon, authenticated;

create or replace function public.my_timetable()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', public.timetable_enabled(),
    'exportEnabled', public.timetable_export_enabled(),
    'classes', coalesce((
      select jsonb_agg(public.timetable_class_json(c)
        order by c.starts_at, c.created_at)
      from public.personal_timetable_classes c
      where c.user_id = me), '[]'::jsonb));
end; $$;
revoke all on function public.my_timetable() from public, anon;
grant execute on function public.my_timetable() to authenticated;

create or replace function public.record_timetable_export()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required'; end if;
  if not public.timetable_enabled()
     or not public.timetable_export_enabled() then
    raise exception 'Timetable export is currently turned off'; end if;
  insert into public.timetable_export_daily (day, exports)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set exports = public.timetable_export_daily.exports + 1;
  perform public.bump_lifetime_stat('timetable_exports');
end; $$;
revoke all on function public.record_timetable_export()
  from public, anon;
grant execute on function public.record_timetable_export()
  to authenticated;

create or replace function public.admin_timetable_export_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'timetableExports', public.lifetime_stat('timetable_exports'),
    'timetableExportsToday', coalesce((select exports
      from public.timetable_export_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_timetable_export_stats()
  from public, anon;
grant execute on function public.admin_timetable_export_stats()
  to authenticated;

-- Jam theme session (v584 BIG) + Clubs volunteer shifts club
-- filter (v584 SMALL). The host or a co-host sets a room theme
-- (central presets mirrored below, or custom text up to 60
-- chars); members tag queued songs as fits-theme or not; the
-- theme line shows in the room. Optional Theme order
-- (host/co-host) brings fits-theme songs first only within
-- the same vote tier and never overrides Play next (ordering
-- lives in listen.js themeOrderedQueue). Member-only RLS/RPC,
-- realtime tags, no public aggregate counts. The club filter
-- is plain All plus clubs present in own/open calls on the
-- device; only a count of uses is recorded, never which club.
-- Admin counts only. Lifetime counters only grow. Limits
-- mirror LISTENING.themeSession and
-- CLUBS.volunteerShifts.clubFilter.

insert into public.site_settings (key, value) values
  ('jam_theme_session_enabled', 'true'),
  ('clubs_volunteer_club_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_themes_set', 0),
  ('jam_themes_cleared', 0),
  ('jam_theme_tags', 0),
  ('jam_theme_order_ons', 0),
  ('club_volunteer_club_filter_uses', 0)
on conflict (stat_key) do nothing;

alter table public.listening_rooms
  add column if not exists theme_text text
    check (theme_text is null
      or char_length(btrim(theme_text)) between 1 and 60),
  add column if not exists theme_preset text
    check (theme_preset is null
      or char_length(theme_preset) <= 40),
  add column if not exists theme_order boolean
    not null default false,
  add column if not exists theme_set_by_name text
    check (theme_set_by_name is null
      or char_length(theme_set_by_name) <= 80);

-- Theme columns change only through the RPCs below (which set
-- the bypass), never by a direct room update.
create or replace function public.listening_room_theme_guard()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  if (new.theme_text is distinct from old.theme_text
      or new.theme_preset is distinct from old.theme_preset
      or new.theme_order is distinct from old.theme_order
      or new.theme_set_by_name
        is distinct from old.theme_set_by_name)
     and coalesce(
       current_setting('app.jam_theme_bypass', true), '') <> '1'
  then
    raise exception 'Room theme is managed by the host';
  end if;
  return new;
end;
$$;
revoke all on function public.listening_room_theme_guard()
  from public, anon, authenticated;
drop trigger if exists listening_room_theme_guard
  on public.listening_rooms;
create trigger listening_room_theme_guard
  before update on public.listening_rooms
  for each row execute function
    public.listening_room_theme_guard();

create table if not exists public.listening_queue_theme_tags (
  queue_id uuid not null
    references public.listening_queue (id) on delete cascade,
  room_code text not null
    references public.listening_rooms (code)
    on delete cascade,
  user_id uuid not null
    references auth.users (id) on delete cascade,
  fits boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (queue_id, user_id)
);
create index if not exists listening_queue_theme_tags_room_idx
  on public.listening_queue_theme_tags (room_code, queue_id);

alter table public.listening_queue_theme_tags
  enable row level security;
alter table public.listening_queue_theme_tags
  replica identity full;
revoke all on public.listening_queue_theme_tags
  from public, anon, authenticated;
grant select on public.listening_queue_theme_tags
  to authenticated;
drop policy if exists "Room members see theme tags"
  on public.listening_queue_theme_tags;
create policy "Room members see theme tags"
  on public.listening_queue_theme_tags
  for select to authenticated
  using (public.is_listening_member(room_code));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'listening_queue_theme_tags') then
    alter publication supabase_realtime
      add table public.listening_queue_theme_tags;
  end if;
end $$;

create or replace function public.jam_theme_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_theme_session_enabled'
      and value = 'false');
$$;
revoke all on function public.jam_theme_enabled()
  from public, anon, authenticated;

-- Central presets, mirroring LISTENING.themeSession.presets.
create or replace function public.jam_theme_preset_label(
  p_preset text)
returns text language sql immutable security definer
set search_path = '' as $$
  select case p_preset
    when 'old-bollywood' then 'Old Bollywood'
    when '90s-hits' then '90s hits'
    when 'rainy-day' then 'Rainy day'
    when 'workout' then 'Workout energy'
    when 'late-night' then 'Late night'
    when 'road-trip' then 'Road trip'
    when 'romantic' then 'Romantic'
    when 'party' then 'Party'
    else null end;
$$;
revoke all on function public.jam_theme_preset_label(text)
  from public, anon, authenticated;

-- Host or co-host of a live room (existing roles).
create or replace function public.jam_theme_can_manage(
  p_room_code text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.listening_rooms r
      where r.code = p_room_code and r.expires_at > now()
        and r.host_id = (select auth.uid()))
    or public.is_jam_co_host(p_room_code);
$$;
revoke all on function public.jam_theme_can_manage(text)
  from public, anon, authenticated;

create or replace function public.jam_theme_state(
  p_room_code text)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select jsonb_build_object('ok', true,
    'theme_text', r.theme_text,
    'theme_preset', r.theme_preset,
    'theme_order', r.theme_order,
    'theme_set_by_name', r.theme_set_by_name)
  from public.listening_rooms r where r.code = p_room_code;
$$;
revoke all on function public.jam_theme_state(text)
  from public, anon, authenticated;

create or replace function public.set_jam_theme(
  p_room_code text, p_preset text default null,
  p_text text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_label text;
  v_name text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_theme_enabled() then
    raise exception 'Theme sessions are currently turned off';
  end if;
  if not public.jam_theme_can_manage(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  if p_preset is not null then
    v_label := public.jam_theme_preset_label(p_preset);
    if v_label is null then
      return jsonb_build_object('ok', false);
    end if;
  else
    if char_length(btrim(coalesce(p_text, '')))
        not between 1 and 60 then
      return jsonb_build_object('ok', false);
    end if;
    v_label := btrim(p_text);
  end if;
  select '@' || pr.username into v_name
    from public.user_profiles pr where pr.id = v_me;
  perform set_config('app.jam_theme_bypass', '1', true);
  update public.listening_rooms
    set theme_text = v_label, theme_preset = p_preset,
      theme_set_by_name = v_name
    where code = p_room_code and expires_at > now();
  perform set_config('app.jam_theme_bypass', '', true);
  if not found then return jsonb_build_object('ok', false); end if;
  -- A new theme starts with fresh tags.
  delete from public.listening_queue_theme_tags
    where room_code = p_room_code;
  perform public.bump_lifetime_stat('jam_themes_set');
  perform public.bump_daily_stat('jam_themes_set');
  return public.jam_theme_state(p_room_code);
end;
$$;
revoke all on function
  public.set_jam_theme(text, text, text) from public, anon;
grant execute on function
  public.set_jam_theme(text, text, text) to authenticated;

-- Clearing works even while the feature is off.
create or replace function public.clear_jam_theme(
  p_room_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.jam_theme_can_manage(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  perform set_config('app.jam_theme_bypass', '1', true);
  update public.listening_rooms
    set theme_text = null, theme_preset = null,
      theme_order = false, theme_set_by_name = null
    where code = p_room_code and expires_at > now()
      and theme_text is not null;
  perform set_config('app.jam_theme_bypass', '', true);
  if not found then return jsonb_build_object('ok', false); end if;
  delete from public.listening_queue_theme_tags
    where room_code = p_room_code;
  perform public.bump_lifetime_stat('jam_themes_cleared');
  perform public.bump_daily_stat('jam_themes_cleared');
  return public.jam_theme_state(p_room_code);
end;
$$;
revoke all on function public.clear_jam_theme(text)
  from public, anon;
grant execute on function public.clear_jam_theme(text)
  to authenticated;

-- Turning Theme order off works while the feature is off;
-- turning it on needs the feature on and a theme set.
create or replace function public.set_jam_theme_order(
  p_room_code text, p_on boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_theme text;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if coalesce(p_on, false)
      and not public.jam_theme_enabled() then
    raise exception 'Theme sessions are currently turned off';
  end if;
  if not public.jam_theme_can_manage(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  select theme_text into v_theme from public.listening_rooms
    where code = p_room_code and expires_at > now();
  if v_theme is null then
    return jsonb_build_object('ok', false);
  end if;
  perform set_config('app.jam_theme_bypass', '1', true);
  update public.listening_rooms
    set theme_order = coalesce(p_on, false)
    where code = p_room_code
      and theme_order is distinct from coalesce(p_on, false);
  perform set_config('app.jam_theme_bypass', '', true);
  if found and coalesce(p_on, false) then
    perform public.bump_lifetime_stat('jam_theme_order_ons');
    perform public.bump_daily_stat('jam_theme_order_ons');
  end if;
  return public.jam_theme_state(p_room_code);
end;
$$;
revoke all on function public.set_jam_theme_order(text, boolean)
  from public, anon;
grant execute on function
  public.set_jam_theme_order(text, boolean) to authenticated;

-- Members tag a queued song fits / not; p_fits null removes
-- your own tag (works while off). One tag per member/song.
create or replace function public.tag_jam_queue_theme(
  p_queue_id uuid, p_fits boolean default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_room text;
  v_theme text;
  v_old boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select q.room_code, r.theme_text into v_room, v_theme
    from public.listening_queue q
    join public.listening_rooms r on r.code = q.room_code
    where q.id = p_queue_id and r.expires_at > now();
  if v_room is null
      or not public.is_listening_member(v_room) then
    return jsonb_build_object('ok', false);
  end if;
  if p_fits is null then
    delete from public.listening_queue_theme_tags
      where queue_id = p_queue_id and user_id = v_me;
    return jsonb_build_object('ok', true);
  end if;
  if not public.jam_theme_enabled() then
    raise exception 'Theme sessions are currently turned off';
  end if;
  if v_theme is null then
    return jsonb_build_object('ok', false);
  end if;
  select fits into v_old
    from public.listening_queue_theme_tags
    where queue_id = p_queue_id and user_id = v_me;
  insert into public.listening_queue_theme_tags
    (queue_id, room_code, user_id, fits)
  values (p_queue_id, v_room, v_me, p_fits)
  on conflict (queue_id, user_id) do update
    set fits = excluded.fits, updated_at = now();
  if v_old is null then
    perform public.bump_lifetime_stat('jam_theme_tags');
    perform public.bump_daily_stat('jam_theme_tags');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.tag_jam_queue_theme(uuid, boolean)
  from public, anon;
grant execute on function
  public.tag_jam_queue_theme(uuid, boolean) to authenticated;

create or replace function public.admin_jam_theme_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamThemesSet', public.lifetime_stat('jam_themes_set'),
    'jamThemesSetToday', public.daily_stat('jam_themes_set'),
    'jamThemesCleared',
      public.lifetime_stat('jam_themes_cleared'),
    'jamThemeTags', public.lifetime_stat('jam_theme_tags'),
    'jamThemeTagsToday', public.daily_stat('jam_theme_tags'),
    'jamThemeOrderOns',
      public.lifetime_stat('jam_theme_order_ons'),
    'jamRoomsWithThemeNow', (select count(*)
      from public.listening_rooms
      where theme_text is not null and expires_at > now()),
    'jamThemeTagsNow', (select count(*)
      from public.listening_queue_theme_tags));
end;
$$;
revoke all on function public.admin_jam_theme_stats()
  from public, anon;
grant execute on function public.admin_jam_theme_stats()
  to authenticated;

-- Volunteer club filter (SMALL): needs volunteer shifts on.
create or replace function
  public.clubs_volunteer_club_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_volunteer_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'clubs_volunteer_club_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.clubs_volunteer_club_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_clubs_volunteer_club_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.clubs_volunteer_club_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'club_volunteer_club_filter_uses');
  perform public.bump_daily_stat(
    'club_volunteer_club_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_volunteer_club_filter()
  from public, anon;
grant execute on function
  public.record_clubs_volunteer_club_filter()
  to authenticated;

create or replace function
  public.admin_clubs_volunteer_club_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'volunteerClubFilterUses', public.lifetime_stat(
      'club_volunteer_club_filter_uses'),
    'volunteerClubFilterUsesToday', public.daily_stat(
      'club_volunteer_club_filter_uses'));
end;
$$;
revoke all on function
  public.admin_clubs_volunteer_club_filter_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_volunteer_club_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';

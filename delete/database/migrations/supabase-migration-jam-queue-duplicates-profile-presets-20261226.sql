-- Jam queue duplicate warning + merge (v431 BIG) + Profile status
-- presets (v431 SMALL). Warning/merge catch the same song under a
-- different upload by normalised title, mirrored in
-- LISTENING.queue.duplicates in scripts/config.js; change both
-- together. Merge keeps the earliest copy and moves its votes and
-- any Play next onto it. Presets are plain text on a person's own
-- Profile; only a count of taps is recorded, never which preset,
-- and no counts are public.

insert into public.site_settings (key, value) values
  ('jam_queue_duplicates_enabled', 'true'),
  ('profile_status_presets_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_queue_duplicate_daily (
  day date primary key,
  warnings bigint not null default 0 check (warnings >= 0),
  added_anyway bigint not null default 0 check (added_anyway >= 0),
  merged bigint not null default 0 check (merged >= 0)
);
alter table public.jam_queue_duplicate_daily enable row level security;
revoke all on public.jam_queue_duplicate_daily
  from public, anon, authenticated;

create table if not exists public.profile_status_preset_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.profile_status_preset_daily enable row level security;
revoke all on public.profile_status_preset_daily
  from public, anon, authenticated;

-- Normalised title key: '' when too short to judge safely.
create or replace function public.jam_normalized_track_title(p_title text)
returns text language sql immutable
set search_path = public as $$
  select case when length(k) >= 4 then k else '' end from (
    select trim(regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(lower(coalesce(p_title, '')),
            '\[[^]]*\]|\([^)]*\)', ' ', 'g'),
          '\m(feat|ft)\M.*$', ' '),
        '[^\w]+', ' ', 'g'),
      '\m(official|music|video|audio|lyric|lyrics|hd|4k|remastered|visualiser|visualizer|mv)\M',
      ' ', 'g')) as k
  ) t;
$$;
revoke all on function public.jam_normalized_track_title(text)
  from public, anon, authenticated;

create or replace function public.record_jam_queue_duplicate(
  p_room_code text, p_kind text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if p_kind not in ('warning', 'added_anyway') then
    raise exception 'Check the duplicate action and try again';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_duplicates_enabled'
               and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.listening_members
                 where room_code = p_room_code and user_id = v_me) then
    raise exception 'Join the room first';
  end if;
  insert into public.jam_queue_duplicate_daily
    (day, warnings, added_anyway)
  values (v_day,
    case when p_kind = 'warning' then 1 else 0 end,
    case when p_kind = 'added_anyway' then 1 else 0 end)
  on conflict (day) do update set
    warnings = public.jam_queue_duplicate_daily.warnings
      + excluded.warnings,
    added_anyway = public.jam_queue_duplicate_daily.added_anyway
      + excluded.added_anyway;
  perform public.bump_lifetime_stat(
    case when p_kind = 'warning'
      then 'jam_queue_duplicate_warnings'
      else 'jam_queue_duplicates_added_anyway' end);
end;
$$;
revoke all on function
  public.record_jam_queue_duplicate(text, text) from public, anon;
grant execute on function
  public.record_jam_queue_duplicate(text, text) to authenticated;

-- Merge duplicates already in one room's queue: earliest copy of
-- each normalised title stays, votes move onto it (one per person),
-- a Play next set on a removed copy moves if the keeper has none.
create or replace function public.merge_jam_queue_duplicates(
  p_room_code text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_merged integer := 0;
  r record;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_duplicates_enabled'
               and value = 'false') then
    raise exception 'Duplicate check is currently turned off';
  end if;
  if not exists (select 1 from public.listening_members
                 where room_code = p_room_code and user_id = v_me) then
    raise exception 'Join the room first';
  end if;
  for r in
    select id, keeper_id, play_next_at, play_next_by,
      play_next_by_name
    from (
      select q.id, q.play_next_at, q.play_next_by,
        q.play_next_by_name,
        first_value(q.id) over w as keeper_id,
        row_number() over w as rn
      from public.listening_queue q
      where q.room_code = p_room_code
        and public.jam_normalized_track_title(q.track_title) <> ''
      window w as (
        partition by public.jam_normalized_track_title(q.track_title)
        order by q.sort_order, q.created_at, q.id)
    ) ranked
    where rn > 1
    order by play_next_at nulls last
  loop
    insert into public.listening_queue_votes
      (queue_id, room_code, user_id)
    select r.keeper_id, p_room_code, v.user_id
    from public.listening_queue_votes v
    where v.queue_id = r.id
    on conflict do nothing;
    if r.play_next_at is not null then
      update public.listening_queue
      set play_next_at = r.play_next_at,
        play_next_by = r.play_next_by,
        play_next_by_name = r.play_next_by_name
      where id = r.keeper_id and play_next_at is null;
    end if;
    delete from public.listening_queue where id = r.id;
    v_merged := v_merged + 1;
  end loop;
  if v_merged > 0 then
    insert into public.jam_queue_duplicate_daily (day, merged)
    values (v_day, v_merged)
    on conflict (day) do update set
      merged = public.jam_queue_duplicate_daily.merged + excluded.merged;
    perform public.bump_lifetime_stat(
      'jam_queue_duplicates_merged', v_merged);
  end if;
  return jsonb_build_object('merged', v_merged);
end;
$$;
revoke all on function public.merge_jam_queue_duplicates(text)
  from public, anon;
grant execute on function public.merge_jam_queue_duplicates(text)
  to authenticated;

create or replace function public.admin_jam_queue_duplicate_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueDuplicateWarnings',
      public.lifetime_stat('jam_queue_duplicate_warnings'),
    'jamQueueDuplicateWarningsToday', coalesce((select warnings
      from public.jam_queue_duplicate_daily where day = ist_today), 0),
    'jamQueueDuplicatesAddedAnyway',
      public.lifetime_stat('jam_queue_duplicates_added_anyway'),
    'jamQueueDuplicatesMerged',
      public.lifetime_stat('jam_queue_duplicates_merged'),
    'jamQueueDuplicatesMergedToday', coalesce((select merged
      from public.jam_queue_duplicate_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_jam_queue_duplicate_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_duplicate_stats()
  to authenticated;

create or replace function public.record_profile_status_preset()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_status_presets_enabled'
               and value = 'false') then
    return;
  end if;
  insert into public.profile_status_preset_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.profile_status_preset_daily.uses + 1;
  perform public.bump_lifetime_stat('profile_status_preset_uses');
end;
$$;
revoke all on function public.record_profile_status_preset()
  from public, anon;
grant execute on function public.record_profile_status_preset()
  to authenticated;

create or replace function public.admin_profile_status_preset_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'profileStatusPresetUses',
      public.lifetime_stat('profile_status_preset_uses'),
    'profileStatusPresetUsesToday', coalesce((select uses
      from public.profile_status_preset_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_profile_status_preset_stats()
  from public, anon;
grant execute on function public.admin_profile_status_preset_stats()
  to authenticated;

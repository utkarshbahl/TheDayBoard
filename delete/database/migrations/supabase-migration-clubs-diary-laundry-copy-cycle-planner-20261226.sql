-- Clubs personal club diary (v533 BIG) + Laundry copy cycle
-- planner (v533 SMALL). The diary is own-only and private:
-- log your own club activity (club, date, what happened,
-- your role), with a monthly summary; the clubs you follow
-- and upcoming planner events are shown from data you
-- already have. Nobody else sees it, no public counts, and
-- Admin sees counts only, never clubs, notes or roles.
-- Copy laundry planner is clipboard-only on the device;
-- only counts of copies and cycles in them are recorded
-- (clamped to the caller's real cycles), never dates or
-- load types. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('clubs_diary_enabled', 'true'),
  ('laundry_cycle_planner_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('clubs_diary_logged', 0),
  ('clubs_diary_edits', 0),
  ('clubs_diary_deletes', 0),
  ('clubs_diary_views', 0),
  ('laundry_cycle_planner_copies', 0),
  ('laundry_cycle_planner_copy_cycles', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_diary_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  club_slug text not null
    check (club_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
           and char_length(club_slug) between 1 and 60),
  entry_date date not null,
  note text not null check (char_length(note) between 1 and 500),
  role text check (role is null
                   or char_length(role) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists club_diary_entries_user_idx
  on public.club_diary_entries (user_id, entry_date desc);
alter table public.club_diary_entries enable row level security;
revoke all on public.club_diary_entries
  from public, anon, authenticated;

-- Own diary entries, newest first, with own monthly
-- summary. Off returns enabled=false and no entries.
-- p_count_view counts one view per visit (client-flagged).
create or replace function public.my_club_diary(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_month date := date_trunc('month',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'clubs_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('clubs_diary_views');
    perform public.bump_daily_stat('clubs_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*) from public.club_diary_entries
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'clubSlug', e.club_slug,
               'date', e.entry_date, 'note', e.note,
               'role', e.role)
             order by e.entry_date desc, e.created_at desc)
      from (select * from public.club_diary_entries
            where user_id = v_me
            order by entry_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'monthEntries', (select count(*)
                      from public.club_diary_entries
                      where user_id = v_me
                        and entry_date >= v_month
                        and entry_date < v_month + interval '1 month'),
      'total', (select count(*) from public.club_diary_entries
                where user_id = v_me),
      'clubsLogged', (select count(distinct club_slug)
                      from public.club_diary_entries
                      where user_id = v_me),
      'lastDate', (select max(entry_date)
                   from public.club_diary_entries
                   where user_id = v_me),
      'mostClubSlug', (select club_slug
                   from public.club_diary_entries
                   where user_id = v_me
                   group by club_slug
                   order by count(*) desc, max(entry_date) desc,
                            club_slug
                   limit 1),
      'mostClubCount', coalesce((
        select count(*) from public.club_diary_entries
        where user_id = v_me
        group by club_slug order by count(*) desc limit 1), 0)));
end;
$$;
revoke all on function
  public.my_club_diary(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_club_diary(integer, integer, boolean)
  to authenticated;

-- Log a new own diary entry, or edit an own entry when
-- p_id is given. Off blocks saving.
create or replace function public.save_club_diary_entry(
  p_id uuid default null, p_club_slug text default '',
  p_date date default null, p_note text default '',
  p_role text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_slug text := lower(trim(coalesce(p_club_slug, '')));
  v_note text := regexp_replace(trim(coalesce(p_note, '')),
                                '\s+', ' ', 'g');
  v_role text := nullif(regexp_replace(
    trim(coalesce(p_role, '')), '\s+', ' ', 'g'), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'clubs_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) not between 1 and 60
     or char_length(v_note) not between 1 and 500
     or (v_role is not null and char_length(v_role) > 60)
     or p_date is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 1
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.club_diary_entries
    set club_slug = v_slug, entry_date = p_date, note = v_note,
        role = v_role, updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('clubs_diary_edits');
    perform public.bump_daily_stat('clubs_diary_edits');
    return jsonb_build_object('ok', true, 'id', v_id, 'edited', true);
  end if;
  insert into public.club_diary_entries
    (user_id, club_slug, entry_date, note, role)
  values (v_me, v_slug, p_date, v_note, v_role)
  returning id into v_id;
  perform public.bump_lifetime_stat('clubs_diary_logged');
  perform public.bump_daily_stat('clubs_diary_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_club_diary_entry(
  uuid, text, date, text, text) from public, anon;
grant execute on function public.save_club_diary_entry(
  uuid, text, date, text, text) to authenticated;

-- Delete an own entry. Always works, even when off, so the
-- diary can always be tidied; only a real delete is counted.
create or replace function public.delete_club_diary_entry(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.club_diary_entries
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('clubs_diary_deletes');
    perform public.bump_daily_stat('clubs_diary_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_club_diary_entry(uuid)
  from public, anon;
grant execute on function public.delete_club_diary_entry(uuid)
  to authenticated;

create or replace function public.admin_clubs_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsDiaryPeopleNow', (select count(distinct user_id)
      from public.club_diary_entries),
    'clubsDiaryEntriesNow', (select count(*)
      from public.club_diary_entries),
    'clubsDiaryLogged',
      public.lifetime_stat('clubs_diary_logged'),
    'clubsDiaryLoggedToday',
      public.daily_stat('clubs_diary_logged'),
    'clubsDiaryEdits',
      public.lifetime_stat('clubs_diary_edits'),
    'clubsDiaryDeletes',
      public.lifetime_stat('clubs_diary_deletes'),
    'clubsDiaryViews',
      public.lifetime_stat('clubs_diary_views'),
    'clubsDiaryViewsToday',
      public.daily_stat('clubs_diary_views'));
end;
$$;
revoke all on function public.admin_clubs_diary_stats()
  from public, anon;
grant execute on function public.admin_clubs_diary_stats()
  to authenticated;

-- Same as v532, plus copyEnabled for Copy laundry planner.
create or replace function public.my_laundry_cycle_planner(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_month date := date_trunc('month',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_cycle_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'copyEnabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('laundry_cycle_views');
    perform public.bump_daily_stat('laundry_cycle_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', not exists (select 1 from public.site_settings
      where key = 'laundry_cycle_planner_copy_enabled'
        and value = 'false'),
    'total', (select count(*) from public.laundry_wash_cycles
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.cycle_date,
               'loadType', e.load_type)
             order by e.cycle_date desc, e.created_at desc)
      from (select * from public.laundry_wash_cycles
            where user_id = v_me
            order by cycle_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'monthCycles', (select count(*)
                      from public.laundry_wash_cycles
                      where user_id = v_me
                        and cycle_date >= v_month
                        and cycle_date < v_month + interval '1 month'),
      'total', (select count(*) from public.laundry_wash_cycles
                where user_id = v_me),
      'lastDate', (select max(cycle_date)
                   from public.laundry_wash_cycles
                   where user_id = v_me),
      'mostLoad', (select load_type
                   from public.laundry_wash_cycles
                   where user_id = v_me
                   group by load_type
                   order by count(*) desc, max(cycle_date) desc,
                            load_type
                   limit 1),
      'mostLoadCount', coalesce((
        select count(*) from public.laundry_wash_cycles
        where user_id = v_me
        group by load_type order by count(*) desc limit 1), 0)));
end;
$$;
revoke all on function
  public.my_laundry_cycle_planner(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_laundry_cycle_planner(integer, integer, boolean)
  to authenticated;

-- Count-only: a laundry planner was copied; cycles clamped
-- to the caller's real cycles, never dates or load types.
create or replace function public.record_laundry_cycle_planner_copy(
  p_cycles integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('laundry_cycle_planner_enabled',
                           'laundry_cycle_planner_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from public.laundry_wash_cycles
  where user_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('laundry_cycle_planner_copies');
  perform public.bump_daily_stat('laundry_cycle_planner_copies');
  perform public.bump_lifetime_stat(
    'laundry_cycle_planner_copy_cycles',
    least(greatest(coalesce(p_cycles, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_laundry_cycle_planner_copy(integer)
  from public, anon;
grant execute on function
  public.record_laundry_cycle_planner_copy(integer)
  to authenticated;

create or replace function
  public.admin_laundry_cycle_planner_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryCyclePlannerCopies',
      public.lifetime_stat('laundry_cycle_planner_copies'),
    'laundryCyclePlannerCopiesToday',
      public.daily_stat('laundry_cycle_planner_copies'),
    'laundryCyclePlannerCopyCycles',
      public.lifetime_stat('laundry_cycle_planner_copy_cycles'));
end;
$$;
revoke all on function
  public.admin_laundry_cycle_planner_copy_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_cycle_planner_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

-- Dates personal academic calendar planner (v536 BIG) +
-- Lost & Found copy item vault (v536 SMALL). The planner is
-- own-only and private: own important dates (title, date,
-- type, note) merged on the device with the official Dates,
-- with countdowns and an .ics download of own dates.
-- Nobody else sees it, no public counts, no reminders, and
-- Admin sees counts only, never titles, dates, types or
-- notes. Copy item vault is clipboard-only on the device;
-- only counts of copies and items in them are recorded
-- (clamped to the caller's real items), never names,
-- categories, places, notes or photos. Lifetime counters
-- only grow.

insert into public.site_settings (key, value) values
  ('dates_planner_enabled', 'true'),
  ('lost_found_vault_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('dates_planner_added', 0),
  ('dates_planner_edits', 0),
  ('dates_planner_deletes', 0),
  ('dates_planner_views', 0),
  ('dates_planner_ics_downloads', 0),
  ('lost_found_vault_copies', 0),
  ('lost_found_vault_copy_items', 0)
on conflict (stat_key) do nothing;

create table if not exists public.dates_personal_planner (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 90),
  starts_on date not null,
  kind text not null
    check (kind in ('exam', 'assignment', 'class', 'personal', 'other')),
  note text check (note is null
                   or char_length(note) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
alter table public.dates_personal_planner
  alter column created_at set default clock_timestamp();
create index if not exists dates_personal_planner_user_idx
  on public.dates_personal_planner (user_id, starts_on, created_at);
alter table public.dates_personal_planner
  enable row level security;
revoke all on public.dates_personal_planner
  from public, anon, authenticated;

-- Own planner dates, soonest first, with own summary.
-- Off returns enabled=false.
create or replace function public.my_dates_planner(
  p_limit integer default 50, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'dates_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'items', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('dates_planner_views');
    perform public.bump_daily_stat('dates_planner_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*)
              from public.dates_personal_planner
              where user_id = v_me),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'title', e.title,
               'date', e.starts_on, 'type', e.kind,
               'note', e.note, 'createdAt', e.created_at)
             order by e.starts_on, e.created_at)
      from (select * from public.dates_personal_planner
            where user_id = v_me
            order by starts_on, created_at
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'total', (select count(*)
        from public.dates_personal_planner where user_id = v_me),
      'upcoming', (select count(*)
        from public.dates_personal_planner
        where user_id = v_me and starts_on >= v_today),
      'thisMonth', (select count(*)
        from public.dates_personal_planner
        where user_id = v_me
          and date_trunc('month', starts_on)
              = date_trunc('month', v_today)),
      'nextTitle', (select title
        from public.dates_personal_planner
        where user_id = v_me and starts_on >= v_today
        order by starts_on, created_at limit 1),
      'nextDate', (select starts_on
        from public.dates_personal_planner
        where user_id = v_me and starts_on >= v_today
        order by starts_on, created_at limit 1)));
end;
$$;
revoke all on function
  public.my_dates_planner(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_dates_planner(integer, integer, boolean)
  to authenticated;

-- Save a new own planner date, or edit an own date when
-- p_id is given. Off blocks saving.
create or replace function public.save_dates_planner_date(
  p_id uuid default null, p_title text default '',
  p_date date default null, p_type text default '',
  p_note text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := regexp_replace(trim(coalesce(p_title, '')),
                                 '\s+', ' ', 'g');
  v_note text := nullif(regexp_replace(
    trim(coalesce(p_note, '')), '\s+', ' ', 'g'), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'dates_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 90
     or p_date is null
     or p_type not in
       ('exam', 'assignment', 'class', 'personal', 'other')
     or (v_note is not null and char_length(v_note) > 500) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.dates_personal_planner
    set title = v_title, starts_on = p_date, kind = p_type,
        note = v_note, updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('dates_planner_edits');
    perform public.bump_daily_stat('dates_planner_edits');
    return jsonb_build_object('ok', true, 'id', v_id,
                              'edited', true);
  end if;
  insert into public.dates_personal_planner
    (user_id, title, starts_on, kind, note)
  values (v_me, v_title, p_date, p_type, v_note)
  returning id into v_id;
  perform public.bump_lifetime_stat('dates_planner_added');
  perform public.bump_daily_stat('dates_planner_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_dates_planner_date(
  uuid, text, date, text, text) from public, anon;
grant execute on function public.save_dates_planner_date(
  uuid, text, date, text, text) to authenticated;

-- Delete an own planner date. Always works, even when
-- off; only a real delete is counted.
create or replace function public.delete_dates_planner_date(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.dates_personal_planner
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('dates_planner_deletes');
    perform public.bump_daily_stat('dates_planner_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_dates_planner_date(uuid)
  from public, anon;
grant execute on function
  public.delete_dates_planner_date(uuid)
  to authenticated;

-- Count-only: own dates were downloaded as .ics; only
-- counted when the caller really has own dates.
create or replace function public.record_dates_planner_ics()
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'dates_planner_enabled'
               and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.dates_personal_planner
                 where user_id = v_me) then
    return;
  end if;
  perform public.bump_lifetime_stat('dates_planner_ics_downloads');
  perform public.bump_daily_stat('dates_planner_ics_downloads');
end;
$$;
revoke all on function public.record_dates_planner_ics()
  from public, anon;
grant execute on function public.record_dates_planner_ics()
  to authenticated;

create or replace function public.admin_dates_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesPlannerPeopleNow', (select count(distinct user_id)
      from public.dates_personal_planner),
    'datesPlannerDatesNow', (select count(*)
      from public.dates_personal_planner),
    'datesPlannerAdded',
      public.lifetime_stat('dates_planner_added'),
    'datesPlannerAddedToday',
      public.daily_stat('dates_planner_added'),
    'datesPlannerEdits',
      public.lifetime_stat('dates_planner_edits'),
    'datesPlannerDeletes',
      public.lifetime_stat('dates_planner_deletes'),
    'datesPlannerViews',
      public.lifetime_stat('dates_planner_views'),
    'datesPlannerViewsToday',
      public.daily_stat('dates_planner_views'),
    'datesPlannerIcsDownloads',
      public.lifetime_stat('dates_planner_ics_downloads'),
    'datesPlannerIcsDownloadsToday',
      public.daily_stat('dates_planner_ics_downloads'));
end;
$$;
revoke all on function public.admin_dates_planner_stats()
  from public, anon;
grant execute on function public.admin_dates_planner_stats()
  to authenticated;

-- Count-only: an item vault was copied; items clamped to
-- the caller's real items, never names, categories,
-- places, notes or photos.
create or replace function public.record_lost_found_vault_copy(
  p_items integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('lost_found_vault_enabled',
                           'lost_found_vault_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real
  from public.lost_found_vault_items where user_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('lost_found_vault_copies');
  perform public.bump_daily_stat('lost_found_vault_copies');
  perform public.bump_lifetime_stat(
    'lost_found_vault_copy_items',
    least(greatest(coalesce(p_items, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_lost_found_vault_copy(integer)
  from public, anon;
grant execute on function
  public.record_lost_found_vault_copy(integer)
  to authenticated;

create or replace function public.admin_lost_found_vault_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundVaultCopies',
      public.lifetime_stat('lost_found_vault_copies'),
    'lostFoundVaultCopiesToday',
      public.daily_stat('lost_found_vault_copies'),
    'lostFoundVaultCopyItems',
      public.lifetime_stat('lost_found_vault_copy_items'));
end;
$$;
revoke all on function
  public.admin_lost_found_vault_copy_stats()
  from public, anon;
grant execute on function
  public.admin_lost_found_vault_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

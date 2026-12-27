-- Laundry saved slot searches (v642 BIG) +
-- Dates saved date search type filter
-- (v642 SMALL).
-- Saved slot searches: a signed-in person keeps
-- their own searches only (a preferred day --
-- any day or one central weekday -- and a
-- preferred time window -- any time or one
-- central slot, at least one of the two); the
-- line naming upcoming slots with places that
-- match is worked out on open from slot booking
-- availability, nothing about a match is stored
-- and no alerts are sent.
-- Type filter: plain All plus each central type
-- present in your own saved date searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which type.
-- Lifetime counters only grow. Bounds mirror
-- LAUNDRY.savedSlotSearches (with
-- LAUNDRY.slotBooking.slots) and
-- DATES.savedSearches.typeFilter.

insert into public.site_settings (key, value) values
  ('laundry_saved_slot_searches_enabled', 'true'),
  ('dates_saved_searches_type_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('laundry_saved_slot_searches_added', 0),
  ('laundry_saved_slot_searches_edited', 0),
  ('laundry_saved_slot_searches_deleted', 0),
  ('laundry_saved_slot_searches_views', 0),
  ('dates_saved_search_type_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.laundry_saved_slot_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  preferred_day text not null default ''
    check (preferred_day in ('', 'monday',
      'tuesday', 'wednesday', 'thursday',
      'friday', 'saturday', 'sunday')),
  slot_id text not null default ''
    check (slot_id in ('', '07:00', '09:00',
      '11:00', '14:00', '16:00', '18:00',
      '20:00')),
  check (preferred_day <> '' or slot_id <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  laundry_saved_slot_searches_user_idx
  on public.laundry_saved_slot_searches
  (user_id, created_at desc);

alter table public.laundry_saved_slot_searches
  enable row level security;
revoke all on public.laundry_saved_slot_searches
  from public, anon;
revoke all on public.laundry_saved_slot_searches
  from authenticated;
grant select on public.laundry_saved_slot_searches
  to authenticated;
drop policy if exists "Own laundry saved slot searches only"
  on public.laundry_saved_slot_searches;
create policy "Own laundry saved slot searches only"
  on public.laundry_saved_slot_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'laundry_saved_slot_searches') then
    alter publication supabase_realtime
      add table public.laundry_saved_slot_searches;
  end if;
end $$;

create or replace function
  public.laundry_saved_slot_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'laundry_saved_slot_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.laundry_saved_slot_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_laundry_saved_slot_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.laundry_saved_slot_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'laundry_saved_slot_searches_views');
    perform public.bump_daily_stat(
      'laundry_saved_slot_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'day', s.preferred_day,
          'slotId', s.slot_id,
          'createdAt', s.created_at)
        order by s.created_at desc,
          s.preferred_day, s.slot_id)
      from public.laundry_saved_slot_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_saved_slot_searches(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_saved_slot_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_laundry_saved_slot_search(
    p_id uuid,
    p_day text,
    p_slot text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_day text := btrim(coalesce(p_day, ''));
  v_slot text := btrim(coalesce(p_slot, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.laundry_saved_slot_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_day not in ('', 'monday', 'tuesday',
        'wednesday', 'thursday', 'friday',
        'saturday', 'sunday')
      or v_slot not in ('', '07:00', '09:00',
        '11:00', '14:00', '16:00', '18:00',
        '20:00')
      or (v_day = '' and v_slot = '') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.laundry_saved_slot_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.laundry_saved_slot_searches (
      user_id, preferred_day, slot_id)
    values (v_me, v_day, v_slot)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'laundry_saved_slot_searches_added');
    perform public.bump_daily_stat(
      'laundry_saved_slot_searches_added');
  else
    update public.laundry_saved_slot_searches
    set preferred_day = v_day,
        slot_id = v_slot,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'laundry_saved_slot_searches_edited');
    perform public.bump_daily_stat(
      'laundry_saved_slot_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_laundry_saved_slot_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_laundry_saved_slot_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_laundry_saved_slot_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.laundry_saved_slot_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_slot_searches_deleted');
  perform public.bump_daily_stat(
    'laundry_saved_slot_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_laundry_saved_slot_search(uuid)
  from public, anon;
grant execute on function
  public.delete_laundry_saved_slot_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_laundry_saved_slot_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedSlotSearchesNow', (select count(*)
      from public.laundry_saved_slot_searches),
    'laundrySavedSlotSearchPeopleNow',
      (select count(distinct user_id)
        from public.laundry_saved_slot_searches),
    'laundrySavedSlotSearchesAdded',
      public.lifetime_stat(
        'laundry_saved_slot_searches_added'),
    'laundrySavedSlotSearchesAddedToday',
      public.daily_stat(
        'laundry_saved_slot_searches_added'),
    'laundrySavedSlotSearchesEdited',
      public.lifetime_stat(
        'laundry_saved_slot_searches_edited'),
    'laundrySavedSlotSearchesDeleted',
      public.lifetime_stat(
        'laundry_saved_slot_searches_deleted'),
    'laundrySavedSlotSearchViews',
      public.lifetime_stat(
        'laundry_saved_slot_searches_views'),
    'laundrySavedSlotSearchViewsToday',
      public.daily_stat(
        'laundry_saved_slot_searches_views'));
end;
$$;
revoke all on function
  public.admin_laundry_saved_slot_search_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_saved_slot_search_stats()
  to authenticated;

-- Dates saved searches read gains the type
-- filter toggle state (v642 SMALL); otherwise
-- the v641 read is unchanged.
create or replace function
  public.dates_saved_search_type_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_saved_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'dates_saved_searches_type_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.dates_saved_search_type_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_dates_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.dates_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'dates_saved_searches_views');
    perform public.bump_daily_stat(
      'dates_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'typeFilterEnabled', public
      .dates_saved_search_type_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'type', s.date_type,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.dates_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_dates_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_dates_saved_searches(boolean)
  to authenticated;

-- Count a type-filter use; never which type.
create or replace function
  public.record_dates_saved_search_type_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .dates_saved_search_type_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_search_type_filter_uses');
  perform public.bump_daily_stat(
    'dates_saved_search_type_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_dates_saved_search_type_filter()
  from public, anon;
grant execute on function
  public.record_dates_saved_search_type_filter()
  to authenticated;

create or replace function
  public.admin_dates_saved_search_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedSearchTypeFilterUses',
      public.lifetime_stat(
        'dates_saved_search_type_filter_uses'),
    'datesSavedSearchTypeFilterUsesToday',
      public.daily_stat(
        'dates_saved_search_type_filter_uses'));
end;
$$;
revoke all on function
  public.admin_dates_saved_search_type_filter_stats()
  from public, anon;
grant execute on function
  public.admin_dates_saved_search_type_filter_stats()
  to authenticated;

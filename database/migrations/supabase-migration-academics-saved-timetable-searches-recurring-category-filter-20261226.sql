-- Academics saved timetable searches (v663 BIG)
-- + Split saved recurring search category filter
-- (v663 SMALL). Saved timetable searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional weekday from the
-- central timetable days); the line naming their
-- own classes that match is worked out on open
-- from those classes, nothing about a match is
-- stored and no alerts are sent. Category
-- filter: plain All plus each central category
-- present in your own saved recurring searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which
-- category. Lifetime counters only grow. Bounds
-- mirror ACADEMICS.timetable.savedSearches
-- (days central in ACADEMICS.timetable.days) and
-- SPLIT.recurringSavedSearches.categoryFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_timetable_searches_enabled', 'true'),
  ('split_saved_recurring_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_timetable_searches_added', 0),
  ('academics_saved_timetable_searches_edited', 0),
  ('academics_saved_timetable_searches_deleted', 0),
  ('academics_saved_timetable_searches_views', 0),
  ('split_saved_recurring_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_timetable_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  weekday smallint
    check (weekday is null or weekday between 0 and 6),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_timetable_searches_user_idx
  on public.academics_saved_timetable_searches
  (user_id, created_at desc);

alter table public.academics_saved_timetable_searches
  enable row level security;
revoke all on public.academics_saved_timetable_searches
  from public, anon;
revoke all on public.academics_saved_timetable_searches
  from authenticated;
grant select on public.academics_saved_timetable_searches
  to authenticated;
drop policy if exists
  "Own academics saved timetable searches only"
  on public.academics_saved_timetable_searches;
create policy
  "Own academics saved timetable searches only"
  on public.academics_saved_timetable_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_timetable_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_timetable_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_timetable_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_saved_timetable_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_timetable_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_timetable_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.timetable_enabled();
$$;
revoke all on function
  public.academics_saved_timetable_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Classes are only the caller's own;
-- none while off.
create or replace function
  public.my_academics_saved_timetable_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_timetable_searches_enabled();
  v_parent boolean :=
    public.academics_saved_timetable_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_timetable_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_timetable_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'weekday', s.weekday,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_timetable_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'classes', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id,
            'subject', c.subject,
            'weekday', c.weekday,
            'startsAt', to_char(c.starts_at, 'HH24:MI'),
            'endsAt', case when c.ends_at is null
              then null
              else to_char(c.ends_at, 'HH24:MI') end,
            'room', c.room)
          order by c.weekday, c.starts_at, c.created_at)
        from public.personal_timetable_classes c
        where c.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_academics_saved_timetable_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_timetable_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_academics_saved_timetable_search(
    p_id uuid,
    p_keyword text,
    p_weekday smallint)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_saved_timetable_searches_enabled()
      or not public
        .academics_saved_timetable_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or (p_weekday is not null
        and p_weekday not between 0 and 6) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_timetable_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_saved_timetable_searches (
      user_id, keyword, weekday)
    values (v_me, v_keyword, p_weekday)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_timetable_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_timetable_searches_added');
  else
    update public.academics_saved_timetable_searches
    set keyword = v_keyword,
        weekday = p_weekday,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_timetable_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_timetable_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_timetable_search(
    uuid, text, smallint)
  from public, anon;
grant execute on function
  public.save_academics_saved_timetable_search(
    uuid, text, smallint)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_timetable_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_timetable_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_timetable_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_timetable_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_timetable_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_timetable_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_timetable_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedTimetableSearchesNow',
      (select count(*)
        from public.academics_saved_timetable_searches),
    'academicsSavedTimetableSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_timetable_searches),
    'academicsSavedTimetableSearchesAdded',
      public.lifetime_stat(
        'academics_saved_timetable_searches_added'),
    'academicsSavedTimetableSearchesAddedToday',
      public.daily_stat(
        'academics_saved_timetable_searches_added'),
    'academicsSavedTimetableSearchesEdited',
      public.lifetime_stat(
        'academics_saved_timetable_searches_edited'),
    'academicsSavedTimetableSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_timetable_searches_deleted'),
    'academicsSavedTimetableSearchViews',
      public.lifetime_stat(
        'academics_saved_timetable_searches_views'),
    'academicsSavedTimetableSearchViewsToday',
      public.daily_stat(
        'academics_saved_timetable_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_timetable_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_timetable_search_stats()
  to authenticated;

create or replace function
  public.split_saved_recurring_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_recurring_searches_enabled()
    and public.split_saved_recurring_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_recurring_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_recurring_search_category_filter_enabled()
  from public, anon, authenticated;

-- Split saved recurring searches read gains the
-- category filter toggle state (v663 SMALL);
-- otherwise the v662 read is unchanged.
create or replace function
  public.my_split_saved_recurring_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_recurring_searches_enabled();
  v_parent boolean :=
    public.split_saved_recurring_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_recurring_searches_views');
    perform public.bump_daily_stat(
      'split_saved_recurring_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .split_saved_recurring_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_recurring_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'templates', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', t.id,
            'title', t.title,
            'category', t.category,
            'cadence', t.cadence,
            'amount', t.amount,
            'paused', t.paused,
            'usernames', coalesce((
              select jsonb_agg(p.username
                order by p.username)
              from public.user_profiles p
              where p.id = any (t.participant_ids)
                and p.username is not null),
              '[]'::jsonb))
          order by t.paused, t.next_due, t.created_at)
        from public.split_recurring_templates t
        where t.owner = v_me
          or v_me = any (t.participant_ids)),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_split_saved_recurring_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_recurring_searches(boolean)
  to authenticated;

-- Count a category-filter use; never which one.
create or replace function
  public.record_split_saved_recurring_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_recurring_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_recurring_search_category_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_recurring_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_recurring_search_category_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_recurring_search_category_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_recurring_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedRecurringSearchCategoryFilterUses',
      public.lifetime_stat(
        'split_saved_recurring_search_category_filter_uses'),
    'splitSavedRecurringSearchCategoryFilterUsesToday',
      public.daily_stat(
        'split_saved_recurring_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_recurring_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_recurring_search_category_filter_stats()
  to authenticated;

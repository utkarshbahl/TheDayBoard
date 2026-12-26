-- Coding saved contest searches (v652 BIG) +
-- People saved mentor search area filter
-- (v652 SMALL). Saved contest searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus a central contest
-- platform, or all platforms); the line naming
-- matching upcoming contests is worked out on
-- open from the public tracker lists plus
-- contests they added themselves (returned
-- here, own-only) -- nothing about a match is
-- stored and no alerts are sent. Area filter:
-- plain All plus each central mentor area
-- present in your own saved mentor searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which area.
-- Lifetime counters only grow. Bounds mirror
-- CODING.contests.savedSearches and
-- PEOPLE.mentors.savedSearches.areaFilter.

insert into public.site_settings (key, value) values
  ('coding_contest_saved_searches_enabled', 'true'),
  ('people_mentor_saved_searches_area_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_contest_saved_searches_added', 0),
  ('coding_contest_saved_searches_edited', 0),
  ('coding_contest_saved_searches_deleted', 0),
  ('coding_contest_saved_searches_views', 0),
  ('people_mentor_saved_search_area_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_contest_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  platform text not null default 'all'
    check (platform in
      ('all', 'Codeforces', 'LeetCode', 'CodeChef',
        'AtCoder', 'Other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_contest_saved_searches_user_idx
  on public.coding_contest_saved_searches
  (user_id, created_at desc);

alter table public.coding_contest_saved_searches
  enable row level security;
revoke all on public.coding_contest_saved_searches
  from public, anon;
revoke all on public.coding_contest_saved_searches
  from authenticated;
grant select on public.coding_contest_saved_searches
  to authenticated;
drop policy if exists
  "Own coding contest saved searches only"
  on public.coding_contest_saved_searches;
create policy
  "Own coding contest saved searches only"
  on public.coding_contest_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_contest_saved_searches')
  then
    alter publication supabase_realtime add table
      public.coding_contest_saved_searches;
  end if;
end $$;

create or replace function
  public.coding_contest_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_contest_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_contest_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_contests_tracker_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_contests_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_contests_tracker_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off), plus your own upcoming added
-- contests for matching while saved searches
-- and the contest tracker are both on.
create or replace function
  public.my_coding_contest_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_contest_saved_searches_enabled();
  v_contests boolean :=
    public.coding_contests_tracker_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'coding_contest_saved_searches_views');
    perform public.bump_daily_stat(
      'coding_contest_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'contestsEnabled', v_contests,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'platform', s.platform,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.coding_contest_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'ownContests', case when v_enabled and v_contests
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'platform', c.platform,
            'title', c.title,
            'startsAt', c.starts_at)
          order by c.starts_at, c.title)
        from public.coding_contests c
        where c.user_id = v_me
          and c.starts_at > now() - interval '3 hours'),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_coding_contest_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_contest_saved_searches(boolean)
  to authenticated;

create or replace function
  public.save_coding_contest_saved_search(
    p_id uuid,
    p_keyword text,
    p_platform text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_platform text := btrim(coalesce(p_platform, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_contest_saved_searches_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_platform not in
        ('all', 'Codeforces', 'LeetCode', 'CodeChef',
          'AtCoder', 'Other')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_contest_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_contest_saved_searches (
      user_id, keyword, platform)
    values (v_me, v_keyword, v_platform)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_contest_saved_searches_added');
    perform public.bump_daily_stat(
      'coding_contest_saved_searches_added');
  else
    update public.coding_contest_saved_searches
    set keyword = v_keyword,
        platform = v_platform,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_contest_saved_searches_edited');
    perform public.bump_daily_stat(
      'coding_contest_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_contest_saved_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_coding_contest_saved_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_coding_contest_saved_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_contest_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_contest_saved_searches_deleted');
  perform public.bump_daily_stat(
    'coding_contest_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_contest_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_contest_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_contest_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingContestSavedSearchesNow',
      (select count(*)
        from public.coding_contest_saved_searches),
    'codingContestSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_contest_saved_searches),
    'codingContestSavedSearchesAdded',
      public.lifetime_stat(
        'coding_contest_saved_searches_added'),
    'codingContestSavedSearchesAddedToday',
      public.daily_stat(
        'coding_contest_saved_searches_added'),
    'codingContestSavedSearchesEdited',
      public.lifetime_stat(
        'coding_contest_saved_searches_edited'),
    'codingContestSavedSearchesDeleted',
      public.lifetime_stat(
        'coding_contest_saved_searches_deleted'),
    'codingContestSavedSearchViews',
      public.lifetime_stat(
        'coding_contest_saved_searches_views'),
    'codingContestSavedSearchViewsToday',
      public.daily_stat(
        'coding_contest_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_contest_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_contest_saved_search_stats()
  to authenticated;

-- People saved mentor searches read gains the
-- area filter toggle state (v652 SMALL);
-- otherwise the v651 read is unchanged.
create or replace function
  public.people_mentor_saved_search_area_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_mentor_saved_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_mentor_saved_searches_area_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_mentor_saved_search_area_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_people_mentor_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_mentor_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'people_mentor_saved_searches_views');
    perform public.bump_daily_stat(
      'people_mentor_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'areaFilterEnabled', public
      .people_mentor_saved_search_area_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'area', s.area,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.people_mentor_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'mentors', case when v_enabled
        and public.people_mentors_enabled()
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'areas', to_jsonb(l.areas),
            'yearBranch', l.year_branch,
            'availability', l.availability,
            'note', l.note,
            'accepting', true)
          order by p.username)
        from public.people_mentor_listings l
        join public.user_profiles p on p.id = l.user_id
        where l.status = 'active'
          and l.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and not public.people_mentor_blocked(
            v_me, l.user_id)
          and public.people_mentor_accepted_count(
                l.user_id) < l.capacity),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_people_mentor_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_mentor_saved_searches(boolean)
  to authenticated;

-- Count an area-filter use; never which area.
create or replace function
  public.record_people_mentor_saved_search_area_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_mentor_saved_search_area_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_mentor_saved_search_area_filter_uses');
  perform public.bump_daily_stat(
    'people_mentor_saved_search_area_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_mentor_saved_search_area_filter()
  from public, anon;
grant execute on function
  public.record_people_mentor_saved_search_area_filter()
  to authenticated;

create or replace function
  public.admin_people_mentor_saved_search_area_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleMentorSavedSearchAreaFilterUses',
      public.lifetime_stat(
        'people_mentor_saved_search_area_filter_uses'),
    'peopleMentorSavedSearchAreaFilterUsesToday',
      public.daily_stat(
        'people_mentor_saved_search_area_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_mentor_saved_search_area_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_mentor_saved_search_area_filter_stats()
  to authenticated;

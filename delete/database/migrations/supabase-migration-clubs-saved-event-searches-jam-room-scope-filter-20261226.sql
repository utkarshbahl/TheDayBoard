-- Clubs saved event searches (v650 BIG) + Jam
-- saved room search scope filter (v650 SMALL).
-- Saved event searches: a signed-in person keeps
-- their own searches only (a keyword plus a
-- category from the central club categories, or
-- all); the line naming matching club
-- announcements and their own club events is
-- worked out on open, nothing about a match is
-- stored and no alerts are sent. Announcements
-- only show for clubs marked interested (admins
-- see all, as on the club cards) while
-- announcements are on; events are only your
-- own while the event planner is on. Scope
-- filter: plain All plus each central scope
-- present in your own saved room searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which scope.
-- Lifetime counters only grow. Bounds mirror
-- CLUBS.savedEventSearches and
-- LISTENING.savedRoomSearches.scopeFilter.

insert into public.site_settings (key, value) values
  ('clubs_saved_event_searches_enabled', 'true'),
  ('jam_saved_room_searches_scope_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_event_searches_added', 0),
  ('clubs_saved_event_searches_edited', 0),
  ('clubs_saved_event_searches_deleted', 0),
  ('clubs_saved_event_searches_views', 0),
  ('jam_saved_room_search_scope_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.club_saved_event_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default 'all'
    check (category in
      ('all', 'tech', 'cultural', 'sports')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  club_saved_event_searches_user_idx
  on public.club_saved_event_searches
  (user_id, created_at desc);

alter table public.club_saved_event_searches
  enable row level security;
revoke all on public.club_saved_event_searches
  from public, anon;
revoke all on public.club_saved_event_searches
  from authenticated;
grant select on public.club_saved_event_searches
  to authenticated;
drop policy if exists
  "Own club saved event searches only"
  on public.club_saved_event_searches;
create policy
  "Own club saved event searches only"
  on public.club_saved_event_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'club_saved_event_searches')
  then
    alter publication supabase_realtime add table
      public.club_saved_event_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_event_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_saved_event_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_event_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off), plus announcements you can already
-- see and your own club events for matching.
create or replace function
  public.my_clubs_saved_event_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_event_searches_enabled();
  v_admin boolean :=
    (select auth.jwt() -> 'app_metadata' ->> 'role')
      = 'admin';
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'clubs_saved_event_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_event_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.club_saved_event_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object(
          'clubSlug', a.club_slug,
          'body', a.body,
          'username', a.author_username)
        order by a.created_at desc)
      from public.club_announcements a
      where not exists (
          select 1 from public.site_settings
          where key = 'clubs_announcements_enabled'
            and value = 'false')
        and (v_admin or exists (
          select 1 from public.club_interests i
          where i.club_slug = a.club_slug
            and i.user_id = v_me))),
      '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
          'clubSlug', e.club_slug,
          'title', e.title,
          'place', e.place,
          'eventDate', e.event_date)
        order by e.event_date, e.title)
      from public.club_event_plans e
      join public.club_interests i
        on i.club_slug = e.club_slug
        and i.user_id = e.user_id
      where e.user_id = v_me
        and not exists (
          select 1 from public.site_settings
          where key = 'clubs_event_planner_enabled'
            and value = 'false')),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_event_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_event_searches(boolean)
  to authenticated;

create or replace function
  public.save_clubs_saved_event_search(
    p_id uuid,
    p_keyword text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.clubs_saved_event_searches_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_category not in
        ('all', 'tech', 'cultural', 'sports')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.club_saved_event_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.club_saved_event_searches (
      user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_event_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_event_searches_added');
  else
    update public.club_saved_event_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_event_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_event_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_clubs_saved_event_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_clubs_saved_event_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_clubs_saved_event_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.club_saved_event_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_event_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_event_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_event_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_event_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_event_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedEventSearchesNow',
      (select count(*)
        from public.club_saved_event_searches),
    'clubsSavedEventSearchPeopleNow',
      (select count(distinct user_id)
        from public.club_saved_event_searches),
    'clubsSavedEventSearchesAdded',
      public.lifetime_stat(
        'clubs_saved_event_searches_added'),
    'clubsSavedEventSearchesAddedToday',
      public.daily_stat(
        'clubs_saved_event_searches_added'),
    'clubsSavedEventSearchesEdited',
      public.lifetime_stat(
        'clubs_saved_event_searches_edited'),
    'clubsSavedEventSearchesDeleted',
      public.lifetime_stat(
        'clubs_saved_event_searches_deleted'),
    'clubsSavedEventSearchViews',
      public.lifetime_stat(
        'clubs_saved_event_searches_views'),
    'clubsSavedEventSearchViewsToday',
      public.daily_stat(
        'clubs_saved_event_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_event_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_event_search_stats()
  to authenticated;

-- Jam saved room searches read gains the scope
-- filter toggle state (v650 SMALL); otherwise
-- the v649 read is unchanged.
create or replace function
  public.jam_saved_room_search_scope_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_saved_room_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'jam_saved_room_searches_scope_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.jam_saved_room_search_scope_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_jam_saved_room_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_saved_room_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'jam_saved_room_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_room_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'scopeFilterEnabled', public
      .jam_saved_room_search_scope_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_room_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
          'code', r.code,
          'hostUsername',
            coalesce('@' || nullif(p.username, ''),
              r.host_name),
          'trackTitle', r.track_title,
          'trackSubtitle', r.track_subtitle,
          'isPublic', r.is_public,
          'isPlaying', r.is_playing)
        order by r.is_playing desc, r.created_at desc)
      from public.listening_rooms r
      left join public.user_profiles p
        on p.id = r.host_id
      where r.expires_at > now()
        and ((r.is_public and not exists (
                select 1 from public.site_settings
                where key = 'jam_live_rooms_enabled'
                  and value = 'false'))
          or r.host_id = v_me
          or exists (
            select 1 from public.listening_members m
            where m.room_code = r.code
              and m.user_id = v_me))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_room_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_room_searches(boolean)
  to authenticated;

-- Count a scope-filter use; never which scope.
create or replace function
  public.record_jam_saved_room_search_scope_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .jam_saved_room_search_scope_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_room_search_scope_filter_uses');
  perform public.bump_daily_stat(
    'jam_saved_room_search_scope_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_saved_room_search_scope_filter()
  from public, anon;
grant execute on function
  public.record_jam_saved_room_search_scope_filter()
  to authenticated;

create or replace function
  public.admin_jam_saved_room_search_scope_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedRoomSearchScopeFilterUses',
      public.lifetime_stat(
        'jam_saved_room_search_scope_filter_uses'),
    'jamSavedRoomSearchScopeFilterUsesToday',
      public.daily_stat(
        'jam_saved_room_search_scope_filter_uses'));
end;
$$;
revoke all on function
  public.admin_jam_saved_room_search_scope_filter_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_room_search_scope_filter_stats()
  to authenticated;

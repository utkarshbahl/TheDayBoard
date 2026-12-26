-- Clubs saved member searches (v666 BIG)
-- + Games saved achievement search game filter
-- (v666 SMALL). Saved member searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional central role and
-- an optional central club); the line naming
-- visible opted-in members who match (keyword
-- in @username, club or role) is worked out on
-- open on the server with the member directory
-- visibility rules -- only opt-in visible rows,
-- blocked pairs excluded both ways, and your
-- own listings never match -- nothing about a
-- match is stored and no alerts are sent. Game
-- filter: plain All plus each central game
-- present in your own saved achievement
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- game. Lifetime counters only grow. Bounds
-- mirror CLUBS.savedMemberSearches (roles
-- central in CLUBS.memberDirectory, clubs from
-- CLUBS.items) and
-- GAMES.savedAchievementSearches.gameFilter.

insert into public.site_settings (key, value) values
  ('clubs_saved_member_searches_enabled', 'true'),
  ('games_saved_achievement_searches_game_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_member_searches_added', 0),
  ('clubs_saved_member_searches_edited', 0),
  ('clubs_saved_member_searches_deleted', 0),
  ('clubs_saved_member_searches_views', 0),
  ('games_saved_achievement_search_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.clubs_saved_member_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  role text not null default ''
    check (role in ('', 'member', 'core', 'lead',
      'coordinator', 'volunteer')),
  club_slug text not null default ''
    check (club_slug in ('', 'astronomy', 'cipher',
      'cybros', 'e-cell', 'finlogue', 'phoenix',
      'qbit', 'tedx', 'aaveg', 'capriccio',
      'eminence', 'fundoo', 'imagination',
      'insignia', 'rendition', 'sankalp',
      'vignette', 'badminton', 'basketball',
      'carrom', 'chess', 'cricket', 'football',
      'kabaddi', 'lawn-tennis', 'squash',
      'table-tennis', 'volleyball', 'zenith')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  clubs_saved_member_searches_user_idx
  on public.clubs_saved_member_searches
  (user_id, created_at desc);

alter table public.clubs_saved_member_searches
  enable row level security;
revoke all on public.clubs_saved_member_searches
  from public, anon;
revoke all on public.clubs_saved_member_searches
  from authenticated;
grant select on public.clubs_saved_member_searches
  to authenticated;
drop policy if exists
  "Own clubs saved member searches only"
  on public.clubs_saved_member_searches;
create policy
  "Own clubs saved member searches only"
  on public.clubs_saved_member_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'clubs_saved_member_searches')
  then
    alter publication supabase_realtime add table
      public.clubs_saved_member_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_member_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_saved_member_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_member_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.clubs_saved_member_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_member_directory_enabled();
$$;
revoke all on function
  public.clubs_saved_member_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only visible opted-in
-- members by @username with club and role,
-- using the member directory visibility rules:
-- blocked pairs excluded in both directions and
-- the caller's own listings never match; none
-- while off or while the directory is off.
create or replace function
  public.my_clubs_saved_member_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_member_searches_enabled();
  v_parent boolean :=
    public.clubs_saved_member_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_member_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_member_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'role', s.role,
          'clubSlug', s.club_slug,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', p.username,
                  'clubSlug', m.club_slug,
                  'role', m.role)
                order by m.club_slug, p.username)
              from public.club_member_directory m
              join public.user_profiles p
                on p.id = m.user_id
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(ltrim(btrim(s.keyword), '@')),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw_user) k
              where m.visible
                and m.user_id <> v_me
                and p.username is not null
                and btrim(p.username) <> ''
                and (s.role = '' or m.role = s.role)
                and (s.club_slug = ''
                  or m.club_slug = s.club_slug)
                and not exists (
                  select 1 from public.user_blocks b
                  where (b.blocker_id = v_me
                         and b.blocked_id = m.user_id)
                     or (b.blocker_id = m.user_id
                         and b.blocked_id = v_me))
                and (
                  lower(p.username) like
                    '%' || k.kw_user || '%'
                  or lower(m.club_slug) like
                    '%' || k.kw
                    || '%'
                  or lower(replace(m.club_slug, '-', ' '))
                    like '%' || k.kw
                    || '%'
                  or lower(m.role) like
                    '%' || k.kw
                    || '%'
                  or lower(case m.role
                       when 'core' then 'Core team'
                       else m.role end) like
                    '%' || k.kw
                    || '%'
                  or lower(case m.club_slug
                       when 'e-cell' then 'E-Cell'
                       when 'tedx' then 'TEDx'
                       else replace(m.club_slug, '-',
                         ' ') end) like
                    '%' || k.kw
                    || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_member_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_member_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_member_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_clubs_saved_member_search(
    p_id uuid,
    p_keyword text,
    p_role text,
    p_club_slug text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_role text := btrim(coalesce(p_role, ''));
  v_club text := btrim(coalesce(p_club_slug, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.clubs_saved_member_searches_enabled()
      or not public
        .clubs_saved_member_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_role not in ('', 'member', 'core', 'lead',
        'coordinator', 'volunteer')
      or v_club not in ('', 'astronomy', 'cipher',
        'cybros', 'e-cell', 'finlogue', 'phoenix',
        'qbit', 'tedx', 'aaveg', 'capriccio',
        'eminence', 'fundoo', 'imagination',
        'insignia', 'rendition', 'sankalp',
        'vignette', 'badminton', 'basketball',
        'carrom', 'chess', 'cricket', 'football',
        'kabaddi', 'lawn-tennis', 'squash',
        'table-tennis', 'volleyball', 'zenith') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.clubs_saved_member_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.clubs_saved_member_searches (
      user_id, keyword, role, club_slug)
    values (v_me, v_keyword, v_role, v_club)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_member_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_member_searches_added');
  else
    update public.clubs_saved_member_searches
    set keyword = v_keyword,
        role = v_role,
        club_slug = v_club,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_member_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_member_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_clubs_saved_member_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_clubs_saved_member_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_clubs_saved_member_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.clubs_saved_member_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_member_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_member_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_member_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_member_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_member_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedMemberSearchesNow',
      (select count(*)
        from public.clubs_saved_member_searches),
    'clubsSavedMemberSearchPeopleNow',
      (select count(distinct user_id)
        from public.clubs_saved_member_searches),
    'clubsSavedMemberSearchesAdded',
      public.lifetime_stat(
        'clubs_saved_member_searches_added'),
    'clubsSavedMemberSearchesAddedToday',
      public.daily_stat(
        'clubs_saved_member_searches_added'),
    'clubsSavedMemberSearchesEdited',
      public.lifetime_stat(
        'clubs_saved_member_searches_edited'),
    'clubsSavedMemberSearchesDeleted',
      public.lifetime_stat(
        'clubs_saved_member_searches_deleted'),
    'clubsSavedMemberSearchViews',
      public.lifetime_stat(
        'clubs_saved_member_searches_views'),
    'clubsSavedMemberSearchViewsToday',
      public.daily_stat(
        'clubs_saved_member_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_member_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_member_search_stats()
  to authenticated;

create or replace function
  public.games_saved_achievement_search_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_saved_achievement_searches_enabled()
    and public
      .games_saved_achievement_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_achievement_searches_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_saved_achievement_search_game_filter_enabled()
  from public, anon, authenticated;

-- Games saved achievement searches read gains
-- the game filter toggle state (v666 SMALL);
-- otherwise the v665 read is unchanged.
create or replace function
  public.my_games_saved_achievement_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_achievement_searches_enabled();
  v_parent boolean :=
    public.games_saved_achievement_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_achievement_searches_views');
    perform public.bump_daily_stat(
      'games_saved_achievement_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'gameFilterEnabled', public
      .games_saved_achievement_search_game_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.games_saved_achievement_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'entries', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', e.id,
            'title', e.title,
            'game', e.game,
            'achievedOn', e.achieved_on,
            'score', e.score)
          order by e.achieved_on desc, e.title)
        from public.games_achievement_diary e
        where e.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_games_saved_achievement_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_achievement_searches(boolean)
  to authenticated;

-- Count a game-filter use; never which game.
create or replace function
  public.record_games_saved_achievement_search_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_achievement_search_game_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_achievement_search_game_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_achievement_search_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_saved_achievement_search_game_filter()
  from public, anon;
grant execute on function
  public.record_games_saved_achievement_search_game_filter()
  to authenticated;

create or replace function
  public.admin_games_saved_achievement_search_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedAchievementSearchGameFilterUses',
      public.lifetime_stat(
        'games_saved_achievement_search_game_filter_uses'),
    'gamesSavedAchievementSearchGameFilterUsesToday',
      public.daily_stat(
        'games_saved_achievement_search_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_saved_achievement_search_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_achievement_search_game_filter_stats()
  to authenticated;

-- Placements saved company searches (v640 BIG) +
-- Games saved challenge search game filter
-- (v640 SMALL).
-- Saved company searches: a signed-in person
-- keeps their own searches only (a keyword plus
-- an optional central application status); the
-- line naming companies from their own
-- applications that match is worked out on open
-- from their own applications, nothing about a
-- match is stored and no alerts are sent. Game
-- filter: plain All plus each central challenge
-- game present in your own saved challenge
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- game. Lifetime counters only grow. Bounds
-- mirror PLACEMENTS.savedCompanySearches (with
-- PLACEMENTS.tracker.statuses) and
-- GAMES.savedChallengeSearches.gameFilter.

insert into public.site_settings (key, value) values
  ('placements_saved_company_searches_enabled', 'true'),
  ('games_saved_challenge_searches_game_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_saved_company_searches_added', 0),
  ('placement_saved_company_searches_edited', 0),
  ('placement_saved_company_searches_deleted', 0),
  ('placement_saved_company_searches_views', 0),
  ('games_saved_challenge_search_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_saved_company_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  status text not null default ''
    check (status in ('', 'Applied', 'Shortlisted',
      'Interview', 'Offer', 'Rejected',
      'Withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_saved_company_searches_user_idx
  on public.placement_saved_company_searches
  (user_id, created_at desc);

alter table public.placement_saved_company_searches
  enable row level security;
revoke all on public.placement_saved_company_searches
  from public, anon;
revoke all on public.placement_saved_company_searches
  from authenticated;
grant select on public.placement_saved_company_searches
  to authenticated;
drop policy if exists "Own placement saved company searches only"
  on public.placement_saved_company_searches;
create policy "Own placement saved company searches only"
  on public.placement_saved_company_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_saved_company_searches') then
    alter publication supabase_realtime
      add table public.placement_saved_company_searches;
  end if;
end $$;

create or replace function
  public.placements_saved_company_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_saved_company_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placements_saved_company_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_placement_saved_company_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placements_saved_company_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'placement_saved_company_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_company_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_company_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_company_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_company_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_placement_saved_company_search(
    p_id uuid,
    p_keyword text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.placements_saved_company_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'Applied',
        'Shortlisted', 'Interview', 'Offer',
        'Rejected', 'Withdrawn') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.placement_saved_company_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.placement_saved_company_searches (
      user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_saved_company_searches_added');
    perform public.bump_daily_stat(
      'placement_saved_company_searches_added');
  else
    update public.placement_saved_company_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'placement_saved_company_searches_edited');
    perform public.bump_daily_stat(
      'placement_saved_company_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_saved_company_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_placement_saved_company_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_placement_saved_company_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.placement_saved_company_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_company_searches_deleted');
  perform public.bump_daily_stat(
    'placement_saved_company_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_saved_company_search(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_saved_company_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_placement_saved_company_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedCompanySearchesNow', (select count(*)
      from public.placement_saved_company_searches),
    'placementSavedCompanySearchPeopleNow',
      (select count(distinct user_id)
        from public.placement_saved_company_searches),
    'placementSavedCompanySearchesAdded',
      public.lifetime_stat(
        'placement_saved_company_searches_added'),
    'placementSavedCompanySearchesAddedToday',
      public.daily_stat(
        'placement_saved_company_searches_added'),
    'placementSavedCompanySearchesEdited',
      public.lifetime_stat(
        'placement_saved_company_searches_edited'),
    'placementSavedCompanySearchesDeleted',
      public.lifetime_stat(
        'placement_saved_company_searches_deleted'),
    'placementSavedCompanySearchViews',
      public.lifetime_stat(
        'placement_saved_company_searches_views'),
    'placementSavedCompanySearchViewsToday',
      public.daily_stat(
        'placement_saved_company_searches_views'));
end;
$$;
revoke all on function
  public.admin_placement_saved_company_search_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_company_search_stats()
  to authenticated;

-- Games saved challenge searches read gains the
-- game filter toggle state (v640 SMALL); otherwise
-- the v639 read is unchanged.
create or replace function
  public.games_saved_challenge_search_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_saved_challenge_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_challenge_searches_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_saved_challenge_search_game_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_games_saved_challenge_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_challenge_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'games_saved_challenge_searches_views');
    perform public.bump_daily_stat(
      'games_saved_challenge_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'gameFilterEnabled', public
      .games_saved_challenge_search_game_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.games_saved_challenge_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_challenge_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_challenge_searches(boolean)
  to authenticated;

-- Count a game-filter use; never which game.
create or replace function
  public.record_games_saved_challenge_search_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_challenge_search_game_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_challenge_search_game_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_challenge_search_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_saved_challenge_search_game_filter()
  from public, anon;
grant execute on function
  public.record_games_saved_challenge_search_game_filter()
  to authenticated;

create or replace function
  public.admin_games_saved_challenge_search_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedChallengeSearchGameFilterUses',
      public.lifetime_stat(
        'games_saved_challenge_search_game_filter_uses'),
    'gamesSavedChallengeSearchGameFilterUsesToday',
      public.daily_stat(
        'games_saved_challenge_search_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_saved_challenge_search_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_challenge_search_game_filter_stats()
  to authenticated;

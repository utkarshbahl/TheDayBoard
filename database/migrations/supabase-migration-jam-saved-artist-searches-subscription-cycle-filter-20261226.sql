-- Jam saved artist searches (v674 BIG) + Split
-- saved subscription search cycle filter (v674
-- SMALL). Saved artist searches: a signed-in
-- person keeps their own searches only (a
-- keyword plus a central scope: all, followed,
-- or history); the line naming artists that
-- match is worked out on open on the server
-- from their own followed artists and/or their
-- own Jam history only -- artist name only,
-- deduped case-insensitively, no play counts --
-- nothing about a match is stored and no alerts
-- are sent. A scope needs followed artists
-- and/or Jam history on. Cycle filter: plain
-- All plus each central cycle present in your
-- own saved subscription searches (any-cycle
-- searches only under All, central order),
-- composing with the own-search text; only a
-- count of uses is recorded, never which cycle.
-- Lifetime counters only grow. Bounds mirror
-- LISTENING.savedArtistSearches and
-- SPLIT.savedSubscriptionSearches.cycleFilter
-- (cycles in SPLIT.subscriptions).

insert into public.site_settings (key, value) values
  ('jam_saved_artist_searches_enabled', 'true'),
  ('split_saved_subscription_searches_cycle_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_saved_artist_searches_added', 0),
  ('jam_saved_artist_searches_edited', 0),
  ('jam_saved_artist_searches_deleted', 0),
  ('jam_saved_artist_searches_views', 0),
  ('jam_saved_artist_searches_taps', 0),
  ('split_saved_subscription_search_cycle_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.jam_saved_artist_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default 'all'
    check (scope in ('all', 'followed', 'history')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  jam_saved_artist_searches_user_idx
  on public.jam_saved_artist_searches
  (user_id, created_at desc);

alter table public.jam_saved_artist_searches
  enable row level security;
revoke all on public.jam_saved_artist_searches
  from public, anon;
revoke all on public.jam_saved_artist_searches
  from authenticated;
grant select on public.jam_saved_artist_searches
  to authenticated;
drop policy if exists
  "Own jam saved artist searches only"
  on public.jam_saved_artist_searches;
create policy
  "Own jam saved artist searches only"
  on public.jam_saved_artist_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'jam_saved_artist_searches')
  then
    alter publication supabase_realtime add table
      public.jam_saved_artist_searches;
  end if;
end $$;

create or replace function
  public.jam_saved_artist_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_saved_artist_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.jam_saved_artist_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- followed artists and/or Jam history artists,
-- per scope, artist name only. None while off;
-- a source that is off contributes nothing.
create or replace function
  public.my_jam_saved_artist_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_saved_artist_searches_enabled();
  v_followed boolean :=
    public.jam_followed_artists_enabled();
  v_history boolean :=
    public.jam_my_history_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and (v_followed or v_history) then
    perform public.bump_lifetime_stat(
      'jam_saved_artist_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_artist_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'followedEnabled', v_followed,
    'historyEnabled', v_history,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled then coalesce((
              select jsonb_agg(m.artist
                order by lower(m.artist))
              from (
                select distinct on (lower(a.artist))
                  a.artist
                from (
                  select f.artist_name as artist,
                    0 as pri
                  from public.jam_followed_artists f
                  where f.user_id = v_me
                    and v_followed
                    and s.scope in ('all', 'followed')
                  union all
                  select btrim(h.track_subtitle), 1
                  from public.jam_my_history h
                  where h.user_id = v_me
                    and v_history
                    and s.scope in ('all', 'history')
                    and h.track_subtitle is not null
                    and btrim(h.track_subtitle) <> ''
                ) a
                cross join lateral (select
                  replace(replace(replace(
                    lower(btrim(s.keyword)),
                    '\', '\\'), '%', '\%'),
                    '_', '\_') as kw) k
                where lower(a.artist) like
                  '%' || k.kw || '%'
                order by lower(a.artist), a.pri
              ) m)
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_artist_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_artist_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_artist_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. The chosen
-- scope's source must be on (all needs either).
create or replace function
  public.save_jam_saved_artist_search(
    p_id uuid,
    p_keyword text,
    p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_scope text := btrim(coalesce(p_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_saved_artist_searches_enabled()
      or (v_scope = 'followed'
        and not public.jam_followed_artists_enabled())
      or (v_scope = 'history'
        and not public.jam_my_history_enabled())
      or (v_scope = 'all'
        and not public.jam_followed_artists_enabled()
        and not public.jam_my_history_enabled())
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_scope not in ('all', 'followed', 'history')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.jam_saved_artist_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.jam_saved_artist_searches (
        user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'jam_saved_artist_searches_added');
    perform public.bump_daily_stat(
      'jam_saved_artist_searches_added');
  else
    update public.jam_saved_artist_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'jam_saved_artist_searches_edited');
    perform public.bump_daily_stat(
      'jam_saved_artist_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_jam_saved_artist_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_jam_saved_artist_search(uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_jam_saved_artist_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.jam_saved_artist_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_artist_searches_deleted');
  perform public.bump_daily_stat(
    'jam_saved_artist_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_jam_saved_artist_search(uuid)
  from public, anon;
grant execute on function
  public.delete_jam_saved_artist_search(uuid)
  to authenticated;

-- Count an artist tap; never which artist.
create or replace function
  public.record_jam_saved_artist_search_tap()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_saved_artist_searches_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_artist_searches_taps');
  perform public.bump_daily_stat(
    'jam_saved_artist_searches_taps');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_saved_artist_search_tap()
  from public, anon;
grant execute on function
  public.record_jam_saved_artist_search_tap()
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_jam_saved_artist_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedArtistSearchesNow',
      (select count(*)
        from public.jam_saved_artist_searches),
    'jamSavedArtistSearchPeopleNow',
      (select count(distinct user_id)
        from public.jam_saved_artist_searches),
    'jamSavedArtistSearchesAdded',
      public.lifetime_stat(
        'jam_saved_artist_searches_added'),
    'jamSavedArtistSearchesAddedToday',
      public.daily_stat(
        'jam_saved_artist_searches_added'),
    'jamSavedArtistSearchesEdited',
      public.lifetime_stat(
        'jam_saved_artist_searches_edited'),
    'jamSavedArtistSearchesDeleted',
      public.lifetime_stat(
        'jam_saved_artist_searches_deleted'),
    'jamSavedArtistSearchViews',
      public.lifetime_stat(
        'jam_saved_artist_searches_views'),
    'jamSavedArtistSearchViewsToday',
      public.daily_stat(
        'jam_saved_artist_searches_views'),
    'jamSavedArtistSearchTaps',
      public.lifetime_stat(
        'jam_saved_artist_searches_taps'),
    'jamSavedArtistSearchTapsToday',
      public.daily_stat(
        'jam_saved_artist_searches_taps'));
end;
$$;
revoke all on function
  public.admin_jam_saved_artist_search_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_artist_search_stats()
  to authenticated;

create or replace function
  public.split_saved_subscription_search_cycle_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_subscription_searches_enabled()
    and public
      .split_saved_subscription_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_subscription_searches_cycle_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_subscription_search_cycle_filter_enabled()
  from public, anon, authenticated;

-- Split saved subscription searches read gains
-- the cycle filter toggle state (v674 SMALL);
-- otherwise the v673 read is unchanged.
create or replace function
  public.my_split_saved_subscription_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_subscription_searches_enabled();
  v_parent boolean := public
    .split_saved_subscription_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_subscription_searches_views');
    perform public.bump_daily_stat(
      'split_saved_subscription_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'cycleFilterEnabled', public
      .split_saved_subscription_search_cycle_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'cycle', s.cycle,
          'category', s.category,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', t.name,
                  'amountPaise', t.amount_paise,
                  'cycle', t.cycle,
                  'category', t.category,
                  'status', t.status,
                  'renewalDate', t.renewal_date)
                order by t.renewal_date, t.name)
              from public.split_subscriptions t
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where t.user_id = v_me
                and (s.cycle = ''
                  or t.cycle = s.cycle)
                and (s.category = ''
                  or t.category = s.category)
                and (
                  lower(t.name) like
                    '%' || k.kw || '%'
                  or lower(t.category) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.split_saved_subscription_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_subscription_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_subscription_searches(boolean)
  to authenticated;

-- Count a cycle-filter use; never which cycle.
create or replace function
  public.record_split_saved_subscription_search_cycle_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_subscription_search_cycle_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_subscription_search_cycle_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_subscription_search_cycle_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_subscription_search_cycle_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_subscription_search_cycle_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_subscription_search_cycle_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedSubscriptionSearchCycleFilterUses',
      public.lifetime_stat(
        'split_saved_subscription_search_cycle_filter_uses'),
    'splitSavedSubscriptionSearchCycleFilterUsesToday',
      public.daily_stat(
        'split_saved_subscription_search_cycle_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_subscription_search_cycle_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_subscription_search_cycle_filter_stats()
  to authenticated;

-- Academics saved formula searches (v675 BIG)
-- + Jam saved artist search scope filter (v675
-- SMALL). Saved formula searches: a signed-in
-- person keeps their own searches only (a
-- keyword plus an optional subject chosen from
-- the subjects present in their own formula
-- sheets; the vault keeps subjects as their own
-- words, so there is no central subject list);
-- the line naming their own formula sheets that
-- match (keyword in title, subject or unit or
-- topic) is worked out on open on the server
-- from their own sheets only -- title, subject
-- and unit or topic, never the formulas or the
-- link -- nothing about a match is stored and
-- no alerts are sent. Scope filter: plain All
-- plus Followed and/or History when a saved
-- search with that exact scope is present in
-- your own saved searches, composing with the
-- own-search text. Careful with the word All:
-- the All filter shows every saved search
-- (including ones saved with the all scope);
-- Followed and History show only saved searches
-- saved with that exact scope, and there is no
-- separate chip for the all scope. Only a count
-- of uses is recorded, never which scope.
-- Lifetime counters only grow. Bounds mirror
-- ACADEMICS.savedFormulaSearches (subject bound
-- mirrors ACADEMICS.formulaSheetVault) and
-- LISTENING.savedArtistSearches.scopeFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_formula_searches_enabled',
    'true'),
  ('jam_saved_artist_searches_scope_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_formula_searches_added', 0),
  ('academics_saved_formula_searches_edited', 0),
  ('academics_saved_formula_searches_deleted', 0),
  ('academics_saved_formula_searches_views', 0),
  ('jam_saved_artist_search_scope_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_formula_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_formula_searches_user_idx
  on public.academics_saved_formula_searches
  (user_id, created_at desc);

alter table public.academics_saved_formula_searches
  enable row level security;
revoke all on public.academics_saved_formula_searches
  from public, anon;
revoke all on public.academics_saved_formula_searches
  from authenticated;
grant select on public.academics_saved_formula_searches
  to authenticated;
drop policy if exists
  "Own academics saved formula searches only"
  on public.academics_saved_formula_searches;
create policy
  "Own academics saved formula searches only"
  on public.academics_saved_formula_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_formula_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_formula_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_formula_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_formula_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_formula_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_formula_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_formula_sheet_vault_enabled();
$$;
revoke all on function
  public.academics_saved_formula_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Subjects are the distinct subjects
-- present in the caller's own formula sheets.
-- Matches are only the caller's own sheets, by
-- title, subject and unit or topic; never the
-- formulas or the link. None while off or while
-- the vault is off.
create or replace function
  public.my_academics_saved_formula_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_formula_searches_enabled();
  v_parent boolean := public
    .academics_saved_formula_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_formula_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_formula_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjects', case
      when v_enabled and v_parent then coalesce((
        select jsonb_agg(d.subject order by d.subject)
        from (select distinct btrim(f.subject) as subject
              from public.academics_formula_sheets f
              where f.user_id = v_me
                and btrim(f.subject) <> '') d),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', f.title,
                  'subject', f.subject,
                  'unitTopic', f.unit_topic)
                order by f.title, f.subject)
              from public.academics_formula_sheets f
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where f.user_id = v_me
                and (s.subject = ''
                  or btrim(f.subject) = s.subject)
                and (
                  lower(f.title) like
                    '%' || k.kw || '%'
                  or lower(f.subject) like
                    '%' || k.kw || '%'
                  or lower(f.unit_topic) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_formula_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_formula_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_formula_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. A chosen
-- subject must be present in your own formula
-- sheets (or already be this saved search's
-- subject, so editing still works if the sheet
-- it came from was deleted).
create or replace function
  public.save_academics_saved_formula_search(
    p_id uuid,
    p_keyword text,
    p_subject text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_formula_searches_enabled()
      or not public
        .academics_saved_formula_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 120
      or (v_subject <> ''
        and not exists (
          select 1 from public.academics_formula_sheets f
          where f.user_id = v_me
            and btrim(f.subject) = v_subject)
        and not exists (
          select 1
          from public.academics_saved_formula_searches s
          where s.id = p_id and s.user_id = v_me
            and s.subject = v_subject)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_formula_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_formula_searches (
        user_id, keyword, subject)
    values (v_me, v_keyword, v_subject)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_formula_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_formula_searches_added');
  else
    update public.academics_saved_formula_searches
    set keyword = v_keyword,
        subject = v_subject,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_formula_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_formula_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_formula_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_formula_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_formula_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_formula_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_formula_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_formula_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_formula_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_formula_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_formula_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedFormulaSearchesNow',
      (select count(*)
        from public.academics_saved_formula_searches),
    'academicsSavedFormulaSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_formula_searches),
    'academicsSavedFormulaSearchesAdded',
      public.lifetime_stat(
        'academics_saved_formula_searches_added'),
    'academicsSavedFormulaSearchesAddedToday',
      public.daily_stat(
        'academics_saved_formula_searches_added'),
    'academicsSavedFormulaSearchesEdited',
      public.lifetime_stat(
        'academics_saved_formula_searches_edited'),
    'academicsSavedFormulaSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_formula_searches_deleted'),
    'academicsSavedFormulaSearchViews',
      public.lifetime_stat(
        'academics_saved_formula_searches_views'),
    'academicsSavedFormulaSearchViewsToday',
      public.daily_stat(
        'academics_saved_formula_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_formula_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_formula_search_stats()
  to authenticated;

create or replace function
  public.jam_saved_artist_search_scope_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_saved_artist_searches_enabled()
    and (public.jam_followed_artists_enabled()
      or public.jam_my_history_enabled())
    and not exists (select 1 from public.site_settings
      where key =
        'jam_saved_artist_searches_scope_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.jam_saved_artist_search_scope_filter_enabled()
  from public, anon, authenticated;

-- Jam saved artist searches read gains the scope
-- filter toggle state (v675 SMALL); otherwise
-- the v674 read is unchanged.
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
    'scopeFilterEnabled', public
      .jam_saved_artist_search_scope_filter_enabled(),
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

-- Count a scope-filter use; never which scope.
create or replace function
  public.record_jam_saved_artist_search_scope_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .jam_saved_artist_search_scope_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_artist_search_scope_filter_uses');
  perform public.bump_daily_stat(
    'jam_saved_artist_search_scope_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_saved_artist_search_scope_filter()
  from public, anon;
grant execute on function
  public.record_jam_saved_artist_search_scope_filter()
  to authenticated;

create or replace function
  public.admin_jam_saved_artist_search_scope_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedArtistSearchScopeFilterUses',
      public.lifetime_stat(
        'jam_saved_artist_search_scope_filter_uses'),
    'jamSavedArtistSearchScopeFilterUsesToday',
      public.daily_stat(
        'jam_saved_artist_search_scope_filter_uses'));
end;
$$;
revoke all on function
  public.admin_jam_saved_artist_search_scope_filter_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_artist_search_scope_filter_stats()
  to authenticated;

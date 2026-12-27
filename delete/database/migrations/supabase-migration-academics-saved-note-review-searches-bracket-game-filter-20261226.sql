-- Academics saved note-review searches
-- (v702 BIG) + Games saved bracket
-- search game filter (v702 SMALL).
-- Saved note-review searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional subject in their own words,
-- as note reviews use, and/or an
-- optional status from the central
-- note review status labels); the line
-- naming note reviews they take part
-- in only (subject, title, the other
-- person as @username or open to
-- volunteers, and status exactly as
-- the panel shows them; keyword
-- matches subject, title, @username
-- or status; a chosen subject or
-- status restricts) is worked out on
-- open on the server for participants
-- only, blocked people excluded.
-- Topics, links, notes and comments
-- are never in the payload. Nothing
-- about a match is stored and no
-- alerts are sent. Game filter: plain
-- All plus each central bracket game
-- present in your own saved bracket
-- searches (any-game searches only
-- under All), central bracket game
-- order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which game.
-- Lifetime counters only grow. Bounds
-- mirror ACADEMICS.noteReviews,
-- ACADEMICS.noteReviews.savedSearches,
-- GAMES.savedBracketSearches and
-- GAMES.savedBracketSearches
-- .gameFilter.

insert into public.site_settings (key, value) values
  ('academics_note_review_saved_searches_enabled',
    'true'),
  ('games_saved_bracket_searches_game_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_note_review_saved_searches_added', 0),
  ('academics_note_review_saved_searches_edited', 0),
  ('academics_note_review_saved_searches_deleted', 0),
  ('academics_note_review_saved_searches_views', 0),
  ('games_saved_bracket_search_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_note_review_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  status text not null default ''
    check (status in ('', 'open', 'requested',
      'accepted', 'declined', 'reviewed',
      'changes', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_note_review_saved_searches_user_idx
  on public.academics_note_review_saved_searches
  (user_id, created_at desc);

alter table public.academics_note_review_saved_searches
  enable row level security;
revoke all on public.academics_note_review_saved_searches
  from public, anon;
revoke all on public.academics_note_review_saved_searches
  from authenticated;
grant select on public.academics_note_review_saved_searches
  to authenticated;
drop policy if exists
  "Own academics note review saved searches only"
  on public.academics_note_review_saved_searches;
create policy
  "Own academics note review saved searches only"
  on public.academics_note_review_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_note_review_saved_searches')
  then
    alter publication supabase_realtime add table
      public.academics_note_review_saved_searches;
  end if;
end $$;

create or replace function
  public.academics_note_review_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_note_review_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_note_review_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_note_review_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_note_reviews_enabled();
$$;
revoke all on function
  public.academics_note_review_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are note
-- reviews you take part in only, as
-- submitter or reviewer, exactly as the
-- panel shows them: subject, title, the
-- other person as @username (empty when
-- open to volunteers) and status.
-- Topics, links, notes and comments are
-- never in the payload. None while off
-- or while note reviews are off.
create or replace function
  public.my_academics_note_review_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_note_review_saved_searches_enabled();
  v_parent boolean := public
    .academics_note_review_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_note_review_saved_searches_views');
    perform public.bump_daily_stat(
      'academics_note_review_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'subject', n.subject,
                  'title', n.title,
                  'username', coalesce(
                    case when n.submitter_id = v_me
                      then rp.username
                      else sp.username end, ''),
                  'status', n.status)
                order by n.updated_at desc,
                  n.created_at desc, n.id)
              from public.academics_note_reviews n
              join public.user_profiles sp
                on sp.id = n.submitter_id
              left join public.user_profiles rp
                on rp.id = n.reviewer_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(btrim(s.subject)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as subj) k
              where (n.submitter_id = v_me
                  or n.reviewer_id = v_me)
                and not exists (
                  select 1
                  from public.user_blocks b
                  where n.reviewer_id is not null
                    and ((b.blocker_id = v_me
                          and b.blocked_id =
                            case
                              when n.submitter_id = v_me
                                then n.reviewer_id
                              else n.submitter_id end)
                      or (b.blocked_id = v_me
                          and b.blocker_id =
                            case
                              when n.submitter_id = v_me
                                then n.reviewer_id
                              else n.submitter_id end)))
                and (s.status = ''
                  or n.status = s.status)
                and (s.subject = ''
                  or lower(n.subject) like
                    '%' || k.subj || '%')
                and (lower(n.subject) like
                      '%' || k.kw || '%'
                  or lower(n.title) like
                      '%' || k.kw || '%'
                  or lower(coalesce(
                      case when n.submitter_id = v_me
                        then rp.username
                        else sp.username end, ''))
                    like '%' || k.kw || '%'
                  or lower(n.status) like
                      '%' || k.kw || '%'
                  or lower(case n.status
                       when 'open'
                         then 'Open to volunteers'
                       when 'requested'
                         then 'Review requested'
                       when 'accepted'
                         then 'In review'
                       when 'declined'
                         then 'Declined'
                       when 'reviewed'
                         then 'Reviewed'
                       when 'changes'
                         then 'Changes suggested'
                       when 'resolved'
                         then 'Resolved'
                       else n.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_note_review_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_note_review_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_note_review_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Subject is your own words (or empty
-- for any) and status a central note
-- review status (or empty for any).
create or replace function
  public.save_academics_note_review_saved_search(
    p_id uuid,
    p_keyword text,
    p_subject text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_note_review_saved_searches_enabled()
      or not public
        .academics_note_review_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80
      or v_status not in ('', 'open', 'requested',
        'accepted', 'declined', 'reviewed',
        'changes', 'resolved') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_note_review_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_note_review_saved_searches (
        user_id, keyword, subject, status)
    values (v_me, v_keyword, v_subject, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_note_review_saved_searches_added');
    perform public.bump_daily_stat(
      'academics_note_review_saved_searches_added');
  else
    update public.academics_note_review_saved_searches
    set keyword = v_keyword,
        subject = v_subject,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_note_review_saved_searches_edited');
    perform public.bump_daily_stat(
      'academics_note_review_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_note_review_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_note_review_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_note_review_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from
    public.academics_note_review_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_note_review_saved_searches_deleted');
  perform public.bump_daily_stat(
    'academics_note_review_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_note_review_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_note_review_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_note_review_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsNoteReviewSavedSearchesNow',
      (select count(*)
        from public.academics_note_review_saved_searches),
    'academicsNoteReviewSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_note_review_saved_searches),
    'academicsNoteReviewSavedSearchesAdded',
      public.lifetime_stat(
        'academics_note_review_saved_searches_added'),
    'academicsNoteReviewSavedSearchesAddedToday',
      public.daily_stat(
        'academics_note_review_saved_searches_added'),
    'academicsNoteReviewSavedSearchesEdited',
      public.lifetime_stat(
        'academics_note_review_saved_searches_edited'),
    'academicsNoteReviewSavedSearchesDeleted',
      public.lifetime_stat(
        'academics_note_review_saved_searches_deleted'),
    'academicsNoteReviewSavedSearchViews',
      public.lifetime_stat(
        'academics_note_review_saved_searches_views'),
    'academicsNoteReviewSavedSearchViewsToday',
      public.daily_stat(
        'academics_note_review_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_note_review_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_note_review_saved_search_stats()
  to authenticated;

create or replace function
  public.games_saved_bracket_search_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_saved_bracket_searches_enabled()
    and public
      .games_saved_bracket_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_bracket_searches_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_saved_bracket_search_game_filter_enabled()
  from public, anon, authenticated;

-- Saved bracket searches read gains the
-- game filter toggle state (v702
-- SMALL); otherwise the v701 read is
-- unchanged.
create or replace function
  public.my_games_saved_bracket_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .games_saved_bracket_searches_enabled();
  v_parent boolean := public
    .games_saved_bracket_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_bracket_searches_views');
    perform public.bump_daily_stat(
      'games_saved_bracket_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'gameFilterEnabled', public
      .games_saved_bracket_search_game_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'size', s.size,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', b.title,
                  'game', b.game,
                  'size', b.size,
                  'status', b.status)
                order by b.created_at desc, b.id)
              from public.game_brackets b
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (b.organiser_id = v_me
                  or exists (select 1
                    from public
                      .game_bracket_participants p
                    where p.bracket_id = b.id
                      and p.user_id = v_me
                      and p.status = 'accepted'))
                and (s.game = '' or b.game = s.game)
                and (s.size is null
                  or b.size = s.size)
                and (lower(b.title) like
                      '%' || k.kw || '%'
                  or lower(b.game) like
                      '%' || k.kw || '%'
                  or lower(case b.game
                       when 'typing' then 'Key Rush'
                       when 'trivia' then 'Brain Rush'
                       when 'memory' then 'Pair Up'
                       when 'merge' then 'Merge 2048'
                       when 'snake' then 'Sky Snake'
                       when 'mines' then 'Minefield'
                       when 'word' then 'Word Duel'
                       else b.game end) like
                    '%' || k.kw || '%'
                  or lower(b.status) like
                      '%' || k.kw || '%'
                  or lower(case b.status
                       when 'open'
                         then 'Open — waiting to start'
                       when 'running' then 'Running'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       else b.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_bracket_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_bracket_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_bracket_searches(boolean)
  to authenticated;

-- Count a game-filter use; never
-- which game.
create or replace function
  public.record_games_saved_bracket_search_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_bracket_search_game_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_bracket_search_game_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_bracket_search_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_saved_bracket_search_game_filter()
  from public, anon;
grant execute on function
  public.record_games_saved_bracket_search_game_filter()
  to authenticated;

create or replace function
  public.admin_games_saved_bracket_search_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedBracketSearchGameFilterUses',
      public.lifetime_stat(
        'games_saved_bracket_search_game_filter_uses'),
    'gamesSavedBracketSearchGameFilterUsesToday',
      public.daily_stat(
        'games_saved_bracket_search_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_saved_bracket_search_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_bracket_search_game_filter_stats()
  to authenticated;

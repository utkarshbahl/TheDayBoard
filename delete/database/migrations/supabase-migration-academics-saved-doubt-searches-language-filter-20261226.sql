-- Academics saved doubt searches
-- (v690 BIG) + People saved language
-- search language filter (v690 SMALL).
-- Saved doubt searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional subject
-- in their own words, as doubt booking
-- uses, and/or an optional status from
-- the central doubt status labels); the
-- line naming their own doubt sessions
-- only (subject, the other person as
-- helper or requester @username, the
-- date and time and status exactly as
-- the booking UI shows them; keyword
-- matches subject, @username or status;
-- a chosen subject or status restricts)
-- is worked out on open on the server
-- for sessions they take part in only.
-- Topics, doubts and private notes are
-- never in the payload. Nothing about
-- a match is stored and no alerts are
-- sent. Language filter: plain All
-- plus each central language present
-- in your own saved language searches
-- (any-language searches only under
-- All), central language order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which language. Lifetime
-- counters only grow. Bounds mirror
-- ACADEMICS.doubtSessions,
-- ACADEMICS.doubtSessions.savedSearches,
-- PEOPLE.languageExchange.savedSearches
-- and PEOPLE.languageExchange
-- .savedSearches.languageFilter.

insert into public.site_settings (key, value) values
  ('academics_doubt_saved_searches_enabled',
    'true'),
  ('people_language_saved_searches_language_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_doubt_saved_searches_added', 0),
  ('academics_doubt_saved_searches_edited', 0),
  ('academics_doubt_saved_searches_deleted', 0),
  ('academics_doubt_saved_searches_views', 0),
  ('people_language_saved_search_language_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_doubt_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  status text not null default ''
    check (status in ('', 'requested', 'accepted',
      'declined', 'rescheduled', 'cancelled',
      'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_doubt_saved_searches_user_idx
  on public.academics_doubt_saved_searches
  (user_id, created_at desc);

alter table public.academics_doubt_saved_searches
  enable row level security;
revoke all on public.academics_doubt_saved_searches
  from public, anon;
revoke all on public.academics_doubt_saved_searches
  from authenticated;
grant select on public.academics_doubt_saved_searches
  to authenticated;
drop policy if exists
  "Own academics doubt saved searches only"
  on public.academics_doubt_saved_searches;
create policy
  "Own academics doubt saved searches only"
  on public.academics_doubt_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_doubt_saved_searches')
  then
    alter publication supabase_realtime add table
      public.academics_doubt_saved_searches;
  end if;
end $$;

create or replace function
  public.academics_doubt_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_doubt_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_doubt_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_doubt_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_doubt_sessions_enabled();
$$;
revoke all on function
  public.academics_doubt_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- doubt sessions only, as learner or
-- helper, exactly as the booking UI
-- shows them: subject, the other person
-- as helper or requester @username, the
-- preferred, agreed or rescheduled date
-- and time the UI shows, and status.
-- Topics, doubts and private notes are
-- never in the payload. None while off
-- or while doubt sessions are off.
create or replace function
  public.my_academics_doubt_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_doubt_saved_searches_enabled();
  v_parent boolean := public
    .academics_doubt_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_doubt_saved_searches_views');
    perform public.bump_daily_stat(
      'academics_doubt_saved_searches_views');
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
                  'subject', d.subject,
                  'role', case
                    when d.learner_id = v_me
                      then 'helper'
                    else 'requester' end,
                  'username', coalesce(
                    case when d.learner_id = v_me
                      then hp.username
                      else lp.username end, ''),
                  'at', case
                    when d.status = 'rescheduled'
                        and d.scheduled_at is not null
                      then d.scheduled_at
                    when d.status in
                        ('accepted', 'completed')
                        and d.scheduled_at is not null
                      then d.scheduled_at
                    else d.preferred_at end,
                  'atKind', case
                    when d.status = 'rescheduled'
                        and d.scheduled_at is not null
                      then 'rescheduled'
                    when d.status in
                        ('accepted', 'completed')
                        and d.scheduled_at is not null
                      then 'agreed'
                    else 'preferred' end,
                  'status', d.status)
                order by coalesce(d.scheduled_at,
                    d.preferred_at) desc,
                  d.created_at desc, d.id)
              from public.academics_doubt_sessions d
              join public.user_profiles lp
                on lp.id = d.learner_id
              join public.user_profiles hp
                on hp.id = d.helper_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(btrim(s.subject)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as subj) k
              where (d.learner_id = v_me
                  or d.helper_id = v_me)
                and (s.status = ''
                  or d.status = s.status)
                and (s.subject = ''
                  or lower(d.subject) like
                    '%' || k.subj || '%')
                and (lower(d.subject) like
                      '%' || k.kw || '%'
                  or lower(coalesce(
                      case when d.learner_id = v_me
                        then hp.username
                        else lp.username end, ''))
                    like '%' || k.kw || '%'
                  or lower(d.status) like
                      '%' || k.kw || '%'
                  or lower(case d.status
                       when 'requested'
                         then 'Requested'
                       when 'accepted'
                         then 'Accepted'
                       when 'declined'
                         then 'Declined'
                       when 'rescheduled'
                         then 'Rescheduled'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'completed'
                         then 'Completed'
                       else d.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_doubt_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_doubt_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_doubt_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Subject is your own words (or empty
-- for any) and status a central doubt
-- status (or empty for any).
create or replace function
  public.save_academics_doubt_saved_search(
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
        .academics_doubt_saved_searches_enabled()
      or not public
        .academics_doubt_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80
      or v_status not in ('', 'requested', 'accepted',
        'declined', 'rescheduled', 'cancelled',
        'completed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_doubt_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_doubt_saved_searches (
        user_id, keyword, subject, status)
    values (v_me, v_keyword, v_subject, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_doubt_saved_searches_added');
    perform public.bump_daily_stat(
      'academics_doubt_saved_searches_added');
  else
    update public.academics_doubt_saved_searches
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
      'academics_doubt_saved_searches_edited');
    perform public.bump_daily_stat(
      'academics_doubt_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_doubt_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_doubt_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_doubt_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_doubt_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_doubt_saved_searches_deleted');
  perform public.bump_daily_stat(
    'academics_doubt_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_doubt_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_doubt_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_doubt_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsDoubtSavedSearchesNow',
      (select count(*)
        from public.academics_doubt_saved_searches),
    'academicsDoubtSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_doubt_saved_searches),
    'academicsDoubtSavedSearchesAdded',
      public.lifetime_stat(
        'academics_doubt_saved_searches_added'),
    'academicsDoubtSavedSearchesAddedToday',
      public.daily_stat(
        'academics_doubt_saved_searches_added'),
    'academicsDoubtSavedSearchesEdited',
      public.lifetime_stat(
        'academics_doubt_saved_searches_edited'),
    'academicsDoubtSavedSearchesDeleted',
      public.lifetime_stat(
        'academics_doubt_saved_searches_deleted'),
    'academicsDoubtSavedSearchViews',
      public.lifetime_stat(
        'academics_doubt_saved_searches_views'),
    'academicsDoubtSavedSearchViewsToday',
      public.daily_stat(
        'academics_doubt_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_doubt_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_doubt_saved_search_stats()
  to authenticated;

create or replace function
  public.people_language_saved_search_language_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .people_language_saved_searches_enabled()
    and public
      .people_language_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_language_saved_searches_language_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_language_saved_search_language_filter_enabled()
  from public, anon, authenticated;

-- People saved language searches read
-- gains the language filter toggle
-- state (v690 SMALL); otherwise the
-- v689 read is unchanged.
create or replace function
  public.my_people_language_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_language_saved_searches_enabled();
  v_parent boolean := public
    .people_language_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_language_saved_searches_views');
    perform public.bump_daily_stat(
      'people_language_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'languageFilterEnabled', public
      .people_language_saved_search_language_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'language', s.language,
          'level', s.level,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', p.username,
                  'speak', l.speak,
                  'want', l.want)
                order by lower(p.username))
              from public
                .people_language_exchange_listings l
              join public.user_profiles p
                on p.id = l.user_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where l.user_id <> v_me
                and l.active
                and p.is_active = true
                and p.is_discoverable = true
                and p.username is not null
                and btrim(p.username) <> ''
                and not exists (
                  select 1
                  from public.user_blocks b
                  where (b.blocker_id = v_me
                         and b.blocked_id
                           = l.user_id)
                     or (b.blocker_id
                           = l.user_id
                         and b.blocked_id
                           = v_me))
                and exists (
                  select 1 from (
                    select elem, 'speak' as side
                    from jsonb_array_elements(
                      l.speak) elem
                    union all
                    select elem, 'want' as side
                    from jsonb_array_elements(
                      l.want) elem) e
                  where (s.scope = 'all'
                      or s.scope = e.side)
                    and (s.language = ''
                      or e.elem ->> 'language'
                        = s.language)
                    and (s.level = ''
                      or e.elem ->> 'level'
                        = s.level)
                    and (lower(p.username) like
                          '%' || k.kw || '%'
                      or lower(
                          e.elem ->> 'language')
                        like '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_language_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_language_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_language_saved_searches(boolean)
  to authenticated;

-- Count a language-filter use; never
-- which language.
create or replace function
  public.record_people_language_saved_search_language_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_language_saved_search_language_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_language_saved_search_language_filter_uses');
  perform public.bump_daily_stat(
    'people_language_saved_search_language_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_language_saved_search_language_filter()
  from public, anon;
grant execute on function
  public.record_people_language_saved_search_language_filter()
  to authenticated;

create or replace function
  public.admin_people_language_saved_search_language_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleLanguageSavedSearchLanguageFilterUses',
      public.lifetime_stat(
        'people_language_saved_search_language_filter_uses'),
    'peopleLanguageSavedSearchLanguageFilterUsesToday',
      public.daily_stat(
        'people_language_saved_search_language_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_language_saved_search_language_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_language_saved_search_language_filter_stats()
  to authenticated;

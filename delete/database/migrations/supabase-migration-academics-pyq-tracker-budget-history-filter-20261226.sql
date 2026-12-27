-- Academics PYQ tracker (v613 BIG) + Split budget
-- challenge history category filter (v613 SMALL).
-- PYQ: a signed-in person tracks their own
-- previous-year question papers (subject, year,
-- central exam type, optional validated http/https
-- link, optional total marks) and logs attempts per
-- paper (date, score, optional time taken in minutes
-- and notes). Status, best/latest percentage and the
-- per-subject summary are derived from the attempt
-- log. Own-only, link only with no file upload, no
-- public aggregate counts, no ratings. Filter: plain
-- All plus the central categories present in a
-- group's past budget challenges; only a count of
-- filter uses is recorded, never which category.
-- Lifetime counters only grow. Bounds mirror
-- ACADEMICS.pyqTracker and
-- SPLIT_GROUPS.budgetChallenge.historyCategoryFilter.

insert into public.site_settings (key, value) values
  ('academics_pyq_enabled', 'true'),
  ('split_group_budget_challenge_history_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_pyq_papers_added', 0),
  ('academics_pyq_papers_edited', 0),
  ('academics_pyq_papers_deleted', 0),
  ('academics_pyq_attempts_logged', 0),
  ('academics_pyq_attempts_deleted', 0),
  ('academics_pyq_board_views', 0),
  ('split_budget_challenge_history_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_pyq_papers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  subject text not null
    check (char_length(btrim(subject)) between 1 and 80),
  year integer not null check (year between 2000 and 2100),
  exam_type text not null check (exam_type in (
    'mid-sem', 'end-sem', 'quiz', 'other')),
  url text check (url is null or (
    char_length(url) <= 500
    and url ~ '^https?://[^/\s]+\.[^/\s]+')),
  total_marks numeric check (total_marks is null or (
    total_marks > 0 and total_marks <= 10000)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_pyq_papers_user_idx
  on public.academics_pyq_papers (user_id, created_at desc);

create table if not exists public.academics_pyq_attempts (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null
    references public.academics_pyq_papers (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  attempted_on date not null,
  score numeric not null check (score >= 0 and score <= 10000),
  time_minutes integer check (time_minutes is null or (
    time_minutes between 1 and 1440)),
  notes text not null default ''
    check (char_length(notes) <= 240),
  created_at timestamptz not null default now()
);
create index if not exists academics_pyq_attempts_paper_idx
  on public.academics_pyq_attempts
    (paper_id, attempted_on, created_at);
create index if not exists academics_pyq_attempts_user_idx
  on public.academics_pyq_attempts (user_id, created_at desc);

alter table public.academics_pyq_papers
  enable row level security;
alter table public.academics_pyq_attempts
  enable row level security;
revoke all on public.academics_pyq_papers from public, anon;
revoke all on public.academics_pyq_attempts from public, anon;
revoke all on public.academics_pyq_papers from authenticated;
revoke all on public.academics_pyq_attempts from authenticated;
grant select on public.academics_pyq_papers to authenticated;
grant select on public.academics_pyq_attempts to authenticated;
drop policy if exists "Own PYQ papers only"
  on public.academics_pyq_papers;
create policy "Own PYQ papers only"
  on public.academics_pyq_papers
  for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Own PYQ attempts only"
  on public.academics_pyq_attempts;
create policy "Own PYQ attempts only"
  on public.academics_pyq_attempts
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'academics_pyq_papers',
      'academics_pyq_attempts'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function public.academics_pyq_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_pyq_enabled' and value = 'false');
$$;
revoke all on function public.academics_pyq_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_budget_challenge_history_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_budget_challenge_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_group_budget_challenge_history_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_budget_challenge_history_filter_enabled()
  from public, anon, authenticated;

-- Own read: every paper with its attempt log, newest
-- paper first, attempts oldest first.
create or replace function public.my_academics_pyq_papers(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.academics_pyq_enabled() then
    perform public.bump_lifetime_stat(
      'academics_pyq_board_views');
    perform public.bump_daily_stat(
      'academics_pyq_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.academics_pyq_enabled(),
    'papers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'subject', p.subject,
          'year', p.year,
          'examType', p.exam_type,
          'url', p.url,
          'totalMarks', p.total_marks,
          'createdAt', p.created_at,
          'attempts', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', a.id,
                'attemptedOn', a.attempted_on,
                'score', a.score,
                'timeMinutes', a.time_minutes,
                'notes', a.notes,
                'createdAt', a.created_at)
              order by a.attempted_on, a.created_at)
            from public.academics_pyq_attempts a
            where a.paper_id = p.id and a.user_id = v_me),
            '[]'::jsonb))
        order by p.created_at desc)
      from public.academics_pyq_papers p
      where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_academics_pyq_papers(boolean)
  from public, anon;
grant execute on function public.my_academics_pyq_papers(boolean)
  to authenticated;

-- Add or edit an own paper. Editing the total marks
-- below an existing attempt score is refused so a
-- percentage can never pass 100 from an edit.
create or replace function public.save_academics_pyq_paper(
  p_paper_id uuid, p_subject text, p_year integer,
  p_exam_type text, p_url text, p_total_marks numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := btrim(coalesce(p_subject, ''));
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_pyq_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_subject) not between 1 and 80
     or p_year is null or p_year not between 2000 and 2100
     or p_exam_type is null or p_exam_type not in (
       'mid-sem', 'end-sem', 'quiz', 'other')
     or (v_url is not null and (
       char_length(v_url) > 500
       or v_url !~ '^https?://[^/\s]+\.[^/\s]+'))
     or (p_total_marks is not null and (
       p_total_marks <= 0 or p_total_marks > 10000)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_paper_id is null then
    insert into public.academics_pyq_papers (
      user_id, subject, year, exam_type, url, total_marks)
    values (v_me, v_subject, p_year, p_exam_type,
      v_url, p_total_marks)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_pyq_papers_added');
    perform public.bump_daily_stat(
      'academics_pyq_papers_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  if p_total_marks is not null and exists (
      select 1 from public.academics_pyq_attempts a
      where a.paper_id = p_paper_id and a.user_id = v_me
        and a.score > p_total_marks) then
    return jsonb_build_object('ok', false);
  end if;
  update public.academics_pyq_papers
  set subject = v_subject, year = p_year,
      exam_type = p_exam_type, url = v_url,
      total_marks = p_total_marks, updated_at = now()
  where id = p_paper_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own papers only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_pyq_papers_edited');
  perform public.bump_daily_stat(
    'academics_pyq_papers_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_academics_pyq_paper(
  uuid, text, integer, text, text, numeric)
  from public, anon;
grant execute on function public.save_academics_pyq_paper(
  uuid, text, integer, text, text, numeric)
  to authenticated;

-- Deleting your own paper (and its attempts) still
-- works while the feature is off.
create or replace function public.delete_academics_pyq_paper(
  p_paper_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_pyq_papers
  where id = p_paper_id and user_id = v_me;
  if not found then
    raise exception 'Own papers only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_pyq_papers_deleted');
  perform public.bump_daily_stat(
    'academics_pyq_papers_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_academics_pyq_paper(uuid)
  from public, anon;
grant execute on function public.delete_academics_pyq_paper(uuid)
  to authenticated;

create or replace function public.log_academics_pyq_attempt(
  p_paper_id uuid, p_attempted_on date, p_score numeric,
  p_time_minutes integer, p_notes text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_total numeric;
  v_notes text := btrim(coalesce(p_notes, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_pyq_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select total_marks into v_total
  from public.academics_pyq_papers
  where id = p_paper_id and user_id = v_me;
  if not found then
    raise exception 'Own papers only';
  end if;
  if p_attempted_on is null
     or p_attempted_on >
       (now() at time zone 'Asia/Kolkata')::date
     or p_score is null or p_score < 0 or p_score > 10000
     or (v_total is not null and p_score > v_total)
     or (p_time_minutes is not null
       and p_time_minutes not between 1 and 1440)
     or char_length(v_notes) > 240 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.academics_pyq_attempts (
    paper_id, user_id, attempted_on, score,
    time_minutes, notes)
  values (p_paper_id, v_me, p_attempted_on, p_score,
    p_time_minutes, v_notes)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'academics_pyq_attempts_logged');
  perform public.bump_daily_stat(
    'academics_pyq_attempts_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.log_academics_pyq_attempt(
  uuid, date, numeric, integer, text)
  from public, anon;
grant execute on function public.log_academics_pyq_attempt(
  uuid, date, numeric, integer, text)
  to authenticated;

-- Deleting your own attempt still works while off.
create or replace function
  public.delete_academics_pyq_attempt(p_attempt_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_pyq_attempts
  where id = p_attempt_id and user_id = v_me;
  if not found then
    raise exception 'Own attempts only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_pyq_attempts_deleted');
  perform public.bump_daily_stat(
    'academics_pyq_attempts_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_pyq_attempt(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_pyq_attempt(uuid)
  to authenticated;

create or replace function public.admin_academics_pyq_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'pyqPapersNow', (select count(*)
      from public.academics_pyq_papers),
    'pyqAttemptedPapersNow', (select count(distinct paper_id)
      from public.academics_pyq_attempts),
    'pyqAttemptsNow', (select count(*)
      from public.academics_pyq_attempts),
    'pyqPapersAdded', public.lifetime_stat(
      'academics_pyq_papers_added'),
    'pyqPapersAddedToday', public.daily_stat(
      'academics_pyq_papers_added'),
    'pyqPapersEdited', public.lifetime_stat(
      'academics_pyq_papers_edited'),
    'pyqPapersDeleted', public.lifetime_stat(
      'academics_pyq_papers_deleted'),
    'pyqAttemptsLogged', public.lifetime_stat(
      'academics_pyq_attempts_logged'),
    'pyqAttemptsLoggedToday', public.daily_stat(
      'academics_pyq_attempts_logged'),
    'pyqAttemptsDeleted', public.lifetime_stat(
      'academics_pyq_attempts_deleted'),
    'pyqBoardViews', public.lifetime_stat(
      'academics_pyq_board_views'),
    'pyqBoardViewsToday', public.daily_stat(
      'academics_pyq_board_views'));
end;
$$;
revoke all on function public.admin_academics_pyq_stats()
  from public, anon;
grant execute on function public.admin_academics_pyq_stats()
  to authenticated;

-- Count one history category filter use; never which
-- category was picked.
create or replace function
  public.record_split_budget_challenge_history_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .split_budget_challenge_history_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_budget_challenge_history_filter_uses');
  perform public.bump_daily_stat(
    'split_budget_challenge_history_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_budget_challenge_history_category_filter()
  from public, anon;
grant execute on function
  public.record_split_budget_challenge_history_category_filter()
  to authenticated;

create or replace function
  public.admin_split_budget_challenge_history_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBudgetChallengeHistoryFilterUses',
      public.lifetime_stat(
        'split_budget_challenge_history_filter_uses'),
    'splitBudgetChallengeHistoryFilterUsesToday',
      public.daily_stat(
        'split_budget_challenge_history_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_budget_challenge_history_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_budget_challenge_history_category_filter_stats()
  to authenticated;

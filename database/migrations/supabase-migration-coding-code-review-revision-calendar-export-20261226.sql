-- Coding peer code review (v572 BIG) + Academics revision
-- timetable calendar export (v572 SMALL). A review is
-- requested from a specific person by @username (existing
-- profile lookup, no new profile): title, optional problem
-- or contest link, language, plain-text code snippet and
-- optional note. Only the requester and that reviewer can
-- see the request or its comments (participant-only RLS,
-- writes RPC-only). The reviewer can comment and mark
-- reviewed or changes suggested; the requester can reply,
-- mark resolved or reopen, and delete their own request.
-- No ratings, no notifications, no public counts; Admin
-- sees counts only, never titles, code, links, notes,
-- comments or who asked whom. Calendar export downloads
-- your own saved planned revision sessions as an .ics
-- file on your device (same shape as the Dates exports,
-- no reminder alarms); only counts of exports and planned
-- sessions in them are recorded, counted server-side from
-- your own plan. Lifetime counters only grow. Labels and
-- bounds mirror CODING.codeReview and
-- ACADEMICS.revisionTimetable.calendarExport in config.js.

insert into public.site_settings (key, value) values
  ('coding_code_review_enabled', 'true'),
  ('revision_timetable_calendar_export_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_code_review_views', 0),
  ('coding_code_review_requests', 0),
  ('coding_code_review_comments', 0),
  ('coding_code_review_reviewed', 0),
  ('coding_code_review_changes', 0),
  ('coding_code_review_resolved', 0),
  ('coding_code_review_reopened', 0),
  ('coding_code_review_deletes', 0),
  ('revision_timetable_calendar_exports', 0),
  ('revision_timetable_calendar_export_sessions', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_code_reviews (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id)
    on delete cascade,
  reviewer_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 120),
  link text not null default ''
    check (char_length(link) <= 500),
  language text not null check (language in (
    'cpp', 'c', 'java', 'python', 'javascript',
    'typescript', 'go', 'rust', 'kotlin', 'swift',
    'other')),
  code text not null
    check (char_length(trim(code)) between 1 and 8000),
  note text not null default ''
    check (char_length(note) <= 1000),
  status text not null default 'open' check (status in (
    'open', 'reviewed', 'changes_suggested', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> reviewer_id)
);
create index if not exists coding_code_reviews_requester_idx
  on public.coding_code_reviews (requester_id, status,
    created_at desc);
create index if not exists coding_code_reviews_reviewer_idx
  on public.coding_code_reviews (reviewer_id, status,
    created_at desc);
alter table public.coding_code_reviews
  enable row level security;
revoke all on public.coding_code_reviews
  from public, anon, authenticated;
grant select on public.coding_code_reviews
  to authenticated;
drop policy if exists "Code review participants only"
  on public.coding_code_reviews;
create policy "Code review participants only"
  on public.coding_code_reviews
  for select to authenticated
  using (requester_id = (select auth.uid())
    or reviewer_id = (select auth.uid()));

create table if not exists public.coding_code_review_comments (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null
    references public.coding_code_reviews (id)
    on delete cascade,
  author_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null
    check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists coding_code_review_comments_idx
  on public.coding_code_review_comments (review_id,
    created_at);
alter table public.coding_code_review_comments
  enable row level security;
revoke all on public.coding_code_review_comments
  from public, anon, authenticated;
grant select on public.coding_code_review_comments
  to authenticated;
drop policy if exists "Code review comment participants only"
  on public.coding_code_review_comments;
create policy "Code review comment participants only"
  on public.coding_code_review_comments
  for select to authenticated
  using (exists (
    select 1 from public.coding_code_reviews r
    where r.id = review_id
      and (r.requester_id = (select auth.uid())
        or r.reviewer_id = (select auth.uid()))));

create or replace function
  public.coding_code_review_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_code_review_enabled'
      and value = 'false');
$$;
revoke all on function public.coding_code_review_enabled()
  from public, anon, authenticated;

create or replace function
  public.revision_timetable_calendar_export_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.revision_timetable_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'revision_timetable_calendar_export_enabled'
        and value = 'false');
$$;
revoke all on function
  public.revision_timetable_calendar_export_enabled()
  from public, anon, authenticated;

-- Reviews you are part of only, with their comments.
create or replace function public.my_coding_code_reviews(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_code_review_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'coding_code_review_views');
    perform public.bump_daily_stat(
      'coding_code_review_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id,
               'title', r.title,
               'link', r.link,
               'language', r.language,
               'code', r.code,
               'note', r.note,
               'status', r.status,
               'isRequester', r.requester_id = v_me,
               'isReviewer', r.reviewer_id = v_me,
               'requesterUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = r.requester_id), ''),
               'reviewerUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = r.reviewer_id), ''),
               'createdAt', r.created_at,
               'updatedAt', r.updated_at,
               'comments', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', c.id,
                          'username', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = c.author_id), ''),
                          'isMe', c.author_id = v_me,
                          'body', c.body,
                          'createdAt', c.created_at)
                        order by c.created_at, c.id)
                 from public.coding_code_review_comments c
                 where c.review_id = r.id), '[]'::jsonb))
             order by r.updated_at desc, r.created_at desc)
      from public.coding_code_reviews r
      where r.requester_id = v_me or r.reviewer_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_code_reviews(boolean)
  from public, anon;
grant execute on function public.my_coding_code_reviews(boolean)
  to authenticated;

-- Request a review from a specific @username. Bounds
-- mirror CODING.codeReview in config.js.
create or replace function public.create_coding_code_review(
  p_reviewer_username text, p_title text, p_link text,
  p_language text, p_code text, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_reviewer uuid;
  v_username text;
  v_id uuid;
begin
  if v_me is null or not public.coding_code_review_enabled()
      or char_length(trim(coalesce(p_title, '')))
           not between 1 and 120
      or char_length(trim(coalesce(p_code, '')))
           not between 1 and 8000
      or char_length(coalesce(p_link, '')) > 500
      or (trim(coalesce(p_link, '')) <> ''
          and trim(p_link)
            !~ '^https?://[^[:space:]]+$')
      or char_length(coalesce(p_note, '')) > 1000
      or coalesce(p_language, '') not in (
        'cpp', 'c', 'java', 'python', 'javascript',
        'typescript', 'go', 'rust', 'kotlin', 'swift',
        'other')
      or char_length(regexp_replace(
           trim(coalesce(p_reviewer_username, '')),
           '^@+', '')) not between 1 and 40 then
    return jsonb_build_object('ok', false);
  end if;
  select p.id, p.username into v_reviewer, v_username
  from public.user_profiles p
  where lower(p.username) = lower(regexp_replace(
    trim(p_reviewer_username), '^@+', ''))
  limit 1;
  if v_reviewer is null or v_reviewer = v_me then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*) from public.coding_code_reviews
      where requester_id = v_me
        and status <> 'resolved') >= 50 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_code_reviews (
    requester_id, reviewer_id, title, link, language,
    code, note)
  values (v_me, v_reviewer, trim(p_title),
    trim(coalesce(p_link, '')), p_language, p_code,
    trim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'coding_code_review_requests');
  perform public.bump_daily_stat(
    'coding_code_review_requests');
  return jsonb_build_object('ok', true, 'id', v_id,
    'reviewerUsername', v_username);
end;
$$;
revoke all on function public.create_coding_code_review(
  text, text, text, text, text, text) from public, anon;
grant execute on function public.create_coding_code_review(
  text, text, text, text, text, text) to authenticated;

-- Comment on a review you are part of.
create or replace function
  public.add_coding_code_review_comment(
    p_review uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null or not public.coding_code_review_enabled()
      or char_length(trim(coalesce(p_body, '')))
           not between 1 and 1000
      or not exists (
        select 1 from public.coding_code_reviews r
        where r.id = p_review
          and (r.requester_id = v_me
            or r.reviewer_id = v_me))
      or (select count(*)
          from public.coding_code_review_comments
          where review_id = p_review) >= 500 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_code_review_comments (
    review_id, author_id, body)
  values (p_review, v_me, trim(p_body));
  update public.coding_code_reviews
  set updated_at = now() where id = p_review;
  perform public.bump_lifetime_stat(
    'coding_code_review_comments');
  perform public.bump_daily_stat(
    'coding_code_review_comments');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.add_coding_code_review_comment(uuid, text)
  from public, anon;
grant execute on function
  public.add_coding_code_review_comment(uuid, text)
  to authenticated;

-- Status flow: the reviewer marks reviewed or changes
-- suggested while it is not resolved; the requester marks
-- resolved, or reopens a resolved review back to open.
create or replace function
  public.set_coding_code_review_status(
    p_review uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_review public.coding_code_reviews%rowtype;
begin
  if v_me is null or not public.coding_code_review_enabled()
      or coalesce(p_status, '') not in (
        'open', 'reviewed', 'changes_suggested',
        'resolved') then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_review from public.coding_code_reviews
  where id = p_review for update;
  if v_review.id is null
      or (v_review.requester_id <> v_me
        and v_review.reviewer_id <> v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if p_status in ('reviewed', 'changes_suggested') then
    if v_review.reviewer_id <> v_me
        or v_review.status = 'resolved'
        or v_review.status = p_status then
      return jsonb_build_object('ok', false);
    end if;
  elsif p_status = 'resolved' then
    if v_review.requester_id <> v_me
        or v_review.status = 'resolved' then
      return jsonb_build_object('ok', false);
    end if;
  else
    if v_review.requester_id <> v_me
        or v_review.status <> 'resolved' then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  update public.coding_code_reviews
  set status = p_status, updated_at = now()
  where id = p_review;
  perform public.bump_lifetime_stat(
    'coding_code_review_' || case p_status
      when 'changes_suggested' then 'changes'
      when 'open' then 'reopened'
      else p_status end);
  perform public.bump_daily_stat(
    'coding_code_review_' || case p_status
      when 'changes_suggested' then 'changes'
      when 'open' then 'reopened'
      else p_status end);
  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;
revoke all on function
  public.set_coding_code_review_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_coding_code_review_status(uuid, text)
  to authenticated;

-- Deleting your own request always works, even when off.
create or replace function
  public.delete_coding_code_review(p_review uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_deleted integer;
begin
  if (select auth.uid()) is null then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.coding_code_reviews
  where id = p_review
    and requester_id = (select auth.uid());
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_code_review_deletes');
  perform public.bump_daily_stat(
    'coding_code_review_deletes');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_code_review(uuid) from public, anon;
grant execute on function
  public.delete_coding_code_review(uuid) to authenticated;

create or replace function
  public.admin_coding_code_review_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codeReviewViews', public.lifetime_stat(
      'coding_code_review_views'),
    'codeReviewViewsToday', public.daily_stat(
      'coding_code_review_views'),
    'codeReviewsNow', (select count(*)
      from public.coding_code_reviews),
    'codeReviewsOpenNow', (select count(*)
      from public.coding_code_reviews
      where status <> 'resolved'),
    'codeReviewsResolvedNow', (select count(*)
      from public.coding_code_reviews
      where status = 'resolved'),
    'codeReviewCommentsNow', (select count(*)
      from public.coding_code_review_comments),
    'codeReviewRequests', public.lifetime_stat(
      'coding_code_review_requests'),
    'codeReviewRequestsToday', public.daily_stat(
      'coding_code_review_requests'),
    'codeReviewComments', public.lifetime_stat(
      'coding_code_review_comments'),
    'codeReviewReviewed', public.lifetime_stat(
      'coding_code_review_reviewed'),
    'codeReviewChanges', public.lifetime_stat(
      'coding_code_review_changes'),
    'codeReviewResolved', public.lifetime_stat(
      'coding_code_review_resolved'),
    'codeReviewReopened', public.lifetime_stat(
      'coding_code_review_reopened'),
    'codeReviewDeletes', public.lifetime_stat(
      'coding_code_review_deletes'));
end;
$$;
revoke all on function public.admin_coding_code_review_stats()
  from public, anon;
grant execute on function
  public.admin_coding_code_review_stats() to authenticated;

-- Revision timetable read also says whether the calendar
-- export is on (function recreated from v571 with that
-- one field added).
-- Own plan plus own per-subject signals only.
create or replace function public.my_revision_timetable(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects jsonb;
  v_plan jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_timetable_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'revision_timetable_views');
    perform public.bump_daily_stat(
      'revision_timetable_views');
  end if;
  with keys as (
    select lower(trim(subject)) as k, trim(subject) as name
      from public.exam_planner_subjects where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.syllabus_coverage where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.revision_flashcards where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.academics_assignments where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.academics_marks where user_id = v_me
  ),
  subjects as (
    select k, min(name) as name from keys
    where k <> '' group by k
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', s.name,
           'examDate', (
             select min(e.exam_date)
             from public.exam_planner_subjects e
             where e.user_id = v_me
               and lower(trim(e.subject)) = s.k
               and e.exam_date >= (now() at time zone
                 'Asia/Kolkata')::date),
           'syllabusPercent', (
             select case when c.total_units > 0
               then round((c.covered_units::numeric
                 / c.total_units) * 1000) / 10 else null end
             from public.syllabus_coverage c
             where c.user_id = v_me
               and lower(trim(c.subject)) = s.k limit 1),
           'syllabusCovered', (
             select c.covered_units
             from public.syllabus_coverage c
             where c.user_id = v_me
               and lower(trim(c.subject)) = s.k limit 1),
           'syllabusTotal', (
             select c.total_units
             from public.syllabus_coverage c
             where c.user_id = v_me
               and lower(trim(c.subject)) = s.k limit 1),
           'flashcardsDue', (
             select count(*) from public.revision_flashcards f
             where f.user_id = v_me
               and lower(trim(f.subject)) = s.k
               and (f.due_at is null or f.due_at <= now())),
           'flashcardsTotal', (
             select count(*) from public.revision_flashcards f
             where f.user_id = v_me
               and lower(trim(f.subject)) = s.k),
           'assignmentsPending', (
             select count(*) from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k
               and a.status <> 'done'),
           'assignmentsOverdue', (
             select count(*) from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k
               and a.status <> 'done'
               and a.due_on < (now() at time zone
                 'Asia/Kolkata')::date),
           'nextAssignmentDue', (
             select min(a.due_on)
             from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k
               and a.status <> 'done'
               and a.due_on >= (now() at time zone
                 'Asia/Kolkata')::date),
           'marksAverage', (
             select case when count(*) = 0 then null
               else round(avg((scored / nullif(total, 0))
                 * 100) * 10) / 10 end
             from public.academics_marks m
             where m.user_id = v_me
               and lower(trim(m.subject)) = s.k
               and m.total > 0),
           'marksTests', (
             select count(*) from public.academics_marks m
             where m.user_id = v_me
               and lower(trim(m.subject)) = s.k
               and m.total > 0)
         ) order by s.name), '[]'::jsonb)
    into v_subjects
  from subjects s;
  select case when p.user_id is null then null else
           jsonb_build_object(
             'examLabel', p.exam_label,
             'startDate', p.start_date,
             'endDate', p.end_date,
             'dailyMinutes', p.daily_minutes,
             'subjects', p.subjects,
             'sessions', p.sessions,
             'updatedAt', p.updated_at)
         end
    into v_plan
  from (select 1) one
  left join public.revision_timetable_plans p
    on p.user_id = v_me;
  return jsonb_build_object(
    'enabled', true,
    'calendarExportEnabled',
      public.revision_timetable_calendar_export_enabled(),
    'subjects', v_subjects,
    'plan', v_plan);
end;
$$;
revoke all on function public.my_revision_timetable(boolean)
  from public, anon;
grant execute on function public.my_revision_timetable(boolean)
  to authenticated;

-- Count one calendar export: planned sessions are counted
-- from your own saved plan, never sent by the device.
create or replace function
  public.record_revision_timetable_calendar_export()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_planned integer;
begin
  if v_me is null
      or not public.revision_timetable_calendar_export_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_planned
  from public.revision_timetable_plans p,
    jsonb_array_elements(p.sessions) s
  where p.user_id = v_me and s ->> 'status' = 'planned';
  if coalesce(v_planned, 0) = 0 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'revision_timetable_calendar_exports');
  perform public.bump_daily_stat(
    'revision_timetable_calendar_exports');
  perform public.bump_lifetime_stat(
    'revision_timetable_calendar_export_sessions',
    v_planned);
  perform public.bump_daily_stat(
    'revision_timetable_calendar_export_sessions',
    now(), v_planned);
  return jsonb_build_object('ok', true,
    'sessions', v_planned);
end;
$$;
revoke all on function
  public.record_revision_timetable_calendar_export()
  from public, anon;
grant execute on function
  public.record_revision_timetable_calendar_export()
  to authenticated;

create or replace function
  public.admin_revision_timetable_calendar_export_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'timetableCalendarExports', public.lifetime_stat(
      'revision_timetable_calendar_exports'),
    'timetableCalendarExportsToday', public.daily_stat(
      'revision_timetable_calendar_exports'),
    'timetableCalendarExportSessions', public.lifetime_stat(
      'revision_timetable_calendar_export_sessions'));
end;
$$;
revoke all on function
  public.admin_revision_timetable_calendar_export_stats()
  from public, anon;
grant execute on function
  public.admin_revision_timetable_calendar_export_stats()
  to authenticated;

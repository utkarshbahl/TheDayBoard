-- Placements mock interview pairing (v573 BIG) + Coding
-- code review language filter (v573 SMALL). A mock
-- interview is requested from a specific person by
-- @username (existing profile lookup, no new profile):
-- company/topic, preferred date/time and/or window, focus
-- areas and a note. The invitee accepts or declines;
-- either participant can propose/reschedule the time and
-- mark it completed or cancelled. After completion each
-- participant keeps private feedback notes and a
-- next-steps checklist visible only to themselves
-- (own-only RLS + RPCs; the read returns only your own).
-- Participant-only RLS on the interview itself. No
-- ratings/scores, no public counts, no
-- reminders/notifications, no calls integration. The
-- language filter is plain All + languages in your own
-- code review lists; only a count of uses is recorded,
-- never the language. Lifetime counters only grow.
-- Labels/bounds mirror PLACEMENTS.mockInterview and
-- CODING.codeReview.languageFilter in config.js.

insert into public.site_settings (key, value) values
  ('placements_mock_interview_enabled', 'true'),
  ('coding_code_review_language_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('placement_mock_interview_views', 0),
  ('placement_mock_interview_requests', 0),
  ('placement_mock_interview_accepted', 0),
  ('placement_mock_interview_declined', 0),
  ('placement_mock_interview_rescheduled', 0),
  ('placement_mock_interview_completed', 0),
  ('placement_mock_interview_cancelled', 0),
  ('placement_mock_interview_feedback_saved', 0),
  ('placement_mock_interview_next_steps_added', 0),
  ('placement_mock_interview_next_steps_done', 0),
  ('coding_code_review_language_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_mock_interviews (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id)
    on delete cascade,
  invitee_id uuid not null references auth.users (id)
    on delete cascade,
  company text not null default ''
    check (char_length(company) <= 80),
  topic text not null
    check (char_length(trim(topic)) between 1 and 120),
  preferred_at timestamptz,
  window_text text not null default ''
    check (char_length(window_text) <= 120),
  focus text not null default ''
    check (char_length(focus) <= 300),
  note text not null default ''
    check (char_length(note) <= 1000),
  status text not null default 'requested' check (status in (
    'requested', 'accepted', 'declined', 'completed',
    'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> invitee_id),
  check (preferred_at is not null
    or char_length(trim(window_text)) > 0)
);
create index if not exists placement_mock_interviews_requester_idx
  on public.placement_mock_interviews (requester_id, status,
    created_at desc);
create index if not exists placement_mock_interviews_invitee_idx
  on public.placement_mock_interviews (invitee_id, status,
    created_at desc);
alter table public.placement_mock_interviews
  enable row level security;
revoke all on public.placement_mock_interviews
  from public, anon, authenticated;
grant select on public.placement_mock_interviews
  to authenticated;
drop policy if exists "Mock interview participants only"
  on public.placement_mock_interviews;
create policy "Mock interview participants only"
  on public.placement_mock_interviews
  for select to authenticated
  using (requester_id = (select auth.uid())
    or invitee_id = (select auth.uid()));

create table if not exists
  public.placement_mock_interview_feedback (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null
    references public.placement_mock_interviews (id)
    on delete cascade,
  author_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null
    check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (interview_id, author_id)
);
alter table public.placement_mock_interview_feedback
  enable row level security;
revoke all on public.placement_mock_interview_feedback
  from public, anon, authenticated;
grant select on public.placement_mock_interview_feedback
  to authenticated;
drop policy if exists "Mock interview feedback own only"
  on public.placement_mock_interview_feedback;
create policy "Mock interview feedback own only"
  on public.placement_mock_interview_feedback
  for select to authenticated
  using (author_id = (select auth.uid()));

create table if not exists
  public.placement_mock_interview_next_steps (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null
    references public.placement_mock_interviews (id)
    on delete cascade,
  author_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 200),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists
  placement_mock_interview_next_steps_idx
  on public.placement_mock_interview_next_steps
    (interview_id, author_id, created_at);
alter table public.placement_mock_interview_next_steps
  enable row level security;
revoke all on public.placement_mock_interview_next_steps
  from public, anon, authenticated;
grant select on public.placement_mock_interview_next_steps
  to authenticated;
drop policy if exists "Mock interview next steps own only"
  on public.placement_mock_interview_next_steps;
create policy "Mock interview next steps own only"
  on public.placement_mock_interview_next_steps
  for select to authenticated
  using (author_id = (select auth.uid()));

create or replace function
  public.placement_mock_interview_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_mock_interview_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placement_mock_interview_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_code_review_language_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_code_review_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'coding_code_review_language_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_code_review_language_filter_enabled()
  from public, anon, authenticated;

-- Interviews you are part of only, with ONLY your own
-- feedback and next steps attached.
create or replace function public.my_placement_mock_interviews(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placement_mock_interview_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'placement_mock_interview_views');
    perform public.bump_daily_stat(
      'placement_mock_interview_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'interviews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id,
               'company', i.company,
               'topic', i.topic,
               'preferredAt', i.preferred_at,
               'windowText', i.window_text,
               'focus', i.focus,
               'note', i.note,
               'status', i.status,
               'isRequester', i.requester_id = v_me,
               'isInvitee', i.invitee_id = v_me,
               'requesterUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.requester_id), ''),
               'inviteeUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.invitee_id), ''),
               'createdAt', i.created_at,
               'updatedAt', i.updated_at,
               'myFeedback', coalesce((
                 select f.body
                 from public.placement_mock_interview_feedback f
                 where f.interview_id = i.id
                   and f.author_id = v_me), ''),
               'myNextSteps', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', s.id, 'title', s.title,
                          'done', s.done,
                          'createdAt', s.created_at)
                        order by s.created_at, s.id)
                 from public.placement_mock_interview_next_steps s
                 where s.interview_id = i.id
                   and s.author_id = v_me), '[]'::jsonb))
             order by i.updated_at desc, i.created_at desc)
      from public.placement_mock_interviews i
      where i.requester_id = v_me or i.invitee_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_mock_interviews(boolean)
  from public, anon;
grant execute on function
  public.my_placement_mock_interviews(boolean)
  to authenticated;

create or replace function
  public.create_placement_mock_interview(
    p_invitee_username text, p_company text, p_topic text,
    p_preferred_at timestamptz, p_window text,
    p_focus text, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_invitee uuid;
  v_username text;
  v_id uuid;
begin
  if v_me is null
      or not public.placement_mock_interview_enabled()
      or char_length(trim(coalesce(p_topic, '')))
           not between 1 and 120
      or char_length(coalesce(p_company, '')) > 80
      or char_length(coalesce(p_window, '')) > 120
      or char_length(coalesce(p_focus, '')) > 300
      or char_length(coalesce(p_note, '')) > 1000
      or (p_preferred_at is null
          and char_length(trim(coalesce(p_window, ''))) = 0)
      or char_length(regexp_replace(
           trim(coalesce(p_invitee_username, '')),
           '^@+', '')) not between 1 and 40 then
    return jsonb_build_object('ok', false);
  end if;
  select p.id, p.username into v_invitee, v_username
  from public.user_profiles p
  where lower(p.username) = lower(regexp_replace(
    trim(p_invitee_username), '^@+', ''))
  limit 1;
  if v_invitee is null or v_invitee = v_me then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*) from public.placement_mock_interviews
      where requester_id = v_me
        and status in ('requested', 'accepted')) >= 50 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.placement_mock_interviews (
    requester_id, invitee_id, company, topic,
    preferred_at, window_text, focus, note)
  values (v_me, v_invitee, trim(coalesce(p_company, '')),
    trim(p_topic), p_preferred_at,
    trim(coalesce(p_window, '')),
    trim(coalesce(p_focus, '')),
    trim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'placement_mock_interview_requests');
  perform public.bump_daily_stat(
    'placement_mock_interview_requests');
  return jsonb_build_object('ok', true, 'id', v_id,
    'inviteeUsername', v_username);
end;
$$;
revoke all on function public.create_placement_mock_interview(
  text, text, text, timestamptz, text, text, text)
  from public, anon;
grant execute on function public.create_placement_mock_interview(
  text, text, text, timestamptz, text, text, text)
  to authenticated;

-- Status flow: invitee accepts/declines a request;
-- either participant completes an accepted interview or
-- cancels a requested/accepted one.
create or replace function
  public.set_placement_mock_interview_status(
    p_interview uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.placement_mock_interviews%rowtype;
begin
  if v_me is null
      or not public.placement_mock_interview_enabled()
      or coalesce(p_status, '') not in (
        'accepted', 'declined', 'completed', 'cancelled') then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_row from public.placement_mock_interviews
  where id = p_interview for update;
  if v_row.id is null
      or (v_row.requester_id <> v_me
        and v_row.invitee_id <> v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if p_status in ('accepted', 'declined') then
    if v_row.invitee_id <> v_me
        or v_row.status <> 'requested' then
      return jsonb_build_object('ok', false);
    end if;
  elsif p_status = 'completed' then
    if v_row.status <> 'accepted' then
      return jsonb_build_object('ok', false);
    end if;
  else
    if v_row.status not in ('requested', 'accepted') then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  update public.placement_mock_interviews
  set status = p_status, updated_at = now()
  where id = p_interview;
  perform public.bump_lifetime_stat(
    'placement_mock_interview_' || p_status);
  perform public.bump_daily_stat(
    'placement_mock_interview_' || p_status);
  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;
revoke all on function
  public.set_placement_mock_interview_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_placement_mock_interview_status(uuid, text)
  to authenticated;

-- Either participant proposes/reschedules the time while
-- requested or accepted.
create or replace function
  public.reschedule_placement_mock_interview(
    p_interview uuid, p_preferred_at timestamptz,
    p_window text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null
      or not public.placement_mock_interview_enabled()
      or char_length(coalesce(p_window, '')) > 120
      or (p_preferred_at is null
          and char_length(trim(coalesce(p_window, ''))) = 0) then
    return jsonb_build_object('ok', false);
  end if;
  update public.placement_mock_interviews
  set preferred_at = p_preferred_at,
      window_text = trim(coalesce(p_window, '')),
      updated_at = now()
  where id = p_interview
    and (requester_id = v_me or invitee_id = v_me)
    and status in ('requested', 'accepted');
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_mock_interview_rescheduled');
  perform public.bump_daily_stat(
    'placement_mock_interview_rescheduled');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.reschedule_placement_mock_interview(
    uuid, timestamptz, text) from public, anon;
grant execute on function
  public.reschedule_placement_mock_interview(
    uuid, timestamptz, text) to authenticated;

-- Your own private feedback after completion. Saving an
-- empty body clears it and always works, even when off.
create or replace function
  public.save_placement_mock_interview_feedback(
    p_interview uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
begin
  if v_me is null or char_length(v_body) > 2000
      or not exists (
        select 1 from public.placement_mock_interviews i
        where i.id = p_interview
          and (i.requester_id = v_me or i.invitee_id = v_me)
          and i.status = 'completed') then
    return jsonb_build_object('ok', false);
  end if;
  if v_body = '' then
    delete from public.placement_mock_interview_feedback
    where interview_id = p_interview and author_id = v_me;
    return jsonb_build_object('ok', true, 'cleared', true);
  end if;
  if not public.placement_mock_interview_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.placement_mock_interview_feedback (
    interview_id, author_id, body)
  values (p_interview, v_me, v_body)
  on conflict (interview_id, author_id) do update
    set body = excluded.body, updated_at = now();
  perform public.bump_lifetime_stat(
    'placement_mock_interview_feedback_saved');
  perform public.bump_daily_stat(
    'placement_mock_interview_feedback_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_placement_mock_interview_feedback(uuid, text)
  from public, anon;
grant execute on function
  public.save_placement_mock_interview_feedback(uuid, text)
  to authenticated;

create or replace function
  public.add_placement_mock_interview_next_step(
    p_interview uuid, p_title text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null
      or not public.placement_mock_interview_enabled()
      or char_length(trim(coalesce(p_title, '')))
           not between 1 and 200
      or not exists (
        select 1 from public.placement_mock_interviews i
        where i.id = p_interview
          and (i.requester_id = v_me or i.invitee_id = v_me)
          and i.status = 'completed')
      or (select count(*)
          from public.placement_mock_interview_next_steps
          where interview_id = p_interview
            and author_id = v_me) >= 50 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.placement_mock_interview_next_steps (
    interview_id, author_id, title)
  values (p_interview, v_me, trim(p_title))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'placement_mock_interview_next_steps_added');
  perform public.bump_daily_stat(
    'placement_mock_interview_next_steps_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_placement_mock_interview_next_step(uuid, text)
  from public, anon;
grant execute on function
  public.add_placement_mock_interview_next_step(uuid, text)
  to authenticated;

create or replace function
  public.set_placement_mock_interview_next_step_done(
    p_step uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null
      or not public.placement_mock_interview_enabled()
      or p_done is null then
    return jsonb_build_object('ok', false);
  end if;
  update public.placement_mock_interview_next_steps
  set done = p_done
  where id = p_step and author_id = v_me and done <> p_done;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('ok', false);
  end if;
  if p_done then
    perform public.bump_lifetime_stat(
      'placement_mock_interview_next_steps_done');
    perform public.bump_daily_stat(
      'placement_mock_interview_next_steps_done');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.set_placement_mock_interview_next_step_done(
    uuid, boolean) from public, anon;
grant execute on function
  public.set_placement_mock_interview_next_step_done(
    uuid, boolean) to authenticated;

-- Deleting your own next step always works, even when off.
create or replace function
  public.delete_placement_mock_interview_next_step(
    p_step uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_deleted integer;
begin
  if (select auth.uid()) is null then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.placement_mock_interview_next_steps
  where id = p_step and author_id = (select auth.uid());
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_mock_interview_next_step(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_mock_interview_next_step(uuid)
  to authenticated;

create or replace function
  public.admin_placement_mock_interview_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'mockInterviewViews', public.lifetime_stat(
      'placement_mock_interview_views'),
    'mockInterviewViewsToday', public.daily_stat(
      'placement_mock_interview_views'),
    'mockInterviewsNow', (select count(*)
      from public.placement_mock_interviews),
    'mockInterviewsOpenNow', (select count(*)
      from public.placement_mock_interviews
      where status in ('requested', 'accepted')),
    'mockInterviewsCompletedNow', (select count(*)
      from public.placement_mock_interviews
      where status = 'completed'),
    'mockInterviewFeedbackNow', (select count(*)
      from public.placement_mock_interview_feedback),
    'mockInterviewNextStepsNow', (select count(*)
      from public.placement_mock_interview_next_steps),
    'mockInterviewRequests', public.lifetime_stat(
      'placement_mock_interview_requests'),
    'mockInterviewRequestsToday', public.daily_stat(
      'placement_mock_interview_requests'),
    'mockInterviewAccepted', public.lifetime_stat(
      'placement_mock_interview_accepted'),
    'mockInterviewDeclined', public.lifetime_stat(
      'placement_mock_interview_declined'),
    'mockInterviewRescheduled', public.lifetime_stat(
      'placement_mock_interview_rescheduled'),
    'mockInterviewCompleted', public.lifetime_stat(
      'placement_mock_interview_completed'),
    'mockInterviewCancelled', public.lifetime_stat(
      'placement_mock_interview_cancelled'),
    'mockInterviewFeedbackSaved', public.lifetime_stat(
      'placement_mock_interview_feedback_saved'),
    'mockInterviewNextStepsAdded', public.lifetime_stat(
      'placement_mock_interview_next_steps_added'),
    'mockInterviewNextStepsDone', public.lifetime_stat(
      'placement_mock_interview_next_steps_done'));
end;
$$;
revoke all on function
  public.admin_placement_mock_interview_stats()
  from public, anon;
grant execute on function
  public.admin_placement_mock_interview_stats()
  to authenticated;

-- Code review read also says whether the language filter
-- is on (function recreated from v572 with that one
-- field added). Reviews you are part of only.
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
    'languageFilterEnabled',
      public.coding_code_review_language_filter_enabled(),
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

-- Count one language filter use; the language chosen is
-- never sent or recorded.
create or replace function
  public.record_coding_code_review_language_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
      or not public.coding_code_review_language_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_code_review_language_filter_uses');
  perform public.bump_daily_stat(
    'coding_code_review_language_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_code_review_language_filter()
  from public, anon;
grant execute on function
  public.record_coding_code_review_language_filter()
  to authenticated;

create or replace function
  public.admin_coding_code_review_language_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codeReviewLanguageFilters', public.lifetime_stat(
      'coding_code_review_language_filter_uses'),
    'codeReviewLanguageFiltersToday', public.daily_stat(
      'coding_code_review_language_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_code_review_language_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_code_review_language_filter_stats()
  to authenticated;

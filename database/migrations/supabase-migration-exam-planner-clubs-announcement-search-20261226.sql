-- Academics exam planner (v433 BIG) + Clubs announcement search
-- (v433 SMALL). Exam plans are private own-only rows (subject, exam
-- date, syllabus checklist topics); Admin sees counts only, never
-- anyone's subjects or topics, and no counts are public.
-- Announcement searches are count-only; the query text is never
-- recorded and search only covers announcements the viewer can
-- already see (enforced client-side over the gated state RPC).

insert into public.site_settings (key, value) values
  ('exam_planner_enabled', 'true'),
  ('clubs_announcement_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.exam_planner_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(btrim(subject)) between 1 and 80),
  exam_date date not null,
  topics jsonb not null default '[]'::jsonb
    check (jsonb_typeof(topics) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists exam_planner_subjects_user_idx
  on public.exam_planner_subjects (user_id, exam_date);
alter table public.exam_planner_subjects enable row level security;
revoke all on public.exam_planner_subjects from public, anon, authenticated;

create table if not exists public.exam_planner_daily (
  day date primary key,
  subjects_added bigint not null default 0 check (subjects_added >= 0),
  topics_checked bigint not null default 0 check (topics_checked >= 0)
);
alter table public.exam_planner_daily enable row level security;
revoke all on public.exam_planner_daily from public, anon, authenticated;

create table if not exists public.clubs_announcement_search_daily (
  day date primary key,
  searches bigint not null default 0 check (searches >= 0)
);
alter table public.clubs_announcement_search_daily enable row level security;
revoke all on public.clubs_announcement_search_daily
  from public, anon, authenticated;

create or replace function public.exam_planner_subject_json(
  p_row public.exam_planner_subjects)
returns jsonb language sql immutable
set search_path = public as $$
  select jsonb_build_object(
    'id', p_row.id, 'subject', p_row.subject,
    'examDate', p_row.exam_date, 'topics', p_row.topics);
$$;
revoke all on function public.exam_planner_subject_json(
  public.exam_planner_subjects) from public, anon, authenticated;

create or replace function public.my_exam_planner()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'exam_planner_enabled' and value = 'false'),
    'subjects', coalesce((select jsonb_agg(
        public.exam_planner_subject_json(s)
        order by s.exam_date, lower(s.subject))
      from public.exam_planner_subjects s where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_exam_planner() from public, anon;
grant execute on function public.my_exam_planner() to authenticated;

create or replace function public.add_exam_subject(
  p_subject text, p_exam_date date)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.exam_planner_subjects;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'exam_planner_enabled' and value = 'false') then
    raise exception 'Exam planner is currently turned off';
  end if;
  if p_subject is null
     or char_length(btrim(p_subject)) not between 1 and 80
     or p_exam_date is null
     or p_exam_date < date '2020-01-01'
     or p_exam_date > current_date + interval '5 years' then
    raise exception 'Check the subject and exam date and try again';
  end if;
  if exists (select 1 from public.exam_planner_subjects
             where user_id = v_me
               and lower(btrim(subject)) = lower(btrim(p_subject))
               and exam_date = p_exam_date) then
    raise exception 'That subject is already planned for that date';
  end if;
  if (select count(*) from public.exam_planner_subjects
      where user_id = v_me) >= 20 then
    raise exception 'Exam planner is full';
  end if;
  insert into public.exam_planner_subjects (user_id, subject, exam_date)
  values (v_me, btrim(p_subject), p_exam_date)
  returning * into v_row;
  insert into public.exam_planner_daily (day, subjects_added)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set subjects_added = public.exam_planner_daily.subjects_added + 1;
  perform public.bump_lifetime_stat('exam_planner_subjects_added');
  return jsonb_build_object(
    'subject', public.exam_planner_subject_json(v_row));
end;
$$;
revoke all on function public.add_exam_subject(text, date) from public, anon;
grant execute on function public.add_exam_subject(text, date)
  to authenticated;

create or replace function public.update_exam_subject_date(
  p_subject_id uuid, p_exam_date date)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.exam_planner_subjects;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'exam_planner_enabled' and value = 'false') then
    raise exception 'Exam planner is currently turned off';
  end if;
  if p_exam_date is null
     or p_exam_date < date '2020-01-01'
     or p_exam_date > current_date + interval '5 years' then
    raise exception 'Check the exam date and try again';
  end if;
  update public.exam_planner_subjects
     set exam_date = p_exam_date, updated_at = now()
   where id = p_subject_id and user_id = v_me
  returning * into v_row;
  if v_row.id is null then raise exception 'Subject not found'; end if;
  return jsonb_build_object(
    'subject', public.exam_planner_subject_json(v_row));
end;
$$;
revoke all on function public.update_exam_subject_date(uuid, date)
  from public, anon;
grant execute on function public.update_exam_subject_date(uuid, date)
  to authenticated;

create or replace function public.delete_exam_subject(p_subject_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.exam_planner_subjects
   where id = p_subject_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_exam_subject(uuid) from public, anon;
grant execute on function public.delete_exam_subject(uuid) to authenticated;

create or replace function public.add_exam_topic(
  p_subject_id uuid, p_label text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.exam_planner_subjects;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'exam_planner_enabled' and value = 'false') then
    raise exception 'Exam planner is currently turned off';
  end if;
  if p_label is null
     or char_length(btrim(p_label)) not between 1 and 120 then
    raise exception 'Check the topic and try again';
  end if;
  select * into v_row from public.exam_planner_subjects
   where id = p_subject_id and user_id = v_me for update;
  if v_row.id is null then raise exception 'Subject not found'; end if;
  if jsonb_array_length(v_row.topics) >= 60 then
    raise exception 'Syllabus checklist is full';
  end if;
  if exists (select 1 from jsonb_array_elements(v_row.topics) t
             where lower(btrim(t ->> 'label')) = lower(btrim(p_label))) then
    raise exception 'That topic is already on the checklist';
  end if;
  update public.exam_planner_subjects
     set topics = topics || jsonb_build_object(
           'id', gen_random_uuid()::text,
           'label', btrim(p_label), 'done', false),
         updated_at = now()
   where id = p_subject_id and user_id = v_me
  returning * into v_row;
  return jsonb_build_object(
    'subject', public.exam_planner_subject_json(v_row));
end;
$$;
revoke all on function public.add_exam_topic(uuid, text) from public, anon;
grant execute on function public.add_exam_topic(uuid, text) to authenticated;

create or replace function public.toggle_exam_topic(
  p_subject_id uuid, p_topic_id text, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.exam_planner_subjects;
  v_was_done boolean;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'exam_planner_enabled' and value = 'false') then
    raise exception 'Exam planner is currently turned off';
  end if;
  select * into v_row from public.exam_planner_subjects
   where id = p_subject_id and user_id = v_me for update;
  if v_row.id is null then raise exception 'Subject not found'; end if;
  select coalesce((t ->> 'done')::boolean, false) into v_was_done
    from jsonb_array_elements(v_row.topics) t
   where t ->> 'id' = p_topic_id;
  if v_was_done is null then raise exception 'Topic not found'; end if;
  update public.exam_planner_subjects
     set topics = coalesce((select jsonb_agg(
             case when t ->> 'id' = p_topic_id
                  then jsonb_set(t, '{done}',
                         to_jsonb(coalesce(p_done, false)))
                  else t end order by ord)
           from jsonb_array_elements(topics)
             with ordinality as e(t, ord)), '[]'::jsonb),
         updated_at = now()
   where id = p_subject_id and user_id = v_me
  returning * into v_row;
  if coalesce(p_done, false) and not v_was_done then
    insert into public.exam_planner_daily (day, topics_checked)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set topics_checked = public.exam_planner_daily.topics_checked + 1;
    perform public.bump_lifetime_stat('exam_planner_topics_checked');
  end if;
  return jsonb_build_object(
    'subject', public.exam_planner_subject_json(v_row));
end;
$$;
revoke all on function public.toggle_exam_topic(uuid, text, boolean)
  from public, anon;
grant execute on function public.toggle_exam_topic(uuid, text, boolean)
  to authenticated;

create or replace function public.delete_exam_topic(
  p_subject_id uuid, p_topic_id text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.exam_planner_subjects;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'exam_planner_enabled' and value = 'false') then
    raise exception 'Exam planner is currently turned off';
  end if;
  update public.exam_planner_subjects
     set topics = coalesce((select jsonb_agg(t order by ord)
           from jsonb_array_elements(topics)
             with ordinality as e(t, ord)
          where t ->> 'id' is distinct from p_topic_id), '[]'::jsonb),
         updated_at = now()
   where id = p_subject_id and user_id = v_me
  returning * into v_row;
  if v_row.id is null then raise exception 'Subject not found'; end if;
  return jsonb_build_object(
    'subject', public.exam_planner_subject_json(v_row));
end;
$$;
revoke all on function public.delete_exam_topic(uuid, text)
  from public, anon;
grant execute on function public.delete_exam_topic(uuid, text)
  to authenticated;

create or replace function public.admin_exam_planner_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'examPlannerPeopleNow', (select count(distinct user_id)
      from public.exam_planner_subjects),
    'examPlannerSubjectsNow',
      (select count(*) from public.exam_planner_subjects),
    'examPlannerSubjectsAdded',
      public.lifetime_stat('exam_planner_subjects_added'),
    'examPlannerSubjectsAddedToday', coalesce((select subjects_added
      from public.exam_planner_daily where day = ist_today), 0),
    'examPlannerTopicsDoneNow', (select count(*)
      from public.exam_planner_subjects s,
           jsonb_array_elements(s.topics) t
      where coalesce((t ->> 'done')::boolean, false)),
    'examPlannerTopicsChecked',
      public.lifetime_stat('exam_planner_topics_checked'),
    'examPlannerTopicsCheckedToday', coalesce((select topics_checked
      from public.exam_planner_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_exam_planner_stats() from public, anon;
grant execute on function public.admin_exam_planner_stats()
  to authenticated;

create or replace function public.record_clubs_announcement_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_announcement_search_enabled',
                           'clubs_announcements_enabled')
               and value = 'false') then
    return;
  end if;
  insert into public.clubs_announcement_search_daily (day, searches)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set searches = public.clubs_announcement_search_daily.searches + 1;
  perform public.bump_lifetime_stat('clubs_announcement_searches');
end;
$$;
revoke all on function public.record_clubs_announcement_search()
  from public, anon;
grant execute on function public.record_clubs_announcement_search()
  to authenticated;

create or replace function public.admin_clubs_announcement_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsAnnouncementSearches',
      public.lifetime_stat('clubs_announcement_searches'),
    'clubsAnnouncementSearchesToday', coalesce((select searches
      from public.clubs_announcement_search_daily
      where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_clubs_announcement_search_stats()
  from public, anon;
grant execute on function public.admin_clubs_announcement_search_stats()
  to authenticated;

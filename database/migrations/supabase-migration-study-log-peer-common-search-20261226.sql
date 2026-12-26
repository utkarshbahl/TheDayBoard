-- Academics study log (v440 BIG) + Coding peer log common search
-- (v440 SMALL). Study sessions are own-only: each person logs
-- their own subject and minutes; nobody else can read them and no
-- counts are public. Searching the Both logged list in a peer
-- compare happens on the person's device; only a count of settled
-- searches is recorded, never the text. Lifetime counters only
-- ever grow; no public aggregate counts, no reminders.

insert into public.site_settings (key, value) values
  ('study_log_enabled', 'true'),
  ('coding_peer_common_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('study_sessions_logged', 0),
  ('coding_peer_common_searches', 0)
on conflict (stat_key) do nothing;

create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  minutes integer not null check (minutes between 1 and 1440),
  studied_on date not null
    default ((now() at time zone 'Asia/Kolkata')::date),
  created_at timestamptz not null default now()
);
create index if not exists study_sessions_own_idx
  on public.study_sessions (user_id, studied_on desc, created_at desc);
alter table public.study_sessions enable row level security;
revoke all on public.study_sessions from public, anon, authenticated;

create or replace function public.my_study_log()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'study_log_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(entry order by studied_on desc, created_at desc)
      from (
        select studied_on, created_at, jsonb_build_object(
          'id', id, 'subject', subject, 'minutes', minutes,
          'studiedOn', studied_on) as entry
        from public.study_sessions where user_id = v_me) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_study_log() from public, anon;
grant execute on function public.my_study_log() to authenticated;

create or replace function public.add_study_session(
  p_subject text, p_minutes integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_row public.study_sessions;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'study_log_enabled' and value = 'false') then
    raise exception 'Study log is currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80 then
    raise exception 'Enter a subject';
  end if;
  if coalesce(p_minutes, 0) not between 1 and 1440 then
    raise exception 'Minutes must be between 1 and 1440';
  end if;
  insert into public.study_sessions (user_id, subject, minutes)
  values (v_me, v_subject, p_minutes)
  returning * into v_row;
  perform public.bump_lifetime_stat('study_sessions_logged');
  perform public.bump_daily_stat('study_sessions_logged');
  return jsonb_build_object('entry', jsonb_build_object(
    'id', v_row.id, 'subject', v_row.subject,
    'minutes', v_row.minutes, 'studiedOn', v_row.studied_on));
end;
$$;
revoke all on function public.add_study_session(text, integer)
  from public, anon;
grant execute on function public.add_study_session(text, integer)
  to authenticated;

-- Deleting your own session always works, even if the log is off.
create or replace function public.delete_study_session(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.study_sessions
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_study_session(uuid)
  from public, anon;
grant execute on function public.delete_study_session(uuid)
  to authenticated;

create or replace function public.admin_study_log_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyLogPeopleNow', (select count(distinct user_id)
      from public.study_sessions),
    'studyLogSessionsNow', (select count(*)
      from public.study_sessions),
    'studyLogMinutesNow', coalesce((select sum(minutes)
      from public.study_sessions), 0),
    'studyLogSessionsLogged',
      public.lifetime_stat('study_sessions_logged'),
    'studyLogSessionsToday',
      public.daily_stat('study_sessions_logged'));
end;
$$;
revoke all on function public.admin_study_log_stats()
  from public, anon;
grant execute on function public.admin_study_log_stats()
  to authenticated;

create or replace function public.record_coding_peer_common_search()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_peer_common_search_enabled',
                           'coding_peer_log_enabled',
                           'coding_problem_log_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('coding_peer_common_searches');
  perform public.bump_daily_stat('coding_peer_common_searches');
end;
$$;
revoke all on function public.record_coding_peer_common_search()
  from public, anon;
grant execute on function public.record_coding_peer_common_search()
  to authenticated;

create or replace function public.admin_coding_peer_common_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peerCommonSearches',
      public.lifetime_stat('coding_peer_common_searches'),
    'peerCommonSearchesToday',
      public.daily_stat('coding_peer_common_searches'));
end;
$$;
revoke all on function public.admin_coding_peer_common_search_stats()
  from public, anon;
grant execute on function public.admin_coding_peer_common_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

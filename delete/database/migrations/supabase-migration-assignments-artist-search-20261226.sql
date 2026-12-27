-- Academics assignment tracker (v447 BIG) + Artist page search
-- (v447 SMALL). Assignments are own-only: each person tracks
-- their own subject/title/due date/status; nobody else can read
-- them and no counts are public. Searching the songs on your own
-- artist page happens on the device; only how often searches
-- settle is counted, never the text. Lifetime counters only ever
-- grow; no shares/reminders.

insert into public.site_settings (key, value) values
  ('assignments_enabled', 'true'),
  ('jam_artist_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('assignments_added', 0),
  ('assignments_done', 0),
  ('jam_artist_searches', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  title text not null
    check (char_length(trim(title)) between 1 and 160),
  due_on date not null,
  status text not null default 'todo'
    check (status in ('todo', 'doing', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_assignments_own_idx
  on public.academics_assignments (user_id, due_on);
alter table public.academics_assignments enable row level security;
revoke all on public.academics_assignments from public, anon, authenticated;

create or replace function public.assignment_json(
  p_row public.academics_assignments)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'subject', p_row.subject, 'title', p_row.title,
    'dueOn', p_row.due_on, 'status', p_row.status,
    'createdAt', p_row.created_at);
$$;
revoke all on function public.assignment_json(public.academics_assignments)
  from public, anon, authenticated;

create or replace function public.my_assignments()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'assignments_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.assignment_json(a)
        order by (a.status = 'done'), a.due_on, a.created_at)
      from public.academics_assignments a where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_assignments() from public, anon;
grant execute on function public.my_assignments() to authenticated;

create or replace function public.add_assignment(
  p_subject text, p_title text, p_due_on date, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_status text := coalesce(nullif(trim(coalesce(p_status, '')), ''), 'todo');
  v_row public.academics_assignments;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'assignments_enabled' and value = 'false') then
    raise exception 'Assignments are currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_title) not between 1 and 160
     or p_due_on is null
     or v_status not in ('todo', 'doing', 'done') then
    raise exception 'Enter a subject, assignment, due date and status';
  end if;
  insert into public.academics_assignments
    (user_id, subject, title, due_on, status)
  values (v_me, v_subject, v_title, p_due_on, v_status)
  returning * into v_row;
  perform public.bump_lifetime_stat('assignments_added');
  perform public.bump_daily_stat('assignments_added');
  if v_status = 'done' then
    perform public.bump_lifetime_stat('assignments_done');
    perform public.bump_daily_stat('assignments_done');
  end if;
  return jsonb_build_object('entry', public.assignment_json(v_row));
end;
$$;
revoke all on function public.add_assignment(text, text, date, text)
  from public, anon;
grant execute on function public.add_assignment(text, text, date, text)
  to authenticated;

create or replace function public.set_assignment_status(
  p_id uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.academics_assignments;
  v_was text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'assignments_enabled' and value = 'false') then
    raise exception 'Assignments are currently turned off';
  end if;
  if p_status not in ('todo', 'doing', 'done') then
    raise exception 'Pick a status';
  end if;
  select status into v_was from public.academics_assignments
   where id = p_id and user_id = v_me;
  if v_was is null then raise exception 'Assignment not found'; end if;
  update public.academics_assignments
     set status = p_status, updated_at = now()
   where id = p_id and user_id = v_me
  returning * into v_row;
  if p_status = 'done' and v_was <> 'done' then
    perform public.bump_lifetime_stat('assignments_done');
    perform public.bump_daily_stat('assignments_done');
  end if;
  return jsonb_build_object('entry', public.assignment_json(v_row));
end;
$$;
revoke all on function public.set_assignment_status(uuid, text)
  from public, anon;
grant execute on function public.set_assignment_status(uuid, text)
  to authenticated;

-- Deleting your own assignment always works, even if off.
create or replace function public.delete_assignment(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.academics_assignments
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_assignment(uuid) from public, anon;
grant execute on function public.delete_assignment(uuid) to authenticated;

create or replace function public.admin_assignments_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'assignmentsPeopleNow', (select count(distinct user_id)
      from public.academics_assignments),
    'assignmentsNow', (select count(*)
      from public.academics_assignments),
    'assignmentsOpenNow', (select count(*)
      from public.academics_assignments where status <> 'done'),
    'assignmentsDoneNow', (select count(*)
      from public.academics_assignments where status = 'done'),
    'assignmentsAdded', public.lifetime_stat('assignments_added'),
    'assignmentsAddedToday', public.daily_stat('assignments_added'),
    'assignmentsDone', public.lifetime_stat('assignments_done'),
    'assignmentsDoneToday', public.daily_stat('assignments_done'));
end;
$$;
revoke all on function public.admin_assignments_stats() from public, anon;
grant execute on function public.admin_assignments_stats() to authenticated;

create or replace function public.record_jam_artist_search()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_artist_search_enabled',
                           'jam_artist_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_artist_searches');
  perform public.bump_daily_stat('jam_artist_searches');
end;
$$;
revoke all on function public.record_jam_artist_search() from public, anon;
grant execute on function public.record_jam_artist_search() to authenticated;

create or replace function public.admin_jam_artist_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamArtistSearches', public.lifetime_stat('jam_artist_searches'),
    'jamArtistSearchesToday', public.daily_stat('jam_artist_searches'));
end;
$$;
revoke all on function public.admin_jam_artist_search_stats()
  from public, anon;
grant execute on function public.admin_jam_artist_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

-- People mentor matching (v611 BIG) + Academics note
-- review subject filter (v611 SMALL). Mentors: opt-in
-- mentor listing (central areas, year/branch text,
-- availability, note, active/paused, central capacity)
-- and mentee requests to a specific mentor by
-- @username (goal area, note, preferred cadence from
-- the central list). The mentor accepts or declines,
-- either side ends, session log entries are
-- participant-only, private notes are own-only,
-- capacity is enforced on accept, blocked people are
-- excluded, @username labels, no public aggregate
-- counts, no ratings, no reminders, no money. Filter:
-- plain All plus subjects present in your note review
-- lists, composing with the lists and search; only a
-- count of filter uses is recorded, never which
-- subject. Lifetime counters only grow. Bounds mirror
-- PEOPLE.mentors and ACADEMICS.noteReviews.subjectFilter.

insert into public.site_settings (key, value) values
  ('people_mentors_enabled', 'true'),
  ('academics_note_reviews_subject_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_mentor_saves', 0),
  ('people_mentor_requests', 0),
  ('people_mentor_accepted', 0),
  ('people_mentor_declined', 0),
  ('people_mentor_ended', 0),
  ('people_mentor_sessions', 0),
  ('people_mentor_private_notes', 0),
  ('people_mentor_deletes', 0),
  ('people_mentor_views', 0),
  ('academics_note_review_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_mentor_listings (
  user_id uuid primary key
    references public.user_profiles (id) on delete cascade,
  areas text[] not null check (
    cardinality(areas) between 1 and 4
    and areas <@ array['Academics', 'Coding', 'Placements',
      'Clubs', 'Sports', 'Music', 'Design', 'Research',
      'Entrepreneurship', 'Campus life']::text[]),
  year_branch text not null
    check (char_length(btrim(year_branch)) between 1 and 60),
  availability text not null default ''
    check (char_length(availability) <= 80),
  note text not null default ''
    check (char_length(note) <= 200),
  capacity integer not null default 2
    check (capacity between 1 and 5),
  status text not null default 'active'
    check (status in ('active', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists people_mentor_listings_status_idx
  on public.people_mentor_listings (status, updated_at desc);

create table if not exists public.people_mentor_requests (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null
    references public.user_profiles (id) on delete cascade,
  mentee_id uuid not null
    references public.user_profiles (id) on delete cascade,
  goal_area text not null check (goal_area in (
    'Academics', 'Coding', 'Placements', 'Clubs', 'Sports',
    'Music', 'Design', 'Research', 'Entrepreneurship',
    'Campus life')),
  note text not null default ''
    check (char_length(note) <= 240),
  cadence text not null check (cadence in (
    'weekly', 'fortnightly', 'monthly', 'one-off')),
  status text not null default 'requested' check (status in (
    'requested', 'accepted', 'declined', 'ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (mentor_id <> mentee_id)
);
create unique index if not exists
  people_mentor_requests_active_pair_idx
  on public.people_mentor_requests (mentor_id, mentee_id)
  where status in ('requested', 'accepted');
create index if not exists people_mentor_requests_mentor_idx
  on public.people_mentor_requests (mentor_id, status);
create index if not exists people_mentor_requests_mentee_idx
  on public.people_mentor_requests (mentee_id, status);

create table if not exists public.people_mentor_sessions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.people_mentor_requests (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  body text not null
    check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists people_mentor_sessions_request_idx
  on public.people_mentor_sessions (request_id, created_at);

create table if not exists
  public.people_mentor_private_notes (
  request_id uuid not null
    references public.people_mentor_requests (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  body text not null default ''
    check (char_length(body) <= 500),
  updated_at timestamptz not null default now(),
  primary key (request_id, user_id)
);

alter table public.people_mentor_listings
  enable row level security;
alter table public.people_mentor_requests
  enable row level security;
alter table public.people_mentor_sessions
  enable row level security;
alter table public.people_mentor_private_notes
  enable row level security;
revoke all on public.people_mentor_listings
  from public, anon, authenticated;
revoke all on public.people_mentor_requests
  from public, anon, authenticated;
revoke all on public.people_mentor_sessions
  from public, anon, authenticated;
revoke all on public.people_mentor_private_notes
  from public, anon, authenticated;
grant select on public.people_mentor_listings
  to authenticated;
grant select on public.people_mentor_requests
  to authenticated;
grant select on public.people_mentor_sessions
  to authenticated;
grant select on public.people_mentor_private_notes
  to authenticated;

-- Blocked either way between two people.
create or replace function
  public.people_mentor_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select p_a is not null and p_b is not null and exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function
  public.people_mentor_blocked(uuid, uuid)
  from public, anon;
grant execute on function
  public.people_mentor_blocked(uuid, uuid)
  to authenticated;

-- Active listings are signed-in visible; paused and
-- blocked are own-only. Requests and session entries
-- are participant-only; private notes are own-only.
drop policy if exists "Mentor listings active or own"
  on public.people_mentor_listings;
create policy "Mentor listings active or own"
  on public.people_mentor_listings
  for select to authenticated
  using (user_id = (select auth.uid())
    or (status = 'active'
        and not public.people_mentor_blocked(
          (select auth.uid()), user_id)));

drop policy if exists "Mentor requests participant"
  on public.people_mentor_requests;
create policy "Mentor requests participant"
  on public.people_mentor_requests
  for select to authenticated
  using (mentor_id = (select auth.uid())
    or mentee_id = (select auth.uid()));

drop policy if exists "Mentor sessions participant"
  on public.people_mentor_sessions;
create policy "Mentor sessions participant"
  on public.people_mentor_sessions
  for select to authenticated
  using (exists (select 1
    from public.people_mentor_requests r
    where r.id = request_id
      and (r.mentor_id = (select auth.uid())
        or r.mentee_id = (select auth.uid()))));

drop policy if exists "Mentor private notes own"
  on public.people_mentor_private_notes;
create policy "Mentor private notes own"
  on public.people_mentor_private_notes
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'people_mentor_listings',
      'people_mentor_requests',
      'people_mentor_sessions',
      'people_mentor_private_notes'] loop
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

create or replace function public.people_mentors_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_mentors_enabled'
      and value = 'false');
$$;
revoke all on function public.people_mentors_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_note_review_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_note_reviews_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_note_reviews_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_note_review_subject_filter_enabled()
  from public, anon, authenticated;

-- Accepted mentees right now for one mentor; the
-- capacity check shared by browse, request and accept.
create or replace function
  public.people_mentor_accepted_count(p_mentor uuid)
returns integer language sql stable security definer
set search_path = '' as $$
  select count(*)::integer
  from public.people_mentor_requests
  where mentor_id = p_mentor and status = 'accepted';
$$;
revoke all on function
  public.people_mentor_accepted_count(uuid)
  from public, anon, authenticated;

-- Board read: my listing, active mentors while on
-- (blocked and inactive/hidden excluded, accepting
-- derived from capacity, never a public count), and
-- my participant requests in every status with their
-- session entries and only my own private note.
-- While off, mentors hide but participant rows return
-- so pairings can still be declined or ended.
create or replace function
  public.my_people_mentors(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_mentors_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('people_mentor_views');
    perform public.bump_daily_stat('people_mentor_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'own', (select jsonb_build_object(
        'areas', to_jsonb(l.areas),
        'yearBranch', l.year_branch,
        'availability', l.availability,
        'note', l.note,
        'capacity', l.capacity,
        'active', l.status = 'active')
      from public.people_mentor_listings l
      where l.user_id = v_me),
    'mentors', case when v_enabled then coalesce((
      select jsonb_agg(jsonb_build_object(
          'username', coalesce(p.username, ''),
          'areas', to_jsonb(l.areas),
          'yearBranch', l.year_branch,
          'availability', l.availability,
          'note', l.note,
          'accepting',
            public.people_mentor_accepted_count(l.user_id)
              < l.capacity)
        order by p.username)
      from public.people_mentor_listings l
      join public.user_profiles p on p.id = l.user_id
      where l.status = 'active'
        and l.user_id <> v_me
        and p.is_active = true
        and p.is_discoverable = true
        and p.username is not null
        and not public.people_mentor_blocked(
          v_me, l.user_id)), '[]'::jsonb)
      else '[]'::jsonb end,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'mentorUsername', coalesce(mp.username, ''),
          'menteeUsername', coalesce(ep.username, ''),
          'goalArea', r.goal_area,
          'note', r.note,
          'cadence', r.cadence,
          'status', r.status,
          'mine', r.mentee_id = v_me,
          'toMe', r.mentor_id = v_me,
          'sessions', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', s.id,
                'username', coalesce(sp.username, ''),
                'body', s.body,
                'createdAt', s.created_at)
              order by s.created_at, s.id)
            from public.people_mentor_sessions s
            join public.user_profiles sp
              on sp.id = s.author_id
            where s.request_id = r.id), '[]'::jsonb),
          'myPrivateNote', coalesce((
            select n.body
            from public.people_mentor_private_notes n
            where n.request_id = r.id
              and n.user_id = v_me), ''),
          'updatedAt', r.updated_at)
        order by r.updated_at desc, r.id)
      from public.people_mentor_requests r
      join public.user_profiles mp on mp.id = r.mentor_id
      join public.user_profiles ep on ep.id = r.mentee_id
      where r.mentor_id = v_me or r.mentee_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_people_mentors(boolean)
  from public, anon;
grant execute on function public.my_people_mentors(boolean)
  to authenticated;

-- Save my mentor listing. Saving active needs the
-- feature on; pausing still works while off.
create or replace function
  public.save_people_mentor_listing(
    p_areas text[], p_year_branch text,
    p_availability text, p_note text,
    p_capacity integer, p_active boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_areas text[] := coalesce(p_areas, array[]::text[]);
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if (coalesce(p_active, true)
        and not public.people_mentors_enabled())
     or cardinality(v_areas) not between 1 and 4
     or (select count(distinct a) from unnest(v_areas) a)
          <> cardinality(v_areas)
     or not (v_areas <@ array['Academics', 'Coding',
          'Placements', 'Clubs', 'Sports', 'Music',
          'Design', 'Research', 'Entrepreneurship',
          'Campus life']::text[])
     or char_length(btrim(coalesce(p_year_branch, '')))
          not between 1 and 60
     or char_length(coalesce(p_availability, '')) > 80
     or char_length(coalesce(p_note, '')) > 200
     or coalesce(p_capacity, 0) not between 1 and 5 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_mentor_listings (
    user_id, areas, year_branch, availability, note,
    capacity, status)
  values (v_me, v_areas, btrim(p_year_branch),
    btrim(coalesce(p_availability, '')),
    btrim(coalesce(p_note, '')), p_capacity,
    case when coalesce(p_active, true)
      then 'active' else 'paused' end)
  on conflict (user_id) do update set
    areas = excluded.areas,
    year_branch = excluded.year_branch,
    availability = excluded.availability,
    note = excluded.note,
    capacity = excluded.capacity,
    status = excluded.status,
    updated_at = now();
  perform public.bump_lifetime_stat('people_mentor_saves');
  perform public.bump_daily_stat('people_mentor_saves');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_people_mentor_listing(
  text[], text, text, text, integer, boolean)
  from public, anon;
grant execute on function public.save_people_mentor_listing(
  text[], text, text, text, integer, boolean)
  to authenticated;

create or replace function
  public.delete_people_mentor_listing()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.people_mentor_listings
    where user_id = v_me;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('people_mentor_deletes');
  perform public.bump_daily_stat('people_mentor_deletes');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_people_mentor_listing()
  from public, anon;
grant execute on function
  public.delete_people_mentor_listing() to authenticated;

-- Request a specific active mentor by @username: goal
-- area must be one of their areas, cadence central,
-- not me, not blocked, no live pairing with them, my
-- open requests capped, and the mentor must have space.
create or replace function
  public.request_people_mentor(
    p_mentor_username text, p_goal_area text,
    p_note text, p_cadence text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_mentor uuid;
  v_listing public.people_mentor_listings%rowtype;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_mentor from public.user_profiles p
    where lower(p.username) = lower(regexp_replace(
        btrim(coalesce(p_mentor_username, '')), '^@+', ''))
      and p.is_active = true and p.is_discoverable = true
      and nullif(btrim(p.username), '') is not null;
  select * into v_listing
    from public.people_mentor_listings
    where user_id = v_mentor;
  if not public.people_mentors_enabled()
     or v_mentor is null or v_mentor = v_me
     or v_listing.user_id is null
     or v_listing.status <> 'active'
     or not (coalesce(p_goal_area, '') = any (v_listing.areas))
     or coalesce(p_cadence, '') not in (
          'weekly', 'fortnightly', 'monthly', 'one-off')
     or char_length(coalesce(p_note, '')) > 240
     or public.people_mentor_blocked(v_me, v_mentor)
     or public.people_mentor_accepted_count(v_mentor)
          >= v_listing.capacity
     or exists (select 1
          from public.people_mentor_requests
          where mentor_id = v_mentor and mentee_id = v_me
            and status in ('requested', 'accepted'))
     or (select count(*)
         from public.people_mentor_requests
         where mentee_id = v_me
           and status in ('requested', 'accepted')) >= 5 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_mentor_requests (
    mentor_id, mentee_id, goal_area, note, cadence)
  values (v_mentor, v_me, p_goal_area,
    btrim(coalesce(p_note, '')), p_cadence)
  returning id into v_id;
  perform public.bump_lifetime_stat('people_mentor_requests');
  perform public.bump_daily_stat('people_mentor_requests');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.request_people_mentor(
  text, text, text, text) from public, anon;
grant execute on function public.request_people_mentor(
  text, text, text, text) to authenticated;

-- Mentor accepts (capacity enforced, listing active)
-- or declines; either side ends a live pairing.
-- Declining and ending still work while off.
create or replace function
  public.respond_people_mentor_request(
    p_request_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_r public.people_mentor_requests%rowtype;
  v_capacity integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_r from public.people_mentor_requests
    where id = p_request_id for update;
  if not found
     or (v_r.mentor_id <> v_me and v_r.mentee_id <> v_me)
     or public.people_mentor_blocked(
          v_r.mentor_id, v_r.mentee_id) then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept'
     and public.people_mentors_enabled()
     and v_r.mentor_id = v_me
     and v_r.status = 'requested' then
    select capacity into v_capacity
      from public.people_mentor_listings
      where user_id = v_me and status = 'active'
      for update;
    if v_capacity is null
       or public.people_mentor_accepted_count(v_me)
            >= v_capacity then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_mentor_requests
      set status = 'accepted', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'people_mentor_accepted');
    perform public.bump_daily_stat('people_mentor_accepted');
  elsif p_action = 'decline'
     and v_r.mentor_id = v_me
     and v_r.status = 'requested' then
    update public.people_mentor_requests
      set status = 'declined', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'people_mentor_declined');
    perform public.bump_daily_stat('people_mentor_declined');
  elsif p_action = 'end'
     and v_r.status in ('requested', 'accepted') then
    update public.people_mentor_requests
      set status = 'ended', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat('people_mentor_ended');
    perform public.bump_daily_stat('people_mentor_ended');
  else
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_people_mentor_request(uuid, text)
  from public, anon;
grant execute on function
  public.respond_people_mentor_request(uuid, text)
  to authenticated;

-- Session log entries, participant-only, while the
-- pairing is accepted.
create or replace function
  public.add_people_mentor_session(
    p_request_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_r public.people_mentor_requests%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_r from public.people_mentor_requests
    where id = p_request_id for update;
  if not found
     or not public.people_mentors_enabled()
     or (v_r.mentor_id <> v_me and v_r.mentee_id <> v_me)
     or v_r.status <> 'accepted'
     or char_length(btrim(coalesce(p_body, '')))
          not between 1 and 500
     or public.people_mentor_blocked(
          v_r.mentor_id, v_r.mentee_id) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_mentor_sessions (
    request_id, author_id, body)
  values (v_r.id, v_me, btrim(p_body));
  update public.people_mentor_requests
    set updated_at = now() where id = v_r.id;
  perform public.bump_lifetime_stat('people_mentor_sessions');
  perform public.bump_daily_stat('people_mentor_sessions');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.add_people_mentor_session(uuid, text)
  from public, anon;
grant execute on function
  public.add_people_mentor_session(uuid, text)
  to authenticated;

-- Private note, own-only, on an accepted or ended
-- pairing. An empty body clears it.
create or replace function
  public.save_people_mentor_private_note(
    p_request_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_r public.people_mentor_requests%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_r from public.people_mentor_requests
    where id = p_request_id;
  if not found
     or not public.people_mentors_enabled()
     or (v_r.mentor_id <> v_me and v_r.mentee_id <> v_me)
     or v_r.status not in ('accepted', 'ended')
     or char_length(coalesce(p_body, '')) > 500 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_mentor_private_notes (
    request_id, user_id, body)
  values (v_r.id, v_me, btrim(coalesce(p_body, '')))
  on conflict (request_id, user_id) do update set
    body = excluded.body, updated_at = now();
  perform public.bump_lifetime_stat(
    'people_mentor_private_notes');
  perform public.bump_daily_stat(
    'people_mentor_private_notes');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_people_mentor_private_note(uuid, text)
  from public, anon;
grant execute on function
  public.save_people_mentor_private_note(uuid, text)
  to authenticated;

create or replace function public.admin_people_mentor_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleMentorActiveNow', (select count(*)
      from public.people_mentor_listings
      where status = 'active'),
    'peopleMentorPausedNow', (select count(*)
      from public.people_mentor_listings
      where status = 'paused'),
    'peopleMentorRequestedNow', (select count(*)
      from public.people_mentor_requests
      where status = 'requested'),
    'peopleMentorAcceptedNow', (select count(*)
      from public.people_mentor_requests
      where status = 'accepted'),
    'peopleMentorSaves', public.lifetime_stat(
      'people_mentor_saves'),
    'peopleMentorSavesToday', public.daily_stat(
      'people_mentor_saves'),
    'peopleMentorRequests', public.lifetime_stat(
      'people_mentor_requests'),
    'peopleMentorAccepted', public.lifetime_stat(
      'people_mentor_accepted'),
    'peopleMentorDeclined', public.lifetime_stat(
      'people_mentor_declined'),
    'peopleMentorEnded', public.lifetime_stat(
      'people_mentor_ended'),
    'peopleMentorSessions', public.lifetime_stat(
      'people_mentor_sessions'),
    'peopleMentorPrivateNotes', public.lifetime_stat(
      'people_mentor_private_notes'),
    'peopleMentorDeletes', public.lifetime_stat(
      'people_mentor_deletes'),
    'peopleMentorViews', public.lifetime_stat(
      'people_mentor_views'),
    'peopleMentorViewsToday', public.daily_stat(
      'people_mentor_views'));
end;
$$;
revoke all on function public.admin_people_mentor_stats()
  from public, anon;
grant execute on function public.admin_people_mentor_stats()
  to authenticated;

-- Count one note review subject filter use; never
-- which subject was picked.
create or replace function
  public.record_academics_note_review_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .academics_note_review_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_note_review_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_note_review_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_note_review_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_note_review_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_note_review_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'noteReviewSubjectFilterUses', public.lifetime_stat(
      'academics_note_review_subject_filter_uses'),
    'noteReviewSubjectFilterUsesToday', public.daily_stat(
      'academics_note_review_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_note_review_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_note_review_subject_filter_stats()
  to authenticated;

-- People campus tour buddies (v604 BIG) + Placements
-- referral type filter (v604 SMALL).
-- Tour buddies: signed-in People panel labelled Tour
-- buddies. Opt in as a guide (central areas/topics,
-- languages, availability, note, active/paused),
-- browse/search active guides by area, language or
-- @username (ranked client-side by shared
-- interest/availability words), request a tour from a
-- specific guide (date/time window, group size,
-- interests, note); the guide accepts, declines or
-- reschedules, either side cancels or marks completed,
-- and after completion each side keeps a private note
-- only they can see. Guide listings are signed-in
-- visible (blocked excluded, paused hidden from
-- others), requests participant-only, private notes
-- author-only, by RLS and RPC. No money, ratings,
-- public aggregate counts or reminders. The referral
-- type filter is display only in the v603 board; only
-- a count of uses is recorded, never the type chosen.
-- Lifetime counters only grow. Bounds mirror
-- PEOPLE.tourBuddies and
-- PLACEMENTS.referralRequests.typeFilter.

insert into public.site_settings (key, value) values
  ('people_tour_buddies_enabled', 'true'),
  ('placements_referral_type_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_tour_listings_saved', 0),
  ('people_tour_requests_sent', 0),
  ('people_tour_accepted', 0),
  ('people_tour_declined', 0),
  ('people_tour_rescheduled', 0),
  ('people_tour_completed', 0),
  ('people_tour_cancelled', 0),
  ('people_tour_notes_saved', 0),
  ('people_tour_views', 0),
  ('placement_referral_type_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_tour_guides (
  guide_id uuid primary key
    references public.user_profiles (id) on delete cascade,
  areas text[] not null
    check (cardinality(areas) between 1 and 9
      and areas <@ array['Hostels', 'Library and labs',
        'Food spots', 'Clubs and societies', 'Sports',
        'Classes and departments', 'Getting around',
        'Quiet corners', 'Other']::text[]),
  languages text not null
    check (char_length(btrim(languages)) between 1 and 120),
  availability text not null
    check (char_length(btrim(availability))
      between 1 and 200),
  note text not null default ''
    check (char_length(note) <= 500),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists people_tour_guides_active_idx
  on public.people_tour_guides (active, updated_at desc);

create table if not exists public.people_tour_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null
    references public.user_profiles (id) on delete cascade,
  guide_id uuid not null
    references public.user_profiles (id) on delete cascade,
  tour_date date not null,
  time_window text not null
    check (char_length(btrim(time_window))
      between 1 and 120),
  group_size integer not null
    check (group_size between 1 and 10),
  interests text not null default ''
    check (char_length(interests) <= 300),
  note text not null default ''
    check (char_length(note) <= 500),
  status text not null default 'requested'
    check (status in ('requested', 'accepted',
      'rescheduled', 'completed', 'cancelled',
      'declined')),
  proposed_date date,
  proposed_window text not null default ''
    check (char_length(proposed_window) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> guide_id)
);
create index if not exists people_tour_requests_guide_idx
  on public.people_tour_requests
    (guide_id, status, tour_date);
create index if not exists
  people_tour_requests_requester_idx
  on public.people_tour_requests
    (requester_id, status, tour_date);
create unique index if not exists
  people_tour_requests_live_idx
  on public.people_tour_requests
    (requester_id, guide_id, tour_date)
  where status in ('requested', 'accepted',
    'rescheduled');

-- Private notes live apart so RLS keeps each note
-- author-only: the other participant can never read
-- it, even directly.
create table if not exists
  public.people_tour_private_notes (
  request_id uuid not null
    references public.people_tour_requests (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  note text not null
    check (char_length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (request_id, author_id)
);

alter table public.people_tour_guides
  enable row level security;
revoke all on public.people_tour_guides
  from public, anon, authenticated;
grant select on public.people_tour_guides
  to authenticated;
alter table public.people_tour_requests
  enable row level security;
revoke all on public.people_tour_requests
  from public, anon, authenticated;
grant select on public.people_tour_requests
  to authenticated;
alter table public.people_tour_private_notes
  enable row level security;
revoke all on public.people_tour_private_notes
  from public, anon, authenticated;
grant select on public.people_tour_private_notes
  to authenticated;

create or replace function
  public.people_tour_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function public.people_tour_blocked(uuid)
  from public, anon, authenticated;
grant execute on function public.people_tour_blocked(uuid)
  to authenticated;

-- Active guides are signed-in visible unless a block
-- runs either way; my own listing (even paused) always
-- stays visible to me.
drop policy if exists "Tour guides visible"
  on public.people_tour_guides;
create policy "Tour guides visible"
  on public.people_tour_guides
  for select to authenticated
  using (guide_id = (select auth.uid())
    or (active
      and not public.people_tour_blocked(guide_id)));
-- Requests only for the requester and that guide.
drop policy if exists "Tour requests participant"
  on public.people_tour_requests;
create policy "Tour requests participant"
  on public.people_tour_requests
  for select to authenticated
  using (requester_id = (select auth.uid())
    or guide_id = (select auth.uid()));
drop policy if exists "Tour private notes author"
  on public.people_tour_private_notes;
create policy "Tour private notes author"
  on public.people_tour_private_notes
  for select to authenticated
  using (author_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'people_tour_guides') then
    alter publication supabase_realtime
      add table public.people_tour_guides;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_tour_requests') then
    alter publication supabase_realtime
      add table public.people_tour_requests;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_tour_private_notes') then
    alter publication supabase_realtime
      add table public.people_tour_private_notes;
  end if;
end $$;

create or replace function
  public.people_tour_buddies_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_tour_buddies_enabled'
      and value = 'false');
$$;
revoke all on function public.people_tour_buddies_enabled()
  from public, anon, authenticated;

create or replace function
  public.placement_referral_type_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placement_referral_requests_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_referral_type_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placement_referral_type_filter_enabled()
  from public, anon, authenticated;

-- Panel read: active guides (blocked excluded) plus my
-- own listing even paused, and only my participant
-- requests with my own private note. While off, only
-- my listing and my requests return so pausing,
-- declining, cancelling, completing and notes are
-- never trapped.
create or replace function
  public.my_people_tour_buddies(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_tour_buddies_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('people_tour_views');
    perform public.bump_daily_stat('people_tour_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'myGuide', (
      select jsonb_build_object(
          'username', coalesce(p.username, ''),
          'areas', to_jsonb(g.areas),
          'languages', g.languages,
          'availability', g.availability,
          'note', g.note, 'active', g.active,
          'mine', true)
      from public.people_tour_guides g
      join public.user_profiles p on p.id = g.guide_id
      where g.guide_id = v_me),
    'guides', coalesce((
      select jsonb_agg(jsonb_build_object(
          'username', coalesce(p.username, ''),
          'areas', to_jsonb(g.areas),
          'languages', g.languages,
          'availability', g.availability,
          'note', g.note, 'active', g.active,
          'mine', g.guide_id = v_me)
        order by p.username, g.guide_id)
      from public.people_tour_guides g
      join public.user_profiles p on p.id = g.guide_id
      where g.guide_id = v_me
         or (v_enabled and g.active
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = g.guide_id)
                  or (b.blocker_id = g.guide_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'requesterUsername',
            coalesce(rp.username, ''),
          'guideUsername', coalesce(gp.username, ''),
          'tourDate', r.tour_date,
          'timeWindow', r.time_window,
          'groupSize', r.group_size,
          'interests', r.interests, 'note', r.note,
          'status', r.status,
          'proposedDate', r.proposed_date,
          'proposedWindow', r.proposed_window,
          'mine', r.requester_id = v_me,
          'guideMine', r.guide_id = v_me,
          'myPrivateNote', coalesce((
            select n.note
            from public.people_tour_private_notes n
            where n.request_id = r.id
              and n.author_id = v_me), ''),
          'createdAt', r.created_at)
        order by r.tour_date, r.created_at desc, r.id)
      from public.people_tour_requests r
      join public.user_profiles rp
        on rp.id = r.requester_id
      join public.user_profiles gp
        on gp.id = r.guide_id
      where r.requester_id = v_me or r.guide_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_tour_buddies(boolean)
  from public, anon;
grant execute on function
  public.my_people_tour_buddies(boolean)
  to authenticated;

-- Save my guide listing (central areas, active or
-- paused). Pausing works while the feature is off;
-- listing active does not.
create or replace function
  public.save_people_tour_guide(
    p_areas text[], p_languages text,
    p_availability text, p_note text default '',
    p_active boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if (coalesce(p_active, true)
        and not public.people_tour_buddies_enabled())
     or p_areas is null
     or cardinality(p_areas) not between 1 and 9
     or not (p_areas <@ array['Hostels',
          'Library and labs', 'Food spots',
          'Clubs and societies', 'Sports',
          'Classes and departments', 'Getting around',
          'Quiet corners', 'Other']::text[])
     or cardinality(p_areas) <> (select count(*)
          from (select distinct unnest(p_areas)) d)
     or char_length(btrim(coalesce(p_languages, '')))
          not between 1 and 120
     or char_length(btrim(coalesce(p_availability, '')))
          not between 1 and 200
     or char_length(btrim(coalesce(p_note, ''))) > 500
  then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_tour_guides (
    guide_id, areas, languages, availability, note,
    active)
  values (v_me, p_areas, btrim(p_languages),
    btrim(p_availability), btrim(coalesce(p_note, '')),
    coalesce(p_active, true))
  on conflict (guide_id) do update
    set areas = excluded.areas,
        languages = excluded.languages,
        availability = excluded.availability,
        note = excluded.note, active = excluded.active,
        updated_at = now();
  perform public.bump_lifetime_stat(
    'people_tour_listings_saved');
  perform public.bump_daily_stat(
    'people_tour_listings_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_people_tour_guide(
    text[], text, text, text, boolean)
  from public, anon;
grant execute on function public.save_people_tour_guide(
    text[], text, text, text, boolean)
  to authenticated;

-- Request a tour from a specific active guide by
-- @username; self, blocked pairs, paused guides and
-- duplicate live requests for the same day excluded.
create or replace function
  public.request_people_tour(
    p_guide_username text, p_tour_date date,
    p_time_window text, p_group_size integer,
    p_interests text default '',
    p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_guide uuid;
  v_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_guide
    from public.user_profiles p
    join public.people_tour_guides g
      on g.guide_id = p.id and g.active
    where lower(p.username) = lower(btrim(
      replace(coalesce(p_guide_username, ''), '@', '')));
  if v_guide is null
     or not public.people_tour_buddies_enabled()
     or v_guide = v_me
     or p_tour_date is null
     or p_tour_date < v_today
     or p_tour_date > v_today + 90
     or char_length(btrim(coalesce(p_time_window, '')))
          not between 1 and 120
     or coalesce(p_group_size, 0) not between 1 and 10
     or char_length(btrim(coalesce(p_interests, '')))
          > 300
     or char_length(btrim(coalesce(p_note, ''))) > 500
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_guide)
             or (b.blocker_id = v_guide
                 and b.blocked_id = v_me))
     or exists (select 1
          from public.people_tour_requests r
          where r.requester_id = v_me
            and r.guide_id = v_guide
            and r.tour_date = p_tour_date
            and r.status in ('requested', 'accepted',
              'rescheduled'))
     or (select count(*)
          from public.people_tour_requests r
          where r.requester_id = v_me
            and r.status in ('requested', 'accepted',
              'rescheduled')) >= 20
  then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_tour_requests (
    requester_id, guide_id, tour_date, time_window,
    group_size, interests, note)
  values (v_me, v_guide, p_tour_date,
    btrim(p_time_window), p_group_size,
    btrim(coalesce(p_interests, '')),
    btrim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'people_tour_requests_sent');
  perform public.bump_daily_stat(
    'people_tour_requests_sent');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.request_people_tour(
    text, date, text, integer, text, text)
  from public, anon;
grant execute on function public.request_people_tour(
    text, date, text, integer, text, text)
  to authenticated;

-- Guide accepts/declines/reschedules a request, the
-- requester accepts or declines a proposed new time,
-- either participant cancels a live tour or marks an
-- accepted tour completed. Decline, cancel and
-- complete work while off so tours are never trapped.
create or replace function
  public.update_people_tour_request(
    p_request_id uuid, p_action text,
    p_proposed_date date default null,
    p_proposed_window text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.people_tour_requests%rowtype;
  v_stat text;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request
    from public.people_tour_requests
    where id = p_request_id for update;
  if not found
     or coalesce(p_action, '') not in
          ('accept', 'decline', 'reschedule',
           'accept_reschedule', 'cancel', 'complete')
     or (v_request.requester_id <> v_me
         and v_request.guide_id <> v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' then
    if not public.people_tour_buddies_enabled()
       or v_request.guide_id <> v_me
       or v_request.status <> 'requested'
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id =
                     v_request.requester_id)
               or (b.blocker_id = v_request.requester_id
                   and b.blocked_id = v_me)) then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_tour_requests
      set status = 'accepted', updated_at = now()
      where id = p_request_id;
    v_stat := 'people_tour_accepted';
  elsif p_action = 'decline' then
    if not ((v_request.guide_id = v_me
              and v_request.status = 'requested')
            or (v_request.requester_id = v_me
              and v_request.status = 'rescheduled')) then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_tour_requests
      set status = 'declined', updated_at = now()
      where id = p_request_id;
    v_stat := 'people_tour_declined';
  elsif p_action = 'reschedule' then
    if not public.people_tour_buddies_enabled()
       or v_request.guide_id <> v_me
       or v_request.status not in
            ('requested', 'accepted')
       or p_proposed_date is null
       or p_proposed_date < v_today
       or p_proposed_date > v_today + 90
       or char_length(btrim(
            coalesce(p_proposed_window, '')))
            not between 1 and 120 then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_tour_requests
      set status = 'rescheduled',
          proposed_date = p_proposed_date,
          proposed_window = btrim(p_proposed_window),
          updated_at = now()
      where id = p_request_id;
    v_stat := 'people_tour_rescheduled';
  elsif p_action = 'accept_reschedule' then
    if not public.people_tour_buddies_enabled()
       or v_request.requester_id <> v_me
       or v_request.status <> 'rescheduled'
       or v_request.proposed_date is null then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_tour_requests
      set status = 'accepted',
          tour_date = proposed_date,
          time_window = proposed_window,
          proposed_date = null, proposed_window = '',
          updated_at = now()
      where id = p_request_id;
    v_stat := 'people_tour_accepted';
  elsif p_action = 'cancel' then
    if v_request.status not in
         ('requested', 'accepted', 'rescheduled') then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_tour_requests
      set status = 'cancelled', updated_at = now()
      where id = p_request_id;
    v_stat := 'people_tour_cancelled';
  else
    if v_request.status <> 'accepted' then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_tour_requests
      set status = 'completed', updated_at = now()
      where id = p_request_id;
    v_stat := 'people_tour_completed';
  end if;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.update_people_tour_request(
    uuid, text, date, text)
  from public, anon;
grant execute on function
  public.update_people_tour_request(
    uuid, text, date, text)
  to authenticated;

-- Save my private note after completion (requester or
-- guide, author-only, empty clears). Works while off.
create or replace function
  public.save_people_tour_private_note(
    p_request_id uuid, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(coalesce(p_note, '')) > 2000
     or not exists (select 1
          from public.people_tour_requests r
          where r.id = p_request_id
            and r.status = 'completed'
            and (r.requester_id = v_me
              or r.guide_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  if btrim(coalesce(p_note, '')) = '' then
    delete from public.people_tour_private_notes
      where request_id = p_request_id
        and author_id = v_me;
    return jsonb_build_object('ok', true);
  end if;
  insert into public.people_tour_private_notes (
    request_id, author_id, note)
  values (p_request_id, v_me, btrim(p_note))
  on conflict (request_id, author_id) do update
    set note = excluded.note, updated_at = now();
  perform public.bump_lifetime_stat(
    'people_tour_notes_saved');
  perform public.bump_daily_stat('people_tour_notes_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_people_tour_private_note(uuid, text)
  from public, anon;
grant execute on function
  public.save_people_tour_private_note(uuid, text)
  to authenticated;

create or replace function
  public.admin_people_tour_buddy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleTourGuidesActiveNow', (select count(*)
      from public.people_tour_guides where active),
    'peopleTourGuidesPausedNow', (select count(*)
      from public.people_tour_guides where not active),
    'peopleTourWaitingNow', (select count(*)
      from public.people_tour_requests
      where status in ('requested', 'rescheduled')),
    'peopleTourAcceptedNow', (select count(*)
      from public.people_tour_requests
      where status = 'accepted'),
    'peopleTourCompletedNow', (select count(*)
      from public.people_tour_requests
      where status = 'completed'),
    'peopleTourListingsSaved', public.lifetime_stat(
      'people_tour_listings_saved'),
    'peopleTourRequestsSent', public.lifetime_stat(
      'people_tour_requests_sent'),
    'peopleTourRequestsSentToday', public.daily_stat(
      'people_tour_requests_sent'),
    'peopleTourAccepted', public.lifetime_stat(
      'people_tour_accepted'),
    'peopleTourDeclined', public.lifetime_stat(
      'people_tour_declined'),
    'peopleTourRescheduled', public.lifetime_stat(
      'people_tour_rescheduled'),
    'peopleTourCompleted', public.lifetime_stat(
      'people_tour_completed'),
    'peopleTourCancelled', public.lifetime_stat(
      'people_tour_cancelled'),
    'peopleTourNotesSaved', public.lifetime_stat(
      'people_tour_notes_saved'),
    'peopleTourViews', public.lifetime_stat(
      'people_tour_views'),
    'peopleTourViewsToday', public.daily_stat(
      'people_tour_views'));
end;
$$;
revoke all on function
  public.admin_people_tour_buddy_stats()
  from public, anon;
grant execute on function
  public.admin_people_tour_buddy_stats()
  to authenticated;

-- Count one referral type filter use; never the type.
create or replace function
  public.record_placement_referral_type_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .placement_referral_type_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_referral_type_filter_uses');
  perform public.bump_daily_stat(
    'placement_referral_type_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_referral_type_filter()
  from public, anon;
grant execute on function
  public.record_placement_referral_type_filter()
  to authenticated;

create or replace function
  public.admin_placement_referral_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'referralTypeFilterUses', public.lifetime_stat(
      'placement_referral_type_filter_uses'),
    'referralTypeFilterUsesToday',
      public.daily_stat(
        'placement_referral_type_filter_uses'));
end;
$$;
revoke all on function
  public.admin_placement_referral_type_filter_stats()
  from public, anon;
grant execute on function
  public.admin_placement_referral_type_filter_stats()
  to authenticated;

-- Referral board read (v604 SMALL): same v603 payload
-- plus whether the type filter is on, so the filter
-- row hides while its toggle (or referral requests)
-- is off.
create or replace function
  public.my_placement_referral_requests(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placement_referral_requests_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'placement_referral_requests_views');
    perform public.bump_daily_stat(
      'placement_referral_requests_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'typeFilterEnabled',
      public.placement_referral_type_filter_enabled(),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id, 'company', r.company,
          'role', r.role, 'jobType', r.job_type,
          'jobLink', r.job_link,
          'resumeLink', r.resume_link,
          'deadline', r.deadline, 'note', r.note,
          'status', r.status,
          'cancelReason', case
            when r.requester_id = v_me
              or exists (select 1
                from public.placement_referral_offers ao
                where ao.id = r.accepted_offer_id
                  and ao.referrer_id = v_me)
            then r.cancel_reason else '' end,
          'requesterUsername',
            coalesce(rp.username, ''),
          'mine', r.requester_id = v_me,
          'referring', exists (select 1
            from public.placement_referral_offers mo
            where mo.request_id = r.id
              and mo.referrer_id = v_me
              and mo.status in
                ('offered', 'accepted')),
          'acceptedReferrer', r.accepted_offer_id
            is not null and exists (select 1
              from public.placement_referral_offers ao
              where ao.id = r.accepted_offer_id
                and ao.referrer_id = v_me),
          'expired', r.status = 'open'
            and r.deadline < (now() at time zone
              'Asia/Kolkata')::date,
          'myPrivateNote', coalesce((
            select n.note
            from public.placement_referral_private_notes n
            where n.request_id = r.id
              and n.author_id = v_me), ''),
          'offers', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', o.id, 'note', o.note,
                'status', o.status,
                'referrerUsername',
                  coalesce(op.username, ''),
                'mine', o.referrer_id = v_me,
                'createdAt', o.created_at)
              order by o.created_at, o.id)
            from public.placement_referral_offers o
            join public.user_profiles op
              on op.id = o.referrer_id
            where o.request_id = r.id
              and (r.requester_id = v_me
                or o.referrer_id = v_me)),
            '[]'::jsonb),
          'createdAt', r.created_at)
        order by r.deadline, r.created_at desc, r.id)
      from public.placement_referral_requests r
      join public.user_profiles rp
        on rp.id = r.requester_id
      where r.requester_id = v_me
         or exists (select 1
              from public.placement_referral_offers mo
              where mo.request_id = r.id
                and mo.referrer_id = v_me)
         or (r.status = 'open'
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = r.requester_id)
                  or (b.blocker_id = r.requester_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_referral_requests(boolean)
  from public, anon;
grant execute on function
  public.my_placement_referral_requests(boolean)
  to authenticated;

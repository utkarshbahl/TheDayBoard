-- Jam song requests approval mode (v462 BIG) + Coding contest
-- add-to-calendar (v462 SMALL).
-- Requests: the host can turn on approve-before-queue for their
-- room. While it is on, a member's Queue / Play now becomes a
-- pending request instead of joining the queue; the host or a
-- co-host approves (it joins the queue, credited to the
-- requester) or rejects it. Host and co-hosts always add
-- directly. Members see their own pending requests and can
-- cancel them; managers see every pending request in the room.
-- A trigger blocks direct queue inserts by non-managers while
-- approval is on, so bulk queue paths cannot bypass it either
-- (the approve RPC sets a transaction flag). Admin off hides the
-- toggle/list and approval stops applying; pending requests stay
-- and can still be decided or cancelled.
-- Contest calendar: one contest downloads as a plain .ics file
-- (Dates calendar pattern). Only counts are recorded, never
-- titles, rooms or contest names.

insert into public.site_settings (key, value) values
  ('jam_song_requests_enabled', 'true'),
  ('coding_contest_calendar_enabled', 'true')
on conflict (key) do nothing;

alter table public.listening_rooms
  add column if not exists requests_approval boolean not null default false;

create table if not exists public.jam_song_requests (
  id uuid primary key default gen_random_uuid(),
  room_code text not null
    references public.listening_rooms(code) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete cascade,
  requested_by_name text not null
    check (char_length(requested_by_name) between 1 and 80),
  provider text not null default 'youtube'
    check (provider in ('youtube', 'spotify', 'apple')),
  video_id text check (video_id is null or char_length(video_id) <= 32),
  track_url text not null check (char_length(track_url) <= 500),
  track_title text check (track_title is null or char_length(track_title) <= 300),
  track_subtitle text
    check (track_subtitle is null or char_length(track_subtitle) <= 300),
  track_thumbnail text
    check (track_thumbnail is null or char_length(track_thumbnail) <= 500),
  duration_seconds integer
    check (duration_seconds is null or duration_seconds between 0 and 86400),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);
create index if not exists jam_song_requests_room_idx
  on public.jam_song_requests (room_code, status, created_at);
-- One pending request per person per song in a room.
create unique index if not exists jam_song_requests_pending_uniq
  on public.jam_song_requests (room_code, requested_by, track_url)
  where status = 'pending';

alter table public.jam_song_requests enable row level security;
revoke all on public.jam_song_requests from public, anon, authenticated;
grant select on public.jam_song_requests to authenticated;
-- Realtime + reads: managers see the room's requests, members
-- only their own. Writes are RPC-only.
drop policy if exists "Jam requests visible to managers and requester"
  on public.jam_song_requests;
create policy "Jam requests visible to managers and requester"
  on public.jam_song_requests for select to authenticated
  using (
    requested_by = (select auth.uid())
    or exists (
      select 1 from public.listening_rooms r
      where r.code = room_code and r.host_id = (select auth.uid()))
    or exists (
      select 1 from public.listening_members m
      where m.room_code = jam_song_requests.room_code
        and m.user_id = (select auth.uid()) and m.role = 'co_host')
  );

create table if not exists public.jam_song_request_daily (
  day date primary key,
  requested bigint not null default 0 check (requested >= 0),
  approved bigint not null default 0 check (approved >= 0),
  rejected bigint not null default 0 check (rejected >= 0)
);
alter table public.jam_song_request_daily enable row level security;
revoke all on public.jam_song_request_daily from public, anon, authenticated;
-- No policies: direct access denied; the RPCs below are the only route.

create table if not exists public.coding_contest_calendar_daily (
  day date primary key,
  downloads bigint not null default 0 check (downloads >= 0)
);
alter table public.coding_contest_calendar_daily enable row level security;
revoke all on public.coding_contest_calendar_daily
  from public, anon, authenticated;
-- No policies: direct access denied; the RPCs below are the only route.

-- Manager = host, or co-host member seen recently.
create or replace function public.is_jam_room_manager(p_room_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.listening_rooms r
    where r.code = p_room_code and r.expires_at > now()
      and (r.host_id = (select auth.uid())
        or exists (
          select 1 from public.listening_members m
          where m.room_code = r.code
            and m.user_id = (select auth.uid())
            and m.role = 'co_host'
            and m.last_seen_at > now() - interval '10 minutes'))
  );
$$;
revoke all on function public.is_jam_room_manager(text) from public, anon;
grant execute on function public.is_jam_room_manager(text) to authenticated;

-- Block direct queue inserts by non-managers while approval is
-- on (and the Admin toggle is on). The approve RPC sets
-- app.jam_approving for its transaction. Host/co-host inserts
-- and approval-off rooms are untouched.
create or replace function public.guard_jam_queue_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.jam_approving', true), '') = '1' then
    return new;
  end if;
  if exists (select 1 from public.listening_rooms r
             where r.code = new.room_code and r.requests_approval)
     and not exists (select 1 from public.site_settings
                     where key = 'jam_song_requests_enabled'
                       and value = 'false')
     and not public.is_jam_room_manager(new.room_code) then
    raise exception 'Song requests need host approval in this room';
  end if;
  return new;
end;
$$;
drop trigger if exists listening_queue_approval_guard
  on public.listening_queue;
create trigger listening_queue_approval_guard
  before insert on public.listening_queue
  for each row execute function public.guard_jam_queue_approval();

-- Host only: turn approve-before-queue on/off for the room.
create or replace function public.set_jam_requests_approval(
  p_room_code text, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_song_requests_enabled' and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  update public.listening_rooms
  set requests_approval = coalesce(p_on, false)
  where code = p_room_code and host_id = v_me and expires_at > now();
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'set', 'on', coalesce(p_on, false));
end;
$$;
revoke all on function public.set_jam_requests_approval(text, boolean)
  from public, anon;
grant execute on function public.set_jam_requests_approval(text, boolean)
  to authenticated;

-- A member asks for a song. Only while approval is on and the
-- caller is not a manager (managers add directly).
create or replace function public.request_jam_song(
  p_room_code text, p_provider text, p_video_id text, p_track_url text,
  p_track_title text, p_track_subtitle text, p_track_thumbnail text,
  p_duration integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_name text;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_song_requests_enabled' and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if p_room_code is null
     or not public.is_listening_member(p_room_code)
     or public.is_jam_room_manager(p_room_code)
     or not exists (select 1 from public.listening_rooms r
                    where r.code = p_room_code and r.requests_approval)
     or coalesce(p_provider, 'youtube') not in ('youtube', 'spotify', 'apple')
     or char_length(coalesce(p_track_url, '')) not between 1 and 500 then
    return jsonb_build_object('status', 'invalid');
  end if;
  select '@' || username into v_name
  from public.user_profiles where id = v_me;
  if v_name is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.jam_song_requests
    (room_code, requested_by, requested_by_name, provider, video_id,
     track_url, track_title, track_subtitle, track_thumbnail,
     duration_seconds)
  values (p_room_code, v_me, v_name, coalesce(p_provider, 'youtube'),
    nullif(left(coalesce(p_video_id, ''), 32), ''), p_track_url,
    nullif(left(coalesce(p_track_title, ''), 300), ''),
    nullif(left(coalesce(p_track_subtitle, ''), 300), ''),
    nullif(left(coalesce(p_track_thumbnail, ''), 500), ''),
    case when p_duration between 0 and 86400 then p_duration end)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('status', 'already');
  end if;
  insert into public.jam_song_request_daily (day, requested)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set requested = public.jam_song_request_daily.requested + 1;
  perform public.bump_lifetime_stat('jam_song_requests');
  return jsonb_build_object('status', 'requested', 'id', v_id);
end;
$$;
revoke all on function public.request_jam_song(
  text, text, text, text, text, text, text, integer) from public, anon;
grant execute on function public.request_jam_song(
  text, text, text, text, text, text, text, integer) to authenticated;

-- Pending requests the caller may see: managers all of the
-- room's, members only their own. Works even if Admin turned
-- the feature off, so nothing gets stuck undecided.
create or replace function public.jam_song_requests_list(p_room_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_manager boolean;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if p_room_code is null
     or not public.is_listening_member(p_room_code) then
    return jsonb_build_object('requests', '[]'::jsonb, 'manager', false);
  end if;
  v_manager := public.is_jam_room_manager(p_room_code);
  return jsonb_build_object(
    'manager', v_manager,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'requestedBy', q.requested_by,
               'requestedByName', q.requested_by_name,
               'provider', q.provider, 'videoId', q.video_id,
               'trackUrl', q.track_url, 'trackTitle', q.track_title,
               'trackSubtitle', q.track_subtitle,
               'trackThumbnail', q.track_thumbnail,
               'durationSeconds', q.duration_seconds,
               'createdAt', q.created_at)
             order by q.created_at)
      from public.jam_song_requests q
      where q.room_code = p_room_code and q.status = 'pending'
        and (v_manager or q.requested_by = v_me)), '[]'::jsonb));
end;
$$;
revoke all on function public.jam_song_requests_list(text) from public, anon;
grant execute on function public.jam_song_requests_list(text)
  to authenticated;

-- Host/co-host approves (song joins the queue credited to the
-- requester) or rejects. Works even if Admin turned the
-- feature off after the request was made.
create or replace function public.decide_jam_song_request(
  p_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_req public.jam_song_requests;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  select * into v_req from public.jam_song_requests
  where id = p_id and status = 'pending'
  for update;
  if v_req.id is null
     or not public.is_jam_room_manager(v_req.room_code) then
    return jsonb_build_object('status', 'invalid');
  end if;
  update public.jam_song_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_at = now(), decided_by = v_me
  where id = p_id;
  if p_approve then
    perform set_config('app.jam_approving', '1', true);
    insert into public.listening_queue
      (room_code, added_by, added_by_name, provider, video_id,
       track_url, track_title, track_subtitle, track_thumbnail,
       duration_seconds, sort_order)
    values (v_req.room_code, v_req.requested_by,
      v_req.requested_by_name, v_req.provider, v_req.video_id,
      v_req.track_url, v_req.track_title, v_req.track_subtitle,
      v_req.track_thumbnail, v_req.duration_seconds,
      (select coalesce(max(sort_order), extract(epoch from now()) * 1000)
         + 1000
       from public.listening_queue where room_code = v_req.room_code))
    on conflict do nothing;
    insert into public.jam_song_request_daily (day, approved)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set approved = public.jam_song_request_daily.approved + 1;
    perform public.bump_lifetime_stat('jam_song_requests_approved');
  else
    insert into public.jam_song_request_daily (day, rejected)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set rejected = public.jam_song_request_daily.rejected + 1;
    perform public.bump_lifetime_stat('jam_song_requests_rejected');
  end if;
  return jsonb_build_object(
    'status', case when p_approve then 'approved' else 'rejected' end);
end;
$$;
revoke all on function public.decide_jam_song_request(uuid, boolean)
  from public, anon;
grant execute on function public.decide_jam_song_request(uuid, boolean)
  to authenticated;

-- Requester cancels their own pending request.
create or replace function public.cancel_jam_song_request(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  update public.jam_song_requests
  set status = 'cancelled', decided_at = now(), decided_by = v_me
  where id = p_id and requested_by = v_me and status = 'pending'
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'cancelled');
end;
$$;
revoke all on function public.cancel_jam_song_request(uuid)
  from public, anon;
grant execute on function public.cancel_jam_song_request(uuid)
  to authenticated;

create or replace function public.admin_jam_song_request_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSongRequestsPendingNow', (select count(*)
      from public.jam_song_requests where status = 'pending'),
    'jamSongRequestRoomsNow', (select count(*)
      from public.listening_rooms
      where requests_approval and expires_at > now()),
    'jamSongRequests', public.lifetime_stat('jam_song_requests'),
    'jamSongRequestsToday', coalesce((select requested
      from public.jam_song_request_daily where day = ist_today), 0),
    'jamSongRequestsApproved',
      public.lifetime_stat('jam_song_requests_approved'),
    'jamSongRequestsApprovedToday', coalesce((select approved
      from public.jam_song_request_daily where day = ist_today), 0),
    'jamSongRequestsRejected',
      public.lifetime_stat('jam_song_requests_rejected'),
    'jamSongRequestsRejectedToday', coalesce((select rejected
      from public.jam_song_request_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_jam_song_request_stats()
  from public, anon;
grant execute on function public.admin_jam_song_request_stats()
  to authenticated;

-- Contest .ics download: count only, never the contest.
create or replace function public.record_coding_contest_calendar()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_contest_calendar_enabled',
                           'coding_contests_enabled')
               and value = 'false') then
    return;
  end if;
  insert into public.coding_contest_calendar_daily (day, downloads)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set downloads = public.coding_contest_calendar_daily.downloads + 1;
  perform public.bump_lifetime_stat('coding_contest_calendar_downloads');
end;
$$;
revoke all on function public.record_coding_contest_calendar()
  from public, anon;
grant execute on function public.record_coding_contest_calendar()
  to authenticated;

create or replace function public.admin_coding_contest_calendar_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestCalendarDownloads',
      public.lifetime_stat('coding_contest_calendar_downloads'),
    'contestCalendarDownloadsToday', coalesce((select downloads
      from public.coding_contest_calendar_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_coding_contest_calendar_stats()
  from public, anon;
grant execute on function public.admin_coding_contest_calendar_stats()
  to authenticated;

notify pgrst, 'reload schema';

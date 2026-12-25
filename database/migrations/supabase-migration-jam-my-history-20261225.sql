-- Jam listening history (v395): "Recently played by you".
-- The existing listening_history is per room (no user_id) and is
-- trimmed to the latest rows per room, so it cannot answer "what
-- did I queue/play across rooms". This adds a personal table:
-- rows are written by a trigger when you queue a song and by an
-- RPC when you play one now. Backfilled once from existing
-- track_queued events joined on @username. Own rows only (RLS);
-- no direct insert/update/delete grants. Lifetime counter is
-- seeded from the backfill and only ever bumped, never
-- decremented. Admin toggle default on; off hides the list and
-- stops new rows being recorded.

insert into public.site_settings (key, value) values
  ('jam_my_history_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_my_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  room_code text check (room_code is null or char_length(room_code) <= 32),
  action text not null check (action in ('queued', 'played')),
  provider text check (provider is null or provider in ('youtube')),
  video_id text check (video_id is null or char_length(video_id) <= 32),
  track_url text not null check (char_length(track_url) <= 500),
  track_title text check (track_title is null or char_length(track_title) <= 300),
  track_subtitle text check (track_subtitle is null or char_length(track_subtitle) <= 300),
  track_thumbnail text check (track_thumbnail is null or char_length(track_thumbnail) <= 1000),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  created_at timestamptz not null default now()
);
create index if not exists jam_my_history_user_idx
  on public.jam_my_history (user_id, created_at desc);

alter table public.jam_my_history enable row level security;
grant select on public.jam_my_history to authenticated;
drop policy if exists "Own Jam history only" on public.jam_my_history;
create policy "Own Jam history only" on public.jam_my_history
  for select to authenticated
  using (user_id = (select auth.uid()));

-- One row per IST day a history entry was recorded. No user ids.
create table if not exists public.jam_my_history_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.jam_my_history_daily enable row level security;
-- No policies: direct access denied; the functions below only.

create or replace function public.jam_my_history_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_my_history_enabled' and value = 'false');
$$;
revoke all on function public.jam_my_history_enabled() from public, anon;
grant execute on function public.jam_my_history_enabled() to authenticated;

-- Shared writer: trigger (queued) and RPC (played) both land here.
create or replace function public.record_jam_my_history_entry(
  p_user_id uuid, p_room_code text, p_action text, p_provider text,
  p_video_id text, p_track_url text, p_track_title text,
  p_track_subtitle text, p_track_thumbnail text, p_duration integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null or p_track_url is null
     or char_length(p_track_url) > 500
     or not public.jam_my_history_enabled() then
    return;
  end if;
  insert into public.jam_my_history
    (user_id, room_code, action, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds)
  values (p_user_id, left(p_room_code, 32), p_action,
    case when p_provider = 'youtube' then 'youtube' end,
    left(p_video_id, 32), p_track_url, left(p_track_title, 300),
    left(p_track_subtitle, 300), left(p_track_thumbnail, 1000),
    case when p_duration >= 0 then p_duration end);
  insert into public.jam_my_history_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.jam_my_history_daily.uses + 1;
  perform public.bump_lifetime_stat('jam_my_history_entries');
end;
$$;
revoke all on function public.record_jam_my_history_entry(
  uuid, text, text, text, text, text, text, text, text, integer)
  from public, anon, authenticated;

-- Queueing a song records it for whoever queued it.
create or replace function public.jam_my_history_on_queue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_jam_my_history_entry(
    new.added_by, new.room_code, 'queued', new.provider, new.video_id,
    new.track_url, new.track_title, new.track_subtitle,
    new.track_thumbnail, new.duration_seconds);
  return new;
end;
$$;
drop trigger if exists jam_my_history_on_queue on public.listening_queue;
create trigger jam_my_history_on_queue
  after insert on public.listening_queue
  for each row execute function public.jam_my_history_on_queue();

-- Playing a song now records it for the caller (room members only).
create or replace function public.record_jam_my_history_play(
  p_room_code text, p_video_id text, p_track_url text,
  p_track_title text, p_track_subtitle text, p_track_thumbnail text,
  p_duration integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if not public.jam_my_history_enabled() then
    raise exception 'Jam history is currently turned off';
  end if;
  perform public.record_jam_my_history_entry(
    (select auth.uid()), p_room_code, 'played', 'youtube', p_video_id,
    p_track_url, p_track_title, p_track_subtitle, p_track_thumbnail,
    p_duration);
end;
$$;
revoke all on function public.record_jam_my_history_play(
  text, text, text, text, text, text, integer) from public, anon;
grant execute on function public.record_jam_my_history_play(
  text, text, text, text, text, text, integer) to authenticated;

-- One-time backfill from existing queued events, matched on the
-- @username label stored with each event. Guarded so re-running
-- this migration never duplicates rows or re-seeds the counter.
do $$
declare
  backfilled bigint;
begin
  if exists (select 1 from public.jam_my_history) then
    return;
  end if;
  insert into public.jam_my_history
    (user_id, room_code, action, provider, video_id, track_url,
     track_title, created_at)
  select p.id, e.room_code, 'queued',
    case when e.provider = 'youtube' then 'youtube' end,
    left(e.video_id, 32), e.track_url, left(e.track_title, 300),
    e.created_at
  from public.listening_events e
  join public.user_profiles p
    on e.actor_name = '@' || p.username
  where e.event_type = 'track_queued'
    and e.track_url is not null
    and char_length(e.track_url) <= 500;
  get diagnostics backfilled = row_count;
  insert into public.lifetime_stat_counters (stat_key, total)
  values ('jam_my_history_entries', backfilled)
  on conflict (stat_key) do update
    set total = greatest(public.lifetime_stat_counters.total, excluded.total);
end;
$$;

create or replace function public.admin_jam_my_history_stats()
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
    'myHistoryTotal', public.lifetime_stat('jam_my_history_entries'),
    'myHistoryToday', coalesce(
      (select uses from public.jam_my_history_daily where day = ist_today), 0),
    'myHistoryPeople', (select count(distinct user_id) from public.jam_my_history)
  );
end;
$$;
revoke all on function public.admin_jam_my_history_stats() from public, anon;
grant execute on function public.admin_jam_my_history_stats() to authenticated;

revoke all on public.jam_my_history from public, anon;
revoke all on public.jam_my_history_daily from public, anon, authenticated;
revoke insert, update, delete on public.jam_my_history from authenticated;
grant select on public.jam_my_history to authenticated;

notify pgrst, 'reload schema';

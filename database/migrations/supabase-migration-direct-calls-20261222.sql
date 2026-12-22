-- Voice/video calls inside private Messages.
-- WebRTC media is peer-to-peer; Supabase only carries call state and
-- signaling (offer/answer on the call row, ICE candidates as signals).
-- Only the two conversation participants can see or touch a call.

insert into public.site_settings (key, value)
values ('private_message_calls_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.direct_calls (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  caller_id uuid not null references auth.users(id) on delete cascade,
  callee_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('voice', 'video')),
  status text not null default 'ringing'
    check (status in ('ringing', 'accepted', 'declined', 'cancelled', 'missed', 'ended', 'failed')),
  offer jsonb,
  answer jsonb,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  check (caller_id <> callee_id)
);

create index if not exists direct_calls_callee_status_idx
  on public.direct_calls (callee_id, status, created_at desc);
create index if not exists direct_calls_caller_status_idx
  on public.direct_calls (caller_id, status, created_at desc);
create index if not exists direct_calls_created_idx
  on public.direct_calls (created_at desc);

create table if not exists public.direct_call_signals (
  id bigint generated always as identity primary key,
  call_id uuid not null references public.direct_calls(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('candidate')),
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists direct_call_signals_call_idx
  on public.direct_call_signals (call_id, id);

alter table public.direct_calls enable row level security;
alter table public.direct_call_signals enable row level security;
alter table public.direct_calls replica identity full;
alter table public.direct_call_signals replica identity full;

-- A call may only start inside a real conversation between the two
-- people, while messaging + calls are enabled, and neither side may
-- already be ringing/in a call (one live call per person).
create or replace function public.prepare_direct_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.caller_id is distinct from auth.uid() then
    raise exception 'You can only start calls as yourself.';
  end if;
  if exists (select 1 from public.site_settings where key = 'private_messages_enabled' and value = 'false')
     or exists (select 1 from public.site_settings where key = 'private_message_calls_enabled' and value = 'false') then
    raise exception 'Calls are currently unavailable.';
  end if;
  if not exists (
    select 1 from public.direct_conversations c
    where c.id = new.conversation_id
      and ((c.user_one = new.caller_id and c.user_two = new.callee_id)
        or (c.user_one = new.callee_id and c.user_two = new.caller_id))
  ) then
    raise exception 'Calls need an existing conversation with that person.';
  end if;
  -- Stale ringing rows never block a fresh call.
  update public.direct_calls
     set status = 'missed', ended_at = now()
   where status = 'ringing'
     and created_at < now() - interval '2 minutes'
     and (caller_id in (new.caller_id, new.callee_id)
       or callee_id in (new.caller_id, new.callee_id));
  if exists (
    select 1 from public.direct_calls
    where status in ('ringing', 'accepted')
      and (caller_id in (new.caller_id, new.callee_id)
        or callee_id in (new.caller_id, new.callee_id))
  ) then
    raise exception 'One of you is already in a call.';
  end if;
  new.status := 'ringing';
  new.answer := null;
  new.answered_at := null;
  new.ended_at := null;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists direct_call_prepare on public.direct_calls;
create trigger direct_call_prepare
before insert on public.direct_calls
for each row execute function public.prepare_direct_call();

-- Immutable identity fields; only sane status transitions, with
-- server timestamps for answer/end.
create or replace function public.protect_direct_call_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.conversation_id is distinct from old.conversation_id
     or new.caller_id is distinct from old.caller_id
     or new.callee_id is distinct from old.callee_id
     or new.kind is distinct from old.kind
     or new.created_at is distinct from old.created_at
     or new.offer is distinct from old.offer then
    raise exception 'Call details cannot be changed.';
  end if;
  if old.status in ('declined', 'cancelled', 'missed', 'ended', 'failed') then
    raise exception 'This call has already finished.';
  end if;
  if new.status = 'accepted' then
    if old.status <> 'ringing' or auth.uid() is distinct from old.callee_id or new.answer is null then
      raise exception 'Only the person being called can answer.';
    end if;
    new.answered_at := now();
    new.ended_at := null;
  elsif new.status = 'declined' then
    if old.status <> 'ringing' or auth.uid() is distinct from old.callee_id then
      raise exception 'Only the person being called can decline.';
    end if;
    new.ended_at := now();
  elsif new.status in ('cancelled', 'missed') then
    if old.status <> 'ringing' then
      raise exception 'Only a ringing call can be cancelled.';
    end if;
    new.ended_at := now();
  elsif new.status in ('ended', 'failed') then
    new.ended_at := now();
  elsif new.status is distinct from old.status then
    raise exception 'Invalid call status change.';
  end if;
  if new.status = old.status and new.answer is distinct from old.answer then
    raise exception 'Call details cannot be changed.';
  end if;
  return new;
end;
$$;

drop trigger if exists direct_call_protect_update on public.direct_calls;
create trigger direct_call_protect_update
before update on public.direct_calls
for each row execute function public.protect_direct_call_update();

drop policy if exists "Call participants can view calls" on public.direct_calls;
create policy "Call participants can view calls" on public.direct_calls
  for select to authenticated
  using (auth.uid() in (caller_id, callee_id));

drop policy if exists "Users can start calls in their conversations" on public.direct_calls;
create policy "Users can start calls in their conversations" on public.direct_calls
  for insert to authenticated
  with check (caller_id = auth.uid());

drop policy if exists "Call participants can update calls" on public.direct_calls;
create policy "Call participants can update calls" on public.direct_calls
  for update to authenticated
  using (auth.uid() in (caller_id, callee_id))
  with check (auth.uid() in (caller_id, callee_id));

drop policy if exists "Call participants can view signals" on public.direct_call_signals;
create policy "Call participants can view signals" on public.direct_call_signals
  for select to authenticated
  using (exists (
    select 1 from public.direct_calls c
    where c.id = call_id and auth.uid() in (c.caller_id, c.callee_id)
  ));

drop policy if exists "Call participants can send signals" on public.direct_call_signals;
create policy "Call participants can send signals" on public.direct_call_signals
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.direct_calls c
      where c.id = call_id
        and auth.uid() in (c.caller_id, c.callee_id)
        and c.status in ('ringing', 'accepted')
    )
  );

grant select, insert, update on public.direct_calls to authenticated;
grant select, insert on public.direct_call_signals to authenticated;
grant usage, select on sequence public.direct_call_signals_id_seq to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_calls') then
    alter publication supabase_realtime add table public.direct_calls;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_call_signals') then
    alter publication supabase_realtime add table public.direct_call_signals;
  end if;
end $$;

-- Admin stats for the Private Messages panel.
create or replace function public.admin_direct_call_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.direct_calls),
    'today', (select count(*) from public.direct_calls
              where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'live', (select count(*) from public.direct_calls where status in ('ringing', 'accepted')),
    'voice', (select count(*) from public.direct_calls where kind = 'voice'),
    'video', (select count(*) from public.direct_calls where kind = 'video'),
    'answered', (select count(*) from public.direct_calls where answered_at is not null),
    'missedOrDeclined', (select count(*) from public.direct_calls where status in ('missed', 'declined', 'cancelled')),
    'avgSeconds', coalesce((select round(avg(extract(epoch from (ended_at - answered_at))))
                            from public.direct_calls
                            where answered_at is not null and ended_at is not null), 0)
  );
end;
$$;

revoke all on function public.admin_direct_call_stats() from public, anon;
grant execute on function public.admin_direct_call_stats() to authenticated;

-- Overview counts gain calls today / live.
create or replace function public.admin_site_counts()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'appDownloads', coalesce((select sum(downloads) from public.app_download_counts), 0),
    'androidDownloads', coalesce((select downloads from public.app_download_counts where platform = 'android'), 0),
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'messagesToday', (select count(*) from public.direct_messages
                       where deleted_at is null
                         and (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'callsToday', (select count(*) from public.direct_calls
                    where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'callsLive', (select count(*) from public.direct_calls where status in ('ringing', 'accepted')),
    'gamesPlaysToday', (select count(*) from public.game_events
                         where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end;
$$;

revoke all on function public.admin_site_counts() from public, anon;
grant execute on function public.admin_site_counts() to authenticated;

-- Daily tidy: stale ringing -> missed, signaling rows dropped after a day.
create or replace function public.cleanup_direct_calls()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.direct_calls
     set status = 'missed', ended_at = now()
   where status = 'ringing' and created_at < now() - interval '2 minutes';
  delete from public.direct_call_signals where created_at < now() - interval '1 day';
end;
$$;

revoke all on function public.cleanup_direct_calls() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'cleanup-direct-calls') then
      perform cron.unschedule('cleanup-direct-calls');
    end if;
    perform cron.schedule('cleanup-direct-calls', '23 3 * * *',
      'select public.cleanup_direct_calls();');
  end if;
end $$;

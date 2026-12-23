-- Jam queue song voting + drag reorder (v369).
-- Drag reorder reuses listening_queue.sort_order (open-queue policy
-- already lets any room member update it); this migration adds the
-- vote table, its member-only RLS, a lifetime counter that is never
-- deleted with the votes, Admin stats, and the two Admin toggles.

insert into public.site_settings (key, value) values
  ('jam_queue_voting_enabled', 'true'),
  ('jam_queue_drag_enabled', 'true')
on conflict (key) do nothing;

-- One vote per member per queued song. Votes cascade away with the
-- queue item / room / account; the lifetime total lives in
-- lifetime_stat_counters and is never decremented.
create table if not exists public.listening_queue_votes (
  queue_id uuid not null references public.listening_queue(id) on delete cascade,
  room_code text not null references public.listening_rooms(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (queue_id, user_id)
);
create index if not exists listening_queue_votes_room_idx
  on public.listening_queue_votes (room_code, queue_id);

alter table public.listening_queue_votes enable row level security;
grant select, insert, delete on public.listening_queue_votes to authenticated;

drop policy if exists "Room members see queue votes" on public.listening_queue_votes;
create policy "Room members see queue votes" on public.listening_queue_votes
  for select to authenticated using (public.is_listening_member(room_code));
drop policy if exists "Members vote for queued songs as themselves" on public.listening_queue_votes;
create policy "Members vote for queued songs as themselves" on public.listening_queue_votes
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_listening_member(room_code)
    and exists (select 1 from public.listening_queue q
                where q.id = queue_id and q.room_code = room_code)
    and not exists (select 1 from public.site_settings
                    where key = 'jam_queue_voting_enabled' and value = 'false')
  );
drop policy if exists "Members withdraw their own queue votes" on public.listening_queue_votes;
create policy "Members withdraw their own queue votes" on public.listening_queue_votes
  for delete to authenticated using (user_id = (select auth.uid()));

-- Lifetime total + event row (for today counts) on every new vote.
alter table public.listening_events drop constraint if exists listening_events_event_type_check;
alter table public.listening_events add constraint listening_events_event_type_check
  check (event_type in ('room_created', 'track_queued', 'track_played',
    'chat_message', 'listener_joined', 'skip_vote', 'host_transferred',
    'queue_vote'));

create or replace function public.record_queue_vote_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.listening_events (event_type, room_code)
  values ('queue_vote', new.room_code);
  perform public.bump_lifetime_stat('jam_queue_votes');
  return new;
end;
$$;
revoke all on function public.record_queue_vote_event() from public, anon, authenticated;

drop trigger if exists listening_queue_votes_event on public.listening_queue_votes;
create trigger listening_queue_votes_event
  after insert on public.listening_queue_votes
  for each row execute function public.record_queue_vote_event();

-- Admin stats: lifetime total never drops when votes cascade away.
create or replace function public.admin_jam_queue_vote_stats()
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
    'queueVotesTotal', public.lifetime_stat('jam_queue_votes'),
    'queueVotesToday', (select count(*) from public.listening_events
      where event_type = 'queue_vote'
        and (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'queueVotesNow', (select count(*) from public.listening_queue_votes),
    'roomsWithQueueVotesNow', (select count(distinct room_code)
      from public.listening_queue_votes)
  );
end;
$$;
revoke all on function public.admin_jam_queue_vote_stats() from public, anon;
grant execute on function public.admin_jam_queue_vote_stats() to authenticated;

-- Realtime so vote counts update for everyone in the room.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and tablename = 'listening_queue_votes') then
    alter publication supabase_realtime add table public.listening_queue_votes;
  end if;
end $$;

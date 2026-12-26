-- Scheduled messages (v461 BIG) + Jam queue shuffle (v461 SMALL).
-- Scheduled: write a message now, pick a future date/time, and it
-- is sent when that time comes while TheDayBoard is open on the
-- sender's device (the open site checks and asks the server to
-- send what is due; if the site is closed it sends next time it
-- is opened — no background sending is claimed). Rows are private
-- to the sender: own-row select policy, writes RPC-only, the
-- other person sees nothing until the message actually sends.
-- Admin off blocks new scheduling; already-scheduled messages
-- still send when due and can always be cancelled.
-- Shuffle: Shuffle reorders the whole queue (existing member
-- sort_order writes, now centralised + counted) and Shuffle next
-- picks one queued song at random to play next, ahead of votes,
-- through the Play next flag. Host and members alike. Only
-- counts are recorded, never titles, rooms or message text.

insert into public.site_settings (key, value) values
  ('private_message_scheduled_enabled', 'true'),
  ('jam_queue_shuffle_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.direct_message_scheduled (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null
    references public.direct_conversations(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 2000),
  send_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'cancelled', 'failed')),
  sent_message_id bigint
    references public.direct_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz
);
create index if not exists direct_message_scheduled_sender_idx
  on public.direct_message_scheduled (sender_id, status, send_at);
create index if not exists direct_message_scheduled_due_idx
  on public.direct_message_scheduled (send_at)
  where status = 'pending';

alter table public.direct_message_scheduled enable row level security;
revoke all on public.direct_message_scheduled from public, anon, authenticated;
grant select on public.direct_message_scheduled to authenticated;
drop policy if exists "Own scheduled messages only"
  on public.direct_message_scheduled;
create policy "Own scheduled messages only"
  on public.direct_message_scheduled for select to authenticated
  using (sender_id = (select auth.uid()));

-- One row per IST day of scheduled-message activity. No user ids,
-- no text, no conversation ids.
create table if not exists public.message_scheduled_daily (
  day date primary key,
  scheduled bigint not null default 0 check (scheduled >= 0),
  sent bigint not null default 0 check (sent >= 0),
  cancelled bigint not null default 0 check (cancelled >= 0)
);
alter table public.message_scheduled_daily enable row level security;
revoke all on public.message_scheduled_daily from public, anon, authenticated;
-- No policies: direct access denied; the RPCs below are the only route.

create table if not exists public.jam_queue_shuffle_daily (
  day date primary key,
  shuffles bigint not null default 0 check (shuffles >= 0),
  shuffle_nexts bigint not null default 0 check (shuffle_nexts >= 0)
);
alter table public.jam_queue_shuffle_daily enable row level security;
revoke all on public.jam_queue_shuffle_daily from public, anon, authenticated;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.schedule_direct_message(
  p_conversation_id uuid, p_body text, p_send_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.direct_message_scheduled;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_scheduled_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if p_conversation_id is null
     or char_length(trim(coalesce(p_body, ''))) not between 1 and 2000
     or p_send_at is null
     or p_send_at <= now()
     or p_send_at > now() + interval '365 days'
     or not public.can_access_conversation(p_conversation_id) then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.direct_message_scheduled
    (sender_id, conversation_id, body, send_at)
  values (v_me, p_conversation_id, trim(p_body), p_send_at)
  returning * into v_row;
  insert into public.message_scheduled_daily (day, scheduled)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set scheduled = public.message_scheduled_daily.scheduled + 1;
  perform public.bump_lifetime_stat('message_scheduled');
  return jsonb_build_object('status', 'scheduled',
    'id', v_row.id, 'conversationId', v_row.conversation_id,
    'body', v_row.body, 'sendAt', v_row.send_at);
end;
$$;
revoke all on function public.schedule_direct_message(uuid, text, timestamptz)
  from public, anon;
grant execute on function public.schedule_direct_message(uuid, text, timestamptz)
  to authenticated;

-- Own pending scheduled messages only, soonest first, all of them.
create or replace function public.my_scheduled_direct_messages()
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
  return jsonb_build_object('messages', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'conversationId', s.conversation_id,
             'body', s.body, 'sendAt', s.send_at)
           order by s.send_at, s.created_at)
    from public.direct_message_scheduled s
    where s.sender_id = v_me and s.status = 'pending'), '[]'::jsonb));
end;
$$;
revoke all on function public.my_scheduled_direct_messages()
  from public, anon;
grant execute on function public.my_scheduled_direct_messages()
  to authenticated;

-- Cancel works even when the Admin toggle is off.
create or replace function public.cancel_scheduled_direct_message(p_id uuid)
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
  update public.direct_message_scheduled
  set status = 'cancelled', cancelled_at = now()
  where id = p_id and sender_id = v_me and status = 'pending'
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.message_scheduled_daily (day, cancelled)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set cancelled = public.message_scheduled_daily.cancelled + 1;
  perform public.bump_lifetime_stat('message_scheduled_cancelled');
  return jsonb_build_object('status', 'cancelled', 'id', v_id);
end;
$$;
revoke all on function public.cancel_scheduled_direct_message(uuid)
  from public, anon;
grant execute on function public.cancel_scheduled_direct_message(uuid)
  to authenticated;

-- Called by the sender's open site: sends every own scheduled
-- message whose time has come. Rows are claimed with skip-locked
-- so two open tabs/devices cannot send the same message twice.
-- A message that can no longer be sent (left the chat, blocked,
-- peer inactive) is marked failed, never retried forever. While
-- private messages are off sitewide, due rows stay pending.
create or replace function public.send_due_scheduled_direct_messages()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.direct_message_scheduled;
  v_message_id bigint;
  v_sent jsonb := '[]'::jsonb;
  v_failed integer := 0;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'private_messages_enabled' and value = 'false') then
    return jsonb_build_object('sent', v_sent, 'failed', 0);
  end if;
  for v_row in
    select * from public.direct_message_scheduled
    where sender_id = v_me and status = 'pending' and send_at <= now()
    order by send_at, created_at
    for update skip locked
  loop
    begin
      if not public.can_access_conversation(v_row.conversation_id) then
        raise exception 'conversation no longer accessible';
      end if;
      insert into public.direct_messages (conversation_id, sender_id, body)
      values (v_row.conversation_id, v_me, v_row.body)
      returning id into v_message_id;
      update public.direct_message_scheduled
      set status = 'sent', sent_at = now(), sent_message_id = v_message_id
      where id = v_row.id;
      insert into public.message_scheduled_daily (day, sent)
      values ((now() at time zone 'Asia/Kolkata')::date, 1)
      on conflict (day) do update
        set sent = public.message_scheduled_daily.sent + 1;
      perform public.bump_lifetime_stat('message_scheduled_sent');
      v_sent := v_sent || jsonb_build_object(
        'messageId', v_message_id, 'conversationId', v_row.conversation_id);
    exception when others then
      update public.direct_message_scheduled
      set status = 'failed' where id = v_row.id;
      v_failed := v_failed + 1;
    end;
  end loop;
  return jsonb_build_object('sent', v_sent, 'failed', v_failed);
end;
$$;
revoke all on function public.send_due_scheduled_direct_messages()
  from public, anon;
grant execute on function public.send_due_scheduled_direct_messages()
  to authenticated;

create or replace function public.admin_message_scheduled_stats()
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
    'scheduledPendingNow', (select count(*)
      from public.direct_message_scheduled where status = 'pending'),
    'scheduledPeopleNow', (select count(distinct sender_id)
      from public.direct_message_scheduled where status = 'pending'),
    'scheduledTotal', public.lifetime_stat('message_scheduled'),
    'scheduledToday', coalesce((select scheduled
      from public.message_scheduled_daily where day = ist_today), 0),
    'scheduledSentTotal', public.lifetime_stat('message_scheduled_sent'),
    'scheduledSentToday', coalesce((select sent
      from public.message_scheduled_daily where day = ist_today), 0),
    'scheduledCancelledTotal',
      public.lifetime_stat('message_scheduled_cancelled')
  );
end;
$$;
revoke all on function public.admin_message_scheduled_stats()
  from public, anon;
grant execute on function public.admin_message_scheduled_stats()
  to authenticated;

-- Full-queue shuffle is done by the member's own sort_order
-- writes (existing queue access); this only records the count,
-- after the shuffle succeeded, and only while the toggle is on.
create or replace function public.record_jam_queue_shuffle()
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
             where key = 'jam_queue_shuffle_enabled' and value = 'false') then
    return;
  end if;
  insert into public.jam_queue_shuffle_daily (day, shuffles)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set shuffles = public.jam_queue_shuffle_daily.shuffles + 1;
  perform public.bump_lifetime_stat('jam_queue_shuffles');
end;
$$;
revoke all on function public.record_jam_queue_shuffle()
  from public, anon;
grant execute on function public.record_jam_queue_shuffle()
  to authenticated;

-- Shuffle next: one queued song picked at random plays next,
-- ahead of votes, via the Play next flag (so it needs Play next
-- on too). Any member, host included. Needs 2+ queued songs and
-- never re-picks the song already set to play next.
create or replace function public.shuffle_jam_queue_next(p_room_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_pick uuid;
  v_name text;
  v_count integer;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_queue_shuffle_enabled',
                           'jam_queue_play_next_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if p_room_code is null or not public.is_listening_member(p_room_code) then
    return jsonb_build_object('status', 'invalid');
  end if;
  select count(*) into v_count
  from public.listening_queue where room_code = p_room_code;
  if v_count < 2 then
    return jsonb_build_object('status', 'too_few');
  end if;
  select id into v_pick
  from public.listening_queue
  where room_code = p_room_code and play_next_at is null
  order by random()
  limit 1;
  if v_pick is null then
    return jsonb_build_object('status', 'too_few');
  end if;
  select '@' || username into v_name
  from public.user_profiles where id = v_me;
  update public.listening_queue
  set play_next_at = null, play_next_by = null, play_next_by_name = null
  where room_code = p_room_code and play_next_at is not null
    and id <> v_pick;
  update public.listening_queue
  set play_next_at = now(), play_next_by = v_me, play_next_by_name = v_name
  where id = v_pick;
  insert into public.jam_queue_shuffle_daily (day, shuffle_nexts)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set shuffle_nexts = public.jam_queue_shuffle_daily.shuffle_nexts + 1;
  perform public.bump_lifetime_stat('jam_queue_shuffle_nexts');
  return jsonb_build_object('status', 'picked', 'queueId', v_pick);
end;
$$;
revoke all on function public.shuffle_jam_queue_next(text)
  from public, anon;
grant execute on function public.shuffle_jam_queue_next(text)
  to authenticated;

create or replace function public.admin_jam_queue_shuffle_stats()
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
    'jamQueueShuffles', public.lifetime_stat('jam_queue_shuffles'),
    'jamQueueShufflesToday', coalesce((select shuffles
      from public.jam_queue_shuffle_daily where day = ist_today), 0),
    'jamQueueShuffleNexts', public.lifetime_stat('jam_queue_shuffle_nexts'),
    'jamQueueShuffleNextsToday', coalesce((select shuffle_nexts
      from public.jam_queue_shuffle_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_jam_queue_shuffle_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_shuffle_stats()
  to authenticated;

notify pgrst, 'reload schema';

-- Jam rooms in Messages + Coding compare (v400).
-- Jam in chat: a member of a direct/group conversation starts Jam
-- from the thread; the existing one-room-per-host Jam room is
-- created (or the host's live room is reused honestly) and a plain
-- message with the room link is posted in that chat, where it
-- renders a one-tap Join Jam link. Someone already present in a
-- different live room is told so instead of silently switching.
-- Coding compare: count only, no personal data.

insert into public.site_settings (key, value) values
  ('jam_in_chat_enabled', 'true'),
  ('coding_compare_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_chat_rooms (
  room_code text not null,
  conversation_id uuid not null
    references public.direct_conversations(id) on delete cascade,
  host_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (room_code, conversation_id)
);
alter table public.jam_chat_rooms enable row level security;
revoke all on public.jam_chat_rooms from public, anon, authenticated;

create table if not exists public.jam_chat_joins (
  room_code text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  primary key (room_code, user_id, day)
);
alter table public.jam_chat_joins enable row level security;
revoke all on public.jam_chat_joins from public, anon, authenticated;

create table if not exists public.jam_chat_daily (
  day date primary key,
  started bigint not null default 0 check (started >= 0),
  invites bigint not null default 0 check (invites >= 0),
  joins bigint not null default 0 check (joins >= 0)
);
alter table public.jam_chat_daily enable row level security;
revoke all on public.jam_chat_daily from public, anon, authenticated;

create table if not exists public.coding_compare_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.coding_compare_daily enable row level security;
revoke all on public.coding_compare_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_chat_started', 0),
  ('jam_chat_invites', 0),
  ('jam_chat_joins', 0),
  ('coding_compares', 0)
on conflict (stat_key) do nothing;

create or replace function public.jam_in_chat_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key in ('jam_in_chat_enabled', 'private_messages_enabled')
      and value = 'false');
$$;
revoke all on function public.jam_in_chat_enabled()
  from public, anon, authenticated;

-- Start (or re-post) Jam from a chat the caller belongs to.
-- Returns a status the client shows honestly:
--   created         new room + Join Jam message posted
--   already_hosting caller's live room reused + message posted again
--   already_posted  same room link already posted here moments ago
--   in_other_room   caller is present in a different live room
--   disabled / not_member
create or replace function public.start_jam_in_chat(
  p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := (select auth.uid());
  v_username text;
  v_existing public.listening_rooms%rowtype;
  v_room public.listening_rooms%rowtype;
  v_other_code text;
  v_message_id uuid;
  v_status text;
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if caller is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_in_chat_enabled() then
    return jsonb_build_object('status', 'disabled');
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    return jsonb_build_object('status', 'not_member');
  end if;
  select username into v_username from public.user_profiles
  where id = caller;
  if v_username is null then
    return jsonb_build_object('status', 'not_member');
  end if;

  -- One start at a time per chat+person, so a double tap cannot
  -- post the link twice.
  perform pg_advisory_xact_lock(
    hashtextextended(p_conversation_id::text || ':' || caller::text, 0));

  select * into v_existing from public.listening_rooms
  where host_id = caller and expires_at > now()
  order by created_at desc limit 1;

  if not found then
    -- Present in someone else's live room right now (fresh
    -- heartbeat; the handy bar keeps it fresh outside Jam too).
    select m.room_code into v_other_code
    from public.listening_members m
    join public.listening_rooms r on r.code = m.room_code
    where m.user_id = caller
      and r.host_id <> caller
      and r.expires_at > now()
      and m.last_seen_at > now() - interval '90 seconds'
    order by m.last_seen_at desc limit 1;
    if v_other_code is not null then
      return jsonb_build_object(
        'status', 'in_other_room', 'code', v_other_code);
    end if;
  end if;

  -- Existing create-or-return path: one active room per host.
  v_room := public.create_listening_room('@' || v_username);
  v_status := case when v_existing.code is not null
                     and v_existing.code = v_room.code
                   then 'already_hosting' else 'created' end;

  -- Same link posted in this chat in the last minute: say so
  -- instead of spamming the thread.
  if exists (select 1 from public.direct_messages m
             where m.conversation_id = p_conversation_id
               and m.sender_id = caller
               and m.deleted_at is null
               and m.created_at > now() - interval '60 seconds'
               and m.body like '%/listen?room=' || v_room.code || '%') then
    return jsonb_build_object(
      'status', 'already_posted', 'code', v_room.code);
  end if;

  insert into public.direct_messages (conversation_id, sender_id, body)
  values (p_conversation_id, caller,
    -- Mirrors MESSAGES.jamInChat.messageTemplate in scripts/config.js.
    'Jam room started by @' || v_username
      || ' — tap Join Jam to listen together: /listen?room='
      || v_room.code)
  returning id into v_message_id;

  insert into public.jam_chat_rooms
    (room_code, conversation_id, host_id)
  values (v_room.code, p_conversation_id, caller)
  on conflict (room_code, conversation_id) do update
    set host_id = excluded.host_id, created_at = now();

  insert into public.jam_chat_daily (day, started, invites)
  values (ist_today,
          case when v_status = 'created' then 1 else 0 end, 1)
  on conflict (day) do update set
    started = public.jam_chat_daily.started
      + case when v_status = 'created' then 1 else 0 end,
    invites = public.jam_chat_daily.invites + 1;
  if v_status = 'created' then
    perform public.bump_lifetime_stat('jam_chat_started');
  end if;
  perform public.bump_lifetime_stat('jam_chat_invites');

  return jsonb_build_object(
    'status', v_status, 'code', v_room.code,
    'messageId', v_message_id);
end;
$$;
revoke all on function public.start_jam_in_chat(uuid) from public, anon;
grant execute on function public.start_jam_in_chat(uuid)
  to authenticated;

-- Count a join that arrived from a chat link, once per person per
-- room per IST day. The caller must actually be in the live room.
create or replace function public.record_jam_chat_join(
  p_room_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_inserted integer;
begin
  if caller is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_in_chat_enabled() then
    return;
  end if;
  if not exists (select 1 from public.jam_chat_rooms
                 where room_code = p_room_code) then
    return;
  end if;
  if not exists (
    select 1 from public.listening_rooms r
    where r.code = p_room_code and r.expires_at > now()
      and (r.host_id = caller or exists (
        select 1 from public.listening_members m
        where m.room_code = r.code and m.user_id = caller
          and m.last_seen_at > now() - interval '3 minutes'))) then
    return;
  end if;
  insert into public.jam_chat_joins (room_code, user_id, day)
  values (p_room_code, caller, ist_today)
  on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return;
  end if;
  insert into public.jam_chat_daily (day, joins)
  values (ist_today, 1)
  on conflict (day) do update
    set joins = public.jam_chat_daily.joins + 1;
  perform public.bump_lifetime_stat('jam_chat_joins');
end;
$$;
revoke all on function public.record_jam_chat_join(text)
  from public, anon;
grant execute on function public.record_jam_chat_join(text)
  to authenticated;

create or replace function public.admin_jam_in_chat_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'jamChatStarted', public.lifetime_stat('jam_chat_started'),
    'jamChatStartedToday', coalesce((select started
      from public.jam_chat_daily where day = ist_today), 0),
    'jamChatInvites', public.lifetime_stat('jam_chat_invites'),
    'jamChatInvitesToday', coalesce((select invites
      from public.jam_chat_daily where day = ist_today), 0),
    'jamChatJoins', public.lifetime_stat('jam_chat_joins'),
    'jamChatJoinsToday', coalesce((select joins
      from public.jam_chat_daily where day = ist_today), 0),
    'jamChatActiveNow', (select count(distinct j.room_code)
      from public.jam_chat_rooms j
      join public.listening_rooms r on r.code = j.room_code
      where r.expires_at > now()),
    'jamChatConversations', (select count(distinct conversation_id)
      from public.jam_chat_rooms));
end; $$;
revoke all on function public.admin_jam_in_chat_stats()
  from public, anon;
grant execute on function public.admin_jam_in_chat_stats()
  to authenticated;

-- Coding compare: count only (the board itself is public).
create or replace function public.record_coding_compare()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'coding_compare_enabled'
               and value = 'false') then
    raise exception 'Coding compare is currently turned off';
  end if;
  insert into public.coding_compare_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.coding_compare_daily.uses + 1;
  perform public.bump_lifetime_stat('coding_compares');
end;
$$;
revoke all on function public.record_coding_compare() from public;
grant execute on function public.record_coding_compare()
  to anon, authenticated;

create or replace function public.admin_coding_compare_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'comparesTotal', public.lifetime_stat('coding_compares'),
    'comparesToday', coalesce((select uses
      from public.coding_compare_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_coding_compare_stats()
  from public, anon;
grant execute on function public.admin_coding_compare_stats()
  to authenticated;

notify pgrst, 'reload schema';

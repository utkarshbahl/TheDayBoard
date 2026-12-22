-- Group voice/video calls (up to 8 people) inside private Messages.
-- Media is a WebRTC mesh: every accepted participant connects directly
-- to every other accepted participant. Supabase carries only group
-- state and recipient-specific signaling. The existing one-to-one
-- direct_calls system is preserved; busy checks span both systems.

insert into public.site_settings (key, value)
values ('private_message_group_calls_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.group_calls (
  id uuid primary key default gen_random_uuid(),
  origin_conversation_id uuid references public.direct_conversations(id) on delete set null,
  host_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('voice', 'video')),
  status text not null default 'ringing'
    check (status in ('ringing', 'active', 'cancelled', 'ended', 'failed')),
  participant_peak integer not null default 1 check (participant_peak between 1 and 8),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);

create table if not exists public.group_call_participants (
  group_call_id uuid not null references public.group_calls(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  invited_by uuid not null references auth.users(id) on delete cascade,
  log_conversation_id uuid references public.direct_conversations(id) on delete set null,
  status text not null default 'ringing'
    check (status in ('ringing', 'accepted', 'declined', 'missed', 'left', 'failed')),
  created_at timestamptz not null default now(),
  joined_at timestamptz,
  left_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (group_call_id, user_id)
);

create table if not exists public.group_call_signals (
  id bigint generated always as identity primary key,
  group_call_id uuid not null references public.group_calls(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('offer', 'answer', 'candidate', 'feature')),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create index if not exists group_calls_host_created_idx
  on public.group_calls (host_id, created_at desc);
create index if not exists group_calls_status_created_idx
  on public.group_calls (status, created_at desc);
create index if not exists group_call_participants_user_status_idx
  on public.group_call_participants (user_id, status, updated_at desc);
create index if not exists group_call_participants_log_idx
  on public.group_call_participants (log_conversation_id, updated_at desc);
create index if not exists group_call_signals_recipient_idx
  on public.group_call_signals (recipient_id, id);
create index if not exists group_call_signals_group_idx
  on public.group_call_signals (group_call_id, id);

alter table public.group_calls enable row level security;
alter table public.group_call_participants enable row level security;
alter table public.group_call_signals enable row level security;
alter table public.group_calls replica identity full;
alter table public.group_call_participants replica identity full;
alter table public.group_call_signals replica identity full;

create or replace function public.is_group_call_participant(p_group_call_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_call_participants
    where group_call_id = p_group_call_id and user_id = p_user_id
  )
$$;
revoke all on function public.is_group_call_participant(uuid, uuid) from public, anon;
grant execute on function public.is_group_call_participant(uuid, uuid) to authenticated;

drop policy if exists "Group call participants can view group calls" on public.group_calls;
create policy "Group call participants can view group calls" on public.group_calls
  for select to authenticated
  using (public.is_group_call_participant(id, auth.uid()));

drop policy if exists "Group call participants can view participants" on public.group_call_participants;
create policy "Group call participants can view participants" on public.group_call_participants
  for select to authenticated
  using (public.is_group_call_participant(group_call_id, auth.uid()));

drop policy if exists "Group call signal parties can view signals" on public.group_call_signals;
create policy "Group call signal parties can view signals" on public.group_call_signals
  for select to authenticated
  using (auth.uid() in (sender_id, recipient_id));

drop policy if exists "Accepted group call participants can send signals" on public.group_call_signals;
create policy "Accepted group call participants can send signals" on public.group_call_signals
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1
      from public.group_calls g
      join public.group_call_participants sender
        on sender.group_call_id = g.id and sender.user_id = auth.uid() and sender.status = 'accepted'
      join public.group_call_participants recipient
        on recipient.group_call_id = g.id
        and recipient.user_id = public.group_call_signals.recipient_id
        and recipient.status in ('ringing', 'accepted')
      where g.id = public.group_call_signals.group_call_id
        and g.status in ('ringing', 'active')
    )
  );

grant select on public.group_calls to authenticated;
grant select on public.group_call_participants to authenticated;
grant select, insert on public.group_call_signals to authenticated;
grant usage, select on sequence public.group_call_signals_id_seq to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_calls') then
    alter publication supabase_realtime add table public.group_calls;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_call_participants') then
    alter publication supabase_realtime add table public.group_call_participants;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_call_signals') then
    alter publication supabase_realtime add table public.group_call_signals;
  end if;
end $$;

create or replace function public.group_calls_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.site_settings
    where (key = 'private_messages_enabled' and value = 'false')
       or (key = 'private_message_calls_enabled' and value = 'false')
       or (key = 'private_message_group_calls_enabled' and value = 'false')
  )
$$;
revoke all on function public.group_calls_enabled() from public, anon, authenticated;

create or replace function public.finalize_group_call(p_group_call_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  accepted_count integer;
  ringing_count integer;
  live_count integer;
  current_status text;
  current_started timestamptz;
begin
  select status, started_at into current_status, current_started
  from public.group_calls where id = p_group_call_id for update;
  if current_status is null or current_status in ('cancelled', 'ended', 'failed') then
    return;
  end if;
  select
    count(*) filter (where status = 'accepted'),
    count(*) filter (where status = 'ringing'),
    count(*) filter (where status in ('ringing', 'accepted'))
  into accepted_count, ringing_count, live_count
  from public.group_call_participants
  where group_call_id = p_group_call_id;

  update public.group_calls
  set participant_peak = greatest(participant_peak, live_count)
  where id = p_group_call_id;

  if current_started is null and (
       accepted_count = 0
       or exists (
         select 1 from public.group_call_participants
         join public.group_calls g on g.id = group_call_id
         where group_call_id = p_group_call_id
           and user_id = g.host_id
           and status in ('declined', 'missed', 'left', 'failed')
       )
     ) then
    update public.group_call_participants
    set status = 'missed', left_at = now(), updated_at = now()
    where group_call_id = p_group_call_id and status = 'ringing';
    update public.group_calls
    set status = 'cancelled', ended_at = now()
    where id = p_group_call_id;
  elsif accepted_count >= 2 then
    update public.group_calls
    set status = 'active', started_at = coalesce(started_at, now()), ended_at = null
    where id = p_group_call_id;
  elsif ringing_count > 0 then
    update public.group_calls set status = 'ringing', ended_at = null
    where id = p_group_call_id;
  else
    update public.group_calls
    set status = case when current_started is null then 'cancelled' else 'ended' end,
        ended_at = now()
    where id = p_group_call_id;
  end if;
end;
$$;
revoke all on function public.finalize_group_call(uuid) from public, anon, authenticated;

create or replace function public.cleanup_group_calls()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  stale_group uuid;
begin
  for stale_group in
    update public.group_call_participants p
    set status = 'missed', left_at = now(), updated_at = now()
    from public.group_calls g
    where g.id = p.group_call_id
      and g.status in ('ringing', 'active')
      and p.status = 'ringing'
      and p.updated_at < now() - interval '45 seconds'
    returning p.group_call_id
  loop
    perform public.finalize_group_call(stale_group);
  end loop;
  delete from public.group_call_signals where created_at < now() - interval '1 day';
end;
$$;
revoke all on function public.cleanup_group_calls() from public, anon;
grant execute on function public.cleanup_group_calls() to authenticated;

create or replace function public.call_user_is_busy(p_user_id uuid, p_except_group_call_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.direct_calls
    where status in ('ringing', 'accepted')
      and p_user_id in (caller_id, callee_id)
  ) or exists (
    select 1
    from public.group_call_participants p
    join public.group_calls g on g.id = p.group_call_id
    where p.user_id = p_user_id
      and p.status in ('ringing', 'accepted')
      and g.status in ('ringing', 'active')
      and (p_except_group_call_id is null or g.id <> p_except_group_call_id)
  )
$$;
revoke all on function public.call_user_is_busy(uuid, uuid) from public, anon, authenticated;

create or replace function public.group_call_log_conversation(
  p_user_id uuid,
  p_invited_by uuid,
  p_host_id uuid,
  p_origin_conversation_id uuid
)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.direct_conversations c
  where p_user_id in (c.user_one, c.user_two)
    and (
      c.id = p_origin_conversation_id
      or p_invited_by in (c.user_one, c.user_two)
      or p_host_id in (c.user_one, c.user_two)
    )
  order by case
    when c.id = p_origin_conversation_id then 0
    when p_invited_by in (c.user_one, c.user_two) then 1
    else 2
  end
  limit 1
$$;
revoke all on function public.group_call_log_conversation(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.create_group_call(
  p_kind text,
  p_origin_conversation_id uuid,
  p_invitee_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  invitees uuid[];
  invitee uuid;
  new_group public.group_calls%rowtype;
  invited uuid[] := '{}';
  skipped uuid[] := '{}';
  converting_peer uuid;
begin
  if caller is null then raise exception 'Sign in required.'; end if;
  if p_kind not in ('voice', 'video') then raise exception 'Invalid call type.'; end if;
  if not public.group_calls_enabled() then raise exception 'Group calls are currently unavailable.'; end if;
  select array_agg(distinct item) into invitees
  from unnest(coalesce(p_invitee_ids, '{}'::uuid[])) item
  where item is not null and item <> caller;
  if coalesce(array_length(invitees, 1), 0) < 1 then
    raise exception 'Choose at least one person to invite.';
  end if;
  if array_length(invitees, 1) > 7 then
    raise exception 'Group calls can have up to 8 people.';
  end if;
  if p_origin_conversation_id is not null and not exists (
    select 1 from public.direct_conversations
    where id = p_origin_conversation_id and caller in (user_one, user_two)
  ) then
    raise exception 'That conversation is not yours.';
  end if;
  if exists (
    select 1 from unnest(invitees) item
    where not exists (
      select 1 from public.user_profiles p where p.id = item and p.is_active = true
    )
  ) then
    raise exception 'One invited person is unavailable.';
  end if;

  perform public.cleanup_group_calls();
  update public.direct_calls
  set status = 'missed', ended_at = now()
  where status = 'ringing' and created_at < now() - interval '2 minutes'
    and (caller_id = caller or callee_id = caller);
  -- Converting an active one-to-one call: the existing peer is one of
  -- the invitees and auto-joins the group, so the host's direct-call
  -- busy state (and that peer's) must not block creation. Any other
  -- busy state still does.
  select case when d.caller_id = caller then d.callee_id else d.caller_id end
    into converting_peer
  from public.direct_calls d
  where d.status = 'accepted'
    and d.conversation_id = p_origin_conversation_id
    and caller in (d.caller_id, d.callee_id)
    and (case when d.caller_id = caller then d.callee_id else d.caller_id end) = any (invitees)
  limit 1;
  if converting_peer is null and public.call_user_is_busy(caller) then
    raise exception 'You are already in a call.';
  end if;
  if converting_peer is not null and exists (
    select 1 from public.group_call_participants p
    join public.group_calls g on g.id = p.group_call_id
    where p.user_id = caller and p.status in ('ringing', 'accepted')
      and g.status in ('ringing', 'active')
  ) then
    raise exception 'You are already in a call.';
  end if;

  insert into public.group_calls (origin_conversation_id, host_id, kind)
  values (p_origin_conversation_id, caller, p_kind)
  returning * into new_group;

  insert into public.group_call_participants (
    group_call_id, user_id, invited_by, log_conversation_id, status, joined_at
  ) values (
    new_group.id, caller, caller, p_origin_conversation_id, 'accepted', now()
  );

  foreach invitee in array invitees loop
    if invitee is distinct from converting_peer
       and public.call_user_is_busy(invitee, new_group.id) then
      skipped := array_append(skipped, invitee);
    else
      insert into public.group_call_participants (
        group_call_id, user_id, invited_by, log_conversation_id, status, joined_at
      ) values (
        new_group.id, invitee, caller,
        public.group_call_log_conversation(invitee, caller, caller, p_origin_conversation_id),
        case when invitee = converting_peer then 'accepted' else 'ringing' end,
        case when invitee = converting_peer then now() else null end
      );
      invited := array_append(invited, invitee);
    end if;
  end loop;

  if coalesce(array_length(invited, 1), 0) = 0 then
    raise exception 'Everyone invited is already in a call.';
  end if;
  update public.group_calls
  set participant_peak = 1 + array_length(invited, 1)
  where id = new_group.id;
  perform public.finalize_group_call(new_group.id);
  select * into new_group from public.group_calls where id = new_group.id;

  return jsonb_build_object(
    'group_call', to_jsonb(new_group),
    'invited_ids', to_jsonb(invited),
    'skipped_ids', to_jsonb(skipped)
  );
end;
$$;
revoke all on function public.create_group_call(text, uuid, uuid[]) from public, anon;
grant execute on function public.create_group_call(text, uuid, uuid[]) to authenticated;

create or replace function public.invite_group_call(
  p_group_call_id uuid,
  p_invitee_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  invitees uuid[];
  invitee uuid;
  group_row public.group_calls%rowtype;
  live_count integer;
  invited uuid[] := '{}';
  skipped uuid[] := '{}';
begin
  if caller is null then raise exception 'Sign in required.'; end if;
  if not public.group_calls_enabled() then raise exception 'Group calls are currently unavailable.'; end if;
  perform public.cleanup_group_calls();
  select * into group_row from public.group_calls
  where id = p_group_call_id for update;
  if group_row.id is null or group_row.status not in ('ringing', 'active') then
    raise exception 'That group call has finished.';
  end if;
  if not exists (
    select 1 from public.group_call_participants
    where group_call_id = p_group_call_id and user_id = caller and status = 'accepted'
  ) then
    raise exception 'Join the group call before inviting people.';
  end if;
  select array_agg(distinct item) into invitees
  from unnest(coalesce(p_invitee_ids, '{}'::uuid[])) item
  where item is not null and item <> caller;
  if coalesce(array_length(invitees, 1), 0) < 1 then
    raise exception 'Choose at least one person to invite.';
  end if;
  if exists (
    select 1 from unnest(invitees) item
    where not exists (
      select 1 from public.user_profiles p where p.id = item and p.is_active = true
    )
  ) then
    raise exception 'One invited person is unavailable.';
  end if;
  select count(*) into live_count from public.group_call_participants
  where group_call_id = p_group_call_id and status in ('ringing', 'accepted');

  foreach invitee in array invitees loop
    if live_count >= 8
       or exists (
         select 1 from public.group_call_participants
         where group_call_id = p_group_call_id and user_id = invitee
           and status in ('ringing', 'accepted')
       )
       or public.call_user_is_busy(invitee, p_group_call_id) then
      skipped := array_append(skipped, invitee);
    else
      insert into public.group_call_participants (
        group_call_id, user_id, invited_by, log_conversation_id, status,
        created_at, joined_at, left_at, updated_at
      ) values (
        p_group_call_id, invitee, caller,
        public.group_call_log_conversation(
          invitee, caller, group_row.host_id, group_row.origin_conversation_id),
        'ringing', now(), null, null, now()
      )
      on conflict (group_call_id, user_id) do update set
        invited_by = excluded.invited_by,
        log_conversation_id = excluded.log_conversation_id,
        status = 'ringing',
        created_at = now(),
        joined_at = null,
        left_at = null,
        updated_at = now();
      invited := array_append(invited, invitee);
      live_count := live_count + 1;
    end if;
  end loop;
  perform public.finalize_group_call(p_group_call_id);
  select * into group_row from public.group_calls where id = p_group_call_id;
  return jsonb_build_object(
    'group_call', to_jsonb(group_row),
    'invited_ids', to_jsonb(invited),
    'skipped_ids', to_jsonb(skipped)
  );
end;
$$;
revoke all on function public.invite_group_call(uuid, uuid[]) from public, anon;
grant execute on function public.invite_group_call(uuid, uuid[]) to authenticated;

create or replace function public.respond_group_call(
  p_group_call_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  participant public.group_call_participants%rowtype;
  group_row public.group_calls%rowtype;
  converting boolean := false;
begin
  if caller is null then raise exception 'Sign in required.'; end if;
  if p_status not in ('accepted', 'declined', 'missed', 'left', 'failed') then
    raise exception 'Invalid group call response.';
  end if;
  select * into group_row from public.group_calls
  where id = p_group_call_id for update;
  if group_row.id is null then raise exception 'That group call was not found.'; end if;
  select * into participant from public.group_call_participants
  where group_call_id = p_group_call_id and user_id = caller for update;
  if participant.user_id is null then raise exception 'You were not invited to that group call.'; end if;
  if participant.status in ('declined', 'missed', 'left', 'failed') then
    return jsonb_build_object('group_call', to_jsonb(group_row), 'participant', to_jsonb(participant));
  end if;
  if group_row.status in ('cancelled', 'ended', 'failed') then
    raise exception 'That group call has finished.';
  end if;
  if p_status = 'accepted' then
    if participant.status <> 'ringing' then
      return jsonb_build_object('group_call', to_jsonb(group_row), 'participant', to_jsonb(participant));
    end if;
    if not public.group_calls_enabled() then
      raise exception 'Group calls are currently unavailable.';
    end if;
    -- Converting a one-to-one call: the person already talking to the
    -- host may accept the group before the direct leg is ended.
    select exists (
      select 1 from public.direct_calls d
      where d.status = 'accepted'
        and d.conversation_id = group_row.origin_conversation_id
        and caller in (d.caller_id, d.callee_id)
        and group_row.host_id in (d.caller_id, d.callee_id)
    ) into converting;
    if not converting and public.call_user_is_busy(caller, p_group_call_id) then
      raise exception 'You are already in a call.';
    end if;
    update public.group_call_participants
    set status = 'accepted', joined_at = now(), left_at = null, updated_at = now()
    where group_call_id = p_group_call_id and user_id = caller
    returning * into participant;
  elsif p_status in ('declined', 'missed') then
    if participant.status <> 'ringing' then
      raise exception 'Only a ringing invite can be declined.';
    end if;
    update public.group_call_participants
    set status = p_status, left_at = now(), updated_at = now()
    where group_call_id = p_group_call_id and user_id = caller
    returning * into participant;
  else
    if participant.status <> 'accepted' then
      raise exception 'Only someone in the group call can leave it.';
    end if;
    update public.group_call_participants
    set status = p_status, left_at = now(), updated_at = now()
    where group_call_id = p_group_call_id and user_id = caller
    returning * into participant;
  end if;
  perform public.finalize_group_call(p_group_call_id);
  select * into group_row from public.group_calls where id = p_group_call_id;
  return jsonb_build_object('group_call', to_jsonb(group_row), 'participant', to_jsonb(participant));
end;
$$;
revoke all on function public.respond_group_call(uuid, text) from public, anon;
grant execute on function public.respond_group_call(uuid, text) to authenticated;

create or replace function public.group_call_participant_profiles(p_group_call_id uuid)
returns table (
  user_id uuid,
  username text,
  display_name text,
  avatar_url text,
  invited_by uuid,
  status text,
  joined_at timestamptz,
  left_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_group_call_participant(p_group_call_id, auth.uid()) then
    raise exception 'You were not invited to that group call.';
  end if;
  return query
    select p.user_id, profile.username::text,
      coalesce(nullif(trim(profile.display_name), ''), profile.username)::text,
      profile.avatar_url::text, p.invited_by, p.status,
      p.joined_at, p.left_at, p.updated_at
    from public.group_call_participants p
    left join public.user_profiles profile on profile.id = p.user_id
    where p.group_call_id = p_group_call_id
    order by p.created_at, p.user_id;
end;
$$;
revoke all on function public.group_call_participant_profiles(uuid) from public, anon;
grant execute on function public.group_call_participant_profiles(uuid) to authenticated;

-- One-to-one calls now respect group-call busy state too.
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
  perform public.cleanup_group_calls();
  update public.direct_calls
     set status = 'missed', ended_at = now()
   where status = 'ringing'
     and created_at < now() - interval '2 minutes'
     and (caller_id in (new.caller_id, new.callee_id)
       or callee_id in (new.caller_id, new.callee_id));
  if public.call_user_is_busy(new.caller_id)
     or public.call_user_is_busy(new.callee_id) then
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
  perform public.cleanup_group_calls();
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
                            where answered_at is not null and ended_at is not null), 0),
    'screenShares',
      (select count(distinct call_id) from public.direct_call_signals
       where kind = 'feature' and payload ->> 'feature' = 'screen_share')
      + (select count(distinct group_call_id) from public.group_call_signals
         where kind = 'feature' and payload ->> 'feature' = 'screen_share'),
    'callLogs',
      (select count(*) from public.direct_calls
       where status in ('declined', 'cancelled', 'missed', 'ended', 'failed'))
      + (select count(*) from public.group_call_participants p
         join public.group_calls g on g.id = p.group_call_id
         where p.status in ('declined', 'missed', 'left', 'failed')
            or g.status in ('cancelled', 'ended', 'failed')),
    'groupTotal', (select count(*) from public.group_calls),
    'groupToday', (select count(*) from public.group_calls
                   where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'groupLive', (select count(*) from public.group_calls where status in ('ringing', 'active')),
    'groupParticipants', (select coalesce(sum(participant_peak), 0) from public.group_calls),
    'groupAvgSeconds', coalesce((select round(avg(extract(epoch from (ended_at - started_at))))
                                 from public.group_calls
                                 where started_at is not null and ended_at is not null), 0),
    'groupMaxParticipants', coalesce((select max(participant_peak) from public.group_calls), 0)
  );
end;
$$;
revoke all on function public.admin_direct_call_stats() from public, anon;
grant execute on function public.admin_direct_call_stats() to authenticated;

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
  perform public.cleanup_group_calls();
  return jsonb_build_object(
    'appDownloads', coalesce((select sum(downloads) from public.app_download_counts), 0),
    'androidDownloads', coalesce((select downloads from public.app_download_counts where platform = 'android'), 0),
    'onlineNow', (select count(*) from public.user_presence
                  where last_seen_at > now() - interval '60 seconds'
                    and (is_online or offline_at > now() - interval '5 seconds')),
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'messagesToday', (select count(*) from public.direct_messages
                       where deleted_at is null
                         and (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'callsToday',
      (select count(*) from public.direct_calls
       where (created_at at time zone 'Asia/Kolkata')::date = ist_today)
      + (select count(*) from public.group_calls
         where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'callsLive',
      (select count(*) from public.direct_calls where status in ('ringing', 'accepted'))
      + (select count(*) from public.group_calls where status in ('ringing', 'active')),
    'gamesPlaysToday', (select count(*) from public.game_events
                         where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end;
$$;
revoke all on function public.admin_site_counts() from public, anon;
grant execute on function public.admin_site_counts() to authenticated;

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
  perform public.cleanup_group_calls();
end;
$$;
revoke all on function public.cleanup_direct_calls() from public, anon, authenticated;

notify pgrst, 'reload schema';

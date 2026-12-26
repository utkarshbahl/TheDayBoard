-- Messages disappearing timer (v434 BIG) + Exam planner sort by
-- date (v434 SMALL). The timer is per conversation (direct or
-- group) and shared by everyone in it: any member can set it, new
-- messages sent while it is on get an expiry stamped by a trigger,
-- and expired messages stop being readable by participants at once
-- (RLS) and are deleted by an hourly cleanup. Messages sent before
-- the timer was set are never given an expiry. Exam sort recording
-- is count-only; the chosen order is never stored.

insert into public.site_settings (key, value) values
  ('private_message_disappearing_enabled', 'true'),
  ('exam_planner_sort_enabled', 'true')
on conflict (key) do nothing;

alter table public.direct_conversations
  add column if not exists disappearing_seconds integer
  check (disappearing_seconds is null
         or disappearing_seconds in (3600, 86400, 604800));
alter table public.direct_messages
  add column if not exists expires_at timestamptz;
create index if not exists direct_messages_expires_idx
  on public.direct_messages (expires_at)
  where expires_at is not null;

create table if not exists public.message_disappearing_daily (
  day date primary key,
  changes bigint not null default 0 check (changes >= 0)
);
alter table public.message_disappearing_daily
  enable row level security;
revoke all on public.message_disappearing_daily
  from public, anon, authenticated;

create table if not exists public.exam_planner_sort_daily (
  day date primary key,
  sorts bigint not null default 0 check (sorts >= 0)
);
alter table public.exam_planner_sort_daily enable row level security;
revoke all on public.exam_planner_sort_daily
  from public, anon, authenticated;

-- Stamp expiry on insert from the conversation timer. A client can
-- never set its own expiry: whatever it sends is overwritten.
create or replace function public.stamp_message_expiry()
returns trigger language plpgsql security definer
set search_path = public as $$
declare v_seconds integer;
begin
  new.expires_at := null;
  if exists (select 1 from public.site_settings
             where key = 'private_message_disappearing_enabled'
               and value = 'false') then
    return new;
  end if;
  select disappearing_seconds into v_seconds
    from public.direct_conversations where id = new.conversation_id;
  if v_seconds is not null then
    new.expires_at := now() + make_interval(secs => v_seconds);
    perform public.bump_lifetime_stat('disappearing_messages_sent');
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_message_expiry()
  from public, anon, authenticated;
drop trigger if exists direct_messages_stamp_expiry
  on public.direct_messages;
create trigger direct_messages_stamp_expiry
  before insert on public.direct_messages
  for each row execute function public.stamp_message_expiry();

-- Expired messages are unreadable by participants immediately,
-- including thread, search, export, starred and pinned reads.
drop policy if exists "Conversation participants can read messages"
  on public.direct_messages;
create policy "Conversation participants can read messages"
  on public.direct_messages for select to authenticated
  using (public.can_access_conversation(conversation_id)
         and (expires_at is null or expires_at > now()));

create or replace function public.set_disappearing_timer(
  p_conversation_id uuid, p_seconds integer)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_current integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if p_seconds is not null
     and p_seconds not in (3600, 86400, 604800) then
    raise exception 'Choose off, 1 hour, 24 hours or 7 days';
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not found';
  end if;
  -- Turning the timer off always works, even when the feature is
  -- turned off in Admin; turning it on needs the feature on.
  if p_seconds is not null and exists (
       select 1 from public.site_settings
       where key = 'private_message_disappearing_enabled'
         and value = 'false') then
    raise exception 'Disappearing messages are turned off';
  end if;
  select disappearing_seconds into v_current
    from public.direct_conversations
   where id = p_conversation_id for update;
  if v_current is distinct from p_seconds then
    update public.direct_conversations
       set disappearing_seconds = p_seconds
     where id = p_conversation_id;
    insert into public.message_disappearing_daily (day, changes)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set changes = public.message_disappearing_daily.changes + 1;
    perform public.bump_lifetime_stat('disappearing_timer_changes');
  end if;
  return jsonb_build_object('seconds', p_seconds);
end;
$$;
revoke all on function public.set_disappearing_timer(uuid, integer)
  from public, anon;
grant execute on function public.set_disappearing_timer(uuid, integer)
  to authenticated;

create or replace function public.admin_disappearing_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'disappearingChatsNow', (select count(*)
      from public.direct_conversations
      where disappearing_seconds is not null),
    'disappearingTimerChanges',
      public.lifetime_stat('disappearing_timer_changes'),
    'disappearingTimerChangesToday', coalesce((select changes
      from public.message_disappearing_daily where day = ist_today), 0),
    'disappearingMessagesSent',
      public.lifetime_stat('disappearing_messages_sent'),
    'disappearingMessagesWaiting', (select count(*)
      from public.direct_messages where expires_at > now()));
end;
$$;
revoke all on function public.admin_disappearing_stats()
  from public, anon;
grant execute on function public.admin_disappearing_stats()
  to authenticated;

-- Hourly hard delete of expired messages (RLS already hides them).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cleanup-disappeared-messages', '7 * * * *',
      $cron$delete from public.direct_messages
             where expires_at is not null and expires_at <= now()$cron$);
  end if;
exception when others then
  raise notice 'Disappearing cleanup schedule skipped: %', sqlerrm;
end;
$$;

-- Exam planner sort: my_exam_planner also reports whether sorting
-- is on; recording is count-only and stores no order or subject.
create or replace function public.my_exam_planner()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'exam_planner_enabled' and value = 'false'),
    'sortEnabled', not exists (select 1 from public.site_settings
      where key = 'exam_planner_sort_enabled' and value = 'false'),
    'subjects', coalesce((select jsonb_agg(
        public.exam_planner_subject_json(s)
        order by s.exam_date, lower(s.subject))
      from public.exam_planner_subjects s where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_exam_planner() from public, anon;
grant execute on function public.my_exam_planner() to authenticated;

create or replace function public.record_exam_planner_sort()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('exam_planner_enabled',
                           'exam_planner_sort_enabled')
               and value = 'false') then
    return;
  end if;
  insert into public.exam_planner_sort_daily (day, sorts)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set sorts = public.exam_planner_sort_daily.sorts + 1;
  perform public.bump_lifetime_stat('exam_planner_sorts');
end;
$$;
revoke all on function public.record_exam_planner_sort()
  from public, anon;
grant execute on function public.record_exam_planner_sort()
  to authenticated;

create or replace function public.admin_exam_planner_sort_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'examPlannerSorts', public.lifetime_stat('exam_planner_sorts'),
    'examPlannerSortsToday', coalesce((select sorts
      from public.exam_planner_sort_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_exam_planner_sort_stats()
  from public, anon;
grant execute on function public.admin_exam_planner_sort_stats()
  to authenticated;

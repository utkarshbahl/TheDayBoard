-- People mutual study slot proposals (v523 BIG) + Academics
-- copy reading list (v523 SMALL). Proposals are private to
-- the pair: both must share their timetable (existing opt-in),
-- the server re-checks the proposed time is free for both,
-- blocked people never work, and only the other person's
-- @username and the slot come back -- never subjects, rooms
-- or class times. Admin sees counts only. Copying the reading
-- list is clipboard-only on the device; only counts of copies
-- and links copied are recorded, never titles or links.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('people_study_slots_enabled', 'true'),
  ('resources_reading_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_study_slots_proposed', 0),
  ('people_study_slots_accepted', 0),
  ('resources_reading_copies', 0),
  ('resources_reading_links_copied', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_study_slot_proposals (
  id uuid primary key default gen_random_uuid(),
  proposer_id uuid not null references auth.users (id)
    on delete cascade,
  recipient_id uuid not null references auth.users (id)
    on delete cascade,
  weekday integer not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined',
                      'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (proposer_id <> recipient_id),
  check (ends_at > starts_at)
);
alter table public.people_study_slot_proposals
  enable row level security;
revoke all on public.people_study_slot_proposals
  from public, anon, authenticated;

create or replace function public.people_study_slots_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_mutual_free_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'people_study_slots_enabled'
        and value = 'false');
$$;
revoke all on function public.people_study_slots_enabled()
  from public, anon, authenticated;

-- Own proposals (waiting either way + accepted), pair only.
create or replace function public.my_study_slots()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.people_study_slots_enabled(),
    'proposals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'username', p.username,
        'incoming', s.recipient_id = v_me,
        'weekday', s.weekday,
        'startsAt', to_char(s.starts_at, 'HH24:MI'),
        'endsAt', to_char(s.ends_at, 'HH24:MI'),
        'status', s.status)
        order by (s.status = 'accepted') desc,
                 s.weekday, s.starts_at, s.created_at)
        from public.people_study_slot_proposals s
        join public.user_profiles p
          on p.id = case when s.proposer_id = v_me
                         then s.recipient_id else s.proposer_id end
       where (s.proposer_id = v_me or s.recipient_id = v_me)
         and s.status in ('pending', 'accepted')
         and not exists (select 1 from public.user_blocks b
           where (b.blocker_id = v_me and b.blocked_id = p.id)
              or (b.blocker_id = p.id and b.blocked_id = v_me))),
      '[]'::jsonb));
end; $$;
revoke all on function public.my_study_slots() from public, anon;
grant execute on function public.my_study_slots()
  to authenticated;

-- Propose a slot inside the mutual-free window. Both must
-- share, and no class of either may overlap the slot.
create or replace function public.propose_study_slot(
  p_username text, p_weekday integer,
  p_starts_at time, p_ends_at time)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''));
  v_other uuid;
  v_username text;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_study_slots_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_weekday is null or p_weekday < 0 or p_weekday > 6
     or p_starts_at is null or p_ends_at is null
     or p_starts_at < time '08:00' or p_ends_at > time '18:00'
     or extract(epoch from (p_ends_at - p_starts_at)) / 60
        not between 30 and 240 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  select p.id, p.username into v_other, v_username
    from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
     and p.id <> v_me
   limit 1;
  if v_other is null or exists (select 1 from public.user_blocks b
      where (b.blocker_id = v_me and b.blocked_id = v_other)
         or (b.blocker_id = v_other and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false, 'found', false);
  end if;
  if not coalesce((select s.shared
        from public.people_timetable_sharing s
       where s.user_id = v_me), false)
     or not coalesce((select s.shared
        from public.people_timetable_sharing s
       where s.user_id = v_other), false) then
    return jsonb_build_object('ok', false, 'sharing', false,
      'username', v_username);
  end if;
  if exists (select 1 from public.personal_timetable_classes c
      where c.user_id in (v_me, v_other)
        and c.weekday = p_weekday
        and c.starts_at < p_ends_at
        and coalesce(c.ends_at,
              c.starts_at + interval '60 minutes') > p_starts_at) then
    return jsonb_build_object('ok', false, 'reason', 'not_free');
  end if;
  if exists (select 1 from public.people_study_slot_proposals s
      where s.status in ('pending', 'accepted')
        and s.weekday = p_weekday
        and s.starts_at = p_starts_at and s.ends_at = p_ends_at
        and ((s.proposer_id = v_me and s.recipient_id = v_other)
          or (s.proposer_id = v_other and s.recipient_id = v_me))) then
    return jsonb_build_object('ok', false, 'reason', 'exists');
  end if;
  insert into public.people_study_slot_proposals
    (proposer_id, recipient_id, weekday, starts_at, ends_at)
  values (v_me, v_other, p_weekday, p_starts_at, p_ends_at)
  returning id into v_id;
  perform public.bump_lifetime_stat('people_study_slots_proposed');
  perform public.bump_daily_stat('people_study_slots_proposed');
  return jsonb_build_object('ok', true, 'id', v_id,
    'username', v_username);
end; $$;
revoke all on function
  public.propose_study_slot(text, integer, time, time)
  from public, anon;
grant execute on function
  public.propose_study_slot(text, integer, time, time)
  to authenticated;

-- Recipient accepts/declines a waiting proposal; proposer
-- cancels a waiting one; either cancels an accepted slot.
-- Accepting needs the feature on and both still sharing;
-- declining/cancelling always works.
create or replace function public.respond_study_slot(
  p_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.people_study_slot_proposals;
  v_other uuid;
  v_new text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_action not in ('accept', 'decline', 'cancel') then
    raise exception 'Unknown action';
  end if;
  select * into v_row from public.people_study_slot_proposals
   where id = p_id
     and (proposer_id = v_me or recipient_id = v_me)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'found', false);
  end if;
  v_other := case when v_row.proposer_id = v_me
                  then v_row.recipient_id else v_row.proposer_id end;
  if p_action = 'accept' then
    if v_row.status <> 'pending' or v_row.recipient_id <> v_me
       or not public.people_study_slots_enabled()
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me and b.blocked_id = v_other)
               or (b.blocker_id = v_other
                   and b.blocked_id = v_me))
       or not coalesce((select s.shared
              from public.people_timetable_sharing s
             where s.user_id = v_me), false)
       or not coalesce((select s.shared
              from public.people_timetable_sharing s
             where s.user_id = v_other), false) then
      return jsonb_build_object('ok', false);
    end if;
    v_new := 'accepted';
  elsif p_action = 'decline' then
    if v_row.status <> 'pending' or v_row.recipient_id <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    v_new := 'declined';
  else
    if v_row.status not in ('pending', 'accepted')
       or (v_row.status = 'pending'
           and v_row.proposer_id <> v_me) then
      return jsonb_build_object('ok', false);
    end if;
    v_new := 'cancelled';
  end if;
  update public.people_study_slot_proposals
     set status = v_new, updated_at = now()
   where id = p_id;
  if v_new = 'accepted' then
    perform public.bump_lifetime_stat('people_study_slots_accepted');
    perform public.bump_daily_stat('people_study_slots_accepted');
  end if;
  return jsonb_build_object('ok', true, 'status', v_new);
end; $$;
revoke all on function public.respond_study_slot(uuid, text)
  from public, anon;
grant execute on function public.respond_study_slot(uuid, text)
  to authenticated;

create or replace function public.admin_people_study_slots_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleStudySlotsPendingNow', (select count(*)
      from public.people_study_slot_proposals
      where status = 'pending'),
    'peopleStudySlotsAcceptedNow', (select count(*)
      from public.people_study_slot_proposals
      where status = 'accepted'),
    'peopleStudySlotsProposed',
      public.lifetime_stat('people_study_slots_proposed'),
    'peopleStudySlotsProposedToday',
      public.daily_stat('people_study_slots_proposed'),
    'peopleStudySlotsAccepted',
      public.lifetime_stat('people_study_slots_accepted'));
end; $$;
revoke all on function public.admin_people_study_slots_stats()
  from public, anon;
grant execute on function public.admin_people_study_slots_stats()
  to authenticated;

-- Resources: also report whether copying the reading list
-- is on (needs Resources and the reading list on).
create or replace function public.my_resource_links()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'resources_enabled' and value = 'false'),
    'searchEnabled', not exists (select 1 from public.site_settings
      where key = 'resources_search_enabled' and value = 'false'),
    'readingEnabled', not exists (select 1 from public.site_settings
      where key = 'resources_reading_enabled' and value = 'false'),
    'readingCopyEnabled', not exists (
      select 1 from public.site_settings
       where key in ('resources_enabled',
                     'resources_reading_enabled',
                     'resources_reading_copy_enabled')
         and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.resource_link_json(c)
        order by c.subject, c.title)
      from public.academics_resource_links c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_resource_links() from public, anon;
grant execute on function public.my_resource_links()
  to authenticated;

-- Count-only: reading list copied, clamped to own saved links.
create or replace function public.record_resources_reading_copy(
  p_count integer)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_links integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
              where key in ('resources_enabled',
                            'resources_reading_enabled',
                            'resources_reading_copy_enabled')
                and value = 'false') then
    return;
  end if;
  select count(*) into v_links
    from public.academics_resource_links where user_id = v_me;
  if v_links = 0 then return; end if;
  perform public.bump_lifetime_stat('resources_reading_copies');
  perform public.bump_daily_stat('resources_reading_copies');
  perform public.bump_lifetime_stat(
    'resources_reading_links_copied',
    least(greatest(coalesce(p_count, 0), 0), v_links));
end; $$;
revoke all on function public.record_resources_reading_copy(integer)
  from public, anon;
grant execute on function
  public.record_resources_reading_copy(integer) to authenticated;

create or replace function
  public.admin_resources_reading_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'resourcesReadingCopies',
      public.lifetime_stat('resources_reading_copies'),
    'resourcesReadingCopiesToday',
      public.daily_stat('resources_reading_copies'),
    'resourcesReadingLinksCopied',
      public.lifetime_stat('resources_reading_links_copied'));
end; $$;
revoke all on function public.admin_resources_reading_copy_stats()
  from public, anon;
grant execute on function public.admin_resources_reading_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

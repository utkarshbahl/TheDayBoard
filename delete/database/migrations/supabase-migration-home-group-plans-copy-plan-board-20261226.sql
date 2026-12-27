-- Home group plans overview (v561 BIG) + Messages copy
-- plan board (v561 SMALL). One Home panel listing the
-- signed-in person's own/member upcoming group plans
-- across sections (hangouts, meal/wash/trip/date plans,
-- club crews, prep circles, search parties, listening /
-- revision / practice / play clubs, savings clubs and
-- group-chat plan boards), each part following its own
-- feature toggle, member/participant-only, no public
-- counts. Copying a plan board is clipboard-only; the
-- server records counts from the real board after a
-- participant check, never the text. Lifetime counters
-- only grow. Labels mirror HOME.groupPlans and
-- MESSAGES.groupPlanBoard.copy.

insert into public.site_settings (key, value) values
  ('home_group_plans_enabled', 'true'),
  ('private_message_group_plan_board_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('home_group_plans_views', 0),
  ('home_group_plans_rows', 0),
  ('message_group_plan_board_copies', 0),
  ('message_group_plan_board_copy_members', 0),
  ('message_group_plan_board_copy_items', 0),
  ('message_group_plan_board_copy_notes', 0)
on conflict (stat_key) do nothing;

create or replace function public.home_group_plans_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'home_group_plans_enabled' and value = 'false');
$$;
revoke all on function public.home_group_plans_enabled()
  from public, anon, authenticated;

-- Own/member upcoming group plans only: every branch
-- checks membership (or group-chat participation) and
-- that section's own toggle, open/upcoming only.
create or replace function public.my_home_group_plans(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_plans jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_group_plans_enabled() then
    return jsonb_build_object('enabled', false,
      'plans', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'kind', p.kind, 'title', p.title,
      'subtitle', p.subtitle, 'date', p.plan_date,
      'time', p.plan_time)
      order by p.sort_date nulls last, p.plan_time nulls last,
        p.sort_created), '[]'::jsonb)
    into v_plans
    from (
    select 'hangout' as kind, coalesce(t.title, '') as title,
      coalesce(t.place, '') as subtitle, to_char(t.hangout_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.hangout_time, 'HH24:MI') as plan_time, t.hangout_date as sort_date,
      t.created_at as sort_created
      from public.people_hangouts t
     where public.people_hangout_enabled() and t.closed_at is null and (t.hangout_date is null or t.hangout_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.people_hangout_members m where m.hangout_id = t.id and m.user_id = v_me))
    union all
    select 'meal' as kind, coalesce(t.meal, '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.mess_group_meal_plans t
     where public.mess_group_meal_plan_enabled() and t.cancelled_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.mess_group_meal_members m where m.plan_id = t.id and m.user_id = v_me))
    union all
    select 'wash' as kind, coalesce('', '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.plan_time, 'HH24:MI') as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.laundry_group_wash_plans t
     where public.laundry_group_wash_enabled() and t.cancelled_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.laundry_group_wash_members m where m.plan_id = t.id and m.user_id = v_me))
    union all
    select 'trip' as kind, coalesce(t.route, '') as title,
      coalesce(t.meeting_stop, '') as subtitle, to_char(t.trip_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.trip_time, 'HH24:MI') as plan_time, t.trip_date as sort_date,
      t.created_at as sort_created
      from public.bus_group_trips t
     where public.bus_group_trip_board_enabled() and t.cancelled_at is null and (t.trip_date is null or t.trip_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.bus_group_trip_members m where m.trip_id = t.id and m.user_id = v_me))
    union all
    select 'datePlan' as kind, coalesce(t.title, '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.dates_group_plans t
     where public.dates_group_plan_enabled() and t.closed_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.dates_group_plan_members m where m.plan_id = t.id and m.user_id = v_me))
    union all
    select 'crew' as kind, coalesce(t.title, '') as title,
      coalesce(t.place, '') as subtitle, to_char(t.event_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.event_time, 'HH24:MI') as plan_time, t.event_date as sort_date,
      t.created_at as sort_created
      from public.club_event_crews t
     where public.clubs_event_crew_enabled() and t.cancelled_at is null and (t.event_date is null or t.event_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.club_event_crew_members m where m.crew_id = t.id and m.user_id = v_me))
    union all
    select 'prep' as kind, coalesce(t.company, '') as title,
      coalesce(t.topic, '') as subtitle, to_char(t.target_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.target_date as sort_date,
      t.created_at as sort_created
      from public.placement_prep_circles t
     where public.placements_prep_circle_enabled() and t.closed_at is null and (t.target_date is null or t.target_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.placement_prep_circle_members m where m.circle_id = t.id and m.user_id = v_me))
    union all
    select 'search' as kind, coalesce(t.item, '') as title,
      coalesce(t.last_seen, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.lost_found_search_parties t
     where public.lost_found_search_party_enabled() and t.closed_at is null and t.found_at is null
       and (t.created_by = v_me or exists (select 1 from public.lost_found_search_party_members m where m.party_id = t.id and m.user_id = v_me))
    union all
    select 'listening' as kind, coalesce(t.name, '') as title,
      coalesce('', '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.jam_listening_clubs t
     where public.jam_listening_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.jam_listening_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'revision' as kind, coalesce(t.name, '') as title,
      coalesce(t.subject, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.revision_clubs t
     where public.revision_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.revision_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'practice' as kind, coalesce(t.name, '') as title,
      coalesce(t.topic, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.coding_practice_clubs t
     where public.coding_practice_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.coding_practice_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'play' as kind, coalesce(t.name, '') as title,
      coalesce(t.focus, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.games_play_clubs t
     where public.games_play_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.games_play_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'savings' as kind, coalesce(t.name, '') as title,
      coalesce('', '') as subtitle, to_char(t.target_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.target_date as sort_date,
      t.created_at as sort_created
      from public.split_savings_clubs t
     where public.split_savings_club_enabled() and t.closed_at is null and (t.target_date is null or t.target_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.split_savings_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'planBoard' as kind, t.title as title,
      t.place as subtitle,
      to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.message_group_plan_boards t
     where public.message_group_plan_board_enabled()
       and t.closed_at is null and t.plan_date >= v_today
       and public.is_group_plan_participant(t.conversation_id, v_me)
    ) p;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('home_group_plans_views');
    perform public.bump_daily_stat('home_group_plans_views');
    perform public.bump_lifetime_stat('home_group_plans_rows',
      jsonb_array_length(v_plans));
    perform public.bump_daily_stat('home_group_plans_rows',
      now(), jsonb_array_length(v_plans));
  end if;
  return jsonb_build_object('enabled', true, 'plans', v_plans);
end;
$$;
revoke all on function public.my_home_group_plans(boolean)
  from public, anon;
grant execute on function public.my_home_group_plans(boolean)
  to authenticated;

create or replace function public.admin_home_group_plans_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlansViews',
      public.lifetime_stat('home_group_plans_views'),
    'groupPlansViewsToday',
      public.daily_stat('home_group_plans_views'),
    'groupPlansRows',
      public.lifetime_stat('home_group_plans_rows'),
    'groupPlansRowsToday',
      public.daily_stat('home_group_plans_rows'),
    'groupPlansNow', (select count(*) from public.people_hangouts t where t.closed_at is null and (t.hangout_date is null or t.hangout_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.mess_group_meal_plans t where t.cancelled_at is null and (t.plan_date is null or t.plan_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.laundry_group_wash_plans t where t.cancelled_at is null and (t.plan_date is null or t.plan_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.bus_group_trips t where t.cancelled_at is null and (t.trip_date is null or t.trip_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.dates_group_plans t where t.closed_at is null and (t.plan_date is null or t.plan_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.club_event_crews t where t.cancelled_at is null and (t.event_date is null or t.event_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.placement_prep_circles t where t.closed_at is null and (t.target_date is null or t.target_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.lost_found_search_parties t where t.closed_at is null and t.found_at is null) + (select count(*) from public.jam_listening_clubs t where t.closed_at is null) + (select count(*) from public.revision_clubs t where t.closed_at is null) + (select count(*) from public.coding_practice_clubs t where t.closed_at is null) + (select count(*) from public.games_play_clubs t where t.closed_at is null) + (select count(*) from public.split_savings_clubs t where t.closed_at is null and (t.target_date is null or t.target_date >= (now() at time zone 'Asia/Kolkata')::date)) + (select count(*) from public.message_group_plan_boards t where t.closed_at is null and t.plan_date >= (now() at time zone 'Asia/Kolkata')::date),
    'groupPlanPeopleNow', (select count(distinct user_id) from (
      select user_id from public.people_hangout_members union all select user_id from public.mess_group_meal_members union all select user_id from public.laundry_group_wash_members union all select user_id from public.bus_group_trip_members union all select user_id from public.dates_group_plan_members union all select user_id from public.club_event_crew_members union all select user_id from public.placement_prep_circle_members union all select user_id from public.lost_found_search_party_members union all select user_id from public.jam_listening_club_members union all select user_id from public.revision_club_members union all select user_id from public.coding_practice_club_members union all select user_id from public.games_play_club_members union all select user_id from public.split_savings_club_members union all select m.user_id from public.message_group_plan_boards t join public.conversation_members m on m.conversation_id=t.conversation_id) people));
end;
$$;
revoke all on function public.admin_home_group_plans_stats()
  from public, anon;
grant execute on function public.admin_home_group_plans_stats()
  to authenticated;

-- Copy plan board: participant-checked, count-only,
-- members / checklist items / notes from the real board.
-- Needs the plan board on.
create or replace function
  public.message_group_plan_board_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.message_group_plan_board_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'private_message_group_plan_board_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.message_group_plan_board_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_message_group_plan_board_copy(p_board uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_conversation uuid;
  v_members integer;
  v_items integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.conversation_id into v_conversation
    from public.message_group_plan_boards t where t.id = p_board;
  if not public.message_group_plan_board_copy_enabled()
     or v_conversation is null
     or not public.is_group_plan_participant(v_conversation, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.conversation_members m
   where m.conversation_id = v_conversation;
  select count(*) into v_items
    from public.message_group_plan_board_items s
   where s.board_id = p_board;
  select count(*) into v_notes
    from public.message_group_plan_board_notes n
   where n.board_id = p_board;
  perform public.bump_lifetime_stat(
    'message_group_plan_board_copies');
  perform public.bump_daily_stat(
    'message_group_plan_board_copies');
  perform public.bump_lifetime_stat(
    'message_group_plan_board_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'message_group_plan_board_copy_items', v_items);
  perform public.bump_lifetime_stat(
    'message_group_plan_board_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'items', v_items, 'notes', v_notes);
end;
$$;
revoke all on function
  public.record_message_group_plan_board_copy(uuid)
  from public, anon;
grant execute on function
  public.record_message_group_plan_board_copy(uuid)
  to authenticated;

create or replace function
  public.admin_message_group_plan_board_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlanBoardCopies', public.lifetime_stat(
      'message_group_plan_board_copies'),
    'groupPlanBoardCopiesToday', public.daily_stat(
      'message_group_plan_board_copies'),
    'groupPlanBoardCopyMembers', public.lifetime_stat(
      'message_group_plan_board_copy_members'),
    'groupPlanBoardCopyItems', public.lifetime_stat(
      'message_group_plan_board_copy_items'),
    'groupPlanBoardCopyNotes', public.lifetime_stat(
      'message_group_plan_board_copy_notes'));
end;
$$;
revoke all on function
  public.admin_message_group_plan_board_copy_stats()
  from public, anon;
grant execute on function
  public.admin_message_group_plan_board_copy_stats()
  to authenticated;

-- Same plan board read as v560, plus whether copying is
-- on so the button stays honest if Admin toggles it.
create or replace function public.my_message_group_plan_board(
  p_conversation_id uuid, p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_board public.message_group_plan_boards%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'board', null);
  end if;
  if not public.is_group_plan_participant(
      p_conversation_id, v_me) then
    raise exception 'Conversation not available';
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'message_group_plan_board_views');
    perform public.bump_daily_stat(
      'message_group_plan_board_views');
  end if;
  select * into v_board from public.message_group_plan_boards t
   where t.conversation_id = p_conversation_id;
  if not found then
    return jsonb_build_object('enabled', true,
      'copyEnabled',
        public.message_group_plan_board_copy_enabled(),
      'board', null);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled',
      public.message_group_plan_board_copy_enabled(),
    'board', jsonb_build_object(
      'id', v_board.id, 'title', v_board.title,
      'date', to_char(v_board.plan_date, 'YYYY-MM-DD'),
      'place', v_board.place,
      'createdAt', v_board.created_at,
      'isCreator', v_board.created_by = v_me,
      'status', case when v_board.closed_at is not null
        then 'closed' else 'open' end,
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'username', p.username,
          'isMe', m.user_id = v_me,
          'isCreator', m.user_id = v_board.created_by)
          order by m.joined_at)
        from public.conversation_members m
        left join public.user_profiles p on p.id = m.user_id
        where m.conversation_id = p_conversation_id),
        '[]'::jsonb),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'username', p.username,
          'isMe', s.user_id = v_me,
          'body', s.body,
          'done', s.done_at is not null,
          'createdAt', s.created_at)
          order by s.created_at)
        from public.message_group_plan_board_items s
        left join public.user_profiles p on p.id = s.user_id
        where s.board_id = v_board.id), '[]'::jsonb),
      'notes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', n.id, 'username', p.username,
          'isMe', n.user_id = v_me,
          'body', n.body,
          'createdAt', n.created_at) order by n.created_at)
        from public.message_group_plan_board_notes n
        left join public.user_profiles p on p.id = n.user_id
        where n.board_id = v_board.id), '[]'::jsonb)));
end;
$$;
revoke all on function
  public.my_message_group_plan_board(uuid, boolean)
  from public, anon;
grant execute on function
  public.my_message_group_plan_board(uuid, boolean)
  to authenticated;


notify pgrst, 'reload schema';

-- Messages thread info panel (v526 BIG) + copy thread info
-- summary (v526 SMALL). Thread info reuses existing data only
-- for one conversation, returned to a participant only
-- (can_access_conversation): members by @username with group
-- roles, shared media count, pinned messages, Jam rooms
-- started from this chat, call history for this thread and
-- the caller's own mute/archive/pin state. No public counts;
-- only counts of panel views, members shown and summary
-- copies are recorded, never which chat or any content.
-- Copying the summary is clipboard-only on the device.
-- Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('private_message_thread_info_enabled', 'true'),
  ('private_message_thread_info_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_thread_info_views', 0),
  ('message_thread_info_members_shown', 0),
  ('message_thread_info_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.message_thread_info(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_kind text;
  v_group_name text;
  v_description text;
  v_created_at timestamptz;
  v_members jsonb;
  v_result jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_thread_info_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not available';
  end if;
  select c.kind, c.group_name, c.group_description, c.created_at
    into v_kind, v_group_name, v_description, v_created_at
  from public.direct_conversations c
  where c.id = p_conversation_id;
  if v_kind is null then
    raise exception 'Conversation not available';
  end if;
  if v_kind = 'group' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', m.user_id,
             'username', p.username,
             'role', m.role,
             'isMe', m.user_id = v_me,
             'joinedAt', m.joined_at)
             order by (m.role = 'creator') desc,
                      (m.role = 'admin') desc, p.username), '[]'::jsonb)
      into v_members
    from public.conversation_members m
    join public.user_profiles p on p.id = m.user_id
    where m.conversation_id = p_conversation_id;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', person.id,
             'username', p.username,
             'role', 'member',
             'isMe', person.id = v_me,
             'joinedAt', v_created_at)
             order by (person.id = v_me) desc, p.username), '[]'::jsonb)
      into v_members
    from public.direct_conversations c
    cross join lateral (values (c.user_one), (c.user_two))
      as person(id)
    join public.user_profiles p on p.id = person.id
    where c.id = p_conversation_id;
  end if;
  perform public.bump_lifetime_stat('message_thread_info_views');
  perform public.bump_daily_stat('message_thread_info_views');
  perform public.bump_lifetime_stat(
    'message_thread_info_members_shown',
    jsonb_array_length(v_members));
  select jsonb_build_object(
    'enabled', true,
    'kind', v_kind,
    'groupName', coalesce(v_group_name, ''),
    'description', coalesce(v_description, ''),
    'createdAt', v_created_at,
    'members', v_members,
    'mediaCount', (
      select count(distinct attachment_path) from (
        select a.attachment_path
        from public.direct_message_attachments a
        join public.direct_messages mm on mm.id = a.message_id
        where mm.conversation_id = p_conversation_id
          and mm.deleted_at is null
          and (mm.expires_at is null or mm.expires_at > now())
        union all
        select mm.attachment_path from public.direct_messages mm
        where mm.conversation_id = p_conversation_id
          and mm.deleted_at is null
          and (mm.expires_at is null or mm.expires_at > now())
          and nullif(trim(coalesce(mm.attachment_path, '')), '')
              is not null
      ) shared),
    'pinned', coalesce((
      select jsonb_agg(jsonb_build_object(
               'messageId', pin.message_id,
               'senderUsername', sp.username,
               'body', left(coalesce(mm.body, ''), 160),
               'createdAt', mm.created_at)
               order by pin.created_at)
      from public.direct_message_pins pin
      join public.direct_messages mm on mm.id = pin.message_id
      left join public.user_profiles sp on sp.id = mm.sender_id
      where pin.conversation_id = p_conversation_id
        and mm.deleted_at is null
        and (mm.expires_at is null or mm.expires_at > now())),
      '[]'::jsonb),
    'jamRooms', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', jr.room_code,
               'hostUsername', hp.username,
               'createdAt', jr.created_at,
               'live', exists (select 1
                               from public.listening_rooms lr
                               where lr.code = jr.room_code
                                 and lr.expires_at > now()))
               order by jr.created_at desc)
      from public.jam_chat_rooms jr
      left join public.user_profiles hp on hp.id = jr.host_id
      where jr.conversation_id = p_conversation_id),
      '[]'::jsonb),
    'calls', coalesce((
      select jsonb_agg(call_row order by call_at desc)
      from (
        select jsonb_build_object(
                 'kind', dc.kind,
                 'status', dc.status,
                 'group', false,
                 'callerUsername', cp.username,
                 'createdAt', dc.created_at,
                 'answeredAt', dc.answered_at,
                 'endedAt', dc.ended_at,
                 'participantPeak', 2) as call_row,
               coalesce(dc.ended_at, dc.created_at) as call_at
        from public.direct_calls dc
        left join public.user_profiles cp on cp.id = dc.caller_id
        where dc.conversation_id = p_conversation_id
          and dc.status in ('declined', 'cancelled', 'missed',
                            'ended', 'failed')
        union all
        select jsonb_build_object(
                 'kind', gc.kind,
                 'status', gc.status,
                 'group', true,
                 'callerUsername', hp.username,
                 'createdAt', gc.created_at,
                 'answeredAt', gc.started_at,
                 'endedAt', gc.ended_at,
                 'participantPeak', gc.participant_peak),
               coalesce(gc.ended_at, gc.created_at)
        from public.group_calls gc
        left join public.user_profiles hp on hp.id = gc.host_id
        where gc.origin_conversation_id = p_conversation_id
          and gc.status in ('cancelled', 'ended', 'failed')
          and exists (select 1
                      from public.group_call_participants gp
                      where gp.group_call_id = gc.id
                        and gp.user_id = v_me)
      ) thread_calls),
      '[]'::jsonb),
    'myState', coalesce((
      select jsonb_build_object(
               'muted', pref.is_muted
                 and (pref.muted_until is null
                      or pref.muted_until > now()),
               'mutedUntil', pref.muted_until,
               'archived', pref.is_archived,
               'pinnedChat', pref.is_pinned)
      from public.direct_conversation_preferences pref
      where pref.conversation_id = p_conversation_id
        and pref.user_id = v_me),
      jsonb_build_object('muted', false, 'mutedUntil', null,
                         'archived', false, 'pinnedChat', false)))
  into v_result;
  return v_result;
end;
$$;
revoke all on function public.message_thread_info(uuid)
  from public, anon;
grant execute on function public.message_thread_info(uuid)
  to authenticated;

create or replace function public.admin_message_thread_info_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageThreadInfoViews',
      public.lifetime_stat('message_thread_info_views'),
    'messageThreadInfoViewsToday',
      public.daily_stat('message_thread_info_views'),
    'messageThreadInfoMembersShown',
      public.lifetime_stat('message_thread_info_members_shown'));
end;
$$;
revoke all on function public.admin_message_thread_info_stats()
  from public, anon;
grant execute on function public.admin_message_thread_info_stats()
  to authenticated;

-- Count-only: the summary text never leaves the device.
create or replace function public.record_message_thread_info_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_messages_enabled',
                           'private_message_thread_info_enabled',
                           'private_message_thread_info_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('message_thread_info_copies');
  perform public.bump_daily_stat('message_thread_info_copies');
end;
$$;
revoke all on function public.record_message_thread_info_copy()
  from public, anon;
grant execute on function public.record_message_thread_info_copy()
  to authenticated;

create or replace function public.admin_message_thread_info_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageThreadInfoCopies',
      public.lifetime_stat('message_thread_info_copies'),
    'messageThreadInfoCopiesToday',
      public.daily_stat('message_thread_info_copies'));
end;
$$;
revoke all on function public.admin_message_thread_info_copy_stats()
  from public, anon;
grant execute on function public.admin_message_thread_info_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

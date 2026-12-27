-- Messages chat activity summary (v497 BIG) + Coding copy
-- contest prep plan (v497 SMALL). The activity summary returns
-- aggregates for one conversation to a participant only
-- (can_access_conversation), deleted/expired messages left
-- out; only a count of views is recorded, never which chat
-- or any message. Copying the prep plan is clipboard-only on
-- the device; only a count of real copies is recorded, never
-- contests or topics. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('private_message_chat_activity_enabled', 'true'),
  ('coding_contest_prep_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_chat_activity_views', 0),
  ('coding_contest_prep_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_message_chat_activity(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_result jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_chat_activity_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not available';
  end if;
  perform public.bump_lifetime_stat('message_chat_activity_views');
  perform public.bump_daily_stat('message_chat_activity_views');
  select jsonb_build_object(
    'enabled', true,
    'total', count(*),
    'mine', count(*) filter (where m.sender_id = v_me),
    'others', count(*) filter (where m.sender_id <> v_me),
    'today', count(*) filter (where
      (m.created_at at time zone 'Asia/Kolkata')::date
        = (now() at time zone 'Asia/Kolkata')::date),
    'recent', count(*) filter (where
      m.created_at >= now() - interval '7 days'),
    'senders', count(distinct m.sender_id),
    'activeDays', count(distinct
      (m.created_at at time zone 'Asia/Kolkata')::date),
    'firstAt', min(m.created_at),
    'lastAt', max(m.created_at),
    'media', (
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
    'reactions', (
      select count(*) from public.direct_message_reactions r
      join public.direct_messages mm on mm.id = r.message_id
      where mm.conversation_id = p_conversation_id
        and mm.deleted_at is null
        and (mm.expires_at is null or mm.expires_at > now())),
    'busiestDay', (
      select (mm.created_at at time zone 'Asia/Kolkata')::date
      from public.direct_messages mm
      where mm.conversation_id = p_conversation_id
        and mm.deleted_at is null
        and (mm.expires_at is null or mm.expires_at > now())
      group by 1 order by count(*) desc, 1 desc limit 1),
    'busiestCount', coalesce((
      select count(*) from public.direct_messages mm
      where mm.conversation_id = p_conversation_id
        and mm.deleted_at is null
        and (mm.expires_at is null or mm.expires_at > now())
      group by (mm.created_at at time zone 'Asia/Kolkata')::date
      order by count(*) desc limit 1), 0))
  into v_result
  from public.direct_messages m
  where m.conversation_id = p_conversation_id
    and m.deleted_at is null
    and (m.expires_at is null or m.expires_at > now());
  return v_result;
end;
$$;
revoke all on function public.my_message_chat_activity(uuid)
  from public, anon;
grant execute on function public.my_message_chat_activity(uuid)
  to authenticated;

create or replace function public.admin_message_chat_activity_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageChatActivityViews',
      public.lifetime_stat('message_chat_activity_views'),
    'messageChatActivityViewsToday',
      public.daily_stat('message_chat_activity_views'));
end;
$$;
revoke all on function public.admin_message_chat_activity_stats()
  from public, anon;
grant execute on function public.admin_message_chat_activity_stats()
  to authenticated;

-- Count-only: contests and topics never leave the device.
create or replace function public.record_coding_contest_prep_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_contests_enabled',
                           'coding_contest_prep_plan_enabled',
                           'coding_contest_prep_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('coding_contest_prep_copies');
  perform public.bump_daily_stat('coding_contest_prep_copies');
end;
$$;
revoke all on function public.record_coding_contest_prep_copy()
  from public, anon;
grant execute on function public.record_coding_contest_prep_copy()
  to authenticated;

create or replace function public.admin_coding_contest_prep_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestPrepCopies',
      public.lifetime_stat('coding_contest_prep_copies'),
    'contestPrepCopiesToday',
      public.daily_stat('coding_contest_prep_copies'));
end;
$$;
revoke all on function public.admin_coding_contest_prep_copy_stats()
  from public, anon;
grant execute on function public.admin_coding_contest_prep_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

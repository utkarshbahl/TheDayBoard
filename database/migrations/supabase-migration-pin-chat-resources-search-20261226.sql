-- Messages pin chat (v458 BIG) + Resources search (v458 SMALL).
-- Pinning a chat is an own-only conversation preference: pinned
-- chats sort first in your own list, the other person never sees
-- it, and there is no limit. Resources search runs on the device
-- over your own saved links; only a count of settled searches is
-- recorded, never the text. Lifetime counters only ever grow;
-- no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('private_message_pin_chat_enabled', 'true'),
  ('resources_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_pin_chats', 0),
  ('resources_searches', 0)
on conflict (stat_key) do nothing;

alter table public.direct_conversation_preferences
  add column if not exists is_pinned boolean not null default false;

-- Guard: existing archive/mute/wallpaper rules kept, plus pinning
-- a chat needs its setting; unpinning always works.
create or replace function public.guard_direct_conversation_preferences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_archived and (tg_op = 'INSERT' or new.is_archived is distinct from old.is_archived)
     and exists (select 1 from public.site_settings where key='private_message_archive_enabled' and value='false') then
    raise exception 'Conversation archiving is currently disabled.';
  end if;
  if new.is_muted and (tg_op = 'INSERT' or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_enabled' and value='false') then
    raise exception 'Conversation muting is currently disabled.';
  end if;
  if new.is_muted and new.muted_until is not null
     and (tg_op = 'INSERT' or new.muted_until is distinct from old.muted_until
          or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_durations_enabled' and value='false') then
    raise exception 'Mute durations are currently disabled.';
  end if;
  if new.chat_wallpaper is not null
     and (tg_op = 'INSERT' or new.chat_wallpaper is distinct from old.chat_wallpaper)
     and exists (select 1 from public.site_settings where key='private_message_chat_wallpaper_enabled' and value='false') then
    raise exception 'Chat wallpaper is currently disabled.';
  end if;
  if new.is_pinned and (tg_op = 'INSERT' or new.is_pinned is distinct from old.is_pinned)
     and exists (select 1 from public.site_settings where key='private_message_pin_chat_enabled' and value='false') then
    raise exception 'Pinning chats is currently disabled.';
  end if;
  return new;
end;
$$;

-- Count-only: a chat was pinned, never which chat.
create or replace function public.record_message_pin_chat()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_pin_chat_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('message_pin_chats');
  perform public.bump_daily_stat('message_pin_chats');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_message_pin_chat()
  from public, anon;
grant execute on function public.record_message_pin_chat()
  to authenticated;

create or replace function public.admin_message_pin_chat_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'pinChatsNow', (select count(*)
      from public.direct_conversation_preferences where is_pinned),
    'pinChatPeople', (select count(distinct user_id)
      from public.direct_conversation_preferences where is_pinned),
    'pinChatsTotal', public.lifetime_stat('message_pin_chats'),
    'pinChatsToday', public.daily_stat('message_pin_chats'));
end;
$$;
revoke all on function public.admin_message_pin_chat_stats()
  from public, anon;
grant execute on function public.admin_message_pin_chat_stats()
  to authenticated;

-- Resources: report whether search is on alongside the links.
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

-- Count-only: a settled search happened, never the text.
create or replace function public.record_resources_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'resources_search_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('resources_searches');
  perform public.bump_daily_stat('resources_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_resources_search()
  from public, anon;
grant execute on function public.record_resources_search()
  to authenticated;

create or replace function public.admin_resources_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'resourcesSearches', public.lifetime_stat('resources_searches'),
    'resourcesSearchesToday', public.daily_stat('resources_searches'));
end;
$$;
revoke all on function public.admin_resources_search_stats()
  from public, anon;
grant execute on function public.admin_resources_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

-- Coding DSA topic tracker (v459 BIG) + Pinned chat search
-- (v459 SMALL). Topic progress is own-only plain text; nobody
-- else can see it and no counts are public. Pinned search runs
-- on the device over your own pinned chats; only a count of
-- settled uses is recorded, never the text. Lifetime counters
-- only ever grow; no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('coding_topics_enabled', 'true'),
  ('private_message_pin_chat_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_topics_marked_done', 0),
  ('message_pin_chat_searches', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_topic_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  topic text not null check (char_length(topic) between 1 and 60),
  status text not null default 'not_started'
    check (status in ('not_started', 'learning', 'done')),
  updated_at timestamptz not null default now(),
  primary key (user_id, topic)
);
alter table public.coding_topic_progress enable row level security;
-- No direct policies: own-only access goes through the RPCs below.

create or replace function public.my_coding_topics()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'coding_topics_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'topic', c.topic, 'status', c.status) order by c.topic)
      from public.coding_topic_progress c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_topics() from public, anon;
grant execute on function public.my_coding_topics() to authenticated;

-- Set one own topic. Off blocks changes except resetting to
-- Not started. Marking Done from another status is counted once.
create or replace function public.set_coding_topic(
  p_topic text, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_topic text := btrim(coalesce(p_topic, ''));
  v_old text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_topic = '' or char_length(v_topic) > 60
     or p_status not in ('not_started', 'learning', 'done') then
    return jsonb_build_object('ok', false);
  end if;
  if p_status <> 'not_started' and exists (
       select 1 from public.site_settings
       where key = 'coding_topics_enabled' and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_old from public.coding_topic_progress
    where user_id = v_me and topic = v_topic;
  insert into public.coding_topic_progress (user_id, topic, status)
  values (v_me, v_topic, p_status)
  on conflict (user_id, topic) do update
    set status = excluded.status, updated_at = now();
  if p_status = 'done' and coalesce(v_old, '') <> 'done' then
    perform public.bump_lifetime_stat('coding_topics_marked_done');
    perform public.bump_daily_stat('coding_topics_marked_done');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.set_coding_topic(text, text)
  from public, anon;
grant execute on function public.set_coding_topic(text, text)
  to authenticated;

create or replace function public.admin_coding_topics_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'topicPeople', (select count(distinct user_id)
      from public.coding_topic_progress
      where status <> 'not_started'),
    'topicsDoneNow', (select count(*)
      from public.coding_topic_progress where status = 'done'),
    'topicsMarkedDone',
      public.lifetime_stat('coding_topics_marked_done'),
    'topicsMarkedDoneToday',
      public.daily_stat('coding_topics_marked_done'));
end;
$$;
revoke all on function public.admin_coding_topics_stats()
  from public, anon;
grant execute on function public.admin_coding_topics_stats()
  to authenticated;

-- Count-only: a settled pinned-only search happened, never text.
create or replace function public.record_message_pin_chat_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_pin_chat_search_enabled',
                           'private_message_pin_chat_enabled')
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('message_pin_chat_searches');
  perform public.bump_daily_stat('message_pin_chat_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_message_pin_chat_search()
  from public, anon;
grant execute on function public.record_message_pin_chat_search()
  to authenticated;

create or replace function public.admin_message_pin_chat_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'pinChatSearches',
      public.lifetime_stat('message_pin_chat_searches'),
    'pinChatSearchesToday',
      public.daily_stat('message_pin_chat_searches'));
end;
$$;
revoke all on function public.admin_message_pin_chat_search_stats()
  from public, anon;
grant execute on function public.admin_message_pin_chat_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

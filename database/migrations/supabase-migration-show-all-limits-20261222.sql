-- No display caps: lists show everything, fetched in pages.
-- Admin message list: paginated (client Load more), grouped
-- who-to-who per conversation, no 200 cap and no 7-day window.
drop function if exists public.admin_list_direct_messages();
create function public.admin_list_direct_messages(p_limit integer default 500, p_offset integer default 0)
returns table (id bigint, conversation_id uuid, sender_name text, recipient_name text, body text, created_at timestamptz, total_count bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
  select m.id, m.conversation_id,
    coalesce('@' || sender.username, '@unknown')::text,
    coalesce('@' || recipient.username, '@unknown')::text,
    m.body, m.created_at,
    count(*) over () as total_count
  from public.direct_messages m
  join public.direct_conversations c on c.id = m.conversation_id
  left join public.user_profiles sender on sender.id = m.sender_id
  left join public.user_profiles recipient
    on recipient.id = case when c.user_one = m.sender_id then c.user_two else c.user_one end
  order by m.created_at desc, m.id desc
  limit greatest(1, coalesce(p_limit, 500))
  offset greatest(0, coalesce(p_offset, 0));
end;
$$;
revoke all on function public.admin_list_direct_messages(integer, integer) from public, anon;
grant execute on function public.admin_list_direct_messages(integer, integer) to authenticated;

-- Official thread: paginated, client fetches every page.
drop function if exists public.admin_official_messages(uuid);
create function public.admin_official_messages(p_conversation_id uuid, p_limit integer default 500, p_offset integer default 0)
returns table (
  id bigint, sender_id uuid, username text, is_official boolean,
  body text, created_at timestamptz, deleted_at timestamptz
)
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not exists (select 1 from public.direct_conversations c
                 where c.id = p_conversation_id and official in (c.user_one, c.user_two)) then
    raise exception 'Official conversation not found.';
  end if;
  return query
    select m.id, m.sender_id, p.username::text, m.sender_id = official,
      m.body, m.created_at, m.deleted_at
    from public.direct_messages m
    left join public.user_profiles p on p.id = m.sender_id
    where m.conversation_id = p_conversation_id
    order by m.created_at asc, m.id asc
    limit greatest(1, coalesce(p_limit, 500))
    offset greatest(0, coalesce(p_offset, 0));
end;
$$;
revoke all on function public.admin_official_messages(uuid, integer, integer) from public, anon;
grant execute on function public.admin_official_messages(uuid, integer, integer) to authenticated;

-- Jam stats: all top tracks/hosts, not top 5.
CREATE OR REPLACE FUNCTION public.admin_jam_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  select jsonb_build_object(
    'active_rooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'total_rooms', (select count(*) from public.listening_events where event_type = 'room_created'),
    'rooms_today', (select count(*) from public.listening_events
      where event_type = 'room_created' and created_at >= date_trunc('day', now())),
    'listeners_now', (select count(*) from public.listening_members
      where last_seen_at > now() - interval '35 seconds'),
    'listeners_peak', coalesce((select max(value) from public.listening_events
      where event_type = 'listener_joined'), 0),
    'total_joins', (select count(*) from public.listening_events where event_type = 'listener_joined'),
    'tracks_queued', (select count(*) from public.listening_events where event_type = 'track_queued'),
    'tracks_played', (select count(*) from public.listening_events where event_type = 'track_played'),
    'queued_now', (select count(*) from public.listening_queue),
    'chat_messages', (select count(*) from public.listening_events where event_type = 'chat_message'),
    'skip_votes', (select count(*) from public.listening_events where event_type = 'skip_vote'),
    'host_transfers', (select count(*) from public.listening_events where event_type = 'host_transferred'),
    'top_tracks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'track_url', track_url, 'track_title', track_title,
               'plays', plays)
             order by plays desc)
      from (select track_url, max(track_title) as track_title,
                   count(*) as plays
            from public.listening_events
            where event_type in ('track_queued', 'track_played')
              and track_url is not null
            group by track_url
            order by plays desc) top), '[]'::jsonb),
    'top_hosts', coalesce((
      select jsonb_agg(jsonb_build_object('host_name', host_name, 'rooms', rooms)
                       order by rooms desc)
      from (select host_name, count(*) as rooms from public.listening_events
            where event_type = 'room_created' and host_name is not null
            group by host_name order by rooms desc) hosts), '[]'::jsonb),
    'trend_7d', coalesce((
      select jsonb_agg(jsonb_build_object('day', day, 'rooms', rooms) order by day)
      from (select date_trunc('day', created_at)::date as day, count(*) as rooms
            from public.listening_events
            where event_type = 'room_created'
              and created_at >= date_trunc('day', now()) - interval '6 days'
            group by 1) trend), '[]'::jsonb)
  ) into result;
  return result;
end;
$function$;
revoke all on function public.admin_jam_stats() from public, anon;
grant execute on function public.admin_jam_stats() to authenticated;

notify pgrst, 'reload schema';

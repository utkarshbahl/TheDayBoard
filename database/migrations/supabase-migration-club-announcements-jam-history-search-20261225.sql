-- Clubs announcements (v408 BIG) + Jam history search (v408 SMALL).
-- Announcements: clubs have no owner field, so posting is Admin-only.
-- A plain-text announcement on a club card is returned only to
-- signed-in people who marked that club "I'm interested" (admins
-- see all, to post/manage). No counts ever leave the server except
-- Admin stats. Jam history search: own-history search + Queue again
-- inside a room; this migration only adds its toggle and counters
-- (search itself reads own jam_my_history rows under existing RLS).
-- Lifetime counters only ever grow; deleting an announcement does
-- not decrement them.

insert into public.site_settings (key, value) values
  ('clubs_announcements_enabled', 'true'),
  ('jam_history_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('club_announcements_posted', 0),
  ('jam_history_searches', 0),
  ('jam_history_requeues', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_announcements (
  id uuid primary key default gen_random_uuid(),
  club_slug text not null check (club_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                                 and char_length(club_slug) <= 60),
  body text not null check (char_length(trim(body)) between 1 and 500),
  author_id uuid not null,
  author_username text check (author_username is null
                              or char_length(author_username) <= 40),
  created_at timestamptz not null default now()
);
create index if not exists club_announcements_slug_idx
  on public.club_announcements (club_slug, created_at desc);

alter table public.club_announcements enable row level security;
-- No policies and no grants: RPC-only access below.
revoke all on table public.club_announcements
  from public, anon, authenticated;

create or replace function public.club_announcements_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin boolean :=
    (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin';
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'clubs_announcements_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'canPost', false,
                              'announcements', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'canPost', v_admin,
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'club_slug', a.club_slug, 'body', a.body,
               'username', a.author_username,
               'created_at', a.created_at)
             order by a.created_at desc)
      from public.club_announcements a
      where v_admin or exists (
        select 1 from public.club_interests i
        where i.club_slug = a.club_slug
          and i.user_id = (select auth.uid()))), '[]'::jsonb));
end;
$$;
revoke all on function public.club_announcements_state()
  from public, anon;
grant execute on function public.club_announcements_state()
  to authenticated;

create or replace function public.post_club_announcement(
  p_club_slug text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'clubs_announcements_enabled'
               and value = 'false') then
    raise exception 'Club announcements are currently turned off';
  end if;
  if p_club_slug is null
     or p_club_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(p_club_slug) > 60 then
    raise exception 'Choose a club';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 500 then
    raise exception 'Write an announcement up to 500 characters';
  end if;
  insert into public.club_announcements
    (club_slug, body, author_id, author_username)
  values (p_club_slug, v_body, (select auth.uid()),
          (select username from public.user_profiles
           where id = (select auth.uid())))
  returning id into v_id;
  perform public.bump_lifetime_stat('club_announcements_posted');
  perform public.bump_daily_stat('club_announcements_posted');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.post_club_announcement(text, text)
  from public, anon;
grant execute on function public.post_club_announcement(text, text)
  to authenticated;

create or replace function public.delete_club_announcement(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  delete from public.club_announcements where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_club_announcement(uuid)
  from public, anon;
grant execute on function public.delete_club_announcement(uuid)
  to authenticated;

create or replace function public.admin_club_announcements_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubAnnouncementsPosted',
      public.lifetime_stat('club_announcements_posted'),
    'clubAnnouncementsPostedToday',
      public.daily_stat('club_announcements_posted'),
    'clubAnnouncementsLive',
      (select count(*) from public.club_announcements),
    'clubsWithAnnouncements',
      (select count(distinct club_slug)
       from public.club_announcements));
end;
$$;
revoke all on function public.admin_club_announcements_stats()
  from public, anon;
grant execute on function public.admin_club_announcements_stats()
  to authenticated;

-- Count-only: a settled own-history search, or a Queue again from
-- it into a room the caller is in. Never which song.
create or replace function public.record_jam_history_search(
  p_action text, p_room_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if p_action not in ('search', 'requeue') then
    raise exception 'Choose an action';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_history_search_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'requeue'
     and not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if p_action = 'search' then
    perform public.bump_lifetime_stat('jam_history_searches');
    perform public.bump_daily_stat('jam_history_searches');
  else
    perform public.bump_lifetime_stat('jam_history_requeues');
    perform public.bump_daily_stat('jam_history_requeues');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_jam_history_search(text, text)
  from public, anon;
grant execute on function public.record_jam_history_search(text, text)
  to authenticated;

create or replace function public.admin_jam_history_search_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamHistorySearches', public.lifetime_stat('jam_history_searches'),
    'jamHistorySearchesToday', public.daily_stat('jam_history_searches'),
    'jamHistoryRequeues', public.lifetime_stat('jam_history_requeues'),
    'jamHistoryRequeuesToday', public.daily_stat('jam_history_requeues'));
end;
$$;
revoke all on function public.admin_jam_history_search_stats()
  from public, anon;
grant execute on function public.admin_jam_history_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

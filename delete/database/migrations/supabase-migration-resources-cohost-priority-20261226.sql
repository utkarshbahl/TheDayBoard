-- Academics resources links (v457 BIG) + Jam co-host queue
-- priority (v457 SMALL). Resource rows are own-only: each person
-- saves their own subject links; nobody else can read them and
-- no counts are public. A co-host can move one queued song to
-- the front of the queue order; only counts of moves are
-- recorded, never titles or the room. Lifetime counters only
-- ever grow; no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('resources_enabled', 'true'),
  ('jam_cohost_priority_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('resources_links_added', 0),
  ('jam_cohost_priorities', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_resource_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  title text not null
    check (char_length(trim(title)) between 1 and 120),
  url text not null
    check (char_length(trim(url)) between 1 and 500
      and trim(url) ~* '^https?://[^[:space:]]+$'),
  created_at timestamptz not null default now()
);
create unique index if not exists academics_resource_links_own_uniq
  on public.academics_resource_links
  (user_id, lower(trim(subject)), trim(url));
create index if not exists academics_resource_links_own_idx
  on public.academics_resource_links (user_id, subject, title);
alter table public.academics_resource_links
  enable row level security;
revoke all on public.academics_resource_links
  from public, anon, authenticated;

create or replace function public.resource_link_json(
  p_row public.academics_resource_links)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'subject', p_row.subject,
    'title', p_row.title, 'url', p_row.url,
    'createdAt', p_row.created_at);
$$;
revoke all on function
  public.resource_link_json(public.academics_resource_links)
  from public, anon, authenticated;

create or replace function public.my_resource_links()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'resources_enabled' and value = 'false'),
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

create or replace function public.add_resource_link(
  p_subject text, p_title text, p_url text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_url text := trim(coalesce(p_url, ''));
  v_row public.academics_resource_links;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'resources_enabled'
               and value = 'false') then
    raise exception 'Resources is currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_title) not between 1 and 120
     or char_length(v_url) not between 1 and 500
     or v_url !~* '^https?://[^[:space:]]+$' then
    raise exception 'Enter a subject, title and valid link';
  end if;
  insert into public.academics_resource_links
    (user_id, subject, title, url)
  values (v_me, v_subject, v_title, v_url)
  returning * into v_row;
  perform public.bump_lifetime_stat('resources_links_added');
  perform public.bump_daily_stat('resources_links_added');
  return jsonb_build_object(
    'entry', public.resource_link_json(v_row));
end;
$$;
revoke all on function
  public.add_resource_link(text, text, text)
  from public, anon;
grant execute on function
  public.add_resource_link(text, text, text)
  to authenticated;

-- Deleting your own links always works, even if off.
create or replace function public.delete_resource_link(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.academics_resource_links
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_resource_link(uuid)
  from public, anon;
grant execute on function public.delete_resource_link(uuid)
  to authenticated;

create or replace function public.admin_resources_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'resourcesPeopleNow', (select count(distinct user_id)
      from public.academics_resource_links),
    'resourcesLinksNow', (select count(*)
      from public.academics_resource_links),
    'resourcesSubjectsNow',
      (select count(distinct (user_id, lower(trim(subject))))
       from public.academics_resource_links),
    'resourcesLinksAdded',
      public.lifetime_stat('resources_links_added'),
    'resourcesLinksAddedToday',
      public.daily_stat('resources_links_added'));
end;
$$;
revoke all on function public.admin_resources_stats()
  from public, anon;
grant execute on function public.admin_resources_stats()
  to authenticated;

-- Co-host queue priority: move one queued song to the front of
-- the queue order. Co-host role and both toggles checked here.
create or replace function public.jam_cohost_queue_priority(
  p_queue_id uuid)
returns boolean language plpgsql security definer
set search_path = '' as $$
declare
  v_room text;
  v_min double precision;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_cohost_priority_enabled'
               and value = 'false') then
    raise exception 'Co-host queue priority is currently turned off';
  end if;
  select room_code into v_room from public.listening_queue
   where id = p_queue_id;
  if v_room is null then
    raise exception 'That song is no longer in the queue';
  end if;
  if not public.is_jam_co_host(v_room) then
    raise exception 'Only a co-host can use priority';
  end if;
  select min(sort_order) into v_min from public.listening_queue
   where room_code = v_room;
  update public.listening_queue
     set sort_order = coalesce(v_min, 0) - 1000
   where id = p_queue_id
     and sort_order is distinct from coalesce(v_min, 0) - 1000;
  if found then
    perform public.bump_lifetime_stat('jam_cohost_priorities');
    perform public.bump_daily_stat('jam_cohost_priorities');
  end if;
  return true;
end;
$$;
revoke all on function public.jam_cohost_queue_priority(uuid)
  from public, anon;
grant execute on function public.jam_cohost_queue_priority(uuid)
  to authenticated;

create or replace function public.admin_jam_cohost_priority_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamCohostPriorities',
      public.lifetime_stat('jam_cohost_priorities'),
    'jamCohostPrioritiesToday',
      public.daily_stat('jam_cohost_priorities'));
end;
$$;
revoke all on function public.admin_jam_cohost_priority_stats()
  from public, anon;
grant execute on function public.admin_jam_cohost_priority_stats()
  to authenticated;

notify pgrst, 'reload schema';

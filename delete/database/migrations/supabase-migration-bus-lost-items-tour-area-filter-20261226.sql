-- Bus lost item reports (v605 BIG) + People tour
-- buddies area filter (v605 SMALL).
-- Bus lost items: signed-in Bus panel integrated with
-- Lost & Found. Report an item lost or found on a bus
-- (route from the central bus schedule stops, date,
-- earliest/latest time window, item category from the
-- central Lost & Found categories, description, seat
-- area), optionally create a Lost & Found listing
-- through the existing listing insert or link one of
-- your own (validated here: own listing, same kind),
-- see match suggestions client-side against opposite
-- open reports on the same route and date in the same
-- category, message through the existing private
-- conversation, and mark your own report resolved or
-- closed. Open reports are signed-in visible, blocked
-- pairs never see or message each other, own-only
-- edit/close, by RLS and RPC. No public aggregate
-- counts, ratings or reminders. The tour area filter
-- is display only in the v604 panel; only a count of
-- uses is recorded, never the area chosen. Lifetime
-- counters only grow. Bounds mirror BUS.lostItems and
-- PEOPLE.tourBuddies.areaFilter.

insert into public.site_settings (key, value) values
  ('bus_lost_items_enabled', 'true'),
  ('people_tour_area_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_lost_items_posted', 0),
  ('bus_lost_items_edited', 0),
  ('bus_lost_items_resolved', 0),
  ('bus_lost_items_closed', 0),
  ('bus_lost_items_messages', 0),
  ('bus_lost_items_views', 0),
  ('people_tour_area_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.bus_lost_item_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  kind text not null check (kind in ('lost', 'found')),
  from_stop text not null
    check (char_length(btrim(from_stop)) between 1 and 80),
  to_stop text not null
    check (char_length(btrim(to_stop)) between 1 and 80),
  report_date date not null,
  earliest_time time not null,
  latest_time time not null,
  category text not null check (category in (
    'electronics', 'documents', 'keys-wallet', 'study',
    'clothing', 'bag', 'everyday', 'other')),
  description text not null
    check (char_length(btrim(description))
      between 1 and 500),
  seat_area text not null default ''
    check (char_length(seat_area) <= 120),
  status text not null default 'open'
    check (status in ('open', 'resolved', 'closed')),
  listing_id uuid
    references public.lost_found_items (id)
    on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_stop <> to_stop),
  check (earliest_time <= latest_time)
);
create index if not exists bus_lost_item_reports_open_idx
  on public.bus_lost_item_reports
    (status, report_date desc, kind, category);
create index if not exists bus_lost_item_reports_owner_idx
  on public.bus_lost_item_reports (owner_id, status);

alter table public.bus_lost_item_reports
  enable row level security;
alter table public.bus_lost_item_reports
  replica identity full;
revoke all on public.bus_lost_item_reports
  from public, anon, authenticated;
grant select on public.bus_lost_item_reports
  to authenticated;

-- Open reports are signed-in visible unless a block
-- runs either way; my own reports in any state always
-- stay visible to me so resolving/closing is never
-- trapped. Reuses the v582 blocked helper.
drop policy if exists "Bus item reports visible"
  on public.bus_lost_item_reports;
create policy "Bus item reports visible"
  on public.bus_lost_item_reports
  for select to authenticated
  using (owner_id = (select auth.uid())
    or (status = 'open'
      and not public.bus_ride_buddy_blocked(owner_id)));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'bus_lost_item_reports') then
    alter publication supabase_realtime
      add table public.bus_lost_item_reports;
  end if;
end $$;

create or replace function
  public.bus_lost_items_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_lost_items_enabled'
      and value = 'false');
$$;
revoke all on function public.bus_lost_items_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_tour_area_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_tour_buddies_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'people_tour_area_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_tour_area_filter_enabled()
  from public, anon, authenticated;

-- Panel read: open reports (blocked excluded) plus my
-- own in any state, my own Lost & Found listings for
-- linking, and the central bus stops. While off, only
-- my own reports return so resolving or closing is
-- never trapped.
create or replace function public.my_bus_lost_items(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.bus_lost_items_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('bus_lost_items_views');
    perform public.bump_daily_stat('bus_lost_items_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'stops', to_jsonb(public.bus_ride_buddy_stops()),
    'myListings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id, 'itemType', i.item_type,
          'title', i.title, 'status', i.status)
        order by i.created_at desc, i.id)
      from public.lost_found_items i
      where i.owner_id = v_me
        and i.status in ('pending', 'approved')),
      '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'userId', r.owner_id,
          'username', coalesce(p.username, ''),
          'kind', r.kind,
          'from', r.from_stop, 'to', r.to_stop,
          'date', to_char(r.report_date, 'YYYY-MM-DD'),
          'earliest', to_char(r.earliest_time, 'HH24:MI'),
          'latest', to_char(r.latest_time, 'HH24:MI'),
          'category', r.category,
          'description', r.description,
          'seatArea', r.seat_area,
          'status', r.status,
          'listingId', r.listing_id,
          'listingTitle', coalesce(li.title, ''),
          'listingStatus', coalesce(li.status, ''),
          'mine', r.owner_id = v_me,
          'createdAt', r.created_at)
        order by r.report_date desc, r.created_at desc,
          r.id)
      from public.bus_lost_item_reports r
      join public.user_profiles p on p.id = r.owner_id
      left join public.lost_found_items li
        on li.id = r.listing_id
      where r.owner_id = v_me
         or (v_enabled and r.status = 'open'
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = r.owner_id)
                  or (b.blocker_id = r.owner_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_lost_items(boolean)
  from public, anon;
grant execute on function public.my_bus_lost_items(boolean)
  to authenticated;

-- Post or edit my own open report. Route stops must be
-- central bus stops; a linked listing must be my own
-- Lost & Found listing of the same kind.
create or replace function
  public.save_bus_lost_item_report(
    p_id uuid, p_kind text, p_from text, p_to text,
    p_date date, p_earliest time, p_latest time,
    p_category text, p_description text,
    p_seat_area text default '',
    p_listing_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_stops text[] := public.bus_ride_buddy_stops();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_lost_items_enabled()
     or coalesce(p_kind, '') not in ('lost', 'found')
     or not (btrim(coalesce(p_from, '')) = any (v_stops))
     or not (btrim(coalesce(p_to, '')) = any (v_stops))
     or btrim(coalesce(p_from, ''))
          = btrim(coalesce(p_to, ''))
     or p_date is null
     or p_date > v_today
     or p_date < v_today - 30
     or p_earliest is null or p_latest is null
     or p_earliest > p_latest
     or coalesce(p_category, '') not in (
          'electronics', 'documents', 'keys-wallet',
          'study', 'clothing', 'bag', 'everyday',
          'other')
     or char_length(btrim(coalesce(p_description, '')))
          not between 1 and 500
     or char_length(btrim(coalesce(p_seat_area, ''))) > 120
     or (p_listing_id is not null and not exists (
          select 1 from public.lost_found_items i
          where i.id = p_listing_id
            and i.owner_id = v_me
            and i.item_type = p_kind
            and i.status in ('pending', 'approved')))
     or (p_id is not null and not exists (
          select 1 from public.bus_lost_item_reports r
          where r.id = p_id and r.owner_id = v_me
            and r.status = 'open'))
     or (p_id is null and (select count(*)
          from public.bus_lost_item_reports r
          where r.owner_id = v_me
            and r.status = 'open') >= 20)
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    insert into public.bus_lost_item_reports (
      owner_id, kind, from_stop, to_stop, report_date,
      earliest_time, latest_time, category, description,
      seat_area, listing_id)
    values (v_me, p_kind, btrim(p_from), btrim(p_to),
      p_date, p_earliest, p_latest, p_category,
      btrim(p_description), btrim(coalesce(p_seat_area, '')),
      p_listing_id)
    returning id into v_id;
    perform public.bump_lifetime_stat('bus_lost_items_posted');
    perform public.bump_daily_stat('bus_lost_items_posted');
  else
    update public.bus_lost_item_reports
      set kind = p_kind, from_stop = btrim(p_from),
          to_stop = btrim(p_to), report_date = p_date,
          earliest_time = p_earliest,
          latest_time = p_latest, category = p_category,
          description = btrim(p_description),
          seat_area = btrim(coalesce(p_seat_area, '')),
          listing_id = p_listing_id,
          updated_at = now()
      where id = p_id and owner_id = v_me
        and status = 'open'
      returning id into v_id;
    perform public.bump_lifetime_stat('bus_lost_items_edited');
    perform public.bump_daily_stat('bus_lost_items_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_bus_lost_item_report(
    uuid, text, text, text, date, time, time, text,
    text, text, uuid)
  from public, anon;
grant execute on function public.save_bus_lost_item_report(
    uuid, text, text, text, date, time, time, text,
    text, text, uuid)
  to authenticated;

-- Owner marks their open report resolved or closed.
-- Works while off so reports are never trapped.
create or replace function
  public.act_bus_lost_item_report(
    p_report_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if coalesce(p_action, '') not in ('resolve', 'close')
     or not exists (select 1
          from public.bus_lost_item_reports r
          where r.id = p_report_id and r.owner_id = v_me
            and r.status = 'open') then
    return jsonb_build_object('ok', false);
  end if;
  update public.bus_lost_item_reports
    set status = case when p_action = 'resolve'
                      then 'resolved' else 'closed' end,
        updated_at = now()
    where id = p_report_id;
  v_stat := case when p_action = 'resolve'
                 then 'bus_lost_items_resolved'
                 else 'bus_lost_items_closed' end;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.act_bus_lost_item_report(uuid, text)
  from public, anon;
grant execute on function
  public.act_bus_lost_item_report(uuid, text)
  to authenticated;

-- Count one Message tap on someone else's open report;
-- blocked pairs and own reports never count or open.
create or replace function
  public.record_bus_lost_item_message(p_report_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
     or not public.bus_lost_items_enabled()
     or not exists (select 1
          from public.bus_lost_item_reports r
          where r.id = p_report_id
            and r.status = 'open'
            and r.owner_id <> v_me
            and not exists (select 1
              from public.user_blocks b
              where (b.blocker_id = v_me
                     and b.blocked_id = r.owner_id)
                 or (b.blocker_id = r.owner_id
                     and b.blocked_id = v_me))) then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('bus_lost_items_messages');
  perform public.bump_daily_stat('bus_lost_items_messages');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_lost_item_message(uuid)
  from public, anon;
grant execute on function
  public.record_bus_lost_item_message(uuid)
  to authenticated;

create or replace function
  public.admin_bus_lost_item_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busLostItemsOpenNow', (select count(*)
      from public.bus_lost_item_reports
      where status = 'open'),
    'busLostItemsLostOpenNow', (select count(*)
      from public.bus_lost_item_reports
      where status = 'open' and kind = 'lost'),
    'busLostItemsFoundOpenNow', (select count(*)
      from public.bus_lost_item_reports
      where status = 'open' and kind = 'found'),
    'busLostItemsLinkedNow', (select count(*)
      from public.bus_lost_item_reports
      where listing_id is not null),
    'busLostItemsPosted', public.lifetime_stat(
      'bus_lost_items_posted'),
    'busLostItemsPostedToday', public.daily_stat(
      'bus_lost_items_posted'),
    'busLostItemsEdited', public.lifetime_stat(
      'bus_lost_items_edited'),
    'busLostItemsResolved', public.lifetime_stat(
      'bus_lost_items_resolved'),
    'busLostItemsClosed', public.lifetime_stat(
      'bus_lost_items_closed'),
    'busLostItemsMessages', public.lifetime_stat(
      'bus_lost_items_messages'),
    'busLostItemsViews', public.lifetime_stat(
      'bus_lost_items_views'),
    'busLostItemsViewsToday', public.daily_stat(
      'bus_lost_items_views'));
end;
$$;
revoke all on function public.admin_bus_lost_item_stats()
  from public, anon;
grant execute on function public.admin_bus_lost_item_stats()
  to authenticated;

-- Count one tour area filter use; never the area.
create or replace function
  public.record_people_tour_area_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.people_tour_area_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_tour_area_filter_uses');
  perform public.bump_daily_stat(
    'people_tour_area_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_tour_area_filter()
  from public, anon;
grant execute on function
  public.record_people_tour_area_filter()
  to authenticated;

create or replace function
  public.admin_people_tour_area_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleTourAreaFilterUses', public.lifetime_stat(
      'people_tour_area_filter_uses'),
    'peopleTourAreaFilterUsesToday',
      public.daily_stat('people_tour_area_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_tour_area_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_tour_area_filter_stats()
  to authenticated;

-- Tour buddies read (v605 SMALL): same v604 payload
-- plus whether the area filter is on, so the filter
-- row hides while its toggle (or tour buddies) is off.
create or replace function
  public.my_people_tour_buddies(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_tour_buddies_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('people_tour_views');
    perform public.bump_daily_stat('people_tour_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'areaFilterEnabled',
      public.people_tour_area_filter_enabled(),
    'myGuide', (
      select jsonb_build_object(
          'username', coalesce(p.username, ''),
          'areas', to_jsonb(g.areas),
          'languages', g.languages,
          'availability', g.availability,
          'note', g.note, 'active', g.active,
          'mine', true)
      from public.people_tour_guides g
      join public.user_profiles p on p.id = g.guide_id
      where g.guide_id = v_me),
    'guides', coalesce((
      select jsonb_agg(jsonb_build_object(
          'username', coalesce(p.username, ''),
          'areas', to_jsonb(g.areas),
          'languages', g.languages,
          'availability', g.availability,
          'note', g.note, 'active', g.active,
          'mine', g.guide_id = v_me)
        order by p.username, g.guide_id)
      from public.people_tour_guides g
      join public.user_profiles p on p.id = g.guide_id
      where g.guide_id = v_me
         or (v_enabled and g.active
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = g.guide_id)
                  or (b.blocker_id = g.guide_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'requesterUsername',
            coalesce(rp.username, ''),
          'guideUsername', coalesce(gp.username, ''),
          'tourDate', r.tour_date,
          'timeWindow', r.time_window,
          'groupSize', r.group_size,
          'interests', r.interests, 'note', r.note,
          'status', r.status,
          'proposedDate', r.proposed_date,
          'proposedWindow', r.proposed_window,
          'mine', r.requester_id = v_me,
          'guideMine', r.guide_id = v_me,
          'myPrivateNote', coalesce((
            select n.note
            from public.people_tour_private_notes n
            where n.request_id = r.id
              and n.author_id = v_me), ''),
          'createdAt', r.created_at)
        order by r.tour_date, r.created_at desc, r.id)
      from public.people_tour_requests r
      join public.user_profiles rp
        on rp.id = r.requester_id
      join public.user_profiles gp
        on gp.id = r.guide_id
      where r.requester_id = v_me or r.guide_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_tour_buddies(boolean)
  from public, anon;
grant execute on function
  public.my_people_tour_buddies(boolean)
  to authenticated;

-- People campus help board (v592 BIG) + Split settlement
-- history status filter (v592 SMALL). Help board: a
-- signed-in person posts a help request (central
-- category, title, details, needed-by date, place);
-- signed-in people browse and search open requests by
-- category, title or @username and offer help with a
-- note; the requester accepts one offer (the rest are
-- declined), the helper marks it done, the requester
-- confirms to complete it, and either side can cancel
-- an accepted request with a reason. After completion
-- each side can keep a private note only they can see.
-- Distinct from lend & borrow, skill swap and resource
-- requests: this is hands-on campus help, no items, no
-- skills listing, no study material. Open requests are
-- signed-in visible with blocked people excluded both
-- ways; offer details and private notes are
-- participant-only / own-only. No money, no ratings, no
-- public aggregate counts, no reminders. Filter: a
-- plain All / Open / Closed / Outstanding filter over
-- the v591 settlement history in each split group,
-- composing with the group panel; only a count of
-- filter uses is recorded, never which status. Lifetime
-- counters only grow. Bounds mirror PEOPLE.helpBoard
-- and SPLIT_GROUPS.settlementDay.historyFilter.

insert into public.site_settings (key, value) values
  ('people_help_board_enabled', 'true'),
  ('split_group_settlement_history_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_help_requests_created', 0),
  ('people_help_offers_sent', 0),
  ('people_help_offers_accepted', 0),
  ('people_help_offers_declined', 0),
  ('people_help_offers_withdrawn', 0),
  ('people_help_done_marked', 0),
  ('people_help_completed', 0),
  ('people_help_cancelled', 0),
  ('people_help_notes_saved', 0),
  ('people_help_board_views', 0),
  ('split_group_settlement_history_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_help_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null
    references public.user_profiles (id) on delete cascade,
  helper_id uuid
    references public.user_profiles (id) on delete set null,
  category text not null check (category in
    ('Study help', 'Tech help', 'Moving & carrying',
     'Event help', 'Errands', 'Repairs & setup',
     'Sports & games', 'Other')),
  title text not null
    check (char_length(btrim(title)) between 1 and 100),
  details text not null
    check (char_length(btrim(details)) between 1 and 500),
  needed_by date not null,
  place text not null
    check (char_length(btrim(place)) between 1 and 100),
  status text not null default 'open'
    check (status in ('open', 'accepted', 'done_marked',
      'completed', 'cancelled')),
  cancel_reason text not null default ''
    check (char_length(cancel_reason) <= 200),
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (helper_id is null or helper_id <> requester_id),
  check ((status = 'completed') = (completed_at is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null))
);
create index if not exists people_help_requests_status_idx
  on public.people_help_requests (status, created_at desc);
create index if not exists people_help_requests_requester_idx
  on public.people_help_requests (requester_id, created_at desc);
create index if not exists people_help_requests_helper_idx
  on public.people_help_requests (helper_id, created_at desc);

create table if not exists public.people_help_offers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.people_help_requests (id)
    on delete cascade,
  helper_id uuid not null
    references public.user_profiles (id) on delete cascade,
  note text not null
    check (char_length(btrim(note)) between 1 and 300),
  status text not null default 'offered'
    check (status in ('offered', 'accepted', 'declined',
      'withdrawn', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists
  people_help_offers_open_offer_idx
  on public.people_help_offers (request_id, helper_id)
  where status in ('offered', 'accepted');
create unique index if not exists
  people_help_offers_one_accepted_idx
  on public.people_help_offers (request_id)
  where status = 'accepted';
create index if not exists people_help_offers_helper_idx
  on public.people_help_offers (helper_id, created_at desc);

create table if not exists public.people_help_notes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.people_help_requests (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  body text not null
    check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (request_id, author_id)
);

alter table public.people_help_requests
  enable row level security;
revoke all on public.people_help_requests
  from public, anon, authenticated;
grant select on public.people_help_requests
  to authenticated;
alter table public.people_help_offers
  enable row level security;
revoke all on public.people_help_offers
  from public, anon, authenticated;
grant select on public.people_help_offers
  to authenticated;
alter table public.people_help_notes
  enable row level security;
revoke all on public.people_help_notes
  from public, anon, authenticated;
grant select on public.people_help_notes
  to authenticated;

create or replace function
  public.people_help_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function public.people_help_blocked(uuid)
  from public, anon, authenticated;
grant execute on function public.people_help_blocked(uuid)
  to authenticated;

-- Security-definer helpers keep the request/offer
-- policies from recursing into each other.
create or replace function
  public.people_help_has_offer(p_request uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.people_help_offers o
    where o.request_id = p_request
      and o.helper_id = (select auth.uid()));
$$;
revoke all on function public.people_help_has_offer(uuid)
  from public, anon, authenticated;
grant execute on function public.people_help_has_offer(uuid)
  to authenticated;

create or replace function
  public.people_help_is_requester(p_request uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.people_help_requests r
    where r.id = p_request
      and r.requester_id = (select auth.uid()));
$$;
revoke all on function
  public.people_help_is_requester(uuid)
  from public, anon, authenticated;
grant execute on function
  public.people_help_is_requester(uuid)
  to authenticated;

drop policy if exists "Help requests open or participant"
  on public.people_help_requests;
create policy "Help requests open or participant"
  on public.people_help_requests
  for select to authenticated
  using (requester_id = (select auth.uid())
    or helper_id = (select auth.uid())
    or public.people_help_has_offer(id)
    or (status = 'open'
        and not public.people_help_blocked(requester_id)));
drop policy if exists "Help offers participant"
  on public.people_help_offers;
create policy "Help offers participant"
  on public.people_help_offers
  for select to authenticated
  using (helper_id = (select auth.uid())
    or public.people_help_is_requester(request_id));
drop policy if exists "Help notes own only"
  on public.people_help_notes;
create policy "Help notes own only"
  on public.people_help_notes
  for select to authenticated
  using (author_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'people_help_requests') then
    alter publication supabase_realtime
      add table public.people_help_requests;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'people_help_offers') then
    alter publication supabase_realtime
      add table public.people_help_offers;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'people_help_notes') then
    alter publication supabase_realtime
      add table public.people_help_notes;
  end if;
end $$;

create or replace function public.people_help_board_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_help_board_enabled'
      and value = 'false');
$$;
revoke all on function public.people_help_board_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_group_settlement_history_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_settlement_day_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_group_settlement_history_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_group_settlement_history_filter_enabled()
  from public, anon, authenticated;

create or replace function public.people_help_today()
returns date language sql stable security definer
set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.people_help_today()
  from public, anon, authenticated;

-- Board read: open requests from others (blocked and
-- inactive/hidden profiles excluded), my own requests in
-- any status, and requests I offered on. Offers return
-- only for my requests or my own offers; the helper
-- @username, cancel reason and my private note return
-- only to the participants / note author. While off,
-- only mine and helping requests return so an accepted
-- request can still finish.
create or replace function public.my_people_help_board(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_help_board_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'people_help_board_views');
    perform public.bump_daily_stat(
      'people_help_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'category', r.category,
          'title', r.title,
          'details', r.details,
          'neededBy', r.needed_by,
          'place', r.place,
          'status', r.status,
          'requesterUsername', coalesce(rp.username, ''),
          'mine', r.requester_id = v_me,
          'amHelper', r.helper_id = v_me,
          'helperUsername', case
            when r.requester_id = v_me or r.helper_id = v_me
            then coalesce(hp.username, '') else '' end,
          'myOfferStatus', coalesce((
            select o.status from public.people_help_offers o
            where o.request_id = r.id and o.helper_id = v_me
            order by o.created_at desc limit 1), ''),
          'cancelReason', case
            when r.requester_id = v_me or r.helper_id = v_me
            then r.cancel_reason else '' end,
          'myNote', coalesce((
            select n.body from public.people_help_notes n
            where n.request_id = r.id and n.author_id = v_me),
            ''),
          'completedAt', r.completed_at,
          'createdAt', r.created_at)
        order by r.created_at desc, r.id)
      from public.people_help_requests r
      join public.user_profiles rp on rp.id = r.requester_id
      left join public.user_profiles hp on hp.id = r.helper_id
      where r.requester_id = v_me
         or r.helper_id = v_me
         or exists (select 1 from public.people_help_offers o
              where o.request_id = r.id
                and o.helper_id = v_me)
         or (v_enabled and r.status = 'open'
             and rp.is_active = true
             and rp.is_discoverable = true
             and rp.username is not null
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = r.requester_id)
                  or (b.blocker_id = r.requester_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', o.id,
          'requestId', o.request_id,
          'helperUsername', coalesce(hp.username, ''),
          'mineHelper', o.helper_id = v_me,
          'note', o.note,
          'status', o.status,
          'createdAt', o.created_at)
        order by o.created_at desc, o.id)
      from public.people_help_offers o
      join public.people_help_requests r
        on r.id = o.request_id
      join public.user_profiles hp on hp.id = o.helper_id
      where o.helper_id = v_me or r.requester_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_people_help_board(boolean)
  from public, anon;
grant execute on function public.my_people_help_board(boolean)
  to authenticated;

create or replace function
  public.create_people_help_request(
    p_category text, p_title text, p_details text,
    p_needed_by date, p_place text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_help_board_enabled()
     or coalesce(p_category, '') not in
          ('Study help', 'Tech help', 'Moving & carrying',
           'Event help', 'Errands', 'Repairs & setup',
           'Sports & games', 'Other')
     or char_length(btrim(coalesce(p_title, '')))
          not between 1 and 100
     or char_length(btrim(coalesce(p_details, '')))
          not between 1 and 500
     or p_needed_by is null
     or p_needed_by < public.people_help_today()
     or p_needed_by > public.people_help_today() + 366
     or char_length(btrim(coalesce(p_place, '')))
          not between 1 and 100 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_help_requests (
    requester_id, category, title, details, needed_by,
    place)
  values (v_me, p_category, btrim(p_title),
    btrim(p_details), p_needed_by, btrim(p_place))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'people_help_requests_created');
  perform public.bump_daily_stat(
    'people_help_requests_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_people_help_request(
  text, text, text, date, text) from public, anon;
grant execute on function public.create_people_help_request(
  text, text, text, date, text) to authenticated;

-- Offer help on someone else's open request.
create or replace function
  public.offer_people_help(
    p_request_id uuid, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.people_help_requests%rowtype;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request from public.people_help_requests
    where id = p_request_id for update;
  if not found
     or not public.people_help_board_enabled()
     or v_request.status <> 'open'
     or v_request.requester_id = v_me
     or char_length(btrim(coalesce(p_note, '')))
          not between 1 and 300
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_request.requester_id)
             or (b.blocker_id = v_request.requester_id
                 and b.blocked_id = v_me))
     or exists (select 1 from public.people_help_offers o
          where o.request_id = p_request_id
            and o.helper_id = v_me
            and o.status in ('offered', 'accepted')) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_help_offers (
    request_id, helper_id, note)
  values (p_request_id, v_me, btrim(p_note))
  returning id into v_id;
  perform public.bump_lifetime_stat('people_help_offers_sent');
  perform public.bump_daily_stat('people_help_offers_sent');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.offer_people_help(uuid, text)
  from public, anon;
grant execute on function public.offer_people_help(uuid, text)
  to authenticated;

-- Offer state machine. Accepting (board on, request
-- open, not blocked) picks one helper and declines every
-- other waiting offer; declining and withdrawing work
-- while off.
create or replace function public.act_people_help_offer(
  p_offer_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_offer public.people_help_offers%rowtype;
  v_request public.people_help_requests%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_offer from public.people_help_offers
    where id = p_offer_id for update;
  if not found then return jsonb_build_object('ok', false); end if;
  select * into v_request from public.people_help_requests
    where id = v_offer.request_id for update;
  if p_action = 'accept' then
    if v_request.requester_id <> v_me
       or v_offer.status <> 'offered'
       or v_request.status <> 'open'
       or not public.people_help_board_enabled()
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = v_offer.helper_id)
               or (b.blocker_id = v_offer.helper_id
                   and b.blocked_id = v_me)) then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_help_offers
      set status = 'declined', updated_at = now()
      where request_id = v_request.id and id <> v_offer.id
        and status = 'offered';
    update public.people_help_offers
      set status = 'accepted', updated_at = now()
      where id = v_offer.id;
    update public.people_help_requests
      set status = 'accepted', helper_id = v_offer.helper_id,
          updated_at = now()
      where id = v_request.id;
    perform public.bump_lifetime_stat(
      'people_help_offers_accepted');
    perform public.bump_daily_stat(
      'people_help_offers_accepted');
    return jsonb_build_object('ok', true,
      'status', 'accepted');
  elsif p_action = 'decline' then
    if v_request.requester_id <> v_me
       or v_offer.status <> 'offered' then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_help_offers
      set status = 'declined', updated_at = now()
      where id = v_offer.id;
    perform public.bump_lifetime_stat(
      'people_help_offers_declined');
    perform public.bump_daily_stat(
      'people_help_offers_declined');
    return jsonb_build_object('ok', true,
      'status', 'declined');
  elsif p_action = 'withdraw' then
    if v_offer.helper_id <> v_me
       or v_offer.status <> 'offered' then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_help_offers
      set status = 'withdrawn', updated_at = now()
      where id = v_offer.id;
    perform public.bump_lifetime_stat(
      'people_help_offers_withdrawn');
    perform public.bump_daily_stat(
      'people_help_offers_withdrawn');
    return jsonb_build_object('ok', true,
      'status', 'withdrawn');
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function public.act_people_help_offer(uuid, text)
  from public, anon;
grant execute on function public.act_people_help_offer(
  uuid, text) to authenticated;

-- Request state machine: helper marks done, requester
-- confirms to complete, either side cancels an accepted
-- request with a reason (the requester can also cancel
-- their own open request). Finishing works while off so
-- nobody is stranded.
create or replace function public.act_people_help_request(
  p_request_id uuid, p_action text,
  p_reason text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.people_help_requests%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request from public.people_help_requests
    where id = p_request_id for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if p_action = 'done' then
    if v_request.helper_id <> v_me
       or v_request.status <> 'accepted' then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_help_requests
      set status = 'done_marked', updated_at = now()
      where id = v_request.id;
    perform public.bump_lifetime_stat(
      'people_help_done_marked');
    perform public.bump_daily_stat('people_help_done_marked');
    return jsonb_build_object('ok', true,
      'status', 'done_marked');
  elsif p_action = 'confirm' then
    if v_request.requester_id <> v_me
       or v_request.status <> 'done_marked' then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_help_requests
      set status = 'completed', completed_at = now(),
          updated_at = now()
      where id = v_request.id;
    perform public.bump_lifetime_stat('people_help_completed');
    perform public.bump_daily_stat('people_help_completed');
    return jsonb_build_object('ok', true,
      'status', 'completed');
  elsif p_action = 'cancel' then
    if char_length(btrim(coalesce(p_reason, '')))
         not between 1 and 200
       or not (
         (v_request.requester_id = v_me
          and v_request.status in
            ('open', 'accepted', 'done_marked'))
         or (v_request.helper_id = v_me
             and v_request.status in
               ('accepted', 'done_marked'))) then
      return jsonb_build_object('ok', false);
    end if;
    update public.people_help_offers
      set status = case when status = 'accepted'
            then 'cancelled' else 'declined' end,
          updated_at = now()
      where request_id = v_request.id
        and status in ('offered', 'accepted');
    update public.people_help_requests
      set status = 'cancelled',
          cancel_reason = btrim(p_reason),
          cancelled_at = now(), updated_at = now()
      where id = v_request.id;
    perform public.bump_lifetime_stat('people_help_cancelled');
    perform public.bump_daily_stat('people_help_cancelled');
    return jsonb_build_object('ok', true,
      'status', 'cancelled');
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function public.act_people_help_request(
  uuid, text, text) from public, anon;
grant execute on function public.act_people_help_request(
  uuid, text, text) to authenticated;

-- Private note after completion: each side keeps their
-- own, visible only to themselves.
create or replace function public.save_people_help_note(
  p_request_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.people_help_requests%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request from public.people_help_requests
    where id = p_request_id;
  if not found
     or v_request.status <> 'completed'
     or (v_request.requester_id <> v_me
         and v_request.helper_id <> v_me)
     or char_length(btrim(coalesce(p_body, '')))
          not between 1 and 500 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_help_notes (
    request_id, author_id, body)
  values (p_request_id, v_me, btrim(p_body))
  on conflict (request_id, author_id) do update
    set body = excluded.body, updated_at = now();
  perform public.bump_lifetime_stat('people_help_notes_saved');
  perform public.bump_daily_stat('people_help_notes_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_people_help_note(uuid, text)
  from public, anon;
grant execute on function public.save_people_help_note(
  uuid, text) to authenticated;

create or replace function
  public.admin_people_help_board_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleHelpOpenNow', (select count(*)
      from public.people_help_requests
      where status = 'open'),
    'peopleHelpAcceptedNow', (select count(*)
      from public.people_help_requests
      where status in ('accepted', 'done_marked')),
    'peopleHelpCompletedNow', (select count(*)
      from public.people_help_requests
      where status = 'completed'),
    'peopleHelpOffersWaitingNow', (select count(*)
      from public.people_help_offers
      where status = 'offered'),
    'peopleHelpRequestsCreated', public.lifetime_stat(
      'people_help_requests_created'),
    'peopleHelpRequestsCreatedToday', public.daily_stat(
      'people_help_requests_created'),
    'peopleHelpOffersSent', public.lifetime_stat(
      'people_help_offers_sent'),
    'peopleHelpOffersAccepted', public.lifetime_stat(
      'people_help_offers_accepted'),
    'peopleHelpOffersDeclined', public.lifetime_stat(
      'people_help_offers_declined'),
    'peopleHelpOffersWithdrawn', public.lifetime_stat(
      'people_help_offers_withdrawn'),
    'peopleHelpDoneMarked', public.lifetime_stat(
      'people_help_done_marked'),
    'peopleHelpCompleted', public.lifetime_stat(
      'people_help_completed'),
    'peopleHelpCancelled', public.lifetime_stat(
      'people_help_cancelled'),
    'peopleHelpNotesSaved', public.lifetime_stat(
      'people_help_notes_saved'),
    'peopleHelpBoardViews', public.lifetime_stat(
      'people_help_board_views'),
    'peopleHelpBoardViewsToday', public.daily_stat(
      'people_help_board_views'));
end;
$$;
revoke all on function public.admin_people_help_board_stats()
  from public, anon;
grant execute on function public.admin_people_help_board_stats()
  to authenticated;

-- Count one settlement history filter use; never which
-- status was picked.
create or replace function
  public.record_split_group_settlement_history_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .split_group_settlement_history_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_group_settlement_history_filter_uses');
  perform public.bump_daily_stat(
    'split_group_settlement_history_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_group_settlement_history_filter()
  from public, anon;
grant execute on function
  public.record_split_group_settlement_history_filter()
  to authenticated;

create or replace function
  public.admin_split_group_settlement_history_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupSettlementHistoryFilterUses',
      public.lifetime_stat(
        'split_group_settlement_history_filter_uses'),
    'splitGroupSettlementHistoryFilterUsesToday',
      public.daily_stat(
        'split_group_settlement_history_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_group_settlement_history_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_group_settlement_history_filter_stats()
  to authenticated;

-- Academics resource request board (v579 BIG) + Games
-- co-op status filter (v579 SMALL). Resource requests:
-- signed-in board, distinct from own Resources links and
-- the study room board. Post a request (subject, topic,
-- central category, what is needed, note), browse/search
-- open requests, offer help with an http/https link plus
-- note. Requester accepts an offer (fulfilled) or closes,
-- offerer withdraws own offer, requester deletes own
-- request. Offers visible only to requester and offerer,
-- blocked excluded both ways, @username labels, no public
-- aggregate counts, no ratings/reminders/shares. Filter:
-- plain All/Invited/Active/Completed/Closed in the co-op
-- panel; only a count of uses is recorded. Lifetime
-- counters only grow. Bounds mirror
-- ACADEMICS.resourceRequests and
-- GAMES.coopChallenges.statusFilter.

insert into public.site_settings (key, value) values
  ('academics_resource_requests_enabled', 'true'),
  ('games_coop_status_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_resource_requests_created', 0),
  ('academics_resource_request_offers', 0),
  ('academics_resource_requests_fulfilled', 0),
  ('academics_resource_requests_closed', 0),
  ('academics_resource_request_offers_withdrawn', 0),
  ('academics_resource_requests_deleted', 0),
  ('academics_resource_requests_board_views', 0),
  ('games_coop_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_resource_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null
    references public.user_profiles (id) on delete cascade,
  subject text not null
    check (char_length(btrim(subject)) between 1 and 80),
  topic text not null
    check (char_length(btrim(topic)) between 1 and 120),
  category text not null check (category in
    ('Notes', 'Slides', 'Video', 'Practice questions',
     'Past papers', 'Book or chapter', 'Code or lab help',
     'Other')),
  needed text not null
    check (char_length(btrim(needed)) between 1 and 200),
  note text not null default ''
    check (char_length(note) <= 200),
  status text not null default 'open'
    check (status in ('open', 'fulfilled', 'closed')),
  accepted_offer_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_resource_requests_status_idx
  on public.academics_resource_requests (status, created_at desc);
create index if not exists academics_resource_requests_requester_idx
  on public.academics_resource_requests
    (requester_id, created_at desc);

create table if not exists
  public.academics_resource_request_offers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.academics_resource_requests (id)
    on delete cascade,
  offerer_id uuid not null
    references public.user_profiles (id) on delete cascade,
  url text not null check (char_length(url) between 1 and 500
    and url ~* '^https?://[^[:space:]]+$'),
  note text not null default ''
    check (char_length(note) <= 200),
  status text not null default 'offered'
    check (status in ('offered', 'accepted', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists
  academics_resource_request_offers_active_idx
  on public.academics_resource_request_offers
    (request_id, offerer_id)
  where status in ('offered', 'accepted');
create index if not exists
  academics_resource_request_offers_request_idx
  on public.academics_resource_request_offers
    (request_id, created_at);
create index if not exists
  academics_resource_request_offers_offerer_idx
  on public.academics_resource_request_offers
    (offerer_id, created_at desc);

alter table public.academics_resource_requests
  enable row level security;
revoke all on public.academics_resource_requests
  from public, anon, authenticated;
grant select on public.academics_resource_requests
  to authenticated;
alter table public.academics_resource_request_offers
  enable row level security;
revoke all on public.academics_resource_request_offers
  from public, anon, authenticated;
grant select on public.academics_resource_request_offers
  to authenticated;

create or replace function
  public.academics_resource_requests_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function
  public.academics_resource_requests_blocked(uuid)
  from public, anon, authenticated;
grant execute on function
  public.academics_resource_requests_blocked(uuid)
  to authenticated;

drop policy if exists "Resource requests open or own"
  on public.academics_resource_requests;
create policy "Resource requests open or own"
  on public.academics_resource_requests
  for select to authenticated
  using (requester_id = (select auth.uid())
    or (status = 'open'
        and not public.academics_resource_requests_blocked(
          requester_id)));
drop policy if exists "Resource offers participant"
  on public.academics_resource_request_offers;
create policy "Resource offers participant"
  on public.academics_resource_request_offers
  for select to authenticated
  using (offerer_id = (select auth.uid())
    or exists (select 1
      from public.academics_resource_requests r
      where r.id = request_id
        and r.requester_id = (select auth.uid())));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'academics_resource_requests') then
    alter publication supabase_realtime
      add table public.academics_resource_requests;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_resource_request_offers') then
    alter publication supabase_realtime
      add table public.academics_resource_request_offers;
  end if;
end $$;

create or replace function
  public.academics_resource_requests_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_resource_requests_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_resource_requests_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_coop_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coop_challenges_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'games_coop_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function public.games_coop_status_filter_enabled()
  from public, anon, authenticated;

-- Board read: open requests from others (blocked and
-- inactive/hidden profiles excluded), own requests in any
-- status, and requests I offered on. Offers nested only
-- where I am requester (all offers) or offerer (my own).
-- While off, only mine/helping return for cleanup.
create or replace function
  public.my_academics_resource_requests(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_resource_requests_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_resource_requests_board_views');
    perform public.bump_daily_stat(
      'academics_resource_requests_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'subject', r.subject,
          'topic', r.topic,
          'category', r.category,
          'needed', r.needed,
          'note', r.note,
          'status', r.status,
          'requesterUsername', coalesce(p.username, ''),
          'mine', r.requester_id = v_me,
          'helping', exists (select 1
            from public.academics_resource_request_offers o
            where o.request_id = r.id and o.offerer_id = v_me
              and o.status in ('offered', 'accepted')),
          'createdAt', r.created_at,
          'offers', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', o.id,
                'username', coalesce(op.username, ''),
                'url', o.url,
                'note', o.note,
                'status', o.status,
                'mine', o.offerer_id = v_me,
                'createdAt', o.created_at)
              order by o.created_at, o.id)
            from public.academics_resource_request_offers o
            join public.user_profiles op on op.id = o.offerer_id
            where o.request_id = r.id
              and (r.requester_id = v_me
                   or o.offerer_id = v_me)
              and (o.offerer_id = v_me
                   or not exists (select 1
                     from public.user_blocks b
                     where (b.blocker_id = v_me
                            and b.blocked_id = o.offerer_id)
                        or (b.blocker_id = o.offerer_id
                            and b.blocked_id = v_me)))),
            '[]'::jsonb))
        order by r.created_at desc, r.id)
      from public.academics_resource_requests r
      join public.user_profiles p on p.id = r.requester_id
      where r.requester_id = v_me
         or exists (select 1
              from public.academics_resource_request_offers o
              where o.request_id = r.id
                and o.offerer_id = v_me
                and o.status in ('offered', 'accepted'))
         or (v_enabled and r.status = 'open'
             and p.is_active = true
             and p.is_discoverable = true
             and p.username is not null
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = r.requester_id)
                  or (b.blocker_id = r.requester_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_resource_requests(boolean)
  from public, anon;
grant execute on function
  public.my_academics_resource_requests(boolean)
  to authenticated;

create or replace function
  public.create_academics_resource_request(
    p_subject text, p_topic text, p_category text,
    p_needed text, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.academics_resource_requests_enabled()
     or char_length(btrim(coalesce(p_subject, '')))
          not between 1 and 80
     or char_length(btrim(coalesce(p_topic, '')))
          not between 1 and 120
     or coalesce(p_category, '') not in
          ('Notes', 'Slides', 'Video', 'Practice questions',
           'Past papers', 'Book or chapter',
           'Code or lab help', 'Other')
     or char_length(btrim(coalesce(p_needed, '')))
          not between 1 and 200
     or char_length(coalesce(p_note, '')) > 200 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.academics_resource_requests (
    requester_id, subject, topic, category, needed, note)
  values (v_me, btrim(p_subject), btrim(p_topic), p_category,
    btrim(p_needed), btrim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'academics_resource_requests_created');
  perform public.bump_daily_stat(
    'academics_resource_requests_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.create_academics_resource_request(
    text, text, text, text, text)
  from public, anon;
grant execute on function
  public.create_academics_resource_request(
    text, text, text, text, text)
  to authenticated;

create or replace function
  public.offer_academics_resource_request(
    p_request_id uuid, p_url text, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.academics_resource_requests%rowtype;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request
    from public.academics_resource_requests
    where id = p_request_id for update;
  if not found
     or not public.academics_resource_requests_enabled()
     or v_request.status <> 'open'
     or v_request.requester_id = v_me
     or char_length(btrim(coalesce(p_url, '')))
          not between 1 and 500
     or btrim(coalesce(p_url, ''))
          !~* '^https?://[^[:space:]]+$'
     or char_length(coalesce(p_note, '')) > 200
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_request.requester_id)
             or (b.blocker_id = v_request.requester_id
                 and b.blocked_id = v_me))
     or exists (select 1
          from public.academics_resource_request_offers o
          where o.request_id = p_request_id
            and o.offerer_id = v_me
            and o.status in ('offered', 'accepted')) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.academics_resource_request_offers (
    request_id, offerer_id, url, note)
  values (p_request_id, v_me, btrim(p_url),
    btrim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'academics_resource_request_offers');
  perform public.bump_daily_stat(
    'academics_resource_request_offers');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.offer_academics_resource_request(uuid, text, text)
  from public, anon;
grant execute on function
  public.offer_academics_resource_request(uuid, text, text)
  to authenticated;

-- Withdraw own offered offer; works while off too.
create or replace function
  public.withdraw_academics_resource_offer(p_offer_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  update public.academics_resource_request_offers
    set status = 'withdrawn', updated_at = now()
    where id = p_offer_id and offerer_id = v_me
      and status = 'offered';
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_resource_request_offers_withdrawn');
  perform public.bump_daily_stat(
    'academics_resource_request_offers_withdrawn');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.withdraw_academics_resource_offer(uuid)
  from public, anon;
grant execute on function
  public.withdraw_academics_resource_offer(uuid)
  to authenticated;

-- Requester accepts an offer (fulfilled) or closes an
-- open request. Accepting needs the board on; closing
-- works while off too.
create or replace function
  public.respond_academics_resource_request(
    p_request_id uuid, p_offer_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.academics_resource_requests%rowtype;
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request
    from public.academics_resource_requests
    where id = p_request_id for update;
  if not found or v_request.requester_id <> v_me
     or v_request.status <> 'open'
     or coalesce(p_action, '') not in ('accept', 'close') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'close' then
    update public.academics_resource_requests
      set status = 'closed', updated_at = now()
      where id = p_request_id;
    perform public.bump_lifetime_stat(
      'academics_resource_requests_closed');
    perform public.bump_daily_stat(
      'academics_resource_requests_closed');
    return jsonb_build_object('ok', true);
  end if;
  if not public.academics_resource_requests_enabled()
     or p_offer_id is null then
    return jsonb_build_object('ok', false);
  end if;
  update public.academics_resource_request_offers
    set status = 'accepted', updated_at = now()
    where id = p_offer_id and request_id = p_request_id
      and status = 'offered'
      and not exists (select 1 from public.user_blocks b
        where (b.blocker_id = v_me
               and b.blocked_id = offerer_id)
           or (b.blocker_id = offerer_id
               and b.blocked_id = v_me));
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('ok', false);
  end if;
  update public.academics_resource_requests
    set status = 'fulfilled', accepted_offer_id = p_offer_id,
        updated_at = now()
    where id = p_request_id;
  perform public.bump_lifetime_stat(
    'academics_resource_requests_fulfilled');
  perform public.bump_daily_stat(
    'academics_resource_requests_fulfilled');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_academics_resource_request(uuid, uuid, text)
  from public, anon;
grant execute on function
  public.respond_academics_resource_request(uuid, uuid, text)
  to authenticated;

-- Delete own request (offers cascade); works while off.
create or replace function
  public.delete_academics_resource_request(p_request_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.academics_resource_requests
    where id = p_request_id and requester_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_resource_requests_deleted');
  perform public.bump_daily_stat(
    'academics_resource_requests_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_resource_request(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_resource_request(uuid)
  to authenticated;

create or replace function
  public.admin_academics_resource_request_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'resourceRequestsOpenNow', (select count(*)
      from public.academics_resource_requests
      where status = 'open'),
    'resourceRequestsFulfilledNow', (select count(*)
      from public.academics_resource_requests
      where status = 'fulfilled'),
    'resourceRequestsClosedNow', (select count(*)
      from public.academics_resource_requests
      where status = 'closed'),
    'resourceRequestOffersNow', (select count(*)
      from public.academics_resource_request_offers),
    'resourceRequestsCreated', public.lifetime_stat(
      'academics_resource_requests_created'),
    'resourceRequestsCreatedToday', public.daily_stat(
      'academics_resource_requests_created'),
    'resourceRequestOffers', public.lifetime_stat(
      'academics_resource_request_offers'),
    'resourceRequestOffersToday', public.daily_stat(
      'academics_resource_request_offers'),
    'resourceRequestsFulfilled', public.lifetime_stat(
      'academics_resource_requests_fulfilled'),
    'resourceRequestsClosed', public.lifetime_stat(
      'academics_resource_requests_closed'),
    'resourceRequestOffersWithdrawn', public.lifetime_stat(
      'academics_resource_request_offers_withdrawn'),
    'resourceRequestsDeleted', public.lifetime_stat(
      'academics_resource_requests_deleted'),
    'resourceRequestsBoardViews', public.lifetime_stat(
      'academics_resource_requests_board_views'),
    'resourceRequestsBoardViewsToday', public.daily_stat(
      'academics_resource_requests_board_views'));
end;
$$;
revoke all on function
  public.admin_academics_resource_request_stats()
  from public, anon;
grant execute on function
  public.admin_academics_resource_request_stats()
  to authenticated;

-- Count one co-op status filter use; never which status.
create or replace function
  public.record_games_coop_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.games_coop_status_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_coop_status_filter_uses');
  perform public.bump_daily_stat(
    'games_coop_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_games_coop_status_filter()
  from public, anon;
grant execute on function public.record_games_coop_status_filter()
  to authenticated;

create or replace function
  public.admin_games_coop_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'coopStatusFilterUses', public.lifetime_stat(
      'games_coop_status_filter_uses'),
    'coopStatusFilterUsesToday', public.daily_stat(
      'games_coop_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_coop_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_coop_status_filter_stats()
  to authenticated;

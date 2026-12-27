-- Placements referral request board (v603 BIG) +
-- Coding pair sessions status filter (v603 SMALL).
-- Referral requests: signed-in Placements panel
-- labelled Referral requests. Post a request (company,
-- role, central type, optional validated job link,
-- deadline, note, optional validated resume link);
-- open requests are visible to signed-in people
-- (blocked pairs excluded) who can offer to refer with
-- a note. The requester accepts one offer (the rest
-- are declined), the accepted referrer marks referred,
-- the requester confirms/closes, either participant
-- cancels an accepted/referred request with a reason,
-- and after completion each participant keeps a
-- private note only they can see. Offer details are
-- participant-only (requester + that referrer), private
-- notes author-only, by RLS and RPC. No money, ratings,
-- public aggregate counts or reminders. The pair
-- status filter is display only in the v602 panel; only
-- a count of uses is recorded, never the status chosen.
-- Lifetime counters only grow. Bounds mirror
-- PLACEMENTS.referralRequests and
-- CODING.pairSessions.statusFilter.

insert into public.site_settings (key, value) values
  ('placements_referral_requests_enabled', 'true'),
  ('coding_pair_sessions_status_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_referral_requests_posted', 0),
  ('placement_referral_offers', 0),
  ('placement_referral_accepted', 0),
  ('placement_referral_declined', 0),
  ('placement_referral_referred', 0),
  ('placement_referral_completed', 0),
  ('placement_referral_cancelled', 0),
  ('placement_referral_closed', 0),
  ('placement_referral_private_notes_saved', 0),
  ('placement_referral_requests_views', 0),
  ('coding_pair_session_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_referral_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null
    references public.user_profiles (id) on delete cascade,
  company text not null
    check (char_length(btrim(company)) between 1 and 80),
  role text not null
    check (char_length(btrim(role)) between 1 and 80),
  job_type text not null
    check (job_type in ('Internship', 'Full-time',
      'Part-time', 'Contract', 'Other')),
  job_link text not null default ''
    check (char_length(job_link) <= 500
      and (job_link = ''
        or job_link ~* '^https?://[^[:space:]]+$')),
  resume_link text not null default ''
    check (char_length(resume_link) <= 500
      and (resume_link = ''
        or resume_link ~* '^https?://[^[:space:]]+$')),
  deadline date not null,
  note text not null default ''
    check (char_length(note) <= 500),
  status text not null default 'open'
    check (status in ('open', 'accepted', 'referred',
      'completed', 'cancelled', 'closed')),
  accepted_offer_id uuid,
  cancel_reason text not null default ''
    check (char_length(cancel_reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_referral_requests_status_idx
  on public.placement_referral_requests
    (status, deadline, created_at desc);
create index if not exists
  placement_referral_requests_requester_idx
  on public.placement_referral_requests
    (requester_id, created_at desc);

create table if not exists
  public.placement_referral_offers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.placement_referral_requests (id)
    on delete cascade,
  referrer_id uuid not null
    references public.user_profiles (id) on delete cascade,
  note text not null default ''
    check (char_length(note) <= 500),
  status text not null default 'offered'
    check (status in ('offered', 'accepted', 'declined',
      'withdrawn', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists
  placement_referral_offers_live_idx
  on public.placement_referral_offers
    (request_id, referrer_id)
  where status in ('offered', 'accepted');
create index if not exists
  placement_referral_offers_referrer_idx
  on public.placement_referral_offers
    (referrer_id, created_at desc);

-- Private notes live apart so RLS keeps each note
-- author-only: the other participant can never read
-- it, even directly.
create table if not exists
  public.placement_referral_private_notes (
  request_id uuid not null
    references public.placement_referral_requests (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  note text not null
    check (char_length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (request_id, author_id)
);

alter table public.placement_referral_requests
  enable row level security;
revoke all on public.placement_referral_requests
  from public, anon, authenticated;
grant select on public.placement_referral_requests
  to authenticated;
alter table public.placement_referral_offers
  enable row level security;
revoke all on public.placement_referral_offers
  from public, anon, authenticated;
grant select on public.placement_referral_offers
  to authenticated;
alter table public.placement_referral_private_notes
  enable row level security;
revoke all on public.placement_referral_private_notes
  from public, anon, authenticated;
grant select on public.placement_referral_private_notes
  to authenticated;

-- Open requests are signed-in visible unless a block
-- runs either way with the requester; my own requests
-- and ones I offered on always stay visible to me.
-- Security-definer helpers keep RLS non-recursive
-- (requests and offers policies reference each other).
create or replace function
  public.placement_referral_has_offer(p_request uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.placement_referral_offers o
    where o.request_id = p_request
      and o.referrer_id = (select auth.uid()));
$$;
revoke all on function
  public.placement_referral_has_offer(uuid)
  from public, anon, authenticated;
grant execute on function
  public.placement_referral_has_offer(uuid)
  to authenticated;
create or replace function
  public.placement_referral_is_requester(p_request uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.placement_referral_requests r
    where r.id = p_request
      and r.requester_id = (select auth.uid()));
$$;
revoke all on function
  public.placement_referral_is_requester(uuid)
  from public, anon, authenticated;
grant execute on function
  public.placement_referral_is_requester(uuid)
  to authenticated;
create or replace function
  public.placement_referral_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function
  public.placement_referral_blocked(uuid)
  from public, anon, authenticated;
grant execute on function
  public.placement_referral_blocked(uuid)
  to authenticated;

drop policy if exists "Referral requests visible"
  on public.placement_referral_requests;
create policy "Referral requests visible"
  on public.placement_referral_requests
  for select to authenticated
  using (requester_id = (select auth.uid())
    or public.placement_referral_has_offer(id)
    or (status = 'open'
      and not public.placement_referral_blocked(
        requester_id)));
-- Offer details only for the requester and that
-- offer's referrer.
drop policy if exists "Referral offers participant"
  on public.placement_referral_offers;
create policy "Referral offers participant"
  on public.placement_referral_offers
  for select to authenticated
  using (referrer_id = (select auth.uid())
    or public.placement_referral_is_requester(
      request_id));
drop policy if exists "Referral private notes author"
  on public.placement_referral_private_notes;
create policy "Referral private notes author"
  on public.placement_referral_private_notes
  for select to authenticated
  using (author_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_referral_requests') then
    alter publication supabase_realtime
      add table public.placement_referral_requests;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_referral_offers') then
    alter publication supabase_realtime
      add table public.placement_referral_offers;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_referral_private_notes') then
    alter publication supabase_realtime
      add table public.placement_referral_private_notes;
  end if;
end $$;

create or replace function
  public.placement_referral_requests_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_referral_requests_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placement_referral_requests_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_pair_session_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_pair_sessions_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_pair_sessions_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_pair_session_status_filter_enabled()
  from public, anon, authenticated;

-- Board read: open requests (blocked pairs excluded),
-- my own, and ones I offered on. Offers come back only
-- where I am the requester (all of them) or the
-- referrer (only mine); my private note only mine.
-- While off, everything still returns so declining,
-- withdrawing, closing, cancelling and notes are
-- never trapped.
create or replace function
  public.my_placement_referral_requests(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placement_referral_requests_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'placement_referral_requests_views');
    perform public.bump_daily_stat(
      'placement_referral_requests_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id, 'company', r.company,
          'role', r.role, 'jobType', r.job_type,
          'jobLink', r.job_link,
          'resumeLink', r.resume_link,
          'deadline', r.deadline, 'note', r.note,
          'status', r.status,
          'cancelReason', case
            when r.requester_id = v_me
              or exists (select 1
                from public.placement_referral_offers ao
                where ao.id = r.accepted_offer_id
                  and ao.referrer_id = v_me)
            then r.cancel_reason else '' end,
          'requesterUsername',
            coalesce(rp.username, ''),
          'mine', r.requester_id = v_me,
          'referring', exists (select 1
            from public.placement_referral_offers mo
            where mo.request_id = r.id
              and mo.referrer_id = v_me
              and mo.status in
                ('offered', 'accepted')),
          'acceptedReferrer', r.accepted_offer_id
            is not null and exists (select 1
              from public.placement_referral_offers ao
              where ao.id = r.accepted_offer_id
                and ao.referrer_id = v_me),
          'expired', r.status = 'open'
            and r.deadline < (now() at time zone
              'Asia/Kolkata')::date,
          'myPrivateNote', coalesce((
            select n.note
            from public.placement_referral_private_notes n
            where n.request_id = r.id
              and n.author_id = v_me), ''),
          'offers', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', o.id, 'note', o.note,
                'status', o.status,
                'referrerUsername',
                  coalesce(op.username, ''),
                'mine', o.referrer_id = v_me,
                'createdAt', o.created_at)
              order by o.created_at, o.id)
            from public.placement_referral_offers o
            join public.user_profiles op
              on op.id = o.referrer_id
            where o.request_id = r.id
              and (r.requester_id = v_me
                or o.referrer_id = v_me)),
            '[]'::jsonb),
          'createdAt', r.created_at)
        order by r.deadline, r.created_at desc, r.id)
      from public.placement_referral_requests r
      join public.user_profiles rp
        on rp.id = r.requester_id
      where r.requester_id = v_me
         or exists (select 1
              from public.placement_referral_offers mo
              where mo.request_id = r.id
                and mo.referrer_id = v_me)
         or (r.status = 'open'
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
  public.my_placement_referral_requests(boolean)
  from public, anon;
grant execute on function
  public.my_placement_referral_requests(boolean)
  to authenticated;

-- Post a request: central type, optional validated
-- links, deadline today..+90 days (IST), open cap.
create or replace function
  public.post_placement_referral_request(
    p_company text, p_role text, p_job_type text,
    p_job_link text default '',
    p_resume_link text default '',
    p_deadline date default null,
    p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placement_referral_requests_enabled()
     or char_length(btrim(coalesce(p_company, '')))
          not between 1 and 80
     or char_length(btrim(coalesce(p_role, '')))
          not between 1 and 80
     or coalesce(p_job_type, '') not in
          ('Internship', 'Full-time', 'Part-time',
           'Contract', 'Other')
     or char_length(btrim(coalesce(p_job_link, ''))) > 500
     or (btrim(coalesce(p_job_link, '')) <> ''
         and btrim(p_job_link)
             !~* '^https?://[^[:space:]]+$')
     or char_length(btrim(coalesce(p_resume_link, '')))
          > 500
     or (btrim(coalesce(p_resume_link, '')) <> ''
         and btrim(p_resume_link)
             !~* '^https?://[^[:space:]]+$')
     or p_deadline is null
     or p_deadline < v_today
     or p_deadline > v_today + 90
     or char_length(btrim(coalesce(p_note, ''))) > 500
     or (select count(*)
          from public.placement_referral_requests r
          where r.requester_id = v_me
            and r.status in
              ('open', 'accepted', 'referred')) >= 20
  then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.placement_referral_requests (
    requester_id, company, role, job_type, job_link,
    resume_link, deadline, note)
  values (v_me, btrim(p_company), btrim(p_role),
    p_job_type, btrim(coalesce(p_job_link, '')),
    btrim(coalesce(p_resume_link, '')), p_deadline,
    btrim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'placement_referral_requests_posted');
  perform public.bump_daily_stat(
    'placement_referral_requests_posted');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.post_placement_referral_request(
    text, text, text, text, text, date, text)
  from public, anon;
grant execute on function
  public.post_placement_referral_request(
    text, text, text, text, text, date, text)
  to authenticated;

-- Offer to refer on someone else's open, unexpired
-- request; blocked pairs and duplicate live offers
-- excluded.
create or replace function
  public.offer_placement_referral(
    p_request_id uuid, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.placement_referral_requests%rowtype;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request
    from public.placement_referral_requests
    where id = p_request_id for update;
  if not found
     or not public.placement_referral_requests_enabled()
     or v_request.status <> 'open'
     or v_request.requester_id = v_me
     or v_request.deadline < (now() at time zone
          'Asia/Kolkata')::date
     or char_length(btrim(coalesce(p_note, ''))) > 500
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id =
                   v_request.requester_id)
             or (b.blocker_id = v_request.requester_id
                 and b.blocked_id = v_me))
     or exists (select 1
          from public.placement_referral_offers o
          where o.request_id = p_request_id
            and o.referrer_id = v_me
            and o.status in ('offered', 'accepted'))
  then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.placement_referral_offers (
    request_id, referrer_id, note)
  values (p_request_id, v_me,
    btrim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'placement_referral_offers');
  perform public.bump_daily_stat(
    'placement_referral_offers');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.offer_placement_referral(uuid, text)
  from public, anon;
grant execute on function
  public.offer_placement_referral(uuid, text)
  to authenticated;

-- Requester accepts one offered offer (every other
-- live offer is declined, request moves to accepted)
-- or declines one; the referrer withdraws their own.
-- Decline/withdraw work while off.
create or replace function
  public.respond_placement_referral_offer(
    p_offer_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_offer public.placement_referral_offers%rowtype;
  v_request public.placement_referral_requests%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_offer
    from public.placement_referral_offers
    where id = p_offer_id for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_request
    from public.placement_referral_requests
    where id = v_offer.request_id for update;
  if coalesce(p_action, '') not in
       ('accept', 'decline', 'withdraw')
     or v_offer.status <> 'offered'
     or v_request.status <> 'open' then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' then
    if not public.placement_referral_requests_enabled()
       or v_request.requester_id <> v_me
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id =
                     v_offer.referrer_id)
               or (b.blocker_id = v_offer.referrer_id
                   and b.blocked_id = v_me)) then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_offers
      set status = 'declined', updated_at = now()
      where request_id = v_request.id
        and id <> p_offer_id and status = 'offered';
    update public.placement_referral_offers
      set status = 'accepted', updated_at = now()
      where id = p_offer_id;
    update public.placement_referral_requests
      set status = 'accepted',
          accepted_offer_id = p_offer_id,
          updated_at = now()
      where id = v_request.id;
    perform public.bump_lifetime_stat(
      'placement_referral_accepted');
    perform public.bump_daily_stat(
      'placement_referral_accepted');
  elsif p_action = 'decline' then
    if v_request.requester_id <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_offers
      set status = 'declined', updated_at = now()
      where id = p_offer_id;
    perform public.bump_lifetime_stat(
      'placement_referral_declined');
    perform public.bump_daily_stat(
      'placement_referral_declined');
  else
    if v_offer.referrer_id <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_offers
      set status = 'withdrawn', updated_at = now()
      where id = p_offer_id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_placement_referral_offer(uuid, text)
  from public, anon;
grant execute on function
  public.respond_placement_referral_offer(uuid, text)
  to authenticated;

-- Referrer marks referred (from accepted), requester
-- confirms (from referred, or closes an open request),
-- either participant cancels accepted/referred with a
-- reason. Close/cancel work while off.
create or replace function
  public.update_placement_referral_request(
    p_request_id uuid, p_action text,
    p_reason text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_request public.placement_referral_requests%rowtype;
  v_referrer uuid;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_request
    from public.placement_referral_requests
    where id = p_request_id for update;
  if not found
     or coalesce(p_action, '') not in
          ('referred', 'confirm', 'close', 'cancel') then
    return jsonb_build_object('ok', false);
  end if;
  select o.referrer_id into v_referrer
    from public.placement_referral_offers o
    where o.id = v_request.accepted_offer_id;
  if p_action = 'referred' then
    if not public.placement_referral_requests_enabled()
       or v_request.status <> 'accepted'
       or v_referrer is distinct from v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_requests
      set status = 'referred', updated_at = now()
      where id = p_request_id;
    v_stat := 'placement_referral_referred';
  elsif p_action = 'confirm' then
    if not public.placement_referral_requests_enabled()
       or v_request.status <> 'referred'
       or v_request.requester_id <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_requests
      set status = 'completed', updated_at = now()
      where id = p_request_id;
    v_stat := 'placement_referral_completed';
  elsif p_action = 'close' then
    if v_request.status <> 'open'
       or v_request.requester_id <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_offers
      set status = 'declined', updated_at = now()
      where request_id = p_request_id
        and status = 'offered';
    update public.placement_referral_requests
      set status = 'closed', updated_at = now()
      where id = p_request_id;
    v_stat := 'placement_referral_closed';
  else
    if v_request.status not in ('accepted', 'referred')
       or (v_request.requester_id <> v_me
           and v_referrer is distinct from v_me)
       or char_length(btrim(coalesce(p_reason, '')))
            not between 1 and 300 then
      return jsonb_build_object('ok', false);
    end if;
    update public.placement_referral_offers
      set status = 'cancelled', updated_at = now()
      where id = v_request.accepted_offer_id;
    update public.placement_referral_requests
      set status = 'cancelled',
          cancel_reason = btrim(p_reason),
          updated_at = now()
      where id = p_request_id;
    v_stat := 'placement_referral_cancelled';
  end if;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.update_placement_referral_request(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.update_placement_referral_request(
    uuid, text, text)
  to authenticated;

-- Save my private note after completion (requester or
-- accepted referrer, author-only, empty clears).
-- Works while off so notes are never trapped.
create or replace function
  public.save_placement_referral_private_note(
    p_request_id uuid, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(coalesce(p_note, '')) > 2000
     or not exists (select 1
          from public.placement_referral_requests r
          where r.id = p_request_id
            and r.status = 'completed'
            and (r.requester_id = v_me
              or exists (select 1
                from public.placement_referral_offers o
                where o.id = r.accepted_offer_id
                  and o.referrer_id = v_me))) then
    return jsonb_build_object('ok', false);
  end if;
  if btrim(coalesce(p_note, '')) = '' then
    delete from public.placement_referral_private_notes
      where request_id = p_request_id
        and author_id = v_me;
    return jsonb_build_object('ok', true);
  end if;
  insert into public.placement_referral_private_notes (
    request_id, author_id, note)
  values (p_request_id, v_me, btrim(p_note))
  on conflict (request_id, author_id) do update
    set note = excluded.note, updated_at = now();
  perform public.bump_lifetime_stat(
    'placement_referral_private_notes_saved');
  perform public.bump_daily_stat(
    'placement_referral_private_notes_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_placement_referral_private_note(uuid, text)
  from public, anon;
grant execute on function
  public.save_placement_referral_private_note(uuid, text)
  to authenticated;

create or replace function
  public.admin_placement_referral_request_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'referralRequestsOpenNow', (select count(*)
      from public.placement_referral_requests
      where status = 'open'),
    'referralRequestsAcceptedNow', (select count(*)
      from public.placement_referral_requests
      where status = 'accepted'),
    'referralRequestsReferredNow', (select count(*)
      from public.placement_referral_requests
      where status = 'referred'),
    'referralRequestsCompletedNow', (select count(*)
      from public.placement_referral_requests
      where status = 'completed'),
    'referralRequestsPosted', public.lifetime_stat(
      'placement_referral_requests_posted'),
    'referralRequestsPostedToday', public.daily_stat(
      'placement_referral_requests_posted'),
    'referralOffers', public.lifetime_stat(
      'placement_referral_offers'),
    'referralAccepted', public.lifetime_stat(
      'placement_referral_accepted'),
    'referralDeclined', public.lifetime_stat(
      'placement_referral_declined'),
    'referralReferred', public.lifetime_stat(
      'placement_referral_referred'),
    'referralCompleted', public.lifetime_stat(
      'placement_referral_completed'),
    'referralCancelled', public.lifetime_stat(
      'placement_referral_cancelled'),
    'referralClosed', public.lifetime_stat(
      'placement_referral_closed'),
    'referralPrivateNotesSaved', public.lifetime_stat(
      'placement_referral_private_notes_saved'),
    'referralRequestsViews', public.lifetime_stat(
      'placement_referral_requests_views'),
    'referralRequestsViewsToday', public.daily_stat(
      'placement_referral_requests_views'));
end;
$$;
revoke all on function
  public.admin_placement_referral_request_stats()
  from public, anon;
grant execute on function
  public.admin_placement_referral_request_stats()
  to authenticated;

-- Count one pair status filter use; never the status.
create or replace function
  public.record_coding_pair_session_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .coding_pair_session_status_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_pair_session_status_filter_uses');
  perform public.bump_daily_stat(
    'coding_pair_session_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_pair_session_status_filter()
  from public, anon;
grant execute on function
  public.record_coding_pair_session_status_filter()
  to authenticated;

create or replace function
  public.admin_coding_pair_session_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'pairSessionStatusFilterUses', public.lifetime_stat(
      'coding_pair_session_status_filter_uses'),
    'pairSessionStatusFilterUsesToday',
      public.daily_stat(
        'coding_pair_session_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_pair_session_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_pair_session_status_filter_stats()
  to authenticated;

-- Pair panel read (v603 SMALL): same v602 payload
-- plus whether the status filter is on, so the
-- filter row hides while its toggle (or pair
-- sessions) is off.
create or replace function
  public.my_coding_pair_sessions(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.coding_pair_sessions_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'coding_pair_sessions_views');
    perform public.bump_daily_stat(
      'coding_pair_sessions_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'statusFilterEnabled',
      public.coding_pair_session_status_filter_enabled(),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id, 'topic', s.topic,
          'link', s.problem_link, 'note', s.note,
          'preferredAt', s.preferred_at,
          'scheduledAt', s.scheduled_at,
          'durationMinutes', s.duration_minutes,
          'status', s.status,
          'requesterUsername', coalesce(rp.username, ''),
          'partnerUsername', coalesce(pp.username, ''),
          'mine', s.requester_id = v_me,
          'partner', s.partner_id = v_me,
          'sharedNotes', s.shared_notes,
          'myPrivateNote', coalesce((
            select n.note
            from public.coding_pair_session_private_notes n
            where n.session_id = s.id
              and n.author_id = v_me), ''),
          'checklist', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', c.id, 'body', c.body, 'done', c.done)
              order by c.created_at, c.id)
            from public.coding_pair_session_checklist c
            where c.session_id = s.id), '[]'::jsonb),
          'createdAt', s.created_at)
        order by s.created_at desc, s.id)
      from public.coding_pair_sessions s
      join public.user_profiles rp on rp.id = s.requester_id
      join public.user_profiles pp on pp.id = s.partner_id
      where s.requester_id = v_me or s.partner_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_pair_sessions(boolean)
  from public, anon;
grant execute on function
  public.my_coding_pair_sessions(boolean)
  to authenticated;

-- Coding pair programming sessions (v602 BIG) + Jam
-- next-theme vote option search (v602 SMALL). Pair
-- sessions: signed-in Coding panel labelled Pair
-- sessions, distinct from code review and contest
-- teams. Request a session from a specific @username
-- (topic, optional validated http/https problem link,
-- date/time within 90 days, central duration, note);
-- partner accepts, declines or reschedules (requester
-- accepts the new time or cancels), either cancels,
-- either marks completed. Accepted/completed sessions
-- share a checklist and shared plain-text notes both
-- participants can edit; each side's private takeaway
-- note lives in an author-only table. Participant-only
-- RLS/RPCs, blocked excluded, @username labels, no
-- ratings/public aggregate counts/reminders/calls.
-- Vote option search is display only in the v601 vote
-- panel; only a count of settled searches is recorded,
-- never the query. Lifetime counters only grow. Bounds
-- mirror CODING.pairSessions and
-- LISTENING.themeSession.nextVote.optionSearch.

insert into public.site_settings (key, value) values
  ('coding_pair_sessions_enabled', 'true'),
  ('jam_theme_vote_option_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_pair_sessions_requested', 0),
  ('coding_pair_sessions_accepted', 0),
  ('coding_pair_sessions_declined', 0),
  ('coding_pair_sessions_rescheduled', 0),
  ('coding_pair_sessions_cancelled', 0),
  ('coding_pair_sessions_completed', 0),
  ('coding_pair_session_checklist_added', 0),
  ('coding_pair_session_checklist_done', 0),
  ('coding_pair_session_shared_notes_saved', 0),
  ('coding_pair_session_private_notes_saved', 0),
  ('coding_pair_sessions_views', 0),
  ('jam_theme_vote_option_searches', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_pair_sessions (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null
    references public.user_profiles (id) on delete cascade,
  partner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  topic text not null
    check (char_length(btrim(topic)) between 1 and 120),
  problem_link text not null default ''
    check (char_length(problem_link) <= 500
      and (problem_link = ''
        or problem_link ~* '^https?://[^[:space:]]+$')),
  note text not null default ''
    check (char_length(note) <= 500),
  preferred_at timestamptz not null,
  scheduled_at timestamptz,
  duration_minutes integer not null default 60
    check (duration_minutes in (30, 60, 90, 120)),
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'declined',
      'rescheduled', 'cancelled', 'completed')),
  shared_notes text not null default ''
    check (char_length(shared_notes) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> partner_id)
);
create index if not exists coding_pair_sessions_requester_idx
  on public.coding_pair_sessions
    (requester_id, created_at desc);
create index if not exists coding_pair_sessions_partner_idx
  on public.coding_pair_sessions
    (partner_id, created_at desc);

create table if not exists
  public.coding_pair_session_checklist (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.coding_pair_sessions (id)
    on delete cascade,
  body text not null
    check (char_length(btrim(body)) between 1 and 200),
  done boolean not null default false,
  created_by uuid not null
    references public.user_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_pair_session_checklist_session_idx
  on public.coding_pair_session_checklist
    (session_id, created_at);

-- Private takeaways live apart from the session row so
-- RLS can keep each note author-only: the other
-- participant can never read it, even directly.
create table if not exists
  public.coding_pair_session_private_notes (
  session_id uuid not null
    references public.coding_pair_sessions (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  note text not null
    check (char_length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (session_id, author_id)
);

alter table public.coding_pair_sessions
  enable row level security;
revoke all on public.coding_pair_sessions
  from public, anon, authenticated;
grant select on public.coding_pair_sessions
  to authenticated;
alter table public.coding_pair_session_checklist
  enable row level security;
revoke all on public.coding_pair_session_checklist
  from public, anon, authenticated;
grant select on public.coding_pair_session_checklist
  to authenticated;
alter table public.coding_pair_session_private_notes
  enable row level security;
revoke all on public.coding_pair_session_private_notes
  from public, anon, authenticated;
grant select on public.coding_pair_session_private_notes
  to authenticated;

drop policy if exists "Pair sessions participant"
  on public.coding_pair_sessions;
create policy "Pair sessions participant"
  on public.coding_pair_sessions
  for select to authenticated
  using (requester_id = (select auth.uid())
    or partner_id = (select auth.uid()));
drop policy if exists "Pair session checklist participant"
  on public.coding_pair_session_checklist;
create policy "Pair session checklist participant"
  on public.coding_pair_session_checklist
  for select to authenticated
  using (exists (select 1
    from public.coding_pair_sessions s
    where s.id = session_id
      and (s.requester_id = (select auth.uid())
        or s.partner_id = (select auth.uid()))));
drop policy if exists "Pair session private notes author"
  on public.coding_pair_session_private_notes;
create policy "Pair session private notes author"
  on public.coding_pair_session_private_notes
  for select to authenticated
  using (author_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'coding_pair_sessions') then
    alter publication supabase_realtime
      add table public.coding_pair_sessions;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_pair_session_checklist') then
    alter publication supabase_realtime
      add table public.coding_pair_session_checklist;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_pair_session_private_notes') then
    alter publication supabase_realtime
      add table public.coding_pair_session_private_notes;
  end if;
end $$;

create or replace function
  public.coding_pair_sessions_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_pair_sessions_enabled'
      and value = 'false');
$$;
revoke all on function public.coding_pair_sessions_enabled()
  from public, anon, authenticated;

create or replace function
  public.jam_theme_vote_option_search_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_theme_vote_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_theme_vote_option_search_enabled'
        and value = 'false');
$$;
revoke all on function
  public.jam_theme_vote_option_search_enabled()
  from public, anon, authenticated;

-- Panel read: only sessions I take part in, with the
-- shared checklist/notes and only my own private
-- takeaway. While off, my sessions still return so
-- declining, cancelling and notes are never trapped.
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

-- Request a session from a specific person by
-- @username; future time within 90 days, central
-- duration, blocked and self excluded, open cap.
create or replace function
  public.request_coding_pair_session(
    p_partner_username text, p_topic text,
    p_link text default '', p_note text default '',
    p_preferred_at timestamptz default null,
    p_duration_minutes integer default 60)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_partner uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_partner
    from public.user_profiles p
    where lower(p.username) =
            lower(btrim(coalesce(p_partner_username, '')))
      and p.is_active = true and p.is_discoverable = true;
  if v_partner is null or v_partner = v_me
     or not public.coding_pair_sessions_enabled()
     or char_length(btrim(coalesce(p_topic, '')))
          not between 1 and 120
     or char_length(btrim(coalesce(p_link, ''))) > 500
     or (btrim(coalesce(p_link, '')) <> ''
         and btrim(p_link) !~* '^https?://[^[:space:]]+$')
     or char_length(btrim(coalesce(p_note, ''))) > 500
     or p_preferred_at is null
     or p_preferred_at <= now()
     or p_preferred_at > now() + interval '90 days'
     or coalesce(p_duration_minutes, 0)
          not in (30, 60, 90, 120)
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_partner)
             or (b.blocker_id = v_partner
                 and b.blocked_id = v_me))
     or (select count(*) from public.coding_pair_sessions s
          where s.requester_id = v_me
            and s.status in
              ('requested', 'accepted', 'rescheduled')) >= 20
  then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_pair_sessions (
    requester_id, partner_id, topic, problem_link, note,
    preferred_at, duration_minutes)
  values (v_me, v_partner, btrim(p_topic),
    btrim(coalesce(p_link, '')), btrim(coalesce(p_note, '')),
    p_preferred_at, p_duration_minutes)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'coding_pair_sessions_requested');
  perform public.bump_daily_stat(
    'coding_pair_sessions_requested');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.request_coding_pair_session(
    text, text, text, text, timestamptz, integer)
  from public, anon;
grant execute on function
  public.request_coding_pair_session(
    text, text, text, text, timestamptz, integer)
  to authenticated;

-- Accept (partner from requested, requester from
-- rescheduled), decline (partner), reschedule (partner,
-- new future time), cancel (either), complete (either
-- from accepted). Decline and cancel work while off.
create or replace function
  public.respond_coding_pair_session(
    p_session_id uuid, p_action text,
    p_scheduled_at timestamptz default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_session public.coding_pair_sessions%rowtype;
  v_enabled boolean := public.coding_pair_sessions_enabled();
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_session
    from public.coding_pair_sessions
    where id = p_session_id for update;
  if not found
     or (v_session.requester_id <> v_me
         and v_session.partner_id <> v_me)
     or coalesce(p_action, '') not in
          ('accept', 'decline', 'reschedule', 'cancel',
           'complete') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' then
    if not v_enabled
       or not ((v_session.partner_id = v_me
                and v_session.status = 'requested')
            or (v_session.requester_id = v_me
                and v_session.status = 'rescheduled')) then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_pair_sessions
      set status = 'accepted',
          scheduled_at = coalesce(scheduled_at, preferred_at),
          updated_at = now()
      where id = p_session_id;
    v_stat := 'coding_pair_sessions_accepted';
  elsif p_action = 'decline' then
    if v_session.partner_id <> v_me
       or v_session.status not in ('requested', 'rescheduled') then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_pair_sessions
      set status = 'declined', updated_at = now()
      where id = p_session_id;
    v_stat := 'coding_pair_sessions_declined';
  elsif p_action = 'reschedule' then
    if not v_enabled or v_session.partner_id <> v_me
       or v_session.status not in ('requested', 'accepted')
       or p_scheduled_at is null
       or p_scheduled_at <= now()
       or p_scheduled_at > now() + interval '90 days' then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_pair_sessions
      set status = 'rescheduled',
          scheduled_at = p_scheduled_at, updated_at = now()
      where id = p_session_id;
    v_stat := 'coding_pair_sessions_rescheduled';
  elsif p_action = 'cancel' then
    if v_session.status not in
         ('requested', 'accepted', 'rescheduled') then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_pair_sessions
      set status = 'cancelled', updated_at = now()
      where id = p_session_id;
    v_stat := 'coding_pair_sessions_cancelled';
  else
    if not v_enabled or v_session.status <> 'accepted' then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_pair_sessions
      set status = 'completed', updated_at = now()
      where id = p_session_id;
    v_stat := 'coding_pair_sessions_completed';
  end if;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_coding_pair_session(uuid, text, timestamptz)
  from public, anon;
grant execute on function
  public.respond_coding_pair_session(uuid, text, timestamptz)
  to authenticated;

-- Shared checklist: either participant adds (while on),
-- ticks/unticks and removes on accepted/completed
-- sessions. Tick/remove work while off.
create or replace function
  public.add_coding_pair_session_checklist(
    p_session_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_pair_sessions_enabled()
     or char_length(btrim(coalesce(p_body, '')))
          not between 1 and 200
     or not exists (select 1
          from public.coding_pair_sessions s
          where s.id = p_session_id
            and (s.requester_id = v_me
              or s.partner_id = v_me)
            and s.status in ('accepted', 'completed'))
     or (select count(*)
          from public.coding_pair_session_checklist c
          where c.session_id = p_session_id) >= 50 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_pair_session_checklist (
    session_id, body, created_by)
  values (p_session_id, btrim(p_body), v_me)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'coding_pair_session_checklist_added');
  perform public.bump_daily_stat(
    'coding_pair_session_checklist_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_coding_pair_session_checklist(uuid, text)
  from public, anon;
grant execute on function
  public.add_coding_pair_session_checklist(uuid, text)
  to authenticated;

create or replace function
  public.set_coding_pair_session_checklist(
    p_item_id uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select c.done into v_was
    from public.coding_pair_session_checklist c
    join public.coding_pair_sessions s
      on s.id = c.session_id
    where c.id = p_item_id
      and (s.requester_id = v_me or s.partner_id = v_me)
      and s.status in ('accepted', 'completed')
    for update of c;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  update public.coding_pair_session_checklist
    set done = coalesce(p_done, false), updated_at = now()
    where id = p_item_id;
  if coalesce(p_done, false) and not v_was then
    perform public.bump_lifetime_stat(
      'coding_pair_session_checklist_done');
    perform public.bump_daily_stat(
      'coding_pair_session_checklist_done');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.set_coding_pair_session_checklist(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_coding_pair_session_checklist(uuid, boolean)
  to authenticated;

create or replace function
  public.delete_coding_pair_session_checklist(
    p_item_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.coding_pair_session_checklist c
    using public.coding_pair_sessions s
    where c.id = p_item_id and s.id = c.session_id
      and (s.requester_id = v_me or s.partner_id = v_me)
      and s.status in ('accepted', 'completed');
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_pair_session_checklist(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_pair_session_checklist(uuid)
  to authenticated;

-- Save shared notes (either participant, plain text,
-- empty clears). Works while off so notes are never
-- trapped.
create or replace function
  public.save_coding_pair_session_shared_notes(
    p_session_id uuid, p_notes text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(coalesce(p_notes, '')) > 4000
     or not exists (select 1
          from public.coding_pair_sessions s
          where s.id = p_session_id
            and (s.requester_id = v_me
              or s.partner_id = v_me)
            and s.status in ('accepted', 'completed')) then
    return jsonb_build_object('ok', false);
  end if;
  update public.coding_pair_sessions
    set shared_notes = coalesce(p_notes, ''),
        updated_at = now()
    where id = p_session_id;
  if btrim(coalesce(p_notes, '')) <> '' then
    perform public.bump_lifetime_stat(
      'coding_pair_session_shared_notes_saved');
    perform public.bump_daily_stat(
      'coding_pair_session_shared_notes_saved');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_coding_pair_session_shared_notes(uuid, text)
  from public, anon;
grant execute on function
  public.save_coding_pair_session_shared_notes(uuid, text)
  to authenticated;

-- Save my private takeaway (author-only, empty
-- clears). Works while off.
create or replace function
  public.save_coding_pair_session_private_note(
    p_session_id uuid, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(coalesce(p_note, '')) > 2000
     or not exists (select 1
          from public.coding_pair_sessions s
          where s.id = p_session_id
            and (s.requester_id = v_me
              or s.partner_id = v_me)
            and s.status in ('accepted', 'completed')) then
    return jsonb_build_object('ok', false);
  end if;
  if btrim(coalesce(p_note, '')) = '' then
    delete from public.coding_pair_session_private_notes
      where session_id = p_session_id and author_id = v_me;
    return jsonb_build_object('ok', true);
  end if;
  insert into public.coding_pair_session_private_notes (
    session_id, author_id, note)
  values (p_session_id, v_me, btrim(p_note))
  on conflict (session_id, author_id) do update
    set note = excluded.note, updated_at = now();
  perform public.bump_lifetime_stat(
    'coding_pair_session_private_notes_saved');
  perform public.bump_daily_stat(
    'coding_pair_session_private_notes_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_coding_pair_session_private_note(uuid, text)
  from public, anon;
grant execute on function
  public.save_coding_pair_session_private_note(uuid, text)
  to authenticated;

create or replace function
  public.admin_coding_pair_session_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'pairSessionsRequestedNow', (select count(*)
      from public.coding_pair_sessions
      where status = 'requested'),
    'pairSessionsAcceptedNow', (select count(*)
      from public.coding_pair_sessions
      where status = 'accepted'),
    'pairSessionsCompletedNow', (select count(*)
      from public.coding_pair_sessions
      where status = 'completed'),
    'pairSessionsRequested', public.lifetime_stat(
      'coding_pair_sessions_requested'),
    'pairSessionsRequestedToday', public.daily_stat(
      'coding_pair_sessions_requested'),
    'pairSessionsAccepted', public.lifetime_stat(
      'coding_pair_sessions_accepted'),
    'pairSessionsDeclined', public.lifetime_stat(
      'coding_pair_sessions_declined'),
    'pairSessionsRescheduled', public.lifetime_stat(
      'coding_pair_sessions_rescheduled'),
    'pairSessionsCancelled', public.lifetime_stat(
      'coding_pair_sessions_cancelled'),
    'pairSessionsCompleted', public.lifetime_stat(
      'coding_pair_sessions_completed'),
    'pairSessionChecklistAdded', public.lifetime_stat(
      'coding_pair_session_checklist_added'),
    'pairSessionChecklistDone', public.lifetime_stat(
      'coding_pair_session_checklist_done'),
    'pairSessionSharedNotesSaved', public.lifetime_stat(
      'coding_pair_session_shared_notes_saved'),
    'pairSessionPrivateNotesSaved', public.lifetime_stat(
      'coding_pair_session_private_notes_saved'),
    'pairSessionsViews', public.lifetime_stat(
      'coding_pair_sessions_views'),
    'pairSessionsViewsToday', public.daily_stat(
      'coding_pair_sessions_views'));
end;
$$;
revoke all on function
  public.admin_coding_pair_session_stats()
  from public, anon;
grant execute on function
  public.admin_coding_pair_session_stats()
  to authenticated;

-- Count one settled vote option search; never the query.
create or replace function
  public.record_jam_theme_vote_option_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.jam_theme_vote_option_search_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_theme_vote_option_searches');
  perform public.bump_daily_stat(
    'jam_theme_vote_option_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_theme_vote_option_search()
  from public, anon;
grant execute on function
  public.record_jam_theme_vote_option_search()
  to authenticated;

create or replace function
  public.admin_jam_theme_vote_option_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamThemeVoteOptionSearches', public.lifetime_stat(
      'jam_theme_vote_option_searches'),
    'jamThemeVoteOptionSearchesToday', public.daily_stat(
      'jam_theme_vote_option_searches'));
end;
$$;
revoke all on function
  public.admin_jam_theme_vote_option_search_stats()
  from public, anon;
grant execute on function
  public.admin_jam_theme_vote_option_search_stats()
  to authenticated;

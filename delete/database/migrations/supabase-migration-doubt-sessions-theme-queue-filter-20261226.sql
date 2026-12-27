-- Academics doubt session booking (v585 BIG) + Jam theme
-- queue filter (v585 SMALL). Doubt sessions: signed-in
-- Academics panel, distinct from study partner matching
-- and resource requests. Helpers opt in with subjects /
-- topics they can help with plus availability windows as
-- plain text; a learner requests a session from a
-- specific helper by @username (subject, topic, question
-- note, preferred date/time). Helper accepts, declines
-- or reschedules (learner accepts the new time or
-- cancels), either side cancels, helper marks completed,
-- each side saves private notes only they can see
-- (separate author-only notes table). Helper listings
-- signed-in visible opt-in, session details
-- participant-only, blocked excluded, @username labels,
-- no ratings/scores/public aggregate counts/reminders/
-- calls. Filter: plain All/Fits theme/Not tagged above
-- the Jam queue while a theme is set; display only, only
-- a count of uses is recorded. Lifetime counters only
-- grow. Bounds mirror ACADEMICS.doubtSessions and
-- LISTENING.themeSession.queueFilter.

insert into public.site_settings (key, value) values
  ('academics_doubt_sessions_enabled', 'true'),
  ('jam_theme_queue_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_doubt_helpers_opted_in', 0),
  ('academics_doubt_sessions_requested', 0),
  ('academics_doubt_sessions_accepted', 0),
  ('academics_doubt_sessions_declined', 0),
  ('academics_doubt_sessions_rescheduled', 0),
  ('academics_doubt_sessions_cancelled', 0),
  ('academics_doubt_sessions_completed', 0),
  ('academics_doubt_session_notes_saved', 0),
  ('academics_doubt_sessions_board_views', 0),
  ('jam_theme_queue_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_doubt_helpers (
  user_id uuid primary key
    references public.user_profiles (id) on delete cascade,
  subjects text not null
    check (char_length(btrim(subjects)) between 1 and 160),
  topics text not null
    check (char_length(btrim(topics)) between 1 and 240),
  availability text not null
    check (char_length(btrim(availability)) between 1 and 160),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_doubt_helpers_active_idx
  on public.academics_doubt_helpers (active, updated_at desc);

create table if not exists public.academics_doubt_sessions (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  helper_id uuid not null
    references public.user_profiles (id) on delete cascade,
  subject text not null
    check (char_length(btrim(subject)) between 1 and 80),
  topic text not null
    check (char_length(btrim(topic)) between 1 and 120),
  question text not null
    check (char_length(btrim(question)) between 1 and 400),
  preferred_at timestamptz not null,
  scheduled_at timestamptz,
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'declined',
      'rescheduled', 'cancelled', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (learner_id <> helper_id)
);
create index if not exists academics_doubt_sessions_learner_idx
  on public.academics_doubt_sessions
    (learner_id, created_at desc);
create index if not exists academics_doubt_sessions_helper_idx
  on public.academics_doubt_sessions
    (helper_id, created_at desc);

-- Private notes live apart from the session row so RLS
-- can keep each note author-only: the other participant
-- can never read it, even directly.
create table if not exists
  public.academics_doubt_session_notes (
  session_id uuid not null
    references public.academics_doubt_sessions (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  note text not null
    check (char_length(btrim(note)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (session_id, author_id)
);

alter table public.academics_doubt_helpers
  enable row level security;
revoke all on public.academics_doubt_helpers
  from public, anon, authenticated;
grant select on public.academics_doubt_helpers
  to authenticated;
alter table public.academics_doubt_sessions
  enable row level security;
revoke all on public.academics_doubt_sessions
  from public, anon, authenticated;
grant select on public.academics_doubt_sessions
  to authenticated;
alter table public.academics_doubt_session_notes
  enable row level security;
revoke all on public.academics_doubt_session_notes
  from public, anon, authenticated;
grant select on public.academics_doubt_session_notes
  to authenticated;

create or replace function
  public.academics_doubt_sessions_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function
  public.academics_doubt_sessions_blocked(uuid)
  from public, anon, authenticated;
grant execute on function
  public.academics_doubt_sessions_blocked(uuid)
  to authenticated;

drop policy if exists "Doubt helpers signed-in opt-in"
  on public.academics_doubt_helpers;
create policy "Doubt helpers signed-in opt-in"
  on public.academics_doubt_helpers
  for select to authenticated
  using (user_id = (select auth.uid())
    or (active
        and not public.academics_doubt_sessions_blocked(
          user_id)));
drop policy if exists "Doubt sessions participant"
  on public.academics_doubt_sessions;
create policy "Doubt sessions participant"
  on public.academics_doubt_sessions
  for select to authenticated
  using (learner_id = (select auth.uid())
    or helper_id = (select auth.uid()));
drop policy if exists "Doubt session notes author"
  on public.academics_doubt_session_notes;
create policy "Doubt session notes author"
  on public.academics_doubt_session_notes
  for select to authenticated
  using (author_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'academics_doubt_helpers') then
    alter publication supabase_realtime
      add table public.academics_doubt_helpers;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'academics_doubt_sessions') then
    alter publication supabase_realtime
      add table public.academics_doubt_sessions;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_doubt_session_notes') then
    alter publication supabase_realtime
      add table public.academics_doubt_session_notes;
  end if;
end $$;

create or replace function
  public.academics_doubt_sessions_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_doubt_sessions_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_doubt_sessions_enabled()
  from public, anon, authenticated;

create or replace function
  public.jam_theme_queue_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_theme_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_theme_queue_filter_enabled'
        and value = 'false');
$$;
revoke all on function public.jam_theme_queue_filter_enabled()
  from public, anon, authenticated;

-- Panel read: active helpers from others (blocked and
-- inactive/hidden profiles excluded, only while on), my
-- own listing, and my sessions as learner or helper with
-- only my own private note. While off, helpers hide and
-- only my listing/sessions return for cleanup and notes.
create or replace function
  public.my_academics_doubt_sessions(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.academics_doubt_sessions_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_doubt_sessions_board_views');
    perform public.bump_daily_stat(
      'academics_doubt_sessions_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'myHelper', (
      select jsonb_build_object(
          'subjects', h.subjects, 'topics', h.topics,
          'availability', h.availability, 'active', h.active)
      from public.academics_doubt_helpers h
      where h.user_id = v_me),
    'helpers', case when not v_enabled then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'subjects', h.subjects, 'topics', h.topics,
            'availability', h.availability)
          order by h.updated_at desc, h.user_id)
        from public.academics_doubt_helpers h
        join public.user_profiles p on p.id = h.user_id
        where h.active and h.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and not exists (select 1
            from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = h.user_id)
               or (b.blocker_id = h.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb) end,
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id, 'subject', s.subject, 'topic', s.topic,
          'question', s.question,
          'preferredAt', s.preferred_at,
          'scheduledAt', s.scheduled_at, 'status', s.status,
          'learnerUsername', coalesce(lp.username, ''),
          'helperUsername', coalesce(hp.username, ''),
          'mine', s.learner_id = v_me,
          'helping', s.helper_id = v_me,
          'myNote', coalesce((
            select n.note
            from public.academics_doubt_session_notes n
            where n.session_id = s.id and n.author_id = v_me),
            ''),
          'createdAt', s.created_at)
        order by s.created_at desc, s.id)
      from public.academics_doubt_sessions s
      join public.user_profiles lp on lp.id = s.learner_id
      join public.user_profiles hp on hp.id = s.helper_id
      where s.learner_id = v_me or s.helper_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_doubt_sessions(boolean)
  from public, anon;
grant execute on function
  public.my_academics_doubt_sessions(boolean)
  to authenticated;

-- Opt in / update / opt out. Opting in needs the feature
-- on; opting out works while off too.
create or replace function
  public.save_academics_doubt_helper(
    p_subjects text, p_topics text, p_availability text,
    p_active boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was_active boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select active into v_was_active
    from public.academics_doubt_helpers
    where user_id = v_me for update;
  if coalesce(p_active, true) then
    if not public.academics_doubt_sessions_enabled()
       or char_length(btrim(coalesce(p_subjects, '')))
            not between 1 and 160
       or char_length(btrim(coalesce(p_topics, '')))
            not between 1 and 240
       or char_length(btrim(coalesce(p_availability, '')))
            not between 1 and 160 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_doubt_helpers (
      user_id, subjects, topics, availability, active)
    values (v_me, btrim(p_subjects), btrim(p_topics),
      btrim(p_availability), true)
    on conflict (user_id) do update
      set subjects = excluded.subjects,
          topics = excluded.topics,
          availability = excluded.availability,
          active = true, updated_at = now();
    if not coalesce(v_was_active, false) then
      perform public.bump_lifetime_stat(
        'academics_doubt_helpers_opted_in');
      perform public.bump_daily_stat(
        'academics_doubt_helpers_opted_in');
    end if;
  else
    update public.academics_doubt_helpers
      set active = false, updated_at = now()
      where user_id = v_me;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_academics_doubt_helper(text, text, text, boolean)
  from public, anon;
grant execute on function
  public.save_academics_doubt_helper(text, text, text, boolean)
  to authenticated;

-- Request a session from a specific opted-in helper by
-- @username; future time within 90 days, blocked and
-- self excluded.
create or replace function
  public.request_academics_doubt_session(
    p_helper_username text, p_subject text, p_topic text,
    p_question text, p_preferred_at timestamptz)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_helper uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_helper
    from public.user_profiles p
    join public.academics_doubt_helpers h
      on h.user_id = p.id and h.active
    where lower(p.username) =
            lower(btrim(coalesce(p_helper_username, '')))
      and p.is_active = true and p.is_discoverable = true;
  if v_helper is null or v_helper = v_me
     or not public.academics_doubt_sessions_enabled()
     or char_length(btrim(coalesce(p_subject, '')))
          not between 1 and 80
     or char_length(btrim(coalesce(p_topic, '')))
          not between 1 and 120
     or char_length(btrim(coalesce(p_question, '')))
          not between 1 and 400
     or p_preferred_at is null
     or p_preferred_at <= now()
     or p_preferred_at > now() + interval '90 days'
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_helper)
             or (b.blocker_id = v_helper
                 and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.academics_doubt_sessions (
    learner_id, helper_id, subject, topic, question,
    preferred_at)
  values (v_me, v_helper, btrim(p_subject), btrim(p_topic),
    btrim(p_question), p_preferred_at)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'academics_doubt_sessions_requested');
  perform public.bump_daily_stat(
    'academics_doubt_sessions_requested');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.request_academics_doubt_session(
    text, text, text, text, timestamptz)
  from public, anon;
grant execute on function
  public.request_academics_doubt_session(
    text, text, text, text, timestamptz)
  to authenticated;

-- Accept (helper from requested, learner from
-- rescheduled), decline (helper), reschedule (helper,
-- new future time), cancel (either), complete (helper
-- from accepted). Decline and cancel work while off.
create or replace function
  public.respond_academics_doubt_session(
    p_session_id uuid, p_action text,
    p_scheduled_at timestamptz default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_session public.academics_doubt_sessions%rowtype;
  v_enabled boolean := public.academics_doubt_sessions_enabled();
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_session
    from public.academics_doubt_sessions
    where id = p_session_id for update;
  if not found
     or (v_session.learner_id <> v_me
         and v_session.helper_id <> v_me)
     or coalesce(p_action, '') not in
          ('accept', 'decline', 'reschedule', 'cancel',
           'complete') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' then
    if not v_enabled
       or not ((v_session.helper_id = v_me
                and v_session.status = 'requested')
            or (v_session.learner_id = v_me
                and v_session.status = 'rescheduled')) then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_doubt_sessions
      set status = 'accepted',
          scheduled_at = coalesce(scheduled_at, preferred_at),
          updated_at = now()
      where id = p_session_id;
    v_stat := 'academics_doubt_sessions_accepted';
  elsif p_action = 'decline' then
    if v_session.helper_id <> v_me
       or v_session.status not in ('requested', 'rescheduled') then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_doubt_sessions
      set status = 'declined', updated_at = now()
      where id = p_session_id;
    v_stat := 'academics_doubt_sessions_declined';
  elsif p_action = 'reschedule' then
    if not v_enabled or v_session.helper_id <> v_me
       or v_session.status not in ('requested', 'accepted')
       or p_scheduled_at is null
       or p_scheduled_at <= now()
       or p_scheduled_at > now() + interval '90 days' then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_doubt_sessions
      set status = 'rescheduled',
          scheduled_at = p_scheduled_at, updated_at = now()
      where id = p_session_id;
    v_stat := 'academics_doubt_sessions_rescheduled';
  elsif p_action = 'cancel' then
    if v_session.status not in
         ('requested', 'accepted', 'rescheduled') then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_doubt_sessions
      set status = 'cancelled', updated_at = now()
      where id = p_session_id;
    v_stat := 'academics_doubt_sessions_cancelled';
  else
    if not v_enabled or v_session.helper_id <> v_me
       or v_session.status <> 'accepted' then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_doubt_sessions
      set status = 'completed', updated_at = now()
      where id = p_session_id;
    v_stat := 'academics_doubt_sessions_completed';
  end if;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_academics_doubt_session(
    uuid, text, timestamptz)
  from public, anon;
grant execute on function
  public.respond_academics_doubt_session(
    uuid, text, timestamptz)
  to authenticated;

-- Save my private note on a session I take part in
-- (learner takeaway or helper notes; empty clears).
-- Works while off so notes are never trapped.
create or replace function
  public.save_academics_doubt_session_note(
    p_session_id uuid, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(coalesce(p_note, '')) > 1000
     or not exists (select 1
          from public.academics_doubt_sessions s
          where s.id = p_session_id
            and (s.learner_id = v_me or s.helper_id = v_me)
            and s.status in ('accepted', 'completed')) then
    return jsonb_build_object('ok', false);
  end if;
  if btrim(coalesce(p_note, '')) = '' then
    delete from public.academics_doubt_session_notes
      where session_id = p_session_id and author_id = v_me;
    return jsonb_build_object('ok', true);
  end if;
  insert into public.academics_doubt_session_notes (
    session_id, author_id, note)
  values (p_session_id, v_me, btrim(p_note))
  on conflict (session_id, author_id) do update
    set note = excluded.note, updated_at = now();
  perform public.bump_lifetime_stat(
    'academics_doubt_session_notes_saved');
  perform public.bump_daily_stat(
    'academics_doubt_session_notes_saved');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_academics_doubt_session_note(uuid, text)
  from public, anon;
grant execute on function
  public.save_academics_doubt_session_note(uuid, text)
  to authenticated;

create or replace function
  public.admin_academics_doubt_session_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'doubtHelpersNow', (select count(*)
      from public.academics_doubt_helpers where active),
    'doubtSessionsRequestedNow', (select count(*)
      from public.academics_doubt_sessions
      where status = 'requested'),
    'doubtSessionsAcceptedNow', (select count(*)
      from public.academics_doubt_sessions
      where status = 'accepted'),
    'doubtSessionsCompletedNow', (select count(*)
      from public.academics_doubt_sessions
      where status = 'completed'),
    'doubtHelpersOptedIn', public.lifetime_stat(
      'academics_doubt_helpers_opted_in'),
    'doubtSessionsRequested', public.lifetime_stat(
      'academics_doubt_sessions_requested'),
    'doubtSessionsRequestedToday', public.daily_stat(
      'academics_doubt_sessions_requested'),
    'doubtSessionsAccepted', public.lifetime_stat(
      'academics_doubt_sessions_accepted'),
    'doubtSessionsDeclined', public.lifetime_stat(
      'academics_doubt_sessions_declined'),
    'doubtSessionsRescheduled', public.lifetime_stat(
      'academics_doubt_sessions_rescheduled'),
    'doubtSessionsCancelled', public.lifetime_stat(
      'academics_doubt_sessions_cancelled'),
    'doubtSessionsCompleted', public.lifetime_stat(
      'academics_doubt_sessions_completed'),
    'doubtSessionNotesSaved', public.lifetime_stat(
      'academics_doubt_session_notes_saved'),
    'doubtSessionsBoardViews', public.lifetime_stat(
      'academics_doubt_sessions_board_views'),
    'doubtSessionsBoardViewsToday', public.daily_stat(
      'academics_doubt_sessions_board_views'));
end;
$$;
revoke all on function
  public.admin_academics_doubt_session_stats()
  from public, anon;
grant execute on function
  public.admin_academics_doubt_session_stats()
  to authenticated;

-- Count one theme queue filter use; never which filter.
create or replace function
  public.record_jam_theme_queue_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.jam_theme_queue_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_theme_queue_filter_uses');
  perform public.bump_daily_stat(
    'jam_theme_queue_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_jam_theme_queue_filter()
  from public, anon;
grant execute on function public.record_jam_theme_queue_filter()
  to authenticated;

create or replace function
  public.admin_jam_theme_queue_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamThemeQueueFilterUses', public.lifetime_stat(
      'jam_theme_queue_filter_uses'),
    'jamThemeQueueFilterUsesToday', public.daily_stat(
      'jam_theme_queue_filter_uses'));
end;
$$;
revoke all on function
  public.admin_jam_theme_queue_filter_stats()
  from public, anon;
grant execute on function
  public.admin_jam_theme_queue_filter_stats()
  to authenticated;

-- Jam next-theme vote (v601 BIG) + Dates Event prep
-- status filter (v601 SMALL). The host or a co-host
-- opens a vote for the next room theme seeded with
-- the central presets; members suggest custom themes
-- (max 16 options, max 2 custom per member, 60
-- chars, mirroring LISTENING.themeSession.nextVote)
-- and vote for one option, changing their vote while
-- open. Closing applies the winner through the
-- existing theme-set path (guard bypass, fresh tags);
-- a tie goes to the earliest suggested option.
-- Cancelling closes without changing the theme and
-- works while the feature is off. Member-only
-- RLS/RPC, realtime, vote counts inside the room
-- only, no public aggregate counts. The status
-- filter is display only; only a count of uses is
-- recorded, never which status. Admin counts only.
-- Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('jam_theme_vote_enabled', 'true'),
  ('dates_event_prep_status_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_theme_votes_opened', 0),
  ('jam_theme_vote_suggestions', 0),
  ('jam_theme_vote_ballots', 0),
  ('jam_theme_votes_applied', 0),
  ('event_prep_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.jam_theme_votes (
  id uuid primary key default gen_random_uuid(),
  room_code text not null
    references public.listening_rooms (code)
    on delete cascade,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  opened_by uuid not null
    references auth.users (id) on delete cascade,
  opened_by_name text
    check (opened_by_name is null
      or char_length(opened_by_name) <= 80),
  winner_option_id uuid,
  winner_label text
    check (winner_label is null
      or char_length(winner_label) <= 60),
  created_at timestamptz not null
    default clock_timestamp(),
  closed_at timestamptz
);
create unique index if not exists
  jam_theme_votes_one_open_idx
  on public.jam_theme_votes (room_code)
  where status = 'open';
create index if not exists jam_theme_votes_room_idx
  on public.jam_theme_votes (room_code, created_at desc);

create table if not exists public.jam_theme_vote_options (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null
    references public.jam_theme_votes (id)
    on delete cascade,
  room_code text not null
    references public.listening_rooms (code)
    on delete cascade,
  preset text
    check (preset is null or char_length(preset) <= 40),
  label text not null
    check (char_length(btrim(label)) between 1 and 60),
  suggested_by uuid not null
    references auth.users (id) on delete cascade,
  suggested_by_name text
    check (suggested_by_name is null
      or char_length(suggested_by_name) <= 80),
  created_at timestamptz not null default now()
);
create unique index if not exists
  jam_theme_vote_options_label_idx
  on public.jam_theme_vote_options
    (vote_id, lower(btrim(label)));
create index if not exists jam_theme_vote_options_room_idx
  on public.jam_theme_vote_options (room_code, vote_id);

create table if not exists public.jam_theme_vote_ballots (
  vote_id uuid not null
    references public.jam_theme_votes (id)
    on delete cascade,
  room_code text not null
    references public.listening_rooms (code)
    on delete cascade,
  user_id uuid not null
    references auth.users (id) on delete cascade,
  option_id uuid not null
    references public.jam_theme_vote_options (id)
    on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (vote_id, user_id)
);
create index if not exists jam_theme_vote_ballots_room_idx
  on public.jam_theme_vote_ballots (room_code, vote_id);

alter table public.jam_theme_votes
  alter column created_at
  set default clock_timestamp();
alter table public.jam_theme_vote_options
  alter column created_at
  set default clock_timestamp();
alter table public.jam_theme_vote_ballots
  alter column created_at
  set default clock_timestamp();

alter table public.jam_theme_votes
  enable row level security;
alter table public.jam_theme_votes replica identity full;
alter table public.jam_theme_vote_options
  enable row level security;
alter table public.jam_theme_vote_options
  replica identity full;
alter table public.jam_theme_vote_ballots
  enable row level security;
alter table public.jam_theme_vote_ballots
  replica identity full;
revoke all on public.jam_theme_votes
  from public, anon, authenticated;
revoke all on public.jam_theme_vote_options
  from public, anon, authenticated;
revoke all on public.jam_theme_vote_ballots
  from public, anon, authenticated;
grant select on public.jam_theme_votes to authenticated;
grant select on public.jam_theme_vote_options
  to authenticated;
grant select on public.jam_theme_vote_ballots
  to authenticated;
drop policy if exists "Room members see theme votes"
  on public.jam_theme_votes;
create policy "Room members see theme votes"
  on public.jam_theme_votes
  for select to authenticated
  using (public.is_listening_member(room_code));
drop policy if exists "Room members see theme vote options"
  on public.jam_theme_vote_options;
create policy "Room members see theme vote options"
  on public.jam_theme_vote_options
  for select to authenticated
  using (public.is_listening_member(room_code));
drop policy if exists "Room members see theme vote ballots"
  on public.jam_theme_vote_ballots;
create policy "Room members see theme vote ballots"
  on public.jam_theme_vote_ballots
  for select to authenticated
  using (public.is_listening_member(room_code));

do $$
declare v_table text;
begin
  foreach v_table in array array[
      'jam_theme_votes', 'jam_theme_vote_options',
      'jam_theme_vote_ballots'] loop
    if not exists (select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function public.jam_theme_vote_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_theme_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_theme_vote_enabled'
        and value = 'false');
$$;
revoke all on function public.jam_theme_vote_enabled()
  from public, anon, authenticated;

-- Latest vote for a room as the room sees it. Caller
-- must already have checked membership / manage.
create or replace function public.jam_theme_vote_payload(
  p_room_code text)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select case when v.id is null then null else
    jsonb_build_object(
      'id', v.id, 'status', v.status,
      'openedBy', v.opened_by_name,
      'winnerLabel', v.winner_label,
      'myOptionId', (select b.option_id
        from public.jam_theme_vote_ballots b
        where b.vote_id = v.id
          and b.user_id = (select auth.uid())),
      'options', coalesce((select jsonb_agg(
          jsonb_build_object(
            'id', o.id, 'label', o.label,
            'preset', o.preset,
            'suggestedBy', o.suggested_by_name,
            'createdAt', o.created_at,
            'count', (select count(*)
              from public.jam_theme_vote_ballots b
              where b.option_id = o.id))
          order by o.created_at, o.id)
        from public.jam_theme_vote_options o
        where o.vote_id = v.id), '[]'::jsonb))
    end
  from (select 1) seed
  left join lateral (
    select * from public.jam_theme_votes
    where room_code = p_room_code
    order by created_at desc, id desc limit 1) v on true;
$$;
revoke all on function
  public.jam_theme_vote_payload(text)
  from public, anon, authenticated;

create or replace function public.jam_theme_vote_state(
  p_room_code text)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.is_listening_member(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true, 'vote',
    public.jam_theme_vote_payload(p_room_code));
end;
$$;
revoke all on function public.jam_theme_vote_state(text)
  from public, anon;
grant execute on function public.jam_theme_vote_state(text)
  to authenticated;

create or replace function public.open_jam_theme_vote(
  p_room_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text;
  v_vote uuid;
  v_preset record;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_theme_vote_enabled() then
    raise exception 'Next-theme votes are currently turned off';
  end if;
  if not public.jam_theme_can_manage(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.jam_theme_votes
      where room_code = p_room_code and status = 'open') then
    return jsonb_build_object('ok', false);
  end if;
  select '@' || pr.username into v_name
    from public.user_profiles pr where pr.id = v_me;
  insert into public.jam_theme_votes
    (room_code, opened_by, opened_by_name)
  values (p_room_code, v_me, v_name)
  returning id into v_vote;
  -- Seed the central presets, earliest first, mirroring
  -- LISTENING.themeSession.presets.
  for v_preset in
    select * from (values
      (1, 'old-bollywood'), (2, '90s-hits'),
      (3, 'rainy-day'), (4, 'workout'),
      (5, 'late-night'), (6, 'road-trip'),
      (7, 'romantic'), (8, 'party'))
      as seed(ord, preset) order by ord
  loop
    insert into public.jam_theme_vote_options
      (vote_id, room_code, preset, label,
       suggested_by, suggested_by_name, created_at)
    values (v_vote, p_room_code, v_preset.preset,
      public.jam_theme_preset_label(v_preset.preset),
      v_me, v_name,
      now() - ((9 - v_preset.ord) || ' seconds')::interval);
  end loop;
  perform public.bump_lifetime_stat(
    'jam_theme_votes_opened');
  perform public.bump_daily_stat('jam_theme_votes_opened');
  return jsonb_build_object('ok', true, 'vote',
    public.jam_theme_vote_payload(p_room_code));
end;
$$;
revoke all on function public.open_jam_theme_vote(text)
  from public, anon;
grant execute on function public.open_jam_theme_vote(text)
  to authenticated;

create or replace function
  public.suggest_jam_theme_vote_option(
    p_room_code text, p_preset text default null,
    p_text text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_vote uuid;
  v_label text;
  v_name text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_theme_vote_enabled() then
    raise exception 'Next-theme votes are currently turned off';
  end if;
  if not public.is_listening_member(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  select id into v_vote from public.jam_theme_votes
    where room_code = p_room_code and status = 'open';
  if v_vote is null then
    return jsonb_build_object('ok', false);
  end if;
  if p_preset is not null then
    v_label := public.jam_theme_preset_label(p_preset);
    if v_label is null then
      return jsonb_build_object('ok', false);
    end if;
  else
    if char_length(btrim(coalesce(p_text, '')))
        not between 1 and 60 then
      return jsonb_build_object('ok', false);
    end if;
    v_label := btrim(p_text);
    if (select count(*) from public.jam_theme_vote_options
        where vote_id = v_vote and preset is null
          and suggested_by = v_me) >= 2 then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  if (select count(*) from public.jam_theme_vote_options
      where vote_id = v_vote) >= 16 then
    return jsonb_build_object('ok', false);
  end if;
  select '@' || pr.username into v_name
    from public.user_profiles pr where pr.id = v_me;
  begin
    insert into public.jam_theme_vote_options
      (vote_id, room_code, preset, label,
       suggested_by, suggested_by_name)
    values (v_vote, p_room_code, p_preset, v_label,
      v_me, v_name);
  exception when unique_violation then
    return jsonb_build_object('ok', false);
  end;
  perform public.bump_lifetime_stat(
    'jam_theme_vote_suggestions');
  perform public.bump_daily_stat(
    'jam_theme_vote_suggestions');
  return jsonb_build_object('ok', true, 'vote',
    public.jam_theme_vote_payload(p_room_code));
end;
$$;
revoke all on function
  public.suggest_jam_theme_vote_option(text, text, text)
  from public, anon;
grant execute on function
  public.suggest_jam_theme_vote_option(text, text, text)
  to authenticated;

create or replace function public.cast_jam_theme_vote(
  p_room_code text, p_option uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_vote uuid;
  v_old uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_theme_vote_enabled() then
    raise exception 'Next-theme votes are currently turned off';
  end if;
  if not public.is_listening_member(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  select v.id into v_vote from public.jam_theme_votes v
    join public.jam_theme_vote_options o
      on o.vote_id = v.id and o.id = p_option
    where v.room_code = p_room_code and v.status = 'open';
  if v_vote is null then
    return jsonb_build_object('ok', false);
  end if;
  select option_id into v_old
    from public.jam_theme_vote_ballots
    where vote_id = v_vote and user_id = v_me;
  insert into public.jam_theme_vote_ballots
    (vote_id, room_code, user_id, option_id)
  values (v_vote, p_room_code, v_me, p_option)
  on conflict (vote_id, user_id) do update
    set option_id = excluded.option_id,
      updated_at = now();
  if v_old is distinct from p_option then
    perform public.bump_lifetime_stat(
      'jam_theme_vote_ballots');
    perform public.bump_daily_stat(
      'jam_theme_vote_ballots');
  end if;
  return jsonb_build_object('ok', true, 'vote',
    public.jam_theme_vote_payload(p_room_code));
end;
$$;
revoke all on function
  public.cast_jam_theme_vote(text, uuid) from public, anon;
grant execute on function
  public.cast_jam_theme_vote(text, uuid) to authenticated;

-- Close: p_apply true applies the winner (most votes,
-- tie to earliest suggested) through the existing
-- theme-set path; p_apply false cancels and works
-- while the feature is off. No ballots closes with
-- no winner and no theme change.
create or replace function public.close_jam_theme_vote(
  p_room_code text, p_apply boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_vote uuid;
  v_winner_id uuid;
  v_winner_preset text;
  v_winner_label text;
  v_name text;
  v_result jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if coalesce(p_apply, true)
      and not public.jam_theme_vote_enabled() then
    raise exception 'Next-theme votes are currently turned off';
  end if;
  if not public.jam_theme_can_manage(p_room_code) then
    return jsonb_build_object('ok', false);
  end if;
  select id into v_vote from public.jam_theme_votes
    where room_code = p_room_code and status = 'open'
    for update;
  if v_vote is null then
    return jsonb_build_object('ok', false);
  end if;
  if coalesce(p_apply, true) then
    select o.id, o.preset, o.label
      into v_winner_id, v_winner_preset, v_winner_label
      from public.jam_theme_vote_options o
      left join public.jam_theme_vote_ballots b
        on b.option_id = o.id
      where o.vote_id = v_vote
      group by o.id, o.preset, o.label, o.created_at
      having count(b.user_id) > 0
      order by count(b.user_id) desc,
        o.created_at asc, o.id asc
      limit 1;
  end if;
  update public.jam_theme_votes
    set status = 'closed', closed_at = now(),
      winner_option_id = v_winner_id,
      winner_label = v_winner_label
    where id = v_vote;
  v_result := jsonb_build_object('ok', true, 'vote',
    public.jam_theme_vote_payload(p_room_code));
  if v_winner_id is not null then
    select '@' || pr.username into v_name
      from public.user_profiles pr where pr.id = v_me;
    perform set_config('app.jam_theme_bypass', '1', true);
    update public.listening_rooms
      set theme_text = v_winner_label,
        theme_preset = v_winner_preset,
        theme_set_by_name = v_name
      where code = p_room_code and expires_at > now();
    perform set_config('app.jam_theme_bypass', '', true);
    if not found then
      return jsonb_build_object('ok', false);
    end if;
    delete from public.listening_queue_theme_tags
      where room_code = p_room_code;
    perform public.bump_lifetime_stat('jam_themes_set');
    perform public.bump_daily_stat('jam_themes_set');
    perform public.bump_lifetime_stat(
      'jam_theme_votes_applied');
    perform public.bump_daily_stat(
      'jam_theme_votes_applied');
    v_result := v_result
      || public.jam_theme_state(p_room_code);
  end if;
  return v_result;
end;
$$;
revoke all on function
  public.close_jam_theme_vote(text, boolean)
  from public, anon;
grant execute on function
  public.close_jam_theme_vote(text, boolean)
  to authenticated;

create or replace function
  public.admin_jam_theme_vote_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamThemeVotesOpened',
      public.lifetime_stat('jam_theme_votes_opened'),
    'jamThemeVotesOpenedToday',
      public.daily_stat('jam_theme_votes_opened'),
    'jamThemeVoteSuggestions',
      public.lifetime_stat('jam_theme_vote_suggestions'),
    'jamThemeVoteSuggestionsToday',
      public.daily_stat('jam_theme_vote_suggestions'),
    'jamThemeVoteBallots',
      public.lifetime_stat('jam_theme_vote_ballots'),
    'jamThemeVoteBallotsToday',
      public.daily_stat('jam_theme_vote_ballots'),
    'jamThemeVotesApplied',
      public.lifetime_stat('jam_theme_votes_applied'),
    'jamThemeVotesAppliedToday',
      public.daily_stat('jam_theme_votes_applied'),
    'jamThemeVotesOpenNow', (select count(*)
      from public.jam_theme_votes v
      join public.listening_rooms r
        on r.code = v.room_code
      where v.status = 'open' and r.expires_at > now()),
    'jamThemeVoteOptionsNow', (select count(*)
      from public.jam_theme_vote_options o
      join public.jam_theme_votes v on v.id = o.vote_id
      where v.status = 'open'));
end;
$$;
revoke all on function public.admin_jam_theme_vote_stats()
  from public, anon;
grant execute on function
  public.admin_jam_theme_vote_stats() to authenticated;

-- Event prep status filter (SMALL): needs Event prep on.
create or replace function
  public.dates_event_prep_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_event_prep_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'dates_event_prep_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.dates_event_prep_status_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_dates_event_prep_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.dates_event_prep_status_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'event_prep_status_filter_uses');
  perform public.bump_daily_stat(
    'event_prep_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_dates_event_prep_status_filter()
  from public, anon;
grant execute on function
  public.record_dates_event_prep_status_filter()
  to authenticated;

create or replace function
  public.admin_dates_event_prep_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'eventPrepStatusFilterUses', public.lifetime_stat(
      'event_prep_status_filter_uses'),
    'eventPrepStatusFilterUsesToday', public.daily_stat(
      'event_prep_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_dates_event_prep_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_dates_event_prep_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';

-- Games achievement diary (v627 BIG) + Split
-- subscription renewing-soon filter (v627 SMALL).
-- Diary: a signed-in person keeps their own
-- entries only, never public (game from the
-- central GAMES.meta, title, date never future,
-- optional score and note), edits or deletes
-- their own. Own-only; no badge picker, no
-- public aggregate counts. Filter: plain
-- Renewing soon toggle over your own active
-- subscriptions renewing within 7 days,
-- composing with search/status/category; only a
-- count of uses is recorded, no reminders.
-- Lifetime counters only grow. Bounds mirror
-- GAMES.achievementDiary and
-- SPLIT.subscriptions.renewalSoon.

insert into public.site_settings (key, value) values
  ('games_achievement_diary_enabled', 'true'),
  ('split_subscription_renewal_soon_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_achievement_diary_added', 0),
  ('games_achievement_diary_edited', 0),
  ('games_achievement_diary_deleted', 0),
  ('games_achievement_diary_views', 0),
  ('split_subscription_renewal_soon_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.games_achievement_diary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  game text not null
    check (game in ('typing', 'reaction', 'stop',
      'word', 'trivia', 'memory', 'merge', 'snake',
      'mines')),
  title text not null
    check (char_length(btrim(title)) between 1 and 80),
  achieved_on date not null,
  score bigint
    check (score is null
      or score between 0 and 999999999),
  note text not null default ''
    check (char_length(note) <= 280),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_achievement_diary_user_idx
  on public.games_achievement_diary
    (user_id, achieved_on desc, game);

alter table public.games_achievement_diary
  enable row level security;
revoke all on public.games_achievement_diary
  from public, anon;
revoke all on public.games_achievement_diary
  from authenticated;
grant select on public.games_achievement_diary
  to authenticated;
drop policy if exists "Own achievement diary only"
  on public.games_achievement_diary;
create policy "Own achievement diary only"
  on public.games_achievement_diary
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_achievement_diary') then
    alter publication supabase_realtime
      add table public.games_achievement_diary;
  end if;
end $$;

create or replace function
  public.games_achievement_diary_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_achievement_diary_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_achievement_diary_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_subscription_renewal_soon_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_subscriptions_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_subscription_renewal_soon_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_subscription_renewal_soon_enabled()
  from public, anon, authenticated;

-- Own entries always (so deleting works while off).
create or replace function
  public.my_games_achievement_diary(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_achievement_diary_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'games_achievement_diary_views');
    perform public.bump_daily_stat(
      'games_achievement_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', e.id,
          'game', e.game,
          'title', e.title,
          'achievedOn', e.achieved_on,
          'score', e.score,
          'note', e.note,
          'createdAt', e.created_at)
        order by e.achieved_on desc, e.title)
      from public.games_achievement_diary e
      where e.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_achievement_diary(boolean)
  from public, anon;
grant execute on function
  public.my_games_achievement_diary(boolean)
  to authenticated;

-- Add or edit an own diary entry.
create or replace function
  public.save_games_achievement_diary_entry(
    p_id uuid, p_game text, p_title text,
    p_achieved_on date, p_score bigint, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_note text := btrim(coalesce(p_note, ''));
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.games_achievement_diary_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_game is null
     or p_game not in ('typing', 'reaction', 'stop',
       'word', 'trivia', 'memory', 'merge', 'snake',
       'mines')
     or char_length(v_title) not between 1 and 80
     or p_achieved_on is null
     or p_achieved_on > v_today
     or (p_score is not null
       and p_score not between 0 and 999999999)
     or char_length(v_note) > 280
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null and not exists (
      select 1 from public.games_achievement_diary
      where id = p_id and user_id = v_me) then
    raise exception 'Own achievement diary only';
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_achievement_diary
        where user_id = v_me) >= 200 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.games_achievement_diary (
      user_id, game, title, achieved_on, score, note)
    values (v_me, p_game, v_title, p_achieved_on,
      p_score, v_note)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_achievement_diary_added');
    perform public.bump_daily_stat(
      'games_achievement_diary_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.games_achievement_diary
  set game = p_game, title = v_title,
      achieved_on = p_achieved_on, score = p_score,
      note = v_note, updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'games_achievement_diary_edited');
  perform public.bump_daily_stat(
    'games_achievement_diary_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_achievement_diary_entry(
    uuid, text, text, date, bigint, text)
  from public, anon;
grant execute on function
  public.save_games_achievement_diary_entry(
    uuid, text, text, date, bigint, text)
  to authenticated;

-- Deleting your own entry still works while off.
create or replace function
  public.delete_games_achievement_diary_entry(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.games_achievement_diary
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own achievement diary only';
  end if;
  perform public.bump_lifetime_stat(
    'games_achievement_diary_deleted');
  perform public.bump_daily_stat(
    'games_achievement_diary_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_achievement_diary_entry(uuid)
  from public, anon;
grant execute on function
  public.delete_games_achievement_diary_entry(uuid)
  to authenticated;

-- Count-only stats; never any diary detail.
create or replace function
  public.admin_games_achievement_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesAchievementDiaryNow', (select count(*)
      from public.games_achievement_diary),
    'gamesAchievementDiaryPeopleNow',
      (select count(distinct user_id)
        from public.games_achievement_diary),
    'gamesAchievementDiaryWithScoreNow',
      (select count(*)
        from public.games_achievement_diary
        where score is not null),
    'gamesAchievementDiaryAdded', public.lifetime_stat(
      'games_achievement_diary_added'),
    'gamesAchievementDiaryAddedToday',
      public.daily_stat('games_achievement_diary_added'),
    'gamesAchievementDiaryEdited', public.lifetime_stat(
      'games_achievement_diary_edited'),
    'gamesAchievementDiaryDeleted', public.lifetime_stat(
      'games_achievement_diary_deleted'),
    'gamesAchievementDiaryViews', public.lifetime_stat(
      'games_achievement_diary_views'),
    'gamesAchievementDiaryViewsToday',
      public.daily_stat('games_achievement_diary_views'));
end;
$$;
revoke all on function
  public.admin_games_achievement_diary_stats()
  from public, anon;
grant execute on function
  public.admin_games_achievement_diary_stats()
  to authenticated;

-- Subscriptions read gains the renewing-soon
-- toggle state (v627 SMALL); otherwise the v626
-- read is unchanged.
create or replace function
  public.my_split_subscriptions(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_subscriptions_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'split_subscription_views');
    perform public.bump_daily_stat(
      'split_subscription_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'renewalSoonEnabled',
      public.split_subscription_renewal_soon_enabled(),
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'amountPaise', s.amount_paise,
          'cycle', s.cycle,
          'renewalDate', s.renewal_date,
          'category', s.category,
          'status', s.status,
          'createdAt', s.created_at)
        order by s.renewal_date, s.name)
      from public.split_subscriptions s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_subscriptions(boolean)
  from public, anon;
grant execute on function
  public.my_split_subscriptions(boolean)
  to authenticated;

-- Count one renewing-soon use; never any detail.
create or replace function
  public.record_split_subscription_renewal_soon()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.split_subscription_renewal_soon_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_subscription_renewal_soon_uses');
  perform public.bump_daily_stat(
    'split_subscription_renewal_soon_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_subscription_renewal_soon()
  from public, anon;
grant execute on function
  public.record_split_subscription_renewal_soon()
  to authenticated;

create or replace function
  public.admin_split_subscription_renewal_soon_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSubscriptionRenewalSoonUses',
      public.lifetime_stat(
        'split_subscription_renewal_soon_uses'),
    'splitSubscriptionRenewalSoonUsesToday',
      public.daily_stat(
        'split_subscription_renewal_soon_uses'));
end;
$$;
revoke all on function
  public.admin_split_subscription_renewal_soon_stats()
  from public, anon;
grant execute on function
  public.admin_split_subscription_renewal_soon_stats()
  to authenticated;

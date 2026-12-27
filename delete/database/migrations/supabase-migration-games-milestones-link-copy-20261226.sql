-- Games achievement milestones (v449 BIG) + Link preview copy
-- link (v449 SMALL). Milestones are worked out from your own
-- plays, games tried and days played and shown only to you as
-- plain text; stored totals only grow, so a reached milestone
-- stays reached even if old event detail is cleaned. Copy link
-- copies on the device; the link is never sent or stored, only
-- successful copies are counted. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('games_milestones_enabled', 'true'),
  ('private_message_link_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('games_milestone_views', 0),
  ('message_link_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.game_milestone_records (
  user_id uuid primary key references auth.users(id) on delete cascade,
  total_plays bigint not null default 0 check (total_plays >= 0),
  distinct_games bigint not null default 0 check (distinct_games >= 0),
  days_played bigint not null default 0 check (days_played >= 0),
  updated_at timestamptz not null default now()
);
alter table public.game_milestone_records enable row level security;
revoke all on public.game_milestone_records from public, anon;
grant select on public.game_milestone_records to authenticated;
revoke insert, update, delete on public.game_milestone_records
  from authenticated;
drop policy if exists "Own milestones only"
  on public.game_milestone_records;
create policy "Own milestones only"
  on public.game_milestone_records
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.my_game_milestones(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plays bigint; v_games bigint; v_days bigint;
  v_row public.game_milestone_records%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_milestones_enabled'
               and value = 'false') then
    raise exception 'Milestones are currently turned off';
  end if;
  select count(*), count(distinct game),
    count(distinct (created_at at time zone 'Asia/Kolkata')::date)
  into v_plays, v_games, v_days
  from public.game_events where user_id = v_me;
  -- Personal-best records survive event cleanup; never shrink.
  select greatest(coalesce(v_plays, 0),
           coalesce(sum(plays), 0)),
         greatest(coalesce(v_games, 0), count(*))
  into v_plays, v_games
  from public.game_personal_best_records where user_id = v_me;
  insert into public.game_milestone_records
    (user_id, total_plays, distinct_games, days_played)
  values (v_me, coalesce(v_plays, 0), coalesce(v_games, 0),
          coalesce(v_days, 0))
  on conflict (user_id) do update set
    total_plays = greatest(
      public.game_milestone_records.total_plays, excluded.total_plays),
    distinct_games = greatest(
      public.game_milestone_records.distinct_games,
      excluded.distinct_games),
    days_played = greatest(
      public.game_milestone_records.days_played, excluded.days_played),
    updated_at = now()
  returning * into v_row;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('games_milestone_views');
    perform public.bump_daily_stat('games_milestone_views');
  end if;
  return jsonb_build_object(
    'totalPlays', v_row.total_plays,
    'distinctGames', v_row.distinct_games,
    'daysPlayed', v_row.days_played);
end;
$$;
revoke all on function public.my_game_milestones(boolean)
  from public, anon;
grant execute on function public.my_game_milestones(boolean)
  to authenticated;

create or replace function public.admin_game_milestone_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'milestoneViews',
      public.lifetime_stat('games_milestone_views'),
    'milestoneViewsToday',
      public.daily_stat('games_milestone_views'),
    'milestonePlayers',
      (select count(*) from public.game_milestone_records),
    'milestonePlays',
      coalesce((select sum(total_plays)
        from public.game_milestone_records), 0));
end;
$$;
revoke all on function public.admin_game_milestone_stats()
  from public, anon;
grant execute on function public.admin_game_milestone_stats()
  to authenticated;

create or replace function public.record_message_link_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_link_copy_enabled',
                           'private_message_link_preview_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('message_link_copies');
  perform public.bump_daily_stat('message_link_copies');
end;
$$;
revoke all on function public.record_message_link_copy()
  from public, anon;
grant execute on function public.record_message_link_copy()
  to authenticated;

create or replace function public.admin_message_link_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'linkCopies', public.lifetime_stat('message_link_copies'),
    'linkCopiesToday', public.daily_stat('message_link_copies'));
end;
$$;
revoke all on function public.admin_message_link_copy_stats()
  from public, anon;
grant execute on function public.admin_message_link_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

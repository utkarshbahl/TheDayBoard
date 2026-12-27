-- People mutual coding match (v510 BIG) + Split copy settle
-- optimizer plan (v510 SMALL). Coding match is opt-in and
-- mutual: a person only sees people who also opted in and
-- share at least one coding topic, ranked by shared topics,
-- showing only @username and the shared topics; blocked
-- people never appear either way and no counts are public.
-- Admin sees counts only, never topics or matches. Copying a
-- settle plan is clipboard-only on the device; only a count
-- of real copies and transfers in them is recorded, never the
-- group, members or amounts. Lifetime counters only ever
-- grow. Limits mirror PEOPLE.codingMatch in scripts/config.js
-- (8 topics, 40 chars each).

insert into public.site_settings (key, value) values
  ('people_coding_match_enabled', 'true'),
  ('split_group_settle_optimizer_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_coding_match_turned_on', 0),
  ('people_coding_match_saves', 0),
  ('split_settle_optimizer_copies', 0),
  ('split_settle_optimizer_copy_transfers', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_coding_match_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  topics jsonb not null default '[]'::jsonb
    check (jsonb_typeof(topics) = 'array'
      and jsonb_array_length(topics) <= 8),
  opt_in boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.people_coding_match_profiles enable row level security;
revoke all on public.people_coding_match_profiles
  from public, anon, authenticated;

create or replace function public.people_coding_match_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_coding_match_enabled' and value = 'false');
$$;
revoke all on function public.people_coding_match_enabled()
  from public, anon, authenticated;

-- Own state plus mutual matches. Matches only when the feature
-- is on, the caller opted in with topics, and the other person
-- also opted in, is discoverable, shares a topic
-- (case-insensitive) and is not blocked either way. Shared
-- topics use the caller's own wording.
create or replace function public.my_coding_match()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_topics jsonb := '[]'::jsonb;
  v_opt_in boolean := false;
  v_enabled boolean := public.people_coding_match_enabled();
  v_matches jsonb := '[]'::jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select g.topics, g.opt_in into v_topics, v_opt_in
    from public.people_coding_match_profiles g where g.user_id = v_me;
  v_topics := coalesce(v_topics, '[]'::jsonb);
  v_opt_in := coalesce(v_opt_in, false);
  if v_enabled and v_opt_in
     and jsonb_array_length(v_topics) > 0 then
    select coalesce(jsonb_agg(m order by m.shared_count desc,
             lower(m.username)), '[]'::jsonb)
      into v_matches
      from (
        select p.id as "userId", p.username,
          (select jsonb_agg(mine order by ord)
             from jsonb_array_elements_text(v_topics)
               with ordinality as t(mine, ord)
             where exists (
               select 1 from jsonb_array_elements_text(g.topics) theirs
                where lower(theirs) = lower(mine))) as "sharedTopics",
          (select count(*)
             from jsonb_array_elements_text(v_topics) mine
             where exists (
               select 1 from jsonb_array_elements_text(g.topics) theirs
                where lower(theirs) = lower(mine))) as shared_count
          from public.people_coding_match_profiles g
          join public.user_profiles p on p.id = g.user_id
         where g.user_id <> v_me and g.opt_in
           and p.is_active = true and p.is_discoverable = true
           and p.username is not null
           and not exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = g.user_id)
                or (b.blocker_id = g.user_id and b.blocked_id = v_me))
      ) m
     where m.shared_count > 0;
    -- Drop the sort helper from the payload.
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', x -> 'userId', 'username', x -> 'username',
             'sharedTopics', x -> 'sharedTopics')
             order by ord), '[]'::jsonb)
      into v_matches
      from jsonb_array_elements(v_matches) with ordinality as t(x, ord);
  end if;
  return jsonb_build_object('enabled', v_enabled, 'optIn', v_opt_in,
    'topics', v_topics, 'matches', v_matches);
end; $$;
revoke all on function public.my_coding_match() from public, anon;
grant execute on function public.my_coding_match() to authenticated;

-- Save own topics + opt-in. Turning opt-in off always works;
-- turning it on needs the feature on and at least one topic.
create or replace function public.set_coding_match(
  p_topics jsonb, p_opt_in boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_opt_in boolean := coalesce(p_opt_in, false);
  v_topics jsonb;
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_topics is null or jsonb_typeof(p_topics) <> 'array'
     or jsonb_array_length(p_topics) > 8 then
    return jsonb_build_object('ok', false); end if;
  if exists (select 1 from jsonb_array_elements_text(p_topics) as elem
              where char_length(btrim(elem)) not between 1 and 40)
     or (select count(distinct lower(btrim(elem)))
           from jsonb_array_elements_text(p_topics) as elem)
        <> jsonb_array_length(p_topics) then
    return jsonb_build_object('ok', false); end if;
  select coalesce(jsonb_agg(btrim(elem) order by ord), '[]'::jsonb)
    into v_topics
    from jsonb_array_elements_text(p_topics)
      with ordinality as t(elem, ord);
  if v_opt_in and not public.people_coding_match_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false); end if;
  if v_opt_in and jsonb_array_length(v_topics) = 0 then
    return jsonb_build_object('ok', false); end if;
  select g.opt_in into v_was
    from public.people_coding_match_profiles g where g.user_id = v_me;
  insert into public.people_coding_match_profiles
    (user_id, topics, opt_in)
  values (v_me, v_topics, v_opt_in)
  on conflict (user_id) do update
    set topics = excluded.topics, opt_in = excluded.opt_in,
        updated_at = now();
  perform public.bump_lifetime_stat('people_coding_match_saves');
  perform public.bump_daily_stat('people_coding_match_saves');
  if v_opt_in and not coalesce(v_was, false) then
    perform public.bump_lifetime_stat('people_coding_match_turned_on');
    perform public.bump_daily_stat('people_coding_match_turned_on');
  end if;
  return public.my_coding_match()
    || jsonb_build_object('ok', true);
end; $$;
revoke all on function public.set_coding_match(jsonb, boolean)
  from public, anon;
grant execute on function public.set_coding_match(jsonb, boolean)
  to authenticated;

create or replace function public.admin_people_coding_match_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'peopleCodingMatchOptInNow', (select count(*)
      from public.people_coding_match_profiles g where g.opt_in),
    'peopleCodingMatchProfilesNow', (select count(*)
      from public.people_coding_match_profiles),
    'peopleCodingMatchTurnedOn',
      public.lifetime_stat('people_coding_match_turned_on'),
    'peopleCodingMatchSaves',
      public.lifetime_stat('people_coding_match_saves'),
    'peopleCodingMatchSavesToday',
      public.daily_stat('people_coding_match_saves'));
end; $$;
revoke all on function public.admin_people_coding_match_stats()
  from public, anon;
grant execute on function public.admin_people_coding_match_stats()
  to authenticated;

-- Copy settle optimizer plan: member-checked, count only,
-- never the group, members or amounts.
create or replace function public.record_split_settle_optimizer_copy(
  p_group uuid, p_transfers int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_transfers int := greatest(0, least(coalesce(p_transfers, 0), 49));
begin
  if v_me is null or p_group is null or v_transfers = 0 then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_group_settle_optimizer_copy_enabled',
                           'split_group_settle_optimizer_enabled',
                           'split_groups_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.split_group_members m
     where m.group_id = p_group and m.user_id = v_me)
  then
    return;
  end if;
  perform public.bump_lifetime_stat('split_settle_optimizer_copies');
  perform public.bump_daily_stat('split_settle_optimizer_copies');
  perform public.bump_lifetime_stat(
    'split_settle_optimizer_copy_transfers', v_transfers);
end;
$$;
revoke all on function
  public.record_split_settle_optimizer_copy(uuid, int)
  from public, anon;
grant execute on function
  public.record_split_settle_optimizer_copy(uuid, int)
  to authenticated;

create or replace function public.admin_split_settle_optimizer_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'splitSettleOptimizerCopies',
      public.lifetime_stat('split_settle_optimizer_copies'),
    'splitSettleOptimizerCopiesToday',
      public.daily_stat('split_settle_optimizer_copies'),
    'splitSettleOptimizerCopyTransfers',
      public.lifetime_stat('split_settle_optimizer_copy_transfers'));
end; $$;
revoke all on function public.admin_split_settle_optimizer_copy_stats()
  from public, anon;
grant execute on function public.admin_split_settle_optimizer_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

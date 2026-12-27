-- People study group finder (v489 BIG) + Split copy itemised
-- receipt (v489 SMALL). Finder is opt-in and mutual: a person
-- only sees people who also opted in and share at least one
-- subject, showing only @username and the shared subjects;
-- blocked people never appear either way and no counts are
-- public. Admin sees counts only, never subjects or matches.
-- Receipt copies are clipboard-only on the device; only a
-- count is recorded. Lifetime counters only ever grow. Limits
-- mirror PEOPLE.studyGroup in scripts/config.js (8 subjects,
-- 40 chars each).

insert into public.site_settings (key, value) values
  ('people_study_group_enabled', 'true'),
  ('split_itemised_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_study_group_turned_on', 0),
  ('people_study_group_saves', 0),
  ('split_itemised_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_study_group_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  subjects jsonb not null default '[]'::jsonb
    check (jsonb_typeof(subjects) = 'array'
      and jsonb_array_length(subjects) <= 8),
  opt_in boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.people_study_group_profiles enable row level security;
revoke all on public.people_study_group_profiles
  from public, anon, authenticated;

create or replace function public.people_study_group_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_study_group_enabled' and value = 'false');
$$;
revoke all on function public.people_study_group_enabled()
  from public, anon, authenticated;

-- Own state plus mutual matches. Matches only when the feature
-- is on, the caller opted in with subjects, and the other
-- person also opted in, is discoverable, shares a subject
-- (case-insensitive) and is not blocked either way. Shared
-- subjects use the caller's own wording.
create or replace function public.my_study_group_finder()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects jsonb := '[]'::jsonb;
  v_opt_in boolean := false;
  v_enabled boolean := public.people_study_group_enabled();
  v_matches jsonb := '[]'::jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select g.subjects, g.opt_in into v_subjects, v_opt_in
    from public.people_study_group_profiles g where g.user_id = v_me;
  v_subjects := coalesce(v_subjects, '[]'::jsonb);
  v_opt_in := coalesce(v_opt_in, false);
  if v_enabled and v_opt_in
     and jsonb_array_length(v_subjects) > 0 then
    select coalesce(jsonb_agg(m order by m.shared_count desc,
             lower(m.username)), '[]'::jsonb)
      into v_matches
      from (
        select p.id as "userId", p.username,
          (select jsonb_agg(mine order by ord)
             from jsonb_array_elements_text(v_subjects)
               with ordinality as t(mine, ord)
             where exists (
               select 1 from jsonb_array_elements_text(g.subjects) theirs
                where lower(theirs) = lower(mine))) as "sharedSubjects",
          (select count(*)
             from jsonb_array_elements_text(v_subjects) mine
             where exists (
               select 1 from jsonb_array_elements_text(g.subjects) theirs
                where lower(theirs) = lower(mine))) as shared_count
          from public.people_study_group_profiles g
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
             'sharedSubjects', x -> 'sharedSubjects')
             order by ord), '[]'::jsonb)
      into v_matches
      from jsonb_array_elements(v_matches) with ordinality as t(x, ord);
  end if;
  return jsonb_build_object('enabled', v_enabled, 'optIn', v_opt_in,
    'subjects', v_subjects, 'matches', v_matches);
end; $$;
revoke all on function public.my_study_group_finder() from public, anon;
grant execute on function public.my_study_group_finder() to authenticated;

-- Save own subjects + opt-in. Turning opt-in off always works;
-- turning it on needs the feature on and at least one subject.
create or replace function public.set_study_group_finder(
  p_subjects jsonb, p_opt_in boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_opt_in boolean := coalesce(p_opt_in, false);
  v_subjects jsonb;
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_subjects is null or jsonb_typeof(p_subjects) <> 'array'
     or jsonb_array_length(p_subjects) > 8 then
    return jsonb_build_object('ok', false); end if;
  if exists (select 1 from jsonb_array_elements_text(p_subjects) as elem
              where char_length(btrim(elem)) not between 1 and 40)
     or (select count(distinct lower(btrim(elem)))
           from jsonb_array_elements_text(p_subjects) as elem)
        <> jsonb_array_length(p_subjects) then
    return jsonb_build_object('ok', false); end if;
  select coalesce(jsonb_agg(btrim(elem) order by ord), '[]'::jsonb)
    into v_subjects
    from jsonb_array_elements_text(p_subjects)
      with ordinality as t(elem, ord);
  if v_opt_in and not public.people_study_group_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false); end if;
  if v_opt_in and jsonb_array_length(v_subjects) = 0 then
    return jsonb_build_object('ok', false); end if;
  select g.opt_in into v_was
    from public.people_study_group_profiles g where g.user_id = v_me;
  insert into public.people_study_group_profiles
    (user_id, subjects, opt_in)
  values (v_me, v_subjects, v_opt_in)
  on conflict (user_id) do update
    set subjects = excluded.subjects, opt_in = excluded.opt_in,
        updated_at = now();
  perform public.bump_lifetime_stat('people_study_group_saves');
  perform public.bump_daily_stat('people_study_group_saves');
  if v_opt_in and not coalesce(v_was, false) then
    perform public.bump_lifetime_stat('people_study_group_turned_on');
    perform public.bump_daily_stat('people_study_group_turned_on');
  end if;
  return public.my_study_group_finder()
    || jsonb_build_object('ok', true);
end; $$;
revoke all on function public.set_study_group_finder(jsonb, boolean)
  from public, anon;
grant execute on function public.set_study_group_finder(jsonb, boolean)
  to authenticated;

create or replace function public.admin_people_study_group_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'peopleStudyGroupOptInNow', (select count(*)
      from public.people_study_group_profiles g where g.opt_in),
    'peopleStudyGroupProfilesNow', (select count(*)
      from public.people_study_group_profiles),
    'peopleStudyGroupTurnedOn',
      public.lifetime_stat('people_study_group_turned_on'),
    'peopleStudyGroupSaves',
      public.lifetime_stat('people_study_group_saves'),
    'peopleStudyGroupSavesToday',
      public.daily_stat('people_study_group_saves'));
end; $$;
revoke all on function public.admin_people_study_group_stats()
  from public, anon;
grant execute on function public.admin_people_study_group_stats()
  to authenticated;

-- Copy itemised receipt: count only, never names/items/amounts.
create or replace function public.record_split_itemised_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_itemised_enabled',
                           'split_itemised_copy_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('split_itemised_copies');
  perform public.bump_daily_stat('split_itemised_copies');
end; $$;
revoke all on function public.record_split_itemised_copy()
  from public, anon;
grant execute on function public.record_split_itemised_copy()
  to authenticated;

create or replace function public.admin_split_itemised_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'splitItemisedCopies', public.lifetime_stat('split_itemised_copies'),
    'splitItemisedCopiesToday', public.daily_stat('split_itemised_copies'));
end; $$;
revoke all on function public.admin_split_itemised_copy_stats()
  from public, anon;
grant execute on function public.admin_split_itemised_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

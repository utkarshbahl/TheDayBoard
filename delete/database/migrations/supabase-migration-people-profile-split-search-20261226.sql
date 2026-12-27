-- People profile pages (v409 BIG) + Split expense search/filter
-- (v409 SMALL). Tapping an @username in People opens a plain profile:
-- avatar, status, clubs they marked interested (names only, never
-- any count), Coding handles, and Jam/Games personal bests ONLY when
-- the owner turned their own public toggle on (default off). Split
-- search/filter is client-side over own expenses; this migration
-- only adds its toggle and count-only counters (never which expense,
-- person or category). Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('people_profile_pages_enabled', 'true'),
  ('split_expense_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_profile_views', 0),
  ('people_profile_bests_public', 0),
  ('split_expense_searches', 0)
on conflict (stat_key) do nothing;

alter table public.user_profiles
  add column if not exists profile_bests_public boolean
    not null default false;

-- One plain profile by exact @username, signed-in + discoverable
-- only (same gate as lookup_profile_by_username). Bests are included
-- only for the owner, or when the owner made them public; otherwise
-- the keys are absent entirely, not merely hidden by the client.
create or replace function public.people_profile_page(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  v_profile public.user_profiles%rowtype;
  v_own boolean;
  v_show_bests boolean;
  v_result jsonb;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'people_profile_pages_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  select * into v_profile from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if not found then
    return jsonb_build_object('enabled', true, 'found', false);
  end if;
  v_own := v_profile.id = v_me;
  v_show_bests := v_own or coalesce(v_profile.profile_bests_public, false);
  v_result := jsonb_build_object(
    'enabled', true, 'found', true, 'isOwn', v_own,
    'username', v_profile.username,
    'displayName', coalesce(nullif(trim(v_profile.display_name), ''),
                            v_profile.username),
    'avatarUrl', v_profile.avatar_url,
    'bestsPublic', coalesce(v_profile.profile_bests_public, false),
    'clubs', coalesce((
      select jsonb_agg(i.club_slug order by i.created_at desc)
      from public.club_interests i where i.user_id = v_profile.id),
      '[]'::jsonb),
    'coding', coalesce((
      select jsonb_build_object(
        'codeforces', nullif(trim(c.codeforces_handle), ''),
        'leetcode', nullif(trim(c.leetcode_username), ''))
      from public.coding_profiles c where c.user_id = v_profile.id),
      '{}'::jsonb));
  if not exists (select 1 from public.site_settings
                 where key = 'profile_status_enabled'
                   and value = 'false') then
    v_result := v_result || jsonb_build_object(
      'statusEmoji', v_profile.status_emoji,
      'statusText', v_profile.status_text);
  end if;
  if v_show_bests then
    v_result := v_result || jsonb_build_object(
      'gamesBests', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'game', r.game, 'best', r.best_score)
               order by r.game)
        from public.game_personal_best_records r
        where r.user_id = v_profile.id and r.best_score is not null),
        '[]'::jsonb),
      'jamRecent', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'title', h.track_title, 'subtitle', h.track_subtitle)
               order by h.latest desc)
        from (select distinct on (coalesce(video_id, track_url, track_title))
                     track_title, track_subtitle, created_at as latest
              from public.jam_my_history
              where user_id = v_profile.id
                and nullif(trim(track_title), '') is not null
              order by coalesce(video_id, track_url, track_title),
                       created_at desc) h),
        '[]'::jsonb));
  end if;
  if not v_own then
    perform public.bump_lifetime_stat('people_profile_views');
    perform public.bump_daily_stat('people_profile_views');
  end if;
  return v_result;
end;
$$;
revoke all on function public.people_profile_page(text) from public, anon;
grant execute on function public.people_profile_page(text) to authenticated;

-- Owner-only privacy toggle for their own bests.
create or replace function public.set_my_profile_bests_public(p_public boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'people_profile_pages_enabled'
               and value = 'false') then
    raise exception 'Profile pages are currently turned off';
  end if;
  select coalesce(profile_bests_public, false) into v_was
    from public.user_profiles where id = v_me;
  if not found then
    raise exception 'Create your profile first';
  end if;
  update public.user_profiles
     set profile_bests_public = coalesce(p_public, false)
   where id = v_me;
  if coalesce(p_public, false) and not v_was then
    perform public.bump_lifetime_stat('people_profile_bests_public');
    perform public.bump_daily_stat('people_profile_bests_public');
  end if;
  return jsonb_build_object('ok', true,
                            'bestsPublic', coalesce(p_public, false));
end;
$$;
revoke all on function public.set_my_profile_bests_public(boolean)
  from public, anon;
grant execute on function public.set_my_profile_bests_public(boolean)
  to authenticated;

create or replace function public.admin_people_profile_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleProfileViews', public.lifetime_stat('people_profile_views'),
    'peopleProfileViewsToday', public.daily_stat('people_profile_views'),
    'peopleProfileBestsPublicNow',
      (select count(*) from public.user_profiles
        where profile_bests_public),
    'peopleProfileBestsPublicTotal',
      public.lifetime_stat('people_profile_bests_public'));
end;
$$;
revoke all on function public.admin_people_profile_stats() from public, anon;
grant execute on function public.admin_people_profile_stats() to authenticated;

-- Count-only: one settled Split search/filter use. Never the text,
-- person or category.
create or replace function public.record_split_expense_search()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'split_expense_search_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('split_expense_searches');
  perform public.bump_daily_stat('split_expense_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_split_expense_search() from public, anon;
grant execute on function public.record_split_expense_search() to authenticated;

create or replace function public.admin_split_expense_search_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitExpenseSearches', public.lifetime_stat('split_expense_searches'),
    'splitExpenseSearchesToday', public.daily_stat('split_expense_searches'));
end;
$$;
revoke all on function public.admin_split_expense_search_stats()
  from public, anon;
grant execute on function public.admin_split_expense_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

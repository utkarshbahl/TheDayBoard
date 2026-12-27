-- Home personalised feature suggestions (v570 BIG) +
-- Admin copy feature overview (v570 SMALL). Suggestions
-- are worked out on the person's device from their own
-- signals only -- pinned features, recently opened
-- features with open counts, and the kinds of group
-- plans/clubs they are in -- against the central feature
-- registry; this read returns only that person's own
-- rows and plan kinds, never anyone else's and never
-- titles. Dismissals are own rows (RLS own-select,
-- writes RPC-only) so a dismissed suggestion stays gone
-- for that person only. Copy feature overview is
-- Admin-only clipboard text of the feature directory
-- overview lines; only counts of copies and lines are
-- recorded, never the copied text, and nothing is
-- public. Lifetime counters only ever grow. Labels
-- mirror HOME.featureSuggestions and
-- SEARCH.featureDirectory.adminOverview.copy in
-- config.js.

insert into public.site_settings (key, value) values
  ('home_feature_suggestions_enabled', 'true'),
  ('admin_feature_overview_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('home_feature_suggestions_views', 0),
  ('home_feature_suggestions_shown', 0),
  ('home_feature_suggestions_pins', 0),
  ('home_feature_suggestions_opens', 0),
  ('home_feature_suggestions_dismissals', 0),
  ('admin_feature_overview_copy_copies', 0),
  ('admin_feature_overview_copy_lines', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.user_feature_suggestion_dismissals (
  user_id uuid not null references auth.users (id)
    on delete cascade,
  section_id text not null
    check (section_id ~ '^[a-z][a-z-]{0,39}$'),
  feature_name text not null
    check (char_length(feature_name) between 1 and 80),
  created_at timestamptz not null default now(),
  primary key (user_id, section_id, feature_name)
);
alter table public.user_feature_suggestion_dismissals
  enable row level security;
revoke all on public.user_feature_suggestion_dismissals
  from public, anon, authenticated;
grant select on public.user_feature_suggestion_dismissals
  to authenticated;
drop policy if exists "Own suggestion dismissals only"
  on public.user_feature_suggestion_dismissals;
create policy "Own suggestion dismissals only"
  on public.user_feature_suggestion_dismissals
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function
  public.home_feature_suggestions_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_feature_shortcuts_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_feature_suggestions_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_feature_suggestions_enabled()
  from public, anon, authenticated;

create or replace function
  public.admin_feature_overview_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.admin_feature_directory_overview_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'admin_feature_overview_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.admin_feature_overview_copy_enabled()
  from public, anon, authenticated;

-- Own signals only: pinned, recently opened (with open
-- counts), dismissed, and the kinds of group plans /
-- clubs this person is in (kinds only, no titles).
create or replace function public.my_feature_suggestions(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plans jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_feature_suggestions_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'home_feature_suggestions_views');
    perform public.bump_daily_stat(
      'home_feature_suggestions_views');
  end if;
  v_plans := public.my_home_group_plans(false);
  return jsonb_build_object(
    'enabled', true,
    'pinned', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', s.section_id, 'feature', s.feature_name)
        order by s.pinned_at, s.feature_name)
      from public.user_feature_shortcuts s
      where s.user_id = v_me and s.is_pinned), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', r.section_id, 'feature', r.feature_name,
        'opens', r.open_count)
        order by r.last_opened_at desc)
      from (
        select * from public.user_feature_shortcuts s
        where s.user_id = v_me
          and s.last_opened_at is not null
        order by s.last_opened_at desc
        limit 24) r), '[]'::jsonb),
    'dismissed', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', d.section_id, 'feature', d.feature_name))
      from public.user_feature_suggestion_dismissals d
      where d.user_id = v_me), '[]'::jsonb),
    'planKinds', coalesce((
      select jsonb_agg(distinct p ->> 'kind')
      from jsonb_array_elements(
        coalesce(v_plans -> 'plans', '[]'::jsonb)) p
      where p ->> 'kind' is not null), '[]'::jsonb));
end;
$$;
revoke all on function public.my_feature_suggestions(boolean)
  from public, anon;
grant execute on function public.my_feature_suggestions(boolean)
  to authenticated;

-- Dismiss one suggestion for yourself only. Dismissing
-- again is a no-op and is not counted twice.
create or replace function
  public.dismiss_feature_suggestion(
    p_section text, p_feature text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_inserted integer;
begin
  if v_me is null
      or not public.home_feature_suggestions_enabled()
      or not public.feature_shortcut_valid(
        p_section, p_feature) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.user_feature_suggestion_dismissals (
    user_id, section_id, feature_name)
  values (v_me, p_section, trim(p_feature))
  on conflict (user_id, section_id, feature_name)
    do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 then
    perform public.bump_lifetime_stat(
      'home_feature_suggestions_dismissals');
    perform public.bump_daily_stat(
      'home_feature_suggestions_dismissals');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.dismiss_feature_suggestion(text, text)
  from public, anon;
grant execute on function
  public.dismiss_feature_suggestion(text, text)
  to authenticated;

-- Count-only suggestion actions from Home: how many
-- were shown (bounded), pinned or opened. Never which
-- features.
create or replace function
  public.record_feature_suggestion_action(
    p_action text, p_count integer default 1)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_key text;
  v_count integer;
begin
  if (select auth.uid()) is null
      or not public.home_feature_suggestions_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  v_key := case p_action
    when 'shown' then 'home_feature_suggestions_shown'
    when 'pin' then 'home_feature_suggestions_pins'
    when 'open' then 'home_feature_suggestions_opens'
    else null end;
  v_count := case when p_action = 'shown'
    then least(greatest(coalesce(p_count, 0), 0), 50)
    else 1 end;
  if v_key is null or v_count < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(v_key, v_count);
  perform public.bump_daily_stat(v_key, now(), v_count);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_feature_suggestion_action(text, integer)
  from public, anon;
grant execute on function
  public.record_feature_suggestion_action(text, integer)
  to authenticated;

create or replace function
  public.admin_feature_suggestions_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'suggestionsViews', public.lifetime_stat(
      'home_feature_suggestions_views'),
    'suggestionsViewsToday', public.daily_stat(
      'home_feature_suggestions_views'),
    'suggestionsShown', public.lifetime_stat(
      'home_feature_suggestions_shown'),
    'suggestionsPins', public.lifetime_stat(
      'home_feature_suggestions_pins'),
    'suggestionsOpens', public.lifetime_stat(
      'home_feature_suggestions_opens'),
    'suggestionsDismissals', public.lifetime_stat(
      'home_feature_suggestions_dismissals'),
    'suggestionsDismissedNow', (select count(*)
      from public.user_feature_suggestion_dismissals),
    'suggestionsPeopleDismissed', (select count(
      distinct user_id)
      from public.user_feature_suggestion_dismissals));
end;
$$;
revoke all on function public.admin_feature_suggestions_stats()
  from public, anon;
grant execute on function public.admin_feature_suggestions_stats()
  to authenticated;

-- Copy feature overview: Admin only, clipboard-only
-- lines, counts only (bounded), never the text.
create or replace function
  public.record_admin_feature_overview_copy(
    p_lines integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not public.admin_feature_overview_copy_enabled()
      or p_lines is null or p_lines < 1 or p_lines > 1000 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'admin_feature_overview_copy_copies');
  perform public.bump_daily_stat(
    'admin_feature_overview_copy_copies');
  perform public.bump_lifetime_stat(
    'admin_feature_overview_copy_lines', p_lines);
  perform public.bump_daily_stat(
    'admin_feature_overview_copy_lines', now(), p_lines);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_admin_feature_overview_copy(integer)
  from public, anon;
grant execute on function
  public.record_admin_feature_overview_copy(integer)
  to authenticated;

create or replace function
  public.admin_feature_overview_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'featureOverviewCopies', public.lifetime_stat(
      'admin_feature_overview_copy_copies'),
    'featureOverviewCopiesToday', public.daily_stat(
      'admin_feature_overview_copy_copies'),
    'featureOverviewCopyLines', public.lifetime_stat(
      'admin_feature_overview_copy_lines'));
end;
$$;
revoke all on function public.admin_feature_overview_copy_stats()
  from public, anon;
grant execute on function public.admin_feature_overview_copy_stats()
  to authenticated;

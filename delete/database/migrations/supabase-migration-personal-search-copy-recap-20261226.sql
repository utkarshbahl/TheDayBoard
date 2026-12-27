-- Search personal command palette (v539 BIG) + Profile copy
-- recap (v539 SMALL). Personal search looks only through the
-- signed-in person's own assignments, flashcards, resources,
-- Split groups/expenses, Jam playlists/history, club diary
-- and dates planner, plus discoverable people by @username;
-- sections stay client-side. Nobody else's private rows are
-- ever returned, each part follows its own feature toggle,
-- and only counts of searches/results/groups are recorded,
-- never the query or what matched. Copying the recap records
-- only counts of copies, lines and period, never the lines.
-- Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('search_personal_enabled', 'true'),
  ('profile_recap_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('personal_searches', 0),
  ('personal_search_results', 0),
  ('personal_search_groups', 0),
  ('profile_recap_copies', 0),
  ('profile_recap_copy_lines', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_personal_search(
  p_query text default '',
  p_group text default null,
  p_offset int default 0,
  p_limit int default 6)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_q text := lower(trim(coalesce(p_query, '')));
  v_pat text;
  v_off text[];
  v_offset int := greatest(0, coalesce(p_offset, 0));
  v_limit int := greatest(1, least(coalesce(p_limit, 6), 50));
  v_groups jsonb := '[]'::jsonb;
  v_group jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'search_personal_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'groups', '[]'::jsonb);
  end if;
  if char_length(v_q) < 2 then
    return jsonb_build_object('enabled', true, 'groups', '[]'::jsonb);
  end if;
  v_pat := '%' || replace(replace(replace(v_q, '\', '\\'),
    '%', '\%'), '_', '\_') || '%';
  select coalesce(array_agg(key), '{}') into v_off
    from public.site_settings where value = 'false';

  if (p_group is null or p_group = 'assignments')
     and not ('assignments_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'assignments',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select title,
              subject || ' · due ' || to_char(due_on, 'DD Mon YYYY')
                || ' · ' || status as subtitle,
              count(*) over () as total,
              row_number() over (order by due_on, title) as ord
              from public.academics_assignments
             where user_id = v_me
               and (lower(title) like v_pat escape '\'
                 or lower(subject) like v_pat escape '\')
             order by due_on, title
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'flashcards')
     and not ('flashcards_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'flashcards',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select front as title, subject as subtitle,
              count(*) over () as total,
              row_number() over (order by subject, front) as ord
              from public.revision_flashcards
             where user_id = v_me
               and (lower(front) like v_pat escape '\'
                 or lower(subject) like v_pat escape '\')
             order by subject, front
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'resources')
     and not ('resources_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'resources',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle, 'href', href)
        order by ord), '[]'::jsonb))
      into v_group
      from (select title,
              subject || ' · ' || coalesce(reading_status, 'to read')
                as subtitle,
              url as href,
              count(*) over () as total,
              row_number() over (order by subject, title) as ord
              from public.academics_resource_links
             where user_id = v_me
               and (lower(title) like v_pat escape '\'
                 or lower(subject) like v_pat escape '\'
                 or lower(url) like v_pat escape '\')
             order by subject, title
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'splitGroups')
     and not ('split_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'splitGroups',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select g.name as title, 'Split group' as subtitle,
              count(*) over () as total,
              row_number() over (order by g.name) as ord
              from public.split_groups g
             where lower(g.name) like v_pat escape '\'
               and (g.created_by = v_me or exists (
                 select 1 from public.split_group_members m
                  where m.group_id = g.id and m.user_id = v_me))
             order by g.name
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'splitExpenses')
     and not (v_off && array['split_enabled',
                             'split_shared_enabled']) then
    select jsonb_build_object('id', 'splitExpenses',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select title, subtitle,
              count(*) over () as total,
              row_number() over (order by expense_date desc,
                title) as ord
              from (
                select e.title, e.expense_date,
                  '₹' || trim(to_char(e.amount, 'FM999999990.00'))
                    || ' · ' || to_char(e.expense_date, 'DD Mon YYYY')
                    || ' · ' || coalesce(nullif(trim(g.name), ''),
                      e.category) as subtitle
                  from public.split_group_expenses e
                  join public.split_groups g on g.id = e.group_id
                 where (lower(e.title) like v_pat escape '\'
                     or lower(e.category) like v_pat escape '\'
                     or lower(g.name) like v_pat escape '\')
                   and (g.created_by = v_me or exists (
                     select 1 from public.split_group_members m
                      where m.group_id = g.id and m.user_id = v_me))
                union all
                select e.title, e.expense_date,
                  '₹' || trim(to_char(e.amount, 'FM999999990.00'))
                    || ' · ' || to_char(e.expense_date, 'DD Mon YYYY')
                    || ' · ' || coalesce(
                      nullif(trim(e.group_name), ''), e.category)
                  from public.split_shared_expenses e
                 where (lower(e.title) like v_pat escape '\'
                     or lower(e.category) like v_pat escape '\'
                     or lower(coalesce(e.group_name, ''))
                        like v_pat escape '\')
                   and (e.created_by = v_me or e.paid_by = v_me
                     or v_me = any (e.participant_ids))
              ) all_expenses
             order by expense_date desc, title
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'jamPlaylists')
     and not ('jam_playlists_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'jamPlaylists',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select name as title, 'Your playlist' as subtitle,
              count(*) over () as total,
              row_number() over (order by name) as ord
              from public.jam_playlists
             where owner_id = v_me
               and lower(name) like v_pat escape '\'
             order by name
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'jamHistory')
     and not ('jam_my_history_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'jamHistory',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select title, subtitle,
              count(*) over () as total,
              row_number() over (order by latest desc) as ord
              from (select distinct on (
                      coalesce(nullif(trim(video_id), ''),
                        lower(trim(track_title))))
                      trim(track_title) as title,
                      coalesce(nullif(trim(track_subtitle), ''),
                        'From your Jam history') as subtitle,
                      created_at as latest
                      from public.jam_my_history
                     where user_id = v_me
                       and nullif(trim(coalesce(track_title, '')), '')
                           is not null
                       and (lower(track_title) like v_pat escape '\'
                         or lower(coalesce(track_subtitle, ''))
                            like v_pat escape '\')
                     order by coalesce(nullif(trim(video_id), ''),
                                lower(trim(track_title))),
                              created_at desc) deduped
             order by latest desc
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'clubDiary')
     and not ('clubs_diary_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'clubDiary',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select note as title,
              club_slug || ' · '
                || to_char(entry_date, 'DD Mon YYYY')
                || coalesce(' · ' || nullif(trim(role), ''), '')
                as subtitle,
              count(*) over () as total,
              row_number() over (order by entry_date desc) as ord
              from public.club_diary_entries
             where user_id = v_me
               and (lower(note) like v_pat escape '\'
                 or lower(club_slug) like v_pat escape '\'
                 or lower(coalesce(role, '')) like v_pat escape '\')
             order by entry_date desc
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if (p_group is null or p_group = 'datesPlanner')
     and not ('dates_planner_enabled' = any (v_off)) then
    select jsonb_build_object('id', 'datesPlanner',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select title,
              kind || ' · ' || to_char(starts_on, 'DD Mon YYYY')
                as subtitle,
              count(*) over () as total,
              row_number() over (order by starts_on, title) as ord
              from public.dates_personal_planner
             where user_id = v_me
               and (lower(title) like v_pat escape '\'
                 or lower(kind) like v_pat escape '\'
                 or lower(coalesce(note, '')) like v_pat escape '\')
             order by starts_on, title
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  if p_group is null or p_group = 'people' then
    select jsonb_build_object('id', 'people',
      'total', coalesce(max(total), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'title', title, 'subtitle', subtitle)
        order by ord), '[]'::jsonb))
      into v_group
      from (select '@' || username as title, 'Person' as subtitle,
              count(*) over () as total,
              row_number() over (order by username) as ord
              from public.user_profiles
             where id <> v_me and is_active = true
               and is_discoverable = true
               and username is not null
               and lower(username) like
                   replace(v_pat, '%@', '%') escape '\'
             order by username
             limit v_limit offset v_offset) s;
    if coalesce((v_group ->> 'total')::int, 0) > 0 then
      v_groups := v_groups || v_group; end if;
  end if;

  return jsonb_build_object('enabled', true, 'groups', v_groups);
end;
$$;
revoke all on function
  public.my_personal_search(text, text, int, int) from public, anon;
grant execute on function
  public.my_personal_search(text, text, int, int) to authenticated;

-- Count-only search record: searches, results and groups,
-- never the query text or what matched.
create or replace function public.record_personal_search(
  p_results int default 0, p_groups int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_results int := greatest(0, least(coalesce(p_results, 0), 500));
  v_groups int := greatest(0, least(coalesce(p_groups, 0), 12));
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'search_personal_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('personal_searches');
  perform public.bump_daily_stat('personal_searches');
  if v_results > 0 then
    perform public.bump_lifetime_stat(
      'personal_search_results', v_results);
  end if;
  if v_groups > 0 then
    perform public.bump_lifetime_stat(
      'personal_search_groups', v_groups);
  end if;
end;
$$;
revoke all on function public.record_personal_search(int, int)
  from public, anon;
grant execute on function public.record_personal_search(int, int)
  to authenticated;

create or replace function public.admin_personal_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'personalSearches', public.lifetime_stat('personal_searches'),
    'personalSearchesToday', public.daily_stat('personal_searches'),
    'personalSearchResults',
      public.lifetime_stat('personal_search_results'),
    'personalSearchGroups',
      public.lifetime_stat('personal_search_groups'));
end;
$$;
revoke all on function public.admin_personal_search_stats()
  from public, anon;
grant execute on function public.admin_personal_search_stats()
  to authenticated;

-- Copy recap: count only, never the lines copied.
create or replace function public.record_profile_recap_copy(
  p_period text default 'semester', p_lines int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_lines int := greatest(0, least(coalesce(p_lines, 0), 12));
begin
  if (select auth.uid()) is null then return; end if;
  if p_period not in ('semester', 'year', 'all') then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('profile_recap_copy_enabled',
                           'profile_recap_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('profile_recap_copies');
  perform public.bump_daily_stat('profile_recap_copies');
  if v_lines > 0 then
    perform public.bump_lifetime_stat(
      'profile_recap_copy_lines', v_lines);
  end if;
end;
$$;
revoke all on function
  public.record_profile_recap_copy(text, int) from public, anon;
grant execute on function
  public.record_profile_recap_copy(text, int) to authenticated;

create or replace function public.admin_profile_recap_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'recapCopies', public.lifetime_stat('profile_recap_copies'),
    'recapCopiesToday', public.daily_stat('profile_recap_copies'),
    'recapCopyLines',
      public.lifetime_stat('profile_recap_copy_lines'));
end;
$$;
revoke all on function public.admin_profile_recap_copy_stats()
  from public, anon;
grant execute on function public.admin_profile_recap_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

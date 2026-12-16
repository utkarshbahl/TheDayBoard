-- Extended admin insights: all-page traffic, public table sizes, and storage usage.
-- Run once in Supabase SQL Editor after the traffic analytics, section visibility,
-- and Lost & Found migrations.

alter table public.site_page_views drop constraint if exists site_page_views_page_path_check;
alter table public.site_page_views add constraint site_page_views_page_path_check
  check (page_path in (
    '/', '/about', '/laundry', '/mess-menu', '/bus-timings', '/campus-map',
    '/curriculum', '/placements', '/clubs', '/surveys', '/eateries',
    '/other', '/lost-found', '/speed-test', '/profile', '/study'
  )) not valid;

alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;
alter table public.site_section_visibility
  add constraint site_section_visibility_section_key_check
  check (section_key in (
    'auth', 'laundry', 'mess', 'bus', 'curriculum', 'placements',
    'campus-map', 'clubs', 'surveys', 'eateries', 'lost-found', 'other',
    'community-chat', 'speed-test', 'study', 'study-board', 'countdowns', 'ai-chat'
  )) not valid;

insert into public.site_section_visibility (section_key, is_public)
values ('lost-found', true)
on conflict (section_key) do nothing;
create index if not exists site_page_views_page_created_idx
  on public.site_page_views (page_path, created_at desc);

create or replace function public.admin_get_site_insights(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, storage
as $$
declare
  days_back integer := greatest(7, least(coalesce(p_days, 30), 90));
  local_today date := (now() at time zone 'Asia/Kolkata')::date;
  window_start timestamptz;
  traffic jsonb;
  table_storage jsonb;
  object_storage jsonb := '[]'::jsonb;
  metrics jsonb := '{}'::jsonb;
  metric jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;

  window_start := ((local_today - (days_back - 1))::timestamp at time zone 'Asia/Kolkata');

  with page_rows as (
    select
      page_path,
      count(*)::bigint as views_all,
      count(distinct visitor_id)::bigint as visitors_all,
      count(*) filter (where created_at >= now() - interval '7 days')::bigint as views_7d,
      count(distinct visitor_id) filter (where created_at >= now() - interval '7 days')::bigint as visitors_7d,
      count(*) filter (where created_at >= window_start)::bigint as views_window,
      count(distinct visitor_id) filter (where created_at >= window_start)::bigint as visitors_window,
      max(created_at) as last_seen
    from public.site_page_views
    group by page_path
  ), daily_rows as (
    select
      (created_at at time zone 'Asia/Kolkata')::date as local_day,
      count(*)::bigint as page_views,
      count(distinct visitor_id)::bigint as visitors
    from public.site_page_views
    where created_at >= window_start
    group by 1
  ), day_series as (
    select generate_series(local_today - (days_back - 1), local_today, interval '1 day')::date as local_day
  )
  select jsonb_build_object(
    'window_days', days_back,
    'page_views_all', (select count(*) from public.site_page_views),
    'visitors_all', (select count(distinct visitor_id) from public.site_page_views),
    'page_views_7d', (select count(*) from public.site_page_views where created_at >= now() - interval '7 days'),
    'visitors_7d', (select count(distinct visitor_id) from public.site_page_views where created_at >= now() - interval '7 days'),
    'page_views_window', (select count(*) from public.site_page_views where created_at >= window_start),
    'visitors_window', (select count(distinct visitor_id) from public.site_page_views where created_at >= window_start),
    'pages', coalesce((select jsonb_agg(to_jsonb(page_rows) order by views_window desc, page_path) from page_rows), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', day_series.local_day,
        'page_views', coalesce(daily_rows.page_views, 0),
        'visitors', coalesce(daily_rows.visitors, 0)
      ) order by day_series.local_day)
      from day_series left join daily_rows using (local_day)
    ), '[]'::jsonb)
  ) into traffic;

  select coalesce(jsonb_agg(jsonb_build_object(
    'table', schemaname || '.' || relname,
    'estimated_rows', n_live_tup,
    'total_bytes', pg_total_relation_size(relid)
  ) order by pg_total_relation_size(relid) desc), '[]'::jsonb)
  into table_storage
  from pg_stat_user_tables
  where schemaname = 'public';

  if to_regclass('public.user_profiles') is not null then
    execute $query$
      select jsonb_build_object(
        'total', count(*),
        'active', count(*) filter (where is_active),
        'suspended', count(*) filter (where not is_active),
        'new_30d', count(*) filter (where created_at >= now() - interval '30 days')
      ) from public.user_profiles
    $query$ into metric;
    metrics := metrics || jsonb_build_object('profiles', metric);
  end if;

  if to_regclass('public.surveys') is not null then
    execute $query$
      select jsonb_build_object(
        'total', count(*),
        'published', count(*) filter (where is_published),
        'drafts', count(*) filter (where not is_published),
        'new_30d', count(*) filter (where created_at >= now() - interval '30 days')
      ) from public.surveys
    $query$ into metric;
    metrics := metrics || jsonb_build_object('surveys', metric);
  end if;

  if to_regclass('public.survey_responses') is not null then
    execute $query$
      select jsonb_build_object(
        'total', count(*),
        'new_30d', count(*) filter (where submitted_at >= now() - interval '30 days'),
        'latest', max(submitted_at)
      ) from public.survey_responses
    $query$ into metric;
    metrics := metrics || jsonb_build_object('survey_responses', metric);
  end if;

  if to_regclass('public.lost_found_items') is not null then
    execute $query$
      select jsonb_build_object(
        'total', count(*),
        'pending', count(*) filter (where status = 'pending'),
        'approved', count(*) filter (where status = 'approved'),
        'rejected', count(*) filter (where status = 'rejected'),
        'new_30d', count(*) filter (where created_at >= now() - interval '30 days')
      ) from public.lost_found_items
    $query$ into metric;
    metrics := metrics || jsonb_build_object('lost_found', metric);
  end if;

  if to_regclass('public.community_chat_messages') is not null then
    execute $query$
      select jsonb_build_object(
        'active', count(*) filter (where expires_at > now()),
        'new_24h', count(*) filter (where created_at >= now() - interval '24 hours'),
        'new_30d', count(*) filter (where created_at >= now() - interval '30 days')
      ) from public.community_chat_messages
    $query$ into metric;
    metrics := metrics || jsonb_build_object('community_chat', metric);
  end if;

  if to_regclass('public.course_mark_schemes') is not null then
    execute 'select jsonb_build_object(''total'', count(*), ''updated_30d'', count(*) filter (where updated_at >= now() - interval ''30 days'')) from public.course_mark_schemes' into metric;
    metrics := metrics || jsonb_build_object('mark_schemes', metric);
  end if;

  if to_regclass('public.site_section_visibility') is not null then
    execute 'select jsonb_build_object(''total'', count(*), ''public'', count(*) filter (where is_public), ''hidden'', count(*) filter (where not is_public)) from public.site_section_visibility' into metric;
    metrics := metrics || jsonb_build_object('page_controls', metric);
  end if;

  if to_regclass('public.site_settings') is not null then
    execute 'select jsonb_build_object(''total'', count(*), ''curriculum_data'', bool_or(key = ''curriculum_data''), ''mess_menu_data'', bool_or(key = ''mess_menu_data'')) from public.site_settings' into metric;
    metrics := metrics || jsonb_build_object('site_settings', metric);
  end if;

  if to_regclass('public.laundry_status') is not null then
    execute 'select jsonb_build_object(''ready_token'', ready_token, ''updated_at'', updated_at) from public.laundry_status where id = 1' into metric;
    metrics := metrics || jsonb_build_object('laundry', coalesce(metric, '{}'::jsonb));
  end if;

  if to_regclass('storage.objects') is not null then
    execute $query$
      select coalesce(jsonb_agg(jsonb_build_object(
        'bucket', bucket_id,
        'objects', object_count,
        'bytes', total_bytes
      ) order by total_bytes desc), '[]'::jsonb)
      from (
        select bucket_id, count(*)::bigint as object_count,
          coalesce(sum(case when coalesce(metadata ->> 'size', '') ~ '^[0-9]+$'
            then (metadata ->> 'size')::bigint else 0 end), 0)::bigint as total_bytes
        from storage.objects group by bucket_id
      ) buckets
    $query$ into object_storage;
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'traffic', traffic,
    'metrics', metrics,
    'database_tables', table_storage,
    'storage_buckets', object_storage
  );
end;
$$;

revoke all on function public.admin_get_site_insights(integer) from public;
grant execute on function public.admin_get_site_insights(integer) to authenticated;

notify pgrst, 'reload schema';

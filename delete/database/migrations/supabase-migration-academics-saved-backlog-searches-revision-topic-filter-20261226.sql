-- Academics saved backlog searches (v677 BIG)
-- + Coding saved revision search topic filter
-- (v677 SMALL). Saved backlog searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus an optional subject from
-- the subjects present in their own backlog and
-- an optional reason, priority and status from
-- the backlog tracker's own central lists); the
-- line naming their own backlog entries that
-- match (keyword in subject or topic) is worked
-- out on open on the server from their own
-- backlog only -- subject, topic, status,
-- priority, clear-by and cleared dates, never
-- notes -- nothing about a match is stored and
-- no alerts are sent. Topic filter: plain All
-- plus each central topic present in your own
-- saved revision searches (any-topic searches
-- only under All), in central topic order,
-- composing with the own-search text. Only a
-- count of uses is recorded, never which
-- topic. Lifetime counters only grow. Bounds
-- mirror ACADEMICS.savedBacklogSearches,
-- ACADEMICS.backlogTracker and
-- CODING.revisionQueue.savedSearches
-- .topicFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_backlog_searches_enabled',
    'true'),
  ('coding_saved_revision_searches_topic_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_backlog_searches_added', 0),
  ('academics_saved_backlog_searches_edited', 0),
  ('academics_saved_backlog_searches_deleted', 0),
  ('academics_saved_backlog_searches_views', 0),
  ('coding_saved_revision_search_topic_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_backlog_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  reason text not null default ''
    check (reason in ('', 'missed-class',
      'not-understood', 'ran-out-of-time',
      'revision-pending', 'other')),
  priority text not null default ''
    check (priority in ('', 'high', 'medium',
      'low')),
  status text not null default ''
    check (status in ('', 'open', 'in-progress',
      'cleared')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_backlog_searches_user_idx
  on public.academics_saved_backlog_searches
  (user_id, created_at desc);

alter table public.academics_saved_backlog_searches
  enable row level security;
revoke all on public.academics_saved_backlog_searches
  from public, anon;
revoke all on public.academics_saved_backlog_searches
  from authenticated;
grant select on public.academics_saved_backlog_searches
  to authenticated;
drop policy if exists
  "Own academics saved backlog searches only"
  on public.academics_saved_backlog_searches;
create policy
  "Own academics saved backlog searches only"
  on public.academics_saved_backlog_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_backlog_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_backlog_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_backlog_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_backlog_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_backlog_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_backlog_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_backlog_enabled();
$$;
revoke all on function
  public.academics_saved_backlog_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Subjects are the distinct subjects
-- present in the caller's own backlog. Matches
-- are only the caller's own backlog entries, by
-- subject and topic; never notes. None while
-- off or while the tracker is off.
create or replace function
  public.my_academics_saved_backlog_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_backlog_searches_enabled();
  v_parent boolean := public
    .academics_saved_backlog_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_backlog_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_backlog_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjects', case
      when v_enabled and v_parent then coalesce((
        select jsonb_agg(d.subject order by d.subject)
        from (select distinct btrim(i.subject) as subject
              from public.academics_backlog_items i
              where i.user_id = v_me
                and btrim(i.subject) <> '') d),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'reason', s.reason,
          'priority', s.priority,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'subject', i.subject,
                  'topic', i.topic,
                  'status', i.status,
                  'priority', i.priority,
                  'clearBy', i.clear_by,
                  'clearedOn', i.cleared_on)
                order by i.status = 'cleared',
                  i.clear_by nulls last, i.subject,
                  i.topic)
              from public.academics_backlog_items i
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where i.user_id = v_me
                and (s.subject = ''
                  or btrim(i.subject) = s.subject)
                and (s.reason = ''
                  or i.reason = s.reason)
                and (s.priority = ''
                  or i.priority = s.priority)
                and (s.status = ''
                  or i.status = s.status)
                and (
                  lower(i.subject) like
                    '%' || k.kw || '%'
                  or lower(i.topic) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_backlog_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_backlog_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_backlog_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. A chosen
-- subject must be present in your own backlog
-- (or already be this saved search's subject,
-- so editing still works if the entry it came
-- from was deleted); reason, priority and
-- status must come from the central lists (or
-- be empty for any).
create or replace function
  public.save_academics_saved_backlog_search(
    p_id uuid,
    p_keyword text,
    p_subject text,
    p_reason text,
    p_priority text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_priority text := btrim(coalesce(p_priority, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_backlog_searches_enabled()
      or not public
        .academics_saved_backlog_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80
      or v_reason not in ('', 'missed-class',
        'not-understood', 'ran-out-of-time',
        'revision-pending', 'other')
      or v_priority not in ('', 'high', 'medium',
        'low')
      or v_status not in ('', 'open', 'in-progress',
        'cleared')
      or (v_subject <> ''
        and not exists (
          select 1 from public.academics_backlog_items i
          where i.user_id = v_me
            and btrim(i.subject) = v_subject)
        and not exists (
          select 1
          from public.academics_saved_backlog_searches s
          where s.id = p_id and s.user_id = v_me
            and s.subject = v_subject)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_backlog_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_backlog_searches (
        user_id, keyword, subject, reason, priority,
        status)
    values (v_me, v_keyword, v_subject, v_reason,
      v_priority, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_backlog_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_backlog_searches_added');
  else
    update public.academics_saved_backlog_searches
    set keyword = v_keyword,
        subject = v_subject,
        reason = v_reason,
        priority = v_priority,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_backlog_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_backlog_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_backlog_search(
    uuid, text, text, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_backlog_search(
    uuid, text, text, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_backlog_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_backlog_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_backlog_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_backlog_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_backlog_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_backlog_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_backlog_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedBacklogSearchesNow',
      (select count(*)
        from public.academics_saved_backlog_searches),
    'academicsSavedBacklogSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_backlog_searches),
    'academicsSavedBacklogSearchesAdded',
      public.lifetime_stat(
        'academics_saved_backlog_searches_added'),
    'academicsSavedBacklogSearchesAddedToday',
      public.daily_stat(
        'academics_saved_backlog_searches_added'),
    'academicsSavedBacklogSearchesEdited',
      public.lifetime_stat(
        'academics_saved_backlog_searches_edited'),
    'academicsSavedBacklogSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_backlog_searches_deleted'),
    'academicsSavedBacklogSearchViews',
      public.lifetime_stat(
        'academics_saved_backlog_searches_views'),
    'academicsSavedBacklogSearchViewsToday',
      public.daily_stat(
        'academics_saved_backlog_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_backlog_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_backlog_search_stats()
  to authenticated;

create or replace function
  public.coding_saved_revision_search_topic_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_saved_revision_searches_enabled()
    and public
      .coding_saved_revision_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_saved_revision_searches_topic_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_saved_revision_search_topic_filter_enabled()
  from public, anon, authenticated;

-- Coding saved revision searches read gains
-- the topic filter toggle state (v677 SMALL);
-- otherwise the v676 read is unchanged.
create or replace function
  public.my_coding_saved_revision_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_saved_revision_searches_enabled();
  v_parent boolean := public
    .coding_saved_revision_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_revision_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_revision_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'topicFilterEnabled', public
      .coding_saved_revision_search_topic_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'topic', s.topic,
          'status', s.status,
          'confidence', s.confidence,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', q.title,
                  'topic', q.topic,
                  'status', q.status,
                  'dueDate', q.due_date,
                  'doneOn', q.done_on)
                order by q.status = 'done',
                  q.due_date, q.title)
              from public.coding_revision_queue_items q
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where q.user_id = v_me
                and (s.topic = '' or q.topic = s.topic)
                and (s.status = ''
                  or q.status = s.status)
                and (s.confidence = ''
                  or q.confidence = s.confidence)
                and (
                  lower(q.title) like
                    '%' || k.kw || '%'
                  or lower(q.topic) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_revision_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_saved_revision_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_revision_searches(boolean)
  to authenticated;

-- Count a topic-filter use; never which topic.
create or replace function
  public.record_coding_saved_revision_search_topic_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_saved_revision_search_topic_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_revision_search_topic_filter_uses');
  perform public.bump_daily_stat(
    'coding_saved_revision_search_topic_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_saved_revision_search_topic_filter()
  from public, anon;
grant execute on function
  public.record_coding_saved_revision_search_topic_filter()
  to authenticated;

create or replace function
  public.admin_coding_saved_revision_search_topic_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedRevisionSearchTopicFilterUses',
      public.lifetime_stat(
        'coding_saved_revision_search_topic_filter_uses'),
    'codingSavedRevisionSearchTopicFilterUsesToday',
      public.daily_stat(
        'coding_saved_revision_search_topic_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_saved_revision_search_topic_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_revision_search_topic_filter_stats()
  to authenticated;

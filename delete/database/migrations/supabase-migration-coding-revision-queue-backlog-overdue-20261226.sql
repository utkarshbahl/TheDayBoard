-- Coding revision queue (v617 BIG) + Academics backlog
-- overdue-only filter (v617 SMALL).
-- Queue: a signed-in person keeps their own problems
-- to revisit (title, optional validated link, central
-- platform and topic, due date, central confidence,
-- due or done status with a done date, and a revisit
-- log with date and central outcome), with a plain
-- overdue line in the client. Own-only, no public
-- aggregate counts, no ratings.
-- Filter: plain Overdue only toggle over your own
-- backlog, composing with search and the subject,
-- status and priority filters; only a count of uses
-- is recorded. Lifetime counters only grow. Bounds
-- mirror CODING.revisionQueue (platforms from
-- CODING.problemLog, topics from CODING.topics) and
-- ACADEMICS.backlogTracker.overdueFilter.

insert into public.site_settings (key, value) values
  ('coding_revision_queue_enabled', 'true'),
  ('academics_backlog_overdue_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_revision_queue_items_added', 0),
  ('coding_revision_queue_items_edited', 0),
  ('coding_revision_queue_status_changes', 0),
  ('coding_revision_queue_revisits_logged', 0),
  ('coding_revision_queue_items_deleted', 0),
  ('coding_revision_queue_board_views', 0),
  ('academics_backlog_overdue_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_revision_queue_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 120),
  link text not null default ''
    check (char_length(link) <= 500
      and (link = '' or link ~* '^https?://[^[:space:]]+$')),
  platform text not null
    check (platform in ('Codeforces', 'LeetCode',
      'CodeChef', 'HackerRank', 'AtCoder', 'Other')),
  topic text not null
    check (topic in ('Arrays', 'Strings', 'Linked List',
      'Stack', 'Queue', 'Hashing', 'Binary Search',
      'Two Pointers', 'Sliding Window', 'Recursion',
      'Sorting', 'Trees', 'Binary Search Tree', 'Heap',
      'Graph', 'Dynamic Programming', 'Greedy',
      'Backtracking', 'Bit Manipulation', 'Math')),
  due_date date not null,
  confidence text not null default 'okay'
    check (confidence in ('shaky', 'okay', 'confident')),
  status text not null default 'due'
    check (status in ('due', 'done')),
  done_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'done' and done_on is not null)
    or (status <> 'done' and done_on is null))
);
create index if not exists coding_revision_queue_items_user_idx
  on public.coding_revision_queue_items (user_id, due_date);

create table if not exists public.coding_revision_queue_logs (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null
    references public.coding_revision_queue_items (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  outcome text not null
    check (outcome in ('solved-again', 'needed-hint',
      'still-stuck', 'skipped')),
  revisited_on date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists coding_revision_queue_logs_item_idx
  on public.coding_revision_queue_logs
    (item_id, revisited_on desc, created_at desc);

alter table public.coding_revision_queue_items
  enable row level security;
revoke all on public.coding_revision_queue_items
  from public, anon;
revoke all on public.coding_revision_queue_items
  from authenticated;
grant select on public.coding_revision_queue_items
  to authenticated;
drop policy if exists "Own coding revision queue items only"
  on public.coding_revision_queue_items;
create policy "Own coding revision queue items only"
  on public.coding_revision_queue_items
  for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.coding_revision_queue_logs
  enable row level security;
revoke all on public.coding_revision_queue_logs
  from public, anon;
revoke all on public.coding_revision_queue_logs
  from authenticated;
grant select on public.coding_revision_queue_logs
  to authenticated;
drop policy if exists "Own coding revision queue logs only"
  on public.coding_revision_queue_logs;
create policy "Own coding revision queue logs only"
  on public.coding_revision_queue_logs
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_revision_queue_items') then
    alter publication supabase_realtime
      add table public.coding_revision_queue_items;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_revision_queue_logs') then
    alter publication supabase_realtime
      add table public.coding_revision_queue_logs;
  end if;
end $$;

create or replace function
  public.coding_revision_queue_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_revision_queue_enabled'
      and value = 'false');
$$;
revoke all on function public.coding_revision_queue_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_backlog_overdue_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_backlog_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'academics_backlog_overdue_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_backlog_overdue_filter_enabled()
  from public, anon, authenticated;

-- Own read: every queue item with its revisit log,
-- newest first.
create or replace function public.my_coding_revision_queue(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.coding_revision_queue_enabled() then
    perform public.bump_lifetime_stat(
      'coding_revision_queue_board_views');
    perform public.bump_daily_stat(
      'coding_revision_queue_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.coding_revision_queue_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'title', i.title,
          'link', i.link,
          'platform', i.platform,
          'topic', i.topic,
          'dueDate', i.due_date,
          'confidence', i.confidence,
          'status', i.status,
          'doneOn', i.done_on,
          'createdAt', i.created_at,
          'logs', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', l.id,
                'outcome', l.outcome,
                'revisitedOn', l.revisited_on)
              order by l.revisited_on desc,
                l.created_at desc)
            from public.coding_revision_queue_logs l
            where l.item_id = i.id and l.user_id = v_me),
            '[]'::jsonb))
        order by i.created_at desc)
      from public.coding_revision_queue_items i
      where i.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_revision_queue(boolean)
  from public, anon;
grant execute on function public.my_coding_revision_queue(boolean)
  to authenticated;

-- Add or edit an own queue item. A done item stamps
-- today; any other status clears that date.
create or replace function
  public.save_coding_revision_queue_item(
    p_item_id uuid, p_title text, p_link text,
    p_platform text, p_topic text, p_due_date date,
    p_confidence text, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_link text := btrim(coalesce(p_link, ''));
  v_done_on date := case when p_status = 'done'
    then current_date else null end;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_revision_queue_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 120
     or char_length(v_link) > 500
     or (v_link <> ''
       and v_link !~* '^https?://[^[:space:]]+$')
     or p_platform is null
     or p_platform not in ('Codeforces', 'LeetCode',
       'CodeChef', 'HackerRank', 'AtCoder', 'Other')
     or p_topic is null
     or p_topic not in ('Arrays', 'Strings',
       'Linked List', 'Stack', 'Queue', 'Hashing',
       'Binary Search', 'Two Pointers', 'Sliding Window',
       'Recursion', 'Sorting', 'Trees',
       'Binary Search Tree', 'Heap', 'Graph',
       'Dynamic Programming', 'Greedy', 'Backtracking',
       'Bit Manipulation', 'Math')
     or p_due_date is null
     or extract(year from p_due_date) < 2000
     or extract(year from p_due_date) > 2100
     or p_confidence is null
     or p_confidence not in ('shaky', 'okay', 'confident')
     or p_status is null
     or p_status not in ('due', 'done')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_item_id is null then
    if (select count(*)
        from public.coding_revision_queue_items
        where user_id = v_me) >= 500 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_revision_queue_items (
      user_id, title, link, platform, topic, due_date,
      confidence, status, done_on)
    values (v_me, v_title, v_link, p_platform, p_topic,
      p_due_date, p_confidence, p_status, v_done_on)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_revision_queue_items_added');
    perform public.bump_daily_stat(
      'coding_revision_queue_items_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.coding_revision_queue_items
  set title = v_title, link = v_link,
      platform = p_platform, topic = p_topic,
      due_date = p_due_date, confidence = p_confidence,
      status = p_status,
      done_on = case when p_status = 'done'
        then coalesce(done_on, current_date) else null end,
      updated_at = now()
  where id = p_item_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own revision queue items only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_revision_queue_items_edited');
  perform public.bump_daily_stat(
    'coding_revision_queue_items_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_coding_revision_queue_item(
  uuid, text, text, text, text, date, text, text)
  from public, anon;
grant execute on function public.save_coding_revision_queue_item(
  uuid, text, text, text, text, date, text, text)
  to authenticated;

-- Mark done or reopen. Only a real change counts;
-- done stamps today, reopening clears the date.
create or replace function
  public.set_coding_revision_queue_status(
    p_item_id uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_revision_queue_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_status is null or p_status not in ('due', 'done') then
    return jsonb_build_object('ok', false);
  end if;
  update public.coding_revision_queue_items
  set status = p_status,
      done_on = case when p_status = 'done'
        then coalesce(done_on, current_date) else null end,
      updated_at = now()
  where id = p_item_id and user_id = v_me
    and status <> p_status
  returning id into v_id;
  if v_id is null then
    if exists (select 1
               from public.coding_revision_queue_items
               where id = p_item_id and user_id = v_me) then
      return jsonb_build_object('ok', true, 'unchanged', true);
    end if;
    raise exception 'Own revision queue items only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_revision_queue_status_changes');
  perform public.bump_daily_stat(
    'coding_revision_queue_status_changes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.set_coding_revision_queue_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_coding_revision_queue_status(uuid, text)
  to authenticated;

-- Log one revisit of an own item: date (not future)
-- plus a central outcome.
create or replace function public.log_coding_revision_revisit(
  p_item_id uuid, p_outcome text, p_revisited_on date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_revision_queue_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_outcome is null
     or p_outcome not in ('solved-again', 'needed-hint',
       'still-stuck', 'skipped')
     or p_revisited_on is null
     or p_revisited_on > current_date
     or extract(year from p_revisited_on) < 2000
  then
    return jsonb_build_object('ok', false);
  end if;
  if not exists (select 1
                 from public.coding_revision_queue_items
                 where id = p_item_id and user_id = v_me) then
    raise exception 'Own revision queue items only';
  end if;
  insert into public.coding_revision_queue_logs (
    item_id, user_id, outcome, revisited_on)
  values (p_item_id, v_me, p_outcome, p_revisited_on)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'coding_revision_queue_revisits_logged');
  perform public.bump_daily_stat(
    'coding_revision_queue_revisits_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.log_coding_revision_revisit(uuid, text, date)
  from public, anon;
grant execute on function
  public.log_coding_revision_revisit(uuid, text, date)
  to authenticated;

-- Deleting your own item (and its log) still works
-- while off.
create or replace function
  public.delete_coding_revision_queue_item(p_item_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_revision_queue_items
  where id = p_item_id and user_id = v_me;
  if not found then
    raise exception 'Own revision queue items only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_revision_queue_items_deleted');
  perform public.bump_daily_stat(
    'coding_revision_queue_items_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_revision_queue_item(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_revision_queue_item(uuid)
  to authenticated;

create or replace function
  public.admin_coding_revision_queue_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'revisionQueueItemsNow', (select count(*)
      from public.coding_revision_queue_items),
    'revisionQueuePeopleNow', (select count(distinct user_id)
      from public.coding_revision_queue_items),
    'revisionQueueDueNow', (select count(*)
      from public.coding_revision_queue_items
      where status = 'due'),
    'revisionQueueDoneNow', (select count(*)
      from public.coding_revision_queue_items
      where status = 'done'),
    'revisionQueueOverdueNow', (select count(*)
      from public.coding_revision_queue_items
      where status <> 'done' and due_date < current_date),
    'revisionQueueLogsNow', (select count(*)
      from public.coding_revision_queue_logs),
    'revisionQueueItemsAdded', public.lifetime_stat(
      'coding_revision_queue_items_added'),
    'revisionQueueItemsAddedToday', public.daily_stat(
      'coding_revision_queue_items_added'),
    'revisionQueueItemsEdited', public.lifetime_stat(
      'coding_revision_queue_items_edited'),
    'revisionQueueStatusChanges', public.lifetime_stat(
      'coding_revision_queue_status_changes'),
    'revisionQueueRevisitsLogged', public.lifetime_stat(
      'coding_revision_queue_revisits_logged'),
    'revisionQueueItemsDeleted', public.lifetime_stat(
      'coding_revision_queue_items_deleted'),
    'revisionQueueBoardViews', public.lifetime_stat(
      'coding_revision_queue_board_views'),
    'revisionQueueBoardViewsToday', public.daily_stat(
      'coding_revision_queue_board_views'));
end;
$$;
revoke all on function
  public.admin_coding_revision_queue_stats()
  from public, anon;
grant execute on function
  public.admin_coding_revision_queue_stats()
  to authenticated;

-- Own backlog read gains the overdue-filter toggle
-- state (v617 SMALL); otherwise the v616 read is
-- unchanged.
create or replace function public.my_academics_backlog_items(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.academics_backlog_enabled() then
    perform public.bump_lifetime_stat(
      'academics_backlog_board_views');
    perform public.bump_daily_stat(
      'academics_backlog_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.academics_backlog_enabled(),
    'overdueFilterEnabled',
      public.academics_backlog_overdue_filter_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'subject', i.subject,
          'topic', i.topic,
          'reason', i.reason,
          'priority', i.priority,
          'clearBy', i.clear_by,
          'status', i.status,
          'clearedOn', i.cleared_on,
          'notes', i.notes,
          'createdAt', i.created_at)
        order by i.created_at desc)
      from public.academics_backlog_items i
      where i.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_academics_backlog_items(boolean)
  from public, anon;
grant execute on function public.my_academics_backlog_items(boolean)
  to authenticated;

-- Count one overdue-filter use; never any detail.
create or replace function
  public.record_academics_backlog_overdue_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.academics_backlog_overdue_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_backlog_overdue_filter_uses');
  perform public.bump_daily_stat(
    'academics_backlog_overdue_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_backlog_overdue_filter()
  from public, anon;
grant execute on function
  public.record_academics_backlog_overdue_filter()
  to authenticated;

create or replace function
  public.admin_academics_backlog_overdue_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'backlogOverdueFilterUses', public.lifetime_stat(
      'academics_backlog_overdue_filter_uses'),
    'backlogOverdueFilterUsesToday', public.daily_stat(
      'academics_backlog_overdue_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_backlog_overdue_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_backlog_overdue_filter_stats()
  to authenticated;

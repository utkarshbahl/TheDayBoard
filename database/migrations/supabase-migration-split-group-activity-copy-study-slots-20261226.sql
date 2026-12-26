-- Split group activity feed + expense comments (v524 BIG) +
-- People copy study slots (v524 SMALL). The activity timeline
-- is built from data members already see (group created,
-- members joined, expenses added, settlements, comments);
-- comments are text-only on a group expense, only group
-- members can read or add them, only the author can delete
-- their own, and each member has a private last-seen marker
-- for the unread indicator. No public counts. Copying study
-- slots is clipboard-only on the device; only counts of
-- copies and slots copied are recorded, never who or when.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('split_group_activity_enabled', 'true'),
  ('people_study_slots_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_group_comments_posted', 0),
  ('people_study_slots_copies', 0),
  ('people_study_slots_copied', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_group_expense_comments (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.split_groups (id)
    on delete cascade,
  expense_id uuid not null
    references public.split_group_expenses (id) on delete cascade,
  author_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null
    check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists split_group_comments_group_idx
  on public.split_group_expense_comments (group_id, created_at);
create index if not exists split_group_comments_expense_idx
  on public.split_group_expense_comments (expense_id, created_at);
alter table public.split_group_expense_comments
  enable row level security;
revoke all on public.split_group_expense_comments
  from public, anon;
grant select on public.split_group_expense_comments
  to authenticated;
revoke insert, update, delete
  on public.split_group_expense_comments from authenticated;
drop policy if exists "Split group members only"
  on public.split_group_expense_comments;
create policy "Split group members only"
  on public.split_group_expense_comments
  for select to authenticated
  using (public.is_split_group_member(
    group_id, (select auth.uid())));
do $$
begin
  alter publication supabase_realtime
    add table public.split_group_expense_comments;
exception when duplicate_object then null;
end $$;

-- Private per-member last-seen marker for unread comments.
create table if not exists public.split_group_comment_reads (
  group_id uuid not null references public.split_groups (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  last_seen_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
alter table public.split_group_comment_reads
  enable row level security;
revoke all on public.split_group_comment_reads
  from public, anon, authenticated;

create or replace function public.split_group_activity_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_groups_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_group_activity_enabled'
        and value = 'false');
$$;
revoke all on function public.split_group_activity_enabled()
  from public, anon, authenticated;

-- my_split_groups: same as before, plus activityEnabled and,
-- per group, createdAt, member joinedAt, expense createdAt,
-- expense comments (members only) and my unread comment count.
create or replace function public.my_split_groups()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  tpl public.split_group_templates;
  due date;
  guard int;
  v_expense uuid;
  v_added int := 0;
  v_activity boolean := public.split_group_activity_enabled();
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if public.split_group_templates_enabled() then
    for tpl in
      select t.* from public.split_group_templates t
      where t.cadence <> 'once' and not t.paused
        and t.next_due <= ist_today
        and public.is_split_group_member(t.group_id, v_me)
      order by t.next_due
      for update skip locked
    loop
      due := tpl.next_due;
      guard := 0;
      while due <= ist_today and guard < 520 loop
        insert into public.split_group_template_occurrences
          (template_id, due_date)
        values (tpl.id, due)
        on conflict do nothing;
        if found then
          v_expense := public.split_group_template_add_expense(
            tpl, due, tpl.created_by);
          if v_expense is not null then
            update public.split_group_template_occurrences
            set expense_id = v_expense
            where template_id = tpl.id and due_date = due;
            v_added := v_added + 1;
          end if;
        end if;
        due := public.split_recurring_advance(
          due, tpl.cadence, tpl.anchor_day);
        guard := guard + 1;
      end loop;
      update public.split_group_templates
      set next_due = due where id = tpl.id;
    end loop;
    if v_added > 0 then
      perform public.split_group_template_bump('generated', v_added);
    end if;
  end if;
  return jsonb_build_object(
    'enabled', public.split_groups_enabled(),
    'templatesEnabled', public.split_group_templates_enabled(),
    'activityEnabled', v_activity,
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'createdBy', g.created_by,
        'createdAt', g.created_at,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id,
            'name', coalesce(p.display_name, '@' || p.username),
            'username', p.username,
            'avatar_url', coalesce(p.avatar_url, ''),
            'joinedAt', m.created_at)
            order by p.username)
          from public.split_group_members m
          join public.user_profiles p on p.id = m.user_id
          where m.group_id = g.id), '[]'::jsonb),
        'expenses', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', e.id, 'title', e.title, 'amount', e.amount,
            'category', e.category, 'date', e.expense_date,
            'paidBy', e.paid_by, 'splitAmong', e.split_among,
            'shares', e.shares,
            'people', e.people, 'createdBy', e.created_by,
            'createdAt', e.created_at)
            order by e.expense_date desc, e.created_at desc)
          from public.split_group_expenses e
          where e.group_id = g.id), '[]'::jsonb),
        'templates', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', t.id, 'title', t.title, 'amount', t.amount,
            'category', t.category, 'cadence', t.cadence,
            'nextDue', t.next_due, 'paused', t.paused,
            'paidBy', t.paid_by, 'splitAmong', t.split_among,
            'createdBy', t.created_by)
            order by t.created_at)
          from public.split_group_templates t
          where t.group_id = g.id), '[]'::jsonb),
        'settlements', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'fromUser', s.from_user, 'toUser', s.to_user,
            'amount', s.amount, 'date', s.created_at)
            order by s.created_at desc)
          from public.split_group_settlements s
          where s.group_id = g.id), '[]'::jsonb),
        'comments', case when v_activity then coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', c.id, 'expenseId', c.expense_id,
            'authorId', c.author_id, 'username', p.username,
            'body', c.body, 'createdAt', c.created_at,
            'mine', c.author_id = v_me)
            order by c.created_at)
          from public.split_group_expense_comments c
          join public.user_profiles p on p.id = c.author_id
          where c.group_id = g.id), '[]'::jsonb)
          else '[]'::jsonb end,
        'unreadComments', case when v_activity then (
          select count(*)
          from public.split_group_expense_comments c
          where c.group_id = g.id and c.author_id <> v_me
            and c.created_at > coalesce((
              select r.last_seen_at
              from public.split_group_comment_reads r
              where r.group_id = g.id and r.user_id = v_me),
              'epoch'::timestamptz)) else 0 end)
        order by g.created_at)
      from public.split_groups g
      where public.is_split_group_member(g.id, v_me)), '[]'::jsonb));
end; $$;
revoke all on function public.my_split_groups() from public, anon;
grant execute on function public.my_split_groups() to authenticated;

-- Add a text comment on a group expense. Members only.
create or replace function public.add_split_group_expense_comment(
  p_expense uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_group uuid;
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_group_activity_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  select e.group_id into v_group
    from public.split_group_expenses e where e.id = p_expense;
  if v_group is null
     or not public.is_split_group_member(v_group, v_me) then
    return jsonb_build_object('ok', false, 'found', false);
  end if;
  insert into public.split_group_expense_comments
    (group_id, expense_id, author_id, body)
  values (v_group, p_expense, v_me, v_body)
  returning id into v_id;
  insert into public.split_group_comment_reads
    (group_id, user_id, last_seen_at)
  values (v_group, v_me, now())
  on conflict (group_id, user_id)
  do update set last_seen_at = now();
  perform public.bump_lifetime_stat('split_group_comments_posted');
  perform public.bump_daily_stat('split_group_comments_posted');
  return jsonb_build_object('ok', true, 'id', v_id);
end; $$;
revoke all on function
  public.add_split_group_expense_comment(uuid, text)
  from public, anon;
grant execute on function
  public.add_split_group_expense_comment(uuid, text)
  to authenticated;

-- Delete your own comment. Works even when the feature is off.
create or replace function
  public.delete_split_group_expense_comment(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.split_group_expense_comments
   where id = p_id and author_id = v_me;
  return jsonb_build_object('ok', found);
end; $$;
revoke all on function
  public.delete_split_group_expense_comment(uuid)
  from public, anon;
grant execute on function
  public.delete_split_group_expense_comment(uuid)
  to authenticated;

-- Mark a group's comments read for me only.
create or replace function public.mark_split_group_comments_read(
  p_group uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.is_split_group_member(p_group, v_me) then
    return jsonb_build_object('ok', false, 'found', false);
  end if;
  insert into public.split_group_comment_reads
    (group_id, user_id, last_seen_at)
  values (p_group, v_me, now())
  on conflict (group_id, user_id)
  do update set last_seen_at = now();
  return jsonb_build_object('ok', true);
end; $$;
revoke all on function public.mark_split_group_comments_read(uuid)
  from public, anon;
grant execute on function public.mark_split_group_comments_read(uuid)
  to authenticated;

create or replace function public.admin_split_group_activity_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupCommentsPosted',
      public.lifetime_stat('split_group_comments_posted'),
    'splitGroupCommentsPostedToday',
      public.daily_stat('split_group_comments_posted'),
    'splitGroupCommentsNow', (select count(*)
      from public.split_group_expense_comments),
    'splitGroupCommentGroupsNow', (select count(distinct group_id)
      from public.split_group_expense_comments),
    'splitGroupCommentersNow', (select count(distinct author_id)
      from public.split_group_expense_comments));
end; $$;
revoke all on function public.admin_split_group_activity_stats()
  from public, anon;
grant execute on function public.admin_split_group_activity_stats()
  to authenticated;

-- Study slots: also report whether copying them is on (needs
-- mutual free slots and study slot proposals on).
create or replace function public.my_study_slots()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.people_study_slots_enabled(),
    'copyEnabled', public.people_study_slots_enabled()
      and not exists (select 1 from public.site_settings
        where key = 'people_study_slots_copy_enabled'
          and value = 'false'),
    'proposals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'username', p.username,
        'incoming', s.recipient_id = v_me,
        'weekday', s.weekday,
        'startsAt', to_char(s.starts_at, 'HH24:MI'),
        'endsAt', to_char(s.ends_at, 'HH24:MI'),
        'status', s.status)
        order by (s.status = 'accepted') desc,
                 s.weekday, s.starts_at, s.created_at)
        from public.people_study_slot_proposals s
        join public.user_profiles p
          on p.id = case when s.proposer_id = v_me
                         then s.recipient_id else s.proposer_id end
       where (s.proposer_id = v_me or s.recipient_id = v_me)
         and s.status in ('pending', 'accepted')
         and not exists (select 1 from public.user_blocks b
           where (b.blocker_id = v_me and b.blocked_id = p.id)
              or (b.blocker_id = p.id and b.blocked_id = v_me))),
      '[]'::jsonb));
end; $$;
revoke all on function public.my_study_slots() from public, anon;
grant execute on function public.my_study_slots()
  to authenticated;

-- Count-only: study slots copied, clamped to own waiting and
-- accepted slots. Never who or when.
create or replace function public.record_people_copy_study_slots(
  p_count integer)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_slots integer;
begin
  if v_me is null then return; end if;
  if not public.people_study_slots_enabled()
     or exists (select 1 from public.site_settings
              where key = 'people_study_slots_copy_enabled'
                and value = 'false') then
    return;
  end if;
  select count(*) into v_slots
    from public.people_study_slot_proposals s
   where (s.proposer_id = v_me or s.recipient_id = v_me)
     and s.status in ('pending', 'accepted');
  if v_slots = 0 then return; end if;
  perform public.bump_lifetime_stat('people_study_slots_copies');
  perform public.bump_daily_stat('people_study_slots_copies');
  perform public.bump_lifetime_stat(
    'people_study_slots_copied',
    least(greatest(coalesce(p_count, 0), 0), v_slots));
end; $$;
revoke all on function public.record_people_copy_study_slots(integer)
  from public, anon;
grant execute on function
  public.record_people_copy_study_slots(integer) to authenticated;

create or replace function
  public.admin_people_copy_study_slots_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleStudySlotCopies',
      public.lifetime_stat('people_study_slots_copies'),
    'peopleStudySlotCopiesToday',
      public.daily_stat('people_study_slots_copies'),
    'peopleStudySlotsCopied',
      public.lifetime_stat('people_study_slots_copied'));
end; $$;
revoke all on function public.admin_people_copy_study_slots_stats()
  from public, anon;
grant execute on function
  public.admin_people_copy_study_slots_stats() to authenticated;

notify pgrst, 'reload schema';

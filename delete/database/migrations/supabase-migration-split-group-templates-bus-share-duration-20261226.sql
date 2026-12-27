-- Split group expense templates/recurring group (v432 BIG) + Bus Live
-- share duration options (v432 SMALL). Templates belong to one split
-- group: only current members see/use them, creator pauses/deletes.
-- Manual templates add in one tap; weekly/monthly due ones are
-- materialised into split_group_expenses by my_split_groups() when a
-- member opens Split (honest on-open generation, occurrence primary
-- key guards races, no scheduler claimed). Bus duration records the
-- chosen minutes only, never location. Lifetime counters only grow.
insert into public.site_settings (key, value) values
  ('split_group_templates_enabled', 'true'),
  ('bus_live_share_duration_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.split_group_templates (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.split_groups(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  amount numeric(12,2) not null check (amount > 0),
  category text not null default 'Other',
  cadence text not null default 'once'
    check (cadence in ('once', 'weekly', 'monthly')),
  anchor_day int check (anchor_day between 1 and 31),
  next_due date,
  paused boolean not null default false,
  paid_by uuid not null,
  split_among uuid[] not null,
  created_at timestamptz not null default now(),
  check (paid_by = any (split_among)),
  check (coalesce(array_length(split_among, 1), 0) >= 1),
  check ((cadence = 'once' and next_due is null)
      or (cadence <> 'once' and next_due is not null
          and anchor_day is not null))
);
create index if not exists split_group_templates_group_idx
  on public.split_group_templates (group_id, created_at);
create index if not exists split_group_templates_due_idx
  on public.split_group_templates (next_due)
  where cadence <> 'once' and not paused;

create table if not exists public.split_group_template_occurrences (
  template_id uuid not null
    references public.split_group_templates(id) on delete cascade,
  due_date date not null,
  expense_id uuid references public.split_group_expenses(id)
    on delete set null,
  created_at timestamptz not null default now(),
  primary key (template_id, due_date)
);

create table if not exists public.split_group_template_daily (
  day date primary key,
  templates_created bigint not null default 0 check (templates_created >= 0),
  applied bigint not null default 0 check (applied >= 0),
  generated bigint not null default 0 check (generated >= 0)
);
alter table public.split_group_template_daily enable row level security;
revoke all on public.split_group_template_daily
  from public, anon, authenticated;
alter table public.split_group_template_occurrences enable row level security;
revoke all on public.split_group_template_occurrences
  from public, anon, authenticated;

create table if not exists public.bus_live_share_duration_daily (
  day date primary key,
  chosen bigint not null default 0 check (chosen >= 0),
  chosen_30 bigint not null default 0 check (chosen_30 >= 0),
  chosen_60 bigint not null default 0 check (chosen_60 >= 0),
  chosen_90 bigint not null default 0 check (chosen_90 >= 0)
);
alter table public.bus_live_share_duration_daily enable row level security;
revoke all on public.bus_live_share_duration_daily
  from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_group_templates_created', 0),
  ('split_group_templates_applied', 0),
  ('split_group_templates_generated', 0),
  ('bus_live_share_durations', 0),
  ('bus_live_share_duration_30', 0),
  ('bus_live_share_duration_60', 0),
  ('bus_live_share_duration_90', 0)
on conflict (stat_key) do nothing;

create or replace function public.split_group_templates_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key in ('split_group_templates_enabled', 'split_groups_enabled',
                  'split_enabled')
      and value = 'false');
$$;
revoke all on function public.split_group_templates_enabled()
  from public, anon, authenticated;

create or replace function public.bus_live_share_duration_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_live_share_duration_enabled' and value = 'false');
$$;
revoke all on function public.bus_live_share_duration_enabled()
  from public, anon, authenticated;

alter table public.split_group_templates enable row level security;
revoke all on public.split_group_templates from public, anon;
grant select on public.split_group_templates to authenticated;
revoke insert, update, delete on public.split_group_templates
  from authenticated;
drop policy if exists "Split group templates members only"
  on public.split_group_templates;
create policy "Split group templates members only"
  on public.split_group_templates
  for select to authenticated
  using (public.is_split_group_member(group_id, (select auth.uid())));
do $$
begin
  alter publication supabase_realtime
    add table public.split_group_templates;
exception when duplicate_object then null;
end $$;

create or replace function public.split_group_template_bump(
  p_kind text, p_count int default 1)
returns void language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_count <= 0 then return; end if;
  insert into public.split_group_template_daily
    (day, templates_created, applied, generated)
  values (ist_today,
    case when p_kind = 'template' then p_count else 0 end,
    case when p_kind = 'applied' then p_count else 0 end,
    case when p_kind = 'generated' then p_count else 0 end)
  on conflict (day) do update set
    templates_created =
      public.split_group_template_daily.templates_created
      + case when p_kind = 'template' then p_count else 0 end,
    applied = public.split_group_template_daily.applied
      + case when p_kind = 'applied' then p_count else 0 end,
    generated = public.split_group_template_daily.generated
      + case when p_kind = 'generated' then p_count else 0 end;
  for i in 1..p_count loop
    perform public.bump_lifetime_stat(case p_kind
      when 'template' then 'split_group_templates_created'
      when 'applied' then 'split_group_templates_applied'
      else 'split_group_templates_generated' end);
  end loop;
end; $$;
revoke all on function public.split_group_template_bump(text, int)
  from public, anon, authenticated;

-- Insert one group expense from a template, restricted to people who
-- are still group members. Returns the expense id or null when the
-- payer (or the whole split) is no longer in the group.
create or replace function public.split_group_template_add_expense(
  p_template public.split_group_templates, p_date date, p_creator uuid)
returns uuid language plpgsql security definer
set search_path = public as $$
declare
  v_among uuid[];
  v_people jsonb;
  v_id uuid;
begin
  select array_agg(x) into v_among
  from unnest(p_template.split_among) as x
  where public.is_split_group_member(p_template.group_id, x);
  if v_among is null
     or not public.is_split_group_member(
       p_template.group_id, p_template.paid_by)
     or not (p_template.paid_by = any (v_among)) then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', coalesce(p.display_name, '@' || p.username),
      'username', p.username, 'avatar_url', coalesce(p.avatar_url, ''))
      order by p.username), '[]'::jsonb)
    into v_people
  from public.user_profiles p where p.id = any (v_among);
  insert into public.split_group_expenses (group_id, created_by, title,
      amount, category, expense_date, paid_by, split_among, people)
  values (p_template.group_id, p_creator, p_template.title,
      p_template.amount, p_template.category, p_date,
      p_template.paid_by, v_among, v_people)
  returning id into v_id;
  perform public.split_group_bump('expense');
  return v_id;
end; $$;
revoke all on function public.split_group_template_add_expense(
  public.split_group_templates, date, uuid)
  from public, anon, authenticated;

create or replace function public.create_split_group_template(
  p_group uuid, p_title text, p_amount numeric, p_category text,
  p_cadence text, p_first_due date, p_paid_by uuid,
  p_split_among uuid[])
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
  v_among uuid[];
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_group_templates_enabled() then
    raise exception 'Group templates are currently turned off'; end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group'; end if;
  if char_length(trim(coalesce(p_title, ''))) < 1
     or char_length(trim(p_title)) > 80
     or p_amount is null or p_amount <= 0
     or p_cadence not in ('once', 'weekly', 'monthly')
     or (p_cadence <> 'once' and p_first_due is null) then
    raise exception 'Invalid template'; end if;
  select array_agg(distinct x) into v_among
  from unnest(coalesce(p_split_among, '{}')) as x;
  if coalesce(array_length(v_among, 1), 0) < 1
     or not (p_paid_by = any (v_among)) then
    raise exception 'The payer must be part of the split'; end if;
  if exists (select 1 from unnest(v_among) as x
             where not public.is_split_group_member(p_group, x)) then
    raise exception 'Everyone in the split must be a group member'; end if;
  insert into public.split_group_templates (group_id, created_by, title,
      amount, category, cadence, anchor_day, next_due, paid_by,
      split_among)
  values (p_group, v_me, trim(p_title), round(p_amount, 2),
      coalesce(nullif(trim(p_category), ''), 'Other'), p_cadence,
      case when p_cadence = 'once' then null
           else extract(day from p_first_due)::int end,
      case when p_cadence = 'once' then null else p_first_due end,
      p_paid_by, v_among)
  returning id into v_id;
  perform public.split_group_template_bump('template');
  return jsonb_build_object('status', 'created', 'templateId', v_id);
end; $$;
revoke all on function public.create_split_group_template(
  uuid, text, numeric, text, text, date, uuid, uuid[]) from public, anon;
grant execute on function public.create_split_group_template(
  uuid, text, numeric, text, text, date, uuid, uuid[]) to authenticated;

create or replace function public.apply_split_group_template(
  p_template uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_tpl public.split_group_templates;
  v_expense uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_group_templates_enabled() then
    raise exception 'Group templates are currently turned off'; end if;
  select * into v_tpl from public.split_group_templates
  where id = p_template;
  if v_tpl is null then raise exception 'Template not found'; end if;
  if not public.is_split_group_member(v_tpl.group_id, v_me) then
    raise exception 'You are not in this group'; end if;
  v_expense := public.split_group_template_add_expense(
    v_tpl, (now() at time zone 'Asia/Kolkata')::date, v_me);
  if v_expense is null then
    raise exception 'Everyone in this template must still be in the group';
  end if;
  perform public.split_group_template_bump('applied');
  return jsonb_build_object('status', 'added', 'expenseId', v_expense);
end; $$;
revoke all on function public.apply_split_group_template(uuid)
  from public, anon;
grant execute on function public.apply_split_group_template(uuid)
  to authenticated;

create or replace function public.set_split_group_template_paused(
  p_template uuid, p_paused boolean)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_tpl public.split_group_templates;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_group_templates_enabled() then
    raise exception 'Group templates are currently turned off'; end if;
  select * into v_tpl from public.split_group_templates
  where id = p_template;
  if v_tpl is null then raise exception 'Template not found'; end if;
  if v_tpl.created_by <> v_me
     or not public.is_split_group_member(v_tpl.group_id, v_me) then
    raise exception 'Only the template creator can pause it'; end if;
  if v_tpl.cadence = 'once' then
    raise exception 'Only recurring templates can be paused'; end if;
  update public.split_group_templates
  set paused = coalesce(p_paused, false) where id = p_template;
  return jsonb_build_object('status',
    case when p_paused then 'paused' else 'resumed' end);
end; $$;
revoke all on function public.set_split_group_template_paused(uuid, boolean)
  from public, anon;
grant execute on function public.set_split_group_template_paused(uuid, boolean)
  to authenticated;

create or replace function public.delete_split_group_template(
  p_template uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_tpl public.split_group_templates;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  select * into v_tpl from public.split_group_templates
  where id = p_template;
  if v_tpl is null then raise exception 'Template not found'; end if;
  if v_tpl.created_by <> v_me then
    raise exception 'Only the template creator can delete it'; end if;
  delete from public.split_group_templates where id = p_template;
  return jsonb_build_object('status', 'deleted');
end; $$;
revoke all on function public.delete_split_group_template(uuid)
  from public, anon;
grant execute on function public.delete_split_group_template(uuid)
  to authenticated;

-- my_split_groups now also materialises due recurring group templates
-- for groups the caller belongs to, and returns each group's
-- templates. Same shape as before plus templates/templatesEnabled.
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
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'createdBy', g.created_by,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id,
            'name', coalesce(p.display_name, '@' || p.username),
            'username', p.username,
            'avatar_url', coalesce(p.avatar_url, ''))
            order by p.username)
          from public.split_group_members m
          join public.user_profiles p on p.id = m.user_id
          where m.group_id = g.id), '[]'::jsonb),
        'expenses', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', e.id, 'title', e.title, 'amount', e.amount,
            'category', e.category, 'date', e.expense_date,
            'paidBy', e.paid_by, 'splitAmong', e.split_among,
            'people', e.people, 'createdBy', e.created_by)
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
          where s.group_id = g.id), '[]'::jsonb))
        order by g.created_at)
      from public.split_groups g
      where public.is_split_group_member(g.id, v_me)), '[]'::jsonb));
end; $$;
revoke all on function public.my_split_groups() from public, anon;
grant execute on function public.my_split_groups() to authenticated;

create or replace function public.admin_split_group_template_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'splitGroupTemplatesCreated',
      public.lifetime_stat('split_group_templates_created'),
    'splitGroupTemplatesToday', coalesce((select templates_created
      from public.split_group_template_daily where day = ist_today), 0),
    'splitGroupTemplatesNow',
      (select count(*) from public.split_group_templates),
    'splitGroupTemplatesRecurringNow', (select count(*)
      from public.split_group_templates where cadence <> 'once'),
    'splitGroupTemplatesPausedNow', (select count(*)
      from public.split_group_templates where paused),
    'splitGroupTemplatesApplied',
      public.lifetime_stat('split_group_templates_applied'),
    'splitGroupTemplatesAppliedToday', coalesce((select applied
      from public.split_group_template_daily where day = ist_today), 0),
    'splitGroupTemplatesGenerated',
      public.lifetime_stat('split_group_templates_generated'),
    'splitGroupTemplatesGeneratedToday', coalesce((select generated
      from public.split_group_template_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_split_group_template_stats()
  from public, anon;
grant execute on function public.admin_split_group_template_stats()
  to authenticated;

create or replace function public.record_bus_live_share_duration(
  p_minutes int)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required'; end if;
  if not public.bus_live_share_duration_enabled() then
    raise exception 'Share duration is currently turned off'; end if;
  if p_minutes not in (30, 60, 90) then
    raise exception 'Invalid duration'; end if;
  insert into public.bus_live_share_duration_daily
    (day, chosen, chosen_30, chosen_60, chosen_90)
  values (ist_today, 1,
    case when p_minutes = 30 then 1 else 0 end,
    case when p_minutes = 60 then 1 else 0 end,
    case when p_minutes = 90 then 1 else 0 end)
  on conflict (day) do update set
    chosen = public.bus_live_share_duration_daily.chosen + 1,
    chosen_30 = public.bus_live_share_duration_daily.chosen_30
      + case when p_minutes = 30 then 1 else 0 end,
    chosen_60 = public.bus_live_share_duration_daily.chosen_60
      + case when p_minutes = 60 then 1 else 0 end,
    chosen_90 = public.bus_live_share_duration_daily.chosen_90
      + case when p_minutes = 90 then 1 else 0 end;
  perform public.bump_lifetime_stat('bus_live_share_durations');
  perform public.bump_lifetime_stat(
    'bus_live_share_duration_' || p_minutes::text);
  return jsonb_build_object('status', 'recorded');
end; $$;
revoke all on function public.record_bus_live_share_duration(int)
  from public, anon;
grant execute on function public.record_bus_live_share_duration(int)
  to authenticated;

create or replace function public.admin_bus_live_share_duration_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busShareDurations',
      public.lifetime_stat('bus_live_share_durations'),
    'busShareDurationsToday', coalesce((select chosen
      from public.bus_live_share_duration_daily where day = ist_today), 0),
    'busShareDuration30',
      public.lifetime_stat('bus_live_share_duration_30'),
    'busShareDuration60',
      public.lifetime_stat('bus_live_share_duration_60'),
    'busShareDuration90',
      public.lifetime_stat('bus_live_share_duration_90'));
end; $$;
revoke all on function public.admin_bus_live_share_duration_stats()
  from public, anon;
grant execute on function public.admin_bus_live_share_duration_stats()
  to authenticated;

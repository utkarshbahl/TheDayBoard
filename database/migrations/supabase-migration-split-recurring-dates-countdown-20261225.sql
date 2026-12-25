-- Split recurring expenses (v405 BIG) + Dates personal countdown
-- (v405 SMALL). Recurring: weekly/monthly shared templates with
-- linked @username participants; due occurrences are materialised
-- into split_shared_expenses by my_split_recurring() when a
-- participant opens Split (honest on-open generation, no scheduler).
-- Owner pauses/deletes; past expenses stay. Countdown: one private
-- pin per person to an academic date; count-only Admin stats.
-- Lifetime counters only ever grow.
insert into public.site_settings (key, value) values
  ('split_recurring_enabled', 'true'),
  ('dates_countdown_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.split_recurring_templates (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  amount numeric(12,2) not null check (amount > 0),
  category text not null default 'Other',
  cadence text not null check (cadence in ('weekly', 'monthly')),
  anchor_day int not null check (anchor_day between 1 and 31),
  next_due date not null,
  paused boolean not null default false,
  paid_by uuid not null,
  participant_ids uuid[] not null,
  people jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  check (paid_by = any (participant_ids)),
  check (owner = any (participant_ids)),
  check (coalesce(array_length(participant_ids, 1), 0) >= 2)
);
create index if not exists split_recurring_next_due_idx
  on public.split_recurring_templates (next_due) where not paused;

-- One row per materialised occurrence: the idempotency guard so two
-- participants opening Split at once cannot double-add a due expense.
create table if not exists public.split_recurring_occurrences (
  template_id uuid not null
    references public.split_recurring_templates(id) on delete cascade,
  due_date date not null,
  expense_id uuid references public.split_shared_expenses(id)
    on delete set null,
  created_at timestamptz not null default now(),
  primary key (template_id, due_date)
);

create table if not exists public.split_recurring_daily (
  day date primary key,
  templates_created bigint not null default 0 check (templates_created >= 0),
  generated bigint not null default 0 check (generated >= 0)
);
alter table public.split_recurring_daily enable row level security;
revoke all on public.split_recurring_daily from public, anon, authenticated;
alter table public.split_recurring_occurrences enable row level security;
revoke all on public.split_recurring_occurrences
  from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_recurring_created', 0),
  ('split_recurring_generated', 0),
  ('dates_countdown_pins', 0)
on conflict (stat_key) do nothing;

create or replace function public.split_recurring_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key in ('split_recurring_enabled', 'split_enabled',
                  'split_shared_enabled')
      and value = 'false');
$$;
revoke all on function public.split_recurring_enabled()
  from public, anon, authenticated;

alter table public.split_recurring_templates enable row level security;
revoke all on public.split_recurring_templates from public, anon;
grant select on public.split_recurring_templates to authenticated;
revoke insert, update, delete on public.split_recurring_templates
  from authenticated;
drop policy if exists "Split recurring owner or member"
  on public.split_recurring_templates;
create policy "Split recurring owner or member"
  on public.split_recurring_templates
  for select to authenticated
  using (owner = (select auth.uid())
    or (select auth.uid()) = any (participant_ids));

do $$
begin
  alter publication supabase_realtime
    add table public.split_recurring_templates;
exception when duplicate_object then null;
end $$;

create or replace function public.split_recurring_bump(
  p_kind text, p_count int default 1)
returns void language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_count <= 0 then return; end if;
  insert into public.split_recurring_daily (day, templates_created, generated)
  values (ist_today,
    case when p_kind = 'template' then p_count else 0 end,
    case when p_kind = 'generated' then p_count else 0 end)
  on conflict (day) do update set
    templates_created = public.split_recurring_daily.templates_created
      + case when p_kind = 'template' then p_count else 0 end,
    generated = public.split_recurring_daily.generated
      + case when p_kind = 'generated' then p_count else 0 end;
  for i in 1..p_count loop
    perform public.bump_lifetime_stat(case p_kind
      when 'template' then 'split_recurring_created'
      else 'split_recurring_generated' end);
  end loop;
end; $$;
revoke all on function public.split_recurring_bump(text, int)
  from public, anon, authenticated;

-- Next due date after p_from, keeping the monthly anchor day
-- (31 Jan -> 28 Feb -> 31 Mar, no drift).
create or replace function public.split_recurring_advance(
  p_from date, p_cadence text, p_anchor int)
returns date language sql immutable set search_path = public as $$
  select case when p_cadence = 'weekly' then p_from + 7
    else (date_trunc('month', p_from) + interval '1 month')::date
      + (least(p_anchor,
          extract(day from (date_trunc('month', p_from)
            + interval '2 months' - interval '1 day'))::int) - 1)
    end;
$$;
revoke all on function public.split_recurring_advance(date, text, int)
  from public, anon, authenticated;

create or replace function public.create_split_recurring(
  p_title text, p_amount numeric, p_category text, p_cadence text,
  p_first_due date, p_paid_by uuid, p_participant_ids uuid[])
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  people jsonb;
  new_id uuid;
  ids uuid[];
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.split_recurring_enabled() then
    raise exception 'Recurring expenses are off';
  end if;
  if p_title is null or char_length(trim(p_title)) not between 1 and 80
     or p_amount is null or p_amount <= 0
     or p_cadence not in ('weekly', 'monthly')
     or p_first_due is null then
    raise exception 'Invalid recurring expense';
  end if;
  select array_agg(distinct x) into ids
    from unnest(coalesce(p_participant_ids, '{}') || me) as x;
  if coalesce(array_length(ids, 1), 0) < 2
     or p_paid_by is null or not (p_paid_by = any (ids)) then
    raise exception 'Pick at least one linked friend to split with';
  end if;
  -- Every participant must be a real profile (linked @username).
  if (select count(*) from public.user_profiles where id = any (ids))
       <> array_length(ids, 1) then
    raise exception 'Unknown participant';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', pr.id,
      'name', coalesce(nullif(pr.display_name, ''),
                       '@' || pr.username, 'Someone'),
      'username', pr.username,
      'avatar_url', coalesce(pr.avatar_url, ''))
    order by pr.username), '[]'::jsonb)
    into people
    from public.user_profiles pr where pr.id = any (ids);
  insert into public.split_recurring_templates
    (owner, title, amount, category, cadence, anchor_day, next_due,
     paid_by, participant_ids, people)
  values (me, trim(p_title), round(p_amount, 2),
    coalesce(nullif(trim(p_category), ''), 'Other'), p_cadence,
    extract(day from p_first_due)::int, p_first_due,
    p_paid_by, ids, people)
  returning id into new_id;
  perform public.split_recurring_bump('template');
  return jsonb_build_object('ok', true, 'id', new_id);
end; $$;

-- On-open generation + list. Materialises every due occurrence for
-- templates the caller owns or participates in (row-locked, occurrence
-- primary key guards races), then returns the caller's templates.
create or replace function public.my_split_recurring()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  tpl record;
  due date;
  guard int;
  new_expense uuid;
  added int := 0;
  enabled boolean := public.split_recurring_enabled();
begin
  if me is null then raise exception 'Sign in required'; end if;
  if enabled then
    for tpl in
      select * from public.split_recurring_templates
      where not paused and next_due <= ist_today
        and (owner = me or me = any (participant_ids))
      order by next_due
      for update skip locked
    loop
      due := tpl.next_due;
      guard := 0;
      while due <= ist_today and guard < 520 loop
        insert into public.split_recurring_occurrences
          (template_id, due_date)
        values (tpl.id, due)
        on conflict do nothing;
        if found then
          insert into public.split_shared_expenses
            (created_by, title, amount, category, expense_date,
             paid_by, people, participant_ids, group_name)
          values (tpl.owner, tpl.title, tpl.amount, tpl.category, due,
            tpl.paid_by, tpl.people, tpl.participant_ids, null)
          returning id into new_expense;
          update public.split_recurring_occurrences
            set expense_id = new_expense
            where template_id = tpl.id and due_date = due;
          added := added + 1;
        end if;
        due := public.split_recurring_advance(
          due, tpl.cadence, tpl.anchor_day);
        guard := guard + 1;
      end loop;
      update public.split_recurring_templates
        set next_due = due where id = tpl.id;
    end loop;
    if added > 0 then
      perform public.split_recurring_bump('generated', added);
    end if;
  end if;
  return jsonb_build_object(
    'enabled', enabled,
    'added', added,
    'templates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'owner', t.owner, 'title', t.title,
        'amount', t.amount, 'category', t.category,
        'cadence', t.cadence, 'nextDue', t.next_due,
        'paused', t.paused, 'paidBy', t.paid_by,
        'participantIds', to_jsonb(t.participant_ids),
        'people', t.people)
        order by t.paused, t.next_due, t.created_at)
      from public.split_recurring_templates t
      where t.owner = me or me = any (t.participant_ids)), '[]'::jsonb));
end; $$;

create or replace function public.set_split_recurring_paused(
  p_template uuid, p_paused boolean)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid()); changed int;
begin
  if me is null then raise exception 'Sign in required'; end if;
  -- Pausing always works; resuming needs the feature on. On resume a
  -- long-paused template restarts from today, it does not back-fill
  -- the paused period.
  if not coalesce(p_paused, false)
     and not public.split_recurring_enabled() then
    raise exception 'Recurring expenses are off';
  end if;
  update public.split_recurring_templates
    set paused = coalesce(p_paused, false),
        next_due = case
          when not coalesce(p_paused, false) and paused
            and next_due < (now() at time zone 'Asia/Kolkata')::date
          then (now() at time zone 'Asia/Kolkata')::date
          else next_due end
    where id = p_template and owner = me;
  get diagnostics changed = row_count;
  if changed = 0 then raise exception 'Only the owner can change this'; end if;
  return jsonb_build_object('ok', true, 'paused', coalesce(p_paused, false));
end; $$;

create or replace function public.delete_split_recurring(p_template uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid()); changed int;
begin
  if me is null then raise exception 'Sign in required'; end if;
  delete from public.split_recurring_templates
    where id = p_template and owner = me;
  get diagnostics changed = row_count;
  if changed = 0 then raise exception 'Only the owner can delete this'; end if;
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.admin_split_recurring_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitRecurringCreated',
      public.lifetime_stat('split_recurring_created'),
    'splitRecurringToday', coalesce((select templates_created
      from public.split_recurring_daily where day = ist_today), 0),
    'splitRecurringNow',
      (select count(*) from public.split_recurring_templates),
    'splitRecurringPausedNow',
      (select count(*) from public.split_recurring_templates
       where paused),
    'splitRecurringGenerated',
      public.lifetime_stat('split_recurring_generated'),
    'splitRecurringGeneratedToday', coalesce((select generated
      from public.split_recurring_daily where day = ist_today), 0));
end; $$;

-- Dates countdown pin: one per person, own-only, private.
create table if not exists public.dates_countdown_pins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  academic_date_id uuid not null
    references public.academic_dates(id) on delete cascade,
  pinned_at timestamptz not null default now()
);
create table if not exists public.dates_countdown_daily (
  day date primary key,
  pins bigint not null default 0 check (pins >= 0)
);
alter table public.dates_countdown_daily enable row level security;
revoke all on public.dates_countdown_daily from public, anon, authenticated;
alter table public.dates_countdown_pins enable row level security;
revoke all on public.dates_countdown_pins from public, anon;
grant select on public.dates_countdown_pins to authenticated;
revoke insert, update, delete on public.dates_countdown_pins
  from authenticated;
drop policy if exists "Users view own countdown pin"
  on public.dates_countdown_pins;
create policy "Users view own countdown pin"
  on public.dates_countdown_pins
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.dates_countdown_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_countdown_enabled' and value = 'false');
$$;
revoke all on function public.dates_countdown_enabled()
  from public, anon, authenticated;

create or replace function public.my_dates_countdown()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', public.dates_countdown_enabled(),
    'pin', (select jsonb_build_object(
        'academicDateId', p.academic_date_id,
        'title', d.title, 'startsOn', d.starts_on,
        'endsOn', d.ends_on, 'dateType', d.date_type)
      from public.dates_countdown_pins p
      join public.academic_dates d on d.id = p.academic_date_id
      where p.user_id = me));
end; $$;

-- p_academic_date null unpins (always allowed, even when off).
create or replace function public.set_dates_countdown_pin(
  p_academic_date uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if p_academic_date is null then
    delete from public.dates_countdown_pins where user_id = me;
    return jsonb_build_object('ok', true, 'pin', null);
  end if;
  if not public.dates_countdown_enabled() then
    raise exception 'Countdown pin is off';
  end if;
  if not exists (select 1 from public.academic_dates
                 where id = p_academic_date) then
    raise exception 'Unknown academic date';
  end if;
  insert into public.dates_countdown_pins (user_id, academic_date_id)
  values (me, p_academic_date)
  on conflict (user_id) do update
    set academic_date_id = excluded.academic_date_id,
        pinned_at = now();
  insert into public.dates_countdown_daily (day, pins)
  values (ist_today, 1)
  on conflict (day) do update
    set pins = public.dates_countdown_daily.pins + 1;
  perform public.bump_lifetime_stat('dates_countdown_pins');
  return public.my_dates_countdown();
end; $$;

create or replace function public.admin_dates_countdown_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesCountdownPinsTotal',
      public.lifetime_stat('dates_countdown_pins'),
    'datesCountdownPinsToday', coalesce((select pins
      from public.dates_countdown_daily where day = ist_today), 0),
    'datesCountdownPinnedNow',
      (select count(*) from public.dates_countdown_pins));
end; $$;

revoke all on function
  public.create_split_recurring(text, numeric, text, text, date, uuid, uuid[]),
  public.my_split_recurring(),
  public.set_split_recurring_paused(uuid, boolean),
  public.delete_split_recurring(uuid),
  public.admin_split_recurring_stats(),
  public.my_dates_countdown(),
  public.set_dates_countdown_pin(uuid),
  public.admin_dates_countdown_stats()
  from public, anon;
grant execute on function
  public.create_split_recurring(text, numeric, text, text, date, uuid, uuid[]),
  public.my_split_recurring(),
  public.set_split_recurring_paused(uuid, boolean),
  public.delete_split_recurring(uuid),
  public.admin_split_recurring_stats(),
  public.my_dates_countdown(),
  public.set_dates_countdown_pin(uuid),
  public.admin_dates_countdown_stats()
  to authenticated;
notify pgrst, 'reload schema';

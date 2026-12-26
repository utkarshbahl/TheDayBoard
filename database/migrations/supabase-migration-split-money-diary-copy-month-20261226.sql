-- Split personal money diary (v541 BIG) + Copy money
-- month (v541 SMALL). Own private diary of personal
-- spends beyond groups: amount, category (the central
-- Split budget categories), optional note and date, with
-- a monthly category summary and each category's diary
-- total against your own monthly budget for it. Diary
-- spends are separate from split expenses and balances.
-- Nobody else sees it, no public counts, Admin counts
-- only, never amounts, categories or notes. Copy money
-- month is clipboard-only on the device; only counts of
-- copies and lines in them are recorded (clamped to the
-- caller's real month), never the text. Lifetime
-- counters only grow.

insert into public.site_settings (key, value) values
  ('split_money_diary_enabled', 'true'),
  ('split_money_diary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_money_diary_logged', 0),
  ('split_money_diary_edits', 0),
  ('split_money_diary_deletes', 0),
  ('split_money_diary_views', 0),
  ('split_money_diary_copies', 0),
  ('split_money_diary_copy_lines', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_money_diary_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_date date not null,
  amount numeric(12, 2) not null
    check (amount > 0 and amount <= 10000000),
  category text not null check (category in
    ('Food', 'Travel', 'Groceries', 'Entertainment',
     'Shopping', 'Bills', 'Other')),
  note text check (note is null
                   or char_length(note) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists split_money_diary_user_idx
  on public.split_money_diary_entries
  (user_id, entry_date desc);
alter table public.split_money_diary_entries
  enable row level security;
revoke all on public.split_money_diary_entries
  from public, anon, authenticated;

-- Own diary for one month (default this month, IST):
-- entries newest first (paged, with the month total for
-- Load more), the monthly category summary, and each
-- category's own monthly budget beside its diary total.
-- Off returns enabled=false, no entries.
create or replace function public.my_split_money_diary(
  p_month date default null,
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_month date := date_trunc('month', coalesce(p_month,
    (now() at time zone 'Asia/Kolkata')::date))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_money_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'month', v_month, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('split_money_diary_views');
    perform public.bump_daily_stat('split_money_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', not exists (select 1 from public.site_settings
      where key = 'split_money_diary_copy_enabled'
        and value = 'false'),
    'month', v_month,
    'total', (select count(*)
              from public.split_money_diary_entries
              where user_id = v_me
                and entry_date >= v_month
                and entry_date < v_month + interval '1 month'),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.entry_date,
               'amount', e.amount, 'category', e.category,
               'note', e.note)
             order by e.entry_date desc, e.created_at desc)
      from (select * from public.split_money_diary_entries
            where user_id = v_me
              and entry_date >= v_month
              and entry_date < v_month + interval '1 month'
            order by entry_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'monthTotal', coalesce((select sum(amount)
        from public.split_money_diary_entries
        where user_id = v_me
          and entry_date >= v_month
          and entry_date < v_month + interval '1 month'), 0),
      'monthEntries', (select count(*)
        from public.split_money_diary_entries
        where user_id = v_me
          and entry_date >= v_month
          and entry_date < v_month + interval '1 month'),
      'monthDays', (select count(distinct entry_date)
        from public.split_money_diary_entries
        where user_id = v_me
          and entry_date >= v_month
          and entry_date < v_month + interval '1 month'),
      'totalEntries', (select count(*)
        from public.split_money_diary_entries
        where user_id = v_me),
      'categories', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'category', c.category,
                 'total', coalesce(d.total, 0),
                 'count', coalesce(d.n, 0),
                 'budget', b.amount)
               order by c.ord)
        from (values ('Food', 1), ('Travel', 2),
                     ('Groceries', 3), ('Entertainment', 4),
                     ('Shopping', 5), ('Bills', 6),
                     ('Other', 7)) as c(category, ord)
        left join (select category, sum(amount) as total,
                          count(*) as n
                   from public.split_money_diary_entries
                   where user_id = v_me
                     and entry_date >= v_month
                     and entry_date < v_month + interval '1 month'
                   group by category) d
          on d.category = c.category
        left join public.split_budgets b
          on b.user_id = v_me and b.category = c.category),
        '[]'::jsonb)));
end;
$$;
revoke all on function
  public.my_split_money_diary(date, integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_split_money_diary(date, integer, integer, boolean)
  to authenticated;

-- Add an own diary spend, or edit an own one when p_id
-- is given. Off blocks saving.
create or replace function public.save_split_money_diary_entry(
  p_id uuid default null, p_date date default null,
  p_amount numeric default null, p_category text default '',
  p_note text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_category text := trim(coalesce(p_category, ''));
  v_note text := nullif(regexp_replace(
    trim(coalesce(p_note, '')), '\s+', ' ', 'g'), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_money_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_date is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 1
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660
     or p_amount is null or p_amount <= 0
     or p_amount > 10000000
     or v_category not in ('Food', 'Travel', 'Groceries',
        'Entertainment', 'Shopping', 'Bills', 'Other')
     or (v_note is not null and char_length(v_note) > 200) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.split_money_diary_entries
    set entry_date = p_date, amount = round(p_amount, 2),
        category = v_category, note = v_note,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('split_money_diary_edits');
    perform public.bump_daily_stat('split_money_diary_edits');
    return jsonb_build_object('ok', true, 'id', v_id,
                              'edited', true);
  end if;
  insert into public.split_money_diary_entries
    (user_id, entry_date, amount, category, note)
  values (v_me, p_date, round(p_amount, 2), v_category, v_note)
  returning id into v_id;
  perform public.bump_lifetime_stat('split_money_diary_logged');
  perform public.bump_daily_stat('split_money_diary_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_split_money_diary_entry(
  uuid, date, numeric, text, text) from public, anon;
grant execute on function public.save_split_money_diary_entry(
  uuid, date, numeric, text, text) to authenticated;

-- Delete an own diary spend. Always works, even when
-- off, so the diary can always be tidied; only a real
-- delete is counted.
create or replace function
  public.delete_split_money_diary_entry(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.split_money_diary_entries
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('split_money_diary_deletes');
    perform public.bump_daily_stat('split_money_diary_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_split_money_diary_entry(uuid)
  from public, anon;
grant execute on function
  public.delete_split_money_diary_entry(uuid)
  to authenticated;

create or replace function
  public.admin_split_money_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitMoneyDiaryPeopleNow', (select count(distinct user_id)
      from public.split_money_diary_entries),
    'splitMoneyDiaryEntriesNow', (select count(*)
      from public.split_money_diary_entries),
    'splitMoneyDiaryLogged',
      public.lifetime_stat('split_money_diary_logged'),
    'splitMoneyDiaryLoggedToday',
      public.daily_stat('split_money_diary_logged'),
    'splitMoneyDiaryEdits',
      public.lifetime_stat('split_money_diary_edits'),
    'splitMoneyDiaryDeletes',
      public.lifetime_stat('split_money_diary_deletes'),
    'splitMoneyDiaryViews',
      public.lifetime_stat('split_money_diary_views'),
    'splitMoneyDiaryViewsToday',
      public.daily_stat('split_money_diary_views'));
end;
$$;
revoke all on function public.admin_split_money_diary_stats()
  from public, anon;
grant execute on function
  public.admin_split_money_diary_stats() to authenticated;

-- Count-only: a money month was copied; lines clamped
-- to the caller's real month (heading + total + one
-- line per category with diary spends or a budget),
-- never amounts, categories or notes.
create or replace function public.record_split_money_diary_copy(
  p_lines integer default 0, p_month date default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_month date := date_trunc('month', coalesce(p_month,
    (now() at time zone 'Asia/Kolkata')::date))::date;
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_money_diary_enabled',
                           'split_money_diary_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real
  from public.split_money_diary_entries
  where user_id = v_me
    and entry_date >= v_month
    and entry_date < v_month + interval '1 month';
  if v_real = 0 then return; end if;
  select 2 + count(*) into v_real from (
    select category from public.split_money_diary_entries
    where user_id = v_me
      and entry_date >= v_month
      and entry_date < v_month + interval '1 month'
    union
    select category from public.split_budgets
    where user_id = v_me) cats;
  perform public.bump_lifetime_stat('split_money_diary_copies');
  perform public.bump_daily_stat('split_money_diary_copies');
  perform public.bump_lifetime_stat('split_money_diary_copy_lines',
    least(greatest(coalesce(p_lines, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_split_money_diary_copy(integer, date)
  from public, anon;
grant execute on function
  public.record_split_money_diary_copy(integer, date)
  to authenticated;

create or replace function
  public.admin_split_money_diary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitMoneyDiaryCopies',
      public.lifetime_stat('split_money_diary_copies'),
    'splitMoneyDiaryCopiesToday',
      public.daily_stat('split_money_diary_copies'),
    'splitMoneyDiaryCopyLines',
      public.lifetime_stat('split_money_diary_copy_lines'));
end;
$$;
revoke all on function
  public.admin_split_money_diary_copy_stats()
  from public, anon;
grant execute on function
  public.admin_split_money_diary_copy_stats() to authenticated;

notify pgrst, 'reload schema';

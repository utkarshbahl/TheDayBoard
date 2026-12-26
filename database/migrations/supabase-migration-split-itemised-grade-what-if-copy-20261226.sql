-- Itemised split builder (v488 BIG) + Academics copy what-if
-- scenario (v488 SMALL). Receipts are private own-only rows
-- typed in by hand; Admin sees counts only, never names, items
-- or amounts, and no counts are public. Scenario copies record
-- only a count, never names, subjects, marks or CGPA. Lifetime
-- counters only ever grow. Limits mirror SPLIT.itemised in
-- scripts/config.js (name 80, person 40, item 80, 20 people,
-- 50 items, 30 receipts, price 1000000, qty 99).

insert into public.site_settings (key, value) values
  ('split_itemised_enabled', 'true'),
  ('grade_what_if_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_itemised_saves', 0),
  ('grade_what_if_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_itemised_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  people jsonb not null check (jsonb_typeof(people) = 'array'
    and jsonb_array_length(people) between 1 and 20),
  items jsonb not null check (jsonb_typeof(items) = 'array'
    and jsonb_array_length(items) between 1 and 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists split_itemised_receipts_user_idx
  on public.split_itemised_receipts (user_id, created_at desc);
alter table public.split_itemised_receipts enable row level security;
revoke all on public.split_itemised_receipts
  from public, anon, authenticated;

create or replace function public.my_split_itemised()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'split_itemised_enabled' and value = 'false'),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'people', r.people,
        'items', r.items) order by r.created_at desc)
      from public.split_itemised_receipts r where r.user_id = v_me),
      '[]'::jsonb));
end; $$;
revoke all on function public.my_split_itemised() from public, anon;
grant execute on function public.my_split_itemised() to authenticated;

create or replace function public.save_split_itemised(
  p_title text, p_people jsonb, p_items jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_people jsonb;
  v_items jsonb := '[]'::jsonb;
  v_item jsonb;
  v_assigned jsonb;
  v_row public.split_itemised_receipts;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_itemised_enabled' and value = 'false') then
    raise exception 'Itemised builder is currently turned off'; end if;
  if char_length(v_title) not between 1 and 80
     or p_people is null or jsonb_typeof(p_people) <> 'array'
     or jsonb_array_length(p_people) not between 1 and 20
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Check the receipt and try again'; end if;
  if (select count(*) from public.split_itemised_receipts
      where user_id = v_me) >= 30 then
    raise exception 'Delete a saved receipt first'; end if;
  select jsonb_agg(btrim(elem) order by ord) into v_people
    from jsonb_array_elements_text(p_people) with ordinality as t(elem, ord)
    where char_length(btrim(elem)) between 1 and 40;
  if v_people is null
     or jsonb_array_length(v_people) <> jsonb_array_length(p_people)
     or (select count(distinct elem)
           from jsonb_array_elements_text(v_people) as elem)
        <> jsonb_array_length(v_people) then
    raise exception 'Check the people and try again'; end if;
  for v_item in select elem from jsonb_array_elements(p_items) as elem loop
    if jsonb_typeof(v_item) <> 'object'
       or char_length(btrim(coalesce(v_item ->> 'item', '')))
            not between 1 and 80
       or coalesce(v_item ->> 'price', '') !~ '^[0-9]+(\.[0-9]+)?$'
       or (v_item ->> 'price')::numeric <= 0
       or (v_item ->> 'price')::numeric > 1000000
       or coalesce(v_item ->> 'qty', '') !~ '^[0-9]+$'
       or (v_item ->> 'qty')::int not between 1 and 99
       or jsonb_typeof(v_item -> 'assigned') <> 'array'
       or jsonb_array_length(v_item -> 'assigned')
            not between 1 and 20 then
      raise exception 'Check the items and try again'; end if;
    select jsonb_agg(btrim(elem) order by ord) into v_assigned
      from jsonb_array_elements_text(v_item -> 'assigned')
        with ordinality as t(elem, ord)
      where v_people @> jsonb_build_array(btrim(elem));
    if v_assigned is null
       or jsonb_array_length(v_assigned)
          <> jsonb_array_length(v_item -> 'assigned')
       or (select count(distinct elem)
             from jsonb_array_elements_text(v_assigned) as elem)
          <> jsonb_array_length(v_assigned) then
      raise exception 'Check who each item is for and try again'; end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'item', btrim(v_item ->> 'item'),
      'price', round((v_item ->> 'price')::numeric, 2),
      'qty', (v_item ->> 'qty')::int,
      'assigned', v_assigned));
  end loop;
  insert into public.split_itemised_receipts
    (user_id, title, people, items)
  values (v_me, v_title, v_people, v_items)
  returning * into v_row;
  perform public.bump_lifetime_stat('split_itemised_saves');
  perform public.bump_daily_stat('split_itemised_saves');
  return jsonb_build_object('receipt', jsonb_build_object(
    'id', v_row.id, 'title', v_row.title,
    'people', v_row.people, 'items', v_row.items));
end; $$;
revoke all on function public.save_split_itemised(text, jsonb, jsonb)
  from public, anon;
grant execute on function public.save_split_itemised(text, jsonb, jsonb)
  to authenticated;

create or replace function public.delete_split_itemised(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.split_itemised_receipts
   where id = p_id and user_id = v_me;
end; $$;
revoke all on function public.delete_split_itemised(uuid) from public, anon;
grant execute on function public.delete_split_itemised(uuid) to authenticated;

create or replace function public.admin_split_itemised_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'splitItemisedPeopleNow', (select count(distinct user_id)
      from public.split_itemised_receipts),
    'splitItemisedReceiptsNow',
      (select count(*) from public.split_itemised_receipts),
    'splitItemisedSaves', public.lifetime_stat('split_itemised_saves'),
    'splitItemisedSavesToday', public.daily_stat('split_itemised_saves'));
end; $$;
revoke all on function public.admin_split_itemised_stats() from public, anon;
grant execute on function public.admin_split_itemised_stats() to authenticated;

-- Copy what-if scenario: expose the copy toggle on the existing
-- own-only read, and count copies only.
create or replace function public.my_grade_what_if()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'grade_what_if_enabled' and value = 'false'),
    'copyEnabled', not exists (select 1 from public.site_settings
      where key = 'grade_what_if_copy_enabled' and value = 'false'),
    'scenarios', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'currentCgpa', s.current_cgpa,
        'creditsDone', s.credits_done, 'subjects', s.subjects)
        order by s.created_at desc)
      from public.grade_what_if_scenarios s where s.user_id = v_me),
      '[]'::jsonb));
end; $$;
revoke all on function public.my_grade_what_if() from public, anon;
grant execute on function public.my_grade_what_if() to authenticated;

create or replace function public.record_grade_what_if_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('grade_what_if_enabled',
                           'grade_what_if_copy_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('grade_what_if_copies');
  perform public.bump_daily_stat('grade_what_if_copies');
end; $$;
revoke all on function public.record_grade_what_if_copy()
  from public, anon;
grant execute on function public.record_grade_what_if_copy()
  to authenticated;

create or replace function public.admin_grade_what_if_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'gradeWhatIfCopies', public.lifetime_stat('grade_what_if_copies'),
    'gradeWhatIfCopiesToday', public.daily_stat('grade_what_if_copies'));
end; $$;
revoke all on function public.admin_grade_what_if_copy_stats()
  from public, anon;
grant execute on function public.admin_grade_what_if_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

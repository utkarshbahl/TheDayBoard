-- People skill swap board (v576 BIG) + Split shopping
-- list totals (v576 SMALL). Skill swap: opt-in signed-in
-- listing of skills I can help with + skills I want to
-- learn (central categories + free-text tags), availability,
-- note, active/paused. Signed-in people browse/search
-- active listings; ranking and plain reason lines are
-- worked out on the device from listings they can see.
-- Own-only writes, blocked excluded, paused hidden from
-- others, no public aggregate counts, no ratings, no
-- reminders. Totals: one plain summary line in the group
-- shopping list from priced items only, integer paise on
-- the device; only a count of views is recorded, never
-- amounts. Lifetime counters only grow. Bounds mirror
-- PEOPLE.skillSwap and SPLIT_GROUPS.shopping.totals.

insert into public.site_settings (key, value) values
  ('people_skill_swap_enabled', 'true'),
  ('split_group_shopping_totals_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_skill_swap_saves', 0),
  ('people_skill_swap_board_views', 0),
  ('people_skill_swap_deletes', 0),
  ('split_group_shopping_totals_views', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_skill_swap_listings (
  user_id uuid primary key references auth.users (id)
    on delete cascade,
  offer_tags jsonb not null default '[]'::jsonb
    check (jsonb_typeof(offer_tags) = 'array'
      and jsonb_array_length(offer_tags) <= 8),
  want_tags jsonb not null default '[]'::jsonb
    check (jsonb_typeof(want_tags) = 'array'
      and jsonb_array_length(want_tags) <= 8),
  offer_categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(offer_categories) = 'array'
      and jsonb_array_length(offer_categories) <= 4),
  want_categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(want_categories) = 'array'
      and jsonb_array_length(want_categories) <= 4),
  availability text not null default ''
    check (char_length(availability) <= 80),
  note text not null default ''
    check (char_length(note) <= 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (jsonb_array_length(offer_tags)
    + jsonb_array_length(want_tags)
    + jsonb_array_length(offer_categories)
    + jsonb_array_length(want_categories) > 0)
);

alter table public.people_skill_swap_listings
  enable row level security;
revoke all on public.people_skill_swap_listings
  from public, anon, authenticated;
grant select on public.people_skill_swap_listings
  to authenticated;
create or replace function
  public.people_skill_swap_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function
  public.people_skill_swap_blocked(uuid)
  from public, anon, authenticated;
grant execute on function
  public.people_skill_swap_blocked(uuid) to authenticated;
drop policy if exists "Skill swap own or active"
  on public.people_skill_swap_listings;
create policy "Skill swap own or active"
  on public.people_skill_swap_listings
  for select to authenticated
  using (user_id = (select auth.uid())
    or (active
        and not public.people_skill_swap_blocked(user_id)));

create or replace function public.people_skill_swap_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_skill_swap_enabled'
      and value = 'false');
$$;
revoke all on function public.people_skill_swap_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_group_shopping_totals_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_shopping_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_group_shopping_totals_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_group_shopping_totals_enabled()
  from public, anon, authenticated;

-- Own listing plus other active listings (signed-in only,
-- blocked excluded, paused hidden). While off, only the
-- own listing returns so it can be paused or deleted.
create or replace function public.my_people_skill_swap(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_skill_swap_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'people_skill_swap_board_views');
    perform public.bump_daily_stat(
      'people_skill_swap_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'own', (select jsonb_build_object(
        'offerTags', l.offer_tags, 'wantTags', l.want_tags,
        'offerCategories', l.offer_categories,
        'wantCategories', l.want_categories,
        'availability', l.availability, 'note', l.note,
        'active', l.active)
      from public.people_skill_swap_listings l
      where l.user_id = v_me),
    'listings', case when not v_enabled then '[]'::jsonb
      else coalesce((select jsonb_agg(jsonb_build_object(
          'userId', l.user_id, 'username', p.username,
          'offerTags', l.offer_tags, 'wantTags', l.want_tags,
          'offerCategories', l.offer_categories,
          'wantCategories', l.want_categories,
          'availability', l.availability, 'note', l.note)
        order by lower(p.username))
        from public.people_skill_swap_listings l
        join public.user_profiles p on p.id = l.user_id
        where l.user_id <> v_me and l.active
          and p.is_active = true and p.is_discoverable = true
          and p.username is not null
          and not exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = l.user_id)
               or (b.blocker_id = l.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb) end);
end;
$$;
revoke all on function public.my_people_skill_swap(boolean)
  from public, anon;
grant execute on function public.my_people_skill_swap(boolean)
  to authenticated;

-- Save own listing. Tags are trimmed and de-duplicated
-- case-insensitively; categories must be central ones.
-- While off, only pausing an existing listing works.
create or replace function public.save_people_skill_swap(
  p_offer_tags jsonb, p_want_tags jsonb,
  p_offer_categories jsonb, p_want_categories jsonb,
  p_availability text default '', p_note text default '',
  p_active boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_skill_swap_enabled();
  v_offer jsonb; v_want jsonb;
  v_offer_cats jsonb; v_want_cats jsonb;
  v_categories text[] := array['Coding', 'Design', 'Music',
    'Languages', 'Academics', 'Sports', 'Writing',
    'Video and photo', 'Cooking', 'Other'];
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_offer_tags is null or p_want_tags is null
     or p_offer_categories is null
     or p_want_categories is null
     or jsonb_typeof(p_offer_tags) <> 'array'
     or jsonb_typeof(p_want_tags) <> 'array'
     or jsonb_typeof(p_offer_categories) <> 'array'
     or jsonb_typeof(p_want_categories) <> 'array'
     or jsonb_array_length(p_offer_tags) > 8
     or jsonb_array_length(p_want_tags) > 8
     or jsonb_array_length(p_offer_categories) > 4
     or jsonb_array_length(p_want_categories) > 4
     or char_length(coalesce(p_availability, '')) > 80
     or char_length(coalesce(p_note, '')) > 200 then
    return jsonb_build_object('ok', false); end if;
  if exists (select 1 from (
        select jsonb_array_elements_text(p_offer_tags) as elem
        union all
        select jsonb_array_elements_text(p_want_tags)) t
      where char_length(btrim(elem)) not between 1 and 40)
     or exists (select 1 from (
        select jsonb_array_elements_text(
          p_offer_categories) as elem
        union all
        select jsonb_array_elements_text(
          p_want_categories)) t
      where not (elem = any (v_categories))) then
    return jsonb_build_object('ok', false); end if;
  select coalesce(jsonb_agg(tag order by first_ord),
      '[]'::jsonb) into v_offer from (
    select (array_agg(btrim(elem) order by ord))[1] as tag,
      min(ord) as first_ord
    from jsonb_array_elements_text(p_offer_tags)
      with ordinality as t(elem, ord)
    group by lower(btrim(elem))) d;
  select coalesce(jsonb_agg(tag order by first_ord),
      '[]'::jsonb) into v_want from (
    select (array_agg(btrim(elem) order by ord))[1] as tag,
      min(ord) as first_ord
    from jsonb_array_elements_text(p_want_tags)
      with ordinality as t(elem, ord)
    group by lower(btrim(elem))) d;
  select coalesce(jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_offer_cats from (
    select elem, min(ord) as ord
    from jsonb_array_elements_text(p_offer_categories)
      with ordinality as t(elem, ord) group by elem) d;
  select coalesce(jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_want_cats from (
    select elem, min(ord) as ord
    from jsonb_array_elements_text(p_want_categories)
      with ordinality as t(elem, ord) group by elem) d;
  if jsonb_array_length(v_offer) + jsonb_array_length(v_want)
       + jsonb_array_length(v_offer_cats)
       + jsonb_array_length(v_want_cats) = 0 then
    return jsonb_build_object('ok', false); end if;
  if not v_enabled and (coalesce(p_active, true)
      or not exists (select 1
        from public.people_skill_swap_listings
        where user_id = v_me)) then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  insert into public.people_skill_swap_listings (
    user_id, offer_tags, want_tags, offer_categories,
    want_categories, availability, note, active, updated_at)
  values (v_me, v_offer, v_want, v_offer_cats, v_want_cats,
    btrim(coalesce(p_availability, '')),
    btrim(coalesce(p_note, '')),
    coalesce(p_active, true), now())
  on conflict (user_id) do update set
    offer_tags = excluded.offer_tags,
    want_tags = excluded.want_tags,
    offer_categories = excluded.offer_categories,
    want_categories = excluded.want_categories,
    availability = excluded.availability,
    note = excluded.note, active = excluded.active,
    updated_at = now();
  if v_enabled then
    perform public.bump_lifetime_stat('people_skill_swap_saves');
    perform public.bump_daily_stat('people_skill_swap_saves');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_people_skill_swap(
  jsonb, jsonb, jsonb, jsonb, text, text, boolean)
  from public, anon;
grant execute on function public.save_people_skill_swap(
  jsonb, jsonb, jsonb, jsonb, text, text, boolean)
  to authenticated;

-- Delete own listing; works while off too.
create or replace function public.delete_people_skill_swap()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.people_skill_swap_listings
    where user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat(
      'people_skill_swap_deletes');
    perform public.bump_daily_stat('people_skill_swap_deletes');
  end if;
  return jsonb_build_object('ok', true,
    'deleted', v_deleted > 0);
end;
$$;
revoke all on function public.delete_people_skill_swap()
  from public, anon;
grant execute on function public.delete_people_skill_swap()
  to authenticated;

create or replace function
  public.admin_people_skill_swap_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSkillSwapListingsNow', (select count(*)
      from public.people_skill_swap_listings),
    'peopleSkillSwapActiveNow', (select count(*)
      from public.people_skill_swap_listings where active),
    'peopleSkillSwapPausedNow', (select count(*)
      from public.people_skill_swap_listings where not active),
    'peopleSkillSwapSaves', public.lifetime_stat(
      'people_skill_swap_saves'),
    'peopleSkillSwapSavesToday', public.daily_stat(
      'people_skill_swap_saves'),
    'peopleSkillSwapBoardViews', public.lifetime_stat(
      'people_skill_swap_board_views'),
    'peopleSkillSwapBoardViewsToday', public.daily_stat(
      'people_skill_swap_board_views'),
    'peopleSkillSwapDeletes', public.lifetime_stat(
      'people_skill_swap_deletes'));
end;
$$;
revoke all on function public.admin_people_skill_swap_stats()
  from public, anon;
grant execute on function
  public.admin_people_skill_swap_stats() to authenticated;

-- Shopping read also says whether totals are on (function
-- recreated from v575 with that one field added).
create or replace function public.my_split_group_shopping()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.split_group_shopping_enabled(),
    'totalsEnabled',
      public.split_group_shopping_totals_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id,
               'groupId', i.group_id,
               'name', i.name,
               'qty', i.qty_text,
               'estimatedPaise', i.estimated_paise,
               'note', i.note,
               'createdByUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.created_by), ''),
               'mine', i.created_by = v_me,
               'boughtById', i.bought_by,
               'boughtByUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.bought_by), ''),
               'boughtAt', i.bought_at,
               'actualPaise', i.actual_paise,
               'converted', i.converted_expense_id is not null,
               'createdAt', i.created_at)
             order by i.bought_at nulls first,
               i.created_at, i.id)
      from public.split_group_shopping_items i
      where public.is_split_group_member(i.group_id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_group_shopping()
  from public, anon;
grant execute on function public.my_split_group_shopping()
  to authenticated;

-- Count one totals view by a group member; amounts, items
-- and which group are never recorded.
create or replace function
  public.record_split_group_shopping_totals(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.split_group_shopping_totals_enabled()
      or not public.is_split_group_member(p_group, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_group_shopping_totals_views');
  perform public.bump_daily_stat(
    'split_group_shopping_totals_views');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_group_shopping_totals(uuid)
  from public, anon;
grant execute on function
  public.record_split_group_shopping_totals(uuid)
  to authenticated;

create or replace function
  public.admin_split_group_shopping_totals_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupShoppingTotalsViews', public.lifetime_stat(
      'split_group_shopping_totals_views'),
    'splitGroupShoppingTotalsViewsToday', public.daily_stat(
      'split_group_shopping_totals_views'));
end;
$$;
revoke all on function
  public.admin_split_group_shopping_totals_stats()
  from public, anon;
grant execute on function
  public.admin_split_group_shopping_totals_stats()
  to authenticated;

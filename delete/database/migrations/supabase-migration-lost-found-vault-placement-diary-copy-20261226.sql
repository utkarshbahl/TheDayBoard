-- Lost & Found personal item vault (v535 BIG) + Placements
-- copy application diary (v535 SMALL). The vault is own-only
-- and private: saved items (name, category, usual place,
-- note, optional photo), a vault summary, Mark lost starting
-- a prefilled listing on the device and Mark found putting
-- it back with the owner. Nobody else sees it, no public
-- counts, and Admin sees counts only, never item, category,
-- place, note or photo. Copy application diary is
-- clipboard-only on the device; only counts of copies and
-- entries in them are recorded (clamped to the caller's
-- real entries), never companies, stages, notes or next
-- steps. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('lost_found_vault_enabled', 'true'),
  ('placements_application_diary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('lost_found_vault_saved', 0),
  ('lost_found_vault_edits', 0),
  ('lost_found_vault_deletes', 0),
  ('lost_found_vault_lost_marks', 0),
  ('lost_found_vault_found_marks', 0),
  ('lost_found_vault_views', 0),
  ('placement_diary_copies', 0),
  ('placement_diary_copy_entries', 0)
on conflict (stat_key) do nothing;

create table if not exists public.lost_found_vault_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null
    check (char_length(trim(name)) between 1 and 90),
  category text not null check (category in
    ('Electronics', 'Documents & cards', 'Keys & wallet',
     'Study', 'Clothing & glasses', 'Bags', 'Everyday',
     'Other')),
  usual_place text not null
    check (char_length(trim(usual_place)) between 1 and 120),
  note text check (note is null
                   or char_length(note) between 1 and 500),
  photo_url text check (photo_url is null or (
    char_length(photo_url) <= 500
    and photo_url like
      '%/storage/v1/object/public/lost-found-photos/%')),
  status text not null default 'with_me'
    check (status in ('with_me', 'lost')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
alter table public.lost_found_vault_items
  alter column created_at set default clock_timestamp();
create index if not exists lost_found_vault_items_user_idx
  on public.lost_found_vault_items
    (user_id, status, created_at desc);
alter table public.lost_found_vault_items
  enable row level security;
revoke all on public.lost_found_vault_items
  from public, anon, authenticated;

-- Own vault items, lost first then newest, with own summary.
-- Off returns enabled=false.
create or replace function public.my_lost_found_vault(
  p_limit integer default 20, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_vault_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'items', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('lost_found_vault_views');
    perform public.bump_daily_stat('lost_found_vault_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*)
              from public.lost_found_vault_items
              where user_id = v_me),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name,
               'category', e.category, 'place', e.usual_place,
               'note', e.note, 'photoUrl', e.photo_url,
               'status', e.status, 'createdAt', e.created_at)
             order by (e.status = 'lost') desc,
                      e.created_at desc)
      from (select * from public.lost_found_vault_items
            where user_id = v_me
            order by (status = 'lost') desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'total', (select count(*)
        from public.lost_found_vault_items where user_id = v_me),
      'withMe', (select count(*)
        from public.lost_found_vault_items
        where user_id = v_me and status = 'with_me'),
      'lost', (select count(*)
        from public.lost_found_vault_items
        where user_id = v_me and status = 'lost'),
      'categories', (select count(distinct category)
        from public.lost_found_vault_items where user_id = v_me),
      'lostNames', coalesce((
        select jsonb_agg(name order by created_at desc)
        from public.lost_found_vault_items
        where user_id = v_me and status = 'lost'),
        '[]'::jsonb)));
end;
$$;
revoke all on function
  public.my_lost_found_vault(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_lost_found_vault(integer, integer, boolean)
  to authenticated;

-- Save a new own vault item, or edit an own item when p_id
-- is given (status is kept). Off blocks saving.
create or replace function public.save_lost_found_vault_item(
  p_id uuid default null, p_name text default '',
  p_category text default '', p_place text default '',
  p_note text default null, p_photo_url text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := regexp_replace(trim(coalesce(p_name, '')),
                                '\s+', ' ', 'g');
  v_place text := regexp_replace(trim(coalesce(p_place, '')),
                                 '\s+', ' ', 'g');
  v_note text := nullif(regexp_replace(
    trim(coalesce(p_note, '')), '\s+', ' ', 'g'), '');
  v_photo text := nullif(trim(coalesce(p_photo_url, '')), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_vault_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 90
     or p_category not in
       ('Electronics', 'Documents & cards', 'Keys & wallet',
        'Study', 'Clothing & glasses', 'Bags', 'Everyday',
        'Other')
     or char_length(v_place) not between 1 and 120
     or (v_note is not null and char_length(v_note) > 500)
     or (v_photo is not null and (
       char_length(v_photo) > 500
       or v_photo not like
         '%/storage/v1/object/public/lost-found-photos/%')) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.lost_found_vault_items
    set name = v_name, category = p_category,
        usual_place = v_place, note = v_note,
        photo_url = v_photo, updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('lost_found_vault_edits');
    perform public.bump_daily_stat('lost_found_vault_edits');
    return jsonb_build_object('ok', true, 'id', v_id,
                              'edited', true);
  end if;
  insert into public.lost_found_vault_items
    (user_id, name, category, usual_place, note, photo_url)
  values (v_me, v_name, p_category, v_place, v_note, v_photo)
  returning id into v_id;
  perform public.bump_lifetime_stat('lost_found_vault_saved');
  perform public.bump_daily_stat('lost_found_vault_saved');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_lost_found_vault_item(
  uuid, text, text, text, text, text) from public, anon;
grant execute on function public.save_lost_found_vault_item(
  uuid, text, text, text, text, text) to authenticated;

-- Mark an own item lost or found (back with the owner).
-- Only a real change is counted. Off blocks it.
create or replace function public.set_lost_found_vault_status(
  p_id uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_changed integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_status not in ('with_me', 'lost') then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_vault_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.lost_found_vault_items
  set status = p_status, updated_at = now()
  where id = p_id and user_id = v_me and status <> p_status;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    if p_status = 'lost' then
      perform public.bump_lifetime_stat(
        'lost_found_vault_lost_marks');
      perform public.bump_daily_stat(
        'lost_found_vault_lost_marks');
    else
      perform public.bump_lifetime_stat(
        'lost_found_vault_found_marks');
      perform public.bump_daily_stat(
        'lost_found_vault_found_marks');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'changed', v_changed > 0);
end;
$$;
revoke all on function
  public.set_lost_found_vault_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_lost_found_vault_status(uuid, text)
  to authenticated;

-- Delete an own item. Always works, even when off; only a
-- real delete is counted.
create or replace function public.delete_lost_found_vault_item(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.lost_found_vault_items
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('lost_found_vault_deletes');
    perform public.bump_daily_stat('lost_found_vault_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_lost_found_vault_item(uuid)
  from public, anon;
grant execute on function
  public.delete_lost_found_vault_item(uuid)
  to authenticated;

create or replace function public.admin_lost_found_vault_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundVaultPeopleNow', (select count(distinct user_id)
      from public.lost_found_vault_items),
    'lostFoundVaultItemsNow', (select count(*)
      from public.lost_found_vault_items),
    'lostFoundVaultSaved',
      public.lifetime_stat('lost_found_vault_saved'),
    'lostFoundVaultSavedToday',
      public.daily_stat('lost_found_vault_saved'),
    'lostFoundVaultEdits',
      public.lifetime_stat('lost_found_vault_edits'),
    'lostFoundVaultDeletes',
      public.lifetime_stat('lost_found_vault_deletes'),
    'lostFoundVaultLostMarks',
      public.lifetime_stat('lost_found_vault_lost_marks'),
    'lostFoundVaultFoundMarks',
      public.lifetime_stat('lost_found_vault_found_marks'),
    'lostFoundVaultViews',
      public.lifetime_stat('lost_found_vault_views'),
    'lostFoundVaultViewsToday',
      public.daily_stat('lost_found_vault_views'));
end;
$$;
revoke all on function public.admin_lost_found_vault_stats()
  from public, anon;
grant execute on function public.admin_lost_found_vault_stats()
  to authenticated;

-- Count-only: an application diary was copied; entries
-- clamped to the caller's real entries, never companies,
-- stages, notes or next steps.
create or replace function public.record_placement_diary_copy(
  p_entries integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('placements_application_diary_enabled',
                           'placements_application_diary_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real
  from public.placement_application_diary where user_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('placement_diary_copies');
  perform public.bump_daily_stat('placement_diary_copies');
  perform public.bump_lifetime_stat(
    'placement_diary_copy_entries',
    least(greatest(coalesce(p_entries, 0), 0), v_real));
end;
$$;
revoke all on function public.record_placement_diary_copy(integer)
  from public, anon;
grant execute on function public.record_placement_diary_copy(integer)
  to authenticated;

create or replace function public.admin_placement_diary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementDiaryCopies',
      public.lifetime_stat('placement_diary_copies'),
    'placementDiaryCopiesToday',
      public.daily_stat('placement_diary_copies'),
    'placementDiaryCopyEntries',
      public.lifetime_stat('placement_diary_copy_entries'));
end;
$$;
revoke all on function public.admin_placement_diary_copy_stats()
  from public, anon;
grant execute on function public.admin_placement_diary_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

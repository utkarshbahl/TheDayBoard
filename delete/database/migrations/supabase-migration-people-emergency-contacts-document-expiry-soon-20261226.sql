-- People emergency contacts vault (v625 BIG) +
-- Placements document expiry-soon filter
-- (v625 SMALL). Vault: a signed-in person keeps
-- their own emergency contacts only, never public
-- (name, central relation, phone as plain text
-- checked against the central pattern and digit
-- bounds, optional note, one primary contact),
-- edits or deletes their own. Own-only; no public
-- aggregate counts. Filter: plain Expiring soon
-- toggle over your own documents, composing with
-- search, status and type; only a count of uses
-- is recorded. Lifetime counters only grow.
-- Bounds mirror PEOPLE.emergencyContacts and
-- PLACEMENTS.documentChecklist.expirySoon.

insert into public.site_settings (key, value) values
  ('people_emergency_contacts_enabled', 'true'),
  ('placements_document_expiry_soon_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_emergency_contacts_added', 0),
  ('people_emergency_contacts_edited', 0),
  ('people_emergency_contacts_deleted', 0),
  ('people_emergency_contact_views', 0),
  ('placements_document_expiry_soon_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  relation text not null
    check (relation in ('parent', 'guardian', 'sibling',
      'relative', 'friend', 'roommate', 'other')),
  phone text not null
    check (char_length(phone) <= 20
      and phone ~ '^\+?[0-9][0-9 ()-]{5,18}[0-9]$'
      and char_length(regexp_replace(phone, '\D', '', 'g'))
        between 7 and 15),
  note text not null default ''
    check (char_length(btrim(note)) <= 200),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_emergency_contacts_user_idx
  on public.people_emergency_contacts (user_id, relation);
create unique index if not exists
  people_emergency_contacts_one_primary_idx
  on public.people_emergency_contacts (user_id)
  where is_primary;

alter table public.people_emergency_contacts
  enable row level security;
revoke all on public.people_emergency_contacts
  from public, anon;
revoke all on public.people_emergency_contacts
  from authenticated;
grant select on public.people_emergency_contacts
  to authenticated;
drop policy if exists "Own emergency contacts only"
  on public.people_emergency_contacts;
create policy "Own emergency contacts only"
  on public.people_emergency_contacts
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_emergency_contacts') then
    alter publication supabase_realtime
      add table public.people_emergency_contacts;
  end if;
end $$;

create or replace function
  public.people_emergency_contacts_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_emergency_contacts_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_emergency_contacts_enabled()
  from public, anon, authenticated;

create or replace function
  public.placements_document_expiry_soon_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_document_checklist_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_document_expiry_soon_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placements_document_expiry_soon_enabled()
  from public, anon, authenticated;

-- Own contacts always (so calling and deleting
-- work while off).
create or replace function
  public.my_people_emergency_contacts(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_emergency_contacts_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'people_emergency_contact_views');
    perform public.bump_daily_stat(
      'people_emergency_contact_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'relation', c.relation,
          'phone', c.phone,
          'note', c.note,
          'isPrimary', c.is_primary,
          'createdAt', c.created_at)
        order by c.is_primary desc, c.name)
      from public.people_emergency_contacts c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_emergency_contacts(boolean)
  from public, anon;
grant execute on function
  public.my_people_emergency_contacts(boolean)
  to authenticated;

-- Add or edit an own contact; marking one primary
-- clears any other primary of yours.
create or replace function
  public.save_people_emergency_contact(
    p_id uuid, p_name text, p_relation text,
    p_phone text, p_note text, p_is_primary boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_note text := btrim(coalesce(p_note, ''));
  v_primary boolean := coalesce(p_is_primary, false);
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_emergency_contacts_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 80
     or p_relation is null
     or p_relation not in ('parent', 'guardian',
       'sibling', 'relative', 'friend', 'roommate',
       'other')
     or char_length(v_phone) > 20
     or v_phone !~ '^\+?[0-9][0-9 ()-]{5,18}[0-9]$'
     or char_length(regexp_replace(v_phone, '\D', '', 'g'))
       not between 7 and 15
     or char_length(v_note) > 200
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null and not exists (
      select 1 from public.people_emergency_contacts
      where id = p_id and user_id = v_me) then
    raise exception 'Own emergency contacts only';
  end if;
  if v_primary then
    update public.people_emergency_contacts
    set is_primary = false, updated_at = now()
    where user_id = v_me and is_primary
      and (p_id is null or id <> p_id);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_emergency_contacts
        where user_id = v_me) >= 20 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.people_emergency_contacts (
      user_id, name, relation, phone, note, is_primary)
    values (v_me, v_name, p_relation, v_phone, v_note,
      v_primary)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_emergency_contacts_added');
    perform public.bump_daily_stat(
      'people_emergency_contacts_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.people_emergency_contacts
  set name = v_name, relation = p_relation,
      phone = v_phone, note = v_note,
      is_primary = v_primary, updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'people_emergency_contacts_edited');
  perform public.bump_daily_stat(
    'people_emergency_contacts_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_emergency_contact(
    uuid, text, text, text, text, boolean)
  from public, anon;
grant execute on function
  public.save_people_emergency_contact(
    uuid, text, text, text, text, boolean)
  to authenticated;

-- Deleting your own contact still works while off.
create or replace function
  public.delete_people_emergency_contact(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_emergency_contacts
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own emergency contacts only';
  end if;
  perform public.bump_lifetime_stat(
    'people_emergency_contacts_deleted');
  perform public.bump_daily_stat(
    'people_emergency_contacts_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_emergency_contact(uuid)
  from public, anon;
grant execute on function
  public.delete_people_emergency_contact(uuid)
  to authenticated;

-- Count-only stats; never any contact detail.
create or replace function
  public.admin_people_emergency_contact_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleEmergencyContactsNow', (select count(*)
      from public.people_emergency_contacts),
    'peopleEmergencyContactPeopleNow',
      (select count(distinct user_id)
        from public.people_emergency_contacts),
    'peopleEmergencyContactsPrimaryNow', (select count(*)
      from public.people_emergency_contacts
      where is_primary),
    'peopleEmergencyContactsWithNoteNow', (select count(*)
      from public.people_emergency_contacts
      where note <> ''),
    'peopleEmergencyContactsAdded', public.lifetime_stat(
      'people_emergency_contacts_added'),
    'peopleEmergencyContactsAddedToday',
      public.daily_stat('people_emergency_contacts_added'),
    'peopleEmergencyContactsEdited', public.lifetime_stat(
      'people_emergency_contacts_edited'),
    'peopleEmergencyContactsDeleted', public.lifetime_stat(
      'people_emergency_contacts_deleted'),
    'peopleEmergencyContactViews', public.lifetime_stat(
      'people_emergency_contact_views'),
    'peopleEmergencyContactViewsToday',
      public.daily_stat('people_emergency_contact_views'));
end;
$$;
revoke all on function
  public.admin_people_emergency_contact_stats()
  from public, anon;
grant execute on function
  public.admin_people_emergency_contact_stats()
  to authenticated;

-- Document checklist read gains the expiry-soon
-- toggle state (v625 SMALL); otherwise the v624
-- read is unchanged.
create or replace function
  public.my_placement_documents(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placements_document_checklist_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'placement_document_checklist_views');
    perform public.bump_daily_stat(
      'placement_document_checklist_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'expirySoonEnabled',
      public.placements_document_expiry_soon_enabled(),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', d.id,
          'docType', d.doc_type,
          'customName', d.custom_name,
          'status', d.status,
          'link', d.link,
          'expiryDate', d.expiry_date,
          'createdAt', d.created_at)
        order by d.doc_type, d.custom_name)
      from public.placement_documents d
      where d.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_documents(boolean)
  from public, anon;
grant execute on function
  public.my_placement_documents(boolean)
  to authenticated;

-- Count one expiry-soon use; never any detail.
create or replace function
  public.record_placement_document_expiry_soon()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.placements_document_expiry_soon_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'placements_document_expiry_soon_uses');
  perform public.bump_daily_stat(
    'placements_document_expiry_soon_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_document_expiry_soon()
  from public, anon;
grant execute on function
  public.record_placement_document_expiry_soon()
  to authenticated;

create or replace function
  public.admin_placement_document_expiry_soon_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementDocumentExpirySoonUses', public.lifetime_stat(
      'placements_document_expiry_soon_uses'),
    'placementDocumentExpirySoonUsesToday',
      public.daily_stat(
        'placements_document_expiry_soon_uses'));
end;
$$;
revoke all on function
  public.admin_placement_document_expiry_soon_stats()
  from public, anon;
grant execute on function
  public.admin_placement_document_expiry_soon_stats()
  to authenticated;

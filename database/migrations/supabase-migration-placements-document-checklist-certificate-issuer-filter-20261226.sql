-- Placements document checklist (v624 BIG) +
-- Academics certificate issuer filter (v624 SMALL).
-- Checklist: a signed-in person keeps their own
-- documents (central type, custom name needed for
-- other, central ready/pending/expired status,
-- optional validated http(s) link, optional expiry
-- date), edits or deletes their own. Own-only; no
-- public aggregate counts. Filter: plain All plus
-- each issuer present in your own certificates,
-- composing with search, category and status; only
-- a count of uses is recorded. Lifetime counters
-- only grow. Bounds mirror
-- PLACEMENTS.documentChecklist and
-- ACADEMICS.certificateVault.issuerFilter.

insert into public.site_settings (key, value) values
  ('placements_document_checklist_enabled', 'true'),
  ('academics_certificate_issuer_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_documents_added', 0),
  ('placement_documents_edited', 0),
  ('placement_documents_deleted', 0),
  ('placement_document_checklist_views', 0),
  ('academics_certificate_issuer_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  doc_type text not null
    check (doc_type in ('resume', 'transcript',
      'id-proof', 'photo', 'offer-letter', 'other')),
  custom_name text not null default ''
    check (char_length(btrim(custom_name)) <= 80
      and (doc_type <> 'other'
        or char_length(btrim(custom_name)) >= 1)),
  status text not null
    check (status in ('ready', 'pending', 'expired')),
  link text not null default ''
    check (char_length(link) <= 500
      and (link = '' or link ~
        '^https?://[^[:space:]/]+([/?#][^[:space:]]*)?$')),
  expiry_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists placement_documents_user_idx
  on public.placement_documents (user_id, doc_type);

alter table public.placement_documents
  enable row level security;
revoke all on public.placement_documents from public, anon;
revoke all on public.placement_documents from authenticated;
grant select on public.placement_documents to authenticated;
drop policy if exists "Own placement documents only"
  on public.placement_documents;
create policy "Own placement documents only"
  on public.placement_documents
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'placement_documents') then
    alter publication supabase_realtime
      add table public.placement_documents;
  end if;
end $$;

create or replace function
  public.placements_document_checklist_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_document_checklist_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placements_document_checklist_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_certificate_issuer_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_certificate_vault_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_certificate_issuer_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_certificate_issuer_filter_enabled()
  from public, anon, authenticated;

-- Own documents always (so deleting works while off).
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

-- Add or edit an own document.
create or replace function
  public.save_placement_document(
    p_id uuid, p_doc_type text, p_custom_name text,
    p_status text, p_link text, p_expiry_date date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_link text := btrim(coalesce(p_link, ''));
  v_name text := btrim(coalesce(p_custom_name, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.placements_document_checklist_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_doc_type is null
     or p_doc_type not in ('resume', 'transcript',
       'id-proof', 'photo', 'offer-letter', 'other')
     or char_length(v_name) > 80
     or (p_doc_type = 'other' and v_name = '')
     or p_status is null
     or p_status not in ('ready', 'pending', 'expired')
     or char_length(v_link) > 500
     or (v_link <> '' and v_link !~
       '^https?://[^[:space:]/]+([/?#][^[:space:]]*)?$')
     or (p_expiry_date is not null
       and (p_expiry_date < v_today - interval '50 years'
         or p_expiry_date > v_today + interval '50 years'))
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*) from public.placement_documents
        where user_id = v_me) >= 60 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.placement_documents (
      user_id, doc_type, custom_name, status, link,
      expiry_date)
    values (v_me, p_doc_type, v_name, p_status, v_link,
      p_expiry_date)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_documents_added');
    perform public.bump_daily_stat(
      'placement_documents_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.placement_documents
  set doc_type = p_doc_type, custom_name = v_name,
      status = p_status, link = v_link,
      expiry_date = p_expiry_date,
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own placement documents only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_documents_edited');
  perform public.bump_daily_stat(
    'placement_documents_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_placement_document(
  uuid, text, text, text, text, date)
  from public, anon;
grant execute on function public.save_placement_document(
  uuid, text, text, text, text, date)
  to authenticated;

-- Deleting your own document still works while off.
create or replace function
  public.delete_placement_document(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.placement_documents
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own placement documents only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_documents_deleted');
  perform public.bump_daily_stat(
    'placement_documents_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_document(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_document(uuid)
  to authenticated;

create or replace function
  public.admin_placement_document_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementDocumentsNow', (select count(*)
      from public.placement_documents),
    'placementDocumentPeopleNow',
      (select count(distinct user_id)
        from public.placement_documents),
    'placementDocumentsReadyNow', (select count(*)
      from public.placement_documents
      where status = 'ready'),
    'placementDocumentsPendingNow', (select count(*)
      from public.placement_documents
      where status = 'pending'),
    'placementDocumentsExpiredNow', (select count(*)
      from public.placement_documents
      where status = 'expired'),
    'placementDocumentsWithLinkNow', (select count(*)
      from public.placement_documents
      where link <> ''),
    'placementDocumentsAdded',
      public.lifetime_stat('placement_documents_added'),
    'placementDocumentsAddedToday',
      public.daily_stat('placement_documents_added'),
    'placementDocumentsEdited',
      public.lifetime_stat('placement_documents_edited'),
    'placementDocumentsDeleted',
      public.lifetime_stat('placement_documents_deleted'),
    'placementDocumentChecklistViews', public.lifetime_stat(
      'placement_document_checklist_views'),
    'placementDocumentChecklistViewsToday',
      public.daily_stat(
        'placement_document_checklist_views'));
end;
$$;
revoke all on function
  public.admin_placement_document_stats()
  from public, anon;
grant execute on function
  public.admin_placement_document_stats()
  to authenticated;

-- Certificate vault read gains the issuer-filter
-- toggle state (v624 SMALL); otherwise the v623
-- read is unchanged.
create or replace function
  public.my_academics_certificates(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_certificate_vault_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'certificate_vault_views');
    perform public.bump_daily_stat(
      'certificate_vault_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'issuerFilterEnabled',
      public.academics_certificate_issuer_filter_enabled(),
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'title', c.title,
          'issuer', c.issuer,
          'issuedDate', c.issued_date,
          'category', c.category,
          'link', c.link,
          'credentialId', c.credential_id,
          'expiryDate', c.expiry_date,
          'createdAt', c.created_at)
        order by c.issued_date desc, c.title)
      from public.academics_certificates c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_certificates(boolean)
  from public, anon;
grant execute on function
  public.my_academics_certificates(boolean)
  to authenticated;

-- Count one issuer-filter use; never any detail.
create or replace function
  public.record_academics_certificate_issuer_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.academics_certificate_issuer_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_certificate_issuer_filter_uses');
  perform public.bump_daily_stat(
    'academics_certificate_issuer_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_certificate_issuer_filter()
  from public, anon;
grant execute on function
  public.record_academics_certificate_issuer_filter()
  to authenticated;

create or replace function
  public.admin_academics_certificate_issuer_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'certificateIssuerFilterUses', public.lifetime_stat(
      'academics_certificate_issuer_filter_uses'),
    'certificateIssuerFilterUsesToday', public.daily_stat(
      'academics_certificate_issuer_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_certificate_issuer_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_certificate_issuer_filter_stats()
  to authenticated;

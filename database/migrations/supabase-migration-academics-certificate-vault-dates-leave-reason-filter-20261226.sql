-- Academics certificate vault (v623 BIG) + Dates
-- leave reason filter (v623 SMALL).
-- Vault: a signed-in person keeps their own
-- certificates (title, issuer, date issued, central
-- category, optional validated http(s) link,
-- optional credential id, optional expiry date),
-- edits or deletes their own; status is worked out
-- from the expiry date. Own-only; no public
-- aggregate counts. Filter: plain All plus the
-- central reasons present in your own leave,
-- composing with search and status; only a count
-- of uses is recorded. Lifetime counters only
-- grow. Bounds mirror ACADEMICS.certificateVault
-- and DATES.leavePlanner.reasonFilter.

insert into public.site_settings (key, value) values
  ('academics_certificate_vault_enabled', 'true'),
  ('dates_leave_reason_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('certificates_added', 0),
  ('certificates_edited', 0),
  ('certificates_deleted', 0),
  ('certificate_vault_views', 0),
  ('dates_leave_reason_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_certificates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 120),
  issuer text not null
    check (char_length(btrim(issuer)) between 1 and 120),
  issued_date date not null,
  category text not null
    check (category in ('course', 'hackathon',
      'internship', 'workshop', 'competition',
      'achievement', 'other')),
  link text not null default ''
    check (char_length(link) <= 500
      and (link = '' or link ~
        '^https?://[^[:space:]/]+([/?#][^[:space:]]*)?$')),
  credential_id text not null default ''
    check (char_length(credential_id) <= 120),
  expiry_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expiry_date is null
    or expiry_date >= issued_date)
);
create index if not exists academics_certificates_user_idx
  on public.academics_certificates (user_id, issued_date);

alter table public.academics_certificates
  enable row level security;
revoke all on public.academics_certificates from public, anon;
revoke all on public.academics_certificates from authenticated;
grant select on public.academics_certificates to authenticated;
drop policy if exists "Own certificates only"
  on public.academics_certificates;
create policy "Own certificates only"
  on public.academics_certificates
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'academics_certificates') then
    alter publication supabase_realtime
      add table public.academics_certificates;
  end if;
end $$;

create or replace function
  public.academics_certificate_vault_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_certificate_vault_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_certificate_vault_enabled()
  from public, anon, authenticated;

create or replace function
  public.dates_leave_reason_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_leave_planner_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'dates_leave_reason_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.dates_leave_reason_filter_enabled()
  from public, anon, authenticated;

-- Own certificates always (so deleting works while off).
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

-- Add or edit an own certificate.
create or replace function
  public.save_academics_certificate(
    p_id uuid, p_title text, p_issuer text,
    p_issued_date date, p_category text, p_link text,
    p_credential_id text, p_expiry_date date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_link text := btrim(coalesce(p_link, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_certificate_vault_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_title is null
     or char_length(btrim(p_title)) not between 1 and 120
     or p_issuer is null
     or char_length(btrim(p_issuer)) not between 1 and 120
     or p_issued_date is null
     or p_issued_date > v_today
     or p_issued_date < v_today - interval '50 years'
     or p_category is null
     or p_category not in ('course', 'hackathon',
       'internship', 'workshop', 'competition',
       'achievement', 'other')
     or char_length(v_link) > 500
     or (v_link <> '' and v_link !~
       '^https?://[^[:space:]/]+([/?#][^[:space:]]*)?$')
     or char_length(btrim(coalesce(p_credential_id, '')))
       > 120
     or (p_expiry_date is not null
       and (p_expiry_date < p_issued_date
         or p_expiry_date > v_today + interval '50 years'))
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*) from public.academics_certificates
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_certificates (
      user_id, title, issuer, issued_date, category,
      link, credential_id, expiry_date)
    values (v_me, btrim(p_title), btrim(p_issuer),
      p_issued_date, p_category, v_link,
      btrim(coalesce(p_credential_id, '')),
      p_expiry_date)
    returning id into v_id;
    perform public.bump_lifetime_stat('certificates_added');
    perform public.bump_daily_stat('certificates_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.academics_certificates
  set title = btrim(p_title), issuer = btrim(p_issuer),
      issued_date = p_issued_date, category = p_category,
      link = v_link,
      credential_id = btrim(coalesce(p_credential_id, '')),
      expiry_date = p_expiry_date,
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own certificates only';
  end if;
  perform public.bump_lifetime_stat('certificates_edited');
  perform public.bump_daily_stat('certificates_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_academics_certificate(
  uuid, text, text, date, text, text, text, date)
  from public, anon;
grant execute on function public.save_academics_certificate(
  uuid, text, text, date, text, text, text, date)
  to authenticated;

-- Deleting your own certificate still works while off.
create or replace function
  public.delete_academics_certificate(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_certificates
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own certificates only';
  end if;
  perform public.bump_lifetime_stat('certificates_deleted');
  perform public.bump_daily_stat('certificates_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_certificate(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_certificate(uuid)
  to authenticated;

create or replace function
  public.admin_academics_certificate_vault_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'certificatesNow', (select count(*)
      from public.academics_certificates),
    'certificatePeopleNow', (select count(distinct user_id)
      from public.academics_certificates),
    'certificatesActiveNow', (select count(*)
      from public.academics_certificates
      where expiry_date is null
        or expiry_date > v_today + 30),
    'certificatesExpiringNow', (select count(*)
      from public.academics_certificates
      where expiry_date >= v_today
        and expiry_date <= v_today + 30),
    'certificatesExpiredNow', (select count(*)
      from public.academics_certificates
      where expiry_date < v_today),
    'certificatesWithLinkNow', (select count(*)
      from public.academics_certificates
      where link <> ''),
    'certificatesAdded',
      public.lifetime_stat('certificates_added'),
    'certificatesAddedToday',
      public.daily_stat('certificates_added'),
    'certificatesEdited',
      public.lifetime_stat('certificates_edited'),
    'certificatesDeleted',
      public.lifetime_stat('certificates_deleted'),
    'certificateVaultViews',
      public.lifetime_stat('certificate_vault_views'),
    'certificateVaultViewsToday',
      public.daily_stat('certificate_vault_views'));
end;
$$;
revoke all on function
  public.admin_academics_certificate_vault_stats()
  from public, anon;
grant execute on function
  public.admin_academics_certificate_vault_stats()
  to authenticated;

-- Leave planner read gains the reason-filter toggle
-- state (v623 SMALL); otherwise the v622 read is
-- unchanged.
create or replace function public.my_dates_leave_plans(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.dates_leave_planner_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat('dates_leave_views');
    perform public.bump_daily_stat('dates_leave_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'reasonFilterEnabled',
      public.dates_leave_reason_filter_enabled(),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'title', p.title,
          'fromDate', p.from_date,
          'toDate', p.to_date,
          'reason', p.reason,
          'status', p.status,
          'destination', p.destination,
          'notes', p.notes,
          'createdAt', p.created_at)
        order by p.from_date, p.title)
      from public.dates_leave_plans p
      where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_dates_leave_plans(boolean)
  from public, anon;
grant execute on function public.my_dates_leave_plans(boolean)
  to authenticated;

-- Count one reason-filter use; never any detail.
create or replace function
  public.record_dates_leave_reason_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.dates_leave_reason_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'dates_leave_reason_filter_uses');
  perform public.bump_daily_stat(
    'dates_leave_reason_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_dates_leave_reason_filter()
  from public, anon;
grant execute on function
  public.record_dates_leave_reason_filter()
  to authenticated;

create or replace function
  public.admin_dates_leave_reason_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesLeaveReasonFilterUses', public.lifetime_stat(
      'dates_leave_reason_filter_uses'),
    'datesLeaveReasonFilterUsesToday', public.daily_stat(
      'dates_leave_reason_filter_uses'));
end;
$$;
revoke all on function
  public.admin_dates_leave_reason_filter_stats()
  from public, anon;
grant execute on function
  public.admin_dates_leave_reason_filter_stats()
  to authenticated;

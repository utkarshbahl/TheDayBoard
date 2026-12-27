-- Academics saved lab-partner searches
-- (v710 BIG) + People saved emergency-
-- contact search relation filter (v710
-- SMALL). Saved lab-partner searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional lab subject and an optional
-- active/paused status, both from the
-- central lab-partners config); the line
-- naming lab-partner listings visible to
-- them (@username, lab subjects, section
-- or batch and status only; keyword
-- matches @username, lab subject,
-- section or batch or status; a chosen
-- subject or status restricts) is worked
-- out on open on the server for the
-- owner only. Own listing shows in
-- either status, other members' only
-- while active, discoverable and not
-- blocked either way. Availability,
-- traits and notes are never matched on
-- and never in the payload; no member
-- lists or aggregate counts. Nothing
-- about a match is stored and no alerts
-- are sent. Relation filter: plain All
-- plus each relation present in your own
-- saved emergency-contact searches
-- (any-relation searches only under
-- All), central order, composing with
-- the own-search text. Only a count of
-- uses is recorded, never which
-- relation; phone numbers and notes are
-- never in any payload. Lifetime
-- counters only grow. Bounds mirror
-- ACADEMICS.labPartners.savedSearches,
-- .subjects, .statusLabels and
-- PEOPLE.emergencyContacts.savedSearches
-- .relationFilter, .relations.

insert into public.site_settings (key, value) values
  ('academics_saved_lab_partner_searches_enabled',
    'true'),
  ('people_saved_emergency_searches_relation_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_lab_partner_searches_added', 0),
  ('academics_saved_lab_partner_searches_edited', 0),
  ('academics_saved_lab_partner_searches_deleted', 0),
  ('academics_saved_lab_partner_searches_views', 0),
  ('people_saved_emergency_search_relation_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_lab_partner_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (subject in ('', 'Programming lab',
      'Basic Electronics lab', 'Physics lab',
      'Chemistry lab', 'Data Structures lab',
      'DBMS lab', 'Operating Systems lab',
      'Computer Networks lab',
      'Digital Logic lab', 'Other lab')),
  status text not null default ''
    check (status in ('', 'active', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_lab_partner_searches_user_idx
  on public.academics_saved_lab_partner_searches
  (user_id, created_at desc);

alter table
  public.academics_saved_lab_partner_searches
  enable row level security;
revoke all on
  public.academics_saved_lab_partner_searches
  from public, anon;
revoke all on
  public.academics_saved_lab_partner_searches
  from authenticated;
grant select on
  public.academics_saved_lab_partner_searches
  to authenticated;
drop policy if exists
  "Own academics saved lab partner searches only"
  on public.academics_saved_lab_partner_searches;
create policy
  "Own academics saved lab partner searches only"
  on public.academics_saved_lab_partner_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_lab_partner_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_lab_partner_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_lab_partner_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_lab_partner_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_lab_partner_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .academics_saved_lab_partner_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_lab_partners_enabled();
$$;
revoke all on function
  public
    .academics_saved_lab_partner_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are listings
-- visible to you: your own in either
-- status, other members' active only
-- (discoverable, not blocked either
-- way), @username, lab subjects, section
-- or batch and status only.
-- Availability, traits and notes are
-- never matched on and never in the
-- payload. None while off or while lab
-- partners are off.
create or replace function
  public.my_academics_saved_lab_partner_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_lab_partner_searches_enabled();
  v_parent boolean := public
    .academics_saved_lab_partner_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_lab_partner_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_lab_partner_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.subject,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username',
                    coalesce(p.username, ''),
                  'subjects', to_jsonb(l.subjects),
                  'section', l.section,
                  'status', l.status,
                  'isOwn', l.user_id = v_me)
                order by (l.user_id = v_me) desc,
                  l.updated_at desc, l.id)
              from public.academics_lab_partner_listings l
              join public.user_profiles p
                on p.id = l.user_id
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (l.user_id = v_me
                  or (l.status = 'active'
                    and p.is_active = true
                    and p.is_discoverable = true
                    and p.username is not null
                    and not exists (select 1
                      from public.user_blocks b
                      where (b.blocker_id = v_me
                             and b.blocked_id = l.user_id)
                         or (b.blocker_id = l.user_id
                             and b.blocked_id = v_me))))
                and (s.subject = ''
                  or s.subject = any (l.subjects))
                and (s.status = ''
                  or l.status = s.status)
                and (lower(coalesce(p.username, ''))
                      like '%' || k.kw || '%'
                  or lower(l.section) like
                      '%' || k.kw || '%'
                  or lower(l.status) like
                      '%' || k.kw || '%'
                  or exists (select 1
                      from unnest(l.subjects) as subj
                      where lower(subj) like
                        '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_lab_partner_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_lab_partner_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_lab_partner_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Subject/status are central lab-partner
-- values (or empty for any).
create or replace function
  public.save_academics_saved_lab_partner_search(
    p_id uuid,
    p_keyword text,
    p_scope text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_scope, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_lab_partner_searches_enabled()
      or not public
        .academics_saved_lab_partner_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_subject not in ('', 'Programming lab',
        'Basic Electronics lab', 'Physics lab',
        'Chemistry lab', 'Data Structures lab',
        'DBMS lab', 'Operating Systems lab',
        'Computer Networks lab',
        'Digital Logic lab', 'Other lab')
      or v_status not in ('', 'active',
        'paused') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_lab_partner_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_lab_partner_searches (
        user_id, keyword, subject, status)
    values (v_me, v_keyword, v_subject, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_lab_partner_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_lab_partner_searches_added');
  else
    update public.academics_saved_lab_partner_searches
    set keyword = v_keyword,
        subject = v_subject,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_lab_partner_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_lab_partner_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_lab_partner_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_lab_partner_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_lab_partner_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from
    public.academics_saved_lab_partner_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_lab_partner_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_lab_partner_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_lab_partner_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_lab_partner_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_lab_partner_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedLabPartnerSearchesNow',
      (select count(*)
        from public.academics_saved_lab_partner_searches),
    'academicsSavedLabPartnerSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_lab_partner_searches),
    'academicsSavedLabPartnerSearchesAdded',
      public.lifetime_stat(
        'academics_saved_lab_partner_searches_added'),
    'academicsSavedLabPartnerSearchesAddedToday',
      public.daily_stat(
        'academics_saved_lab_partner_searches_added'),
    'academicsSavedLabPartnerSearchesEdited',
      public.lifetime_stat(
        'academics_saved_lab_partner_searches_edited'),
    'academicsSavedLabPartnerSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_lab_partner_searches_deleted'),
    'academicsSavedLabPartnerSearchViews',
      public.lifetime_stat(
        'academics_saved_lab_partner_searches_views'),
    'academicsSavedLabPartnerSearchViewsToday',
      public.daily_stat(
        'academics_saved_lab_partner_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_lab_partner_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_lab_partner_search_stats()
  to authenticated;

create or replace function
  public
    .people_saved_emergency_search_relation_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_saved_emergency_searches_enabled()
    and public
      .people_saved_emergency_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_saved_emergency_searches_relation_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .people_saved_emergency_search_relation_filter_enabled()
  from public, anon, authenticated;

-- Saved emergency-contact searches read
-- gains the relation filter toggle state
-- (v710 SMALL); otherwise the v709 read
-- is unchanged. Phone numbers and notes
-- stay out of the payload.
create or replace function
  public.my_people_saved_emergency_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_emergency_searches_enabled();
  v_parent boolean := public
    .people_saved_emergency_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_emergency_searches_views');
    perform public.bump_daily_stat(
      'people_saved_emergency_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'relationFilterEnabled', public
      .people_saved_emergency_search_relation_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.relation,
          'status', s.primary_scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', c.name,
                  'relation', c.relation,
                  'isPrimary', c.is_primary)
                order by c.is_primary desc,
                  c.name, c.relation)
              from public.people_emergency_contacts c
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where c.user_id = v_me
                and (s.relation = ''
                  or c.relation = s.relation)
                and (s.primary_scope = ''
                  or (s.primary_scope = 'primary'
                    and c.is_primary)
                  or (s.primary_scope = 'other'
                    and not c.is_primary))
                and (lower(c.name)
                      like '%' || k.kw || '%'
                  or lower(c.relation) like
                      '%' || k.kw || '%'
                  or (c.is_primary
                    and 'primary' like
                      '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_emergency_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_emergency_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_emergency_searches(boolean)
  to authenticated;

create or replace function
  public.record_people_saved_emergency_search_relation_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_saved_emergency_search_relation_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_emergency_search_relation_filter_uses');
  perform public.bump_daily_stat(
    'people_saved_emergency_search_relation_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_saved_emergency_search_relation_filter()
  from public, anon;
grant execute on function
  public.record_people_saved_emergency_search_relation_filter()
  to authenticated;

-- Count-only stats; never any relation detail.
create or replace function
  public
    .admin_people_saved_emergency_search_relation_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedEmergencySearchRelationFilterUses',
      public.lifetime_stat(
        'people_saved_emergency_search_relation_filter_uses'),
    'peopleSavedEmergencySearchRelationFilterUsesToday',
      public.daily_stat(
        'people_saved_emergency_search_relation_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_people_saved_emergency_search_relation_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_people_saved_emergency_search_relation_filter_stats()
  to authenticated;

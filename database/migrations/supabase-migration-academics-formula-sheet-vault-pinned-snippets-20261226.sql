-- Academics formula sheet vault (v630 BIG) + Coding
-- pinned snippets (v630 SMALL).
-- Formula sheets: a signed-in person keeps their own
-- sheets only (title, subject, unit or topic, plain
-- formulas text, optional validated link), search
-- plus subject filter, edit or delete their own;
-- never public.
-- Pinned snippets: pin or unpin your own snippet so
-- pinned ones show first, composing with search and
-- language/topic filters; only counts are recorded,
-- never any snippet detail.
-- Lifetime counters only grow. Bounds mirror
-- ACADEMICS.formulaSheetVault and
-- CODING.snippetVault.pinned.

insert into public.site_settings (key, value) values
  ('academics_formula_sheet_vault_enabled', 'true'),
  ('coding_snippet_pinned_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_formula_sheet_vault_added', 0),
  ('academics_formula_sheet_vault_edited', 0),
  ('academics_formula_sheet_vault_deleted', 0),
  ('academics_formula_sheet_vault_views', 0),
  ('coding_snippet_pinned_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_formula_sheets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 120),
  subject text not null
    check (char_length(btrim(subject)) between 1 and 120),
  unit_topic text not null
    check (char_length(btrim(unit_topic)) between 1 and 160),
  formulas text not null
    check (char_length(btrim(formulas)) between 1 and 8000),
  link text not null default ''
    check (char_length(link) <= 500
      and (link = '' or link ~* '^https?://[^[:space:]]+$')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_formula_sheets_user_idx
  on public.academics_formula_sheets (user_id, created_at desc);

alter table public.academics_formula_sheets
  enable row level security;
revoke all on public.academics_formula_sheets
  from public, anon;
revoke all on public.academics_formula_sheets
  from authenticated;
grant select on public.academics_formula_sheets
  to authenticated;
drop policy if exists "Own formula sheets only"
  on public.academics_formula_sheets;
create policy "Own formula sheets only"
  on public.academics_formula_sheets
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'academics_formula_sheets') then
    alter publication supabase_realtime
      add table public.academics_formula_sheets;
  end if;
end $$;

alter table public.coding_snippets
  add column if not exists pinned boolean not null
  default false;

create or replace function
  public.academics_formula_sheet_vault_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_formula_sheet_vault_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_formula_sheet_vault_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_snippet_pinned_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_snippet_vault_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'coding_snippet_pinned_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_snippet_pinned_enabled()
  from public, anon, authenticated;

-- Own sheets always (so deleting works while off).
create or replace function
  public.my_academics_formula_sheets(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_formula_sheet_vault_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'academics_formula_sheet_vault_views');
    perform public.bump_daily_stat(
      'academics_formula_sheet_vault_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'sheets', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'title', s.title,
          'subject', s.subject,
          'unitTopic', s.unit_topic,
          'formulas', s.formulas,
          'link', s.link,
          'createdAt', s.created_at)
        order by s.created_at desc, s.title)
      from public.academics_formula_sheets s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_formula_sheets(boolean)
  from public, anon;
grant execute on function
  public.my_academics_formula_sheets(boolean)
  to authenticated;

-- Add or edit your own sheet.
create or replace function
  public.save_academics_formula_sheet(
    p_id uuid,
    p_title text,
    p_subject text,
    p_unit_topic text,
    p_formulas text,
    p_link text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_unit_topic text := btrim(coalesce(p_unit_topic, ''));
  v_formulas text := coalesce(p_formulas, '');
  v_link text := btrim(coalesce(p_link, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_formula_sheet_vault_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 120
      or char_length(v_subject) not between 1 and 120
      or char_length(v_unit_topic) not between 1 and 160
      or char_length(btrim(v_formulas)) not between 1 and 8000
      or char_length(v_formulas) > 8000
      or char_length(v_link) > 500
      or (v_link <> ''
        and v_link !~* '^https?://[^[:space:]]+$') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*) from public.academics_formula_sheets
        where user_id = v_me) >= 200 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_formula_sheets (
      user_id, title, subject, unit_topic, formulas, link)
    values (v_me, v_title, v_subject, v_unit_topic,
      v_formulas, v_link)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_formula_sheet_vault_added');
    perform public.bump_daily_stat(
      'academics_formula_sheet_vault_added');
  else
    update public.academics_formula_sheets
    set title = v_title,
        subject = v_subject,
        unit_topic = v_unit_topic,
        formulas = v_formulas,
        link = v_link,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own formula sheets only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_formula_sheet_vault_edited');
    perform public.bump_daily_stat(
      'academics_formula_sheet_vault_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_academics_formula_sheet(
  uuid, text, text, text, text, text)
  from public, anon;
grant execute on function public.save_academics_formula_sheet(
  uuid, text, text, text, text, text)
  to authenticated;

-- Deleting your own sheet works while off.
create or replace function
  public.delete_academics_formula_sheet(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_formula_sheets
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own formula sheets only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_formula_sheet_vault_deleted');
  perform public.bump_daily_stat(
    'academics_formula_sheet_vault_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_formula_sheet(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_formula_sheet(uuid)
  to authenticated;

-- Count-only stats; never any sheet detail.
create or replace function
  public.admin_academics_formula_sheet_vault_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'formulaSheetsNow', (select count(*)
      from public.academics_formula_sheets),
    'formulaSheetPeopleNow',
      (select count(distinct user_id)
        from public.academics_formula_sheets),
    'formulaSheetsWithLinkNow', (select count(*)
      from public.academics_formula_sheets
      where link <> ''),
    'formulaSheetsAdded', public.lifetime_stat(
      'academics_formula_sheet_vault_added'),
    'formulaSheetsAddedToday',
      public.daily_stat('academics_formula_sheet_vault_added'),
    'formulaSheetsEdited', public.lifetime_stat(
      'academics_formula_sheet_vault_edited'),
    'formulaSheetsDeleted', public.lifetime_stat(
      'academics_formula_sheet_vault_deleted'),
    'formulaSheetVaultViews', public.lifetime_stat(
      'academics_formula_sheet_vault_views'),
    'formulaSheetVaultViewsToday',
      public.daily_stat('academics_formula_sheet_vault_views'));
end;
$$;
revoke all on function
  public.admin_academics_formula_sheet_vault_stats()
  from public, anon;
grant execute on function
  public.admin_academics_formula_sheet_vault_stats()
  to authenticated;

-- Snippet read gains pinned + pinned toggle state
-- (v630 SMALL); otherwise the v629 read is unchanged.
create or replace function
  public.my_coding_snippets(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_snippet_vault_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'coding_snippet_vault_views');
    perform public.bump_daily_stat(
      'coding_snippet_vault_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'pinnedEnabled',
      public.coding_snippet_pinned_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'title', s.title,
          'language', s.language,
          'topic', s.topic,
          'code', s.code,
          'link', s.link,
          'pinned', s.pinned,
          'createdAt', s.created_at)
        order by s.created_at desc, s.title)
      from public.coding_snippets s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_snippets(boolean)
  from public, anon;
grant execute on function
  public.my_coding_snippets(boolean)
  to authenticated;

-- Pin or unpin your own snippet.
create or replace function
  public.set_coding_snippet_pinned(
    p_item_id uuid,
    p_pinned boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_snippet_pinned_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.coding_snippets
  set pinned = coalesce(p_pinned, false),
      updated_at = now()
  where id = p_item_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own snippets only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_snippet_pinned_uses');
  perform public.bump_daily_stat(
    'coding_snippet_pinned_uses');
  return jsonb_build_object('ok', true,
    'pinned', coalesce(p_pinned, false));
end;
$$;
revoke all on function
  public.set_coding_snippet_pinned(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_coding_snippet_pinned(uuid, boolean)
  to authenticated;

create or replace function
  public.admin_coding_snippet_pinned_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'snippetPinnedNow', (select count(*)
      from public.coding_snippets where pinned),
    'snippetPinnedUses', public.lifetime_stat(
      'coding_snippet_pinned_uses'),
    'snippetPinnedUsesToday',
      public.daily_stat('coding_snippet_pinned_uses'));
end;
$$;
revoke all on function
  public.admin_coding_snippet_pinned_stats()
  from public, anon;
grant execute on function
  public.admin_coding_snippet_pinned_stats()
  to authenticated;

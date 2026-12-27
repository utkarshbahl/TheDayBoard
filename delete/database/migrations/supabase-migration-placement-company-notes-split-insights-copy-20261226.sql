-- Placements company research notes (v484 BIG) + Split copy
-- spending insights (v484 SMALL). Notes are own-only: one
-- private note per company, edited in place; nobody else can
-- read them and no counts are public. Copy insights records
-- only a count of real copies, never categories or amounts.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('placements_company_notes_enabled', 'true'),
  ('split_insights_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('placement_notes_added', 0),
  ('placement_note_updates', 0),
  ('split_insights_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_company_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company text not null
    check (char_length(trim(company)) between 1 and 80),
  note text not null
    check (char_length(trim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists placement_company_notes_own_company_idx
  on public.placement_company_notes (user_id, lower(trim(company)));
alter table public.placement_company_notes
  enable row level security;
revoke all on public.placement_company_notes
  from public, anon, authenticated;

create or replace function public.placement_note_json(
  p_row public.placement_company_notes)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'company', p_row.company,
    'note', p_row.note,
    'createdAt', p_row.created_at,
    'updatedAt', p_row.updated_at);
$$;
revoke all on function
  public.placement_note_json(public.placement_company_notes)
  from public, anon, authenticated;

create or replace function public.my_placement_company_notes()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'placements_company_notes_enabled'
        and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.placement_note_json(c)
        order by c.company)
      from public.placement_company_notes c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_company_notes()
  from public, anon;
grant execute on function public.my_placement_company_notes()
  to authenticated;

create or replace function public.add_placement_company_note(
  p_company text, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_company text := trim(coalesce(p_company, ''));
  v_note text := trim(coalesce(p_note, ''));
  v_row public.placement_company_notes;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_company_notes_enabled'
               and value = 'false') then
    raise exception 'Company research notes are currently turned off';
  end if;
  if char_length(v_company) not between 1 and 80
     or char_length(v_note) not between 1 and 2000 then
    raise exception 'Enter a company and a note';
  end if;
  insert into public.placement_company_notes
    (user_id, company, note)
  values (v_me, v_company, v_note)
  returning * into v_row;
  perform public.bump_lifetime_stat('placement_notes_added');
  perform public.bump_daily_stat('placement_notes_added');
  return jsonb_build_object(
    'entry', public.placement_note_json(v_row));
end;
$$;
revoke all on function
  public.add_placement_company_note(text, text)
  from public, anon;
grant execute on function
  public.add_placement_company_note(text, text)
  to authenticated;

create or replace function
  public.update_placement_company_note(p_id uuid, p_note text)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_note text := trim(coalesce(p_note, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_company_notes_enabled'
               and value = 'false') then
    raise exception 'Company research notes are currently turned off';
  end if;
  if char_length(v_note) not between 1 and 2000 then
    raise exception 'Write a note first';
  end if;
  update public.placement_company_notes
     set note = v_note, updated_at = now()
   where id = p_id and user_id = v_me;
  if not found then
    raise exception 'That research note could not be found';
  end if;
  perform public.bump_lifetime_stat('placement_note_updates');
  perform public.bump_daily_stat('placement_note_updates');
end;
$$;
revoke all on function
  public.update_placement_company_note(uuid, text)
  from public, anon;
grant execute on function
  public.update_placement_company_note(uuid, text)
  to authenticated;

-- Deleting your own research notes always works, even if off.
create or replace function
  public.delete_placement_company_note(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.placement_company_notes
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function
  public.delete_placement_company_note(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_company_note(uuid)
  to authenticated;

create or replace function
  public.admin_placement_company_notes_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementNotePeopleNow', (select count(distinct user_id)
      from public.placement_company_notes),
    'placementNotesNow', (select count(*)
      from public.placement_company_notes),
    'placementNotesAdded',
      public.lifetime_stat('placement_notes_added'),
    'placementNotesAddedToday',
      public.daily_stat('placement_notes_added'),
    'placementNoteUpdates',
      public.lifetime_stat('placement_note_updates'));
end;
$$;
revoke all on function
  public.admin_placement_company_notes_stats()
  from public, anon;
grant execute on function
  public.admin_placement_company_notes_stats()
  to authenticated;

-- Copy insights: count only, never categories or amounts.
create or replace function public.record_split_insights_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_insights_copy_enabled',
                           'split_insights_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_insights_copies');
  perform public.bump_daily_stat('split_insights_copies');
end;
$$;
revoke all on function public.record_split_insights_copy()
  from public, anon;
grant execute on function public.record_split_insights_copy()
  to authenticated;

create or replace function
  public.admin_split_insights_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitInsightsCopies',
      public.lifetime_stat('split_insights_copies'),
    'splitInsightsCopiesToday',
      public.daily_stat('split_insights_copies'));
end;
$$;
revoke all on function
  public.admin_split_insights_copy_stats()
  from public, anon;
grant execute on function
  public.admin_split_insights_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

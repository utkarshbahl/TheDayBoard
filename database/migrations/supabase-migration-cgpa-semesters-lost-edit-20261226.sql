-- CGPA my semesters (v426 BIG) + Lost & Found edit own listing
-- (v426 SMALL). Semester SGPA/credits are private own-only rows;
-- Admin sees counts only, never anyone's grades, and no counts are
-- public. Listing edits are owner-only on approved listings and
-- keep them approved.

insert into public.site_settings (key, value) values
  ('cgpa_semesters_enabled', 'true'),
  ('lost_found_edit_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.cgpa_semesters (
  user_id uuid not null references auth.users(id) on delete cascade,
  semester integer not null check (semester between 1 and 12),
  sgpa numeric(4, 2) not null check (sgpa between 0 and 10),
  credits numeric(5, 2) not null check (credits > 0 and credits <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, semester)
);
alter table public.cgpa_semesters enable row level security;
revoke all on public.cgpa_semesters from public, anon, authenticated;

create table if not exists public.cgpa_semester_daily (
  day date primary key,
  saves bigint not null default 0 check (saves >= 0)
);
alter table public.cgpa_semester_daily enable row level security;
revoke all on public.cgpa_semester_daily from public, anon, authenticated;

create table if not exists public.lost_found_edit_daily (
  day date primary key,
  edits bigint not null default 0 check (edits >= 0)
);
alter table public.lost_found_edit_daily enable row level security;
revoke all on public.lost_found_edit_daily from public, anon, authenticated;

create or replace function public.my_cgpa_semesters()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'cgpa_semesters_enabled' and value = 'false'),
    'semesters', coalesce((select jsonb_agg(jsonb_build_object(
        'semester', c.semester, 'sgpa', c.sgpa, 'credits', c.credits)
        order by c.semester)
      from public.cgpa_semesters c
      where c.user_id = v_me), '[]'::jsonb));
end;
$$;
revoke all on function public.my_cgpa_semesters() from public, anon;
grant execute on function public.my_cgpa_semesters() to authenticated;

create or replace function public.save_cgpa_semester(
  p_semester integer, p_sgpa numeric, p_credits numeric)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.cgpa_semesters;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'cgpa_semesters_enabled' and value = 'false') then
    raise exception 'My semesters is currently turned off';
  end if;
  if p_semester is null or p_semester not between 1 and 12
     or p_sgpa is null or p_sgpa not between 0 and 10
     or p_credits is null or p_credits <= 0 or p_credits > 60 then
    raise exception 'Check the semester and try again';
  end if;
  insert into public.cgpa_semesters (user_id, semester, sgpa, credits)
  values (v_me, p_semester, round(p_sgpa, 2), round(p_credits, 2))
  on conflict (user_id, semester) do update
    set sgpa = excluded.sgpa, credits = excluded.credits,
        updated_at = now()
  returning * into v_row;
  insert into public.cgpa_semester_daily (day, saves)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set saves = public.cgpa_semester_daily.saves + 1;
  perform public.bump_lifetime_stat('cgpa_semesters_saved');
  return jsonb_build_object('semester', jsonb_build_object(
    'semester', v_row.semester, 'sgpa', v_row.sgpa,
    'credits', v_row.credits));
end;
$$;
revoke all on function public.save_cgpa_semester(integer, numeric, numeric)
  from public, anon;
grant execute on function public.save_cgpa_semester(integer, numeric, numeric)
  to authenticated;

create or replace function public.delete_cgpa_semester(p_semester integer)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.cgpa_semesters
   where user_id = v_me and semester = p_semester;
end;
$$;
revoke all on function public.delete_cgpa_semester(integer) from public, anon;
grant execute on function public.delete_cgpa_semester(integer) to authenticated;

create or replace function public.admin_cgpa_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'cgpaPeopleNow', (select count(distinct user_id)
      from public.cgpa_semesters),
    'cgpaSemestersNow', (select count(*) from public.cgpa_semesters),
    'cgpaSemestersSaved', public.lifetime_stat('cgpa_semesters_saved'),
    'cgpaSemestersSavedToday', coalesce((select saves
      from public.cgpa_semester_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_cgpa_stats() from public, anon;
grant execute on function public.admin_cgpa_stats() to authenticated;

create or replace function public.edit_lost_found_item(
  p_id uuid, p_item_type text, p_title text,
  p_description text, p_contact text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_description text := trim(coalesce(p_description, ''));
  v_contact text := trim(coalesce(p_contact, ''));
  v_row public.lost_found_items;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_edit_enabled' and value = 'false') then
    raise exception 'Editing listings is currently turned off';
  end if;
  if p_item_type not in ('lost', 'found')
     or char_length(v_title) not between 1 and 90
     or char_length(v_description) not between 1 and 1200
     or char_length(v_contact) not between 1 and 120 then
    raise exception 'Check the listing and try again';
  end if;
  update public.lost_found_items
     set item_type = p_item_type, title = v_title,
         description = v_description, contact = v_contact
   where id = p_id and owner_id = v_me and status = 'approved'
  returning * into v_row;
  if v_row.id is null then
    raise exception 'That listing cannot be edited';
  end if;
  insert into public.lost_found_edit_daily (day, edits)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set edits = public.lost_found_edit_daily.edits + 1;
  perform public.bump_lifetime_stat('lost_found_listing_edits');
  return jsonb_build_object('item', jsonb_build_object(
    'id', v_row.id, 'item_type', v_row.item_type,
    'title', v_row.title, 'description', v_row.description,
    'contact', v_row.contact));
end;
$$;
revoke all on function public.edit_lost_found_item(uuid, text, text, text, text)
  from public, anon;
grant execute on function public.edit_lost_found_item(uuid, text, text, text, text)
  to authenticated;

create or replace function public.admin_lost_found_edit_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundEditsTotal',
      public.lifetime_stat('lost_found_listing_edits'),
    'lostFoundEditsToday', coalesce((select edits
      from public.lost_found_edit_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_lost_found_edit_stats() from public, anon;
grant execute on function public.admin_lost_found_edit_stats() to authenticated;

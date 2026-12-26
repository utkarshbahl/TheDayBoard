-- Academics notes vault (v463 BIG) + People profile copy
-- username (v463 SMALL). Note rows are own-only: each person
-- keeps their own notes per subject; nobody else can read them
-- and no counts are public. Copy username records only a count
-- of copies, never whose username. Lifetime counters only ever
-- grow; no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('academics_notes_enabled', 'true'),
  ('people_copy_username_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('academics_notes_added', 0),
  ('academics_notes_edited', 0),
  ('academics_notes_searches', 0),
  ('people_username_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  title text not null
    check (char_length(trim(title)) between 1 and 120),
  body text not null
    check (char_length(trim(body)) between 1 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_notes_own_idx
  on public.academics_notes (user_id, subject, title);
alter table public.academics_notes enable row level security;
revoke all on public.academics_notes
  from public, anon, authenticated;

create or replace function public.note_json(
  p_row public.academics_notes)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'subject', p_row.subject,
    'title', p_row.title, 'body', p_row.body,
    'createdAt', p_row.created_at,
    'updatedAt', p_row.updated_at);
$$;
revoke all on function public.note_json(public.academics_notes)
  from public, anon, authenticated;

create or replace function public.my_notes()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'academics_notes_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.note_json(c)
        order by c.subject, c.title)
      from public.academics_notes c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_notes() from public, anon;
grant execute on function public.my_notes() to authenticated;

create or replace function public.add_note(
  p_subject text, p_title text, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_body text := trim(coalesce(p_body, ''));
  v_row public.academics_notes;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'academics_notes_enabled'
               and value = 'false') then
    raise exception 'Notes vault is currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_title) not between 1 and 120
     or char_length(v_body) not between 1 and 5000 then
    raise exception 'Enter a subject, title and note';
  end if;
  insert into public.academics_notes
    (user_id, subject, title, body)
  values (v_me, v_subject, v_title, v_body)
  returning * into v_row;
  perform public.bump_lifetime_stat('academics_notes_added');
  perform public.bump_daily_stat('academics_notes_added');
  return jsonb_build_object('entry', public.note_json(v_row));
end;
$$;
revoke all on function public.add_note(text, text, text)
  from public, anon;
grant execute on function public.add_note(text, text, text)
  to authenticated;

create or replace function public.update_note(
  p_id uuid, p_subject text, p_title text, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_body text := trim(coalesce(p_body, ''));
  v_row public.academics_notes;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'academics_notes_enabled'
               and value = 'false') then
    raise exception 'Notes vault is currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_title) not between 1 and 120
     or char_length(v_body) not between 1 and 5000 then
    raise exception 'Enter a subject, title and note';
  end if;
  update public.academics_notes
     set subject = v_subject, title = v_title, body = v_body,
         updated_at = now()
   where id = p_id and user_id = v_me
  returning * into v_row;
  if v_row.id is null then
    raise exception 'That note could not be found';
  end if;
  perform public.bump_lifetime_stat('academics_notes_edited');
  perform public.bump_daily_stat('academics_notes_edited');
  return jsonb_build_object('entry', public.note_json(v_row));
end;
$$;
revoke all on function
  public.update_note(uuid, text, text, text) from public, anon;
grant execute on function
  public.update_note(uuid, text, text, text) to authenticated;

-- Deleting your own notes always works, even if off.
create or replace function public.delete_note(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.academics_notes
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_note(uuid)
  from public, anon;
grant execute on function public.delete_note(uuid)
  to authenticated;

-- Settled notes search: count only, never the text searched.
create or replace function public.record_notes_search()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'academics_notes_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('academics_notes_searches');
  perform public.bump_daily_stat('academics_notes_searches');
end;
$$;
revoke all on function public.record_notes_search()
  from public, anon;
grant execute on function public.record_notes_search()
  to authenticated;

create or replace function public.admin_notes_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'notesPeopleNow', (select count(distinct user_id)
      from public.academics_notes),
    'notesNow', (select count(*) from public.academics_notes),
    'notesSubjectsNow',
      (select count(distinct (user_id, lower(trim(subject))))
       from public.academics_notes),
    'notesAdded',
      public.lifetime_stat('academics_notes_added'),
    'notesAddedToday',
      public.daily_stat('academics_notes_added'),
    'notesEdited',
      public.lifetime_stat('academics_notes_edited'),
    'notesEditedToday',
      public.daily_stat('academics_notes_edited'),
    'notesSearches',
      public.lifetime_stat('academics_notes_searches'),
    'notesSearchesToday',
      public.daily_stat('academics_notes_searches'));
end;
$$;
revoke all on function public.admin_notes_stats()
  from public, anon;
grant execute on function public.admin_notes_stats()
  to authenticated;

-- Copy username: count only, never whose username.
create or replace function public.record_people_copy_username()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'people_copy_username_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('people_username_copies');
  perform public.bump_daily_stat('people_username_copies');
end;
$$;
revoke all on function public.record_people_copy_username()
  from public, anon;
grant execute on function public.record_people_copy_username()
  to authenticated;

create or replace function public.admin_people_copy_username_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleUsernameCopies',
      public.lifetime_stat('people_username_copies'),
    'peopleUsernameCopiesToday',
      public.daily_stat('people_username_copies'));
end;
$$;
revoke all on function
  public.admin_people_copy_username_stats() from public, anon;
grant execute on function
  public.admin_people_copy_username_stats() to authenticated;

notify pgrst, 'reload schema';

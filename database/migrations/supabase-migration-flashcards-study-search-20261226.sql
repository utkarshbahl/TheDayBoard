-- Flashcards study mode (v444 BIG) + Flashcards subject search
-- (v444 SMALL). Study mode shuffles your own cards one at a time;
-- marking Known / Don't know yet is saved on your own card only
-- and nobody else can see it. Subject search filters your own
-- cards on the device; only a count of settled searches is
-- recorded, never the text. Lifetime counters only ever grow;
-- no ratings/polls/public counts/shares/reminders.

insert into public.site_settings (key, value) values
  ('flashcards_study_enabled', 'true'),
  ('flashcards_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('flashcards_study_marks', 0),
  ('flashcards_study_known', 0),
  ('flashcards_study_unknown', 0),
  ('flashcards_subject_searches', 0)
on conflict (stat_key) do nothing;

alter table public.revision_flashcards
  add column if not exists study_known boolean,
  add column if not exists studied_at timestamptz;

create or replace function public.my_flashcards()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_enabled' and value = 'false'),
    'studyEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_study_enabled' and value = 'false'),
    'searchEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_search_enabled' and value = 'false'),
    'cards', coalesce((
      select jsonb_agg(card order by created_at desc)
      from (
        select created_at, jsonb_build_object(
          'id', id, 'subject', subject,
          'front', front, 'back', back,
          'known', study_known) as card
        from public.revision_flashcards where user_id = v_me) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_flashcards() from public, anon;
grant execute on function public.my_flashcards() to authenticated;

-- Marking is own-card only and needs flashcards + study mode on.
create or replace function public.mark_flashcard_study(
  p_id uuid, p_known boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_known boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_known is null then
    raise exception 'Choose Known or Don''t know yet';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('flashcards_enabled',
                           'flashcards_study_enabled')
               and value = 'false') then
    raise exception 'Flashcard study mode is currently turned off';
  end if;
  update public.revision_flashcards
     set study_known = p_known, studied_at = now()
   where id = p_id and user_id = v_me
   returning study_known into v_known;
  if not found then raise exception 'Card not found'; end if;
  perform public.bump_lifetime_stat('flashcards_study_marks');
  perform public.bump_daily_stat('flashcards_study_marks');
  perform public.bump_lifetime_stat(
    case when p_known then 'flashcards_study_known'
         else 'flashcards_study_unknown' end);
  return jsonb_build_object('known', v_known);
end;
$$;
revoke all on function public.mark_flashcard_study(uuid, boolean)
  from public, anon;
grant execute on function public.mark_flashcard_study(uuid, boolean)
  to authenticated;

create or replace function public.admin_flashcards_study_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'flashcardsStudyMarks',
      public.lifetime_stat('flashcards_study_marks'),
    'flashcardsStudyMarksToday',
      public.daily_stat('flashcards_study_marks'),
    'flashcardsStudyKnown',
      public.lifetime_stat('flashcards_study_known'),
    'flashcardsStudyUnknown',
      public.lifetime_stat('flashcards_study_unknown'),
    'flashcardsKnownNow', (select count(*)
      from public.revision_flashcards where study_known is true),
    'flashcardsUnknownNow', (select count(*)
      from public.revision_flashcards where study_known is false));
end;
$$;
revoke all on function public.admin_flashcards_study_stats()
  from public, anon;
grant execute on function public.admin_flashcards_study_stats()
  to authenticated;

-- Count-only: the search text never leaves the device.
create or replace function public.record_flashcards_search()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('flashcards_enabled',
                           'flashcards_search_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('flashcards_subject_searches');
  perform public.bump_daily_stat('flashcards_subject_searches');
end;
$$;
revoke all on function public.record_flashcards_search()
  from public, anon;
grant execute on function public.record_flashcards_search()
  to authenticated;

create or replace function public.admin_flashcards_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'flashcardsSubjectSearches',
      public.lifetime_stat('flashcards_subject_searches'),
    'flashcardsSubjectSearchesToday',
      public.daily_stat('flashcards_subject_searches'));
end;
$$;
revoke all on function public.admin_flashcards_search_stats()
  from public, anon;
grant execute on function public.admin_flashcards_search_stats()
  to authenticated;

notify pgrst, 'reload schema';

-- Flashcards spaced repetition (v503 BIG) + People copy taste
-- match (v503 SMALL). Your own cards return in a private due
-- queue, oldest due first; Known stretches the gap by level
-- (2/4/7/14/30/60 days), Don't know yet resets the level and
-- brings the card back tomorrow. Own-only, no reminders, no
-- public counts. Match copies are clipboard-only on the
-- device; only a count of real copies is recorded, never
-- usernames, songs or artists. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('flashcards_spaced_enabled', 'true'),
  ('people_taste_match_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('flashcards_spaced_reviews', 0),
  ('flashcards_spaced_known', 0),
  ('flashcards_spaced_unknown', 0),
  ('people_taste_match_copies', 0)
on conflict (stat_key) do nothing;

alter table public.revision_flashcards
  add column if not exists review_level integer not null default 0,
  add column if not exists due_at timestamptz not null default now();

-- Same own cards as before, plus the spaced flag and each
-- card's own due time and level.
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
    'exportEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_export_enabled' and value = 'false'),
    'spacedEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_spaced_enabled' and value = 'false'),
    'cards', coalesce((
      select jsonb_agg(card order by created_at desc)
      from (
        select created_at, jsonb_build_object(
          'id', id, 'subject', subject,
          'front', front, 'back', back,
          'known', study_known,
          'level', review_level, 'dueAt', due_at) as card
        from public.revision_flashcards where user_id = v_me) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_flashcards() from public, anon;
grant execute on function public.my_flashcards() to authenticated;

-- Reviewing is own-card only and needs flashcards + spaced on.
create or replace function public.review_flashcard(
  p_id uuid, p_known boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_level integer;
  v_days integer;
  v_due timestamptz;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_known is null then
    raise exception 'Choose Known or Don''t know yet';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('flashcards_enabled',
                           'flashcards_spaced_enabled')
               and value = 'false') then
    raise exception 'Spaced repetition is currently turned off';
  end if;
  select review_level into v_level
    from public.revision_flashcards
   where id = p_id and user_id = v_me
   for update;
  if not found then raise exception 'Card not found'; end if;
  if p_known then
    v_level := least(coalesce(v_level, 0) + 1, 6);
    v_days := (array[2, 4, 7, 14, 30, 60])[v_level];
  else
    v_level := 0;
    v_days := 1;
  end if;
  v_due := now() + make_interval(days => v_days);
  update public.revision_flashcards
     set study_known = p_known, studied_at = now(),
         review_level = v_level, due_at = v_due
   where id = p_id and user_id = v_me;
  perform public.bump_lifetime_stat('flashcards_spaced_reviews');
  perform public.bump_daily_stat('flashcards_spaced_reviews');
  perform public.bump_lifetime_stat(
    case when p_known then 'flashcards_spaced_known'
         else 'flashcards_spaced_unknown' end);
  return jsonb_build_object('known', p_known, 'level', v_level,
    'dueAt', v_due, 'intervalDays', v_days);
end;
$$;
revoke all on function public.review_flashcard(uuid, boolean)
  from public, anon;
grant execute on function public.review_flashcard(uuid, boolean)
  to authenticated;

create or replace function public.admin_flashcards_spaced_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'flashcardsSpacedReviews',
      public.lifetime_stat('flashcards_spaced_reviews'),
    'flashcardsSpacedReviewsToday',
      public.daily_stat('flashcards_spaced_reviews'),
    'flashcardsSpacedKnown',
      public.lifetime_stat('flashcards_spaced_known'),
    'flashcardsSpacedUnknown',
      public.lifetime_stat('flashcards_spaced_unknown'),
    'flashcardsDueNow', (select count(*)
      from public.revision_flashcards where due_at <= now()),
    'flashcardsScheduledNow', (select count(*)
      from public.revision_flashcards where due_at > now()));
end;
$$;
revoke all on function public.admin_flashcards_spaced_stats()
  from public, anon;
grant execute on function public.admin_flashcards_spaced_stats()
  to authenticated;

-- Count-only: match text never leaves the device.
create or replace function public.record_people_taste_match_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('people_taste_match_copy_enabled',
                           'people_taste_match_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('people_taste_match_copies');
  perform public.bump_daily_stat('people_taste_match_copies');
end;
$$;
revoke all on function public.record_people_taste_match_copy()
  from public, anon;
grant execute on function public.record_people_taste_match_copy()
  to authenticated;

create or replace function public.admin_people_taste_match_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleTasteMatchCopies',
      public.lifetime_stat('people_taste_match_copies'),
    'peopleTasteMatchCopiesToday',
      public.daily_stat('people_taste_match_copies'));
end;
$$;
revoke all on function public.admin_people_taste_match_copy_stats()
  from public, anon;
grant execute on function public.admin_people_taste_match_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

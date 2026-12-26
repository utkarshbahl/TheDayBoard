-- Lost & Found personal claim tracker (v504 BIG) + Academics
-- copy due flashcards (v504 SMALL). The tracker is worked out
-- on the device from claim rows the person is already a party
-- to; only a count of tracker views (and views with claims)
-- is recorded, never titles or people, and no reminders are
-- sent. Due-card copies are clipboard-only on the device;
-- only a count of real copies is recorded, never subjects or
-- card text. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('lost_found_claim_tracker_enabled', 'true'),
  ('flashcards_spaced_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('lost_found_claim_tracker_views', 0),
  ('lost_found_claim_tracker_views_with_claims', 0),
  ('flashcards_due_copies', 0)
on conflict (stat_key) do nothing;

-- Count-only: tracker contents never leave the device.
create or replace function public.record_lost_found_claim_tracker_view(
  p_has_claims boolean)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('lost_found_claim_tracker_enabled',
                           'lost_found_claims_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('lost_found_claim_tracker_views');
  perform public.bump_daily_stat('lost_found_claim_tracker_views');
  if coalesce(p_has_claims, false) then
    perform public.bump_lifetime_stat(
      'lost_found_claim_tracker_views_with_claims');
  end if;
end;
$$;
revoke all on function public.record_lost_found_claim_tracker_view(boolean)
  from public, anon;
grant execute on function public.record_lost_found_claim_tracker_view(boolean)
  to authenticated;

create or replace function public.admin_lost_found_claim_tracker_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundClaimTrackerViews',
      public.lifetime_stat('lost_found_claim_tracker_views'),
    'lostFoundClaimTrackerViewsToday',
      public.daily_stat('lost_found_claim_tracker_views'),
    'lostFoundClaimTrackerViewsWithClaims',
      public.lifetime_stat('lost_found_claim_tracker_views_with_claims'));
end;
$$;
revoke all on function public.admin_lost_found_claim_tracker_stats()
  from public, anon;
grant execute on function public.admin_lost_found_claim_tracker_stats()
  to authenticated;

-- Same own cards as before, plus the due-copy flag.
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
    'spacedCopyEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_spaced_copy_enabled' and value = 'false'),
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

-- Count-only: due-card text never leaves the device.
create or replace function public.record_flashcards_due_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('flashcards_spaced_copy_enabled',
                           'flashcards_spaced_enabled',
                           'flashcards_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('flashcards_due_copies');
  perform public.bump_daily_stat('flashcards_due_copies');
end;
$$;
revoke all on function public.record_flashcards_due_copy()
  from public, anon;
grant execute on function public.record_flashcards_due_copy()
  to authenticated;

create or replace function public.admin_flashcards_due_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'flashcardsDueCopies',
      public.lifetime_stat('flashcards_due_copies'),
    'flashcardsDueCopiesToday',
      public.daily_stat('flashcards_due_copies'));
end;
$$;
revoke all on function public.admin_flashcards_due_copy_stats()
  from public, anon;
grant execute on function public.admin_flashcards_due_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

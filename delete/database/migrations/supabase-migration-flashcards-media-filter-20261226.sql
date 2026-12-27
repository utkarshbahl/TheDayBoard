-- Academics revision flashcards (v443 BIG) + Media gallery filter
-- (v443 SMALL). Flashcards are own-only: each person keeps their
-- own subject/question/answer cards; nobody else can read them
-- and no counts are public. Filtering a chat's media gallery to
-- photos or files happens on the device; only how often each
-- filter is picked is counted, never file names. Lifetime
-- counters only ever grow; no shares/reminders.

insert into public.site_settings (key, value) values
  ('flashcards_enabled', 'true'),
  ('private_message_media_gallery_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('flashcards_cards_added', 0),
  ('message_media_gallery_filter_all', 0),
  ('message_media_gallery_filter_photos', 0),
  ('message_media_gallery_filter_files', 0)
on conflict (stat_key) do nothing;

create table if not exists public.revision_flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  front text not null
    check (char_length(trim(front)) between 1 and 300),
  back text not null
    check (char_length(trim(back)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists revision_flashcards_own_idx
  on public.revision_flashcards (user_id, created_at desc);
alter table public.revision_flashcards enable row level security;
revoke all on public.revision_flashcards from public, anon, authenticated;

create or replace function public.my_flashcards()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_enabled' and value = 'false'),
    'cards', coalesce((
      select jsonb_agg(card order by created_at desc)
      from (
        select created_at, jsonb_build_object(
          'id', id, 'subject', subject,
          'front', front, 'back', back) as card
        from public.revision_flashcards where user_id = v_me) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_flashcards() from public, anon;
grant execute on function public.my_flashcards() to authenticated;

create or replace function public.add_flashcard(
  p_subject text, p_front text, p_back text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_front text := trim(coalesce(p_front, ''));
  v_back text := trim(coalesce(p_back, ''));
  v_row public.revision_flashcards;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'flashcards_enabled' and value = 'false') then
    raise exception 'Flashcards are currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_front) not between 1 and 300
     or char_length(v_back) not between 1 and 1000 then
    raise exception 'Enter a subject, question and answer';
  end if;
  insert into public.revision_flashcards (user_id, subject, front, back)
  values (v_me, v_subject, v_front, v_back)
  returning * into v_row;
  perform public.bump_lifetime_stat('flashcards_cards_added');
  perform public.bump_daily_stat('flashcards_cards_added');
  return jsonb_build_object('card', jsonb_build_object(
    'id', v_row.id, 'subject', v_row.subject,
    'front', v_row.front, 'back', v_row.back));
end;
$$;
revoke all on function public.add_flashcard(text, text, text)
  from public, anon;
grant execute on function public.add_flashcard(text, text, text)
  to authenticated;

-- Deleting your own card always works, even if flashcards are off.
create or replace function public.delete_flashcard(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.revision_flashcards
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_flashcard(uuid) from public, anon;
grant execute on function public.delete_flashcard(uuid) to authenticated;

create or replace function public.admin_flashcards_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'flashcardsPeopleNow', (select count(distinct user_id)
      from public.revision_flashcards),
    'flashcardsCardsNow', (select count(*)
      from public.revision_flashcards),
    'flashcardsCardsAdded',
      public.lifetime_stat('flashcards_cards_added'),
    'flashcardsCardsToday',
      public.daily_stat('flashcards_cards_added'));
end;
$$;
revoke all on function public.admin_flashcards_stats() from public, anon;
grant execute on function public.admin_flashcards_stats() to authenticated;

create or replace function public.record_media_gallery_filter(
  p_filter text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if p_filter not in ('all', 'photos', 'files') then return; end if;
  if exists (select 1 from public.site_settings
             where key in (
               'private_message_media_gallery_filter_enabled',
               'private_message_media_gallery_enabled',
               'private_messages_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat(
    'message_media_gallery_filter_' || p_filter);
end;
$$;
revoke all on function public.record_media_gallery_filter(text)
  from public, anon;
grant execute on function public.record_media_gallery_filter(text)
  to authenticated;

create or replace function public.admin_media_gallery_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'mediaGalleryFilterAll',
      public.lifetime_stat('message_media_gallery_filter_all'),
    'mediaGalleryFilterPhotos',
      public.lifetime_stat('message_media_gallery_filter_photos'),
    'mediaGalleryFilterFiles',
      public.lifetime_stat('message_media_gallery_filter_files'));
end;
$$;
revoke all on function public.admin_media_gallery_filter_stats()
  from public, anon;
grant execute on function public.admin_media_gallery_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';

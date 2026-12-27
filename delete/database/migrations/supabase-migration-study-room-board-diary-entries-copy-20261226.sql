-- Academics study room board (v542 BIG) + Split copy
-- diary entries (v542 SMALL). Each group study room
-- gets a member-only board: members post a study
-- question under a subject, answer each other, pin a
-- topic or question to the top, filter by subject on
-- the device, and mark a question resolved. RLS
-- member-only select (realtime respects it) and
-- security-definer RPCs for every write; authors as
-- @username; Admin counts only, never subjects,
-- questions or answers. Copy diary entries returns
-- the caller's own entries for one month for a
-- clipboard-only copy on the device; only counts of
-- copies and entries are recorded, never amounts,
-- categories or notes. Lifetime counters only grow;
-- no public counts.

insert into public.site_settings (key, value) values
  ('study_rooms_board_enabled', 'true'),
  ('split_money_diary_entries_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('study_room_board_questions', 0),
  ('study_room_board_answers', 0),
  ('study_room_board_pins', 0),
  ('study_room_board_resolved', 0),
  ('split_money_diary_entries_copies', 0),
  ('split_money_diary_entries_copy_entries', 0)
on conflict (stat_key) do nothing;

create table if not exists public.study_room_board_posts (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.study_rooms (id)
    on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  subject text not null check (char_length(subject) between 1 and 80),
  body text not null check (char_length(body) between 1 and 500),
  pinned boolean not null default false,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists study_room_board_posts_room_idx
  on public.study_room_board_posts (room_id, created_at desc);
create table if not exists public.study_room_board_answers (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null
    references public.study_room_board_posts (id)
    on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists study_room_board_answers_post_idx
  on public.study_room_board_answers (post_id, created_at);
alter table public.study_room_board_posts
  enable row level security;
alter table public.study_room_board_answers
  enable row level security;

drop policy if exists study_room_board_posts_member_select
  on public.study_room_board_posts;
create policy study_room_board_posts_member_select
  on public.study_room_board_posts
  for select to authenticated
  using (public.is_study_room_member(room_id));
drop policy if exists study_room_board_answers_member_select
  on public.study_room_board_answers;
create policy study_room_board_answers_member_select
  on public.study_room_board_answers
  for select to authenticated
  using (exists (select 1
    from public.study_room_board_posts p
    where p.id = post_id
      and public.is_study_room_member(p.room_id)));
-- No insert/update/delete policies: writes via RPCs only.

do $$
begin
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'study_room_board_posts') then
    alter publication supabase_realtime
      add table public.study_room_board_posts;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'study_room_board_answers') then
    alter publication supabase_realtime
      add table public.study_room_board_answers;
  end if;
end $$;

create or replace function public.study_room_board_enabled()
returns boolean language sql security definer stable
set search_path = '' as $$
  select public.study_rooms_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'study_rooms_board_enabled'
        and value = 'false');
$$;
revoke all on function public.study_room_board_enabled()
  from public, anon;
grant execute on function public.study_room_board_enabled()
  to authenticated;

-- My open rooms with members, topics and (when the
-- board is on) board questions with their answers,
-- pinned first, open before resolved, newest first.
create or replace function public.my_study_rooms()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_board boolean := public.study_room_board_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.study_rooms_enabled(),
    'boardEnabled', v_board,
    'rooms', coalesce((
      select jsonb_agg(room order by room_created)
      from (
        select r.created_at as room_created,
          jsonb_build_object(
            'id', r.id, 'code', r.code, 'title', r.title,
            'isHost', r.host_id = v_me,
            'members', coalesce((
              select jsonb_agg('@' || coalesce(p.username, 'student')
                order by m.joined_at)
              from public.study_room_members m
              left join public.user_profiles p on p.id = m.user_id
              where m.room_id = r.id), '[]'::jsonb),
            'topics', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', t.id, 'title', t.title, 'done', t.done)
                order by t.created_at)
              from public.study_room_topics t
              where t.room_id = r.id), '[]'::jsonb),
            'board', case when not v_board then '[]'::jsonb
              else coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', bp.id, 'subject', bp.subject,
                'body', bp.body, 'pinned', bp.pinned,
                'resolved', bp.resolved,
                'createdAt', bp.created_at,
                'author', '@' || coalesce(ap.username, 'student'),
                'isMine', bp.author_id = v_me,
                'answers', coalesce((
                  select jsonb_agg(jsonb_build_object(
                    'id', ba.id, 'body', ba.body,
                    'author',
                      '@' || coalesce(aa.username, 'student'),
                    'isMine', ba.author_id = v_me)
                    order by ba.created_at)
                  from public.study_room_board_answers ba
                  left join public.user_profiles aa
                    on aa.id = ba.author_id
                  where ba.post_id = bp.id), '[]'::jsonb))
                order by bp.pinned desc, bp.resolved asc,
                  bp.created_at desc)
              from public.study_room_board_posts bp
              left join public.user_profiles ap
                on ap.id = bp.author_id
              where bp.room_id = r.id), '[]'::jsonb) end) as room
        from public.study_rooms r
        join public.study_room_members mine
          on mine.room_id = r.id and mine.user_id = v_me
        where r.ended_at is null
      ) rooms), '[]'::jsonb));
end;
$$;
revoke all on function public.my_study_rooms() from public, anon;
grant execute on function public.my_study_rooms() to authenticated;

create or replace function public.post_study_room_board(
  p_room uuid, p_subject text, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := btrim(coalesce(p_subject, ''));
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_room_board_enabled()
     or v_subject = '' or char_length(v_subject) > 80
     or v_body = '' or char_length(v_body) > 500
     or not exists (select 1 from public.study_room_members m
       join public.study_rooms r on r.id = m.room_id
       where m.room_id = p_room and m.user_id = v_me
         and r.ended_at is null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.study_room_board_posts
    (room_id, author_id, subject, body)
  values (p_room, v_me, v_subject, v_body);
  perform public.bump_lifetime_stat('study_room_board_questions');
  perform public.bump_daily_stat('study_room_board_questions');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.post_study_room_board(uuid, text, text)
  from public, anon;
grant execute on function public.post_study_room_board(uuid, text, text)
  to authenticated;

create or replace function public.answer_study_room_board(
  p_post uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_room_board_enabled()
     or v_body = '' or char_length(v_body) > 500
     or not exists (select 1
       from public.study_room_board_posts bp
       join public.study_room_members m on m.room_id = bp.room_id
       join public.study_rooms r on r.id = bp.room_id
       where bp.id = p_post and m.user_id = v_me
         and r.ended_at is null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.study_room_board_answers
    (post_id, author_id, body)
  values (p_post, v_me, v_body);
  perform public.bump_lifetime_stat('study_room_board_answers');
  perform public.bump_daily_stat('study_room_board_answers');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.answer_study_room_board(uuid, text)
  from public, anon;
grant execute on function public.answer_study_room_board(uuid, text)
  to authenticated;

create or replace function public.toggle_study_room_board_pin(
  p_post uuid, p_pinned boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_old boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_room_board_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select bp.pinned into v_old
  from public.study_room_board_posts bp
  join public.study_room_members m on m.room_id = bp.room_id
  join public.study_rooms r on r.id = bp.room_id
  where bp.id = p_post and m.user_id = v_me
    and r.ended_at is null;
  if not found then return jsonb_build_object('ok', false); end if;
  update public.study_room_board_posts
    set pinned = coalesce(p_pinned, false) where id = p_post;
  if coalesce(p_pinned, false) and not v_old then
    perform public.bump_lifetime_stat('study_room_board_pins');
    perform public.bump_daily_stat('study_room_board_pins');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.toggle_study_room_board_pin(uuid, boolean)
  from public, anon;
grant execute on function
  public.toggle_study_room_board_pin(uuid, boolean)
  to authenticated;

create or replace function public.toggle_study_room_board_resolved(
  p_post uuid, p_resolved boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_old boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_room_board_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select bp.resolved into v_old
  from public.study_room_board_posts bp
  join public.study_room_members m on m.room_id = bp.room_id
  join public.study_rooms r on r.id = bp.room_id
  where bp.id = p_post and m.user_id = v_me
    and r.ended_at is null;
  if not found then return jsonb_build_object('ok', false); end if;
  update public.study_room_board_posts
    set resolved = coalesce(p_resolved, false) where id = p_post;
  if coalesce(p_resolved, false) and not v_old then
    perform public.bump_lifetime_stat('study_room_board_resolved');
    perform public.bump_daily_stat('study_room_board_resolved');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.toggle_study_room_board_resolved(uuid, boolean)
  from public, anon;
grant execute on function
  public.toggle_study_room_board_resolved(uuid, boolean)
  to authenticated;

-- Deleting your own question (host may delete any in
-- the room) works even when the board is off.
create or replace function public.delete_study_room_board_post(
  p_post uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.study_room_board_posts bp
  using public.study_rooms r
  where bp.id = p_post and r.id = bp.room_id
    and (bp.author_id = v_me or r.host_id = v_me);
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.delete_study_room_board_post(uuid)
  from public, anon;
grant execute on function public.delete_study_room_board_post(uuid)
  to authenticated;

create or replace function public.delete_study_room_board_answer(
  p_answer uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.study_room_board_answers ba
  using public.study_room_board_posts bp,
    public.study_rooms r
  where ba.id = p_answer and bp.id = ba.post_id
    and r.id = bp.room_id
    and (ba.author_id = v_me or r.host_id = v_me);
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.delete_study_room_board_answer(uuid)
  from public, anon;
grant execute on function public.delete_study_room_board_answer(uuid)
  to authenticated;

create or replace function public.admin_study_room_board_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyRoomBoardQuestionsNow', (select count(*)
      from public.study_room_board_posts bp
      join public.study_rooms r on r.id = bp.room_id
      where r.ended_at is null),
    'studyRoomBoardAnswersNow', (select count(*)
      from public.study_room_board_answers ba
      join public.study_room_board_posts bp on bp.id = ba.post_id
      join public.study_rooms r on r.id = bp.room_id
      where r.ended_at is null),
    'studyRoomBoardPinnedNow', (select count(*)
      from public.study_room_board_posts bp
      join public.study_rooms r on r.id = bp.room_id
      where r.ended_at is null and bp.pinned),
    'studyRoomBoardResolvedNow', (select count(*)
      from public.study_room_board_posts bp
      join public.study_rooms r on r.id = bp.room_id
      where r.ended_at is null and bp.resolved),
    'studyRoomBoardQuestions',
      public.lifetime_stat('study_room_board_questions'),
    'studyRoomBoardQuestionsToday',
      public.daily_stat('study_room_board_questions'),
    'studyRoomBoardAnswers',
      public.lifetime_stat('study_room_board_answers'),
    'studyRoomBoardAnswersToday',
      public.daily_stat('study_room_board_answers'),
    'studyRoomBoardPins',
      public.lifetime_stat('study_room_board_pins'),
    'studyRoomBoardResolved',
      public.lifetime_stat('study_room_board_resolved'));
end;
$$;
revoke all on function public.admin_study_room_board_stats()
  from public, anon;
grant execute on function public.admin_study_room_board_stats()
  to authenticated;

-- Own diary entries for one month, for a clipboard-only
-- copy on the device. Records only a count of the copy
-- and the real number of entries in it.
create or replace function
  public.my_split_money_diary_entries_copy(
    p_month date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_month date := date_trunc('month', coalesce(p_month,
    (now() at time zone 'Asia/Kolkata')::date))::date;
  v_entries jsonb;
  v_count integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_money_diary_enabled',
               'split_money_diary_entries_copy_enabled')
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false,
      'entries', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', e.entry_date, 'amount', e.amount,
           'category', e.category, 'note', e.note)
         order by e.entry_date, e.created_at), '[]'::jsonb),
    count(*)
  into v_entries, v_count
  from public.split_money_diary_entries e
  where e.user_id = v_me
    and e.entry_date >= v_month
    and e.entry_date < v_month + interval '1 month';
  if v_count = 0 then
    return jsonb_build_object('ok', false, 'enabled', true,
      'month', v_month, 'entries', '[]'::jsonb);
  end if;
  perform public.bump_lifetime_stat(
    'split_money_diary_entries_copies');
  perform public.bump_daily_stat(
    'split_money_diary_entries_copies');
  perform public.bump_lifetime_stat(
    'split_money_diary_entries_copy_entries', v_count);
  return jsonb_build_object('ok', true, 'enabled', true,
    'month', v_month, 'entries', v_entries);
end;
$$;
revoke all on function
  public.my_split_money_diary_entries_copy(date)
  from public, anon;
grant execute on function
  public.my_split_money_diary_entries_copy(date)
  to authenticated;

create or replace function
  public.admin_split_money_diary_entries_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitMoneyDiaryEntriesCopies',
      public.lifetime_stat('split_money_diary_entries_copies'),
    'splitMoneyDiaryEntriesCopiesToday',
      public.daily_stat('split_money_diary_entries_copies'),
    'splitMoneyDiaryEntriesCopyEntries', public.lifetime_stat(
      'split_money_diary_entries_copy_entries'));
end;
$$;
revoke all on function
  public.admin_split_money_diary_entries_copy_stats()
  from public, anon;
grant execute on function
  public.admin_split_money_diary_entries_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';

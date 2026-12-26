-- People study partner matching (v543 BIG) + Academics copy
-- room board (v543 SMALL). Matching deepens the opt-in study
-- group finder: only people who both opted in and share a
-- subject appear, ranked by a match score from shared
-- subjects, shared free slots (only when both share their
-- timetable for mutual free slots), shared club interests and
-- shared coding topics (only when both opted into coding
-- match). Only @username, the score and those shared reasons
-- show; blocked people never appear and no counts are public.
-- Copy room board is clipboard-only on the device; the server
-- only checks membership and records counts clamped to the
-- real pinned/open questions and answers, never their text.
-- Admin sees counts only. Lifetime counters only ever grow.
-- Weights mirror PEOPLE.studyGroup.matching in config.js.

insert into public.site_settings (key, value) values
  ('people_study_partner_matching_enabled', 'true'),
  ('study_rooms_board_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_study_partner_match_lists', 0),
  ('people_study_partner_matches_shown', 0),
  ('study_room_board_copies', 0),
  ('study_room_board_copy_questions', 0),
  ('study_room_board_copy_answers', 0)
on conflict (stat_key) do nothing;

create or replace function public.people_study_partner_matching_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_study_group_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'people_study_partner_matching_enabled'
        and value = 'false');
$$;
revoke all on function public.people_study_partner_matching_enabled()
  from public, anon, authenticated;

-- Shared free slots between two people who both share their
-- timetable; busy time is merged inside and never returned.
create or replace function public.study_partner_free_slots(
  p_me uuid, p_other uuid)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_start constant time := time '08:00';
  v_end constant time := time '18:00';
  v_slots jsonb := '[]'::jsonb;
  v_day integer;
  v_cursor time;
  r record;
begin
  if not coalesce((select s.shared
        from public.people_timetable_sharing s
       where s.user_id = p_me), false)
     or not coalesce((select s.shared
        from public.people_timetable_sharing s
       where s.user_id = p_other), false) then
    return v_slots;
  end if;
  for v_day in 0..6 loop
    v_cursor := v_start;
    for r in
      select greatest(c.starts_at, v_start) as busy_start,
             least(coalesce(c.ends_at,
                     c.starts_at + interval '60 minutes'),
                   v_end) as busy_end
        from public.personal_timetable_classes c
       where c.user_id in (p_me, p_other) and c.weekday = v_day
         and c.starts_at < v_end
         and coalesce(c.ends_at,
               c.starts_at + interval '60 minutes') > v_start
       order by busy_start, busy_end
    loop
      if r.busy_start > v_cursor
         and extract(epoch from (r.busy_start - v_cursor)) / 60 >= 30 then
        v_slots := v_slots || jsonb_build_object(
          'weekday', v_day,
          'startsAt', to_char(v_cursor, 'HH24:MI'),
          'endsAt', to_char(r.busy_start, 'HH24:MI'));
      end if;
      if r.busy_end > v_cursor then v_cursor := r.busy_end; end if;
    end loop;
    if v_end > v_cursor
       and extract(epoch from (v_end - v_cursor)) / 60 >= 30 then
      v_slots := v_slots || jsonb_build_object(
        'weekday', v_day,
        'startsAt', to_char(v_cursor, 'HH24:MI'),
        'endsAt', to_char(v_end, 'HH24:MI'));
    end if;
  end loop;
  return v_slots;
end; $$;
revoke all on function public.study_partner_free_slots(uuid, uuid)
  from public, anon, authenticated;

-- Top matches with score and reasons. Score: subjects 10 each
-- (max 40), free slots 5 each (max 25), clubs 10 each (max
-- 20), coding topics 5 each (max 15); total at most 100.
create or replace function public.my_study_partner_matches()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects jsonb := '[]'::jsonb;
  v_opt_in boolean := false;
  v_enabled boolean := public.people_study_partner_matching_enabled();
  v_matches jsonb := '[]'::jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select g.subjects, g.opt_in into v_subjects, v_opt_in
    from public.people_study_group_profiles g where g.user_id = v_me;
  v_subjects := coalesce(v_subjects, '[]'::jsonb);
  v_opt_in := coalesce(v_opt_in, false);
  if v_enabled and v_opt_in and jsonb_array_length(v_subjects) > 0 then
    select coalesce(jsonb_agg(m order by m.score desc,
             lower(m.username)), '[]'::jsonb)
      into v_matches
      from (
        select p.id as "userId", p.username, shared_subjects as "sharedSubjects",
          free_slots as "freeSlots", shared_clubs as "sharedClubs",
          shared_topics as "sharedCodingTopics",
          least(40, 10 * jsonb_array_length(shared_subjects))
            + least(25, 5 * jsonb_array_length(free_slots))
            + least(20, 10 * jsonb_array_length(shared_clubs))
            + least(15, 5 * jsonb_array_length(shared_topics)) as score
          from public.people_study_group_profiles g
          join public.user_profiles p on p.id = g.user_id
          cross join lateral (
            select coalesce(jsonb_agg(mine order by ord), '[]'::jsonb)
                as shared_subjects
              from jsonb_array_elements_text(v_subjects)
                with ordinality as t(mine, ord)
             where exists (
               select 1 from jsonb_array_elements_text(g.subjects) theirs
                where lower(theirs) = lower(mine))) ss
          cross join lateral (
            select public.study_partner_free_slots(v_me, g.user_id)
              as free_slots) fs
          cross join lateral (
            select coalesce(jsonb_agg(mine.club_slug
                     order by mine.club_slug), '[]'::jsonb) as shared_clubs
              from public.club_interests mine
              join public.club_interests theirs
                on theirs.club_slug = mine.club_slug
               and theirs.user_id = g.user_id
             where mine.user_id = v_me) sc
          cross join lateral (
            select coalesce(jsonb_agg(mine order by ord), '[]'::jsonb)
                as shared_topics
              from public.people_coding_match_profiles cm
              cross join jsonb_array_elements_text(cm.topics)
                with ordinality as t(mine, ord)
             where cm.user_id = v_me and cm.opt_in
               and exists (
                 select 1 from public.people_coding_match_profiles ct
                  cross join jsonb_array_elements_text(ct.topics) theirs
                  where ct.user_id = g.user_id and ct.opt_in
                    and lower(theirs) = lower(mine))) st
         where g.user_id <> v_me and g.opt_in
           and p.is_active = true and p.is_discoverable = true
           and p.username is not null
           and jsonb_array_length(ss.shared_subjects) > 0
           and not exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = g.user_id)
                or (b.blocker_id = g.user_id and b.blocked_id = v_me))
      ) m;
    if jsonb_array_length(v_matches) > 0 then
      perform public.bump_lifetime_stat(
        'people_study_partner_match_lists');
      perform public.bump_daily_stat(
        'people_study_partner_match_lists');
      perform public.bump_lifetime_stat(
        'people_study_partner_matches_shown',
        jsonb_array_length(v_matches));
    end if;
  end if;
  return jsonb_build_object('enabled', v_enabled, 'optIn', v_opt_in,
    'matches', v_matches);
end; $$;
revoke all on function public.my_study_partner_matches()
  from public, anon;
grant execute on function public.my_study_partner_matches()
  to authenticated;

create or replace function public.admin_people_study_partner_matching_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleStudyPartnerOptInNow', (select count(*)
      from public.people_study_group_profiles g where g.opt_in),
    'peopleStudyPartnerMatchLists',
      public.lifetime_stat('people_study_partner_match_lists'),
    'peopleStudyPartnerMatchListsToday',
      public.daily_stat('people_study_partner_match_lists'),
    'peopleStudyPartnerMatchesShown',
      public.lifetime_stat('people_study_partner_matches_shown'));
end; $$;
revoke all on function public.admin_people_study_partner_matching_stats()
  from public, anon;
grant execute on function public.admin_people_study_partner_matching_stats()
  to authenticated;

-- Copy room board: member-checked, count-only. Counts clamp
-- to the real pinned/open questions and their answers.
create or replace function public.study_room_board_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.study_room_board_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'study_rooms_board_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.study_room_board_copy_enabled()
  from public, anon, authenticated;

create or replace function public.record_study_room_board_copy(
  p_room uuid, p_questions integer, p_answers integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_questions integer;
  v_answers integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_room_board_copy_enabled()
     or not exists (select 1 from public.study_room_members m
       join public.study_rooms r on r.id = m.room_id
      where m.room_id = p_room and m.user_id = v_me
        and r.ended_at is null) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_questions
    from public.study_room_board_posts bp
   where bp.room_id = p_room and (bp.pinned or not bp.resolved);
  select count(*) into v_answers
    from public.study_room_board_answers ba
    join public.study_room_board_posts bp on bp.id = ba.post_id
   where bp.room_id = p_room and (bp.pinned or not bp.resolved);
  v_questions := least(greatest(coalesce(p_questions, 0), 0), v_questions);
  v_answers := least(greatest(coalesce(p_answers, 0), 0), v_answers);
  perform public.bump_lifetime_stat('study_room_board_copies');
  perform public.bump_daily_stat('study_room_board_copies');
  if v_questions > 0 then
    perform public.bump_lifetime_stat(
      'study_room_board_copy_questions', v_questions);
  end if;
  if v_answers > 0 then
    perform public.bump_lifetime_stat(
      'study_room_board_copy_answers', v_answers);
  end if;
  return jsonb_build_object('ok', true,
    'questions', v_questions, 'answers', v_answers);
end; $$;
revoke all on function public.record_study_room_board_copy(uuid, integer, integer)
  from public, anon;
grant execute on function public.record_study_room_board_copy(uuid, integer, integer)
  to authenticated;

create or replace function public.admin_study_room_board_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyRoomBoardCopies',
      public.lifetime_stat('study_room_board_copies'),
    'studyRoomBoardCopiesToday',
      public.daily_stat('study_room_board_copies'),
    'studyRoomBoardCopyQuestions',
      public.lifetime_stat('study_room_board_copy_questions'),
    'studyRoomBoardCopyAnswers',
      public.lifetime_stat('study_room_board_copy_answers'));
end; $$;
revoke all on function public.admin_study_room_board_copy_stats()
  from public, anon;
grant execute on function public.admin_study_room_board_copy_stats()
  to authenticated;

-- my_study_rooms also reports whether board copy is on.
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
    'boardCopyEnabled', public.study_room_board_copy_enabled(),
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

notify pgrst, 'reload schema';

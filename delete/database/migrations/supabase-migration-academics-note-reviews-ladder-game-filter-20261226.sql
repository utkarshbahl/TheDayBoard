-- Academics peer note review exchange (v610 BIG) +
-- Games friends ladder game filter (v610 SMALL). Note
-- reviews: a signed-in person submits their own notes
-- (subject, topic, title, validated http/https link,
-- note) to a specific reviewer by @username or open to
-- volunteers. The reviewer accepts or declines,
-- comments in plain text and marks reviewed or changes
-- suggested; the submitter replies, resolves, reopens
-- or deletes their own. Distinct from resource
-- requests and the own Notes vault. Open submissions
-- show basics to signed-in people; specific requests
-- and all comments are participant-only. Blocked
-- people are excluded, @username labels, no public
-- aggregate counts, no ratings, no reminders. Filter:
-- a plain All plus central games present in own or
-- invited ladders, composing with the ladder lists and
-- search; only a count of filter uses is recorded,
-- never which game. Lifetime counters only grow.
-- Bounds mirror ACADEMICS.noteReviews and
-- GAMES.friendsLadder.gameFilter.

insert into public.site_settings (key, value) values
  ('academics_note_reviews_enabled', 'true'),
  ('games_friends_ladder_game_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_note_review_submitted', 0),
  ('academics_note_review_accepted', 0),
  ('academics_note_review_declined', 0),
  ('academics_note_review_comments', 0),
  ('academics_note_review_reviewed', 0),
  ('academics_note_review_changes', 0),
  ('academics_note_review_resolved', 0),
  ('academics_note_review_reopened', 0),
  ('academics_note_review_deleted', 0),
  ('academics_note_review_board_views', 0),
  ('games_friends_ladder_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_note_reviews (
  id uuid primary key default gen_random_uuid(),
  submitter_id uuid not null
    references public.user_profiles (id) on delete cascade,
  reviewer_id uuid
    references public.user_profiles (id) on delete set null,
  subject text not null
    check (char_length(btrim(subject)) between 1 and 80),
  topic text not null
    check (char_length(btrim(topic)) between 1 and 120),
  title text not null
    check (char_length(btrim(title)) between 1 and 120),
  url text not null check (
    char_length(url) between 1 and 500
    and url ~ '^https?://[^/[:space:]<>"'']+\.[^/[:space:]<>"'']+(/[^[:space:]<>"'']*)?$'),
  note text not null default ''
    check (char_length(note) <= 240),
  status text not null default 'open' check (status in (
    'open', 'requested', 'accepted', 'declined',
    'reviewed', 'changes', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (reviewer_id is null
    or reviewer_id <> submitter_id),
  check (status <> 'open' or reviewer_id is null),
  check (status <> 'requested' or reviewer_id is not null)
);
create index if not exists academics_note_reviews_status_idx
  on public.academics_note_reviews (status, updated_at desc);
create index if not exists academics_note_reviews_submitter_idx
  on public.academics_note_reviews (submitter_id, updated_at desc);
create index if not exists academics_note_reviews_reviewer_idx
  on public.academics_note_reviews (reviewer_id, updated_at desc);

create table if not exists
  public.academics_note_review_comments (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null
    references public.academics_note_reviews (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  body text not null
    check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists
  academics_note_review_comments_review_idx
  on public.academics_note_review_comments
    (review_id, created_at);

alter table public.academics_note_reviews
  enable row level security;
alter table public.academics_note_review_comments
  enable row level security;
revoke all on public.academics_note_reviews
  from public, anon, authenticated;
revoke all on public.academics_note_review_comments
  from public, anon, authenticated;
grant select on public.academics_note_reviews
  to authenticated;
grant select on public.academics_note_review_comments
  to authenticated;

-- Blocked either way between two people.
create or replace function
  public.academics_note_review_blocked(
    p_a uuid, p_b uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select p_a is not null and p_b is not null and exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function
  public.academics_note_review_blocked(uuid, uuid)
  from public, anon;
grant execute on function
  public.academics_note_review_blocked(uuid, uuid)
  to authenticated;

-- Open submissions are signed-in visible basics;
-- specific requests are participant-only. Comments are
-- participant-only.
drop policy if exists "Note reviews open or participant"
  on public.academics_note_reviews;
create policy "Note reviews open or participant"
  on public.academics_note_reviews
  for select to authenticated
  using (submitter_id = (select auth.uid())
    or reviewer_id = (select auth.uid())
    or (status = 'open'
        and not public.academics_note_review_blocked(
          (select auth.uid()), submitter_id)));

drop policy if exists "Note review comments participant"
  on public.academics_note_review_comments;
create policy "Note review comments participant"
  on public.academics_note_review_comments
  for select to authenticated
  using (exists (select 1
    from public.academics_note_reviews r
    where r.id = review_id
      and (r.submitter_id = (select auth.uid())
        or r.reviewer_id = (select auth.uid()))));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'academics_note_reviews',
      'academics_note_review_comments'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function
  public.academics_note_reviews_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_note_reviews_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_note_reviews_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_friends_ladder_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_friends_ladder_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_friends_ladder_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_friends_ladder_game_filter_enabled()
  from public, anon, authenticated;

-- Board read: my submissions and reviews asked of me in
-- every status (comments included), plus other
-- people's open submissions while on (basics only, no
-- comments; blocked and inactive/hidden submitters
-- excluded). While off, only participant rows return
-- so they can still be declined, resolved, reopened
-- or deleted.
create or replace function
  public.my_academics_note_reviews(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_note_reviews_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_note_review_board_views');
    perform public.bump_daily_stat(
      'academics_note_review_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'subject', r.subject,
          'topic', r.topic,
          'title', r.title,
          'url', r.url,
          'note', r.note,
          'status', r.status,
          'mine', r.submitter_id = v_me,
          'toMe', r.reviewer_id = v_me,
          'submitterUsername',
            coalesce(sp.username, ''),
          'reviewerUsername',
            coalesce(rp.username, ''),
          'comments', case
            when r.submitter_id = v_me
              or r.reviewer_id = v_me
            then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'id', c.id,
                  'username', coalesce(cp.username, ''),
                  'body', c.body,
                  'createdAt', c.created_at)
                order by c.created_at, c.id)
              from public.academics_note_review_comments c
              join public.user_profiles cp
                on cp.id = c.author_id
              where c.review_id = r.id), '[]'::jsonb)
            else '[]'::jsonb end,
          'updatedAt', r.updated_at)
        order by r.updated_at desc, r.id)
      from public.academics_note_reviews r
      join public.user_profiles sp on sp.id = r.submitter_id
      left join public.user_profiles rp
        on rp.id = r.reviewer_id
      where r.submitter_id = v_me
         or r.reviewer_id = v_me
         or (v_enabled and r.status = 'open'
             and sp.is_active = true
             and sp.is_discoverable = true
             and sp.username is not null
             and not public.academics_note_review_blocked(
               v_me, r.submitter_id))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_note_reviews(boolean)
  from public, anon;
grant execute on function
  public.my_academics_note_reviews(boolean)
  to authenticated;

-- Submit own notes: a specific reviewer by @username
-- (active, discoverable, not me, not blocked either
-- way) or open to volunteers when no reviewer is
-- given. The link must be http/https with a real host.
create or replace function
  public.create_academics_note_review(
    p_subject text, p_topic text, p_title text,
    p_url text, p_note text,
    p_reviewer_username text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_reviewer uuid;
  v_username text := regexp_replace(
    btrim(coalesce(p_reviewer_username, '')), '^@+', '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.academics_note_reviews_enabled()
     or char_length(btrim(coalesce(p_subject, '')))
          not between 1 and 80
     or char_length(btrim(coalesce(p_topic, '')))
          not between 1 and 120
     or char_length(btrim(coalesce(p_title, '')))
          not between 1 and 120
     or char_length(btrim(coalesce(p_url, '')))
          not between 1 and 500
     or btrim(p_url) !~
        '^https?://[^/[:space:]<>"'']+\.[^/[:space:]<>"'']+(/[^[:space:]<>"'']*)?$'
     or char_length(coalesce(p_note, '')) > 240
     or (select count(*)
         from public.academics_note_reviews
         where submitter_id = v_me
           and status in
             ('open', 'requested', 'accepted', 'changes'))
          >= 10 then
    return jsonb_build_object('ok', false);
  end if;
  if v_username <> '' then
    select id into v_reviewer from public.user_profiles
      where lower(username) = lower(v_username)
        and is_active = true and is_discoverable = true
        and nullif(btrim(username), '') is not null;
    if v_reviewer is null or v_reviewer = v_me
       or public.academics_note_review_blocked(
            v_me, v_reviewer) then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  insert into public.academics_note_reviews (
    submitter_id, reviewer_id, subject, topic, title,
    url, note, status)
  values (v_me, v_reviewer, btrim(p_subject),
    btrim(p_topic), btrim(p_title), btrim(p_url),
    btrim(coalesce(p_note, '')),
    case when v_reviewer is null
      then 'open' else 'requested' end)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'academics_note_review_submitted');
  perform public.bump_daily_stat(
    'academics_note_review_submitted');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_academics_note_review(
  text, text, text, text, text, text) from public, anon;
grant execute on function public.create_academics_note_review(
  text, text, text, text, text, text) to authenticated;

-- Reviewer actions: accept a specific request or claim
-- an open submission as a volunteer, decline a specific
-- request, mark reviewed or changes suggested.
-- Declining still works while off; the rest need on.
create or replace function
  public.respond_academics_note_review(
    p_review_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_r public.academics_note_reviews%rowtype;
  v_enabled boolean :=
    public.academics_note_reviews_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_r from public.academics_note_reviews
    where id = p_review_id for update;
  if not found
     or public.academics_note_review_blocked(
          v_me, v_r.submitter_id) then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' and v_enabled
     and v_r.submitter_id <> v_me
     and ((v_r.status = 'requested'
           and v_r.reviewer_id = v_me)
          or (v_r.status = 'open'
              and v_r.reviewer_id is null)) then
    update public.academics_note_reviews
      set reviewer_id = v_me, status = 'accepted',
          updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'academics_note_review_accepted');
    perform public.bump_daily_stat(
      'academics_note_review_accepted');
  elsif p_action = 'decline'
     and v_r.status = 'requested'
     and v_r.reviewer_id = v_me then
    update public.academics_note_reviews
      set status = 'declined', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'academics_note_review_declined');
    perform public.bump_daily_stat(
      'academics_note_review_declined');
  elsif p_action = 'reviewed' and v_enabled
     and v_r.reviewer_id = v_me
     and v_r.status in ('accepted', 'changes') then
    update public.academics_note_reviews
      set status = 'reviewed', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'academics_note_review_reviewed');
    perform public.bump_daily_stat(
      'academics_note_review_reviewed');
  elsif p_action = 'changes' and v_enabled
     and v_r.reviewer_id = v_me
     and v_r.status = 'accepted' then
    update public.academics_note_reviews
      set status = 'changes', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'academics_note_review_changes');
    perform public.bump_daily_stat(
      'academics_note_review_changes');
  else
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_academics_note_review(uuid, text)
  from public, anon;
grant execute on function
  public.respond_academics_note_review(uuid, text)
  to authenticated;

-- Plain-text comments, participant-only, while the
-- review is in progress.
create or replace function
  public.comment_academics_note_review(
    p_review_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_r public.academics_note_reviews%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_r from public.academics_note_reviews
    where id = p_review_id for update;
  if not found
     or not public.academics_note_reviews_enabled()
     or (v_r.submitter_id <> v_me
         and v_r.reviewer_id is distinct from v_me)
     or v_r.status not in ('accepted', 'reviewed', 'changes')
     or char_length(btrim(coalesce(p_body, '')))
          not between 1 and 500
     or public.academics_note_review_blocked(
          v_r.submitter_id, v_r.reviewer_id) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.academics_note_review_comments (
    review_id, author_id, body)
  values (v_r.id, v_me, btrim(p_body));
  update public.academics_note_reviews
    set updated_at = now() where id = v_r.id;
  perform public.bump_lifetime_stat(
    'academics_note_review_comments');
  perform public.bump_daily_stat(
    'academics_note_review_comments');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.comment_academics_note_review(uuid, text)
  from public, anon;
grant execute on function
  public.comment_academics_note_review(uuid, text)
  to authenticated;

-- Submitter actions: resolve, reopen (back to the
-- reviewer, or open to volunteers after a decline) and
-- delete own. These still work while off.
create or replace function
  public.manage_academics_note_review(
    p_review_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_r public.academics_note_reviews%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_r from public.academics_note_reviews
    where id = p_review_id for update;
  if not found or v_r.submitter_id <> v_me then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'resolve'
     and v_r.status in ('accepted', 'reviewed', 'changes') then
    update public.academics_note_reviews
      set status = 'resolved', updated_at = now()
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'academics_note_review_resolved');
    perform public.bump_daily_stat(
      'academics_note_review_resolved');
  elsif p_action = 'reopen'
     and v_r.status in
       ('resolved', 'reviewed', 'changes', 'declined') then
    if v_r.status = 'declined' or v_r.reviewer_id is null then
      update public.academics_note_reviews
        set reviewer_id = null, status = 'open',
            updated_at = now()
        where id = v_r.id;
    else
      update public.academics_note_reviews
        set status = 'accepted', updated_at = now()
        where id = v_r.id;
    end if;
    perform public.bump_lifetime_stat(
      'academics_note_review_reopened');
    perform public.bump_daily_stat(
      'academics_note_review_reopened');
  elsif p_action = 'delete' then
    delete from public.academics_note_reviews
      where id = v_r.id;
    perform public.bump_lifetime_stat(
      'academics_note_review_deleted');
    perform public.bump_daily_stat(
      'academics_note_review_deleted');
  else
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.manage_academics_note_review(uuid, text)
  from public, anon;
grant execute on function
  public.manage_academics_note_review(uuid, text)
  to authenticated;

create or replace function
  public.admin_academics_note_review_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'noteReviewsOpenNow', (select count(*)
      from public.academics_note_reviews
      where status = 'open'),
    'noteReviewsRequestedNow', (select count(*)
      from public.academics_note_reviews
      where status = 'requested'),
    'noteReviewsInReviewNow', (select count(*)
      from public.academics_note_reviews
      where status in ('accepted', 'changes')),
    'noteReviewsResolvedNow', (select count(*)
      from public.academics_note_reviews
      where status = 'resolved'),
    'noteReviewsSubmitted', public.lifetime_stat(
      'academics_note_review_submitted'),
    'noteReviewsSubmittedToday', public.daily_stat(
      'academics_note_review_submitted'),
    'noteReviewsAccepted', public.lifetime_stat(
      'academics_note_review_accepted'),
    'noteReviewsDeclined', public.lifetime_stat(
      'academics_note_review_declined'),
    'noteReviewComments', public.lifetime_stat(
      'academics_note_review_comments'),
    'noteReviewsReviewed', public.lifetime_stat(
      'academics_note_review_reviewed'),
    'noteReviewsChanges', public.lifetime_stat(
      'academics_note_review_changes'),
    'noteReviewsResolved', public.lifetime_stat(
      'academics_note_review_resolved'),
    'noteReviewsDeleted', public.lifetime_stat(
      'academics_note_review_deleted'),
    'noteReviewsBoardViews', public.lifetime_stat(
      'academics_note_review_board_views'),
    'noteReviewsBoardViewsToday', public.daily_stat(
      'academics_note_review_board_views'));
end;
$$;
revoke all on function
  public.admin_academics_note_review_stats()
  from public, anon;
grant execute on function
  public.admin_academics_note_review_stats()
  to authenticated;

-- Count one friends ladder game filter use; never
-- which game was picked.
create or replace function
  public.record_games_friends_ladder_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .games_friends_ladder_game_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_friends_ladder_game_filter_uses');
  perform public.bump_daily_stat(
    'games_friends_ladder_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_friends_ladder_game_filter()
  from public, anon;
grant execute on function
  public.record_games_friends_ladder_game_filter()
  to authenticated;

create or replace function
  public.admin_games_friends_ladder_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'ladderGameFilterUses', public.lifetime_stat(
      'games_friends_ladder_game_filter_uses'),
    'ladderGameFilterUsesToday', public.daily_stat(
      'games_friends_ladder_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_friends_ladder_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_friends_ladder_game_filter_stats()
  to authenticated;

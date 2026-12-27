-- People lend & borrow board (v580 BIG) + Academics
-- resource request category filter (v580 SMALL).
-- Lend & borrow: signed-in People panel. Post an item
-- available to lend (title, central category, condition
-- note, available-until date, note) or a request to
-- borrow (title, category, needed-by date, note);
-- central kind. Browse/search active posts, request to
-- borrow on a lend post with a message and return-by
-- date, owner accepts or declines, borrower confirms
-- received, borrower marks returned, owner confirms the
-- return (loan closes); either side cancels before
-- received with a reason. Loan details participant-only,
-- posts signed-in visible, blocked excluded both ways,
-- @username labels, no money, no ratings, no public
-- aggregate counts, no reminders. Filter: plain All plus
-- central categories on the resource request board; only
-- a count of uses is recorded. Lifetime counters only
-- grow. Bounds mirror PEOPLE.lendBorrow and
-- ACADEMICS.resourceRequests.categoryFilter.

insert into public.site_settings (key, value) values
  ('people_lend_borrow_enabled', 'true'),
  ('academics_resource_requests_category_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_lend_borrow_posts_created', 0),
  ('people_lend_borrow_loan_requests', 0),
  ('people_lend_borrow_accepted', 0),
  ('people_lend_borrow_declined', 0),
  ('people_lend_borrow_cancelled', 0),
  ('people_lend_borrow_received', 0),
  ('people_lend_borrow_return_marked', 0),
  ('people_lend_borrow_returned', 0),
  ('people_lend_borrow_posts_closed', 0),
  ('people_lend_borrow_posts_deleted', 0),
  ('people_lend_borrow_board_views', 0),
  ('academics_resource_request_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_lend_borrow_posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  kind text not null check (kind in ('lend', 'borrow')),
  title text not null
    check (char_length(btrim(title)) between 1 and 100),
  category text not null check (category in
    ('Books & notes', 'Calculator', 'Charger & cables',
     'Sports gear', 'Music gear', 'Tools', 'Board games',
     'Other')),
  condition_note text not null default ''
    check (char_length(condition_note) <= 200),
  until_date date not null,
  note text not null default ''
    check (char_length(note) <= 200),
  status text not null default 'active'
    check (status in ('active', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists people_lend_borrow_posts_status_idx
  on public.people_lend_borrow_posts (status, created_at desc);
create index if not exists people_lend_borrow_posts_owner_idx
  on public.people_lend_borrow_posts (owner_id, created_at desc);

create table if not exists public.people_lend_borrow_loans (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null
    references public.people_lend_borrow_posts (id)
    on delete cascade,
  owner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  borrower_id uuid not null
    references public.user_profiles (id) on delete cascade,
  message text not null
    check (char_length(btrim(message)) between 1 and 300),
  return_by date not null,
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'received',
      'return_marked', 'returned', 'declined', 'cancelled')),
  cancel_reason text not null default ''
    check (char_length(cancel_reason) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (owner_id <> borrower_id)
);
create unique index if not exists
  people_lend_borrow_loans_open_request_idx
  on public.people_lend_borrow_loans (post_id, borrower_id)
  where status in ('requested', 'accepted', 'received',
    'return_marked');
create unique index if not exists
  people_lend_borrow_loans_one_active_idx
  on public.people_lend_borrow_loans (post_id)
  where status in ('accepted', 'received', 'return_marked');
create index if not exists people_lend_borrow_loans_owner_idx
  on public.people_lend_borrow_loans (owner_id, created_at desc);
create index if not exists people_lend_borrow_loans_borrower_idx
  on public.people_lend_borrow_loans
    (borrower_id, created_at desc);

alter table public.people_lend_borrow_posts
  enable row level security;
revoke all on public.people_lend_borrow_posts
  from public, anon, authenticated;
grant select on public.people_lend_borrow_posts
  to authenticated;
alter table public.people_lend_borrow_loans
  enable row level security;
revoke all on public.people_lend_borrow_loans
  from public, anon, authenticated;
grant select on public.people_lend_borrow_loans
  to authenticated;

create or replace function
  public.people_lend_borrow_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function public.people_lend_borrow_blocked(uuid)
  from public, anon, authenticated;
grant execute on function public.people_lend_borrow_blocked(uuid)
  to authenticated;

drop policy if exists "Lend borrow posts active or own"
  on public.people_lend_borrow_posts;
create policy "Lend borrow posts active or own"
  on public.people_lend_borrow_posts
  for select to authenticated
  using (owner_id = (select auth.uid())
    or (status = 'active'
        and not public.people_lend_borrow_blocked(owner_id)));
drop policy if exists "Lend borrow loans participant"
  on public.people_lend_borrow_loans;
create policy "Lend borrow loans participant"
  on public.people_lend_borrow_loans
  for select to authenticated
  using (owner_id = (select auth.uid())
    or borrower_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'people_lend_borrow_posts') then
    alter publication supabase_realtime
      add table public.people_lend_borrow_posts;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'people_lend_borrow_loans') then
    alter publication supabase_realtime
      add table public.people_lend_borrow_loans;
  end if;
end $$;

create or replace function public.people_lend_borrow_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_lend_borrow_enabled'
      and value = 'false');
$$;
revoke all on function public.people_lend_borrow_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_resource_requests_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_resource_requests_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_resource_requests_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_resource_requests_category_filter_enabled()
  from public, anon, authenticated;

create or replace function public.people_lend_borrow_today()
returns date language sql stable security definer
set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.people_lend_borrow_today()
  from public, anon, authenticated;

-- Board read: active posts from others (blocked and
-- inactive/hidden profiles excluded), own posts in any
-- status, and only loans I own or borrowed. While off,
-- only mine and my loans return for cleanup.
create or replace function public.my_people_lend_borrow(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.people_lend_borrow_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'people_lend_borrow_board_views');
    perform public.bump_daily_stat(
      'people_lend_borrow_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'posts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'kind', p.kind,
          'title', p.title,
          'category', p.category,
          'conditionNote', p.condition_note,
          'untilDate', p.until_date,
          'note', p.note,
          'status', p.status,
          'ownerUsername', coalesce(op.username, ''),
          'mine', p.owner_id = v_me,
          'onLoan', exists (select 1
            from public.people_lend_borrow_loans l
            where l.post_id = p.id
              and l.status in ('accepted', 'received',
                'return_marked')),
          'createdAt', p.created_at)
        order by p.created_at desc, p.id)
      from public.people_lend_borrow_posts p
      join public.user_profiles op on op.id = p.owner_id
      where p.owner_id = v_me
         or (v_enabled and p.status = 'active'
             and op.is_active = true
             and op.is_discoverable = true
             and op.username is not null
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = p.owner_id)
                  or (b.blocker_id = p.owner_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb),
    'loans', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id,
          'postId', l.post_id,
          'title', p.title,
          'category', p.category,
          'ownerUsername', coalesce(op.username, ''),
          'borrowerUsername', coalesce(bp.username, ''),
          'mineOwner', l.owner_id = v_me,
          'mineBorrower', l.borrower_id = v_me,
          'message', l.message,
          'returnBy', l.return_by,
          'status', l.status,
          'cancelReason', l.cancel_reason,
          'createdAt', l.created_at,
          'updatedAt', l.updated_at)
        order by l.created_at desc, l.id)
      from public.people_lend_borrow_loans l
      join public.people_lend_borrow_posts p on p.id = l.post_id
      join public.user_profiles op on op.id = l.owner_id
      join public.user_profiles bp on bp.id = l.borrower_id
      where l.owner_id = v_me or l.borrower_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_people_lend_borrow(boolean)
  from public, anon;
grant execute on function public.my_people_lend_borrow(boolean)
  to authenticated;

create or replace function
  public.create_people_lend_borrow_post(
    p_kind text, p_title text, p_category text,
    p_condition_note text default '',
    p_until_date date default null, p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_lend_borrow_enabled()
     or coalesce(p_kind, '') not in ('lend', 'borrow')
     or char_length(btrim(coalesce(p_title, '')))
          not between 1 and 100
     or coalesce(p_category, '') not in
          ('Books & notes', 'Calculator', 'Charger & cables',
           'Sports gear', 'Music gear', 'Tools',
           'Board games', 'Other')
     or char_length(coalesce(p_condition_note, '')) > 200
     or (p_kind = 'borrow'
         and btrim(coalesce(p_condition_note, '')) <> '')
     or p_until_date is null
     or p_until_date < public.people_lend_borrow_today()
     or char_length(coalesce(p_note, '')) > 200 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_lend_borrow_posts (
    owner_id, kind, title, category, condition_note,
    until_date, note)
  values (v_me, p_kind, btrim(p_title), p_category,
    btrim(coalesce(p_condition_note, '')), p_until_date,
    btrim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'people_lend_borrow_posts_created');
  perform public.bump_daily_stat(
    'people_lend_borrow_posts_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_people_lend_borrow_post(
  text, text, text, text, date, text) from public, anon;
grant execute on function public.create_people_lend_borrow_post(
  text, text, text, text, date, text) to authenticated;

-- Request to borrow on someone else's active lend post.
create or replace function
  public.request_people_lend_borrow_loan(
    p_post_id uuid, p_message text, p_return_by date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_post public.people_lend_borrow_posts%rowtype;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_post from public.people_lend_borrow_posts
    where id = p_post_id for update;
  if not found
     or not public.people_lend_borrow_enabled()
     or v_post.kind <> 'lend'
     or v_post.status <> 'active'
     or v_post.owner_id = v_me
     or char_length(btrim(coalesce(p_message, '')))
          not between 1 and 300
     or p_return_by is null
     or p_return_by < public.people_lend_borrow_today()
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_post.owner_id)
             or (b.blocker_id = v_post.owner_id
                 and b.blocked_id = v_me))
     or exists (select 1 from public.people_lend_borrow_loans l
          where l.post_id = p_post_id
            and (l.borrower_id = v_me
                 and l.status in ('requested', 'accepted',
                   'received', 'return_marked')
              or l.status in ('accepted', 'received',
                   'return_marked'))) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_lend_borrow_loans (
    post_id, owner_id, borrower_id, message, return_by)
  values (p_post_id, v_post.owner_id, v_me,
    btrim(p_message), p_return_by)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'people_lend_borrow_loan_requests');
  perform public.bump_daily_stat(
    'people_lend_borrow_loan_requests');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.request_people_lend_borrow_loan(
  uuid, text, date) from public, anon;
grant execute on function public.request_people_lend_borrow_loan(
  uuid, text, date) to authenticated;

-- Loan state machine. Accept needs the board on and an
-- active post with no other active loan; decline, cancel
-- (before received, reason required) and finishing the
-- handover (received, return marked, return confirmed)
-- work while off so items are never stranded.
create or replace function public.act_people_lend_borrow_loan(
  p_loan_id uuid, p_action text, p_reason text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_loan public.people_lend_borrow_loans%rowtype;
  v_next text;
  v_counter text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_loan from public.people_lend_borrow_loans
    where id = p_loan_id for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if p_action = 'accept' then
    if v_loan.owner_id <> v_me
       or v_loan.status <> 'requested'
       or not public.people_lend_borrow_enabled()
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = v_loan.borrower_id)
               or (b.blocker_id = v_loan.borrower_id
                   and b.blocked_id = v_me))
       or not exists (select 1
            from public.people_lend_borrow_posts p
            where p.id = v_loan.post_id and p.status = 'active')
       or exists (select 1 from public.people_lend_borrow_loans l
            where l.post_id = v_loan.post_id and l.id <> v_loan.id
              and l.status in ('accepted', 'received',
                'return_marked')) then
      return jsonb_build_object('ok', false);
    end if;
    v_next := 'accepted'; v_counter := 'accepted';
  elsif p_action = 'decline' then
    if v_loan.owner_id <> v_me
       or v_loan.status <> 'requested' then
      return jsonb_build_object('ok', false);
    end if;
    v_next := 'declined'; v_counter := 'declined';
  elsif p_action = 'received' then
    if v_loan.borrower_id <> v_me
       or v_loan.status <> 'accepted' then
      return jsonb_build_object('ok', false);
    end if;
    v_next := 'received'; v_counter := 'received';
  elsif p_action = 'return_marked' then
    if v_loan.borrower_id <> v_me
       or v_loan.status <> 'received' then
      return jsonb_build_object('ok', false);
    end if;
    v_next := 'return_marked'; v_counter := 'return_marked';
  elsif p_action = 'returned' then
    if v_loan.owner_id <> v_me
       or v_loan.status <> 'return_marked' then
      return jsonb_build_object('ok', false);
    end if;
    v_next := 'returned'; v_counter := 'returned';
  elsif p_action = 'cancel' then
    if (v_loan.owner_id <> v_me and v_loan.borrower_id <> v_me)
       or v_loan.status not in ('requested', 'accepted')
       or char_length(btrim(coalesce(p_reason, '')))
            not between 1 and 200 then
      return jsonb_build_object('ok', false);
    end if;
    v_next := 'cancelled'; v_counter := 'cancelled';
  else
    return jsonb_build_object('ok', false);
  end if;
  update public.people_lend_borrow_loans
    set status = v_next,
        cancel_reason = case when v_next = 'cancelled'
          then btrim(p_reason) else cancel_reason end,
        updated_at = now()
    where id = p_loan_id;
  perform public.bump_lifetime_stat(
    'people_lend_borrow_' || v_counter);
  perform public.bump_daily_stat(
    'people_lend_borrow_' || v_counter);
  return jsonb_build_object('ok', true, 'status', v_next);
end;
$$;
revoke all on function public.act_people_lend_borrow_loan(
  uuid, text, text) from public, anon;
grant execute on function public.act_people_lend_borrow_loan(
  uuid, text, text) to authenticated;

-- Owner closes, reopens (board on, date not passed) or
-- deletes (no open loan) their own post. Close and
-- delete work while off.
create or replace function
  public.manage_people_lend_borrow_post(
    p_post_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_post public.people_lend_borrow_posts%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_post from public.people_lend_borrow_posts
    where id = p_post_id for update;
  if not found or v_post.owner_id <> v_me then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'close' and v_post.status = 'active' then
    update public.people_lend_borrow_posts
      set status = 'closed', updated_at = now()
      where id = p_post_id;
    perform public.bump_lifetime_stat(
      'people_lend_borrow_posts_closed');
    perform public.bump_daily_stat(
      'people_lend_borrow_posts_closed');
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'reopen' and v_post.status = 'closed'
     and public.people_lend_borrow_enabled()
     and v_post.until_date >= public.people_lend_borrow_today()
  then
    update public.people_lend_borrow_posts
      set status = 'active', updated_at = now()
      where id = p_post_id;
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'delete'
     and not exists (select 1
       from public.people_lend_borrow_loans l
       where l.post_id = p_post_id
         and l.status in ('requested', 'accepted', 'received',
           'return_marked')) then
    delete from public.people_lend_borrow_posts
      where id = p_post_id;
    perform public.bump_lifetime_stat(
      'people_lend_borrow_posts_deleted');
    perform public.bump_daily_stat(
      'people_lend_borrow_posts_deleted');
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function public.manage_people_lend_borrow_post(
  uuid, text) from public, anon;
grant execute on function public.manage_people_lend_borrow_post(
  uuid, text) to authenticated;

create or replace function public.admin_people_lend_borrow_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleLendBorrowLendActiveNow', (select count(*)
      from public.people_lend_borrow_posts
      where kind = 'lend' and status = 'active'),
    'peopleLendBorrowBorrowActiveNow', (select count(*)
      from public.people_lend_borrow_posts
      where kind = 'borrow' and status = 'active'),
    'peopleLendBorrowClosedNow', (select count(*)
      from public.people_lend_borrow_posts
      where status = 'closed'),
    'peopleLendBorrowRequestedNow', (select count(*)
      from public.people_lend_borrow_loans
      where status = 'requested'),
    'peopleLendBorrowActiveLoansNow', (select count(*)
      from public.people_lend_borrow_loans
      where status in ('accepted', 'received',
        'return_marked')),
    'peopleLendBorrowReturnedNow', (select count(*)
      from public.people_lend_borrow_loans
      where status = 'returned'),
    'peopleLendBorrowPostsCreated', public.lifetime_stat(
      'people_lend_borrow_posts_created'),
    'peopleLendBorrowPostsCreatedToday', public.daily_stat(
      'people_lend_borrow_posts_created'),
    'peopleLendBorrowLoanRequests', public.lifetime_stat(
      'people_lend_borrow_loan_requests'),
    'peopleLendBorrowLoanRequestsToday', public.daily_stat(
      'people_lend_borrow_loan_requests'),
    'peopleLendBorrowAccepted', public.lifetime_stat(
      'people_lend_borrow_accepted'),
    'peopleLendBorrowDeclined', public.lifetime_stat(
      'people_lend_borrow_declined'),
    'peopleLendBorrowCancelled', public.lifetime_stat(
      'people_lend_borrow_cancelled'),
    'peopleLendBorrowReceived', public.lifetime_stat(
      'people_lend_borrow_received'),
    'peopleLendBorrowReturnMarked', public.lifetime_stat(
      'people_lend_borrow_return_marked'),
    'peopleLendBorrowReturned', public.lifetime_stat(
      'people_lend_borrow_returned'),
    'peopleLendBorrowPostsClosed', public.lifetime_stat(
      'people_lend_borrow_posts_closed'),
    'peopleLendBorrowPostsDeleted', public.lifetime_stat(
      'people_lend_borrow_posts_deleted'),
    'peopleLendBorrowBoardViews', public.lifetime_stat(
      'people_lend_borrow_board_views'),
    'peopleLendBorrowBoardViewsToday', public.daily_stat(
      'people_lend_borrow_board_views'));
end;
$$;
revoke all on function public.admin_people_lend_borrow_stats()
  from public, anon;
grant execute on function public.admin_people_lend_borrow_stats()
  to authenticated;

-- Count one resource request category filter use; never
-- which category.
create or replace function
  public.record_academics_resource_request_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.academics_resource_requests_category_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_resource_request_category_filter_uses');
  perform public.bump_daily_stat(
    'academics_resource_request_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_resource_request_category_filter()
  from public, anon;
grant execute on function
  public.record_academics_resource_request_category_filter()
  to authenticated;

create or replace function
  public.admin_academics_resource_request_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'resourceRequestCategoryFilterUses', public.lifetime_stat(
      'academics_resource_request_category_filter_uses'),
    'resourceRequestCategoryFilterUsesToday', public.daily_stat(
      'academics_resource_request_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_resource_request_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_resource_request_category_filter_stats()
  to authenticated;

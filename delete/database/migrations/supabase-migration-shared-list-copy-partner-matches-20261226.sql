-- Messages shared list (v544 BIG) + People copy partner
-- matches (v544 SMALL). A shared checklist lives on one
-- conversation: every participant (both people in a direct
-- chat, all members of a group) can add, check, uncheck and
-- delete items, with the @username of who added each item.
-- Only participants can read it (RLS + RPC checks), blocked
-- direct pairs cannot add or check, and Admin sees counts
-- only, never item text. Copy partner matches is clipboard-
-- only on the device; the server only records counts clamped
-- to the person's real mutual matches, never who matched or
-- the reasons. Lifetime counters only ever grow. Limits
-- mirror MESSAGES.sharedList / PEOPLE.studyGroup.matching.copy
-- in config.js.

insert into public.site_settings (key, value) values
  ('private_message_shared_list_enabled', 'true'),
  ('people_study_partner_matching_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_shared_list_items_added', 0),
  ('message_shared_list_items_checked', 0),
  ('people_study_partner_match_copies', 0),
  ('people_study_partner_match_copy_matches', 0)
on conflict (stat_key) do nothing;

create table if not exists public.direct_message_shared_list_items (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.direct_conversations (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 200),
  is_done boolean not null default false,
  added_by uuid not null references auth.users (id) on delete cascade,
  done_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists direct_message_shared_list_items_conv_idx
  on public.direct_message_shared_list_items
    (conversation_id, is_done, created_at);

alter table public.direct_message_shared_list_items
  enable row level security;
alter table public.direct_message_shared_list_items
  replica identity full;
revoke all on public.direct_message_shared_list_items
  from public, anon, authenticated;
grant select on public.direct_message_shared_list_items
  to authenticated;
drop policy if exists "Participants read shared list"
  on public.direct_message_shared_list_items;
create policy "Participants read shared list"
  on public.direct_message_shared_list_items
  for select to authenticated
  using (public.can_access_conversation(conversation_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'direct_message_shared_list_items') then
    alter publication supabase_realtime
      add table public.direct_message_shared_list_items;
  end if;
end $$;

create or replace function public.message_shared_list_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('private_message_shared_list_enabled',
                  'private_messages_enabled')
      and value = 'false');
$$;
revoke all on function public.message_shared_list_enabled()
  from public, anon, authenticated;

-- True when a direct pair has blocked each other either way;
-- groups are never blocked this way.
create or replace function public.message_shared_list_blocked(
  p_conversation_id uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.direct_conversations c
    join public.user_blocks b
      on (b.blocker_id = c.user_one and b.blocked_id = c.user_two)
      or (b.blocker_id = c.user_two and b.blocked_id = c.user_one)
    where c.id = p_conversation_id and c.kind = 'direct');
$$;
revoke all on function public.message_shared_list_blocked(uuid)
  from public, anon, authenticated;

create or replace function public.shared_list_item_json(
  p_item public.direct_message_shared_list_items, p_me uuid)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_item.id,
    'body', p_item.body,
    'isDone', p_item.is_done,
    'addedByUsername', (select p.username
      from public.user_profiles p where p.id = p_item.added_by),
    'addedByMe', p_item.added_by = p_me,
    'doneByUsername', (select p.username
      from public.user_profiles p where p.id = p_item.done_by),
    'createdAt', p_item.created_at);
$$;
revoke all on function
  public.shared_list_item_json(
    public.direct_message_shared_list_items, uuid)
  from public, anon, authenticated;

create or replace function public.my_message_shared_list(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_list_enabled() then
    return jsonb_build_object('enabled', false, 'items', '[]'::jsonb);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not available';
  end if;
  return jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      select jsonb_agg(
        public.shared_list_item_json(i, v_me)
        order by i.is_done asc, i.created_at asc)
      from public.direct_message_shared_list_items i
      where i.conversation_id = p_conversation_id), '[]'::jsonb));
end; $$;
revoke all on function public.my_message_shared_list(uuid)
  from public, anon;
grant execute on function public.my_message_shared_list(uuid)
  to authenticated;

create or replace function public.add_message_shared_list_item(
  p_conversation_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := btrim(regexp_replace(
    coalesce(p_body, ''), '\s+', ' ', 'g'));
  v_item public.direct_message_shared_list_items;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_list_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not public.can_access_conversation(p_conversation_id)
     or public.message_shared_list_blocked(p_conversation_id)
     or char_length(v_body) < 1 or char_length(v_body) > 200 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.direct_message_shared_list_items
    (conversation_id, body, added_by)
  values (p_conversation_id, v_body, v_me)
  returning * into v_item;
  perform public.bump_lifetime_stat(
    'message_shared_list_items_added');
  perform public.bump_daily_stat(
    'message_shared_list_items_added');
  return jsonb_build_object('ok', true,
    'item', public.shared_list_item_json(v_item, v_me));
end; $$;
revoke all on function
  public.add_message_shared_list_item(uuid, text)
  from public, anon;
grant execute on function
  public.add_message_shared_list_item(uuid, text)
  to authenticated;

-- Checking needs the feature on and no block; unchecking
-- always works for a participant so a list can be undone.
create or replace function public.set_message_shared_list_item_done(
  p_item_id uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item public.direct_message_shared_list_items;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_item
    from public.direct_message_shared_list_items i
   where i.id = p_item_id;
  if not found
     or not public.can_access_conversation(v_item.conversation_id) then
    return jsonb_build_object('ok', false);
  end if;
  if coalesce(p_done, false) and not v_item.is_done then
    if not public.message_shared_list_enabled() then
      return jsonb_build_object('ok', false, 'enabled', false);
    end if;
    if public.message_shared_list_blocked(v_item.conversation_id) then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  if v_item.is_done is distinct from coalesce(p_done, false) then
    update public.direct_message_shared_list_items i
       set is_done = coalesce(p_done, false),
           done_by = case when coalesce(p_done, false)
             then v_me else null end,
           updated_at = now()
     where i.id = p_item_id
    returning * into v_item;
    if v_item.is_done then
      perform public.bump_lifetime_stat(
        'message_shared_list_items_checked');
      perform public.bump_daily_stat(
        'message_shared_list_items_checked');
    end if;
  end if;
  return jsonb_build_object('ok', true,
    'item', public.shared_list_item_json(v_item, v_me));
end; $$;
revoke all on function
  public.set_message_shared_list_item_done(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_message_shared_list_item_done(uuid, boolean)
  to authenticated;

-- Deleting always works for a participant, feature on or off.
create or replace function public.delete_message_shared_list_item(
  p_item_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_conversation uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select i.conversation_id into v_conversation
    from public.direct_message_shared_list_items i
   where i.id = p_item_id;
  if not found
     or not public.can_access_conversation(v_conversation) then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.direct_message_shared_list_items i
   where i.id = p_item_id;
  return jsonb_build_object('ok', true);
end; $$;
revoke all on function public.delete_message_shared_list_item(uuid)
  from public, anon;
grant execute on function public.delete_message_shared_list_item(uuid)
  to authenticated;

create or replace function public.admin_message_shared_list_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageSharedListChatsNow', (select count(distinct conversation_id)
      from public.direct_message_shared_list_items),
    'messageSharedListItemsNow', (select count(*)
      from public.direct_message_shared_list_items),
    'messageSharedListDoneNow', (select count(*)
      from public.direct_message_shared_list_items where is_done),
    'messageSharedListItemsAdded',
      public.lifetime_stat('message_shared_list_items_added'),
    'messageSharedListItemsAddedToday',
      public.daily_stat('message_shared_list_items_added'),
    'messageSharedListItemsChecked',
      public.lifetime_stat('message_shared_list_items_checked'));
end; $$;
revoke all on function public.admin_message_shared_list_stats()
  from public, anon;
grant execute on function public.admin_message_shared_list_stats()
  to authenticated;

-- Copy partner matches: clipboard-only, count-only. The
-- match count clamps to the person's real mutual matches
-- (both opted in, a shared subject, blocked excluded).
create or replace function
  public.people_study_partner_matching_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_study_partner_matching_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'people_study_partner_matching_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_study_partner_matching_copy_enabled()
  from public, anon, authenticated;

create or replace function public.record_people_copy_partner_matches(
  p_count integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects jsonb := '[]'::jsonb;
  v_real integer := 0;
  v_count integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_study_partner_matching_copy_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select g.subjects into v_subjects
    from public.people_study_group_profiles g
   where g.user_id = v_me and g.opt_in;
  if v_subjects is null
     or jsonb_array_length(v_subjects) = 0 then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_real
    from public.people_study_group_profiles g
    join public.user_profiles p on p.id = g.user_id
   where g.user_id <> v_me and g.opt_in
     and p.is_active = true and p.is_discoverable = true
     and p.username is not null
     and exists (
       select 1 from jsonb_array_elements_text(v_subjects) mine
       join jsonb_array_elements_text(g.subjects) theirs
         on lower(theirs) = lower(mine))
     and not exists (select 1 from public.user_blocks b
       where (b.blocker_id = v_me and b.blocked_id = g.user_id)
          or (b.blocker_id = g.user_id and b.blocked_id = v_me));
  v_count := least(greatest(coalesce(p_count, 0), 0), v_real);
  if v_count < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_study_partner_match_copies');
  perform public.bump_daily_stat(
    'people_study_partner_match_copies');
  perform public.bump_lifetime_stat(
    'people_study_partner_match_copy_matches', v_count);
  return jsonb_build_object('ok', true, 'matches', v_count);
end; $$;
revoke all on function
  public.record_people_copy_partner_matches(integer)
  from public, anon;
grant execute on function
  public.record_people_copy_partner_matches(integer)
  to authenticated;

create or replace function
  public.admin_people_copy_partner_matches_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peoplePartnerMatchCopies',
      public.lifetime_stat('people_study_partner_match_copies'),
    'peoplePartnerMatchCopiesToday',
      public.daily_stat('people_study_partner_match_copies'),
    'peoplePartnerMatchCopyMatches',
      public.lifetime_stat(
        'people_study_partner_match_copy_matches'));
end; $$;
revoke all on function
  public.admin_people_copy_partner_matches_stats()
  from public, anon;
grant execute on function
  public.admin_people_copy_partner_matches_stats()
  to authenticated;

notify pgrst, 'reload schema';

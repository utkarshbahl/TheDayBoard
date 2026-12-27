-- Messages group announcements (v597 BIG) + Home layout
-- presets (v597 SMALL). A group admin or the creator
-- posts a plain announcement (title, body, optional
-- expiry date) pinned in the group thread; participants
-- acknowledge it and the poster/admins see who
-- acknowledged by @username (functional list only, no
-- aggregate count shown). Edit/expire/delete by the
-- poster or an admin/creator; expired announcements
-- stay in the group's history. Participant-only reads
-- (RLS), RPC-only writes, Admin counts only, never the
-- text, no reminders. Existing groups keep working for
-- blocked pairs, as with group messages. Presets apply
-- central order/hidden sets through the existing Home
-- layout save path; only a count of uses is recorded,
-- never which preset. Lifetime counters only grow.
-- Bounds mirror MESSAGES.groupAnnouncements and
-- HOME.panelLayout.presets.

insert into public.site_settings (key, value) values
  ('private_message_group_announcements_enabled', 'true'),
  ('home_panel_layout_presets_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('message_group_announcement_views', 0),
  ('message_group_announcements_posted', 0),
  ('message_group_announcement_edits', 0),
  ('message_group_announcement_expires', 0),
  ('message_group_announcement_deletes', 0),
  ('message_group_announcement_acks', 0),
  ('home_panel_layout_preset_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.message_group_announcements (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.direct_conversations (id)
    on delete cascade,
  posted_by uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 80),
  body text not null
    check (char_length(trim(body)) between 1 and 1000),
  expires_on date,
  expired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  message_group_announcements_conversation_idx
  on public.message_group_announcements
  (conversation_id, created_at desc);
create table if not exists
  public.message_group_announcement_acks (
  announcement_id uuid not null
    references public.message_group_announcements (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  acked_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

create or replace function
  public.message_group_announcements_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in (
      'private_message_group_announcements_enabled',
      'private_message_groups_enabled',
      'private_messages_enabled')
      and value = 'false');
$$;
revoke all on function
  public.message_group_announcements_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_panel_layout_presets_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_panel_layout_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_panel_layout_presets_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_panel_layout_presets_enabled()
  from public, anon, authenticated;

-- Own role in that group, or null for non-participants
-- and direct chats.
create or replace function
  public.message_group_announcement_role(
    p_conversation uuid, p_user uuid)
returns text language sql stable security definer
set search_path = '' as $$
  select m.role
  from public.direct_conversations c
  join public.conversation_members m
    on m.conversation_id = c.id and m.user_id = p_user
  where c.id = p_conversation and c.kind = 'group';
$$;
revoke all on function
  public.message_group_announcement_role(uuid, uuid)
  from public, anon, authenticated;

-- Creator always; admins while group admins are on,
-- matching the existing group role powers.
create or replace function
  public.message_group_announcement_can_post(
    p_conversation uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select case
    public.message_group_announcement_role(
      p_conversation, p_user)
    when 'creator' then true
    when 'admin' then not exists (
      select 1 from public.site_settings
      where key = 'private_message_group_admins_enabled'
        and value = 'false')
    else false end;
$$;
revoke all on function
  public.message_group_announcement_can_post(uuid, uuid)
  from public, anon, authenticated;

create or replace function
  public.message_group_announcement_conversation(
    p_announcement uuid)
returns uuid language sql stable security definer
set search_path = '' as $$
  select conversation_id
  from public.message_group_announcements
  where id = p_announcement;
$$;
revoke all on function
  public.message_group_announcement_conversation(uuid)
  from public, anon, authenticated;

-- Active until expired by hand or past its expiry date
-- (the expiry date itself still counts as pinned).
create or replace function
  public.message_group_announcement_active(
    p_expires_on date, p_expired_at timestamptz)
returns boolean language sql stable security definer
set search_path = '' as $$
  select p_expired_at is null
    and (p_expires_on is null
      or p_expires_on >=
        (now() at time zone 'Asia/Kolkata')::date);
$$;
revoke all on function
  public.message_group_announcement_active(date, timestamptz)
  from public, anon, authenticated;

alter table public.message_group_announcements
  enable row level security;
alter table public.message_group_announcements
  replica identity full;
alter table public.message_group_announcement_acks
  enable row level security;
alter table public.message_group_announcement_acks
  replica identity full;
revoke all on public.message_group_announcements
  from public, anon, authenticated;
revoke all on public.message_group_announcement_acks
  from public, anon, authenticated;
grant select on public.message_group_announcements
  to authenticated;
grant select on public.message_group_announcement_acks
  to authenticated;
-- RLS policies call these helpers as the signed-in
-- person, so they need execute (participant check only,
-- no data beyond a yes/no for their own groups).
grant execute on function
  public.is_group_plan_participant(uuid, uuid)
  to authenticated;
grant execute on function
  public.message_group_announcement_conversation(uuid)
  to authenticated;
drop policy if exists "Group participants only"
  on public.message_group_announcements;
create policy "Group participants only"
  on public.message_group_announcements
  for select to authenticated
  using (public.is_group_plan_participant(
    conversation_id, (select auth.uid())));
drop policy if exists "Group participants only"
  on public.message_group_announcement_acks;
create policy "Group participants only"
  on public.message_group_announcement_acks
  for select to authenticated
  using (public.is_group_plan_participant(
    public.message_group_announcement_conversation(
      announcement_id),
    (select auth.uid())));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_group_announcements') then
    alter publication supabase_realtime
      add table public.message_group_announcements;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_group_announcement_acks')
  then
    alter publication supabase_realtime
      add table public.message_group_announcement_acks;
  end if;
end $$;

create or replace function
  public.message_group_announcement_valid(
    p_title text, p_body text, p_expires_on date)
returns boolean language sql stable security definer
set search_path = '' as $$
  select char_length(trim(coalesce(p_title, '')))
      between 1 and 80
    and char_length(trim(coalesce(p_body, '')))
      between 1 and 1000
    and (p_expires_on is null
      or (p_expires_on >=
            (now() at time zone 'Asia/Kolkata')::date
          and p_expires_on <=
            (now() at time zone 'Asia/Kolkata')::date
            + 366));
$$;
revoke all on function
  public.message_group_announcement_valid(text, text, date)
  from public, anon, authenticated;

-- Pinned first, then history, newest first in each.
-- The acknowledged-by list goes only to the poster and
-- admins/creator; everyone else sees only their own
-- acknowledgement state. No aggregate count anywhere.
create or replace function
  public.my_message_group_announcements(
    p_conversation_id uuid,
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_can_post boolean;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_group_announcements_enabled() then
    return jsonb_build_object('enabled', false,
      'canPost', false, 'announcements', '[]'::jsonb);
  end if;
  if not public.is_group_plan_participant(
      p_conversation_id, v_me) then
    raise exception 'Conversation not available';
  end if;
  v_can_post := public.message_group_announcement_can_post(
    p_conversation_id, v_me);
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'message_group_announcement_views');
    perform public.bump_daily_stat(
      'message_group_announcement_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'canPost', v_can_post,
    'myRole', public.message_group_announcement_role(
      p_conversation_id, v_me),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'title', a.title,
        'body', a.body,
        'username', p.username,
        'isMine', a.posted_by = v_me,
        'canManage', a.posted_by = v_me or v_can_post,
        'expiresOn', case when a.expires_on is null
          then null
          else to_char(a.expires_on, 'YYYY-MM-DD') end,
        'expiredAt', a.expired_at,
        'status', case when
          public.message_group_announcement_active(
            a.expires_on, a.expired_at)
          then 'active' else 'expired' end,
        'createdAt', a.created_at,
        'updatedAt', a.updated_at,
        'ackedByMe', exists (
          select 1
          from public.message_group_announcement_acks k
          where k.announcement_id = a.id
            and k.user_id = v_me),
        'ackedUsernames', case
          when a.posted_by = v_me or v_can_post then
            coalesce((
              select jsonb_agg(ap.username
                order by k.acked_at)
              from public.message_group_announcement_acks k
              left join public.user_profiles ap
                on ap.id = k.user_id
              where k.announcement_id = a.id),
              '[]'::jsonb)
          else '[]'::jsonb end)
        order by
          public.message_group_announcement_active(
            a.expires_on, a.expired_at) desc,
          a.created_at desc)
      from public.message_group_announcements a
      left join public.user_profiles p
        on p.id = a.posted_by
      where a.conversation_id = p_conversation_id),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_message_group_announcements(uuid, boolean)
  from public, anon;
grant execute on function
  public.my_message_group_announcements(uuid, boolean)
  to authenticated;

create or replace function
  public.post_message_group_announcement(
    p_conversation_id uuid, p_title text, p_body text,
    p_expires_on date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_group_announcements_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if not public.message_group_announcement_can_post(
      p_conversation_id, v_me)
      or not public.message_group_announcement_valid(
        p_title, p_body, p_expires_on) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_group_announcements
    (conversation_id, posted_by, title, body, expires_on)
  values (p_conversation_id, v_me, trim(p_title),
    trim(p_body), p_expires_on)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'message_group_announcements_posted');
  perform public.bump_daily_stat(
    'message_group_announcements_posted');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.post_message_group_announcement(
    uuid, text, text, date)
  from public, anon;
grant execute on function
  public.post_message_group_announcement(
    uuid, text, text, date)
  to authenticated;

-- Poster or admin/creator manages an announcement.
create or replace function
  public.message_group_announcement_can_manage(
    p_announcement uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.message_group_announcements a
    where a.id = p_announcement
      and (a.posted_by = p_user
        or public.message_group_announcement_can_post(
          a.conversation_id, p_user)));
$$;
revoke all on function
  public.message_group_announcement_can_manage(uuid, uuid)
  from public, anon, authenticated;

create or replace function
  public.edit_message_group_announcement(
    p_announcement uuid, p_title text, p_body text,
    p_expires_on date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_group_announcements_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if not public.message_group_announcement_can_manage(
      p_announcement, v_me)
      or not public.message_group_announcement_valid(
        p_title, p_body, p_expires_on) then
    return jsonb_build_object('ok', false);
  end if;
  update public.message_group_announcements
  set title = trim(p_title), body = trim(p_body),
      expires_on = p_expires_on, updated_at = now()
  where id = p_announcement;
  perform public.bump_lifetime_stat(
    'message_group_announcement_edits');
  perform public.bump_daily_stat(
    'message_group_announcement_edits');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.edit_message_group_announcement(
    uuid, text, text, date)
  from public, anon;
grant execute on function
  public.edit_message_group_announcement(
    uuid, text, text, date)
  to authenticated;

create or replace function
  public.expire_message_group_announcement(
    p_announcement uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_changed int;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_group_announcements_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if not public.message_group_announcement_can_manage(
      p_announcement, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  update public.message_group_announcements
  set expired_at = now(), updated_at = now()
  where id = p_announcement
    and public.message_group_announcement_active(
      expires_on, expired_at);
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    perform public.bump_lifetime_stat(
      'message_group_announcement_expires');
    perform public.bump_daily_stat(
      'message_group_announcement_expires');
  end if;
  return jsonb_build_object('ok', true,
    'expired', v_changed > 0);
end;
$$;
revoke all on function
  public.expire_message_group_announcement(uuid)
  from public, anon;
grant execute on function
  public.expire_message_group_announcement(uuid)
  to authenticated;

-- Deleting still works while announcements are off, so
-- an announcement can never be trapped on.
create or replace function
  public.delete_message_group_announcement(
    p_announcement uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_changed int;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_group_announcement_can_manage(
      p_announcement, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.message_group_announcements
  where id = p_announcement;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    perform public.bump_lifetime_stat(
      'message_group_announcement_deletes');
    perform public.bump_daily_stat(
      'message_group_announcement_deletes');
  end if;
  return jsonb_build_object('ok', v_changed > 0);
end;
$$;
revoke all on function
  public.delete_message_group_announcement(uuid)
  from public, anon;
grant execute on function
  public.delete_message_group_announcement(uuid)
  to authenticated;

-- Any participant acknowledges a pinned announcement;
-- acknowledging again changes nothing and is not
-- counted twice.
create or replace function
  public.ack_message_group_announcement(
    p_announcement uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_inserted int;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_group_announcements_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if not exists (
      select 1 from public.message_group_announcements a
      where a.id = p_announcement
        and public.is_group_plan_participant(
          a.conversation_id, v_me)
        and public.message_group_announcement_active(
          a.expires_on, a.expired_at)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_group_announcement_acks
    (announcement_id, user_id)
  values (p_announcement, v_me)
  on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 then
    perform public.bump_lifetime_stat(
      'message_group_announcement_acks');
    perform public.bump_daily_stat(
      'message_group_announcement_acks');
  end if;
  return jsonb_build_object('ok', true,
    'already', v_inserted = 0);
end;
$$;
revoke all on function
  public.ack_message_group_announcement(uuid)
  from public, anon;
grant execute on function
  public.ack_message_group_announcement(uuid)
  to authenticated;

create or replace function
  public.admin_message_group_announcement_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupAnnouncementViews', public.lifetime_stat(
      'message_group_announcement_views'),
    'groupAnnouncementViewsToday', public.daily_stat(
      'message_group_announcement_views'),
    'groupAnnouncementsPosted', public.lifetime_stat(
      'message_group_announcements_posted'),
    'groupAnnouncementsPostedToday', public.daily_stat(
      'message_group_announcements_posted'),
    'groupAnnouncementEdits', public.lifetime_stat(
      'message_group_announcement_edits'),
    'groupAnnouncementExpires', public.lifetime_stat(
      'message_group_announcement_expires'),
    'groupAnnouncementDeletes', public.lifetime_stat(
      'message_group_announcement_deletes'),
    'groupAnnouncementAcks', public.lifetime_stat(
      'message_group_announcement_acks'),
    'groupAnnouncementAcksToday', public.daily_stat(
      'message_group_announcement_acks'),
    'groupAnnouncementsNow', (select count(*)
      from public.message_group_announcements),
    'groupAnnouncementsActiveNow', (select count(*)
      from public.message_group_announcements a
      where public.message_group_announcement_active(
        a.expires_on, a.expired_at)),
    'groupAnnouncementAcksNow', (select count(*)
      from public.message_group_announcement_acks));
end;
$$;
revoke all on function
  public.admin_message_group_announcement_stats()
  from public, anon;
grant execute on function
  public.admin_message_group_announcement_stats()
  to authenticated;

-- Count one preset use; never which preset was picked.
create or replace function
  public.record_home_panel_layout_preset()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.home_panel_layout_presets_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'home_panel_layout_preset_uses');
  perform public.bump_daily_stat(
    'home_panel_layout_preset_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_home_panel_layout_preset()
  from public, anon;
grant execute on function
  public.record_home_panel_layout_preset()
  to authenticated;

create or replace function
  public.admin_home_panel_layout_preset_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'panelLayoutPresetUses', public.lifetime_stat(
      'home_panel_layout_preset_uses'),
    'panelLayoutPresetUsesToday', public.daily_stat(
      'home_panel_layout_preset_uses'));
end;
$$;
revoke all on function
  public.admin_home_panel_layout_preset_stats()
  from public, anon;
grant execute on function
  public.admin_home_panel_layout_preset_stats()
  to authenticated;

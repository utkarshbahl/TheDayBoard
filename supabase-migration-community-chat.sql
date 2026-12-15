-- Community chat for TheDayBoard. Run once in the Supabase SQL Editor.
-- Students need an active signed-in profile to post. Messages stop being visible
-- after four hours; expired rows are also cleaned up on the next post.

alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;

alter table public.site_section_visibility
  add constraint site_section_visibility_section_key_check
  check (section_key in (
    'laundry', 'mess', 'bus', 'curriculum', 'placements', 'campus-map',
    'clubs', 'surveys', 'eateries', 'study', 'study-board', 'countdowns',
    'ai-chat', 'community-chat', 'auth'
  ));

insert into public.site_section_visibility (section_key, is_public)
values ('community-chat', true)
on conflict (section_key) do nothing;

insert into public.site_settings (key, value)
values ('community_chat_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.community_chat_messages (
  id bigint generated always as identity primary key,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  message text not null check (char_length(message) between 1 and 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '4 hours')
);

create index if not exists community_chat_messages_created_idx
  on public.community_chat_messages (created_at desc);
create index if not exists community_chat_messages_expiry_idx
  on public.community_chat_messages (expires_at);

alter table public.community_chat_messages enable row level security;
grant select, insert, delete on public.community_chat_messages to authenticated;
grant select on public.community_chat_messages to anon;
grant usage, select on sequence public.community_chat_messages_id_seq to authenticated;

drop policy if exists "Read live community chat" on public.community_chat_messages;
create policy "Read live community chat"
  on public.community_chat_messages for select
  using (
    expires_at > now()
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );

drop policy if exists "Active students can post to community chat" on public.community_chat_messages;
create policy "Active students can post to community chat"
  on public.community_chat_messages for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.user_profiles p
      where p.id = (select auth.uid()) and coalesce(p.is_active, true) = true
    )
    and exists (
      select 1 from public.site_settings s
      where s.key = 'community_chat_enabled' and s.value = 'true'
    )
    and exists (
      select 1 from public.site_section_visibility v
      where v.section_key = 'community-chat' and v.is_public = true
    )
  );

drop policy if exists "Admins can moderate community chat" on public.community_chat_messages;
create policy "Admins can moderate community chat"
  on public.community_chat_messages for delete to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.prepare_community_chat_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  profile_name text;
begin
  if new.author_id <> auth.uid() then
    raise exception 'You can only post as yourself.';
  end if;
  if not exists (
    select 1 from public.user_profiles p
    where p.id = auth.uid() and coalesce(p.is_active, true) = true
  ) then
    raise exception 'An active student profile is required to post.';
  end if;

  select coalesce(nullif(trim(p.display_name), ''), nullif(trim(p.username), ''), 'Student')
    into profile_name
  from public.user_profiles p where p.id = auth.uid();

  new.author_name := profile_name;
  new.message := trim(new.message);
  new.created_at := now();
  new.expires_at := now() + interval '4 hours';
  delete from public.community_chat_messages where expires_at <= now();
  return new;
end;
$$;

drop trigger if exists community_chat_message_prepare on public.community_chat_messages;
create trigger community_chat_message_prepare
  before insert on public.community_chat_messages
  for each row execute function public.prepare_community_chat_message();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'community_chat_messages'
  ) then
    alter publication supabase_realtime add table public.community_chat_messages;
  end if;
end $$;

notify pgrst, 'reload schema';

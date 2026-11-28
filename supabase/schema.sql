-- Personal assistant tables. Run once in your Supabase project's SQL Editor.
-- They use an "assistant_" prefix so they can share a project with other apps.
--
-- Access rule: every request must carry the header x-assistant-secret matching
-- the secret stored below. Replace CHANGE_ME with a long random string and put
-- the same value in Vercel as SUPABASE_DB_SECRET.

create schema if not exists assistant_private;
revoke all on schema assistant_private from public, anon, authenticated;

create table if not exists assistant_private.config (
  id boolean primary key default true check (id),
  secret text not null
);
insert into assistant_private.config (secret) values ('CHANGE_ME')
  on conflict (id) do nothing;

create or replace function public.assistant_authorized()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (current_setting('request.headers', true)::json ->> 'x-assistant-secret')
      = (select secret from assistant_private.config),
    false
  );
$$;
revoke all on function public.assistant_authorized() from public;
grant execute on function public.assistant_authorized() to anon, authenticated, service_role;

create table if not exists public.assistant_messages (
  id bigint generated always as identity primary key,
  chat_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists assistant_messages_chat_idx on public.assistant_messages (chat_id, id desc);

create table if not exists public.assistant_notes (
  id bigint generated always as identity primary key,
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.assistant_reminders (
  id bigint generated always as identity primary key,
  chat_id text not null,
  text text not null,
  due_at timestamptz not null,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists assistant_reminders_due_idx on public.assistant_reminders (due_at) where sent_at is null;

create table if not exists public.assistant_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['assistant_messages','assistant_notes','assistant_reminders','assistant_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists assistant_access on public.%I', t);
    execute format(
      'create policy assistant_access on public.%I for all to anon, authenticated using ((select public.assistant_authorized())) with check ((select public.assistant_authorized()))',
      t);
  end loop;
end $$;

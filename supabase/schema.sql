-- Optional: run this once in your Supabase project's SQL Editor
-- to give the Telegram bot long-term memory.

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  chat_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists messages_chat_id_id_idx on public.messages (chat_id, id desc);

-- Lock the table down: only the server (service role key) can read or write it.
alter table public.messages enable row level security;

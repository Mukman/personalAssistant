-- Optional: sends due reminders every minute using Supabase's free pg_cron.
-- Replace YOUR-APP and YOUR_CRON_SECRET (same value as CRON_SECRET in Vercel).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'assistant-reminders',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-APP.vercel.app/api/cron/reminders',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
    body := '{}'::jsonb
  );
  $$
);

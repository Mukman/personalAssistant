/**
 * Sends reminders that are due. Called every minute by a free Supabase
 * pg_cron job (see supabase/cron.sql), with the CRON_SECRET header.
 */
import { dbConfigured } from "@/lib/db";
import { safeEqual } from "@/lib/security";
import { dueReminders, markReminderSent } from "@/lib/store";
import { sendMessage } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request): Promise<Response> {
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-cron-secret");
  if (!safeEqual(auth, process.env.CRON_SECRET)) return new Response("Unauthorized", { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, error: "Database not configured" }, { status: 500 });

  const due = await dueReminders();
  let sent = 0;
  for (const r of due) {
    try {
      // Mark first so a slow Telegram call can't cause a double send.
      await markReminderSent(r.id);
      await sendMessage(r.chat_id, `⏰ Reminder: ${r.text}`);
      sent++;
    } catch (err) {
      console.error(`Reminder ${r.id} failed`, err);
    }
  }
  return Response.json({ ok: true, due: due.length, sent });
}

export const GET = handle;
export const POST = handle;

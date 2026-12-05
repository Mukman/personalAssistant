/**
 * Runs every minute from a free Supabase pg_cron job (see supabase/cron.sql),
 * with the CRON_SECRET header. It:
 *  - sends reminders that are due (Telegram + phone notifications)
 *  - schedules the next one for repeating reminders
 *  - sends the daily morning message at the chosen time
 */
import { after } from "next/server";
import { ask } from "@/lib/assistant";
import { dbConfigured } from "@/lib/db";
import { sendPush } from "@/lib/push";
import { safeEqual } from "@/lib/security";
import {
  addReminder,
  deleteSetting,
  dueReminders,
  getProfile,
  getReminderRepeats,
  getSetting,
  markReminderSent,
  nextOccurrence,
  setReminderRepeat,
  setSetting,
  localIso,
  type Profile,
} from "@/lib/store";
import { ownerChatId } from "@/lib/tools";
import { sendMessage } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

async function sendDueReminders(profile: Profile): Promise<number> {
  const due = await dueReminders();
  if (!due.length) return 0;
  const repeats = await getReminderRepeats();
  let sent = 0;
  for (const r of due) {
    try {
      // Mark first so a slow Telegram call can't cause a double send.
      await markReminderSent(r.id);
      const repeat = repeats.get(r.id);
      if (repeat) {
        const next = await addReminder(r.chat_id, r.text, nextOccurrence(new Date(r.due_at), repeat, profile.timezone));
        await setReminderRepeat(next.id, repeat);
        await deleteSetting(`repeat:${r.id}`);
      }
      await Promise.allSettled([sendMessage(r.chat_id, `⏰ Reminder: ${r.text}`), sendPush("⏰ Reminder", r.text)]);
      sent++;
    } catch (err) {
      console.error(`Reminder ${r.id} failed`, err);
    }
  }
  return sent;
}

/** Sends the morning message once a day, at (or up to 30 min after) the chosen time. */
async function maybeMorningBrief(profile: Profile): Promise<boolean> {
  const at = profile.morning_brief_time;
  const chatId = ownerChatId();
  if (!at || !chatId) return false;
  const local = localIso(new Date(), profile.timezone); // 2026-11-29T07:00:12+03:00
  const today = local.slice(0, 10);
  const nowMin = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
  const [h, m] = at.split(":").map(Number);
  const target = h * 60 + m;
  if (nowMin < target || nowMin > target + 30) return false;
  if ((await getSetting("brief_last_date")) === today) return false;
  await setSetting("brief_last_date", today); // claim it first: never send twice

  const brief = await ask(
    [],
    [
      "Write my short morning message for today. Use your tools:",
      "1) list_reminders and mention the ones due today (skip this part if none),",
      "2) get_weather for today in my city (from my profile or memories; skip if you don't know my city),",
      "3) list_tasks and mention tasks that are overdue or due today, plus high-priority ones (skip if none),",
      "4) web_search 3 short top news headlines relevant to me and my country,",
      "5) if I have job sources saved, get_jobs and list up to 5 of the newest matching jobs with their links (skip if none).",
      "Start with a warm good-morning greeting using my name. Keep it brief and easy to read on a phone.",
    ].join("\n"),
    { channel: "telegram", chatId },
  );
  await Promise.allSettled([sendMessage(chatId, brief), sendPush("☀️ Good morning", brief)]);
  return true;
}

async function handle(req: Request): Promise<Response> {
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-cron-secret");
  if (!safeEqual(auth, process.env.CRON_SECRET)) return new Response("Unauthorized", { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, error: "Database not configured" }, { status: 500 });

  const profile = await getProfile();
  const sent = await sendDueReminders(profile);
  // Writing the morning message can take a while (web searches), so it runs
  // after we answer: the database's caller only waits a few seconds.
  after(async () => {
    try {
      if (await maybeMorningBrief(profile)) console.log("Morning brief sent");
    } catch (err) {
      console.error("Morning brief failed", err);
    }
  });
  return Response.json({ ok: true, sent });
}

export const GET = handle;
export const POST = handle;

/**
 * One-time helper: open
 *   https://YOUR-APP.vercel.app/api/telegram/setup?secret=YOUR_TELEGRAM_WEBHOOK_SECRET
 * in a browser to connect your bot to this app. Safe to run again.
 */
import { safeEqual } from "@/lib/security";
import { setCommands, setWebhook } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

  if (!process.env.TELEGRAM_BOT_TOKEN || !secret) {
    return Response.json(
      { ok: false, error: "Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in Vercel, then redeploy." },
      { status: 500 },
    );
  }
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    return Response.json(
      { ok: false, error: "TELEGRAM_WEBHOOK_SECRET may only use letters, numbers, _ and -." },
      { status: 500 },
    );
  }
  if (!safeEqual(url.searchParams.get("secret"), secret)) {
    return Response.json({ ok: false, error: "Wrong or missing ?secret=" }, { status: 401 });
  }

  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const webhookUrl = `https://${host}/api/telegram`;
  try {
    await setWebhook(webhookUrl, secret);
    await setCommands();
    return Response.json({
      ok: true,
      message: "Your Telegram bot is connected! Open it in Telegram and send /start.",
      webhook: webhookUrl,
    });
  } catch (err) {
    return Response.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

/** Manage the web app's phone notifications. */
import type { PushSubscription } from "web-push";
import { isAppAuthorized } from "@/lib/auth";
import { addSubscription, pushConfigured, removeSubscription, sendPush } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const unauthorized = () => Response.json({ error: "Wrong password." }, { status: 401 });

export async function GET(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  return Response.json({ enabled: pushConfigured(), publicKey: process.env.VAPID_PUBLIC_KEY ?? null });
}

/** body: { subscription } to subscribe, or { test: true } to send a test notification. */
export async function POST(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  if (!pushConfigured()) return Response.json({ error: "Notifications are not set up on the server." }, { status: 400 });
  try {
    const body = (await req.json()) as { subscription?: PushSubscription; test?: boolean };
    if (body.test) {
      const sent = await sendPush("Test notification 👋", "Notifications work! Reminders will show up like this.");
      return Response.json({ sent });
    }
    await addSubscription(body.subscription as PushSubscription);
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Failed" }, { status: 400 });
  }
}

export async function DELETE(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: string };
  if (endpoint) await removeSubscription(endpoint);
  return Response.json({ ok: true });
}

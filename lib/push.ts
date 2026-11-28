/**
 * Free phone/desktop notifications for the web app (Web Push with VAPID keys).
 * Subscriptions are stored in the settings table under "push_subscriptions".
 */
import webpush, { type PushSubscription } from "web-push";
import { dbConfigured } from "./db";
import { getSetting, setSetting } from "./store";

const KEY = "push_subscriptions";

export function pushConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && dbConfigured());
}

function setup() {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || "https://personal-assistant.vercel.app",
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
}

async function load(): Promise<PushSubscription[]> {
  try {
    return JSON.parse((await getSetting(KEY)) ?? "[]") as PushSubscription[];
  } catch {
    return [];
  }
}

export async function addSubscription(sub: PushSubscription): Promise<void> {
  if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
    throw new Error("Invalid subscription");
  }
  const subs = (await load()).filter((s) => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  await setSetting(KEY, JSON.stringify(subs.slice(-10)));
}

export async function removeSubscription(endpoint: string): Promise<void> {
  await setSetting(KEY, JSON.stringify((await load()).filter((s) => s.endpoint !== endpoint)));
}

/** Send a notification to every subscribed device. Returns how many got it. */
export async function sendPush(title: string, body: string, url = "/"): Promise<number> {
  if (!pushConfigured()) return 0;
  setup();
  const subs = await load();
  if (!subs.length) return 0;
  const payload = JSON.stringify({ title, body: body.slice(0, 300), url });
  const dead: string[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(s, payload, { TTL: 3600 });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) dead.push(s.endpoint);
        else console.error("Push failed", code, err);
      }
    }),
  );
  if (dead.length) await setSetting(KEY, JSON.stringify(subs.filter((s) => !dead.includes(s.endpoint))));
  return sent;
}

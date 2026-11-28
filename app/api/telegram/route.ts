/**
 * Telegram webhook. Telegram sends every new message here (POST).
 * Set it up once by opening /api/telegram/setup?secret=YOUR_SECRET
 */
import { ask, AssistantError } from "@/lib/assistant";
import { addMessages, clearHistory, getHistory } from "@/lib/memory";
import { safeEqual } from "@/lib/security";
import { sendMessage, sendTyping } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface TelegramUpdate {
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string };
    text?: string;
    caption?: string;
  };
}

function allowedUsers(): Set<string> | null {
  const raw = process.env.ALLOWED_TELEGRAM_USER_IDS?.trim();
  if (!raw) return null;
  return new Set(raw.split(/[\s,]+/).filter(Boolean));
}

const HELP = [
  "Just send me a message and I'll reply. I remember our recent conversation.",
  "",
  "Commands:",
  "/reset - forget our conversation and start fresh",
  "/myid - show your Telegram user id",
  "/help - show this message",
].join("\n");

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!safeEqual(req.headers.get("x-telegram-bot-api-secret-token"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await req.json()) as TelegramUpdate;
  } catch {
    return new Response("ok");
  }

  const msg = update.message;
  if (!msg) return new Response("ok");

  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  const text = (msg.text ?? msg.caption ?? "").trim();

  try {
    // /myid works for everyone so you can find your id before locking the bot down.
    if (/^\/myid(@\w+)?$/i.test(text)) {
      await sendMessage(chatId, `Your Telegram user id is: ${userId ?? "unknown"}`);
      return new Response("ok");
    }

    const allowed = allowedUsers();
    if (allowed && (!userId || !allowed.has(String(userId)))) {
      await sendMessage(chatId, "Sorry, this is a private assistant.");
      return new Response("ok");
    }

    if (/^\/start(@\w+)?/i.test(text)) {
      const name = msg.from?.first_name ? `, ${msg.from.first_name}` : "";
      await sendMessage(chatId, `Hi${name}! I'm your personal AI assistant.\n\n${HELP}`);
      return new Response("ok");
    }
    if (/^\/help(@\w+)?$/i.test(text)) {
      await sendMessage(chatId, HELP);
      return new Response("ok");
    }
    if (/^\/(reset|new|clear)(@\w+)?$/i.test(text)) {
      await clearHistory(String(chatId));
      await sendMessage(chatId, "Done. I've forgotten our conversation. What's next?");
      return new Response("ok");
    }

    if (!text) {
      await sendMessage(chatId, "For now I can only read text messages. Please type your question.");
      return new Response("ok");
    }

    // Telegram's "typing…" status fades after ~5s, so keep it alive while we wait.
    await sendTyping(chatId);
    const typing = setInterval(() => void sendTyping(chatId), 4500);
    let reply: string;
    try {
      const history = await getHistory(String(chatId));
      reply = await ask(history, text);
    } finally {
      clearInterval(typing);
    }
    await addMessages(String(chatId), [
      { role: "user", content: text },
      { role: "assistant", content: reply },
    ]);
    await sendMessage(chatId, reply, msg.message_id);
  } catch (err) {
    console.error("Telegram handler error", err);
    const friendly =
      err instanceof AssistantError ? err.userMessage : "Something went wrong on my side. Please try again.";
    await sendMessage(chatId, friendly).catch(() => {});
  }

  // Always answer 200 so Telegram doesn't keep re-sending the same message.
  return new Response("ok");
}

export async function GET(): Promise<Response> {
  return Response.json({ ok: true, info: "Telegram webhook endpoint. Telegram sends messages here with POST." });
}

/**
 * Telegram webhook. Telegram sends every new message here (POST).
 * Set it up once by opening /api/telegram/setup?secret=YOUR_SECRET
 */
import { after } from "next/server";
import { ask, AssistantError, type Attachment } from "@/lib/assistant";
import { addMessages, clearHistory, getHistory, maybeSummarize } from "@/lib/memory";
import { safeEqual } from "@/lib/security";
import { formatLocal, getProfile, listNotes, listTasks, listUpcomingReminders } from "@/lib/store";
import { downloadFile, MAX_DOWNLOAD_BYTES, sendMessage, sendRecording, sendTyping, sendVoice } from "@/lib/telegram";
import { speak } from "@/lib/tts";
import { fetchJobs, formatJobs } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

interface TgFile {
  file_id: string;
  file_size?: number;
  mime_type?: string;
  file_name?: string;
}

interface TelegramUpdate {
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string };
    text?: string;
    caption?: string;
    voice?: TgFile;
    audio?: TgFile;
    video_note?: TgFile;
    photo?: TgFile[];
    document?: TgFile;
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
  "I can also:",
  "• remember things: \"remember my sister's birthday is 12 March\"",
  "• remind you: \"remind me to call mum at 6pm\"",
  "• search the web: \"what's the weather in Nairobi today?\"",
  "• understand voice messages, photos, PDFs and documents",
  "• change my personality: \"call me Mukk and be more casual\"",
  "• repeat reminders: \"remind me every Monday at 8am to plan my week\"",
  "• send a morning message: \"send me a morning brief at 7:00\"",
  "• show the latest jobs from your Telegram job channels: \"use @channelname for jobs, only network engineer\", then /jobs",
  "• keep a to-do list: \"add renew passport to my list for Friday\", \"what's on my list?\", \"done with 2\"",
  "• read links and summarise YouTube videos: just paste the link",
  "• save phone contacts: \"save Abebe as 0911 22 33 44\", then \"call Abebe\" gives you a number to tap (the web app can open the call and apps like WhatsApp for you)",
  "• weather forecasts, currency conversion (\"100 USD in ETB\") and exact maths",
  "• remember long chats: older messages are summarised instead of forgotten",
  "• answer by voice when you send me a voice message (\"always reply with voice\" / \"stop voice replies\")",
  "",
  "Commands:",
  "/memory - what I remember about you",
  "/reminders - upcoming reminders",
  "/tasks - your to-do list",
  "/jobs - latest jobs (add words to filter: /jobs network)",
  "/reset - forget our recent conversation",
  "/myid - show your Telegram user id",
  "/help - show this message",
].join("\n");

const READABLE = /^(image\/|application\/pdf$|text\/|audio\/|application\/(json|xml|rtf)$)/;

/** Work out which file (if any) the message carries and how to describe it. */
function pickFile(msg: NonNullable<TelegramUpdate["message"]>): { file: TgFile; mimeType: string; label: string } | null {
  if (msg.voice) return { file: msg.voice, mimeType: msg.voice.mime_type || "audio/ogg", label: "[voice message]" };
  if (msg.audio) return { file: msg.audio, mimeType: msg.audio.mime_type || "audio/mpeg", label: "[audio]" };
  if (msg.photo?.length) {
    // Telegram sends several sizes; take the largest.
    return { file: msg.photo[msg.photo.length - 1], mimeType: "image/jpeg", label: "[photo]" };
  }
  if (msg.document) {
    const mime = msg.document.mime_type || "application/octet-stream";
    return { file: msg.document, mimeType: mime, label: `[file: ${msg.document.file_name ?? "document"}]` };
  }
  return null;
}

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
      const profile = await getProfile();
      const name = profile.user_name || msg.from?.first_name;
      await sendMessage(chatId, `Hi${name ? `, ${name}` : ""}! I'm ${profile.assistant_name}, your personal AI assistant.\n\n${HELP}`);
      return new Response("ok");
    }
    if (/^\/help(@\w+)?$/i.test(text)) {
      await sendMessage(chatId, HELP);
      return new Response("ok");
    }
    if (/^\/(reset|new|clear)(@\w+)?$/i.test(text)) {
      await clearHistory(String(chatId));
      await sendMessage(chatId, "Done. I've cleared our recent conversation (your saved memories are kept). What's next?");
      return new Response("ok");
    }
    if (/^\/memory(@\w+)?$/i.test(text)) {
      const notes = await listNotes(100);
      await sendMessage(
        chatId,
        notes.length
          ? `Here's what I remember:\n\n${notes.reverse().map((n) => `• ${n.content}`).join("\n")}\n\nTo remove something, just say "forget ..."`
          : "I haven't saved anything yet. Tell me something like \"remember that I like my coffee black\".",
      );
      return new Response("ok");
    }
    const jobsCmd = text.match(/^\/jobs(?:@\w+)?(?:\s+([\s\S]+))?$/i);
    if (jobsCmd) {
      const profile = await getProfile();
      await sendTyping(chatId);
      const extra = jobsCmd[1]?.trim();
      const keywords = extra ? (/^all$/i.test(extra) ? "" : extra) : profile.job_keywords;
      const result = await fetchJobs(profile.job_sources, keywords);
      await sendMessage(
        chatId,
        profile.job_sources
          ? formatJobs(result)
          : "Tell me which public Telegram job channels to watch, for example: \"use @channelname for jobs, only show network and IT jobs\". Then send /jobs.",
      );
      return new Response("ok");
    }
    if (/^\/(tasks|todo)(@\w+)?$/i.test(text)) {
      const tasks = await listTasks();
      await sendMessage(
        chatId,
        tasks.length
          ? `Your to-do list:\n\n${tasks
              .map((t) => `${t.id}. ${t.priority === "high" ? "❗ " : ""}${t.text}${t.due ? ` (due ${t.due})` : ""}`)
              .join("\n")}\n\nSay "done with 2" to tick one off.`
          : "Your to-do list is empty. Try \"add call the bank to my list\".",
      );
      return new Response("ok");
    }
    if (/^\/reminders(@\w+)?$/i.test(text)) {
      const [list, profile] = await Promise.all([listUpcomingReminders(), getProfile()]);
      await sendMessage(
        chatId,
        list.length
          ? `Upcoming reminders:\n\n${list.map((r) => `• ${formatLocal(new Date(r.due_at), profile.timezone)}: ${r.text}`).join("\n")}`
          : "No upcoming reminders. Try \"remind me to drink water in 30 minutes\".",
      );
      return new Response("ok");
    }

    // Files: voice notes, photos, PDFs and other documents.
    const picked = pickFile(msg);
    const attachments: Attachment[] = [];
    if (picked) {
      if (!READABLE.test(picked.mimeType)) {
        await sendMessage(chatId, "Sorry, I can't read that kind of file yet. Send a photo, PDF, text file or voice message.");
        return new Response("ok");
      }
      if ((picked.file.file_size ?? 0) > MAX_DOWNLOAD_BYTES) {
        await sendMessage(chatId, "That file is too big for me (Telegram limits bots to 20 MB).");
        return new Response("ok");
      }
    } else if (!text) {
      await sendMessage(chatId, "I can read text, voice messages, photos, PDFs and documents. Please send one of those.");
      return new Response("ok");
    }

    // Telegram's "typing…" status fades after ~5s, so keep it alive while we wait.
    await sendTyping(chatId);
    const typing = setInterval(() => void sendTyping(chatId), 4500);
    let reply: string;
    let userText = text;
    try {
      if (picked) {
        const { data } = await downloadFile(picked.file.file_id);
        attachments.push({ mimeType: picked.mimeType, data });
        userText = text ? `${picked.label} ${text}` : picked.label;
      }
      const history = await getHistory(String(chatId));
      reply = await ask(history, userText, { channel: "telegram", chatId: String(chatId), attachments });
    } finally {
      clearInterval(typing);
    }
    await addMessages(String(chatId), [
      { role: "user", content: userText },
      { role: "assistant", content: reply },
    ]);
    // Fold older messages into a running summary, after we've answered.
    after(() => maybeSummarize(String(chatId)).catch((err) => console.error("Summary failed", err)));

    // Voice-note reply: when the user spoke to us (auto) or always, if enabled.
    const voiceMode = (await getProfile()).voice_replies;
    const wantsVoice = voiceMode === "always" || (voiceMode !== "off" && Boolean(msg.voice || msg.video_note));
    if (wantsVoice) {
      await sendRecording(chatId);
      const mp3 = await speak(reply).catch(() => null);
      if (mp3) {
        try {
          await sendVoice(chatId, mp3, msg.message_id);
        } catch (err) {
          console.error("sendVoice failed", err);
        }
      }
    }
    await sendMessage(chatId, reply, wantsVoice ? undefined : msg.message_id);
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

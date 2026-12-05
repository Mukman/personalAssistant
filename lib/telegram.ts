/** Small helpers around the Telegram Bot API (no extra library needed). */

const LIMIT = 4096; // Telegram's maximum message length

async function call(method: string, body: Record<string, unknown>): Promise<unknown> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram ${method} failed: ${res.status} ${data.description ?? ""}`);
  }
  return data;
}

/** Split long text into Telegram-sized pieces, preferring line breaks. */
export function splitMessage(text: string, limit = LIMIT): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Turn common Markdown from the AI into clean plain text for Telegram. */
export function toPlainText(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*-]\s+/gm, "$1• ");
}

export async function sendMessage(chatId: number | string, text: string, replyTo?: number): Promise<void> {
  const pieces = splitMessage(toPlainText(text));
  for (let i = 0; i < pieces.length; i++) {
    await call("sendMessage", {
      chat_id: chatId,
      text: pieces[i],
      // Plain text on purpose: AI replies often contain characters that
      // break Telegram's Markdown parser.
      ...(i === 0 && replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
  }
}

export async function sendTyping(chatId: number | string): Promise<void> {
  await call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
}

export async function setWebhook(url: string, secret: string): Promise<unknown> {
  return call("setWebhook", {
    url,
    secret_token: secret,
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });
}

export async function setCommands(): Promise<void> {
  await call("setMyCommands", {
    commands: [
      { command: "start", description: "Say hello and see what I can do" },
      { command: "reset", description: "Forget our conversation and start fresh" },
      { command: "memory", description: "Show what I remember about you" },
      { command: "reminders", description: "Show upcoming reminders" },
      { command: "tasks", description: "Show your to-do list" },
      { command: "jobs", description: "Latest jobs from your job channels" },
      { command: "help", description: "How to use this assistant" },
      { command: "myid", description: "Show your Telegram user id" },
    ],
  }).catch((err) => console.error("setMyCommands failed", err));
}

/** Telegram bots can download files up to 20 MB. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

/** Download a file the user sent, returned as base64. */
export async function downloadFile(fileId: string): Promise<{ data: string; path: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const info = (await call("getFile", { file_id: fileId })) as { result?: { file_path?: string } };
  const path = info.result?.file_path;
  if (!path) throw new Error("Telegram did not return a file path");
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${path}`);
  if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { data: buf.toString("base64"), path };
}

/** Send an MP3 as a Telegram voice note. */
export async function sendVoice(chatId: number | string, mp3: Buffer, replyTo?: number): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("voice", new Blob([new Uint8Array(mp3)], { type: "audio/mpeg" }), "reply.mp3");
  if (replyTo) form.append("reply_parameters", JSON.stringify({ message_id: replyTo, allow_sending_without_reply: true }));
  const res = await fetch(`https://api.telegram.org/bot${token}/sendVoice`, { method: "POST", body: form });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!res.ok || !data.ok) throw new Error(`Telegram sendVoice failed: ${res.status} ${data.description ?? ""}`);
}

export async function sendRecording(chatId: number | string): Promise<void> {
  await call("sendChatAction", { chat_id: chatId, action: "record_voice" }).catch(() => {});
}

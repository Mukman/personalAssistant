/**
 * Conversation history for the Telegram bot.
 * Stored in Supabase when configured, otherwise in the server's memory
 * (which can be forgotten when the free server sleeps).
 * The web app keeps its history on the user's own device instead.
 */
import { generateText, MAX_HISTORY, type ChatMessage } from "./assistant";
import { db, dbConfigured } from "./db";
import { deleteSetting, getSummary, setSetting } from "./store";

const local = new Map<string, ChatMessage[]>();

export async function getHistory(chatId: string): Promise<ChatMessage[]> {
  if (!dbConfigured()) return local.get(chatId) ?? [];
  try {
    const rows = await db<ChatMessage[]>(
      `assistant_messages?chat_id=eq.${encodeURIComponent(chatId)}&select=role,content&order=id.desc&limit=${MAX_HISTORY}`,
    );
    return rows.reverse();
  } catch (err) {
    console.error("getHistory failed, falling back to memory", err);
    return local.get(chatId) ?? [];
  }
}

export async function addMessages(chatId: string, messages: ChatMessage[]): Promise<void> {
  local.set(chatId, [...(local.get(chatId) ?? []), ...messages].slice(-MAX_HISTORY));
  if (!dbConfigured()) return;
  try {
    await db("assistant_messages", {
      method: "POST",
      prefer: "return=minimal",
      body: messages.map((m) => ({ chat_id: chatId, role: m.role, content: m.content })),
    });
  } catch (err) {
    console.error("addMessages failed", err);
  }
}

export async function clearHistory(chatId: string): Promise<void> {
  local.delete(chatId);
  if (!dbConfigured()) return;
  try {
    await db(`assistant_messages?chat_id=eq.${encodeURIComponent(chatId)}`, { method: "DELETE" });
    await deleteSetting(`summary:${chatId}`);
  } catch (err) {
    console.error("clearHistory failed", err);
  }
}

/** Once this many messages pile up, the older ones are folded into a summary. */
const SUMMARIZE_AT = MAX_HISTORY * 2;
const MAX_SUMMARY_CHARS = 2500;

/**
 * Long conversations: instead of forgetting messages that scroll out of the
 * recent window, fold them into a short running summary that the assistant
 * always sees. Safe to call after every reply; it only works now and then.
 */
export async function maybeSummarize(chatId: string): Promise<void> {
  if (!dbConfigured()) return;
  const rows = await db<{ id: number; role: string; content: string }[]>(
    `assistant_messages?chat_id=eq.${encodeURIComponent(chatId)}&select=id,role,content&order=id.asc&limit=200`,
  );
  if (rows.length <= SUMMARIZE_AT) return;
  const old = rows.slice(0, rows.length - MAX_HISTORY);
  const previous = await getSummary(chatId);
  const transcript = old.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 1500)}`).join("\n");
  const summary = await generateText(
    [
      "Update the running summary of a conversation between a user and their personal assistant.",
      "Keep what matters later: topics discussed, decisions, open questions, plans, promises the assistant made, and details the user shared.",
      "Drop small talk. Write short bullet points, in English, at most 15 bullets. Reply with the summary only.",
      previous ? `\nCurrent summary:\n${previous}` : "",
      `\nNew messages to fold in:\n${transcript}`,
    ].join("\n"),
  );
  if (!summary) return; // try again next time; nothing is lost
  await setSetting(`summary:${chatId}`, summary.slice(0, MAX_SUMMARY_CHARS));
  await db(`assistant_messages?chat_id=eq.${encodeURIComponent(chatId)}&id=lte.${old[old.length - 1].id}`, { method: "DELETE" });
  console.log(`Summarised ${old.length} older messages for chat ${chatId}`);
}

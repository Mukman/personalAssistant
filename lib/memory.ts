/**
 * Conversation history for the Telegram bot.
 * Stored in Supabase when configured, otherwise in the server's memory
 * (which can be forgotten when the free server sleeps).
 * The web app keeps its history on the user's own device instead.
 */
import { MAX_HISTORY, type ChatMessage } from "./assistant";
import { db, dbConfigured } from "./db";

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
  } catch (err) {
    console.error("clearHistory failed", err);
  }
}

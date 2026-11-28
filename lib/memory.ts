/**
 * Conversation memory for the Telegram bot.
 *
 * - If SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set, history is stored
 *   in a free Supabase table and survives restarts (see supabase/schema.sql).
 * - Otherwise it is kept in the server's memory. That costs nothing to set up
 *   but on Vercel it can be forgotten whenever the server goes to sleep.
 *
 * The web app (PWA) keeps its history on the user's own device instead.
 */
import { MAX_HISTORY, type ChatMessage } from "./assistant";

const local = new Map<string, ChatMessage[]>();

function supabase(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? { url, key } : null;
}

function headers(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

export async function getHistory(chatId: string): Promise<ChatMessage[]> {
  const db = supabase();
  if (!db) return local.get(chatId) ?? [];
  try {
    const res = await fetch(
      `${db.url}/rest/v1/messages?chat_id=eq.${encodeURIComponent(chatId)}&select=role,content&order=id.desc&limit=${MAX_HISTORY}`,
      { headers: headers(db.key), cache: "no-store" },
    );
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
    const rows = (await res.json()) as ChatMessage[];
    return rows.reverse();
  } catch (err) {
    console.error("getHistory failed, falling back to memory", err);
    return local.get(chatId) ?? [];
  }
}

export async function addMessages(chatId: string, messages: ChatMessage[]): Promise<void> {
  const db = supabase();
  if (!db) {
    const next = [...(local.get(chatId) ?? []), ...messages].slice(-MAX_HISTORY);
    local.set(chatId, next);
    return;
  }
  try {
    const res = await fetch(`${db.url}/rest/v1/messages`, {
      method: "POST",
      headers: { ...headers(db.key), Prefer: "return=minimal" },
      body: JSON.stringify(messages.map((m) => ({ chat_id: chatId, role: m.role, content: m.content }))),
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  } catch (err) {
    console.error("addMessages failed", err);
  }
}

export async function clearHistory(chatId: string): Promise<void> {
  local.delete(chatId);
  const db = supabase();
  if (!db) return;
  try {
    const res = await fetch(`${db.url}/rest/v1/messages?chat_id=eq.${encodeURIComponent(chatId)}`, {
      method: "DELETE",
      headers: headers(db.key),
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  } catch (err) {
    console.error("clearHistory failed", err);
  }
}

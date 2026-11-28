/**
 * Long-term data shared by Telegram and the web app (one owner):
 * notes/memories, reminders and profile settings.
 */
import { db, dbConfigured } from "./db";

export interface Note {
  id: number;
  content: string;
  created_at: string;
}
export interface Reminder {
  id: number;
  chat_id: string;
  text: string;
  due_at: string;
  sent_at: string | null;
}
export interface Profile {
  user_name: string;
  about_user: string;
  assistant_name: string;
  assistant_style: string;
  timezone: string;
}

export const PROFILE_KEYS: (keyof Profile)[] = ["user_name", "about_user", "assistant_name", "assistant_style", "timezone"];

export function defaultProfile(): Profile {
  return {
    user_name: "",
    about_user: process.env.ASSISTANT_PERSONA?.trim() || "",
    assistant_name: process.env.ASSISTANT_NAME?.trim() || "Assistant",
    assistant_style: "",
    timezone: process.env.TIMEZONE?.trim() || "Africa/Nairobi",
  };
}

export class NoDatabaseError extends Error {
  constructor() {
    super("The free database (Supabase) is not connected yet, so I can't save that.");
  }
}
function requireDb() {
  if (!dbConfigured()) throw new NoDatabaseError();
}

// ---- Profile ----
export async function getProfile(): Promise<Profile> {
  const profile = defaultProfile();
  if (!dbConfigured()) return profile;
  try {
    const rows = await db<{ key: string; value: string }[]>("assistant_settings?select=key,value");
    for (const r of rows) {
      if ((PROFILE_KEYS as string[]).includes(r.key) && r.value) (profile as unknown as Record<string, string>)[r.key] = r.value;
    }
  } catch (err) {
    console.error("getProfile failed", err);
  }
  return profile;
}

export async function updateProfile(changes: Partial<Profile>): Promise<Profile> {
  requireDb();
  const rows = Object.entries(changes)
    .filter(([k, v]) => (PROFILE_KEYS as string[]).includes(k) && typeof v === "string")
    .map(([key, value]) => ({ key, value: String(value).slice(0, 2000) }));
  if (changes.timezone && !isValidTimeZone(changes.timezone)) throw new Error(`Unknown time zone: ${changes.timezone}`);
  if (rows.length) {
    await db("assistant_settings?on_conflict=key", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: rows,
    });
  }
  return getProfile();
}

// ---- Notes ----
export async function listNotes(limit = 100): Promise<Note[]> {
  if (!dbConfigured()) return [];
  try {
    return await db<Note[]>(`assistant_notes?select=id,content,created_at&order=id.desc&limit=${limit}`);
  } catch (err) {
    console.error("listNotes failed", err);
    return [];
  }
}
export async function addNote(content: string): Promise<Note> {
  requireDb();
  const [note] = await db<Note[]>("assistant_notes", {
    method: "POST",
    prefer: "return=representation",
    body: { content: content.slice(0, 4000) },
  });
  return note;
}
export async function deleteNote(id: number): Promise<boolean> {
  requireDb();
  const rows = await db<Note[]>(`assistant_notes?id=eq.${Number(id)}`, { method: "DELETE", prefer: "return=representation" });
  return rows.length > 0;
}

// ---- Reminders ----
export async function addReminder(chatId: string, text: string, dueAt: Date): Promise<Reminder> {
  requireDb();
  const [r] = await db<Reminder[]>("assistant_reminders", {
    method: "POST",
    prefer: "return=representation",
    body: { chat_id: chatId, text: text.slice(0, 1000), due_at: dueAt.toISOString() },
  });
  return r;
}
export async function listUpcomingReminders(): Promise<Reminder[]> {
  if (!dbConfigured()) return [];
  try {
    return await db<Reminder[]>("assistant_reminders?sent_at=is.null&select=id,chat_id,text,due_at,sent_at&order=due_at.asc&limit=50");
  } catch (err) {
    console.error("listUpcomingReminders failed", err);
    return [];
  }
}
export async function deleteReminder(id: number): Promise<boolean> {
  requireDb();
  const rows = await db<Reminder[]>(`assistant_reminders?id=eq.${Number(id)}`, { method: "DELETE", prefer: "return=representation" });
  return rows.length > 0;
}
/** Reminders that are due now and not yet sent. */
export async function dueReminders(): Promise<Reminder[]> {
  return db<Reminder[]>(
    `assistant_reminders?sent_at=is.null&due_at=lte.${encodeURIComponent(new Date().toISOString())}&select=id,chat_id,text,due_at,sent_at&order=due_at.asc&limit=20`,
  );
}
export async function markReminderSent(id: number): Promise<void> {
  await db(`assistant_reminders?id=eq.${Number(id)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { sent_at: new Date().toISOString() },
  });
}

// ---- Time helpers ----
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** e.g. "+03:00" for Africa/Nairobi at the given moment. */
export function utcOffset(tz: string, at = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const mins = Math.round((asUtc - at.getTime()) / 60000);
  const sign = mins >= 0 ? "+" : "-";
  const abs = Math.abs(mins);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Human-readable local time, e.g. "Sat, 28 Nov 2026, 11:52". */
export function formatLocal(date: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** Local ISO-like timestamp with offset, e.g. "2026-11-28T11:52:00+03:00". */
export function localIso(date: Date, tz: string): string {
  const s = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${s.replace(" ", "T")}${utcOffset(tz, date)}`;
}

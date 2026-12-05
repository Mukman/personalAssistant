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
  /** "HH:MM" local time for the daily morning message, or "" for off. */
  morning_brief_time: string;
  /** When the bot answers with a voice note: "auto" (when you send voice), "always" or "off". */
  voice_replies: string;
  /** Public Telegram job channels (@name or t.me links) and/or job website links, comma separated. */
  job_sources: string;
  /** Comma-separated words a job must mention to be shown (empty = show all). */
  job_keywords: string;
  /** Country calling code for local phone numbers in WhatsApp links, e.g. 251 (Ethiopia) or 254 (Kenya). */
  phone_country_code: string;
}

export const PROFILE_KEYS: (keyof Profile)[] = [
  "user_name",
  "about_user",
  "assistant_name",
  "assistant_style",
  "timezone",
  "morning_brief_time",
  "voice_replies",
  "job_sources",
  "job_keywords",
  "phone_country_code",
];

export function defaultProfile(): Profile {
  return {
    user_name: "",
    about_user: process.env.ASSISTANT_PERSONA?.trim() || "",
    assistant_name: process.env.ASSISTANT_NAME?.trim() || "Assistant",
    assistant_style: "",
    timezone: process.env.TIMEZONE?.trim() || "Africa/Nairobi",
    morning_brief_time: "",
    voice_replies: "auto",
    job_sources: process.env.JOB_SOURCES?.trim() || "",
    job_keywords: process.env.JOB_KEYWORDS?.trim() || "",
    phone_country_code: process.env.PHONE_COUNTRY_CODE?.trim() || "251",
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
  if (changes.morning_brief_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(changes.morning_brief_time)) {
    throw new Error("Morning message time must look like 07:30 (24-hour clock), or be empty to turn it off.");
  }
  if (changes.voice_replies && !["auto", "always", "off"].includes(changes.voice_replies)) {
    throw new Error('Voice replies must be "auto", "always" or "off".');
  }
  if (changes.phone_country_code != null) {
    const cc = String(changes.phone_country_code).replace(/\D/g, "");
    if (!/^\d{1,4}$/.test(cc)) throw new Error("Country code must be 1-4 digits, e.g. 251 for Ethiopia or 254 for Kenya.");
    for (const r of rows) if (r.key === "phone_country_code") r.value = cc;
  }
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
  await deleteSetting(`repeat:${Number(id)}`).catch(() => {});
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

// ---- Generic key/value settings (internal state) ----
export async function getSetting(key: string): Promise<string | null> {
  const rows = await db<{ value: string }[]>(`assistant_settings?key=eq.${encodeURIComponent(key)}&select=value`);
  return rows[0]?.value ?? null;
}
export async function setSetting(key: string, value: string): Promise<void> {
  await db("assistant_settings?on_conflict=key", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { key, value, updated_at: new Date().toISOString() },
  });
}
export async function deleteSetting(key: string): Promise<void> {
  await db(`assistant_settings?key=eq.${encodeURIComponent(key)}`, { method: "DELETE" });
}

// ---- Repeating reminders (rule stored as setting "repeat:<id>") ----
export const REPEATS = ["daily", "weekdays", "weekly", "monthly"] as const;
export type Repeat = (typeof REPEATS)[number];

export async function setReminderRepeat(id: number, repeat: Repeat): Promise<void> {
  await setSetting(`repeat:${id}`, repeat);
}
export async function getReminderRepeats(): Promise<Map<number, Repeat>> {
  const out = new Map<number, Repeat>();
  if (!dbConfigured()) return out;
  try {
    const rows = await db<{ key: string; value: string }[]>("assistant_settings?key=like.repeat:*&select=key,value");
    for (const r of rows) out.set(Number(r.key.slice(7)), r.value as Repeat);
  } catch (err) {
    console.error("getReminderRepeats failed", err);
  }
  return out;
}

/** The next time a repeating reminder should fire after `from`, keeping the same local time. */
export function nextOccurrence(from: Date, repeat: Repeat, tz: string, now = new Date()): Date {
  const next = new Date(from);
  const weekday = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d);
  do {
    if (repeat === "monthly") next.setUTCMonth(next.getUTCMonth() + 1);
    else if (repeat === "weekly") next.setUTCDate(next.getUTCDate() + 7);
    else next.setUTCDate(next.getUTCDate() + 1);
    if (repeat === "weekdays") while (["Sat", "Sun"].includes(weekday(next))) next.setUTCDate(next.getUTCDate() + 1);
  } while (next.getTime() <= now.getTime());
  return next;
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

// ---- To-do list (stored as JSON in setting "tasks", no extra table needed) ----
export interface Task {
  id: number;
  text: string;
  /** YYYY-MM-DD, optional */
  due?: string;
  priority?: "high" | "normal" | "low";
  created_at: string;
  done_at?: string;
}

/** Task changes are read-modify-write, so run them one at a time. */
let taskLock: Promise<unknown> = Promise.resolve();
function withTaskLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = taskLock.then(fn, fn);
  taskLock = run.catch(() => {});
  return run;
}

/** `strict` (used before saving) throws on a failed read, so a glitch can't wipe the list. */
async function readTasks(strict = true): Promise<Task[]> {
  if (!dbConfigured()) return [];
  try {
    const raw = await getSetting("tasks");
    const list = raw ? (JSON.parse(raw) as Task[]) : [];
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.error("readTasks failed", err);
    if (strict) throw err;
    return [];
  }
}
async function writeTasks(tasks: Task[]): Promise<void> {
  // Forget finished tasks after 14 days so the list stays small.
  const cutoff = Date.now() - 14 * 86400_000;
  const kept = tasks.filter((t) => !t.done_at || new Date(t.done_at).getTime() > cutoff);
  await setSetting("tasks", JSON.stringify(kept));
}

export async function listTasks(includeDone = false): Promise<Task[]> {
  const tasks = await readTasks(false);
  const rank = { high: 0, normal: 1, low: 2 } as const;
  return tasks
    .filter((t) => includeDone || !t.done_at)
    .sort(
      (a, b) =>
        Number(Boolean(a.done_at)) - Number(Boolean(b.done_at)) ||
        (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
        rank[a.priority ?? "normal"] - rank[b.priority ?? "normal"] ||
        a.id - b.id,
    );
}
export async function addTask(text: string, due?: string, priority?: Task["priority"]): Promise<Task> {
  requireDb();
  return withTaskLock(async () => {
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error("Due date must look like 2026-12-31.");
    const tasks = await readTasks();
    const task: Task = {
      id: tasks.reduce((m, t) => Math.max(m, t.id), 0) + 1,
      text: text.slice(0, 500),
      ...(due ? { due } : {}),
      ...(priority && priority !== "normal" ? { priority } : {}),
      created_at: new Date().toISOString(),
    };
    await writeTasks([...tasks, task]);
    return task;
  });
}
export async function completeTask(id: number, done = true): Promise<Task | null> {
  requireDb();
  return withTaskLock(async () => {
    const tasks = await readTasks();
    const task = tasks.find((t) => t.id === Number(id));
    if (!task) return null;
    if (done) task.done_at = new Date().toISOString();
    else delete task.done_at;
    await writeTasks(tasks);
    return task;
  });
}
export async function deleteTask(id: number): Promise<boolean> {
  requireDb();
  return withTaskLock(async () => {
    const tasks = await readTasks();
    const kept = tasks.filter((t) => t.id !== Number(id));
    if (kept.length === tasks.length) return false;
    await writeTasks(kept);
    return true;
  });
}

// ---- Rolling summary of older conversation (setting "summary:<chat>") ----
export async function getSummary(chatId: string): Promise<string> {
  if (!dbConfigured()) return "";
  try {
    return (await getSetting(`summary:${chatId}`)) ?? "";
  } catch {
    return "";
  }
}

// ---- Contacts for "call Abebe" (stored as JSON in setting "contacts") ----
export interface SavedContact {
  name: string;
  phone: string;
}

/** `strict` (used before saving) throws on a failed read, so a glitch can't wipe the list. */
async function readContacts(strict = true): Promise<SavedContact[]> {
  if (!dbConfigured()) return [];
  try {
    const raw = await getSetting("contacts");
    const list = raw ? (JSON.parse(raw) as SavedContact[]) : [];
    return Array.isArray(list) ? list.filter((c) => c && typeof c.name === "string" && typeof c.phone === "string") : [];
  } catch (err) {
    console.error("readContacts failed", err);
    if (strict) throw err;
    return [];
  }
}

export async function listContacts(): Promise<SavedContact[]> {
  const list = await readContacts(false);
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

/** Add or update contacts (same name, ignoring case, is replaced). */
export async function saveContacts(add: SavedContact[]): Promise<SavedContact[]> {
  requireDb();
  return withTaskLock(async () => {
    const list = await readContacts();
    for (const c of add) {
      const name = c.name.trim().replace(/\s+/g, " ").slice(0, 80);
      const phone = c.phone.trim().slice(0, 30);
      if (!name || phone.replace(/\D/g, "").length < 3) throw new Error(`"${c.phone}" doesn't look like a phone number.`);
      const i = list.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
      if (i >= 0) list[i] = { name, phone };
      else list.push({ name, phone });
    }
    if (list.length > 500) throw new Error("You can save up to 500 contacts.");
    await setSetting("contacts", JSON.stringify(list));
    return list;
  });
}

export async function deleteContact(name: string): Promise<boolean> {
  requireDb();
  return withTaskLock(async () => {
    const list = await readContacts();
    const kept = list.filter((c) => c.name.toLowerCase() !== name.trim().toLowerCase());
    if (kept.length === list.length) return false;
    await setSetting("contacts", JSON.stringify(kept));
    return true;
  });
}

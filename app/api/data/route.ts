/** Profile, memories, reminders and to-dos for the web app's settings panel. */
import { isAppAuthorized } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import {
  completeTask,
  deleteContact,
  deleteNote,
  listContacts,
  saveContacts,
  deleteReminder,
  getProfile,
  getReminderRepeats,
  listNotes,
  listTasks,
  listUpcomingReminders,
  updateProfile,
  type Profile,
} from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const unauthorized = () => Response.json({ error: "Wrong password." }, { status: 401 });

export async function GET(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  const [profile, notes, list, repeats, tasks, contacts] = await Promise.all([
    getProfile(),
    listNotes(200),
    listUpcomingReminders(),
    getReminderRepeats(),
    listTasks(),
    listContacts(),
  ]);
  const reminders = list.map((r) => ({ ...r, repeat: repeats.get(r.id) ?? null }));
  return Response.json({ database: dbConfigured(), profile, notes, reminders, tasks, contacts });
}

export async function POST(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  try {
    const body = (await req.json()) as { profile?: Partial<Profile>; contacts?: unknown };
    // Contacts picked from the phone (or typed in settings): add or update them.
    if (Array.isArray(body.contacts)) {
      const add = body.contacts
        .filter((c) => c && typeof c.name === "string" && typeof c.phone === "string")
        .slice(0, 100)
        .map((c) => ({ name: String(c.name), phone: String(c.phone) }));
      const contacts = await saveContacts(add);
      return Response.json({ contacts });
    }
    const profile = await updateProfile(body.profile ?? {});
    return Response.json({ profile });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Could not save." }, { status: 400 });
  }
}

export async function DELETE(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  const type = url.searchParams.get("type");
  try {
    if (type === "contact") return Response.json({ ok: await deleteContact(url.searchParams.get("name") ?? "") });
    // Deleting a to-do from the panel means "done", so it can still be undone by chat.
    const ok =
      type === "reminder"
        ? await deleteReminder(id)
        : type === "note"
          ? await deleteNote(id)
          : type === "task"
            ? Boolean(await completeTask(id))
            : false;
    return Response.json({ ok });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Could not delete." }, { status: 400 });
  }
}

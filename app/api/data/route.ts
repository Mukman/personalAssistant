/** Profile, memories and reminders for the web app's settings panel. */
import { isAppAuthorized } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import {
  deleteNote,
  deleteReminder,
  getProfile,
  getReminderRepeats,
  listNotes,
  listUpcomingReminders,
  updateProfile,
  type Profile,
} from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const unauthorized = () => Response.json({ error: "Wrong password." }, { status: 401 });

export async function GET(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  const [profile, notes, list, repeats] = await Promise.all([
    getProfile(),
    listNotes(200),
    listUpcomingReminders(),
    getReminderRepeats(),
  ]);
  const reminders = list.map((r) => ({ ...r, repeat: repeats.get(r.id) ?? null }));
  return Response.json({ database: dbConfigured(), profile, notes, reminders });
}

export async function POST(req: Request): Promise<Response> {
  if (!isAppAuthorized(req)) return unauthorized();
  try {
    const body = (await req.json()) as { profile?: Partial<Profile> };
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
    const ok = type === "reminder" ? await deleteReminder(id) : type === "note" ? await deleteNote(id) : false;
    return Response.json({ ok });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Could not delete." }, { status: 400 });
  }
}

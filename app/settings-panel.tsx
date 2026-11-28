"use client";

import { useEffect, useState } from "react";

interface Profile {
  user_name: string;
  about_user: string;
  assistant_name: string;
  assistant_style: string;
  timezone: string;
}
interface Note {
  id: number;
  content: string;
}
interface Reminder {
  id: number;
  text: string;
  due_at: string;
}

const FIELDS: { key: keyof Profile; label: string; placeholder: string; long?: boolean }[] = [
  { key: "user_name", label: "Your name", placeholder: "What should I call you?" },
  { key: "about_user", label: "About you", placeholder: "Job, city, interests, family… anything that helps me help you", long: true },
  { key: "assistant_name", label: "Assistant's name", placeholder: "Assistant" },
  { key: "assistant_style", label: "Personality and style", placeholder: "e.g. short and friendly, a bit funny, reply in Amharic", long: true },
  { key: "timezone", label: "Time zone", placeholder: "Africa/Nairobi" },
];

export function SettingsPanel({
  password,
  onClose,
  onProfile,
}: {
  password: string;
  onClose: () => void;
  onProfile: (p: Profile) => void;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [database, setDatabase] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const headers = { "x-app-password": password, "Content-Type": "application/json" };

  async function load() {
    try {
      const res = await fetch("/api/data", { headers });
      const data = await res.json();
      setProfile(data.profile);
      setNotes(data.notes ?? []);
      setReminders(data.reminders ?? []);
      setDatabase(Boolean(data.database));
    } catch {
      setMsg("You seem to be offline.");
    }
  }
  useEffect(() => {
    load();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setMsg("");
    try {
      const res = await fetch("/api/data", { method: "POST", headers, body: JSON.stringify({ profile }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setProfile(data.profile);
      onProfile(data.profile);
      setMsg("Saved ✓");
    } catch (err) {
      setMsg((err as Error).message || "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(type: "note" | "reminder", id: number) {
    await fetch(`/api/data?type=${type}&id=${id}`, { method: "DELETE", headers });
    if (type === "note") setNotes((n) => n.filter((x) => x.id !== id));
    else setReminders((r) => r.filter((x) => x.id !== id));
  }

  const tz = profile?.timezone || undefined;
  const fmt = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, { timeZone: tz, dateStyle: "medium", timeStyle: "short" });
    } catch {
      return new Date(iso).toLocaleString();
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <aside className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Settings and memory">
        <div className="sheet-head">
          <h2>Settings and memory</h2>
          <button className="ghost" onClick={onClose}>
            Done
          </button>
        </div>

        {!database && (
          <p className="notice">The free database isn't connected yet, so settings, memories and reminders can't be saved.</p>
        )}

        {!profile ? (
          <p className="muted">Loading…</p>
        ) : (
          <form className="profile" onSubmit={save}>
            {FIELDS.map((f) => (
              <label key={f.key}>
                <span>{f.label}</span>
                {f.long ? (
                  <textarea
                    rows={2}
                    value={profile[f.key]}
                    placeholder={f.placeholder}
                    onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })}
                  />
                ) : (
                  <input
                    value={profile[f.key]}
                    placeholder={f.placeholder}
                    onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })}
                  />
                )}
              </label>
            ))}
            <div className="row">
              <button className="primary" disabled={saving || !database}>
                {saving ? "Saving…" : "Save"}
              </button>
              <span className="muted">{msg}</span>
            </div>
          </form>
        )}

        <h3>Upcoming reminders</h3>
        {reminders.length ? (
          <ul className="items">
            {reminders.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>{fmt(r.due_at)}</strong>
                  <div>{r.text}</div>
                </div>
                <button className="ghost" onClick={() => remove("reminder", r.id)} aria-label="Cancel reminder">
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">None. Try “remind me to call mum at 6pm”. Reminders arrive in Telegram.</p>
        )}

        <h3>What I remember</h3>
        {notes.length ? (
          <ul className="items">
            {notes.map((n) => (
              <li key={n.id}>
                <div>{n.content}</div>
                <button className="ghost" onClick={() => remove("note", n.id)} aria-label="Forget this">
                  Forget
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing yet. Try “remember that I'm allergic to peanuts”.</p>
        )}
      </aside>
    </div>
  );
}

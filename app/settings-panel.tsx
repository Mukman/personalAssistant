"use client";

import { useEffect, useState } from "react";
import { canPickContacts, pickContacts } from "./phone";

interface Profile {
  user_name: string;
  about_user: string;
  assistant_name: string;
  assistant_style: string;
  timezone: string;
  morning_brief_time: string;
  voice_replies: string;
  job_sources: string;
  job_keywords: string;
  phone_country_code: string;
}
interface Contact {
  name: string;
  phone: string;
}
interface Note {
  id: number;
  content: string;
}
interface Task {
  id: number;
  text: string;
  due?: string;
  priority?: string;
}
interface Reminder {
  id: number;
  text: string;
  due_at: string;
  repeat?: string | null;
}

const FIELDS: { key: keyof Profile; label: string; placeholder: string; long?: boolean; options?: [string, string][]; time?: boolean }[] = [
  { key: "user_name", label: "Your name", placeholder: "What should I call you?" },
  { key: "about_user", label: "About you", placeholder: "Job, city, interests, family… anything that helps me help you", long: true },
  { key: "assistant_name", label: "Assistant's name", placeholder: "Assistant" },
  { key: "assistant_style", label: "Personality and style", placeholder: "e.g. short and friendly, a bit funny, reply in Amharic", long: true },
  { key: "timezone", label: "Time zone", placeholder: "Africa/Nairobi" },
  { key: "job_sources", label: "Job channels or sites", placeholder: "@channel1, https://t.me/channel2, jobsite.com/jobs", long: true },
  { key: "job_keywords", label: "Job keywords (empty = all jobs)", placeholder: "network engineer, IT, Addis Ababa" },
  { key: "phone_country_code", label: "Phone country code (for WhatsApp)", placeholder: "251 = Ethiopia, 254 = Kenya" },
  { key: "morning_brief_time", label: "Daily morning message (empty = off)", placeholder: "07:00", time: true },
  {
    key: "voice_replies",
    label: "Voice-note replies in Telegram",
    placeholder: "",
    options: [
      ["auto", "When I send a voice message"],
      ["always", "Always"],
      ["off", "Never"],
    ],
  },
];

export function SettingsPanel({
  password,
  onClose,
  onProfile,
  onContacts,
}: {
  password: string;
  onClose: () => void;
  onProfile: (p: Profile) => void;
  onContacts: (c: Contact[]) => void;
}) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [contactMsg, setContactMsg] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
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
      setTasks(data.tasks ?? []);
      setContacts(data.contacts ?? []);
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

  async function remove(type: "note" | "reminder" | "task", id: number) {
    await fetch(`/api/data?type=${type}&id=${id}`, { method: "DELETE", headers });
    if (type === "note") setNotes((n) => n.filter((x) => x.id !== id));
    else if (type === "task") setTasks((t) => t.filter((x) => x.id !== id));
    else setReminders((r) => r.filter((x) => x.id !== id));
  }

  async function addContacts(list: Contact[]) {
    if (!list.length) return;
    setContactMsg("");
    try {
      const res = await fetch("/api/data", { method: "POST", headers, body: JSON.stringify({ contacts: list }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setContacts(data.contacts);
      onContacts(data.contacts);
      setContactMsg(list.length === 1 ? `Saved ${list[0].name} ✓` : `Saved ${list.length} contacts ✓`);
      setNewName("");
      setNewPhone("");
    } catch (err) {
      setContactMsg((err as Error).message || "Could not save.");
    }
  }

  async function fromPhone() {
    try {
      await addContacts(await pickContacts(true));
    } catch {
      /* picker closed */
    }
  }

  async function removeContact(name: string) {
    await fetch(`/api/data?type=contact&name=${encodeURIComponent(name)}`, { method: "DELETE", headers });
    const next = contacts.filter((c) => c.name !== name);
    setContacts(next);
    onContacts(next);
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
                {f.options ? (
                  <select value={profile[f.key] || "auto"} onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })}>
                    {f.options.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                ) : f.time ? (
                  <div className="row">
                    <input
                      type="time"
                      value={profile[f.key]}
                      onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })}
                    />
                    {profile[f.key] && (
                      <button type="button" className="ghost" onClick={() => setProfile({ ...profile, [f.key]: "" })}>
                        Turn off
                      </button>
                    )}
                  </div>
                ) : f.long ? (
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

        <Notifications password={password} />

        <h3>Contacts for “call …”</h3>
        <p className="muted small">
          Say “call Abebe”, “WhatsApp Abebe” or “open YouTube” and I'll open it. You can also say “save Abebe as 0911 22 33 44”.
        </p>
        {canPickContacts() && (
          <button type="button" className="primary" onClick={fromPhone} disabled={!database}>
            Add from my phone contacts
          </button>
        )}
        <form
          className="row contact-add"
          onSubmit={(e) => {
            e.preventDefault();
            addContacts([{ name: newName.trim(), phone: newPhone.trim() }]);
          }}
        >
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Name" aria-label="Contact name" required />
          <input
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            placeholder="Phone number"
            aria-label="Phone number"
            type="tel"
            required
          />
          <button className="ghost" disabled={!database}>
            Add
          </button>
        </form>
        {contactMsg && <p className="muted">{contactMsg}</p>}
        {contacts.length ? (
          <ul className="items">
            {contacts.map((c) => (
              <li key={c.name}>
                <div>
                  <strong>{c.name}</strong>
                  <div className="muted">{c.phone}</div>
                </div>
                <button className="ghost" onClick={() => removeContact(c.name)} aria-label={`Delete ${c.name}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No contacts saved yet.</p>
        )}

        <h3>To-do list</h3>
        {tasks.length ? (
          <ul className="items">
            {tasks.map((t) => (
              <li key={t.id}>
                <div>
                  {t.priority === "high" ? <strong>❗ </strong> : null}
                  {t.text}
                  {t.due ? <div className="muted">Due {t.due}</div> : null}
                </div>
                <button className="ghost" onClick={() => remove("task", t.id)} aria-label="Mark done">
                  Done
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Empty. Try “add renew my passport to my list”.</p>
        )}

        <h3>Upcoming reminders</h3>
        {reminders.length ? (
          <ul className="items">
            {reminders.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>
                    {fmt(r.due_at)}
                    {r.repeat ? ` · repeats ${r.repeat}` : ""}
                  </strong>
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

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Turn phone/desktop notifications on or off for this device. */
function Notifications({ password }: { password: string }) {
  const [state, setState] = useState<"loading" | "unsupported" | "server-off" | "off" | "on" | "blocked">("loading");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const headers = { "x-app-password": password, "Content-Type": "application/json" };

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState("unsupported");
        return;
      }
      const res = await fetch("/api/push", { headers }).catch(() => null);
      const data = res ? await res.json() : {};
      if (!data.enabled) return setState("server-off");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function turnOn() {
    setBusy(true);
    setNote("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return;
      }
      const { publicKey } = await (await fetch("/api/push", { headers })).json();
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
      const res = await fetch("/api/push", { method: "POST", headers, body: JSON.stringify({ subscription: sub.toJSON() }) });
      if (!res.ok) throw new Error((await res.json()).error);
      setState("on");
      await fetch("/api/push", { method: "POST", headers, body: JSON.stringify({ test: true }) });
      setNote("Done! You should see a test notification.");
    } catch (err) {
      setNote((err as Error).message || "Could not turn on notifications.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push", { method: "DELETE", headers, body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    }
    setState("off");
    setBusy(false);
  }

  return (
    <>
      <h3>Phone notifications</h3>
      {state === "loading" && <p className="muted">Checking…</p>}
      {state === "unsupported" && (
        <p className="muted">
          This browser can't show notifications. On iPhone, first add the app to your Home Screen, then open it from there.
        </p>
      )}
      {state === "server-off" && <p className="muted">Notifications aren't set up on the server yet.</p>}
      {state === "blocked" && (
        <p className="muted">Notifications are blocked for this site. Allow them in your browser or phone settings, then reopen this panel.</p>
      )}
      {(state === "off" || state === "on") && (
        <div className="row">
          {state === "off" ? (
            <button className="primary" onClick={turnOn} disabled={busy}>
              {busy ? "Turning on…" : "Turn on notifications"}
            </button>
          ) : (
            <>
              <span>✓ On for this device</span>
              <button className="ghost" onClick={turnOff} disabled={busy}>
                Turn off
              </button>
            </>
          )}
        </div>
      )}
      {note && <p className="muted">{note}</p>}
      <p className="muted small">Reminders and your morning message will pop up here as well as in Telegram.</p>
    </>
  );
}

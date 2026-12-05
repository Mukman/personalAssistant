"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FormattedText } from "./formatted-text";
import { SettingsPanel } from "./settings-panel";
import { fileToAttachment, type PendingFile } from "./files";
import { canListen, canSpeak, listenOnce, MicBlockedError, Speaker, unlockSpeech, useSpeech } from "./speech";
import { canPickContacts, isAndroid, openAction, pickContacts } from "./phone";
import {
  actionHref,
  actionLabel,
  contactAction,
  extractActions,
  parseCommand,
  type Contact,
  type PhoneAction,
} from "@/lib/phone-actions";

type Role = "user" | "assistant";
interface Msg {
  role: Role;
  content: string;
  error?: boolean;
  /** Buttons for "open WhatsApp" / "call Abebe" (tap if the phone didn't open it by itself). */
  actions?: PhoneAction[];
}

const HISTORY_KEY = "assistant.history.v1";
const PASSWORD_KEY = "assistant.password.v1";
const SPEAK_KEY = "assistant.speakReplies.v1";
const TALK_ON_OPEN_KEY = "assistant.talkOnOpen.v1";
const CONTACTS_KEY = "assistant.contacts.v1";
const COUNTRY_KEY = "assistant.countryCode.v1";

/** Saying one of these in hands-free mode ends the conversation. */
const STOP_WORDS = /^(stop|stop listening|goodbye|bye|bye bye|that's all|that is all|thanks that's all|cancel|never mind|nevermind)[.!]?$/i;

type TalkState = "off" | "idle" | "listening" | "thinking" | "speaking";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable (private mode); the app still works */
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const SUGGESTIONS = [
  "Plan my day: I have work 9-5, gym, and groceries",
  "Open WhatsApp",
  "Remind me to drink water in 30 minutes",
  "What's in the news today?",
  "Remember that my favourite food is injera",
];

export default function Home() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<"checking" | "locked" | "ready">("checking");
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [assistantName, setAssistantName] = useState("Assistant");
  const fileRef = useRef<HTMLInputElement>(null);
  const speech = useSpeech((text) => setInput((prev) => (prev ? `${prev.trimEnd()} ${text}` : text)));
  const endRef = useRef<HTMLDivElement>(null);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceOk, setVoiceOk] = useState({ listen: false, speak: false });
  const [talk, setTalk] = useState<TalkState>("off");
  const [heard, setHeard] = useState("");
  const talkOn = useRef(false);
  const talkRun = useRef(0);
  const speaker = useRef<Speaker | null>(null);
  const listener = useRef<ReturnType<typeof listenOnce> | null>(null);
  const wakeLock = useRef<{ release(): Promise<void> } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const autoTalk = useRef(false);
  const [talkOnOpen, setTalkOnOpen] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [countryCode, setCountryCode] = useState("251");
  /** An app/call the phone didn't open by itself: shown as a big button in hands-free mode. */
  const [pending, setPending] = useState<PhoneAction | null>(null);

  // Load saved history and check whether a password is required.
  useEffect(() => {
    setMessages(load<Msg[]>(HISTORY_KEY, []));
    const saved = load<string>(PASSWORD_KEY, "");
    setPassword(saved);
    checkAccess(saved);
    setSpeakReplies(load<boolean>(SPEAK_KEY, false));
    setContacts(load<Contact[]>(CONTACTS_KEY, []));
    setCountryCode(load<string>(COUNTRY_KEY, "251"));
    setVoiceOk({ listen: canListen(), speak: canSpeak() });
    // Opened from the "Talk" shortcut, /talk, or "Hey Google, open ...": start listening right away.
    // Or "start talking whenever I open the app" is on, so "Hey Google, open <app>" is enough.
    const openTalk = load<boolean>(TALK_ON_OPEN_KEY, false);
    setTalkOnOpen(openTalk);
    if (new URLSearchParams(location.search).get("talk") || openTalk) {
      autoTalk.current = true;
      setTalk("idle");
      history.replaceState(null, "", "/");
    }

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    // The phone stops the microphone when the app is hidden, so end hands-free mode.
    const onHide = () => document.hidden && talkOn.current && stopTalk();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      document.removeEventListener("visibilitychange", onHide);
      speaker.current?.stop();
    };
  }, []);

  // Hands-free launch: once the app is unlocked, start the listen/answer loop without a tap.
  useEffect(() => {
    if (status !== "ready" || !autoTalk.current) return;
    autoTalk.current = false;
    if (canListen()) startTalk({ auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    save(
      HISTORY_KEY,
      messages.filter((m) => !m.error),
    );
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  async function checkAccess(pw: string): Promise<boolean> {
    try {
      const res = await fetch("/api/chat", { headers: { "x-app-password": pw } });
      const data = (await res.json()) as { authorized: boolean };
      setStatus(data.authorized ? "ready" : "locked");
      if (data.authorized) loadName(pw);
      return data.authorized;
    } catch {
      // Offline: let the user in to read their saved chats.
      setStatus("ready");
      return true;
    }
  }

  async function loadName(pw: string) {
    try {
      const res = await fetch("/api/data", { headers: { "x-app-password": pw } });
      const data = (await res.json()) as {
        profile?: { assistant_name?: string; phone_country_code?: string };
        contacts?: Contact[];
      };
      if (data.profile?.assistant_name) setAssistantName(data.profile.assistant_name);
      if (data.profile?.phone_country_code) {
        setCountryCode(data.profile.phone_country_code);
        save(COUNTRY_KEY, data.profile.phone_country_code);
      }
      // Keep a copy on the phone so "call Abebe" works instantly (and offline).
      if (Array.isArray(data.contacts)) updateContacts(data.contacts);
    } catch {
      /* offline */
    }
  }

  function updateContacts(list: Contact[]) {
    setContacts(list);
    save(CONTACTS_KEY, list);
  }

  /**
   * Open the app / call screen. Phones only allow this right after a tap, so
   * if nothing happened, a button stays on screen to tap. Returns true if it opened.
   */
  async function runAction(a: PhoneAction): Promise<boolean> {
    if (a.type === "pick_contact") {
      setPending(a);
      return false;
    }
    const ok = await openAction(a);
    setPending(ok ? null : a);
    return ok;
  }

  /** "Choose Abebe from my contacts": pick, save for next time, then call / message. */
  async function pickAndRun(a: Extract<PhoneAction, { type: "pick_contact" }>, msgIndex?: number) {
    try {
      const [c] = await pickContacts(false);
      if (!c) return;
      const named = { name: a.name && !/^\+?\d/.test(a.name) ? titleCase(a.name) : c.name, phone: c.phone };
      const next = contactAction(a.then, named, countryCode);
      if (msgIndex != null) {
        setMessages((prev) => prev.map((m, i) => (i === msgIndex ? { ...m, actions: [next] } : m)));
      }
      setPending(next);
      fetch("/api/data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-app-password": password },
        body: JSON.stringify({ contacts: [named] }),
      })
        .then((r) => r.json())
        .then((d: { contacts?: Contact[] }) => d.contacts && updateContacts(d.contacts))
        .catch(() => updateContacts([...contacts.filter((x) => x.name !== named.name), named]));
      await runAction(next);
    } catch {
      /* the user closed the picker */
    }
  }

  async function addFiles(list: FileList | null) {
    if (!list) return;
    for (const f of Array.from(list).slice(0, 4 - files.length)) {
      try {
        const pf = await fileToAttachment(f);
        setFiles((prev) => [...prev, pf]);
      } catch (err) {
        alert((err as Error).message);
      }
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  const send = useCallback(
    async (text: string, opts: { voice?: boolean } = {}) => {
      const typed = text.trim();
      if ((!typed && !files.length) || busy) return;
      const voice = Boolean(opts.voice || speakReplies) && canSpeak();
      speaker.current?.stop();
      const sp = voice ? new Speaker() : null;
      speaker.current = sp;
      let spoken: Promise<void> | undefined;
      if (speech.listening) speech.stop();

      // "Open WhatsApp" / "Call Abebe": done right here on the phone, instantly.
      // (Doing it before anything else keeps the tap fresh, so the phone allows it.)
      const local = !files.length ? parseCommand(typed, contacts, countryCode) : null;
      if (local) {
        setMessages((prev) => [
          ...prev.filter((m) => !m.error),
          { role: "user", content: typed },
          { role: "assistant", content: local.say, actions: local.action ? [local.action] : undefined },
        ]);
        setInput("");
        const opened = local.action ? await runAction(local.action) : false;
        if (sp && !opened) {
          if (talkOn.current) setTalk("speaking");
          await sp.finish(local.action ? `${local.say} Tap the button if it didn't open.` : local.say);
        }
        return;
      }

      const sending = files;
      const label = sending.map((f) => `📎 ${f.name}`).join("\n");
      const content = [label, typed].filter(Boolean).join("\n");
      const history = messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
      setMessages((prev) => [...prev.filter((m) => !m.error), { role: "user", content }]);
      setInput("");
      setFiles([]);
      setBusy(true);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-app-password": password },
          body: JSON.stringify({
            message: label ? `${label}\n${typed}`.trim() : typed,
            history,
            attachments: sending.map(({ mimeType, data, name }) => ({ mimeType, data, name })),
          }),
        });
        if (res.status === 401) {
          setStatus("locked");
          throw new Error("Please enter your password again.");
        }
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || "Something went wrong. Please try again.");
        }
        // Show the reply word by word as it arrives.
        setMessages((prev) => [...prev, { role: "assistant", content: "" }]);
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let raw = "";
        let shown = "";
        let actions: PhoneAction[] = [];
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          raw += value;
          // Phone actions (open an app, call…) arrive hidden inside the reply.
          ({ text: shown, actions } = extractActions(raw));
          const msg: Msg = { role: "assistant", content: shown, actions: actions.length ? actions : undefined };
          setMessages((prev) => [...prev.slice(0, -1), msg]);
          if (sp) {
            sp.feed(shown);
            if (talkOn.current) setTalk("speaking");
          }
        }
        const first = actions[0];
        const opened = first ? await runAction(first) : false;
        if (opened) sp?.stop();
        else spoken = sp?.finish(shown);
      } catch (err) {
        const msg =
          err instanceof TypeError
            ? "You seem to be offline. Check your connection and try again."
            : (err as Error).message;
        setMessages((prev) => [...prev.filter((m) => m.content), { role: "assistant", content: msg, error: true }]);
        if (sp) {
          if (talkOn.current) setTalk("speaking");
          spoken = sp.finish(msg);
        }
      } finally {
        setBusy(false);
        if (!talkOn.current) inputRef.current?.focus();
      }
      // Hands-free mode waits for the reply to be read out before listening again.
      await spoken;
    },
    [busy, messages, password, files, speech, speakReplies, contacts, countryCode],
  );
  const sendRef = useRef(send);
  sendRef.current = send;

  /** Hands-free: listen, answer out loud, then listen again, until told to stop. */
  async function startTalk({ auto = false } = {}) {
    if (talkOn.current) return;
    if (speech.listening) speech.stop();
    unlockSpeech();
    talkOn.current = true;
    const run = ++talkRun.current; // an older loop still finishing a reply must not carry on
    const active = () => talkOn.current && talkRun.current === run;
    // Keep the screen on while talking (a nice-to-have, so don't wait for it).
    navigator.wakeLock
      ?.request("screen")
      .then((lock) => {
        if (talkRun.current === run && talkOn.current) wakeLock.current = lock;
        else lock.release().catch(() => {});
      })
      .catch(() => {});
    let misses = 0;
    while (active()) {
      setTalk("listening");
      setHeard("");
      let said = "";
      try {
        listener.current = listenOnce(setHeard);
        said = await listener.current.result;
      } catch (err) {
        // Started by itself (no tap yet) and the phone said no: wait for a tap instead of nagging.
        if (auto && !(err instanceof MicBlockedError)) {
          stopTalk("idle");
          return;
        }
        stopTalk();
        alert(
          err instanceof MicBlockedError
            ? "Please allow microphone access to talk to your assistant."
            : "Voice input isn't available in this browser. Try Chrome or Safari.",
        );
        return;
      } finally {
        listener.current = null;
      }
      if (!active()) return;
      if (!said) {
        // Nobody said anything for a while: go quiet to save battery.
        if (++misses >= 3) stopTalk("idle");
        continue;
      }
      misses = 0;
      if (STOP_WORDS.test(said)) {
        stopTalk();
        return;
      }
      setTalk("thinking");
      await sendRef.current(said, { voice: true });
    }
  }

  function stopTalk(next: TalkState = "off") {
    talkOn.current = false;
    listener.current?.cancel();
    speaker.current?.stop();
    wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
    setHeard("");
    setTalk(next);
  }

  /** Tapping the big circle: start, finish speaking, or interrupt the reply. */
  function tapOrb() {
    if (talk === "idle") startTalk();
    else if (talk === "listening") listener.current?.finish();
    else if (talk === "speaking") speaker.current?.stop();
  }

  function toggleTalkOnOpen() {
    const next = !talkOnOpen;
    setTalkOnOpen(next);
    save(TALK_ON_OPEN_KEY, next);
  }

  function toggleSpeakReplies() {
    const next = !speakReplies;
    setSpeakReplies(next);
    save(SPEAK_KEY, next);
    if (next) unlockSpeech();
    else speaker.current?.stop();
  }

  function readAloud(text: string) {
    speaker.current?.stop();
    unlockSpeech();
    const sp = new Speaker();
    speaker.current = sp;
    sp.finish(text);
  }

  function newChat() {
    if (messages.length && !confirm("Start a new chat? The current conversation will be cleared.")) return;
    setMessages([]);
  }

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    if (await checkAccess(password)) save(PASSWORD_KEY, password);
    else alert("Wrong password.");
  }

  async function install() {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
  }

  if (status === "checking") {
    return <main className="center muted">Loading…</main>;
  }

  if (status === "locked") {
    return (
      <main className="center">
        <form className="lock" onSubmit={unlock}>
          <img src="/icons/icon.svg" alt="" width={64} height={64} />
          <h1>Welcome back</h1>
          <p className="muted">Enter your app password to continue.</p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoFocus
            autoComplete="current-password"
          />
          <button type="submit" className="primary">
            Unlock
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className={`app${talk !== "off" ? " talking" : ""}`}>
      <header className="bar">
        <div className="brand">
          <img src="/icons/icon.svg" alt="" width={28} height={28} />
          <span>{assistantName}</span>
        </div>
        <div className="actions">
          {installEvent && (
            <button className="ghost" onClick={install}>
              Install app
            </button>
          )}
          {voiceOk.speak && (
            <button
              className={`ghost icon${speakReplies ? " on" : ""}`}
              onClick={toggleSpeakReplies}
              aria-pressed={speakReplies}
              aria-label={speakReplies ? "Stop reading replies aloud" : "Read replies aloud"}
              title={speakReplies ? "Replies are read aloud (tap to turn off)" : "Read replies aloud"}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  fill="currentColor"
                  d={
                    speakReplies
                      ? "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.06a7 7 0 0 1 0 13.48v2.06a9 9 0 0 0 0-17.6z"
                      : "M3 9v6h4l5 5V4L7 9H3zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z"
                  }
                />
              </svg>
            </button>
          )}
          <button className="ghost" onClick={newChat} aria-label="New chat">
            New chat
          </button>
          <button className="ghost icon" onClick={() => setShowSettings(true)} aria-label="Settings and memory" title="Settings and memory">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                fill="currentColor"
                d="M19.14 12.94a7.5 7.5 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.1 7.1 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.49.42l-.36 2.54c-.59.24-1.13.56-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.48a.5.5 0 0 0 .12.64l2.03 1.58a7.5 7.5 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.3.6.22l2.39-.96c.5.38 1.04.7 1.63.94l.36 2.54c.05.24.25.42.49.42h3.8c.24 0 .45-.18.49-.42l.36-2.54c.59-.24 1.13-.56 1.63-.94l2.39.96c.22.08.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
              />
            </svg>
          </button>
        </div>
      </header>

      {showSettings && (
        <SettingsPanel
          password={password}
          onClose={() => setShowSettings(false)}
          onProfile={(p) => {
            if (p.assistant_name) setAssistantName(p.assistant_name);
            if (p.phone_country_code) {
              setCountryCode(p.phone_country_code);
              save(COUNTRY_KEY, p.phone_country_code);
            }
          }}
          onContacts={updateContacts}
        />
      )}

      <section className="messages" aria-live="polite">
        {messages.length === 0 && (
          <div className="empty">
            <img src="/icons/icon.svg" alt="" width={56} height={56} />
            <h1>How can I help today?</h1>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}${m.error ? " error" : ""}`}>
            {m.role === "assistant" && !m.error ? <FormattedText text={m.content} /> : m.content}
            {m.actions?.map((a, j) => (
              <ActionButton key={j} action={a} onPick={() => a.type === "pick_contact" && pickAndRun(a, i)} />
            ))}
            {m.role === "assistant" && !m.error && (
              <button
                className="copy"
                onClick={() => navigator.clipboard?.writeText(m.content)}
                aria-label="Copy reply"
                title="Copy"
              >
                Copy
              </button>
            )}
            {m.role === "assistant" && !m.error && voiceOk.speak && (
              <button className="copy speak" onClick={() => readAloud(m.content)} aria-label="Read this reply aloud" title="Read aloud">
                Listen
              </button>
            )}
          </div>
        ))}
        {busy && messages[messages.length - 1]?.role === "user" && (
          <div className="msg assistant typing" aria-label="Assistant is typing">
            <span />
            <span />
            <span />
          </div>
        )}
        <div ref={endRef} />
      </section>

      {files.length > 0 && (
        <div className="chips">
          {files.map((f, i) => (
            <span key={i} className="chip">
              📎 {f.name}
              <button onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          accept="image/*,application/pdf,text/*,.txt,.md,.csv"
          onChange={(e) => addFiles(e.target.files)}
        />
        <button
          type="button"
          className="ghost round"
          onClick={() => fileRef.current?.click()}
          aria-label="Attach a photo or file"
          title="Attach a photo or file"
          disabled={busy || files.length >= 4}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              fill="currentColor"
              d="M16.5 6.5v10a4.5 4.5 0 0 1-9 0V5a3 3 0 0 1 6 0v10.5a1.5 1.5 0 0 1-3 0V6.5H9v9a3 3 0 0 0 6 0V5a4.5 4.5 0 0 0-9 0v11.5a6 6 0 0 0 12 0v-10z"
            />
          </svg>
        </button>
        {voiceOk.listen && (
          <button
            type="button"
            className="ghost round"
            onClick={() => startTalk()}
            aria-label="Talk hands-free"
            title="Talk hands-free: speak, hear the answer, keep talking"
            disabled={busy}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d="M7 18h2V6H7v12zm4 4h2V2h-2v20zm-8-8h2v-4H3v4zm12 4h2V6h-2v12zm4-8v4h2v-4h-2z" />
            </svg>
          </button>
        )}
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder={speech.listening ? "Listening… speak now" : "Message your assistant…"}
          rows={1}
          maxLength={8000}
        />
        {speech.supported && !input.trim() && !files.length ? (
          <button
            type="button"
            className={`primary send${speech.listening ? " listening" : ""}`}
            onClick={() => (speech.listening ? speech.stop() : speech.start())}
            aria-label={speech.listening ? "Stop listening" : "Speak your message"}
            title={speech.listening ? "Stop listening" : "Speak your message"}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"
              />
            </svg>
          </button>
        ) : (
          <button type="submit" className="primary send" disabled={busy || (!input.trim() && !files.length)} aria-label="Send">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M3 20.5 21 12 3 3.5 3 10l12 2-12 2z" fill="currentColor" />
            </svg>
          </button>
        )}
      </form>

      {talk !== "off" && (
        <div className="talk" role="dialog" aria-label="Hands-free conversation">
          <button className="talk-close" onClick={() => stopTalk()} aria-label="End conversation">
            ×
          </button>
          <button className={`orb ${talk}`} onClick={() => tapOrb()} aria-label={TALK_LABELS[talk]} disabled={talk === "thinking"}>
            <span />
          </button>
          <p className="talk-status">{voiceOk.listen ? TALK_LABELS[talk] : "Voice input isn't supported in this browser. Try Chrome or Safari."}</p>
          <p className="talk-heard">{heard || "\u00a0"}</p>
          {pending && (
            <div className="talk-action">
              <ActionButton
                action={pending}
                big
                onPick={() => pending.type === "pick_contact" && pickAndRun(pending)}
                onDone={() => setPending(null)}
              />
              <button className="ghost" onClick={() => setPending(null)}>
                Dismiss
              </button>
            </div>
          )}
          <label className="talk-option">
            <input type="checkbox" checked={talkOnOpen} onChange={toggleTalkOnOpen} /> Start talking as soon as I open the app
          </label>
          <p className="talk-note muted">
            Say “stop” or tap × to end. Hands-free works while the app is open: phones don't let web apps listen for a wake
            word like “Hey Siri” when they're closed.
          </p>
        </div>
      )}
    </main>
  );
}

function titleCase(s: string): string {
  return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/** A tap opens the app or call (a real tap always works, even when auto-open was blocked). */
function ActionButton({
  action,
  big,
  onPick,
  onDone,
}: {
  action: PhoneAction;
  big?: boolean;
  onPick: () => void;
  onDone?: () => void;
}) {
  const cls = `action-btn${big ? " big" : ""}`;
  if (action.type === "pick_contact") {
    return canPickContacts() ? (
      <button type="button" className={cls} onClick={onPick}>
        {actionLabel(action)}
      </button>
    ) : (
      <p className="muted small">
        Say “save {action.name} as 09…” with the number, then ask again. (Picking from your contacts needs Chrome on Android.)
      </p>
    );
  }
  const href = actionHref(action, isAndroid()) ?? "#";
  return (
    <a
      className={cls}
      href={href}
      target={href.startsWith("https://") ? "_blank" : undefined}
      rel="noopener noreferrer"
      onClick={() => onDone?.()}
    >
      {actionLabel(action)}
    </a>
  );
}

const TALK_LABELS: Record<TalkState, string> = {
  off: "",
  idle: "Tap the circle to start talking",
  listening: "Listening… (tap when you're done)",
  thinking: "Thinking…",
  speaking: "Speaking… (tap to interrupt)",
};

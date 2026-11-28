"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FormattedText } from "./formatted-text";
import { SettingsPanel } from "./settings-panel";
import { fileToAttachment, type PendingFile } from "./files";
import { useSpeech } from "./speech";

type Role = "user" | "assistant";
interface Msg {
  role: Role;
  content: string;
  error?: boolean;
}

const HISTORY_KEY = "assistant.history.v1";
const PASSWORD_KEY = "assistant.password.v1";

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
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Load saved history and check whether a password is required.
  useEffect(() => {
    setMessages(load<Msg[]>(HISTORY_KEY, []));
    const saved = load<string>(PASSWORD_KEY, "");
    setPassword(saved);
    checkAccess(saved);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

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
      const data = (await res.json()) as { profile?: { assistant_name?: string } };
      if (data.profile?.assistant_name) setAssistantName(data.profile.assistant_name);
    } catch {
      /* offline */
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
    async (text: string) => {
      const typed = text.trim();
      if ((!typed && !files.length) || busy) return;
      if (speech.listening) speech.stop();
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
        let text = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          text += value;
          const current = text;
          setMessages((prev) => [...prev.slice(0, -1), { role: "assistant", content: current }]);
        }
      } catch (err) {
        const msg =
          err instanceof TypeError
            ? "You seem to be offline. Check your connection and try again."
            : (err as Error).message;
        setMessages((prev) => [...prev.filter((m) => m.content), { role: "assistant", content: msg, error: true }]);
      } finally {
        setBusy(false);
        inputRef.current?.focus();
      }
    },
    [busy, messages, password, files, speech],
  );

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
    <main className="app">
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
          onProfile={(p) => p.assistant_name && setAssistantName(p.assistant_name)}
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
    </main>
  );
}

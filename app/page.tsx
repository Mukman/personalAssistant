"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FormattedText } from "./formatted-text";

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
  "Explain how compound interest works, simply",
  "Write a polite message asking my landlord to fix the heater",
  "Give me 5 quick healthy dinner ideas",
];

export default function Home() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<"checking" | "locked" | "ready">("checking");
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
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
      return data.authorized;
    } catch {
      // Offline: let the user in to read their saved chats.
      setStatus("ready");
      return true;
    }
  }

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || busy) return;
      const history = messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
      setMessages((prev) => [...prev.filter((m) => !m.error), { role: "user", content }]);
      setInput("");
      setBusy(true);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-app-password": password },
          body: JSON.stringify({ message: content, history }),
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
    [busy, messages, password],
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
          <span>Assistant</span>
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
        </div>
      </header>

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

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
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
          placeholder="Message your assistant…"
          rows={1}
          maxLength={8000}
        />
        <button type="submit" className="primary send" disabled={busy || !input.trim()} aria-label="Send">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M3 20.5 21 12 3 3.5 3 10l12 2-12 2z" fill="currentColor" />
          </svg>
        </button>
      </form>
    </main>
  );
}

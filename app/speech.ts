"use client";

import { useEffect, useRef, useState } from "react";

/* Minimal types for the browser's built-in (free) speech recognition. */
interface SpeechResultEvent {
  resultIndex: number;
  results: { isFinal: boolean; 0: { transcript: string } }[] & { length: number };
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionCtor(): (new () => Recognition) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition || w.webkitSpeechRecognition;
}

export const canListen = () => Boolean(recognitionCtor());
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

/** Voice typing using the browser's speech recognition (Chrome, Edge, Safari). */
export function useSpeech(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.interimResults = false;
    r.continuous = true;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) cb.current(e.results[i][0].transcript.trim());
      }
    };
    r.onend = () => setListening(false);
    r.onerror = (e) => {
      setListening(false);
      if (e.error === "not-allowed") alert("Please allow microphone access to use voice typing.");
    };
    rec.current = r;
    setSupported(true);
  }, []);

  return {
    supported,
    listening,
    start() {
      try {
        rec.current?.start();
        setListening(true);
      } catch {
        /* already started */
      }
    },
    stop() {
      rec.current?.stop();
      setListening(false);
    },
  };
}

export class MicBlockedError extends Error {}

/**
 * Listens for one spoken sentence and resolves with it when the speaker pauses
 * ("" if nothing was heard). Used by hands-free mode.
 */
export function listenOnce(onPartial?: (text: string) => void): {
  result: Promise<string>;
  /** Stop now and keep what was heard. */
  finish(): void;
  /** Stop now and throw away what was heard. */
  cancel(): void;
} {
  const Ctor = recognitionCtor();
  if (!Ctor) return { result: Promise.reject(new Error("Voice input is not supported here.")), finish() {}, cancel() {} };
  const r = new Ctor();
  r.lang = navigator.language || "en-US";
  r.interimResults = true;
  r.continuous = false;
  let final = "";
  let partial = "";
  let cancelled = false;
  const result = new Promise<string>((resolve, reject) => {
    r.onresult = (e) => {
      partial = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript;
        else partial += e.results[i][0].transcript;
      }
      onPartial?.(`${final}${partial}`.trim());
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") reject(new MicBlockedError(e.error));
      // "no-speech" and "aborted" just end the turn; onend resolves.
    };
    r.onend = () => resolve(cancelled ? "" : `${final}${partial}`.trim());
  });
  try {
    r.start();
  } catch (err) {
    return { result: Promise.reject(err), finish() {}, cancel() {} };
  }
  return {
    result,
    finish: () => r.stop(),
    cancel: () => {
      cancelled = true;
      r.abort();
    },
  };
}

/** Turns a chat reply into something that sounds natural when read aloud. */
export function forSpeech(text: string): string {
  const fences = text.split("```");
  // An unclosed code block (still streaming) is left out until it closes.
  const usable = fences.length % 2 === 0 ? fences.slice(0, -1) : fences;
  return usable
    .map((part, i) => (i % 2 ? " (I've put the code in the chat.) " : part))
    .join("")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]*)\)?/g, "$1")
    .replace(/https?:\/\/[^\s)]*[^\s.,;:!?)]/g, "the link")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/[*_`#>|~]/g, "")
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/[ \t]+([.,!?;:])/g, "$1");
}

/** Splits long sentences, because some browsers stop reading after ~15 seconds. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let rest = text.replace(/\s+/g, " ").trim();
  while (rest.length > 180) {
    let cut = Math.max(rest.lastIndexOf(", ", 180), rest.lastIndexOf("; ", 180));
    if (cut < 60) cut = rest.lastIndexOf(" ", 180);
    if (cut < 1) cut = 180;
    out.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function bestVoice(): SpeechSynthesisVoice | null {
  const lang = (navigator.language || "en-US").toLowerCase();
  const voices = speechSynthesis.getVoices();
  const same = voices.filter((v) => v.lang.toLowerCase().replace("_", "-") === lang);
  const family = voices.filter((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2)));
  for (const list of [same, family]) {
    const nice = list.find((v) => /natural|neural|premium|enhanced|siri|google|samantha/i.test(v.name));
    if (nice) return nice;
    if (list.length) return list.find((v) => v.default) ?? list[0];
  }
  return null;
}

/** iPhones only allow speech after a tap, so call this from a tap first. */
export function unlockSpeech() {
  if (!canSpeak()) return;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  speechSynthesis.speak(u);
}

/**
 * Reads a reply aloud with the browser's free built-in voice, sentence by
 * sentence while it is still streaming in, so it starts talking right away.
 */
export class Speaker {
  private said = 0;
  private live: SpeechSynthesisUtterance[] = []; // kept so the browser doesn't drop them
  private stopped = false;

  /** Call with the whole reply so far; speaks every finished sentence. */
  feed(text: string) {
    const clean = forSpeech(text);
    const rest = clean.slice(this.said);
    const m = rest.match(/^[\s\S]*[.!?…:;\n](?=\s)/);
    if (!m) return;
    this.said += m[0].length;
    this.say(m[0]);
  }

  /** Speaks whatever is left and resolves when it has finished talking. */
  finish(text: string): Promise<void> {
    const clean = forSpeech(text);
    this.say(clean.slice(this.said));
    this.said = clean.length;
    return new Promise((resolve) => {
      let quiet = 0;
      const timer = setInterval(() => {
        // Polling is more reliable than "end" events, which some browsers skip.
        const busy = !this.stopped && (speechSynthesis.speaking || speechSynthesis.pending);
        quiet = busy ? 0 : quiet + 1;
        if (quiet >= 2) {
          clearInterval(timer);
          this.live = [];
          resolve();
        }
      }, 250);
    });
  }

  stop() {
    this.stopped = true;
    if (canSpeak()) speechSynthesis.cancel();
  }

  private say(text: string) {
    if (this.stopped || !canSpeak()) return;
    const voice = bestVoice();
    for (const piece of pieces(text)) {
      if (!/[\p{L}\p{N}]/u.test(piece)) continue;
      const u = new SpeechSynthesisUtterance(piece);
      u.lang = navigator.language || "en-US";
      if (voice) u.voice = voice;
      this.live.push(u);
      speechSynthesis.speak(u);
    }
  }
}

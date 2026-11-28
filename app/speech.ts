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
}

/** Voice typing using the browser's speech recognition (Chrome, Edge, Safari). */
export function useSpeech(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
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

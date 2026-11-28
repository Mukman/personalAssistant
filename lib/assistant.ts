/**
 * Shared assistant core. Both the Telegram bot and the web app (PWA) call
 * `ask()`, so the assistant behaves the same everywhere.
 *
 * Uses the Google Gemini REST API directly (free tier key from AI Studio),
 * so there is no extra SDK dependency.
 */

export type Role = "user" | "assistant";

export interface ChatMessage {
  role: Role;
  content: string;
}

/** How many past messages we send to the model as context. */
export const MAX_HISTORY = 12;
/** Hard cap on a single message length, to protect the free quota. */
export const MAX_MESSAGE_CHARS = 8000;

function systemPrompt(): string {
  const name = process.env.ASSISTANT_NAME?.trim() || "Assistant";
  const persona = process.env.ASSISTANT_PERSONA?.trim();
  const today = new Date().toUTCString();
  return [
    `You are ${name}, a friendly and capable personal AI assistant.`,
    "Help with questions, writing, planning, learning, translation, ideas and everyday tasks.",
    "Be concise and clear. Use short paragraphs and simple lists when they help.",
    "Reply in the same language the user writes in.",
    "If you are not sure about something, say so instead of guessing.",
    `The current date and time is ${today}.`,
    persona ? `About the user and how to help them: ${persona}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Keep only well-formed, recent messages within size limits. */
export function sanitizeHistory(input: unknown): ChatMessage[] {
  if (!Array.isArray(input)) return [];
  const clean: ChatMessage[] = [];
  for (const m of input) {
    if (
      m &&
      typeof m === "object" &&
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string" &&
      m.content.trim()
    ) {
      clean.push({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) });
    }
  }
  return clean.slice(-MAX_HISTORY);
}

export class AssistantError extends Error {
  constructor(
    message: string,
    public readonly userMessage: string,
  ) {
    super(message);
  }
}

/** Default model order: fast, stable free-tier models first. */
const DEFAULT_MODELS = ["gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-2.5-flash-lite", "gemini-flash-latest"];
/** How long to wait for a model to start answering before trying the next one. */
const START_TIMEOUT_MS = 9000;
/** Give up entirely before the 60s server limit. */
const TOTAL_BUDGET_MS = 50000;

function generationConfig(model: string): Record<string, unknown> {
  const config: Record<string, unknown> = { temperature: 0.7, maxOutputTokens: 2048 };
  // Gemini 2.5 models "think" before answering by default, which adds many
  // seconds. Turning it off makes everyday chat replies much faster.
  if (/^gemini-2\.5-flash/.test(model)) config.thinkingConfig = { thinkingBudget: 0 };
  return config;
}

/** Try each model in turn until one starts streaming an answer. */
async function openStream(history: ChatMessage[], message: string): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AssistantError(
      "GEMINI_API_KEY is not set",
      "The assistant is not configured yet: the GEMINI_API_KEY setting is missing.",
    );
  }
  const preferred = process.env.GEMINI_MODEL?.trim();
  const models = [...new Set([...(preferred ? [preferred] : []), ...DEFAULT_MODELS])];

  const contents = [...sanitizeHistory(history), { role: "user", content: message.slice(0, MAX_MESSAGE_CHARS) }].map(
    (m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }),
  );
  const system = { parts: [{ text: systemPrompt() }] };
  const deadline = Date.now() + TOTAL_BUDGET_MS;

  let lastStatus = 0;
  let lastDetail = "";
  for (const model of models) {
    const remaining = deadline - Date.now();
    if (remaining < 2000) break;
    const started = Date.now();
    // Abort if the model hasn't started answering in time. Once it has, keep
    // the stream open (only the overall deadline still applies).
    const controller = new AbortController();
    const startTimer = setTimeout(() => controller.abort(), Math.min(START_TIMEOUT_MS, remaining));
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ systemInstruction: system, contents, generationConfig: generationConfig(model) }),
          signal: controller.signal,
        },
      );
      clearTimeout(startTimer);
      if (res.ok && res.body) {
        setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now())).unref?.();
        console.log(`Gemini ${model} started answering in ${Date.now() - started}ms`);
        return res;
      }
      lastStatus = res.status;
      lastDetail = await res.text().catch(() => "");
      console.warn(`Gemini ${model} failed with ${res.status} after ${Date.now() - started}ms`);
      // A bad key won't work with any model, so stop early.
      if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|API key not valid/.test(lastDetail)) break;
    } catch (err) {
      clearTimeout(startTimer);
      lastStatus = 504;
      lastDetail = String(err);
      console.warn(`Gemini ${model} too slow to start (${Date.now() - started}ms), trying next`);
    }
  }

  if (lastStatus === 429) {
    throw new AssistantError(
      `Gemini rate limit: ${lastDetail}`,
      "I've hit the free usage limit for the moment. Please try again in a minute.",
    );
  }
  if (lastStatus === 401 || lastStatus === 403 || /API_KEY_INVALID|API key not valid/.test(lastDetail)) {
    throw new AssistantError(
      `Gemini rejected the key (${lastStatus}): ${lastDetail}`,
      "The AI service rejected the API key. Check GEMINI_API_KEY in Vercel.",
    );
  }
  throw new AssistantError(
    `Gemini error ${lastStatus}: ${lastDetail}`,
    "Google's free AI is very busy right now. Please try again in a minute.",
  );
}

/**
 * Stream the assistant's reply piece by piece, as Gemini writes it.
 * `history` is the earlier conversation; `message` is the new user message.
 */
export async function* askStream(history: ChatMessage[], message: string): AsyncGenerator<string> {
  const res = await openStream(history, message);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let any = false;
  let blocked = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const data = JSON.parse(line.slice(5)) as {
            candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
            promptFeedback?: { blockReason?: string };
          };
          if (data.promptFeedback?.blockReason) blocked = true;
          const text = data.candidates?.[0]?.content?.parts
            ?.filter((p) => !p.thought)
            .map((p) => p.text ?? "")
            .join("");
          if (text) {
            any = true;
            yield text;
          }
        } catch {
          /* ignore a malformed line */
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!any) {
    yield blocked
      ? "Sorry, I can't help with that request."
      : "Sorry, I couldn't come up with a reply. Could you rephrase?";
  }
}

/** Get the whole reply at once (used by the Telegram bot). */
export async function ask(history: ChatMessage[], message: string): Promise<string> {
  let out = "";
  for await (const piece of askStream(history, message)) out += piece;
  return out.trim();
}

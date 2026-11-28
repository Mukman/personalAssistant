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
export const MAX_HISTORY = 20;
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

/**
 * Send the conversation to Gemini and return the assistant's reply.
 * `history` is the earlier conversation; `message` is the new user message.
 */
export async function ask(history: ChatMessage[], message: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AssistantError(
      "GEMINI_API_KEY is not set",
      "The assistant is not configured yet: the GEMINI_API_KEY setting is missing.",
    );
  }
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-flash-latest";

  const contents = [...sanitizeHistory(history), { role: "user", content: message.slice(0, MAX_MESSAGE_CHARS) }].map(
    (m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }),
  );

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt() }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 2048 },
      }),
    },
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (res.status === 429) {
      throw new AssistantError(
        `Gemini rate limit: ${detail}`,
        "I've hit the free usage limit for the moment. Please try again in a minute.",
      );
    }
    if (res.status === 400 || res.status === 403) {
      throw new AssistantError(
        `Gemini rejected the request (${res.status}): ${detail}`,
        "The AI service rejected the request. Check that GEMINI_API_KEY and GEMINI_MODEL are correct.",
      );
    }
    throw new AssistantError(
      `Gemini error ${res.status}: ${detail}`,
      "The AI service had a problem. Please try again shortly.",
    );
  }

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };

  const text = data.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? "")
    .join("")
    .trim();

  if (!text) {
    if (data.promptFeedback?.blockReason) {
      return "Sorry, I can't help with that request.";
    }
    return "Sorry, I couldn't come up with a reply. Could you rephrase?";
  }
  return text;
}

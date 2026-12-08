/**
 * Shared assistant core. Both the Telegram bot and the web app (PWA) call
 * `ask()`/`askStream()`, so the assistant behaves the same everywhere.
 *
 * Uses the Google Gemini REST API directly (free tier key from AI Studio),
 * so there is no extra SDK dependency.
 */

import { backupConfigured, backupRound, backupText, type Content, type Part, type RoundEvent } from "./backup-llm";
import { dbConfigured } from "./db";
import { formatLocal, getProfile, getSummary, localIso, type Profile } from "./store";
import { encodeAction, extractActions, type PhoneAction } from "./phone-actions";
import { memoryBlock, runTool, TOOL_DECLARATIONS, type ToolContext } from "./tools";

export type Role = "user" | "assistant";

export interface ChatMessage {
  role: Role;
  content: string;
}

/** How many past messages we send to the model as context. */
export const MAX_HISTORY = 12;
/** Hard cap on a single message length, to protect the free quota. */
export const MAX_MESSAGE_CHARS = 8000;

export interface Attachment {
  mimeType: string;
  /** base64 data */
  data: string;
  name?: string;
}

export interface AskOptions {
  channel: "telegram" | "web";
  /** Telegram chat id (for reminders). */
  chatId?: string;
  attachments?: Attachment[];
  /** The reply will be read aloud (Android app): keep it short and plain. */
  voice?: boolean;
}

async function systemPrompt(profile: Profile, options: AskOptions): Promise<string> {
  const chatId = options.channel === "telegram" ? options.chatId : undefined;
  const now = new Date();
  const tz = profile.timezone;
  const [memories, summary] = dbConfigured()
    ? await Promise.all([memoryBlock(), chatId ? getSummary(chatId) : Promise.resolve("")])
    : ["", ""];
  return [
    `You are ${profile.assistant_name}, a friendly and capable personal AI assistant.`,
    profile.user_name ? `The user's name is ${profile.user_name}.` : "",
    profile.about_user ? `About the user: ${profile.about_user}` : "",
    profile.assistant_style ? `Style the user wants: ${profile.assistant_style}` : "",
    "Help with questions, writing, planning, learning, translation, ideas and everyday tasks.",
    "Be concise and clear. Use short paragraphs and simple lists when they help.",
    "Reply in the same language the user writes in.",
    "If you are not sure about something, say so instead of guessing.",
    `Current local time for the user: ${formatLocal(now, tz)} (${localIso(now, tz)}, time zone ${tz}).`,
    "You have tools: long-term memory (save_memory/delete_memory), reminders sent by Telegram and phone notification, optionally repeating daily/weekdays/weekly/monthly (set_reminder/list_reminders/cancel_reminder), profile, personality, daily morning message time and voice-reply mode (update_profile), web search (web_search), places with Google Maps links (find_place) and the latest job posts from the user's Telegram job channels or job sites (get_jobs).",
    profile.job_sources ? `The user's saved job sources: ${profile.job_sources}${profile.job_keywords ? `; job keywords: ${profile.job_keywords}` : ""}.` : "",
    "When the user asks about jobs or vacancies, use get_jobs. If no job source is saved, ask which public Telegram channels or sites to use and save them with update_profile (job_sources).",
    "More tools: a to-do list (add_task/list_tasks/complete_task/delete_task), live weather forecasts (get_weather), reading any web page or link and summarising YouTube videos (read_webpage), currency conversion with today's rates (convert_currency) and an exact calculator (calculate).",
    "When the user sends a link, use read_webpage to open it before answering. Use calculate for any arithmetic beyond the trivial, and convert_currency for money conversions, instead of doing it in your head. Use get_weather (not web_search) for weather.",
    "To-dos vs reminders: things to do without a fixed time go on the to-do list (add_task); use set_reminder only when the user wants a message at a specific time.",
    "For complex requests, think step by step and use several tools in a row if needed (for example search, then read a page, then calculate).",
    options.channel === "web"
      ? "You can open apps on the user's Android phone and start calls, WhatsApp chats and texts to saved contacts (phone_action). Contacts are saved with save_contact. When the user says open/launch an app or call/ring/text/WhatsApp someone (Amharic: ክፈት = open, ደውል = call), use phone_action right away, then reply in a few words. Never say you can't open apps or make calls."
      : "In Telegram you can't open apps or start calls, but phone_action gives a number or link the user can tap; share it. Contacts are saved with save_contact.",
    "You can reply with voice notes in Telegram (controlled by the voice_replies setting); never say you can't send voice.",
    "Use web_search for anything current (news, prices, weather, sports, schedules) instead of guessing.",
    "When the user asks where a place is or wants a map/location, use find_place and include the Google Maps link as a plain URL.",
    "When the user shares something worth remembering long-term, save it with save_memory without asking. After using a tool, confirm briefly what you did (for reminders, say the local time).",
    "The user may send photos, PDFs, documents or voice messages. For voice messages, answer what was said (don't just transcribe unless asked).",
    options.voice
      ? "The user is talking to you by voice and hears your reply read aloud. Answer in one to three short, natural spoken sentences unless they ask for detail. No markdown, lists, tables, emoji or URLs; say numbers and times the way people say them."
      : "",
    memories,
    summary ? `Summary of your earlier conversation with the user (older messages no longer shown):\n${summary}` : "",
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
const DEFAULT_MODELS = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-2.5-flash"];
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

/** Stronger free models first, for questions that need more thought. */
const SMART_MODELS = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-3.5-flash-lite"];

const HARD_WORDS =
  /\b(explain|why|how (do|does|can|should)|plan|compare|analy[sz]e|write|draft|essay|letter|email|code|program|script|debug|fix|step[- ]by[- ]step|strategy|summari[sz]e|translate|cv|resume|cover letter|proposal|report|calculate|solve|homework|business|budget|recipe|itinerary)\b/i;

/**
 * Pick the model order: quick chat goes to the fastest model, harder work
 * (long messages, documents, writing, planning, code…) to a smarter one.
 */
export function needsSmartModel(message: string, attachments: Attachment[] = []): boolean {
  if (message.length > 280) return true;
  if (attachments.some((a) => /pdf|text\/|document/.test(a.mimeType))) return true;
  return HARD_WORDS.test(message);
}

/** Try each model in turn until one starts streaming an answer. */
async function openStream(contents: Content[], system: string, smart = false): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AssistantError(
      "GEMINI_API_KEY is not set",
      "The assistant is not configured yet: the GEMINI_API_KEY setting is missing.",
    );
  }
  const preferred = process.env.GEMINI_MODEL?.trim();
  const models = [...new Set([...(preferred ? [preferred] : []), ...(smart ? SMART_MODELS : DEFAULT_MODELS)])];

  const systemInstruction = { parts: [{ text: system }] };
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
          body: JSON.stringify({
            systemInstruction,
            contents,
            tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
            generationConfig: generationConfig(model),
          }),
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

/** Read Gemini's server-sent events, yielding each parsed JSON chunk. */
async function* readEvents(res: Response): AsyncGenerator<{
  candidates?: { content?: { parts?: Part[] } }[];
  promptFeedback?: { blockReason?: string };
}> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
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
          yield JSON.parse(line.slice(5));
        } catch {
          /* ignore a malformed line */
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

const MAX_TOOL_ROUNDS = 6;

/** One model turn on Gemini: yields text pieces and tool calls. */
async function* geminiRound(contents: Content[], system: string, smart: boolean, flags: { blocked: boolean }): AsyncGenerator<RoundEvent> {
  const res = await openStream(contents, system, smart);
  for await (const data of readEvents(res)) {
    if (data.promptFeedback?.blockReason) flags.blocked = true;
    for (const part of data.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought) continue;
      if (part.functionCall) yield { type: "call", part };
      else if (typeof part.text === "string" && part.text) yield { type: "text", text: part.text };
    }
  }
}

/**
 * Stream the assistant's reply piece by piece, as the model writes it.
 * Tools (memory, reminders, search…) run automatically in between.
 * If Gemini's free quota runs out, a free backup AI takes over (if set up).
 * `history` is the earlier conversation; `message` is the new user message.
 */
export async function* askStream(history: ChatMessage[], message: string, options: AskOptions): AsyncGenerator<string> {
  const profile = await getProfile();
  const system = await systemPrompt(profile, options);
  const ctx: ToolContext = { channel: options.channel, chatId: options.chatId, profile };
  const smart = needsSmartModel(message, options.attachments);

  const userParts: Part[] = [];
  for (const a of options.attachments ?? []) userParts.push({ inlineData: { mimeType: a.mimeType, data: a.data } });
  userParts.push({ text: message.slice(0, MAX_MESSAGE_CHARS) || "(see attachment)" });

  const contents: Content[] = [
    ...sanitizeHistory(history).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as Content["role"],
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: userParts },
  ];

  let any = false;
  const flags = { blocked: false };
  let useBackup = false;
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let text = "";
    const calls: Part[] = [];
    const run = async function* (backup: boolean): AsyncGenerator<RoundEvent> {
      if (backup) yield* backupRound(contents, system, TOOL_DECLARATIONS, deadline);
      else yield* geminiRound(contents, system, smart, flags);
    };
    let events = run(useBackup);
    let first: IteratorResult<RoundEvent>;
    try {
      first = await events.next();
    } catch (err) {
      // Gemini is out of free quota or too busy: switch to the backup AI.
      if (useBackup || !(err instanceof AssistantError) || !backupConfigured()) throw err;
      console.warn(`Gemini unavailable, switching to backup AI: ${err.message.slice(0, 200)}`);
      useBackup = true;
      events = run(true);
      try {
        first = await events.next();
      } catch (backupErr) {
        console.error(backupErr);
        throw err; // show the friendly Gemini message
      }
    }
    for (let ev = first; !ev.done; ev = await events.next()) {
      if (ev.value.type === "call") calls.push(ev.value.part);
      else {
        text += ev.value.text;
        any = true;
        yield ev.value.text;
      }
    }
    if (!calls.length) break;

    // Run the requested tools (in parallel), then let the model continue with the results.
    contents.push({ role: "model", parts: [...(text ? [{ text }] : []), ...calls] });
    const actions: PhoneAction[] = [];
    const responses = await Promise.all(
      calls.map(async (call) => {
        const fc = call.functionCall as { name: string; args?: Record<string, unknown> };
        console.log(`Tool ${fc.name}`, JSON.stringify(fc.args ?? {}).slice(0, 200));
        const result = await runTool(fc.name, fc.args ?? {}, ctx);
        // Phone actions (open app, call…) go to the app, not to the model.
        if (result.client_action) {
          actions.push(result.client_action as PhoneAction);
          delete result.client_action;
        }
        return { functionResponse: { name: fc.name, response: result } } as Part;
      }),
    );
    contents.push({ role: "user", parts: responses });
    for (const a of actions) yield encodeAction(a);
    if (text) yield "\n\n";
  }

  if (!any) {
    yield flags.blocked
      ? "Sorry, I can't help with that request."
      : "Sorry, I couldn't come up with a reply. Could you rephrase?";
  }
}

/** One-shot text answer with no tools (used for conversation summaries). */
export async function generateText(prompt: string): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey) {
    for (const model of ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash"]) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { ...generationConfig(model), temperature: 0.3 },
          }),
          signal: AbortSignal.timeout(25000),
        });
        if (!res.ok) {
          console.warn(`generateText ${model} failed ${res.status}`);
          continue;
        }
        const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
        const text = data.candidates?.[0]?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        if (text) return text;
      } catch (err) {
        console.warn(`generateText ${model} error`, err);
      }
    }
  }
  return backupText(prompt);
}

/** Get the whole reply at once (used by the Telegram bot). */
export async function ask(history: ChatMessage[], message: string, options: AskOptions): Promise<string> {
  let out = "";
  for await (const piece of askStream(history, message, options)) out += piece;
  // Telegram can't run phone actions; the reply already carries a tappable number or link.
  return extractActions(out).text;
}

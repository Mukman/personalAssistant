/**
 * Abilities the assistant can use while answering (Gemini function calling):
 * memory/notes, reminders, profile/personality and web search.
 */
import { fetchJobs } from "./jobs";
import { calculate, convertCurrency, getWeather, readWebpage } from "./skills";
import { contactAction, findApp, findContact, isBlockedApp, openApp, storeSearch, type PhoneAction } from "./phone-actions";
import {
  deleteContact,
  listContacts,
  saveContacts,
  addNote,
  addTask,
  completeTask,
  deleteTask,
  listTasks,
  addReminder,
  deleteNote,
  deleteReminder,
  formatLocal,
  getReminderRepeats,
  listNotes,
  listUpcomingReminders,
  localIso,
  NoDatabaseError,
  REPEATS,
  setReminderRepeat,
  updateProfile,
  type Repeat,
  type Profile,
} from "./store";

export interface ToolContext {
  channel: "telegram" | "web";
  /** Telegram chat that reminders are delivered to. */
  chatId?: string;
  profile: Profile;
}

/** The Telegram chat that receives reminders created in the web app. */
export function ownerChatId(): string | undefined {
  return process.env.OWNER_TELEGRAM_CHAT_ID?.trim() || process.env.ALLOWED_TELEGRAM_USER_IDS?.split(/[\s,]+/).find(Boolean);
}

export const TOOL_DECLARATIONS = [
  {
    name: "save_memory",
    description:
      "Save a fact, preference, note or list item to long-term memory so it is remembered in future chats. Use when the user says 'remember', 'note', 'save', or shares lasting personal info (birthdays, preferences, plans, people).",
    parameters: {
      type: "object",
      properties: { content: { type: "string", description: "The fact or note, written clearly so it makes sense later." } },
      required: ["content"],
    },
  },
  {
    name: "delete_memory",
    description: "Delete a saved memory/note by its id (ids are listed in the system prompt). Use when the user asks to forget or remove something.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
  },
  {
    name: "set_reminder",
    description:
      "Schedule a reminder that will be sent to the user as a Telegram message at a specific time. Convert relative times ('in 2 hours', 'tomorrow at 9') using the current local time given in the system prompt.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "What to remind the user about, phrased as the reminder message." },
        due_at: {
          type: "string",
          description: "When to send it (the first time, if repeating), ISO 8601 with the user's UTC offset, e.g. 2026-11-28T18:30:00+03:00.",
        },
        repeat: {
          type: "string",
          enum: ["none", ...REPEATS],
          description: "Repeat rule: none (default), daily, weekdays (Mon-Fri), weekly or monthly.",
        },
      },
      required: ["text", "due_at"],
    },
  },
  {
    name: "list_reminders",
    description: "List the user's upcoming (not yet sent) reminders with their ids.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "cancel_reminder",
    description: "Cancel an upcoming reminder by id. Call list_reminders first if you don't know the id.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
  },
  {
    name: "update_profile",
    description:
      "Update the user's profile or the assistant's personality. Use when the user tells you their name, asks you to call yourself something else, to change your tone/style, or tells you their time zone.",
    parameters: {
      type: "object",
      properties: {
        user_name: { type: "string", description: "What to call the user." },
        about_user: { type: "string", description: "Short background about the user (job, city, interests). Replaces the old text, so include anything still true." },
        assistant_name: { type: "string", description: "The assistant's new name." },
        assistant_style: { type: "string", description: "How the assistant should talk, e.g. 'short and funny', 'formal', 'reply in Amharic'." },
        timezone: { type: "string", description: "IANA time zone, e.g. Africa/Nairobi, Africa/Addis_Ababa, Europe/London." },
        morning_brief_time: {
          type: "string",
          description: "Local time for the daily morning message (reminders, weather, news) as HH:MM 24-hour, e.g. 07:00. Empty string turns it off.",
        },
        voice_replies: {
          type: "string",
          enum: ["auto", "always", "off"],
          description: "Telegram voice-note replies: auto (only when the user sends a voice message), always, or off.",
        },
        job_sources: {
          type: "string",
          description:
            "Where to get jobs: public Telegram channels (@name or https://t.me/name) and/or job website links, comma separated. Replaces the old list, so include the ones to keep.",
        },
        job_keywords: {
          type: "string",
          description: "Comma-separated words a job must mention to be shown, e.g. 'network engineer, IT, Addis Ababa'. Empty string shows all jobs.",
        },
        phone_country_code: {
          type: "string",
          description: "Country calling code used for local phone numbers in WhatsApp links, digits only, e.g. 251 (Ethiopia) or 254 (Kenya).",
        },
      },
    },
  },
  {
    name: "find_place",
    description:
      "Find a place (restaurant, shop, hotel, office, address, landmark) and get its address, rating and a Google Maps link. Use whenever the user asks where something is, for directions, or for a map/location link.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Place name plus area/city, e.g. 'Chanoly Noodle Atlas, Addis Ababa'." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_jobs",
    description:
      "Get the latest job posts from the user's saved job sources (public Telegram job channels and/or job websites). Use when the user asks about jobs, vacancies or openings.",
    parameters: {
      type: "object",
      properties: {
        sources: {
          type: "string",
          description: "Optional: channels/links to read instead of the saved ones, comma separated (e.g. '@somechannel').",
        },
        keywords: {
          type: "string",
          description: "Optional: comma-separated filter words. Leave out to use the saved job_keywords; pass 'all' to show everything.",
        },
      },
    },
  },
  {
    name: "add_task",
    description:
      "Add an item to the user's to-do list. Use for things to do without a fixed reminder time ('add buy milk to my list', 'I need to renew my passport').",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "The task, short and clear." },
        due_date: { type: "string", description: "Optional due date as YYYY-MM-DD (convert 'Friday', 'next week' using the current date)." },
        priority: { type: "string", enum: ["high", "normal", "low"], description: "Optional priority (default normal)." },
      },
      required: ["text"],
    },
  },
  {
    name: "list_tasks",
    description: "Show the user's to-do list with ids, due dates and priorities.",
    parameters: {
      type: "object",
      properties: { include_done: { type: "boolean", description: "Also show tasks finished in the last 14 days." } },
    },
  },
  {
    name: "complete_task",
    description: "Mark a to-do item as done (or not done again with done=false). Call list_tasks first if you don't know the id.",
    parameters: {
      type: "object",
      properties: { id: { type: "integer" }, done: { type: "boolean", description: "Default true." } },
      required: ["id"],
    },
  },
  {
    name: "delete_task",
    description: "Remove a to-do item completely by id.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
  },
  {
    name: "get_weather",
    description: "Current weather and a forecast of up to 7 days for any city or place. Use for all weather questions.",
    parameters: {
      type: "object",
      properties: {
        location: { type: "string", description: "City and country, e.g. 'Addis Ababa, Ethiopia' or 'Nairobi, Kenya'." },
        days: { type: "integer", description: "Days of forecast, 1-7 (default 3)." },
      },
      required: ["location"],
    },
  },
  {
    name: "read_webpage",
    description:
      "Open a web page or link and read its text, or watch a YouTube video and summarise it. Use whenever the user sends a link or asks about a specific page, article or video.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "The full link." },
        question: { type: "string", description: "Optional: what the user wants to know about it (used for YouTube videos)." },
      },
      required: ["url"],
    },
  },
  {
    name: "convert_currency",
    description: "Convert money between currencies using today's official exchange rates (e.g. USD to ETB, KES to EUR).",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number" },
        from: { type: "string", description: "3-letter code, e.g. USD." },
        to: { type: "string", description: "3-letter code, e.g. ETB." },
      },
      required: ["amount", "from", "to"],
    },
  },
  {
    name: "calculate",
    description:
      "Exact calculator. Supports + - * / % ^, brackets and sqrt, abs, round, floor, ceil, log, ln, sin, cos, tan, pi, e. Use for any arithmetic (percentages: write 15% of 200 as 0.15*200).",
    parameters: {
      type: "object",
      properties: { expression: { type: "string", description: "e.g. (1200*12)*0.85 or sqrt(2)^3" } },
      required: ["expression"],
    },
  },
  {
    name: "phone_action",
    description:
      "Do something on the user's phone: open an app (WhatsApp, Telegram, YouTube, Maps, Facebook, Instagram, TikTok, Chrome, Gmail, Spotify, Play Store, any other app by name), start a phone call, open a WhatsApp chat or an SMS to a saved contact or a number. Use whenever the user says open/launch an app, or call/ring/phone/text/WhatsApp someone, in any language (e.g. Amharic 'ክፈት' = open, 'ደውል' = call).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["open_app", "call", "whatsapp", "sms"] },
        target: {
          type: "string",
          description: "For open_app: the app name in English (e.g. 'WhatsApp'). For call/whatsapp/sms: the contact's name as the user said it, or a phone number.",
        },
      },
      required: ["action", "target"],
    },
  },
  {
    name: "save_contact",
    description:
      "Save or update a phone contact so the user can later say 'call <name>'. Use when the user says things like 'save Abebe as 0911223344' or 'Abebe's number is ...'. Don't also save it with save_memory.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name as the user will say it, e.g. 'Abebe' or 'Mum'." },
        phone: { type: "string", description: "The phone number, as given (keep a leading + if any)." },
      },
      required: ["name", "phone"],
    },
  },
  {
    name: "list_contacts",
    description: "List the user's saved phone contacts.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "delete_contact",
    description: "Delete a saved phone contact by name.",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
  {
    name: "web_search",
    description:
      "Search the web for current or factual information: news, prices, weather, sports, opening hours, recent events, or anything you are unsure about or that may have changed.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "A clear search query." } },
      required: ["query"],
    },
  },
];

type Args = Record<string, unknown>;

export async function runTool(name: string, args: Args, ctx: ToolContext): Promise<Record<string, unknown>> {
  try {
    switch (name) {
      case "save_memory": {
        const note = await addNote(String(args.content ?? "").trim());
        return { ok: true, id: note.id };
      }
      case "delete_memory":
        return { ok: await deleteNote(Number(args.id)) };
      case "set_reminder": {
        const due = new Date(String(args.due_at));
        if (Number.isNaN(due.getTime())) return { ok: false, error: "Invalid due_at. Use ISO 8601 with offset." };
        if (due.getTime() < Date.now() - 60_000) return { ok: false, error: "That time is in the past." };
        const chatId = ctx.channel === "telegram" && ctx.chatId ? ctx.chatId : ownerChatId();
        if (!chatId) return { ok: false, error: "No Telegram chat is set up to receive reminders." };
        const r = await addReminder(chatId, String(args.text ?? "").trim(), due);
        const repeat = String(args.repeat ?? "none");
        if ((REPEATS as readonly string[]).includes(repeat)) await setReminderRepeat(r.id, repeat as Repeat);
        return {
          ok: true,
          id: r.id,
          will_send_at_local_time: formatLocal(due, ctx.profile.timezone),
          repeat: (REPEATS as readonly string[]).includes(repeat) ? repeat : "none",
          delivered_via: "Telegram",
        };
      }
      case "list_reminders": {
        const [list, repeats] = await Promise.all([listUpcomingReminders(), getReminderRepeats()]);
        return {
          reminders: list.map((r) => ({
            id: r.id,
            text: r.text,
            when: formatLocal(new Date(r.due_at), ctx.profile.timezone),
            repeat: repeats.get(r.id) ?? "none",
          })),
        };
      }
      case "cancel_reminder":
        return { ok: await deleteReminder(Number(args.id)) };
      case "update_profile": {
        const p = await updateProfile(args as Partial<Profile>);
        Object.assign(ctx.profile, p);
        return { ok: true, profile: p };
      }
      case "web_search":
        return await webSearch(String(args.query ?? ""));
      case "get_jobs": {
        const kw = args.keywords == null ? ctx.profile.job_keywords : String(args.keywords);
        return await fetchJobs(String(args.sources || ctx.profile.job_sources || ""), /^all$/i.test(kw.trim()) ? "" : kw);
      }
      case "add_task": {
        const priority = ["high", "normal", "low"].includes(String(args.priority)) ? (String(args.priority) as "high") : undefined;
        const t = await addTask(String(args.text ?? "").trim(), args.due_date ? String(args.due_date) : undefined, priority);
        return { ok: true, task: t };
      }
      case "list_tasks": {
        const list = await listTasks(Boolean(args.include_done));
        return {
          tasks: list.map((t) => ({ id: t.id, text: t.text, due: t.due, priority: t.priority ?? "normal", done: Boolean(t.done_at) })),
          today: localIso(new Date(), ctx.profile.timezone).slice(0, 10),
        };
      }
      case "complete_task": {
        const t = await completeTask(Number(args.id), args.done !== false);
        return t ? { ok: true, task: t.text, done: Boolean(t.done_at) } : { ok: false, error: "No task with that id." };
      }
      case "delete_task":
        return { ok: await deleteTask(Number(args.id)) };
      case "get_weather":
        return await getWeather(String(args.location ?? ""), Number(args.days ?? 3));
      case "read_webpage":
        return await readWebpage(String(args.url ?? ""), String(args.question ?? ""));
      case "convert_currency":
        return await convertCurrency(Number(args.amount), String(args.from ?? ""), String(args.to ?? ""));
      case "calculate": {
        const expression = String(args.expression ?? "");
        return { expression, result: calculate(expression) };
      }
      case "find_place":
        return await findPlace(String(args.query ?? ""));
      case "phone_action":
        return await phoneAction(String(args.action ?? ""), String(args.target ?? ""), ctx);
      case "save_contact": {
        const list = await saveContacts([{ name: String(args.name ?? ""), phone: String(args.phone ?? "") }]);
        return { ok: true, saved: { name: String(args.name), phone: String(args.phone) }, total_contacts: list.length };
      }
      case "list_contacts":
        return { contacts: await listContacts() };
      case "delete_contact":
        return { ok: await deleteContact(String(args.name ?? "")) };
      default:
        return { ok: false, error: `Unknown tool ${name}` };
    }
  } catch (err) {
    console.error(`Tool ${name} failed`, err);
    if (err instanceof NoDatabaseError) return { ok: false, error: err.message };
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Build the phone action. The app turns `client_action` into a button (and
 * opens it straight away when the phone allows); Telegram gets a tappable link.
 */
async function phoneAction(action: string, target: string, ctx: ToolContext): Promise<Record<string, unknown>> {
  const t = target.trim();
  if (!t) return { ok: false, error: "Say which app or which person." };
  const telegram = ctx.channel === "telegram";
  if (action === "open_app") {
    const app = findApp(t);
    if (app) {
      const a = openApp(app);
      return {
        ok: true,
        client_action: a,
        note: telegram
          ? `This is Telegram, which can't open apps on the phone. Give the user this link to tap: ${app.webUrl}`
          : `The app is opening ${app.name} (or shows a button to tap). Reply in a few words only.`,
      };
    }
    if (isBlockedApp(t)) {
      return {
        ok: false,
        error: `Phones don't let web apps open ${t}. Suggest saying "Hey Google, open ${t}" instead.`,
      };
    }
    const a = storeSearch(t);
    return {
      ok: true,
      client_action: a,
      note: `Unknown app, so this opens the Play Store search for "${t}", where the user can tap Open. Tell them that.${
        telegram ? ` Link: ${a.type === "open" ? a.webUrl : ""}` : ""
      }`,
    };
  }
  if (action !== "call" && action !== "whatsapp" && action !== "sms") return { ok: false, error: `Unknown action ${action}` };

  const isNumber = /^\+?[\d\s\-()]{6,}$/.test(t);
  const contact = isNumber ? { name: t, phone: t } : findContact(await listContacts(), t);
  if (!contact) {
    const a: PhoneAction = { type: "pick_contact", name: t, then: action };
    return {
      ok: false,
      error: `No saved contact called "${t}".`,
      ...(telegram ? {} : { client_action: a }),
      next_step: telegram
        ? `Ask for ${t}'s number, then save it with save_contact (e.g. "save ${t} as 0911 22 33 44").`
        : `The app shows a button to pick ${t} from the phone's contacts. Tell the user to tap it, or to say "save ${t} as <number>".`,
    };
  }
  const a = contactAction(action, contact, ctx.profile.phone_country_code);
  const what = action === "call" ? "call" : action === "sms" ? "text message" : "WhatsApp chat";
  return {
    ok: true,
    contact: contact.name,
    client_action: a,
    note: telegram
      ? action !== "whatsapp"
        ? `Telegram can't start calls or texts. Give the number on its own line so the user can tap it: ${"phone" in a ? a.phone : ""}`
        : `Give this link so the user can tap it: ${"webUrl" in a ? a.webUrl : ""}`
      : `The app is opening the ${what} with ${contact.name} (Android shows the dialer; the user presses the green button). Reply in a few words only.`,
  };
}

/**
 * Free web search using Gemini's built-in Google Search grounding
 * (included in the Gemini API free tier, with a daily limit).
 */
export async function webSearch(query: string): Promise<Record<string, unknown>> {
  // 1) Tavily, if you added a free TAVILY_API_KEY (1,000 searches/month, no card).
  if (process.env.TAVILY_API_KEY) {
    const r = await tavilySearch(query).catch((err) => {
      console.warn("Tavily failed", err);
      return null;
    });
    if (r) return r;
  }
  // 1b) Serper (Google results), if you added a free SERPER_API_KEY (2,500 free searches, no card).
  if (process.env.SERPER_API_KEY) {
    const r = await serperSearch(query).catch((err) => {
      console.warn("Serper failed", err);
      return null;
    });
    if (r) return r;
  }
  // 2) Gemini's Google Search grounding (free tier, daily limit).
  const g = await geminiSearch(query);
  if (g) return g;
  // 3) DuckDuckGo results page (free, no key).
  const d = await duckSearch(query).catch((err) => {
    console.warn("DuckDuckGo failed", err);
    return null;
  });
  if (d) return d;
  // 4) Wikipedia (free, no key): good for facts about places, people and things.
  const w = await wikiSearch(query).catch(() => null);
  if (w) return w;
  return { ok: false, error: "Web search is unavailable right now." };
}

async function tavilySearch(query: string): Promise<Record<string, unknown> | null> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({ query, max_results: 5, include_answer: true }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const data = (await res.json()) as { answer?: string; results?: { title: string; url: string; content: string }[] };
  const results = (data.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.content?.slice(0, 400) }));
  return results.length || data.answer ? { answer: data.answer, results } : null;
}

/** Google Maps search link that always works, even without an API. */
function mapsSearchLink(q: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export async function findPlace(query: string): Promise<Record<string, unknown>> {
  if (process.env.SERPER_API_KEY) {
    try {
      const res = await fetch("https://google.serper.dev/places", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-KEY": process.env.SERPER_API_KEY },
        body: JSON.stringify({ q: query }),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          places?: {
            title: string;
            address?: string;
            latitude?: number;
            longitude?: number;
            rating?: number;
            ratingCount?: number;
            category?: string;
            phoneNumber?: string;
            website?: string;
            cid?: string;
          }[];
        };
        const places = (data.places ?? []).slice(0, 5).map((p) => ({
          name: p.title,
          address: p.address,
          category: p.category,
          rating: p.rating,
          reviews: p.ratingCount,
          phone: p.phoneNumber,
          website: p.website,
          google_maps:
            p.latitude != null && p.longitude != null
              ? `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`
              : p.cid
                ? `https://maps.google.com/?cid=${p.cid}`
                : mapsSearchLink(`${p.title} ${p.address ?? ""}`),
        }));
        if (places.length) {
          return { places, note: "Share the google_maps link(s) as plain URLs so the user can tap them." };
        }
      } else {
        console.warn(`Serper places failed ${res.status}`);
      }
    } catch (err) {
      console.warn("Serper places error", err);
    }
  }
  return {
    places: [],
    google_maps_search: mapsSearchLink(query),
    note: "No exact match found; give the user this Google Maps search link.",
  };
}

async function serperSearch(query: string): Promise<Record<string, unknown> | null> {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-KEY": process.env.SERPER_API_KEY! },
    body: JSON.stringify({ q: query, num: 6 }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Serper ${res.status}`);
  const data = (await res.json()) as {
    answerBox?: { answer?: string; snippet?: string };
    knowledgeGraph?: { title?: string; description?: string; attributes?: Record<string, string> };
    places?: { title: string; address?: string; rating?: number }[];
    organic?: { title: string; link: string; snippet?: string }[];
  };
  const results = (data.organic ?? []).slice(0, 6).map((r) => ({ title: r.title, url: r.link, snippet: r.snippet }));
  if (!results.length && !data.answerBox && !data.knowledgeGraph) return null;
  return {
    answer: data.answerBox?.answer ?? data.answerBox?.snippet,
    knowledge: data.knowledgeGraph,
    places: data.places?.slice(0, 5),
    results,
  };
}

function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function duckSearch(query: string): Promise<Record<string, unknown> | null> {
  const res = await fetch("https://html.duckduckgo.com/html/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "Mozilla/5.0 (compatible; PersonalAssistant/1.0)",
    },
    body: new URLSearchParams({ q: query }).toString(),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`DuckDuckGo ${res.status}`);
  const html = await res.text();
  const results: { title: string; url: string; snippet: string }[] = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && results.length < 6) {
    let url = m[1];
    const uddg = url.match(/uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.includes("duckduckgo.com/y.js")) continue; // ads
    results.push({ title: decodeHtml(m[2]), url, snippet: decodeHtml(m[3]) });
  }
  if (!results.length) console.warn("DuckDuckGo returned no parsable results");
  return results.length ? { results, note: "Search result snippets; summarise them for the user." } : null;
}

async function wikiSearch(query: string): Promise<Record<string, unknown> | null> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=4&srsearch=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "PersonalAssistant/1.0 (personal use)" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { query?: { search?: { title: string; snippet: string }[] } };
  const results = (data.query?.search ?? []).map((r) => ({
    title: r.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`,
    snippet: decodeHtml(r.snippet),
  }));
  return results.length
    ? { results, note: "Only Wikipedia was available, so this may not be current or local. Say so if it matters." }
    : null;
}

async function geminiSearch(query: string): Promise<Record<string, unknown> | null> {
  const apiKey = process.env.GEMINI_API_KEY!;
  for (const model of ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash"]) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `Search the web and give a factual, up-to-date summary with key details (numbers, dates, names) for: ${query}` }] }],
          tools: [{ google_search: {} }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1500 },
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        console.warn(`web_search ${model} failed ${res.status}: ${(await res.text()).slice(0, 300)}`);
        // Grounding quota is shared across models; if one is rate limited, skip to the free fallback.
        if (res.status === 429) break;
        continue;
      }
      const data = (await res.json()) as {
        candidates?: {
          content?: { parts?: { text?: string }[] };
          groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] };
        }[];
      };
      const c = data.candidates?.[0];
      const summary = c?.content?.parts?.map((p) => p.text ?? "").join("").trim();
      const sources = (c?.groundingMetadata?.groundingChunks ?? [])
        .map((g) => g.web?.title)
        .filter(Boolean)
        .slice(0, 5);
      if (summary) return { results: summary, sources };
    } catch (err) {
      console.warn(`web_search ${model} error`, err);
    }
  }
  return null;
}

/** Text block describing saved memories, added to the system prompt. */
export async function memoryBlock(): Promise<string> {
  const notes = await listNotes(100);
  if (!notes.length) return "";
  return [
    "Things you have saved about the user (id: note). Use them naturally when relevant:",
    ...notes.reverse().map((n) => `- [${n.id}] ${n.content}`),
  ].join("\n");
}

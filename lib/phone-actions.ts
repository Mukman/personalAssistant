/**
 * "Open WhatsApp" / "Call Abebe": phone actions the assistant can do.
 *
 * This file has no server-only code, so the web app uses it too: simple
 * commands are understood right on the phone (instant, no AI needed), and
 * the AI uses the same app list through the `phone_action` tool.
 *
 * What a web app can and can't do (Android, Chrome):
 * - It CAN start a phone call screen (tel:), an SMS (sms:), an email (mailto:),
 *   a WhatsApp chat, and open apps that accept web links (WhatsApp, Telegram,
 *   YouTube, Maps, Facebook, Instagram, TikTok, X, Spotify, Chrome, Play Store…).
 * - It can NOT press the green call button for you (Android always shows the
 *   dialer first), and can NOT open Camera, Settings, Clock, Calculator or the
 *   Gallery, because those apps don't accept links from websites.
 * - The phone only opens another app right after a tap, so when the browser
 *   blocks it the app shows a big button to tap instead.
 */

export interface Contact {
  name: string;
  phone: string;
}

export type PhoneAction =
  | { type: "call"; name: string; phone: string; url: string }
  | { type: "sms"; name: string; phone: string; url: string }
  | { type: "whatsapp"; name: string; phone: string; url: string; webUrl: string }
  | { type: "open"; app: string; url: string; webUrl: string }
  /** The contact isn't saved yet: let the user pick it from the phone's contacts. */
  | { type: "pick_contact"; name: string; then: "call" | "sms" | "whatsapp" };

export interface AppInfo {
  id: string;
  name: string;
  /** Lower-case names people say, including Amharic. */
  aliases: string[];
  /** Android Chrome link that opens the app (falls back to the Play Store if it isn't installed). */
  url: string;
  /** Plain https link (for Telegram and computers). */
  webUrl: string;
}

/** Android intent link: opens `pkg` with a web/app link, or its Play Store page if missing. */
function intent(target: string, scheme: string, pkg: string, fallback?: string): string {
  const fb = fallback ? `S.browser_fallback_url=${encodeURIComponent(fallback)};` : "";
  return `intent://${target}#Intent;scheme=${scheme};package=${pkg};${fb}end`;
}

export const APPS: AppInfo[] = [
  {
    id: "whatsapp",
    name: "WhatsApp",
    aliases: ["whatsapp", "whats app", "whatsup", "watsapp", "wats app", "ዋትስአፕ", "ዋትሳፕ", "ዋትስ አፕ"],
    url: intent("send", "whatsapp", "com.whatsapp"),
    webUrl: "https://web.whatsapp.com/",
  },
  {
    id: "telegram",
    name: "Telegram",
    aliases: ["telegram", "telegrem", "ቴሌግራም", "ቴሌግራም", "ቴሌግራም"],
    url: intent("resolve?domain=telegram", "tg", "org.telegram.messenger"),
    webUrl: "https://web.telegram.org/",
  },
  {
    id: "youtube",
    name: "YouTube",
    aliases: ["youtube", "you tube", "ዩቲዩብ", "ዩትዩብ"],
    url: intent("www.youtube.com/", "https", "com.google.android.youtube"),
    webUrl: "https://www.youtube.com/",
  },
  {
    id: "maps",
    name: "Google Maps",
    aliases: ["maps", "google maps", "map", "ካርታ", "ጎግል ማፕ"],
    url: intent("maps.google.com/", "https", "com.google.android.apps.maps"),
    webUrl: "https://maps.google.com/",
  },
  {
    id: "chrome",
    name: "Chrome",
    aliases: ["chrome", "google chrome", "browser", "ክሮም"],
    url: intent("www.google.com/", "https", "com.android.chrome"),
    webUrl: "https://www.google.com/",
  },
  {
    id: "google",
    name: "Google",
    aliases: ["google", "google search", "ጎግል"],
    url: intent("www.google.com/", "https", "com.google.android.googlequicksearchbox"),
    webUrl: "https://www.google.com/",
  },
  {
    id: "facebook",
    name: "Facebook",
    aliases: ["facebook", "fb", "ፌስቡክ", "ፌስ ቡክ"],
    url: intent("www.facebook.com/", "https", "com.facebook.katana"),
    webUrl: "https://www.facebook.com/",
  },
  {
    id: "messenger",
    name: "Messenger",
    aliases: ["messenger", "facebook messenger", "ሜሴንጀር"],
    url: intent("www.messenger.com/", "https", "com.facebook.orca"),
    webUrl: "https://www.messenger.com/",
  },
  {
    id: "instagram",
    name: "Instagram",
    aliases: ["instagram", "insta", "ኢንስታግራም"],
    url: intent("www.instagram.com/", "https", "com.instagram.android"),
    webUrl: "https://www.instagram.com/",
  },
  {
    id: "tiktok",
    name: "TikTok",
    aliases: ["tiktok", "tik tok", "ቲክቶክ", "ቲክ ቶክ"],
    url: intent("www.tiktok.com/", "https", "com.zhiliaoapp.musically"),
    webUrl: "https://www.tiktok.com/",
  },
  {
    id: "x",
    name: "X (Twitter)",
    aliases: ["x", "twitter", "ትዊተር"],
    url: intent("x.com/", "https", "com.twitter.android"),
    webUrl: "https://x.com/",
  },
  {
    id: "spotify",
    name: "Spotify",
    aliases: ["spotify", "ስፖቲፋይ"],
    url: intent("open.spotify.com/", "https", "com.spotify.music"),
    webUrl: "https://open.spotify.com/",
  },
  {
    id: "gmail",
    name: "Gmail",
    aliases: ["gmail", "email", "mail", "e-mail", "ጂሜይል", "ኢሜይል"],
    url: "mailto:",
    webUrl: "https://mail.google.com/",
  },
  {
    id: "phone",
    name: "Phone",
    aliases: ["phone", "dialer", "phone app", "dial pad", "keypad", "ስልክ"],
    url: "tel:",
    webUrl: "tel:",
  },
  {
    id: "messages",
    name: "Messages",
    aliases: ["messages", "sms", "text messages", "መልእክት", "መልዕክት"],
    url: "sms:",
    webUrl: "sms:",
  },
  {
    id: "playstore",
    name: "Play Store",
    aliases: ["play store", "playstore", "google play", "app store", "ፕሌይ ስቶር"],
    url: intent("play.google.com/store/apps", "https", "com.android.vending"),
    webUrl: "https://play.google.com/store/apps",
  },
  {
    id: "drive",
    name: "Google Drive",
    aliases: ["drive", "google drive"],
    url: intent("drive.google.com/", "https", "com.google.android.apps.docs"),
    webUrl: "https://drive.google.com/",
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    aliases: ["linkedin", "linked in", "ሊንክድኢን"],
    url: intent("www.linkedin.com/", "https", "com.linkedin.android"),
    webUrl: "https://www.linkedin.com/",
  },
  {
    id: "zoom",
    name: "Zoom",
    aliases: ["zoom"],
    url: intent("zoom.us/", "https", "us.zoom.videomeetings"),
    webUrl: "https://zoom.us/",
  },
];

/** Apps phones don't let websites open, so we can say so honestly. */
const BLOCKED_APPS =
  /^(camera|the camera|settings|phone settings|clock|alarm|calculator|gallery|photos|files|file manager|contacts|calendar|ካሜራ|ሴቲንግ|ቅንብር|ሰዓት|ካልኩሌተር|ጋለሪ)$/i;

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.,!?;:"'“”‘’()]/g, " ")
    .replace(/\b(the|app|application|please|for me|now)\b/g, " ")
    .replace(/[።፣፤]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findApp(name: string): AppInfo | null {
  const n = normalize(name);
  if (!n) return null;
  return (
    APPS.find((a) => a.aliases.includes(n) || normalize(a.name) === n) ??
    APPS.find((a) => a.aliases.some((al) => al.length > 3 && (n.startsWith(`${al} `) || n.endsWith(` ${al}`)))) ??
    null
  );
}

export function isBlockedApp(name: string): boolean {
  return BLOCKED_APPS.test(normalize(name));
}

/** Play Store search: works for any app; the store shows an "Open" button if it's installed. */
export function storeSearch(name: string): PhoneAction {
  const q = encodeURIComponent(name);
  return {
    type: "open",
    app: name,
    url: intent(`play.google.com/store/search?q=${q}&c=apps`, "https", "com.android.vending"),
    webUrl: `https://play.google.com/store/search?q=${q}&c=apps`,
  };
}

export function openApp(app: AppInfo): PhoneAction {
  return { type: "open", app: app.name, url: app.url, webUrl: app.webUrl };
}

/** Keep the digits (and a leading +) of a phone number. */
export function cleanPhone(phone: string): string {
  const p = phone.trim();
  const digits = p.replace(/\D/g, "");
  return p.startsWith("+") || p.startsWith("00") ? `+${digits.replace(/^00/, "")}` : digits;
}

/**
 * Full international number (without +) for WhatsApp links.
 * Local numbers like 0911 22 33 44 get the saved country code (default 251, Ethiopia).
 */
export function internationalDigits(phone: string, countryCode = "251"): string {
  const p = cleanPhone(phone);
  if (p.startsWith("+")) return p.slice(1);
  const cc = countryCode.replace(/\D/g, "") || "251";
  if (p.startsWith("0")) return cc + p.slice(1);
  if (p.startsWith(cc)) return p;
  if (p.length <= 9) return cc + p;
  return p;
}

export function contactAction(type: "call" | "sms" | "whatsapp", c: Contact, countryCode?: string): PhoneAction {
  const phone = cleanPhone(c.phone);
  if (type === "call") return { type, name: c.name, phone, url: `tel:${phone}` };
  if (type === "sms") return { type, name: c.name, phone, url: `sms:${phone}` };
  const intl = internationalDigits(phone, countryCode);
  const webUrl = `https://wa.me/${intl}`;
  return { type, name: c.name, phone, url: intent(`send/?phone=${intl}`, "whatsapp", "com.whatsapp", webUrl), webUrl };
}

/** Find a saved contact by name (exact, then first name / partial, then close spelling). */
export function findContact(contacts: Contact[], name: string): Contact | null {
  const full = normalize(name).replace(/^(my|to)\s+/, "");
  // Amharic "ለአበበ" means "to Abebe": try with and without the ለ/ወደ in front.
  const bare = full.replace(/^(ለ|ወደ)\s*/, "");
  return matchContact(contacts, full) ?? (bare !== full ? matchContact(contacts, bare) : null);
}

function matchContact(contacts: Contact[], n: string): Contact | null {
  if (!n) return null;
  const byName = contacts.map((c) => ({ c, k: normalize(c.name) }));
  const exact = byName.find((x) => x.k === n);
  if (exact) return exact.c;
  const partial = byName.filter((x) => x.k.split(" ").includes(n) || x.k.startsWith(`${n} `) || n.startsWith(`${x.k} `));
  if (partial.length === 1) return partial[0].c;
  // Speech recognition often spells names a little differently (Abebe / Abeba).
  const close = byName
    .map((x) => ({ ...x, d: Math.min(...x.k.split(" ").map((w) => distance(w, n)), distance(x.k, n)) }))
    .filter((x) => x.d <= (n.length > 5 ? 2 : 1))
    .sort((a, b) => a.d - b.d);
  if (close.length && (close.length === 1 || close[0].d < close[1].d)) return close[0].c;
  return null;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

const PHONE_RE = /^\+?[\d\s\-()]{6,}$/;

/**
 * Understand simple commands on the phone, with no AI: "open WhatsApp",
 * "call Abebe", "WhatsApp Abebe", "text Sara", "ዋትስአፕ ክፈት", "ለአበበ ደውል".
 * Returns null for anything else (that goes to the AI as usual).
 * Returns `{ say }` with no action for things phones don't allow.
 */
export function parseCommand(
  text: string,
  contacts: Contact[],
  countryCode?: string,
): { action?: PhoneAction; say: string } | null {
  const t = text
    .trim()
    .replace(/^(hey|hi|ok|okay)?\s*(assistant|siri|google)?[,\s]+/i, "")
    .replace(/[.!?።]+$/, "")
    .trim();
  if (!t || t.length > 60) return null;

  let m =
    t.match(/^(?:please\s+)?(?:can you\s+|could you\s+)?(?:open|launch|start|go to|show me|show)\s+(?:the\s+)?(.+?)(?:\s+app)?(?:\s+please)?$/i) ??
    t.match(/^(.+?)\s+(?:ክፈት|ክፈቺ|ክፈትልኝ|ክፈቺልኝ|አስጀምር)$/) ??
    t.match(/^(?:ክፈት|ክፈትልኝ)\s+(.+)$/);
  if (m) {
    const name = m[1].trim();
    if (/^(it|that|this)$/i.test(name)) return null;
    const app = findApp(name);
    if (app) return { action: openApp(app), say: `Opening ${app.name}.` };
    if (isBlockedApp(name)) {
      return {
        say: `Sorry, phones don't let web apps open ${name}. Say "Hey Google, open ${name}" instead.`,
      };
    }
    return null; // unknown app: let the AI decide (it can search the Play Store)
  }

  let kind: "call" | "sms" | "whatsapp" | null = null;
  let who = "";
  if ((m = t.match(/^(?:please\s+)?(?:call|phone|ring|dial)\s+(.+?)(?:\s+(?:please|now))?$/i))) {
    kind = "call";
    who = m[1];
  } else if ((m = t.match(/^(.+?)\s+(?:ደውል|ደውይ|ደውልልኝ|ደውይልኝ)$/))) {
    kind = "call";
    who = m[1];
  } else if ((m = t.match(/^(?:whatsapp|ዋትስአፕ)\s+(.+)$/i)) || (m = t.match(/^message\s+(.+?)\s+on\s+whatsapp$/i))) {
    kind = "whatsapp";
    who = m[1];
  } else if ((m = t.match(/^(?:text|sms)\s+(.+)$/i))) {
    kind = "sms";
    who = m[1];
  }
  if (!kind) return null;
  who = who.replace(/\s+(?:on|with)\s+(?:the\s+)?(?:phone|mobile)$/i, "").trim();

  if (PHONE_RE.test(who)) {
    const c = { name: cleanPhone(who), phone: who };
    return { action: contactAction(kind, c, countryCode), say: verb(kind, c.name) };
  }
  const contact = findContact(contacts, who);
  if (contact) return { action: contactAction(kind, contact, countryCode), say: verb(kind, contact.name) };
  // Not saved: let the AI handle it (it may know the number from memory,
  // or offer to pick the person from the phone's contacts).
  return null;
}

function verb(kind: "call" | "sms" | "whatsapp", name: string): string {
  return kind === "call" ? `Calling ${name}.` : kind === "sms" ? `Opening a text to ${name}.` : `Opening WhatsApp chat with ${name}.`;
}

/**
 * The link to use on this device: Android gets the app-opening link,
 * iPhone and computers get the normal web link.
 */
export function actionHref(a: PhoneAction, android: boolean): string | null {
  if (a.type === "pick_contact") return null;
  if (android || !("webUrl" in a)) return a.url;
  return a.webUrl;
}

/** Short label for the button the user taps. */
export function actionLabel(a: PhoneAction): string {
  switch (a.type) {
    case "call":
      return `📞 Call ${a.name}`;
    case "sms":
      return `💬 Text ${a.name}`;
    case "whatsapp":
      return `🟢 WhatsApp ${a.name}`;
    case "open":
      return `📱 Open ${a.app}`;
    case "pick_contact":
      return `👤 Choose ${a.name} from my contacts`;
  }
}

// ---- Passing actions from the server to the app inside the reply text ----
const MARK_OPEN = "⁣[[action ";
const MARK_CLOSE = "]]⁣";

export function encodeAction(a: PhoneAction): string {
  return `${MARK_OPEN}${JSON.stringify(a)}${MARK_CLOSE}`;
}

/** Split a reply into the visible text and the actions hidden in it. */
export function extractActions(text: string): { text: string; actions: PhoneAction[] } {
  const actions: PhoneAction[] = [];
  let out = "";
  let i = 0;
  while (true) {
    const start = text.indexOf(MARK_OPEN, i);
    if (start < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, start);
    const end = text.indexOf(MARK_CLOSE, start);
    if (end < 0) break; // still streaming: hide the half-received marker
    try {
      const a = JSON.parse(text.slice(start + MARK_OPEN.length, end)) as PhoneAction;
      if (a && typeof a === "object" && "type" in a && isSafeAction(a)) actions.push(a);
    } catch {
      /* ignore */
    }
    i = end + MARK_CLOSE.length;
  }
  return { text: out.replace(/\n{3,}/g, "\n\n").trim(), actions };
}

/** Only allow the kinds of links this feature makes (never javascript: etc.). */
export function isSafeAction(a: PhoneAction): boolean {
  if (a.type === "pick_contact") return typeof a.name === "string";
  return /^(tel:|sms:|mailto:|intent:\/\/|https:\/\/)/.test(a.url);
}

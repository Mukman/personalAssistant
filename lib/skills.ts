/**
 * Extra free abilities (no keys needed):
 *  - weather forecasts (Open-Meteo)
 *  - reading web pages and summarising YouTube videos
 *  - currency conversion (open.er-api.com)
 *  - an exact calculator (so the AI doesn't do mental arithmetic)
 */

// ---------------- Weather (Open-Meteo, free, no key) ----------------

const WEATHER_CODES: Record<number, string> = {
  0: "clear sky",
  1: "mainly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "fog",
  48: "freezing fog",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  56: "freezing drizzle",
  57: "freezing drizzle",
  61: "light rain",
  63: "rain",
  65: "heavy rain",
  66: "freezing rain",
  67: "freezing rain",
  71: "light snow",
  73: "snow",
  75: "heavy snow",
  77: "snow grains",
  80: "light showers",
  81: "showers",
  82: "violent showers",
  85: "snow showers",
  86: "heavy snow showers",
  95: "thunderstorm",
  96: "thunderstorm with hail",
  99: "thunderstorm with heavy hail",
};

interface GeoResult {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
}

async function geocode(location: string): Promise<GeoResult | null> {
  const [name, ...rest] = location.split(",").map((s) => s.trim()).filter(Boolean);
  if (!name) return null;
  const hint = rest.join(" ").toLowerCase();
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&format=json&name=${encodeURIComponent(name)}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`Geocoding ${res.status}`);
  const data = (await res.json()) as { results?: GeoResult[] };
  const results = data.results ?? [];
  if (hint) {
    const match = results.find((r) => `${r.country ?? ""} ${r.admin1 ?? ""}`.toLowerCase().includes(hint));
    if (match) return match;
  }
  return results[0] ?? null;
}

export async function getWeather(location: string, days = 3): Promise<Record<string, unknown>> {
  const place = await geocode(location);
  if (!place) return { ok: false, error: `I couldn't find a place called "${location}".` };
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
    timezone: "auto",
    forecast_days: String(Math.min(Math.max(Math.round(days) || 3, 1), 7)),
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Weather ${res.status}`);
  const d = (await res.json()) as {
    current?: Record<string, number | string>;
    daily?: Record<string, (number | string)[]>;
  };
  const c = d.current ?? {};
  const daily = d.daily ?? {};
  return {
    place: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    now: {
      condition: WEATHER_CODES[Number(c.weather_code)] ?? "unknown",
      temperature_c: c.temperature_2m,
      feels_like_c: c.apparent_temperature,
      humidity_percent: c.relative_humidity_2m,
      wind_kmh: c.wind_speed_10m,
      precipitation_mm: c.precipitation,
    },
    forecast: (daily.time ?? []).map((date, i) => ({
      date,
      condition: WEATHER_CODES[Number(daily.weather_code?.[i])] ?? "unknown",
      min_c: daily.temperature_2m_min?.[i],
      max_c: daily.temperature_2m_max?.[i],
      chance_of_rain_percent: daily.precipitation_probability_max?.[i],
      sunrise: String(daily.sunrise?.[i] ?? "").slice(11),
      sunset: String(daily.sunset?.[i] ?? "").slice(11),
    })),
  };
}

// ---------------- Reading web pages / YouTube ----------------

const MAX_PAGE_CHARS = 12000;

/** Refuse addresses that point at the server itself or a private network. */
function isPublicUrl(u: URL): boolean {
  if (!/^https?:$/.test(u.protocol)) return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal") return false;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return false;
  // IPv6 literal: block loopback, private, link-local and IPv4-mapped addresses.
  if (h.includes(":")) return !(h === "::" || h === "::1" || /^(fc|fd|fe80|::ffff:)/.test(h));
  return true;
}

function isYouTube(u: URL): boolean {
  return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname);
}

function htmlToText(html: string): { title: string; text: string } {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { title: title.replace(/&amp;/g, "&"), text: body };
}

/** Ask Gemini to watch a public YouTube video (supported on the free tier). */
async function summariseYouTube(url: string, question: string): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  for (const model of ["gemini-flash-latest", "gemini-2.5-flash", "gemini-flash-lite-latest"]) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { fileData: { fileUri: url } },
                {
                  text:
                    question ||
                    "Summarise this video: what it is about, the main points in order, and any key facts, numbers or advice. Be concise.",
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 1500 },
        }),
        signal: AbortSignal.timeout(40000),
      });
      if (!res.ok) {
        console.warn(`YouTube summary ${model} failed ${res.status}`);
        if (res.status === 400) break; // private/unsupported video: no model will manage
        continue;
      }
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
      if (text) return text;
    } catch (err) {
      console.warn(`YouTube summary ${model} error`, err);
    }
  }
  return null;
}

export async function readWebpage(rawUrl: string, question = ""): Promise<Record<string, unknown>> {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
  } catch {
    return { ok: false, error: "That doesn't look like a web address." };
  }
  if (!isPublicUrl(url)) return { ok: false, error: "I can only open public web pages." };

  if (isYouTube(url)) {
    const summary = await summariseYouTube(url.toString(), question);
    if (summary) return { url: url.toString(), type: "youtube video", content: summary };
  }

  // Follow redirects by hand so each hop is checked too.
  let res: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; PersonalAssistant/1.0)",
        Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) break;
    url = new URL(loc, url);
    if (!isPublicUrl(url)) return { ok: false, error: "I can only open public web pages." };
    res = null;
  }
  if (!res) return { ok: false, error: "That link redirects too many times." };
  if (!res.ok) return { ok: false, error: `The page answered with error ${res.status}.` };
  const type = res.headers.get("content-type") ?? "";
  if (!/text\/|json|xml/.test(type)) {
    return { ok: false, error: `That link is a ${type.split(";")[0] || "file"}, not a web page. Ask the user to send the file itself.` };
  }
  const raw = (await res.text()).slice(0, 2_000_000);
  const { title, text } = /html/.test(type) ? htmlToText(raw) : { title: "", text: raw };
  return {
    url: url.toString(),
    title,
    content: text.slice(0, MAX_PAGE_CHARS),
    truncated: text.length > MAX_PAGE_CHARS,
  };
}

// ---------------- Currency (open.er-api.com, free, no key) ----------------

let rateCache: { base: string; at: number; rates: Record<string, number> } | null = null;

export async function convertCurrency(amount: number, from: string, to: string): Promise<Record<string, unknown>> {
  const f = from.trim().toUpperCase();
  const t = to.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(f) || !/^[A-Z]{3}$/.test(t)) return { ok: false, error: "Use 3-letter currency codes like USD, ETB, KES, EUR." };
  if (!rateCache || rateCache.base !== "USD" || Date.now() - rateCache.at > 3 * 3600_000) {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Exchange rates ${res.status}`);
    const data = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_utc?: string };
    if (data.result !== "success" || !data.rates) throw new Error("Exchange rates unavailable");
    rateCache = { base: "USD", at: Date.now(), rates: data.rates };
  }
  const rf = rateCache.rates[f];
  const rt = rateCache.rates[t];
  if (!rf || !rt) return { ok: false, error: `Unknown currency: ${!rf ? f : t}.` };
  const rate = rt / rf;
  return {
    amount,
    from: f,
    to: t,
    result: Math.round(amount * rate * 100) / 100,
    rate: Number(rate.toPrecision(6)),
    note: "Official mid-market rate, updated daily. Street or bank rates can differ.",
  };
}

// ---------------- Calculator (safe, no eval) ----------------

const FUNCS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  ln: Math.log,
  log: Math.log10,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  exp: Math.exp,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

/** Evaluate + - * / % ^ ( ) with functions like sqrt(); throws on anything else. */
export function calculate(expression: string): number {
  const src = expression.replace(/,/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/\*\*/g, "^").toLowerCase();
  const tokens = src.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z]+|[-+*/%^()]/g) ?? [];
  if (tokens.join("") !== src.replace(/\s+/g, "")) throw new Error("The expression has characters I can't calculate.");
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];

  function primary(): number {
    const t = next();
    if (t === undefined) throw new Error("The expression ended too early.");
    if (t === "(") {
      const v = expr();
      if (next() !== ")") throw new Error("Missing closing bracket.");
      return v;
    }
    if (t === "-") return -power();
    if (t === "+") return power();
    if (/^[\d.]/.test(t)) return Number(t);
    if (t in CONSTS) return CONSTS[t];
    if (t in FUNCS) {
      if (next() !== "(") throw new Error(`Use brackets with ${t}(...)`);
      const v = expr();
      if (next() !== ")") throw new Error("Missing closing bracket.");
      return FUNCS[t](v);
    }
    throw new Error(`I don't know "${t}".`);
  }
  function power(): number {
    const base = primary();
    if (peek() === "^") {
      next();
      return base ** power();
    }
    return base;
  }
  function term(): number {
    let v = power();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next();
      const r = power();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function expr(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") v = next() === "+" ? v + term() : v - term();
    return v;
  }

  const result = expr();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]}".`);
  if (!Number.isFinite(result)) throw new Error("The result isn't a finite number (division by zero?).");
  return Number(result.toPrecision(12));
}

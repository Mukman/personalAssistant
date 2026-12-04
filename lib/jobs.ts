/**
 * Free job-listing reader. Reads public Telegram job channels (through their
 * public web preview at t.me/s/<channel>) and job websites, so the assistant
 * can show the latest jobs in Telegram and the web app.
 *
 * Telegram channels: a bot can't read channels it doesn't run, but every
 * public channel has a free, no-login web page with its latest ~20 posts.
 *
 * Websites:
 * Works without any API key. It understands, in order:
 *  1. RSS / Atom feeds (many job boards have one),
 *  2. schema.org JobPosting data embedded in the page (JSON-LD, used for Google Jobs),
 *  3. plain links on the page that look like job ads.
 * If the site blocks us or builds its page with JavaScript, it falls back to a
 * web search limited to that site.
 */

import { webSearch } from "./tools";

export interface Job {
  title: string;
  url?: string;
  company?: string;
  location?: string;
  posted?: string;
  deadline?: string;
  summary?: string;
}

const UA =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const MAX_JOBS = 15;

function clean(s: unknown, max = 300): string | undefined {
  if (typeof s !== "string") return undefined;
  const t = s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&rsquo;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function absolute(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    return new URL(href.replace(/&amp;/g, "&"), base).toString();
  } catch {
    return undefined;
  }
}

function normaliseUrl(raw: string): string {
  const u = raw.trim();
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

// ---- 1. RSS / Atom ----
function parseFeed(xml: string, base: string): Job[] {
  const jobs: Job[] = [];
  const items = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) ?? [];
  for (const it of items) {
    const tag = (name: string) => it.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1];
    const link = tag("link") ?? it.match(/<link\b[^>]*href="([^"]+)"/i)?.[1];
    const title = clean(tag("title"), 160);
    if (!title) continue;
    jobs.push({
      title,
      url: absolute(clean(link, 1000), base),
      company: clean(tag("job_listing:company") ?? tag("company") ?? tag("dc:creator"), 100),
      location: clean(tag("job_listing:location") ?? tag("location"), 100),
      posted: clean(tag("pubDate") ?? tag("published") ?? tag("updated"), 40),
      summary: clean(tag("description") ?? tag("summary") ?? tag("content"), 220),
    });
  }
  return jobs;
}

// ---- 2. schema.org JobPosting (JSON-LD) ----
type Json = Record<string, unknown>;

function collectPostings(node: unknown, out: Json[]): void {
  if (Array.isArray(node)) return node.forEach((n) => collectPostings(n, out));
  if (!node || typeof node !== "object") return;
  const o = node as Json;
  const type = o["@type"];
  if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) out.push(o);
  for (const key of ["@graph", "itemListElement", "item", "mainEntity"]) if (o[key]) collectPostings(o[key], out);
}

function placeOf(loc: unknown): string | undefined {
  const first = Array.isArray(loc) ? loc[0] : loc;
  if (!first || typeof first !== "object") return clean(first);
  const addr = (first as Json).address;
  if (typeof addr === "string") return clean(addr, 100);
  if (addr && typeof addr === "object") {
    const a = addr as Json;
    return clean([a.addressLocality, a.addressRegion, a.addressCountry].filter((x) => typeof x === "string").join(", "), 100);
  }
  return undefined;
}

function parseJsonLd(html: string, base: string): Job[] {
  const postings: Json[] = [];
  const blocks = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  for (const b of blocks) {
    const body = b.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
    try {
      collectPostings(JSON.parse(body), postings);
    } catch {
      /* ignore broken JSON */
    }
  }
  return postings.map((p) => {
    const org = p.hiringOrganization;
    return {
      title: clean(p.title, 160) ?? "Job",
      url: absolute((p.url as string) ?? (p["@id"] as string), base),
      company: clean(org && typeof org === "object" ? (org as Json).name : org, 100),
      location: placeOf(p.jobLocation) ?? (p.jobLocationType === "TELECOMMUTE" ? "Remote" : undefined),
      posted: clean(p.datePosted, 40),
      deadline: clean(p.validThrough, 40),
      summary: clean(p.description, 220),
    };
  });
}

// ---- 3. Links that look like job ads ----
const JOBBY_URL = /job|career|vacan|position|opening|opportunit|recruit|hiring|employ|tender|intern/i;
const SKIP_TEXT = /^(home|about|contact|login|log in|sign ?up|register|next|previous|more|read more|apply|apply now|view|details|jobs?|careers?|search|privacy|terms|faq|blog|\d+|»|«|›|‹)$/i;

function parseLinks(html: string, base: string): Job[] {
  const host = new URL(base).host;
  const seen = new Set<string>();
  const jobs: Job[] = [];
  const re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const url = absolute(m[1], base);
    const title = clean(m[2], 160);
    if (!url || !title || title.length < 6 || SKIP_TEXT.test(title)) continue;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    if (u.host !== host || !JOBBY_URL.test(u.pathname + u.search)) continue;
    // Skip listing/category pages: a job ad usually has a slug or id after the "job" part.
    if (u.pathname.replace(/\/+$/, "").split("/").length < 3 && !/\d/.test(u.pathname + u.search)) continue;
    if (seen.has(u.toString())) continue;
    seen.add(u.toString());
    jobs.push({ title, url: u.toString() });
  }
  return jobs;
}

// ---- Telegram channels ----
/** "@name", "name", "t.me/name" or "https://t.me/s/name" -> "name"; null if it isn't a channel. */
export function channelName(source: string): string | null {
  const s = source.trim();
  const link = s.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([A-Za-z0-9_]{4,})\/?(?:\?.*)?$/i);
  if (link) return link[1];
  const at = s.match(/^@([A-Za-z0-9_]{4,})$/);
  if (at) return at[1];
  return null;
}

function parseChannel(html: string, channel: string): Job[] {
  const jobs: Job[] = [];
  const posts = html.split(/<div class="tgme_widget_message_wrap/).slice(1);
  for (const p of posts) {
    const id = p.match(/data-post="([^"]+)"/)?.[1];
    const textHtml = p.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    if (!textHtml) continue;
    // Keep line breaks: each line of a post is usually one field ("Location: ...").
    const lines = textHtml
      .split(/<br\s*\/?>|<\/p>|<\/div>/i)
      .map((l) => clean(l, 300))
      .filter((l): l is string => Boolean(l));
    if (!lines.length) continue;
    const text = lines.join("\n");
    const firstLine = clean(lines[0], 160) ?? lines[0];
    const posted = p.match(/<time[^>]+datetime="([^"]+)"/)?.[1];
    const field = (re: RegExp) => text.match(re)?.[1]?.trim().slice(0, 100);
    jobs.push({
      title: firstLine,
      url: id ? `https://t.me/${id}` : `https://t.me/s/${channel}`,
      company: field(/(?:company|organization|employer|hiring)\s*[:\-–]\s*([^\n•|]+)/i),
      location: field(/(?:location|place of work|city|work place)\s*[:\-–]\s*([^\n•|]+)/i),
      deadline: field(/(?:deadline|closing date|apply before|last date)\s*[:\-–]?\s*([^\n•|]+)/i),
      posted,
      summary: clean(text, 300),
    });
  }
  return jobs.reverse(); // newest first
}

async function fetchChannel(channel: string): Promise<Job[]> {
  const res = await fetch(`https://t.me/s/${channel}`, {
    headers: { "User-Agent": UA, Accept: "text/html" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`t.me answered ${res.status}`);
  const html = await res.text();
  const jobs = parseChannel(html, channel);
  if (!jobs.length && !/tgme_channel_info/.test(html)) {
    throw new Error(`@${channel} isn't a public channel (or has no preview page)`);
  }
  return jobs;
}

function matches(job: Job, keywords: string[]): boolean {
  if (!keywords.length) return true;
  const hay = [job.title, job.company, job.location, job.summary].join(" ").toLowerCase();
  return keywords.some((k) => hay.includes(k));
}

function splitKeywords(k: string | undefined): string[] {
  return (k ?? "")
    .toLowerCase()
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface JobsResult {
  ok: boolean;
  sources?: string[];
  keywords?: string[];
  jobs?: (Job & { source: string })[];
  total_found?: number;
  problems?: string[];
  search?: Record<string, unknown> | null;
  error?: string;
  note?: string;
  [key: string]: unknown;
}

/** Split a saved list like "@ethiojobs, https://t.me/x, example.com/jobs". */
export function splitSources(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
}

async function fetchWebsite(url: string): Promise<Job[]> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8" },
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  const body = (await res.text()).slice(0, 3_000_000);
  const finalUrl = res.url || url;
  const isFeed = /xml|rss|atom/i.test(res.headers.get("content-type") ?? "") || /^\s*<\?xml|<rss\b|<feed\b/i.test(body.slice(0, 500));
  if (isFeed) return parseFeed(body, finalUrl);
  const structured = parseJsonLd(body, finalUrl);
  return structured.length ? structured : parseLinks(body, finalUrl);
}

/**
 * Latest jobs from public Telegram channels and/or job websites, keeping only
 * those that mention any of the comma-separated `keywords` (if given).
 */
export async function fetchJobs(sourcesRaw: string, keywords?: string): Promise<JobsResult> {
  const sources = splitSources(sourcesRaw);
  if (!sources.length) {
    return {
      ok: false,
      error:
        "No job channels or sites are set. Ask the user which public Telegram channels (e.g. @channelname) or job website links to use, then save them with update_profile (job_sources).",
    };
  }
  const words = splitKeywords(keywords);
  const problems: string[] = [];
  const all: (Job & { source: string })[] = [];

  await Promise.all(
    sources.map(async (src) => {
      const channel = channelName(src);
      const label = channel ? `@${channel}` : src;
      try {
        const jobs = channel ? await fetchChannel(channel) : await fetchWebsite(normaliseUrl(src));
        if (!jobs.length) problems.push(`${label}: no posts found`);
        all.push(...jobs.map((j) => ({ ...j, source: label })));
      } catch (err) {
        problems.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );

  // Newest first when we know the date.
  all.sort((a, b) => (Date.parse(b.posted ?? "") || 0) - (Date.parse(a.posted ?? "") || 0));
  // Many channels repost the same ad: keep the first (newest) copy of each title.
  const seenTitles = new Set<string>();
  const unique = all.filter((j) => {
    const key = j.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    if (seenTitles.has(key)) return false;
    seenTitles.add(key);
    return true;
  });
  const filtered = unique.filter((j) => matches(j, words));

  if (filtered.length) {
    return {
      ok: true,
      sources: sources,
      keywords: words,
      total_found: all.length,
      jobs: filtered.slice(0, MAX_JOBS),
      problems: problems.length ? problems : undefined,
      note: "List each job on its own short line: title, company/location/deadline if known, and its link as a plain URL.",
    };
  }

  // Nothing readable or nothing matched: fall back to a web search for websites.
  const sites = sources.filter((s) => !channelName(s));
  let search: Record<string, unknown> | null = null;
  if (sites.length) {
    const host = new URL(normaliseUrl(sites[0])).host.replace(/^www\./, "");
    search = await webSearch(`site:${host} ${words.join(" OR ") || "jobs"} vacancy`).catch(() => null);
  }
  return {
    ok: Boolean(search && search.ok !== false),
    sources,
    keywords: words,
    total_found: all.length,
    jobs: [],
    problems: problems.length ? problems : undefined,
    search,
    note: all.length
      ? `Found ${all.length} recent posts but none mention the keywords. Tell the user and offer to show all of them.`
      : "Couldn't read any posts. Tell the user what went wrong (see problems); channels must be public.",
  };
}

/** Short Telegram-friendly text for the /jobs command. */
export function formatJobs(r: JobsResult): string {
  if (r.error) return r.error.replace(/, then save them with update_profile \(job_sources\)/, "");
  const head = `Latest jobs${r.keywords?.length ? ` matching "${r.keywords.join(", ")}"` : ""}:`;
  const issues = r.problems?.length ? `\n\n⚠️ ${r.problems.join("\n⚠️ ")}` : "";
  if (r.jobs?.length) {
    const lines = r.jobs.map((j, i) => {
      const meta = [j.company, j.location, j.deadline ? `deadline ${j.deadline}` : "", j.source].filter(Boolean).join(" · ");
      return `${i + 1}. ${j.title}${meta ? `\n   ${meta}` : ""}${j.url ? `\n   ${j.url}` : ""}`;
    });
    return `${head}\n\n${lines.join("\n\n")}${issues}`;
  }
  const results = (r.search as { results?: unknown } | null)?.results;
  if (Array.isArray(results) && results.length) {
    const lines = (results as { title?: string; url?: string }[]).map((x, i) => `${i + 1}. ${x.title ?? ""}\n   ${x.url ?? ""}`);
    return `${head}\n\n${lines.join("\n\n")}${issues}`;
  }
  if (r.total_found) return `None of the ${r.total_found} latest posts mention "${r.keywords?.join(", ")}".${issues}`;
  return `I couldn't read any jobs.${issues}\n\nChannels must be public. Send me another channel or link.`;
}

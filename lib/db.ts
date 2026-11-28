/**
 * Minimal Supabase (PostgREST) client using fetch. No SDK needed.
 *
 * Env:
 *   SUPABASE_URL            https://xxxx.supabase.co
 *   SUPABASE_KEY            publishable/anon key (or SUPABASE_SERVICE_ROLE_KEY)
 *   SUPABASE_DB_SECRET      extra secret the database checks on every request
 *                           (see supabase/schema.sql); keeps the data private
 *                           even though the publishable key is not secret.
 */

export function dbConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY));
}

function config() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!url || !key) throw new Error("Supabase is not configured");
  return { url, key, secret: process.env.SUPABASE_DB_SECRET?.trim() };
}

export async function db<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<T> {
  const { url, key, secret } = config();
  const headers: Record<string, string> = {
    apikey: key,
    "Content-Type": "application/json",
  };
  // Legacy JWT keys also go in Authorization; new sb_ keys must not.
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  if (secret) headers["x-assistant-secret"] = secret;
  if (init.prefer) headers.Prefer = init.prefer;

  const res = await fetch(`${url}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]} failed: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

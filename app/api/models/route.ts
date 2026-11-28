/** Lists the Gemini models this API key can use (for troubleshooting). Needs ?secret=CRON_SECRET. */
import { safeEqual } from "@/lib/security";
import { findPlace, webSearch } from "@/lib/tools";
import { lastTtsModel, speak } from "@/lib/tts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  if (!safeEqual(new URL(req.url).searchParams.get("secret"), process.env.CRON_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const q = new URL(req.url).searchParams.get("search");
  if (q) return Response.json(await webSearch(q));
  const place = new URL(req.url).searchParams.get("place");
  if (place) return Response.json(await findPlace(place));
  if (new URL(req.url).searchParams.get("tts")) {
    const started = Date.now();
    const mp3 = await speak("Hello! This is a voice test.");
    return Response.json({ ok: Boolean(mp3), bytes: mp3?.length ?? 0, model: lastTtsModel, ms: Date.now() - started });
  }
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
    headers: { "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
  });
  const data = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  return Response.json(
    (data.models ?? []).map((m) => `${m.name.replace("models/", "")} [${(m.supportedGenerationMethods ?? []).join(",")}]`),
  );
}

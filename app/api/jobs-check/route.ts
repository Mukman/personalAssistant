// TEMPORARY: checks that public Telegram job channels can be read. Removed before merge.
import { channelName, fetchJobs } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams.get("c") ?? "";
  const names = q.split(",").map((s) => channelName(`@${s.trim()}`)).filter((n): n is string => Boolean(n)).slice(0, 8);
  const out: Record<string, unknown> = {};
  for (const n of names) {
    const r = await fetchJobs(`@${n}`, "");
    out[n] = { found: r.total_found, problems: r.problems, sample: r.jobs?.slice(0, 3) };
  }
  return Response.json(out);
}

/** Chat endpoint used by the web app (PWA). */
import { askStream, AssistantError, MAX_MESSAGE_CHARS, sanitizeHistory } from "@/lib/assistant";
import { safeEqual } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const password = process.env.APP_PASSWORD;
  if (!password) return true;
  return safeEqual(req.headers.get("x-app-password"), password);
}

export async function POST(req: Request): Promise<Response> {
  if (!authorized(req)) {
    return Response.json({ error: "Wrong password." }, { status: 401 });
  }

  let body: { message?: unknown; history?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return Response.json({ error: "Message is empty." }, { status: 400 });
  if (message.length > MAX_MESSAGE_CHARS) {
    return Response.json({ error: `Message is too long (max ${MAX_MESSAGE_CHARS} characters).` }, { status: 400 });
  }

  // Start the reply first, so errors (busy model, bad key) come back as a
  // normal error message instead of a broken stream.
  const pieces = askStream(sanitizeHistory(body.history), message);
  let first: IteratorResult<string>;
  try {
    first = await pieces.next();
  } catch (err) {
    console.error("Chat error", err);
    const friendly = err instanceof AssistantError ? err.userMessage : "Something went wrong. Please try again.";
    return Response.json({ error: friendly }, { status: 502 });
  }

  // Then stream the rest of the reply to the app as it is written.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        if (!first.done) controller.enqueue(encoder.encode(first.value));
        for await (const piece of pieces) controller.enqueue(encoder.encode(piece));
      } catch (err) {
        console.error("Chat stream error", err);
        controller.enqueue(encoder.encode("\n\n[The reply was cut off. Please try again.]"));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

/** Lets the app check whether a password is needed and whether it's right. */
export async function GET(req: Request): Promise<Response> {
  return Response.json({
    passwordRequired: Boolean(process.env.APP_PASSWORD),
    authorized: authorized(req),
    configured: Boolean(process.env.GEMINI_API_KEY),
  });
}

/** Chat endpoint used by the web app (PWA). */
import { ask, AssistantError, MAX_MESSAGE_CHARS, sanitizeHistory } from "@/lib/assistant";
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

  try {
    const reply = await ask(sanitizeHistory(body.history), message);
    return Response.json({ reply });
  } catch (err) {
    console.error("Chat error", err);
    const friendly = err instanceof AssistantError ? err.userMessage : "Something went wrong. Please try again.";
    return Response.json({ error: friendly }, { status: 502 });
  }
}

/** Lets the app check whether a password is needed and whether it's right. */
export async function GET(req: Request): Promise<Response> {
  return Response.json({
    passwordRequired: Boolean(process.env.APP_PASSWORD),
    authorized: authorized(req),
    configured: Boolean(process.env.GEMINI_API_KEY),
  });
}

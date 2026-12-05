/**
 * Backup AI brain, used automatically when Google's free Gemini quota is used
 * up or Gemini is too busy. Works with any free OpenAI-compatible service:
 *
 *  - Groq (recommended): free key at https://console.groq.com/keys, no card.
 *    Set GROQ_API_KEY. Optional GROQ_MODEL to pick the model.
 *  - OpenRouter: free key at https://openrouter.ai/keys. Set OPENROUTER_API_KEY
 *    (uses free ":free" models only, so it never costs anything).
 *
 * The assistant's tools (memory, reminders, search…) keep working on the
 * backup too. Photos/files/voice are Gemini-only.
 */

export type Part = Record<string, unknown>;
export interface Content {
  role: "user" | "model";
  parts: Part[];
}
export type RoundEvent = { type: "text"; text: string } | { type: "call"; part: Part };

interface Provider {
  name: string;
  url: string;
  key: string;
  models: string[];
  headers?: Record<string, string>;
}

function providers(): Provider[] {
  const list: Provider[] = [];
  const groq = process.env.GROQ_API_KEY?.trim();
  if (groq) {
    const preferred = process.env.GROQ_MODEL?.trim();
    list.push({
      name: "Groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: groq,
      models: [...new Set([...(preferred ? [preferred] : []), "llama-3.3-70b-versatile", "openai/gpt-oss-120b", "openai/gpt-oss-20b"])],
    });
  }
  const openrouter = process.env.OPENROUTER_API_KEY?.trim();
  if (openrouter) {
    const preferred = process.env.OPENROUTER_MODEL?.trim();
    list.push({
      name: "OpenRouter",
      url: "https://openrouter.ai/api/v1/chat/completions",
      key: openrouter,
      // Only free models, so this can never cost money.
      models: [...new Set([...(preferred?.endsWith(":free") ? [preferred] : []), "meta-llama/llama-3.3-70b-instruct:free", "openai/gpt-oss-20b:free"])],
      headers: { "X-Title": "Personal Assistant" },
    });
  }
  return list;
}

export function backupConfigured(): boolean {
  return providers().length > 0;
}

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

/** Turn Gemini-style contents into OpenAI-style chat messages. */
function toMessages(contents: Content[], system: string): OpenAIMessage[] {
  const messages: OpenAIMessage[] = [{ role: "system", content: system }];
  let callIds: string[] = [];
  let n = 0;
  for (const c of contents) {
    const text = c.parts
      .filter((p) => typeof p.text === "string")
      .map((p) => p.text as string)
      .join("");
    if (c.role === "model") {
      const calls = c.parts.filter((p) => p.functionCall);
      callIds = calls.map(() => `call_${++n}`);
      messages.push({
        role: "assistant",
        content: text || null,
        ...(calls.length
          ? {
              tool_calls: calls.map((p, i) => {
                const fc = p.functionCall as { name: string; args?: unknown };
                return { id: callIds[i], type: "function" as const, function: { name: fc.name, arguments: JSON.stringify(fc.args ?? {}) } };
              }),
            }
          : {}),
      });
      continue;
    }
    const responses = c.parts.filter((p) => p.functionResponse);
    if (responses.length) {
      responses.forEach((p, i) => {
        const fr = p.functionResponse as { response: unknown };
        messages.push({ role: "tool", tool_call_id: callIds[i] ?? `call_${++n}`, content: JSON.stringify(fr.response).slice(0, 20000) });
      });
      continue;
    }
    const hasFile = c.parts.some((p) => p.inlineData);
    messages.push({
      role: "user",
      content: (hasFile ? "[The user attached a file, but the backup AI can't read files. Say so briefly.] " : "") + (text || ""),
    });
  }
  return messages;
}

/**
 * One model turn on a backup provider: streams text and returns tool calls
 * in Gemini's format, so the rest of the assistant doesn't need to care.
 */
export async function* backupRound(
  contents: Content[],
  system: string,
  tools: { name: string; description: string; parameters: unknown }[],
  deadline: number,
): AsyncGenerator<RoundEvent> {
  const messages = toMessages(contents, system);
  let lastError = "no backup configured";
  for (const p of providers()) {
    for (const model of p.models) {
      if (deadline - Date.now() < 3000) throw new Error(`Backup AI out of time (${lastError})`);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(1000, deadline - Date.now()));
      try {
        const res = await fetch(p.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}`, ...p.headers },
          body: JSON.stringify({
            model,
            messages,
            ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: t })) } : {}),
            temperature: 0.7,
            max_tokens: 2048,
            stream: true,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          lastError = `${p.name} ${model} ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
          console.warn(`Backup ${lastError}`);
          clearTimeout(timer);
          continue;
        }
        console.log(`Backup AI ${p.name} ${model} answering`);
        const calls = new Map<number, { name: string; args: string }>();
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        let any = false;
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
              const payload = line.slice(5).trim();
              if (payload === "[DONE]") continue;
              let data: {
                choices?: {
                  delta?: {
                    content?: string | null;
                    tool_calls?: { index: number; function?: { name?: string; arguments?: string } }[];
                  };
                }[];
              };
              try {
                data = JSON.parse(payload);
              } catch {
                continue;
              }
              const delta = data.choices?.[0]?.delta;
              if (delta?.content) {
                any = true;
                yield { type: "text", text: delta.content };
              }
              for (const tc of delta?.tool_calls ?? []) {
                const cur = calls.get(tc.index) ?? { name: "", args: "" };
                cur.name += tc.function?.name ?? "";
                cur.args += tc.function?.arguments ?? "";
                calls.set(tc.index, cur);
              }
            }
          }
        } finally {
          reader.releaseLock();
          clearTimeout(timer);
        }
        for (const c of calls.values()) {
          let args: Record<string, unknown> = {};
          try {
            args = c.args ? JSON.parse(c.args) : {};
          } catch {
            /* leave empty */
          }
          if (c.name) {
            any = true;
            yield { type: "call", part: { functionCall: { name: c.name, args } } };
          }
        }
        if (any) return;
        lastError = `${p.name} ${model} returned nothing`;
      } catch (err) {
        clearTimeout(timer);
        lastError = `${p.name} ${model}: ${String(err)}`;
        console.warn(`Backup ${lastError}`);
      }
    }
  }
  throw new Error(`All backup AI models failed (${lastError})`);
}

/** Plain one-shot text completion on the backup (used for summaries). */
export async function backupText(prompt: string): Promise<string | null> {
  if (!backupConfigured()) return null;
  let out = "";
  try {
    for await (const ev of backupRound([{ role: "user", parts: [{ text: prompt }] }], "You are a helpful assistant.", [], Date.now() + 30000)) {
      if (ev.type === "text") out += ev.text;
    }
  } catch (err) {
    console.warn("backupText failed", err);
  }
  return out.trim() || null;
}

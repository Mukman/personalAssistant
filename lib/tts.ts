/**
 * Voice-note replies: Gemini's free text-to-speech turns the reply into audio,
 * which we encode as MP3 (pure JS, no system tools) for Telegram.
 */
import { Mp3Encoder } from "@breezystack/lamejs";

const TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts",
];

export let lastTtsModel = "";
/** Longer replies are sent as text only, to save the free quota and the listener's time. */
export const MAX_SPOKEN_CHARS = 1200;

function forSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/[*_`#>]/g, "")
    .replace(/https?:\/\/\S+/g, "the link")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function pcmToMp3(pcm: Buffer, sampleRate: number): Buffer {
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const encoder = new Mp3Encoder(1, sampleRate, 64);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < samples.length; i += 1152) chunks.push(encoder.encodeBuffer(samples.subarray(i, i + 1152)));
  chunks.push(encoder.flush());
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

/** Returns an MP3 of the text being read aloud, or null if TTS is unavailable. */
export async function speak(text: string): Promise<Buffer | null> {
  const spoken = forSpeech(text);
  if (!spoken || spoken.length > MAX_SPOKEN_CHARS) return null;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  for (const model of TTS_MODELS) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `Say in a warm, natural, friendly voice:\n${spoken}` }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.TTS_VOICE?.trim() || "Kore" } } },
          },
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) {
        console.warn(`TTS ${model} failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
        continue;
      }
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
      };
      const audio = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!audio?.data) continue;
      lastTtsModel = model;
      const rate = Number(audio.mimeType?.match(/rate=(\d+)/)?.[1] ?? 24000);
      return pcmToMp3(Buffer.from(audio.data, "base64"), rate);
    } catch (err) {
      console.warn(`TTS ${model} error`, err);
    }
  }
  return null;
}

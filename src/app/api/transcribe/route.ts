import { NextRequest, NextResponse } from "next/server";
import { isSupabaseConfigured, readSession } from "@/lib/server";
import { aiProviders } from "@/lib/aiProvider";
/** Spanish voice -> text via Whisper: Groq whisper-large-v3-turbo first
 *  (free tier), OpenAI whisper-1 fallback — both OpenAI-compatible APIs.
 *  Client sends multipart form field "file" (MediaRecorder audio:
 *  audio/mp4 from iOS Safari, webm/opus from Chrome — the real
 *  filename/extension is forwarded so Whisper sniffs it correctly).
 *  With no AI key returns 501 + code so the client shows an honest
 *  "voice transcription needs setup" notice; typing/chips still work. */
export async function POST(req: NextRequest) {
  if (isSupabaseConfigured && !readSession()) return NextResponse.json({ error: "login required" }, { status: 401 });
  const providers = aiProviders();
  if (!providers.length) return NextResponse.json({ error: "transcription not configured",
    code: "transcription_not_configured", mode: "demo" }, { status: 501 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "file required" }, { status: 400 });
  const ext = /mp4|m4a|aac/i.test(file.type) ? "m4a"
    : /ogg/i.test(file.type) ? "ogg" : /wav/i.test(file.type) ? "wav"
    : /mpeg|mp3/i.test(file.type) ? "mp3" : "webm";
  const failures: string[] = [];
  for (const provider of providers) {
    const body = new FormData();
    body.append("file", file, `audio.${ext}`);
    body.append("model", provider.transcribeModel);
    body.append("language", "es");
    const r = await fetch(`${provider.baseUrl}/audio/transcriptions`, {
      method: "POST", headers: { Authorization: `Bearer ${provider.apiKey}` }, body,
    }).catch((e: any) => {
      failures.push(`${provider.name}/${provider.transcribeModel} network: ${e?.message ?? e}`);
      return null;
    });
    if (r?.ok) {
      const data = await r.json();
      return NextResponse.json({ text: data.text ?? "", mode: provider.name });
    }
    if (r) {
      const text = await r.text().catch(() => "");
      let detail = text.slice(0, 200);
      try { detail = JSON.parse(text)?.error?.message ?? detail; } catch { /* keep raw */ }
      failures.push(`${provider.name}/${provider.transcribeModel} HTTP ${r.status}: ${String(detail).slice(0, 200)}`);
    }
  }
  console.error("transcribe: all AI providers failed:", failures.join(" | "));
  return NextResponse.json({ error: `transcription failed: ${failures.join(" | ")}`,
    code: "transcription_failed" }, { status: 502 });
}

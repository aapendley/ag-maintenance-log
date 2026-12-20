import { NextRequest, NextResponse } from "next/server";
import { isSupabaseConfigured, readSession } from "@/lib/server";
/** Spanish voice -> text via OpenAI Whisper. Client sends multipart form field "file".
 *  Without OPENAI_API_KEY returns 501 so the client falls back to browser speech recognition / typing. */
export async function POST(req: NextRequest) {
  if (isSupabaseConfigured && !readSession()) return NextResponse.json({ error: "login required" }, { status: 401 });
  const key = process.env.OPENAI_API_KEY;
  if (!key) return NextResponse.json({ error: "transcription not configured", mode: "demo" }, { status: 501 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "file required" }, { status: 400 });
  const body = new FormData();
  body.append("file", file, "audio.webm");
  body.append("model", process.env.OPENAI_TRANSCRIBE_MODEL || "whisper-1");
  body.append("language", "es");
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", headers: { Authorization: `Bearer ${key}` }, body,
  });
  if (!r.ok) return NextResponse.json({ error: `OpenAI ${r.status}` }, { status: 502 });
  const data = await r.json();
  return NextResponse.json({ text: data.text ?? "", mode: "openai" });
}

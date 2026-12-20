import { NextResponse } from "next/server";
import { db, isSupabaseConfigured, readSession } from "@/lib/server";
import { aiConfigured } from "@/lib/aiProvider";
export const dynamic = "force-dynamic";
/** Tells the client which mode to run: real Supabase backend, or labeled demo.
    voiceTranscriptionConfigured lets iOS/PWA clients show an honest
    "voice needs setup" notice instead of recording into a dead end. */
export async function GET() {
  const voiceTranscriptionConfigured = aiConfigured(); // Groq or OpenAI key
  if (!isSupabaseConfigured) return NextResponse.json({ mode: "demo", session: null,
    managerPinSet: false, voiceTranscriptionConfigured });
  const { data } = await db().from("app_settings").select("key").eq("key", "manager_pin_hash").maybeSingle();
  return NextResponse.json({ mode: "supabase", session: readSession(),
    managerPinSet: Boolean(data), voiceTranscriptionConfigured });
}

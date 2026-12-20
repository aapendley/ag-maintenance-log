import { NextResponse } from "next/server";
import { db, isSupabaseConfigured, readSession } from "@/lib/server";
export const dynamic = "force-dynamic";
/** Tells the client which mode to run: real Supabase backend, or labeled demo. */
export async function GET() {
  if (!isSupabaseConfigured) return NextResponse.json({ mode: "demo", session: null, managerPinSet: false });
  const { data } = await db().from("app_settings").select("key").eq("key", "manager_pin_hash").maybeSingle();
  return NextResponse.json({ mode: "supabase", session: readSession(), managerPinSet: Boolean(data) });
}

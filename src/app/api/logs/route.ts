import { NextRequest, NextResponse } from "next/server";
import { db, isSupabaseConfigured, logToRow, readSession, rowToLog } from "@/lib/server";
export const dynamic = "force-dynamic";
const guard = () => !isSupabaseConfigured
  ? NextResponse.json({ error: "demo mode" }, { status: 409 })
  : !readSession() ? NextResponse.json({ error: "login required" }, { status: 401 }) : null;

export async function GET(req: NextRequest) {
  const g = guard(); if (g) return g;
  const q = (req.nextUrl.searchParams.get("q") || "").toLowerCase();
  const filter = req.nextUrl.searchParams.get("filter") || "all";
  const me = readSession()!;
  const { data, error } = await db().from("logs").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  let logs = (data ?? []).map(rowToLog);
  if (filter === "mine") logs = logs.filter(l => l.loggedBy === me.name);
  else if (filter === "open") logs = logs.filter(l => l.status === "open");
  else if (filter === "urgent") logs = logs.filter(l => ["high", "unsafe"].includes(l.urgency));
  else if (filter === "follow") logs = logs.filter(l => l.followUpRequired);
  if (q) logs = logs.filter(l => JSON.stringify(l).toLowerCase().includes(q));
  return NextResponse.json({ logs });
}

export async function POST(req: NextRequest) {
  const g = guard(); if (g) return g;
  const me = readSession()!;
  const { analysis, originalText = "" } = await req.json().catch(() => ({}));
  if (!analysis || typeof analysis !== "object") return NextResponse.json({ error: "analysis required" }, { status: 400 });

  // Auto-create / refresh the equipment record so history and alerts stay current.
  let equipmentId: string | null = null;
  const name = String(analysis.equipment || "").trim(), ranch = String(analysis.ranch || "").trim();
  if (name) {
    const { data: all } = await db().from("equipment").select("*");
    const existing = (all ?? []).find((e: any) => e.name.toLowerCase() === name.toLowerCase() && (e.ranch || "").toLowerCase() === ranch.toLowerCase());
    const patch: any = { name, ranch, type: String(analysis.equipmentType || existing?.type || "") };
    if (typeof analysis.engineHours === "number") patch.current_engine_hours = analysis.engineHours;
    if (analysis.nextMaintenanceDate) patch.next_maintenance_date = analysis.nextMaintenanceDate;
    if (typeof analysis.nextMaintenanceEngineHours === "number") patch.next_maintenance_engine_hours = analysis.nextMaintenanceEngineHours;
    const q = existing
      ? db().from("equipment").update(patch).eq("id", existing.id).select().single()
      : db().from("equipment").insert(patch).select().single();
    const { data: eq, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    equipmentId = eq.id;
  }
  const row = logToRow(analysis, me.role === "manager" ? "Manager" : me.name, originalText, equipmentId);
  const { data, error } = await db().from("logs").insert(row).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ log: rowToLog(data) }, { status: 201 });
}

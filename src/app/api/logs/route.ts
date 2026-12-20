import { NextRequest, NextResponse } from "next/server";
import { db, isSupabaseConfigured, logToRow, readSession, resolveEquipment, rowToLog } from "@/lib/server";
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
  let { analysis, originalText = "" } = await req.json().catch(() => ({}));
  if (!analysis || typeof analysis !== "object") return NextResponse.json({ error: "analysis required" }, { status: 400 });

  // Dedupe: "tractor #3" attaches to existing "Tractor 3", canonical spelling kept.
  let equipmentId: string | null = null;
  try {
    const eq = await resolveEquipment({ name: analysis.equipment, type: analysis.equipmentType,
      ranch: analysis.ranch, engineHours: analysis.engineHours,
      nextMaintenanceDate: analysis.nextMaintenanceDate,
      nextMaintenanceEngineHours: analysis.nextMaintenanceEngineHours });
    if (eq) { equipmentId = eq.id; analysis = { ...analysis, equipment: eq.name,
      equipmentType: eq.type || analysis.equipmentType, ranch: eq.ranch || analysis.ranch }; }
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  const row = logToRow(analysis, me.role === "manager" ? "Manager" : me.name, originalText, equipmentId);
  const { data, error } = await db().from("logs").insert(row).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ log: rowToLog(data) }, { status: 201 });
}

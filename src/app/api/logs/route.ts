import { NextRequest, NextResponse } from "next/server";
import { db, isSupabaseConfigured, logToRow, readSession, resolveEquipment, rowToEquipment, rowToLog } from "@/lib/server";
import { resolveEquipmentIdentity } from "@/lib/equipmentIdentity";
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
  // Serial lives on the equipment record; surface it on each log.
  const { data: eqRows } = await db().from("equipment").select("*");
  const serialById = new Map((eqRows ?? []).map((r: any) => [r.id, r.serial_number ?? ""]));
  logs = logs.map(l => ({ ...l, serialNumber: serialById.get(l.equipmentId) ?? "" }));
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

  // Identity gate: never save a generic machine ("tractor") or an unsettled
  // ranch, even if a client skips the clarifying questions.
  const { data: eqRows, error: eqErr } = await db().from("equipment").select("*");
  if (eqErr) return NextResponse.json({ error: eqErr.message }, { status: 500 });
  const known = (eqRows ?? []).map(r => { const e = rowToEquipment(r);
    return { id: e.id, name: e.name, type: e.type, ranch: e.ranch, serialNumber: e.serialNumber }; });
  const identity = resolveEquipmentIdentity({
    equipment: analysis.equipment, equipmentType: analysis.equipmentType,
    ranch: analysis.ranch, serialNumber: analysis.serialNumber,
    equipmentId: analysis.equipmentId, ranchConfirmed: analysis.ranchConfirmed,
    known, originalText,
  });
  if (!identity.complete) return NextResponse.json({
    error: "Equipment identity incomplete: specify which unit (number or serial) and which ranch (or explicitly none) before saving.",
    clarifyingQuestions: identity.questions,
  }, { status: 422 });
  analysis = { ...analysis, equipment: identity.equipment,
    equipmentType: identity.equipmentType, ranch: identity.ranch,
    serialNumber: identity.serialNumber, equipmentId: identity.equipmentId,
    ranchConfirmed: identity.ranchConfirmed };

  // Dedupe: "tractor #3" attaches to existing "Tractor 3", canonical spelling kept.
  let equipmentId: string | null = null;
  try {
    const eq = await resolveEquipment({ name: analysis.equipment, type: analysis.equipmentType,
      ranch: analysis.ranch, serialNumber: analysis.serialNumber,
      equipmentId: analysis.equipmentId, engineHours: analysis.engineHours,
      nextMaintenanceDate: analysis.nextMaintenanceDate,
      nextMaintenanceEngineHours: analysis.nextMaintenanceEngineHours });
    if (eq) { equipmentId = eq.id; analysis = { ...analysis, equipment: eq.name,
      equipmentType: eq.type || analysis.equipmentType, ranch: eq.ranch || analysis.ranch,
      serialNumber: eq.serialNumber || analysis.serialNumber, equipmentId: eq.id }; }
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  const row = logToRow(analysis, me.role === "manager" ? "Manager" : me.name, originalText, equipmentId);
  const { data, error } = await db().from("logs").insert(row).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ log: rowToLog(data) }, { status: 201 });
}

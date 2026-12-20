import { NextRequest, NextResponse } from "next/server";
import { date, db, isSupabaseConfigured, num, readSession, resolveEquipment, rowToLog, str } from "@/lib/server";
export const dynamic = "force-dynamic";
function managerGuard() {
  if (!isSupabaseConfigured) return NextResponse.json({ error: "demo mode" }, { status: 409 });
  if (readSession()?.role !== "manager") return NextResponse.json({ error: "manager login required" }, { status: 403 });
  return null;
}
/** Manager edits a whole log from its detail view. Only sent fields change.
    Renaming equipment re-runs dedupe, so an edit cannot double-log a machine. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const g = managerGuard(); if (g) return g;
  const b = await req.json().catch(() => ({}));
  const patch: any = {};
  const text = (k: string, col: string, max = 2000) => { if (k in b) patch[col] = str(b[k], max); };
  text("problemEs", "problem_es"); text("problemEn", "problem_en");
  text("summaryEs", "summary_es"); text("summaryEn", "summary_en");
  text("actionEs", "action_es"); text("actionEn", "action_en");
  text("location", "location", 500); text("parts", "parts", 1000);
  text("followUpNote", "follow_up_note", 1000); text("originalText", "original_text", 5000);
  if ("urgency" in b) {
    if (!["low", "normal", "high", "unsafe"].includes(b.urgency))
      return NextResponse.json({ error: "urgency must be low|normal|high|unsafe" }, { status: 400 });
    patch.urgency = b.urgency;
  }
  if ("status" in b) {
    if (!["open", "needs_parts", "done"].includes(b.status))
      return NextResponse.json({ error: "status must be open|needs_parts|done" }, { status: 400 });
    patch.status = b.status;
  }
  if ("canRun" in b) patch.can_run = typeof b.canRun === "boolean" ? b.canRun : null;
  if ("followUpRequired" in b) patch.follow_up_required = Boolean(b.followUpRequired);
  if ("followUpDate" in b) patch.follow_up_date = date(b.followUpDate);
  if ("isStandardMaintenance" in b) patch.is_standard_maintenance = Boolean(b.isStandardMaintenance);
  if ("nextMaintenanceDate" in b) patch.next_maintenance_date = date(b.nextMaintenanceDate);
  if ("nextMaintenanceEngineHours" in b) patch.next_maintenance_engine_hours = num(b.nextMaintenanceEngineHours);
  if ("engineHours" in b) patch.engine_hours = num(b.engineHours);
  if ("laborHours" in b) patch.labor_hours = num(b.laborHours);
  if ("equipment" in b || "equipmentType" in b || "ranch" in b) {
    const { data: cur } = await db().from("logs").select("*").eq("id", params.id).maybeSingle();
    if (!cur) return NextResponse.json({ error: "log not found" }, { status: 404 });
    try {
      const eq = await resolveEquipment({
        name: "equipment" in b ? b.equipment : cur.equipment_name,
        type: "equipmentType" in b ? b.equipmentType : cur.equipment_type,
        ranch: "ranch" in b ? b.ranch : cur.ranch,
        serialNumber: "serialNumber" in b ? b.serialNumber : undefined,
        engineHours: patch.engine_hours, nextMaintenanceDate: patch.next_maintenance_date ?? "",
        nextMaintenanceEngineHours: patch.next_maintenance_engine_hours,
      });
      if (eq) { patch.equipment_id = eq.id; patch.equipment_name = eq.name;
        patch.equipment_type = eq.type; patch.ranch = eq.ranch; }
      else { patch.equipment_id = null; patch.equipment_name = str(b.equipment, 200); }
    } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: "nothing to update" }, { status: 400 });
  const { data, error } = await db().from("logs").update(patch).eq("id", params.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ log: rowToLog(data) });
}
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const g = managerGuard(); if (g) return g;
  const { error } = await db().from("logs").delete().eq("id", params.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

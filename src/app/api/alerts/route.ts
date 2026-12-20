import { NextResponse } from "next/server";
import { db, isSupabaseConfigured, readSession, rowToEquipment, rowToLog } from "@/lib/server";
export const dynamic = "force-dynamic";
/** Proactive alerts data: urgent/unsafe open logs, follow-ups and scheduled
    maintenance due within 7 days, and equipment within 25 engine-hours of service. */
export async function GET() {
  if (!isSupabaseConfigured) return NextResponse.json({ error: "demo mode" }, { status: 409 });
  if (!readSession()) return NextResponse.json({ error: "login required" }, { status: 401 });
  const soon = Date.now() + 7 * 864e5;
  const [{ data: logRows, error: e1 }, { data: eqRows, error: e2 }] = await Promise.all([
    db().from("logs").select("*").order("created_at", { ascending: false }).limit(500),
    db().from("equipment").select("*"),
  ]);
  if (e1 || e2) return NextResponse.json({ error: (e1 || e2)!.message }, { status: 500 });
  const logs = (logRows ?? []).map(rowToLog);
  const equipment = (eqRows ?? []).map(rowToEquipment);
  const alerts = {
    urgent: logs.filter(l => l.status !== "done" && ["high", "unsafe"].includes(l.urgency)),
    followUpsDue: logs.filter(l => l.status !== "done" && l.followUpRequired && l.followUpDate && +new Date(l.followUpDate) <= soon),
    maintenanceDue: equipment.filter(e =>
      (e.nextMaintenanceDate && +new Date(e.nextMaintenanceDate) <= soon) ||
      (e.currentEngineHours != null && e.nextMaintenanceEngineHours != null &&
        e.nextMaintenanceEngineHours - e.currentEngineHours <= 25)),
  };
  return NextResponse.json({ alerts, counts: {
    urgent: alerts.urgent.length, followUpsDue: alerts.followUpsDue.length,
    maintenanceDue: alerts.maintenanceDue.length,
    total: alerts.urgent.length + alerts.followUpsDue.length + alerts.maintenanceDue.length } });
}

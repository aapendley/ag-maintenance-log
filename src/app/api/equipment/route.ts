import { NextRequest, NextResponse } from "next/server";
import { date, db, isSupabaseConfigured, num, readSession, resolveEquipment, rowToEquipment, str } from "@/lib/server";
import { isSpecificEquipmentName } from "@/lib/equipmentIdentity";
export const dynamic = "force-dynamic";
const anyGuard = () => !isSupabaseConfigured ? NextResponse.json({ error: "demo mode" }, { status: 409 })
  : !readSession() ? NextResponse.json({ error: "login required" }, { status: 401 }) : null;
const mgrGuard = () => !isSupabaseConfigured ? NextResponse.json({ error: "demo mode" }, { status: 409 })
  : readSession()?.role !== "manager" ? NextResponse.json({ error: "manager login required" }, { status: 403 }) : null;

export async function GET() {
  const g = anyGuard(); if (g) return g;
  const { data, error } = await db().from("equipment").select("*").order("name", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ equipment: (data ?? []).map(rowToEquipment) });
}
export async function POST(req: NextRequest) {
  const g = mgrGuard(); if (g) return g;
  const b = await req.json().catch(() => ({}));
  if (!str(b.name, 200).trim()) return NextResponse.json({ error: "name required" }, { status: 400 });
  if (!isSpecificEquipmentName(str(b.name, 200), str(b.serialNumber, 100)))
    return NextResponse.json({ error:
      "Equipment name is too generic: add a unit number (e.g. Tractor 3) or a serial/unit ID." },
      { status: 422 });
  const row = { name: str(b.name, 200).trim(), type: str(b.type, 100), ranch: str(b.ranch, 200),
    serialNumber: str(b.serialNumber, 100).trim(),
    current_engine_hours: num(b.currentEngineHours), next_maintenance_date: date(b.nextMaintenanceDate),
    next_maintenance_engine_hours: num(b.nextMaintenanceEngineHours) };
  try {
    const before = (await db().from("equipment").select("id")).data?.length ?? 0;
    const eq = await resolveEquipment({ name: row.name, type: row.type, ranch: row.ranch,
      serialNumber: row.serialNumber,
      engineHours: row.current_engine_hours, nextMaintenanceDate: row.next_maintenance_date ?? "",
      nextMaintenanceEngineHours: row.next_maintenance_engine_hours });
    const { data } = await db().from("equipment").select("*").eq("id", eq!.id).single();
    const deduplicated = ((await db().from("equipment").select("id")).data?.length ?? 0) === before;
    return NextResponse.json({ equipment: rowToEquipment(data), deduplicated },
      { status: deduplicated ? 200 : 201 });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}

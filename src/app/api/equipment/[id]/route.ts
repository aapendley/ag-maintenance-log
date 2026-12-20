import { NextRequest, NextResponse } from "next/server";
import { date, db, isSupabaseConfigured, num, readSession, rowToEquipment, str } from "@/lib/server";
export const dynamic = "force-dynamic";
const mgrGuard = () => !isSupabaseConfigured ? NextResponse.json({ error: "demo mode" }, { status: 409 })
  : readSession()?.role !== "manager" ? NextResponse.json({ error: "manager login required" }, { status: 403 }) : null;

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const g = mgrGuard(); if (g) return g;
  const b = await req.json().catch(() => ({}));
  const patch: any = {};
  if ("name" in b) patch.name = str(b.name, 200);
  if ("type" in b) patch.type = str(b.type, 100);
  if ("ranch" in b) patch.ranch = str(b.ranch, 200);
  if ("currentEngineHours" in b) patch.current_engine_hours = num(b.currentEngineHours);
  if ("nextMaintenanceDate" in b) patch.next_maintenance_date = date(b.nextMaintenanceDate);
  if ("nextMaintenanceEngineHours" in b) patch.next_maintenance_engine_hours = num(b.nextMaintenanceEngineHours);
  const { data, error } = await db().from("equipment").update(patch).eq("id", params.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ equipment: rowToEquipment(data) });
}
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const g = mgrGuard(); if (g) return g;
  const { error } = await db().from("equipment").delete().eq("id", params.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

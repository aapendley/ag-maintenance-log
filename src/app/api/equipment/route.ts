import { NextRequest, NextResponse } from "next/server";
import { date, db, isSupabaseConfigured, num, readSession, rowToEquipment, str } from "@/lib/server";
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
  const row = { name: str(b.name, 200).trim(), type: str(b.type, 100), ranch: str(b.ranch, 200),
    current_engine_hours: num(b.currentEngineHours), next_maintenance_date: date(b.nextMaintenanceDate),
    next_maintenance_engine_hours: num(b.nextMaintenanceEngineHours) };
  const { data, error } = await db().from("equipment").insert(row).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ equipment: rowToEquipment(data) }, { status: 201 });
}

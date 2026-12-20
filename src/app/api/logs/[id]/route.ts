import { NextRequest, NextResponse } from "next/server";
import { db, isSupabaseConfigured, readSession, rowToLog } from "@/lib/server";
export const dynamic = "force-dynamic";
function managerGuard() {
  if (!isSupabaseConfigured) return NextResponse.json({ error: "demo mode" }, { status: 409 });
  if (readSession()?.role !== "manager") return NextResponse.json({ error: "manager login required" }, { status: 403 });
  return null;
}
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const g = managerGuard(); if (g) return g;
  const { status } = await req.json().catch(() => ({}));
  if (!["open", "needs_parts", "done"].includes(status))
    return NextResponse.json({ error: "status must be open|needs_parts|done" }, { status: 400 });
  const { data, error } = await db().from("logs").update({ status }).eq("id", params.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ log: rowToLog(data) });
}
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const g = managerGuard(); if (g) return g;
  const { error } = await db().from("logs").delete().eq("id", params.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from "next/server";
import { db, hashPin, isSupabaseConfigured, readSession } from "@/lib/server";
export const dynamic = "force-dynamic";
const mgrGuard = () => !isSupabaseConfigured ? NextResponse.json({ error: "demo mode" }, { status: 409 })
  : readSession()?.role !== "manager" ? NextResponse.json({ error: "manager login required" }, { status: 403 }) : null;
const pub = (w: any) => ({ id: w.id, name: w.name, active: w.active, createdAt: w.created_at });

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const g = mgrGuard(); if (g) return g;
  const b = await req.json().catch(() => ({}));
  const patch: any = {};
  if ("active" in b) patch.active = Boolean(b.active);
  if ("pin" in b) {
    if (!/^\d{4,12}$/.test(String(b.pin))) return NextResponse.json({ error: "PIN must be 4-12 digits" }, { status: 400 });
    patch.pin_hash = hashPin(String(b.pin));
  }
  const { data, error } = await db().from("workers").update(patch).eq("id", params.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ worker: pub(data) });
}
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const g = mgrGuard(); if (g) return g;
  const { error } = await db().from("workers").delete().eq("id", params.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

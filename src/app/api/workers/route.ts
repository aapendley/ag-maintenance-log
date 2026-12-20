import { NextRequest, NextResponse } from "next/server";
import { db, hashPin, isSupabaseConfigured, readSession, str } from "@/lib/server";
export const dynamic = "force-dynamic";
const mgrGuard = () => !isSupabaseConfigured ? NextResponse.json({ error: "demo mode" }, { status: 409 })
  : readSession()?.role !== "manager" ? NextResponse.json({ error: "manager login required" }, { status: 403 }) : null;
const pub = (w: any) => ({ id: w.id, name: w.name, active: w.active, createdAt: w.created_at }); // never expose pin_hash

export async function GET() {
  const g = mgrGuard(); if (g) return g;
  const { data, error } = await db().from("workers").select("*").order("name", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ workers: (data ?? []).map(pub) });
}
export async function POST(req: NextRequest) {
  const g = mgrGuard(); if (g) return g;
  const b = await req.json().catch(() => ({}));
  const name = str(b.name, 200).trim();
  if (!name || !/^\d{4,12}$/.test(String(b.pin ?? "")))
    return NextResponse.json({ error: "name and 4-12 digit PIN required" }, { status: 400 });
  const { data, error } = await db().from("workers")
    .insert({ name, pin_hash: hashPin(String(b.pin)), active: true }).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ worker: pub(data) }, { status: 201 });
}

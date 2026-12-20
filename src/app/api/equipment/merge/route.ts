import { NextRequest, NextResponse } from "next/server";
import { db, isSupabaseConfigured, readSession, rowToEquipment } from "@/lib/server";
export const dynamic = "force-dynamic";
/** Merge a duplicate equipment record into the one to keep: all its logs move
    over (with the kept record's canonical name/ranch), blanks on the kept
    record are filled from the duplicate, then the duplicate is deleted. */
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured) return NextResponse.json({ error: "demo mode" }, { status: 409 });
  if (readSession()?.role !== "manager")
    return NextResponse.json({ error: "manager login required" }, { status: 403 });
  const { keepId, mergeId } = await req.json().catch(() => ({}));
  if (!keepId || !mergeId || keepId === mergeId)
    return NextResponse.json({ error: "keepId and a different mergeId required" }, { status: 400 });
  const [{ data: keep }, { data: dup }] = await Promise.all([
    db().from("equipment").select("*").eq("id", keepId).maybeSingle(),
    db().from("equipment").select("*").eq("id", mergeId).maybeSingle(),
  ]);
  if (!keep || !dup) return NextResponse.json({ error: "equipment not found" }, { status: 404 });
  const fill: any = {};
  if (!keep.type && dup.type) fill.type = dup.type;
  if (!keep.ranch && dup.ranch) fill.ranch = dup.ranch;
  if (!keep.serial_number && dup.serial_number) fill.serial_number = dup.serial_number;
  if (keep.current_engine_hours == null && dup.current_engine_hours != null)
    fill.current_engine_hours = dup.current_engine_hours;
  if (!keep.next_maintenance_date && dup.next_maintenance_date)
    fill.next_maintenance_date = dup.next_maintenance_date;
  if (keep.next_maintenance_engine_hours == null && dup.next_maintenance_engine_hours != null)
    fill.next_maintenance_engine_hours = dup.next_maintenance_engine_hours;
  if (Object.keys(fill).length) {
    let { error } = await db().from("equipment").update(fill).eq("id", keepId);
    if (error && "serial_number" in fill && /serial_number/.test(error.message)) {
      const { serial_number: _dropped, ...rest } = fill;
      ({ error } = await db().from("equipment").update(rest).eq("id", keepId));
    }
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const { data: moved, error: moveErr } = await db().from("logs").update({
    equipment_id: keepId, equipment_name: keep.name,
    equipment_type: keep.type || dup.type || "", ranch: keep.ranch || dup.ranch || "",
  }).eq("equipment_id", mergeId).select("id");
  if (moveErr) return NextResponse.json({ error: moveErr.message }, { status: 500 });
  // Logs that named the duplicate without an id link (older rows) move too.
  await db().from("logs").update({ equipment_id: keepId, equipment_name: keep.name })
    .is("equipment_id", null).eq("equipment_name", dup.name);
  const { error: delErr } = await db().from("equipment").delete().eq("id", mergeId);
  if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });
  const { data: final } = await db().from("equipment").select("*").eq("id", keepId).single();
  return NextResponse.json({ equipment: rowToEquipment(final), logsMoved: moved?.length ?? 0 });
}

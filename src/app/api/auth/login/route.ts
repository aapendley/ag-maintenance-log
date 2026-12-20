import { NextRequest, NextResponse } from "next/server";
import { db, hashPin, isSupabaseConfigured, loginLocked, recordLogin, setSessionCookie, verifyPin } from "@/lib/server";
export const dynamic = "force-dynamic";
const fail = (error: string, status = 401) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured) return fail("demo mode: no server login", 409);
  const { role, name = "", pin = "", setupCode = "" } = await req.json().catch(() => ({}));
  if (!/^\d{4,12}$/.test(String(pin))) return fail("PIN must be 4-12 digits.", 400);

  if (role === "manager") {
    const key = "manager";
    if (await loginLocked(key)) return fail("Too many wrong PINs. Try again in 15 minutes.", 429);
    const { data } = await db().from("app_settings").select("*").eq("key", "manager_pin_hash").maybeSingle();
    if (!data) { // first run: create the manager PIN (set MANAGER_SETUP_CODE to gate this)
      const required = process.env.MANAGER_SETUP_CODE;
      if (required && setupCode !== required) return fail("Setup code required to create the manager PIN.", 403);
      const { error } = await db().from("app_settings").insert({ key: "manager_pin_hash", value: hashPin(pin) });
      if (error) return fail(error.message, 500);
    } else if (!verifyPin(pin, data.value)) {
      await recordLogin(key, false); return fail("Wrong manager PIN.");
    }
    await recordLogin(key, true);
    setSessionCookie({ role: "manager", name: "Manager" });
    return NextResponse.json({ session: { role: "manager", name: "Manager" } });
  }

  if (role === "worker") {
    const clean = String(name).trim();
    if (!clean) return fail("Nombre requerido. / Name required.", 400);
    const key = `worker:${clean.toLowerCase()}`;
    if (await loginLocked(key)) return fail("Demasiados intentos. Espere 15 minutos. / Too many attempts; wait 15 minutes.", 429);
    const { data: workers } = await db().from("workers").select("*").eq("active", true);
    const w = (workers ?? []).find((x: any) => x.name.toLowerCase() === clean.toLowerCase());
    if (!w || !verifyPin(pin, w.pin_hash)) { await recordLogin(key, false); return fail("Nombre o PIN incorrecto. / Wrong name or PIN."); }
    await recordLogin(key, true);
    setSessionCookie({ role: "worker", workerId: w.id, name: w.name });
    return NextResponse.json({ session: { role: "worker", workerId: w.id, name: w.name } });
  }
  return fail("role required", 400);
}

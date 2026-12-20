import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { findEquipmentMatch } from "./normalize";

/* Server-only helpers. Never import this file into a client component:
   it reads SUPABASE_SERVICE_ROLE_KEY, which bypasses row-level security.
   All browser access goes through the authenticated /api routes. */

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Supabase mode only when both URL and service-role key are present.
    Otherwise the client runs the labeled localStorage demo. */
export const isSupabaseConfigured = Boolean(url && serviceKey);

let client: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!isSupabaseConfigured) throw new Error("Supabase env not configured");
  client ??= createClient(url!, serviceKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
    // Next.js caches GET fetches by default; database reads must never be cached.
    global: { fetch: (u: any, o: any) => fetch(u, { ...o, cache: "no-store" }) },
  });
  return client;
}

/* ---------- PIN hashing (scrypt, salted; raw PINs are never stored) ---------- */
export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}
export function verifyPin(pin: string, stored: string): boolean {
  const [scheme, salt, hash] = (stored || "").split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const candidate = scryptSync(pin, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

/* ---------- Signed session cookie (HMAC-SHA256, httpOnly) ---------- */
export interface Session { role: "worker" | "manager"; workerId?: string; name: string; exp: number }
const COOKIE = "ag-session";
const secret = () => process.env.SESSION_SECRET || serviceKey || "demo-only-secret";

export function signSession(s: Omit<Session, "exp">): string {
  const payload: Session = { ...s, exp: Date.now() + 12 * 3600_000 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function readSession(): Session | null {
  const raw = cookies().get(COOKIE)?.value;
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
    return s.exp > Date.now() ? s : null;
  } catch { return null; }
}
export function setSessionCookie(s: Omit<Session, "exp">) {
  cookies().set(COOKIE, signSession(s), {
    httpOnly: true, sameSite: "lax", path: "/",
    secure: process.env.NODE_ENV === "production", maxAge: 12 * 3600,
  });
}
export function clearSessionCookie() { cookies().delete(COOKIE); }

/* ---------- Login lockout: 5 failures -> 15 minutes (login_attempts table) ---------- */
export async function loginLocked(key: string): Promise<boolean> {
  const { data } = await db().from("login_attempts").select("*").eq("key", key).maybeSingle();
  return Boolean(data?.locked_until && +new Date(data.locked_until) > Date.now());
}
export async function recordLogin(key: string, ok: boolean) {
  if (ok) { await db().from("login_attempts").delete().eq("key", key); return; }
  const { data } = await db().from("login_attempts").select("*").eq("key", key).maybeSingle();
  const failures = (data?.failures ?? 0) + 1;
  await db().from("login_attempts").upsert({
    key, failures,
    locked_until: failures >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null,
    updated_at: new Date().toISOString(),
  });
}

/* ---------- Row mapping + input hygiene ---------- */
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export function logToRow(a: any, loggedBy: string, originalText: string, equipmentId: string | null) {
  return {
    equipment_id: equipmentId,
    equipment_name: str(a.equipment, 200), equipment_type: str(a.equipmentType, 100), ranch: str(a.ranch, 200),
    logged_by: loggedBy, original_text: str(originalText, 5000),
    problem_es: str(a.problemEs), problem_en: str(a.problemEn),
    summary_es: str(a.summaryEs), summary_en: str(a.summaryEn), location: str(a.location, 500),
    urgency: ["low", "normal", "high", "unsafe"].includes(a.urgency) ? a.urgency : "normal",
    action_es: str(a.actionEs), action_en: str(a.actionEn), parts: str(a.parts, 1000),
    can_run: typeof a.canRun === "boolean" ? a.canRun : null,
    status: str(a.parts, 1000) ? "needs_parts" : "open",
    follow_up_required: Boolean(a.followUpRequired), follow_up_date: date(a.followUpDate),
    follow_up_note: str(a.followUpNote, 1000), is_standard_maintenance: Boolean(a.isStandardMaintenance),
    next_maintenance_date: date(a.nextMaintenanceDate),
    next_maintenance_engine_hours: num(a.nextMaintenanceEngineHours),
    engine_hours: num(a.engineHours), labor_hours: num(a.laborHours),
  };
}
export function rowToLog(r: any) {
  return {
    id: r.id, equipmentId: r.equipment_id ?? null, loggedBy: r.logged_by, createdAt: r.created_at, status: r.status, originalText: r.original_text,
    equipment: r.equipment_name, equipmentType: r.equipment_type, ranch: r.ranch,
    problemEs: r.problem_es, problemEn: r.problem_en, location: r.location, urgency: r.urgency,
    actionEs: r.action_es, actionEn: r.action_en, parts: r.parts, canRun: r.can_run,
    followUpRequired: r.follow_up_required, followUpDate: r.follow_up_date ?? "", followUpNote: r.follow_up_note,
    isStandardMaintenance: r.is_standard_maintenance, nextMaintenanceDate: r.next_maintenance_date ?? "",
    nextMaintenanceEngineHours: r.next_maintenance_engine_hours, engineHours: r.engine_hours,
    laborHours: r.labor_hours, summaryEs: r.summary_es, summaryEn: r.summary_en, clarifyingQuestions: [],
  };
}
export function rowToEquipment(r: any) {
  return {
    id: r.id, name: r.name, type: r.type, ranch: r.ranch,
    currentEngineHours: r.current_engine_hours, nextMaintenanceDate: r.next_maintenance_date ?? "",
    nextMaintenanceEngineHours: r.next_maintenance_engine_hours, createdAt: r.created_at,
  };
}
export { str, num, date };

/* ---------- Equipment dedupe: attach to existing machine, never double-log ---------- */
export async function resolveEquipment(input: {
  name: string; type?: string; ranch?: string;
  engineHours?: number | null; nextMaintenanceDate?: string;
  nextMaintenanceEngineHours?: number | null;
}): Promise<{ id: string; name: string; type: string; ranch: string } | null> {
  const name = str(input.name, 200).trim();
  if (!name) return null;
  const ranch = str(input.ranch, 200).trim();
  const { data: all, error: listErr } = await db().from("equipment").select("*")
    .order("created_at", { ascending: true });
  if (listErr) throw new Error(listErr.message);
  const existing = findEquipmentMatch(all ?? [], name, ranch);
  const patch: any = {};
  // Canonical spelling wins: keep the existing record's name/ranch so history
  // does not fragment into "Tractor 3" vs "tractor #3".
  if (!existing) { patch.name = name; patch.ranch = ranch; }
  else if (!existing.ranch && ranch) patch.ranch = ranch;
  const type = str(input.type, 100).trim();
  if (type && type !== existing?.type) patch.type = type;
  if (typeof input.engineHours === "number") patch.current_engine_hours = input.engineHours;
  if (date(input.nextMaintenanceDate)) patch.next_maintenance_date = date(input.nextMaintenanceDate);
  if (typeof input.nextMaintenanceEngineHours === "number")
    patch.next_maintenance_engine_hours = input.nextMaintenanceEngineHours;
  const q = existing
    ? (Object.keys(patch).length
        ? db().from("equipment").update(patch).eq("id", existing.id).select().single()
        : Promise.resolve({ data: existing, error: null }))
    : db().from("equipment").insert(patch).select().single();
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return { id: data.id, name: data.name, type: data.type ?? "", ranch: data.ranch ?? "" };
}

import { NextRequest, NextResponse } from "next/server";
import { demoAnalyze } from "@/lib/demoAnalyze";
import { CLARIFYING_CHOICES, withChoices } from "@/lib/choices";
import { enforceEquipmentIdentity, type KnownEquipment } from "@/lib/equipmentIdentity";
import { db, isSupabaseConfigured, readSession, rowToEquipment } from "@/lib/server";
import { aiProviders } from "@/lib/aiProvider";

const SYSTEM = `You are an agriculture maintenance logging agent. A worker logs in Spanish (sometimes mixed English/slang).
Return ONLY JSON matching this shape:
{"equipment":"","equipmentType":"","ranch":"","serialNumber":"","equipmentId":null,"ranchConfirmed":false,"problemEs":"","problemEn":"","location":"","urgency":"low|normal|high|unsafe","actionEs":"","actionEn":"","parts":"","canRun":true|false|null,"followUpRequired":false,"followUpDate":"YYYY-MM-DD or empty","followUpNote":"","isStandardMaintenance":false,"nextMaintenanceDate":"YYYY-MM-DD or empty","nextMaintenanceEngineHours":null,"engineHours":null,"laborHours":null,"summaryEs":"","summaryEn":"","clarifyingQuestions":[{"es":"","en":"","field":"","choices":[{"value":"","es":"","en":""}]}]}
Rules:
- Translate faithfully into English; never invent facts. Unknown = empty/null.
- EQUIPMENT IDENTITY: a generic type alone ("tractor", "la bomba") is NOT a specific machine and must never be treated as complete. Equipment is specific only when it matches a known equipment record (use its exact name, ranch, serialNumber, and equipmentId), or the name carries a unit number/code ("Tractor 3"), or a serial/unit ID is stated (serialNumber). If only a generic type is given, ask field "equipment": which unit exactly — unit number or serial number. If the ranch is unknown, ask field "ranch": which ranch/location, or explicitly none ("Sin rancho" sets ranch "" and ranchConfirmed true). Never guess a unit number, serial, or ranch.
- Ask a clarifying question (in Spanish, with English) ONLY when equipment identity, ranch, problem, can-run, urgency, follow-up, or hours type (engine vs labor) is missing or ambiguous. Max 6 questions. If complete, clarifyingQuestions=[].
- Use these exact field names: "equipment", "ranch", "problem", "hoursType", "canRun", "urgency", "followUp".
- Closed questions MUST include tap choices exactly as given here (value is the submitted Spanish answer; es/en are the chip labels):
  canRun: ${JSON.stringify(CLARIFYING_CHOICES.canRun)}
  hoursType: ${JSON.stringify(CLARIFYING_CHOICES.hoursType)}
  urgency: ${JSON.stringify(CLARIFYING_CHOICES.urgency)}
  followUp: ${JSON.stringify(CLARIFYING_CHOICES.followUp)}
- Equipment/ranch questions may include tap choices for known machines/ranches; the worker may always answer any question freely by voice or typing instead of tapping a chip — interpret free answers the same way. An equipment answer like "equipmentId:<id>" means that exact known record.
- Standard maintenance (oil, filters, grease, scheduled service): set isStandardMaintenance and suggest nextMaintenanceDate (+90 days) and/or nextMaintenanceEngineHours (engineHours+250) for manager confirmation.
- Unsafe conditions (fire, brakes, steering, leaks of fuel/chemicals) => urgency "unsafe", canRun false.`;

/** Known equipment for identity matching/chips. In Supabase mode the
    database list is authoritative; the client list is the demo-mode source
    (localStorage equipment) and a fallback if the read fails. */
async function knownEquipment(clientList: unknown): Promise<KnownEquipment[]> {
  const fromClient: KnownEquipment[] = Array.isArray(clientList)
    ? clientList.filter((e: any) => e && typeof e.id === "string" && typeof e.name === "string")
        .slice(0, 500)
        .map((e: any) => ({ id: e.id, name: e.name, type: String(e.type ?? ""),
          ranch: String(e.ranch ?? ""), serialNumber: String(e.serialNumber ?? "") }))
    : [];
  if (!isSupabaseConfigured) return fromClient;
  try {
    const { data, error } = await db().from("equipment").select("*")
      .order("name", { ascending: true }).limit(500);
    if (error || !data) return fromClient;
    return data.map(r => { const e = rowToEquipment(r);
      return { id: e.id, name: e.name, type: e.type, ranch: e.ranch, serialNumber: e.serialNumber }; });
  } catch { return fromClient; }
}

/** Parse model JSON defensively: strip code fences / surrounding prose,
 *  accept content-part arrays. Throws with a readable reason. */
function parseModelJson(content: unknown): any {
  const text = Array.isArray(content)
    ? content.map((p: any) => p?.text ?? "").join("")
    : String(content ?? "");
  const unfenced = text.replace(/```(?:json)?/gi, "").trim();
  const start = unfenced.indexOf("{"), end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("model returned no JSON object");
  return JSON.parse(unfenced.slice(start, end + 1));
}

/** One provider+model attempt. Error messages carry status + the
 *  provider's own error text (truncated, never the key) so a failure is
 *  diagnosable from the UI instead of a silent demo fallback. */
async function analyzeWith(provider: ReturnType<typeof aiProviders>[number],
  model: string, userContent: string): Promise<any> {
  const r = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      response_format: { type: "json_object" }, temperature: 0.1,
      max_completion_tokens: 3000,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: userContent },
      ],
    }),
  }).catch((e: any) => { throw new Error(`${provider.name}/${model} network: ${e?.message ?? e}`); });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    let detail = body.slice(0, 300);
    try { detail = JSON.parse(body)?.error?.message ?? detail; } catch { /* keep raw */ }
    throw new Error(`${provider.name}/${model} HTTP ${r.status}: ${String(detail).slice(0, 300)}`);
  }
  const data = await r.json();
  try { return parseModelJson(data.choices?.[0]?.message?.content); }
  catch (e: any) { throw new Error(`${provider.name}/${model} bad JSON: ${e?.message ?? e}`); }
}

export async function POST(req: NextRequest) {
  if (isSupabaseConfigured && !readSession()) return NextResponse.json({ error: "login required" }, { status: 401 });
  const { text, answers = {}, knownEquipment: clientKnown } =
    await req.json().catch(() => ({ text: "" }));
  if (!text?.trim()) return NextResponse.json({ error: "text required" }, { status: 400 });
  const known = await knownEquipment(clientKnown);
  const providers = aiProviders(); // Groq (free) first, then OpenAI
  if (!providers.length)
    return NextResponse.json({ analysis: demoAnalyze(text, answers, known), mode: "demo",
      warning: "No GROQ_API_KEY / OPENAI_API_KEY configured on the server." });
  const userContent =
    `Today: ${new Date().toISOString().slice(0, 10)}\n` +
    `Known equipment (id, name, type, ranch, serial): ${JSON.stringify(known)}\n` +
    `Worker note: ${text}\nClarifying answers so far: ${JSON.stringify(answers)}`;
  const failures: string[] = [];
  for (const provider of providers) {
    for (const model of provider.analyzeModels) {
      try {
        const raw = await analyzeWith(provider, model, userContent);
      // Never trust the model on identity: canonicalize + force the
      // equipment/ranch questions whenever the machine is still generic
      // or the ranch is unsettled, with known-record tap chips.
      const analysis = enforceEquipmentIdentity({
        equipment: "", equipmentType: "", ranch: "", serialNumber: "",
        equipmentId: null, ranchConfirmed: false,
        problemEs: "", problemEn: "", location: "", urgency: "normal",
        actionEs: "", actionEn: "", parts: "", canRun: null,
        followUpRequired: false, followUpDate: "", followUpNote: "",
        isStandardMaintenance: false, nextMaintenanceDate: "",
        nextMaintenanceEngineHours: null, engineHours: null, laborHours: null,
        summaryEs: "", summaryEn: "",
        ...raw,
        clarifyingQuestions: withChoices(raw.clarifyingQuestions),
      }, answers, known, text);
        return NextResponse.json({ analysis, mode: provider.name, model,
          ...(failures.length ? { warning: `Recovered after: ${failures.join(" | ")}` } : {}) });
      } catch (e: any) {
        failures.push(String(e?.message ?? e)); // try fallback model/provider
      }
    }
  }
  // Graceful fallback: flow still works, clearly labeled demo mode, and
  // the warning says exactly which provider/model failed and why — the
  // UI must show it (hiding it caused the Dec 2026 silent-demo bug).
  console.error("analyze: all AI providers failed:", failures.join(" | "));
  return NextResponse.json({ analysis: demoAnalyze(text, answers, known),
    mode: "demo", warning: failures.join(" | ") || "AI analysis failed." });
}

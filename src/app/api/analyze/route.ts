import { NextRequest, NextResponse } from "next/server";
import { demoAnalyze } from "@/lib/demoAnalyze";
import { isSupabaseConfigured, readSession } from "@/lib/server";

const SYSTEM = `You are an agriculture maintenance logging agent. A worker logs in Spanish (sometimes mixed English/slang).
Return ONLY JSON matching this shape:
{"equipment":"","equipmentType":"","ranch":"","problemEs":"","problemEn":"","location":"","urgency":"low|normal|high|unsafe","actionEs":"","actionEn":"","parts":"","canRun":true|false|null,"followUpRequired":false,"followUpDate":"YYYY-MM-DD or empty","followUpNote":"","isStandardMaintenance":false,"nextMaintenanceDate":"YYYY-MM-DD or empty","nextMaintenanceEngineHours":null,"engineHours":null,"laborHours":null,"summaryEs":"","summaryEn":"","clarifyingQuestions":[{"es":"","en":"","field":""}]}
Rules:
- Translate faithfully into English; never invent facts. Unknown = empty/null.
- Ask a clarifying question (in Spanish, with English) ONLY when equipment, problem, urgency/can-run, or hours type (engine vs labor) is missing or ambiguous. Max 3 questions. If complete, clarifyingQuestions=[].
- Standard maintenance (oil, filters, grease, scheduled service): set isStandardMaintenance and suggest nextMaintenanceDate (+90 days) and/or nextMaintenanceEngineHours (engineHours+250) for manager confirmation.
- Unsafe conditions (fire, brakes, steering, leaks of fuel/chemicals) => urgency "unsafe", canRun false.`;

export async function POST(req: NextRequest) {
  if (isSupabaseConfigured && !readSession()) return NextResponse.json({ error: "login required" }, { status: 401 });
  const { text, answers = {} } = await req.json().catch(() => ({ text: "" }));
  if (!text?.trim()) return NextResponse.json({ error: "text required" }, { status: 400 });
  const key = process.env.OPENAI_API_KEY;
  if (!key) return NextResponse.json({ analysis: demoAnalyze(text, answers), mode: "demo" });
  try {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OPENAI_ANALYZE_MODEL || "gpt-4o-mini",
        response_format: { type: "json_object" }, temperature: 0.1,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Today: ${new Date().toISOString().slice(0, 10)}\nWorker note: ${text}\nClarifying answers so far: ${JSON.stringify(answers)}` },
        ],
      }),
    });
    if (!r.ok) throw new Error(`OpenAI ${r.status}`);
    const data = await r.json();
    const analysis = JSON.parse(data.choices[0].message.content);
    return NextResponse.json({ analysis, mode: "openai" });
  } catch (e) {
    // Graceful fallback: flow still works, clearly labeled demo mode.
    return NextResponse.json({ analysis: demoAnalyze(text, answers), mode: "demo", warning: String(e) });
  }
}

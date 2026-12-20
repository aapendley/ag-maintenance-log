import type { Analysis, Urgency } from "./types";
import { CLARIFYING_CHOICES } from "./choices";
/** Rule-based demo fallback when OPENAI_API_KEY is not set. Deliberately simple:
 *  it proves the flow and asks clarifying questions, but is not a translator.
 *  Closed questions (can-run, hours type, urgency, follow-up) carry tap
 *  choices; open questions (equipment, problem) stay voice/type. */
export function demoAnalyze(text: string, answers: Record<string, string> = {}): Analysis {
  const t = `${text} ${Object.values(answers).join(" ")}`.toLowerCase();
  const num = (re: RegExp) => { const m = t.match(re); return m ? parseFloat(m[1].replace(/,/g, "")) : null; };
  const engineHours = num(/([\d,]+(?:\.\d+)?)\s*(?:horas del motor|engine hours|horas en el hor[oó]metro)/);
  const laborHours = num(/([\d,]+(?:\.\d+)?)\s*(?:horas de trabajo|labor hours|horas trabajadas)/);
  const ambiguousHours = engineHours === null && laborHours === null ? num(/([\d,]+(?:\.\d+)?)\s*horas/) : null;
  const equipMatch = t.match(/(tractor|bomba|pump|cosechadora|harvester|cami[oó]n|truck|pivote|pivot|generador|generator|pozo|well|remolque|trailer|cuatrimoto|atv|utv|cargador|loader|fumigadora|sprayer)\s*#?\s*(\d+)?/);
  const equipment = answers.equipment || (equipMatch ? `${equipMatch[1]}${equipMatch[2] ? " " + equipMatch[2] : ""}` : "");
  const standard = /aceite|oil|filtro|filter|engrase|grease|servicio|service|mantenimiento/.test(t);

  const unsafe = /no es seguro|unsafe|peligro|fuego|humo/.test(t);
  const urgent = unsafe || /urgente|urgencia alta|no arranca|no funciona|detenido/.test(t);
  const urgencyKnown = !!answers.urgency || urgent || /urgencia (baja|normal)|prioridad (baja|normal)|no es urgente/.test(t);
  const urgency: Urgency = unsafe ? "unsafe"
    : /urgencia baja|prioridad baja/.test(t) ? "low"
    : urgent ? "high" : "normal";
  const canRun = unsafe || /debe parar|no puede|must stop|no arranca/.test(t) ? false
    : /puede seguir|can run|sigue trabajando/.test(t) ? true : null;
  const followUpKnown = !!answers.followUp || /seguimiento|follow.?up|revisar|volver/.test(t);
  const followUpRequired = answers.followUp
    ? /^s[ií]/i.test(answers.followUp.trim())
    : /seguimiento|follow.?up|revisar|volver/.test(t);

  const questions: Analysis["clarifyingQuestions"] = [];
  if (!equipment) questions.push({ field: "equipment", es: "¿Qué máquina es? Por ejemplo: Tractor 3 o Bomba 2.", en: "Which machine is it? For example: Tractor 3 or Pump 2.", choices: [] });
  if (!/ruido|fuga|aceite|filtro|no |roto|quebrado|caliente|vibra|llanta|bater/.test(t) && !answers.problem)
    questions.push({ field: "problem", es: "¿Cuál es el problema exactamente?", en: "What exactly is the problem?", choices: [] });
  if (ambiguousHours !== null && !answers.hoursType)
    questions.push({ field: "hoursType", es: `¿Las ${ambiguousHours} horas son del motor o de trabajo?`, en: `Are the ${ambiguousHours} hours engine hours or labor hours?`, choices: CLARIFYING_CHOICES.hoursType });
  if (canRun === null && !answers.canRun)
    questions.push({ field: "canRun", es: "¿La máquina puede seguir trabajando o debe parar?", en: "Can the machine keep running, or must it stop?", choices: CLARIFYING_CHOICES.canRun });
  if (!urgencyKnown)
    questions.push({ field: "urgency", es: "¿Qué tan urgente es?", en: "How urgent is it?", choices: CLARIFYING_CHOICES.urgency });
  if (!followUpKnown)
    questions.push({ field: "followUp", es: "¿Necesita seguimiento después?", en: "Does it need follow-up later?", choices: CLARIFYING_CHOICES.followUp });

  return {
    equipment, equipmentType: equipMatch?.[1] ?? "", ranch: answers.ranch ?? "",
    problemEs: answers.problem ?? text, problemEn: answers.problem ?? text,
    location: answers.location ?? "", urgency,
    actionEs: answers.action ?? "", actionEn: answers.action ?? "", parts: answers.parts ?? "",
    canRun, followUpRequired,
    followUpDate: "", followUpNote: "", isStandardMaintenance: standard,
    nextMaintenanceDate: "", nextMaintenanceEngineHours: standard && engineHours ? engineHours + 250 : null,
    engineHours: engineHours ?? (answers.hoursType?.toLowerCase().includes("motor") ? ambiguousHours : null),
    laborHours: laborHours ?? (answers.hoursType?.toLowerCase().includes("trabajo") ? ambiguousHours : null),
    summaryEs: text, summaryEn: text, clarifyingQuestions: questions,
  };
}

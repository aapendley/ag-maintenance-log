import type { Analysis } from "./types";
/** Rule-based demo fallback when OPENAI_API_KEY is not set. Deliberately simple:
 *  it proves the flow and asks clarifying questions, but is not a translator. */
export function demoAnalyze(text: string, answers: Record<string, string> = {}): Analysis {
  const t = `${text} ${Object.values(answers).join(" ")}`.toLowerCase();
  const num = (re: RegExp) => { const m = t.match(re); return m ? parseFloat(m[1].replace(/,/g, "")) : null; };
  const engineHours = num(/([\d,]+(?:\.\d+)?)\s*(?:horas del motor|engine hours|horas en el hor[oó]metro)/);
  const laborHours = num(/([\d,]+(?:\.\d+)?)\s*(?:horas de trabajo|labor hours|horas trabajadas)/);
  const ambiguousHours = engineHours === null && laborHours === null ? num(/([\d,]+(?:\.\d+)?)\s*horas/) : null;
  const equipMatch = t.match(/(tractor|bomba|pump|cosechadora|harvester|cami[oó]n|truck|pivote|pivot|generador|generator|pozo|well|remolque|trailer|cuatrimoto|atv|utv|cargador|loader|fumigadora|sprayer)\s*#?\s*(\d+)?/);
  const equipment = answers.equipment || (equipMatch ? `${equipMatch[1]}${equipMatch[2] ? " " + equipMatch[2] : ""}` : "");
  const standard = /aceite|oil|filtro|filter|engrase|grease|servicio|service|mantenimiento/.test(t);
  const urgent = /urgente|no arranca|no funciona|humo|fuego|peligro|unsafe|detenido/.test(t);
  const questions: Analysis["clarifyingQuestions"] = [];
  if (!equipment) questions.push({ field: "equipment", es: "¿Qué máquina es? Por ejemplo: Tractor 3 o Bomba 2.", en: "Which machine is it? For example: Tractor 3 or Pump 2." });
  if (!/ruido|fuga|aceite|filtro|no |roto|quebrado|caliente|vibra|llanta|bater/.test(t) && !answers.problem)
    questions.push({ field: "problem", es: "¿Cuál es el problema exactamente?", en: "What exactly is the problem?" });
  if (ambiguousHours !== null && !answers.hoursType)
    questions.push({ field: "hoursType", es: `¿Las ${ambiguousHours} horas son del motor o de trabajo?`, en: `Are the ${ambiguousHours} hours engine hours or labor hours?` });
  if (!answers.urgency && !urgent)
    questions.push({ field: "urgency", es: "¿La máquina puede seguir trabajando o debe parar?", en: "Can the machine keep running, or must it stop?" });
  const canRun = /puede seguir|can run|sigue trabajando/.test(t) ? true : /debe parar|no puede|must stop|no arranca/.test(t) ? false : null;
  return {
    equipment, equipmentType: equipMatch?.[1] ?? "", ranch: answers.ranch ?? "",
    problemEs: answers.problem ?? text, problemEn: answers.problem ?? text,
    location: answers.location ?? "", urgency: urgent ? "high" : "normal",
    actionEs: answers.action ?? "", actionEn: answers.action ?? "", parts: answers.parts ?? "",
    canRun, followUpRequired: /seguimiento|follow.?up|revisar|volver/.test(t),
    followUpDate: "", followUpNote: "", isStandardMaintenance: standard,
    nextMaintenanceDate: "", nextMaintenanceEngineHours: standard && engineHours ? engineHours + 250 : null,
    engineHours: engineHours ?? (answers.hoursType?.toLowerCase().includes("motor") ? ambiguousHours : null),
    laborHours: laborHours ?? (answers.hoursType?.toLowerCase().includes("trabajo") ? ambiguousHours : null),
    summaryEs: text, summaryEn: text, clarifyingQuestions: questions,
  };
}

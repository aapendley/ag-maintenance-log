import type { Analysis, Urgency } from "./types";
import { CLARIFYING_CHOICES } from "./choices";
import { enforceEquipmentIdentity, parseSerial, type KnownEquipment } from "./equipmentIdentity";
/** Rule-based demo fallback when no AI key (GROQ_API_KEY / OPENAI_API_KEY) is set. Deliberately simple:
 *  it proves the flow and asks clarifying questions, but is not a translator.
 *  Closed questions (can-run, hours type, urgency, follow-up) carry tap
 *  choices; open questions stay voice/type. Equipment identity is enforced
 *  by equipmentIdentity: a generic "tractor" is never specific enough to
 *  save — it asks which unit/serial and which ranch, offering known
 *  equipment/ranches as tap chips. */
export function demoAnalyze(
  text: string, answers: Record<string, string> = {}, known: KnownEquipment[] = [],
): Analysis {
  // Chip answers encode a record id, not words to pattern-match.
  const spokenAnswers = Object.entries(answers)
    .filter(([k, v]) => k !== "equipment" || !v.startsWith("equipmentId:"))
    .map(([, v]) => v);
  const t = `${text} ${spokenAnswers.join(" ")}`.toLowerCase();
  const num = (re: RegExp) => { const m = t.match(re); return m ? parseFloat(m[1].replace(/,/g, "")) : null; };
  const engineHours = num(/([\d,]+(?:\.\d+)?)\s*(?:horas del motor|engine hours|horas en el hor[oó]metro)/);
  const laborHours = num(/([\d,]+(?:\.\d+)?)\s*(?:horas de trabajo|labor hours|horas trabajadas)/);
  const ambiguousHours = engineHours === null && laborHours === null ? num(/([\d,]+(?:\.\d+)?)\s*horas/) : null;
  const equipMatch = t.match(/(tractor|bomba|pump|cosechadora|harvester|cami[oó]n|truck|pivote|pivot|generador|generator|pozo|well|remolque|trailer|cuatrimoto|atv|utv|cargador|loader|fumigadora|sprayer)\s*#?\s*(\d+)?/);
  const equipment = answers.equipment?.startsWith("equipmentId:") ? ""
    : answers.equipment || (equipMatch ? `${equipMatch[1]}${equipMatch[2] ? " " + equipMatch[2] : ""}` : "");
  // "en el rancho Norte" / "rancho Los Pinos" — stop at punctuation or a
  // following clause word so the ranch name does not swallow the problem.
  const ranchMatch = `${text} ${answers.ranch ?? ""}`.match(
    /rancho\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]+(?:\s+(?:de|del|la|las|los)\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]+|\s+[A-ZÁÉÍÓÚÜÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]*){0,2})/);
  const ranch = answers.ranch && !/^sin rancho$/i.test(answers.ranch.trim())
    ? answers.ranch.trim() : (ranchMatch ? ranchMatch[1].trim() : "");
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
  // Equipment/ranch identity questions are added by enforceEquipmentIdentity.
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

  return enforceEquipmentIdentity({
    equipment, equipmentType: equipMatch?.[1] ?? "", ranch,
    serialNumber: parseSerial(`${text} ${answers.equipment ?? ""}`),
    equipmentId: null, ranchConfirmed: Boolean(ranch),
    problemEs: answers.problem ?? text, problemEn: answers.problem ?? text,
    location: answers.location ?? "", urgency,
    actionEs: answers.action ?? "", actionEn: answers.action ?? "", parts: answers.parts ?? "",
    canRun, followUpRequired,
    followUpDate: "", followUpNote: "", isStandardMaintenance: standard,
    nextMaintenanceDate: "", nextMaintenanceEngineHours: standard && engineHours ? engineHours + 250 : null,
    engineHours: engineHours ?? (answers.hoursType?.toLowerCase().includes("motor") ? ambiguousHours : null),
    laborHours: laborHours ?? (answers.hoursType?.toLowerCase().includes("trabajo") ? ambiguousHours : null),
    summaryEs: text, summaryEn: text, clarifyingQuestions: questions,
  }, answers, known, text);
}

import type { Analysis, ClarifyingChoice, ClarifyingQuestion } from "./types";
import { normalizeEquipmentName, normalizeRanch } from "./normalize";

/** Equipment identity guardrails.
 *
 * A generic type word ("tractor", "la bomba") is NOT an identity: several
 * units of the same type usually exist, so a log saved against "tractor"
 * cannot be acted on or matched to history. A log may only save once the
 * equipment is specific — a matched existing record, or a name carrying a
 * unit identifier (number/code) or a serial/unit ID — and the ranch is known
 * or the worker explicitly said there is none ("Sin rancho"). */

export interface KnownEquipment {
  id: string; name: string; type?: string; ranch?: string; serialNumber?: string;
}

const GENERIC_TOKENS = new Set([
  // articles / filler
  "el", "la", "los", "las", "un", "una", "the", "a", "an", "de", "del",
  "equipo", "equipment", "maquina", "machine", "unidad", "unit",
  // equipment types (Spanish + English)
  "tractor", "bomba", "pump", "cosechadora", "harvester", "camion", "truck",
  "pivote", "pivot", "generador", "generator", "pozo", "well", "remolque",
  "trailer", "cuatrimoto", "atv", "utv", "cargador", "loader", "fumigadora",
  "sprayer", "implemento", "implement", "riego", "irrigation", "vehiculo",
  "vehicle", "motor", "engine",
]);

export const normalizeSerial = (s: string) =>
  (s || "").toUpperCase().replace(/[^A-Z0-9]+/g, "");

/** Pull a serial / unit ID out of free text: "serie ABC-123", "serial: X9",
 *  "número de serie 4520JD", "VIN …". Returns "" when none is stated. */
export function parseSerial(text: string): string {
  const m = (text || "").match(
    /(?:n[uú]mero\s+de\s+serie|serie|serial(?:\s*(?:number|no\.?|#))?|vin|unit\s*id|id\s*de\s*unidad)\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9-]{1,30})/i);
  return m ? m[1].replace(/-+$/, "") : "";
}

/** Specific = carries a unit identifier: a serial, or a number/code token
 *  beyond the generic type words ("Tractor 3", "Bomba 2", "JD-4520").
 *  "tractor", "la bomba", "tractor verde" are not specific. */
export function isSpecificEquipmentName(name: string, serialNumber = ""): boolean {
  if (normalizeSerial(serialNumber).length >= 2) return true;
  const tokens = normalizeEquipmentName(name).split(" ").filter(Boolean);
  if (!tokens.length) return false;
  return tokens.some(t => /\d/.test(t) && !GENERIC_TOKENS.has(t));
}

export const NO_RANCH_ANSWER = "Sin rancho";
const isNoRanch = (v: string) =>
  /^(sin rancho|no ranch|ninguno|ningun rancho|none|n\/a)$/i.test((v || "").trim());

const titleCase = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s;

/** Interpret a free equipment answer: "3" / "número 3" completes the generic
 *  type ("Tractor 3"); "serie ABC123" supplies a serial for the generic type;
 *  anything else is taken as the full equipment name as spoken. */
function parseEquipmentAnswer(answer: string, baseName: string, baseType: string) {
  const a = answer.trim();
  const serial = parseSerial(a) || (/^(?:serie|serial)\b/i.test(a) ? a.replace(/^(?:serie|serial)\s*[:#]?\s*/i, "") : "");
  const base = titleCase((baseName || baseType || "Equipo").trim());
  if (serial && normalizeEquipmentName(a).split(" ").every(t =>
    GENERIC_TOKENS.has(t) || /\d/.test(t) || t === "serie" || t === "serial"))
    return { name: base, serialNumber: serial };
  const numOnly = a.match(/^(?:n[uú]mero|numero|no\.?|#)?\s*(\d+[A-Za-z]?)$/i);
  if (numOnly) return { name: `${base} ${numOnly[1]}`, serialNumber: serial };
  return { name: a, serialNumber: serial };
}

function equipmentChip(e: KnownEquipment): ClarifyingChoice {
  const label = [e.name, e.serialNumber ? `Serie ${e.serialNumber}` : "", e.ranch ?? ""]
    .filter(Boolean).join(" · ");
  // value encodes the record id so re-analysis resolves the exact machine
  // (and its ranch/serial) instead of guessing from the display label.
  return { value: `equipmentId:${e.id}`, es: label, en: label };
}

export interface IdentityResult {
  equipment: string; equipmentType: string; ranch: string;
  serialNumber: string; equipmentId: string | null; ranchConfirmed: boolean;
  /** True only when the equipment is specific/matched AND ranch is settled. */
  complete: boolean; questions: ClarifyingQuestion[];
}

/** Resolve equipment identity from an analysis + clarifying answers + the
 *  known equipment list, and produce the identity questions still needed. */
export function resolveEquipmentIdentity(input: {
  equipment?: string; equipmentType?: string; ranch?: string;
  serialNumber?: string; equipmentId?: string | null; ranchConfirmed?: boolean;
  answers?: Record<string, string>; known?: KnownEquipment[]; originalText?: string;
}): IdentityResult {
  const answers = input.answers ?? {};
  const known = input.known ?? [];
  let name = (input.equipment ?? "").trim();
  let type = (input.equipmentType ?? "").trim();
  let ranch = (input.ranch ?? "").trim();
  let serial = (input.serialNumber ?? "").trim() || parseSerial(input.originalText ?? "");
  let ranchConfirmed = Boolean(input.ranchConfirmed) || Boolean(ranch);

  // Ranch answer (chip or free): a ranch name, or explicitly none.
  const ranchAnswer = (answers.ranch ?? "").trim();
  if (ranchAnswer) {
    if (isNoRanch(ranchAnswer)) { ranch = ""; ranchConfirmed = true; }
    else { ranch = ranchAnswer; ranchConfirmed = true; }
  }

  // Canonicalize a partial ranch mention ("Norte") to the known ranch
  // spelling ("Rancho Norte") so ranch names do not fragment.
  if (ranch) {
    const rn = normalizeRanch(ranch);
    const canonical = known.map(e => (e.ranch ?? "").trim()).filter(Boolean)
      .find(r => { const k = normalizeRanch(r);
        return k === rn || k.endsWith(` ${rn}`) || rn.endsWith(` ${k}`); });
    if (canonical) ranch = canonical;
  }

  // Equipment answer: a known-record chip, or a free voice/type answer.
  let matched: KnownEquipment | undefined;
  const eqAnswer = (answers.equipment ?? "").trim();
  const idFromAnswer = eqAnswer.startsWith("equipmentId:") ? eqAnswer.slice("equipmentId:".length) : "";
  const wantedId = idFromAnswer || input.equipmentId || "";
  if (wantedId) matched = known.find(e => e.id === wantedId);
  if (!matched && eqAnswer && !idFromAnswer) {
    // Base type for short answers ("número 9", "serie ABC123"): the generic
    // name from the note, not the answer itself when analysis echoed it back.
    const genericInNote = normalizeEquipmentName(input.originalText ?? "")
      .split(" ").find(t => GENERIC_TOKENS.has(t) && t.length > 2);
    const base = name && normalizeEquipmentName(name) !== normalizeEquipmentName(eqAnswer)
      ? name : (type || genericInNote || name);
    const parsed = parseEquipmentAnswer(eqAnswer, base, type);
    name = parsed.name;
    if (parsed.serialNumber) serial = parsed.serialNumber;
  }

  // Match against known records: serial first (strongest), then exact
  // normalized name (+ ranch when stated).
  if (!matched && normalizeSerial(serial))
    matched = known.find(e => normalizeSerial(e.serialNumber ?? "") === normalizeSerial(serial));
  let ambiguous: KnownEquipment[] = [];
  if (!matched && name) {
    const byName = known.filter(e => normalizeEquipmentName(e.name) === normalizeEquipmentName(name));
    if (ranch) matched = byName.find(e => normalizeRanch(e.ranch ?? "") === normalizeRanch(ranch));
    else if (byName.length === 1) matched = byName[0];
    else if (byName.length > 1) ambiguous = byName;
  }
  if (matched) {
    name = matched.name;
    type = type || matched.type || "";
    if (matched.serialNumber) serial = matched.serialNumber;
    if (matched.ranch) { ranch = matched.ranch; ranchConfirmed = true; }
    // Matched record with a blank ranch: ranch still needs settling below.
  }

  const specific = Boolean(matched) || isSpecificEquipmentName(name, serial);
  const questions: ClarifyingQuestion[] = [];

  if (!specific || ambiguous.length > 1) {
    const generic = normalizeEquipmentName(name || type).split(" ").filter(Boolean);
    const matching = ambiguous.length > 1 ? ambiguous : known.filter(e => {
      const hay = normalizeEquipmentName(`${e.name} ${e.type ?? ""}`).split(" ");
      return generic.length === 0 || generic.some(t => GENERIC_TOKENS.has(t) && hay.includes(t));
    });
    const label = name || type;
    questions.push({
      field: "equipment",
      es: ambiguous.length > 1
        ? `Hay más de una máquina llamada ${label}. ¿Cuál es? Toque la correcta o diga el rancho, el número o la serie.`
        : label
          ? `¿Cuál ${label.toLowerCase()} es exactamente? Diga el número de la unidad o el número de serie${matching.length ? ", o toque la máquina correcta" : ""}. Por ejemplo: ${titleCase(label)} 3.`
          : "¿Qué máquina es exactamente? Diga el tipo y el número de la unidad o el número de serie. Por ejemplo: Tractor 3 o Bomba 2.",
      en: ambiguous.length > 1
        ? `There is more than one machine called ${label}. Which one is it? Tap the right one, or say the ranch, unit number, or serial.`
        : label
          ? `Which ${label.toLowerCase()} exactly? Say the unit number or serial number${matching.length ? ", or tap the right machine" : ""}. For example: ${titleCase(label)} 3.`
          : "Which machine exactly? Say the type and the unit number or serial number. For example: Tractor 3 or Pump 2.",
      choices: matching.slice(0, 8).map(equipmentChip),
    });
  }

  // Ranch question: skip it only when picking a known-equipment chip above
  // will settle the ranch by itself (all offered chips carry a ranch).
  const chipSettlesRanch = questions.length > 0 && questions[0].choices.length > 0 &&
    questions[0].choices.every(c => {
      const e = known.find(k => `equipmentId:${k.id}` === c.value);
      return Boolean(e?.ranch);
    });
  if (!ranchConfirmed && !chipSettlesRanch) {
    const ranches = Array.from(new Map(
      known.map(e => (e.ranch ?? "").trim()).filter(Boolean)
        .map(r => [normalizeRanch(r), r] as const)).values());
    questions.push({
      field: "ranch",
      es: "¿En qué rancho o ubicación está la máquina? Toque el rancho, dígalo, o toque Sin rancho si no aplica.",
      en: "Which ranch or location is the machine at? Tap the ranch, say it, or tap No ranch if it does not apply.",
      choices: [
        ...ranches.slice(0, 7).map(r => ({ value: r, es: r, en: r })),
        { value: NO_RANCH_ANSWER, es: "Sin rancho", en: "No ranch" },
      ],
    });
  }

  return {
    equipment: name, equipmentType: type, ranch, serialNumber: serial,
    equipmentId: matched?.id ?? null, ranchConfirmed,
    complete: specific && ambiguous.length <= 1 && ranchConfirmed,
    questions,
  };
}

/** Force identity questions onto any analysis (demo or model output):
 *  model/demo questions about equipment/ranch are replaced by the guardrail
 *  questions, identity fields are canonicalized, and identity questions come
 *  first. Other clarifying questions are preserved. */
export function enforceEquipmentIdentity(
  analysis: Analysis, answers: Record<string, string>, known: KnownEquipment[],
  originalText = "",
): Analysis {
  const id = resolveEquipmentIdentity({
    equipment: analysis.equipment, equipmentType: analysis.equipmentType,
    ranch: analysis.ranch, serialNumber: analysis.serialNumber,
    equipmentId: analysis.equipmentId, ranchConfirmed: analysis.ranchConfirmed,
    answers, known, originalText,
  });
  const others = (analysis.clarifyingQuestions ?? [])
    .filter(q => q.field !== "equipment" && q.field !== "ranch");
  return {
    ...analysis,
    equipment: id.equipment, equipmentType: id.equipmentType, ranch: id.ranch,
    serialNumber: id.serialNumber, equipmentId: id.equipmentId,
    ranchConfirmed: id.ranchConfirmed,
    clarifyingQuestions: [...id.questions, ...others].slice(0, 6),
  };
}

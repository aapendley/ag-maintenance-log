import type { ClarifyingChoice, ClarifyingQuestion } from "./types";

/** Canonical tap choices for closed clarifying questions. The submitted
 *  `value` is a clear Spanish answer, so both the demo analyzer and the
 *  OpenAI re-analysis can interpret it without extra mapping. Open questions
 *  (equipment, problem, location, parts…) intentionally have no choices and
 *  keep the voice/type free-answer path. */
export const CLARIFYING_CHOICES: Record<string, ClarifyingChoice[]> = {
  canRun: [
    { value: "Sí, puede seguir trabajando", es: "Sí, puede seguir", en: "Yes, it can keep running" },
    { value: "No, debe parar", es: "No, debe parar", en: "No, it must stop" },
    { value: "No es seguro usarla", es: "No es seguro", en: "It is not safe to use" },
  ],
  hoursType: [
    { value: "Horas del motor", es: "Horas del motor", en: "Engine hours" },
    { value: "Horas de trabajo", es: "Horas de trabajo", en: "Labor hours" },
  ],
  urgency: [
    { value: "Urgencia baja", es: "Baja", en: "Low" },
    { value: "Urgencia normal", es: "Normal", en: "Normal" },
    { value: "Urgencia alta, es urgente", es: "Alta / urgente", en: "High / urgent" },
    { value: "No es seguro, urgencia unsafe", es: "No es seguro", en: "Unsafe" },
  ],
  followUp: [
    { value: "Sí, necesita seguimiento", es: "Sí, necesita seguimiento", en: "Yes, follow-up needed" },
    { value: "No necesita seguimiento", es: "No necesita seguimiento", en: "No follow-up needed" },
  ],
};

const isChoice = (c: any): c is ClarifyingChoice =>
  !!c && typeof c.value === "string" && typeof c.es === "string" && typeof c.en === "string";

/** Guarantee well-formed choices: trust valid model-supplied choices, otherwise
 *  fall back to the canonical set for known closed fields, else none. */
export function withChoices(questions: any): ClarifyingQuestion[] {
  if (!Array.isArray(questions)) return [];
  return questions
    .filter(q => q && typeof q.field === "string")
    .map(q => ({
      es: String(q.es ?? ""),
      en: String(q.en ?? ""),
      field: q.field,
      choices: Array.isArray(q.choices) && q.choices.length > 0 && q.choices.every(isChoice)
        ? q.choices
        : CLARIFYING_CHOICES[q.field] ?? [],
    }));
}

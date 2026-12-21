/** AI provider selection: Groq first (free tier, OpenAI-compatible API),
 *  then OpenAI, then the rule-based demo analyzer / honest setup notice.
 *  Keys are server-only env vars; never shipped to the browser.
 *
 *  MODEL LIFECYCLE WARNING (the Dec 2026 demo-fallback bug): Groq shut
 *  down llama-3.3-70b-versatile AND llama-3.1-8b-instant for free and
 *  developer tiers on 2026-08-16, recommending openai/gpt-oss-120b and
 *  openai/gpt-oss-20b. Whisper transcription kept working, so voice
 *  transcribed fine while every analyze call errored and silently fell
 *  back to demo. Defaults below are the current replacements, known-dead
 *  ids in env overrides are remapped, and analyze tries a fallback model
 *  before giving up — check console.groq.com/docs/deprecations before
 *  changing these. */
export interface AiProvider {
  name: "groq" | "openai";
  baseUrl: string;
  apiKey: string;
  /** Tried in order; first success wins. */
  analyzeModels: string[];
  transcribeModel: string;
}

/** Trim whitespace and one pair of surrounding quotes — a key pasted
 *  into Vercel with a trailing newline/space or quotes otherwise fails
 *  auth while still looking "configured". */
const clean = (v: string | undefined): string => {
  const t = (v ?? "").trim();
  return t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
    ? t.slice(1, -1).trim() : t;
};

/** Groq model ids retired for free/developer tiers -> Groq's named
 *  replacements, so a stale GROQ_ANALYZE_MODEL env override self-heals. */
const RETIRED_GROQ_MODELS: Record<string, string> = {
  "llama-3.3-70b-versatile": "openai/gpt-oss-120b",
  "llama-3.1-8b-instant": "openai/gpt-oss-20b",
};
const groqModel = (v: string | undefined, fallback: string): string => {
  const m = clean(v) || fallback;
  return RETIRED_GROQ_MODELS[m] ?? m;
};

export function aiProviders(): AiProvider[] {
  const providers: AiProvider[] = [];
  const groqKey = clean(process.env.GROQ_API_KEY);
  if (groqKey) {
    const primary = groqModel(process.env.GROQ_ANALYZE_MODEL, "openai/gpt-oss-120b");
    const fallback = groqModel(process.env.GROQ_ANALYZE_FALLBACK_MODEL, "openai/gpt-oss-20b");
    providers.push({
      name: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: groqKey,
      analyzeModels: primary === fallback ? [primary] : [primary, fallback],
      transcribeModel: clean(process.env.GROQ_TRANSCRIBE_MODEL) || "whisper-large-v3-turbo",
    });
  }
  const openaiKey = clean(process.env.OPENAI_API_KEY);
  if (openaiKey) providers.push({
    name: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: openaiKey,
    analyzeModels: [clean(process.env.OPENAI_ANALYZE_MODEL) || "gpt-4o-mini"],
    transcribeModel: clean(process.env.OPENAI_TRANSCRIBE_MODEL) || "whisper-1",
  });
  return providers;
}

export const aiConfigured = () => aiProviders().length > 0;

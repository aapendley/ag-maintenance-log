/** AI provider selection: Groq first (free tier, OpenAI-compatible API),
 *  then OpenAI, then the rule-based demo analyzer / honest setup notice.
 *  Keys are server-only env vars; never shipped to the browser. */
export interface AiProvider {
  name: "groq" | "openai";
  baseUrl: string;
  apiKey: string;
  analyzeModel: string;
  transcribeModel: string;
}

export function aiProviders(): AiProvider[] {
  const providers: AiProvider[] = [];
  if (process.env.GROQ_API_KEY) providers.push({
    name: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKey: process.env.GROQ_API_KEY,
    analyzeModel: process.env.GROQ_ANALYZE_MODEL || "llama-3.3-70b-versatile",
    transcribeModel: process.env.GROQ_TRANSCRIBE_MODEL || "whisper-large-v3-turbo",
  });
  if (process.env.OPENAI_API_KEY) providers.push({
    name: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: process.env.OPENAI_API_KEY,
    analyzeModel: process.env.OPENAI_ANALYZE_MODEL || "gpt-4o-mini",
    transcribeModel: process.env.OPENAI_TRANSCRIBE_MODEL || "whisper-1",
  });
  return providers;
}

export const aiConfigured = () => aiProviders().length > 0;

// Estimated cost of a lab's AI and speech-to-text use (internal console).
// Claude prices are per million tokens (USD), the same table the pipeline
// test uses. Speech-to-text prices are per hour of audio (Deepgram is still
// an estimate): change them here if your invoices differ.

export const USD_INR = Number(process.env.USD_INR) || 88;

export const CLAUDE_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

/** USD per hour of audio. */
export const SPEECH_PRICES_PER_HOUR: Record<string, number> = {
  // Base model + Medical Mode + keyterms/prompting (set 7 Dec 2026).
  assemblyai: 0.4,
  // Estimate for nova-3-medical (the backup); check against your Deepgram invoice.
  deepgram: 0.46,
};

export type UsageRow = {
  lab_id: string;
  step: string;
  model: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  audio_seconds: number;
};

function claudePrice(model: string) {
  return CLAUDE_PRICES[model] ?? Object.entries(CLAUDE_PRICES).find(([k]) => model.startsWith(k))?.[1] ?? null;
}

/** Cost of one usage row in USD; `known` false when the model isn't in the price table. */
export function rowCostUsd(r: UsageRow): { usd: number; known: boolean } {
  if (r.step === "transcription") {
    const provider = r.model.split(":")[0];
    const perHour = SPEECH_PRICES_PER_HOUR[provider];
    return perHour === undefined ? { usd: 0, known: false } : { usd: (Number(r.audio_seconds) / 3600) * perHour, known: true };
  }
  const p = claudePrice(r.model);
  if (!p) return { usd: 0, known: false };
  const usd =
    (Number(r.input_tokens) * p.input + Number(r.output_tokens) * p.output + Number(r.cache_read_tokens) * p.cacheRead + Number(r.cache_write_tokens) * p.cacheWrite) /
    1e6;
  return { usd, known: true };
}

export type LabCost = { aiInr: number; speechInr: number; totalInr: number; unpriced: boolean };

/** This month's cost per lab, in rupees. */
export function costsByLab(rows: UsageRow[]): Map<string, LabCost> {
  const out = new Map<string, LabCost>();
  for (const r of rows) {
    const c = out.get(r.lab_id) ?? { aiInr: 0, speechInr: 0, totalInr: 0, unpriced: false };
    const { usd, known } = rowCostUsd(r);
    const inr = usd * USD_INR;
    if (r.step === "transcription") c.speechInr += inr;
    else c.aiInr += inr;
    c.totalInr += inr;
    if (!known) c.unpriced = true;
    out.set(r.lab_id, c);
  }
  return out;
}

/** Cost per (real) case this month, or null with no cases. */
export const costPerCase = (totalInr: number, cases: number) => (cases > 0 ? totalInr / cases : null);

export const inr = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

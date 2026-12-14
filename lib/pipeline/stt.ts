import { requireEnv, sttProvider } from "./config";
import { PipelineError, type LowConfidenceWord, type UsageRecord } from "./types";

/** Words below this confidence are passed on as low-confidence (env STT_LOW_CONFIDENCE, default 0.6). */
export function lowConfidenceThreshold(): number {
  const v = Number(process.env.STT_LOW_CONFIDENCE);
  return Number.isFinite(v) && v > 0 && v < 1 ? v : 0.6;
}

const lowWords = (words: { word: string; confidence: number }[]): LowConfidenceWord[] => {
  const t = lowConfidenceThreshold();
  return words.filter((w) => w.word && typeof w.confidence === "number" && w.confidence < t);
};

export type Transcription = {
  transcript: string;
  usage: UsageRecord;
  lowConfidence: LowConfidenceWord[];
  /** True when AssemblyAI failed twice and Deepgram transcribed this recording instead. */
  usedBackup?: boolean;
};

/** Marks a backup transcription in ai_usage.model (no extra column needed). */
export const BACKUP_MARK = " (backup)";

/** Time for speech-to-text in all, leaving the AI steps room within the route's 300 s on Vercel. */
const STT_BUDGET_MS = 170_000;
/** Kept back for Deepgram if AssemblyAI fails. */
const BACKUP_RESERVE_MS = 30_000;

/**
 * Speech-to-text. The audio is only ever held in memory: it is sent to the
 * provider and never written to disk, the database, storage or logs. No
 * transcript text is ever logged.
 *
 * `terms`: words to listen out for (glossary + template phrases), most
 * important first. At most 100 are sent.
 */
export async function transcribe(
  audio: Uint8Array,
  mimeType: string,
  terms: string[],
  /** A short note about the dictation, for providers that take one (AssemblyAI). */
  context?: string
): Promise<Transcription> {
  const cleanTerms = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].slice(0, 100);
  const result: Transcription =
    sttProvider() === "deepgram" ? await deepgram(audio, mimeType, cleanTerms) : await withBackup(audio, mimeType, cleanTerms, context);
  result.usage.low_confidence_words = result.lowConfidence.length;
  return result;
}

/**
 * AssemblyAI, retried once; if both tries fail or run out of time, Deepgram
 * transcribes this recording (when DEEPGRAM_API_KEY is set). The usage row
 * then says "deepgram:… (backup)".
 */
async function withBackup(audio: Uint8Array, mimeType: string, terms: string[], context?: string): Promise<Transcription> {
  const end = Date.now() + STT_BUDGET_MS - BACKUP_RESERVE_MS;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const left = end - Date.now();
    if (left < 15_000) break;
    // The first try gets most of the time; the retry gets what is left.
    const deadline = Date.now() + (attempt === 1 ? Math.min(left - 15_000, 100_000) : left);
    try {
      return await assemblyai(audio, terms, context, deadline);
    } catch (err) {
      lastError = err;
      console.error("AssemblyAI attempt failed", { attempt, error: err instanceof Error ? err.message : "unknown" });
    }
  }
  if (!process.env.DEEPGRAM_API_KEY?.trim()) throw lastError ?? new PipelineError("Speech-to-text failed (AssemblyAI)");
  const backup = await deepgram(audio, mimeType, terms);
  backup.usage.model = `${backup.usage.model}${BACKUP_MARK}`;
  return { ...backup, usedBackup: true };
}

/** fetch with a time limit, so a stuck request can't use up the route's time. */
const timedFetch = (url: string | URL, init: RequestInit, ms: number) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(Math.max(1000, ms)) });

/* ------------------------------------------------------------------ */
/* Deepgram: nova-3-medical, keyterm prompting                          */
/* ------------------------------------------------------------------ */

const DEEPGRAM_MODEL = "nova-3-medical";

async function deepgram(audio: Uint8Array, mimeType: string, terms: string[]) {
  const key = requireEnv("DEEPGRAM_API_KEY");

  const send = (keyterms: string[]) => {
    const url = new URL("https://api.deepgram.com/v1/listen");
    url.searchParams.set("model", DEEPGRAM_MODEL);
    // English (India accent); a fixed language, so no code-switching to another script.
    url.searchParams.set("language", "en-IN");
    url.searchParams.set("detect_language", "false");
    url.searchParams.set("smart_format", "true");
    // Don't let Deepgram keep this audio for model improvement.
    url.searchParams.set("mip_opt_out", "true");
    // Keyterms would otherwise be stored in Deepgram's usage records.
    url.searchParams.set("redact_usage", "true");
    for (const t of keyterms) url.searchParams.append("keyterm", t);
    return timedFetch(url, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": mimeType || "application/octet-stream" },
      body: audio as BodyInit,
    }, 60_000);
  };

  let res = await send(terms);
  // Keyterms are capped at 500 tokens in total. If the list is too long,
  // retry once with the first 30 (template phrases come first).
  if (res.status === 400 && terms.length > 30) res = await send(terms.slice(0, 30));
  if (!res.ok) throw new PipelineError(`Speech-to-text failed (Deepgram ${res.status})`);

  const json = (await res.json()) as {
    metadata?: { duration?: number };
    results?: {
      channels?: {
        alternatives?: { transcript?: string; words?: { word?: string; punctuated_word?: string; confidence?: number }[] }[];
      }[];
    };
  };
  const alt = json.results?.channels?.[0]?.alternatives?.[0];
  const transcript = alt?.transcript ?? "";
  const lowConfidence = lowWords(
    (alt?.words ?? []).map((w) => ({ word: w.punctuated_word ?? w.word ?? "", confidence: w.confidence ?? 1 }))
  );
  return {
    transcript,
    usage: usageRow(`deepgram:${DEEPGRAM_MODEL}`, json.metadata?.duration ?? null),
    lowConfidence,
  };
}

/* ------------------------------------------------------------------ */
/* AssemblyAI: Medical Mode, keyterms prompt                            */
/* ------------------------------------------------------------------ */

const ASSEMBLYAI = "https://api.assemblyai.com/v2";

/** AssemblyAI's current model; the only one that takes the context prompt. Medical Mode works with it. */
const ASSEMBLYAI_MODEL = "assemblyai-stt-3-7";

async function assemblyai(audio: Uint8Array, terms: string[], context: string | undefined, deadline: number) {
  const left = () => deadline - Date.now();
  const key = requireEnv("ASSEMBLYAI_API_KEY");
  const auth = { authorization: key };

  // Uploaded straight from memory; AssemblyAI deletes it when the transcript is deleted (below).
  const up = await timedFetch(
    `${ASSEMBLYAI}/upload`,
    { method: "POST", headers: { ...auth, "content-type": "application/octet-stream" }, body: audio as BodyInit },
    left()
  );
  if (!up.ok) throw new PipelineError(`Speech-to-text failed (AssemblyAI upload ${up.status})`);
  const { upload_url } = (await up.json()) as { upload_url: string };

  const create = (withContext: boolean) =>
    timedFetch(`${ASSEMBLYAI}/transcript`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        audio_url: upload_url,
        speech_models: [ASSEMBLYAI_MODEL],
        language_code: "en",
        // Force English: never auto-detect or switch language/script (which
        // produced Hindi/Devanagari output for an English abbreviation).
        language_detection: false,
        domain: "medical-v1", // Medical Mode
        // Keyterms (AssemblyAI's current name for word boost); at most 6 words a phrase.
        keyterms_prompt: terms.filter((t) => t.split(/\s+/).length <= 6),
        // A short note about the dictation (supported by AssemblyAI's default model).
        ...(withContext && context ? { prompt: context } : {}),
      }),
    }, left());
  let created = await create(true);
  // If the note isn't accepted together with keyterms, retry once without it.
  if (created.status === 400 && context) created = await create(false);
  if (!created.ok) throw new PipelineError(`Speech-to-text failed (AssemblyAI ${created.status})`);
  const { id } = (await created.json()) as { id: string };

  try {
    while (left() > 1500) {
      await new Promise((r) => setTimeout(r, 1500));
      const poll = await timedFetch(`${ASSEMBLYAI}/transcript/${id}`, { headers: auth }, left());
      if (!poll.ok) throw new PipelineError(`Speech-to-text failed (AssemblyAI ${poll.status})`);
      const t = (await poll.json()) as {
        status: string;
        text?: string | null;
        audio_duration?: number | null;
        speech_model_used?: string | null;
        words?: { text?: string; confidence?: number }[] | null;
      };
      if (t.status === "completed") {
        return {
          transcript: t.text ?? "",
          usage: usageRow(`assemblyai:${t.speech_model_used ?? ASSEMBLYAI_MODEL}:medical-v1`, t.audio_duration ?? null),
          lowConfidence: lowWords((t.words ?? []).map((w) => ({ word: w.text ?? "", confidence: w.confidence ?? 1 }))),
        };
      }
      if (t.status === "error") throw new PipelineError("Speech-to-text failed (AssemblyAI could not transcribe)");
    }
    throw new PipelineError("Speech-to-text timed out (AssemblyAI)", [], 504);
  } finally {
    // Delete the transcript and the uploaded audio from AssemblyAI straight away.
    await timedFetch(`${ASSEMBLYAI}/transcript/${id}`, { method: "DELETE", headers: auth }, 10_000).catch(() => {
      console.error("AssemblyAI: deleting transcript failed; it expires on their side by itself");
    });
  }
}

function usageRow(model: string, seconds: number | null): UsageRecord {
  return {
    step: "transcription",
    model,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    audio_seconds: seconds === null ? null : Math.round(seconds * 100) / 100,
  };
}

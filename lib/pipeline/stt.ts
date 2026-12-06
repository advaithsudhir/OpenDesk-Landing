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

export type Transcription = { transcript: string; usage: UsageRecord; lowConfidence: LowConfidenceWord[] };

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
  const result = sttProvider() === "deepgram" ? await deepgram(audio, mimeType, cleanTerms) : await assemblyai(audio, cleanTerms, context);
  result.usage.low_confidence_words = result.lowConfidence.length;
  return result;
}

/* ------------------------------------------------------------------ */
/* Deepgram: nova-3-medical, keyterm prompting                          */
/* ------------------------------------------------------------------ */

const DEEPGRAM_MODEL = "nova-3-medical";

async function deepgram(audio: Uint8Array, mimeType: string, terms: string[]) {
  const key = requireEnv("DEEPGRAM_API_KEY");

  const send = (keyterms: string[]) => {
    const url = new URL("https://api.deepgram.com/v1/listen");
    url.searchParams.set("model", DEEPGRAM_MODEL);
    url.searchParams.set("language", "en-IN");
    url.searchParams.set("smart_format", "true");
    // Don't let Deepgram keep this audio for model improvement.
    url.searchParams.set("mip_opt_out", "true");
    // Keyterms would otherwise be stored in Deepgram's usage records.
    url.searchParams.set("redact_usage", "true");
    for (const t of keyterms) url.searchParams.append("keyterm", t);
    return fetch(url, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": mimeType || "application/octet-stream" },
      body: audio as BodyInit,
    });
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

async function assemblyai(audio: Uint8Array, terms: string[], context?: string) {
  const key = requireEnv("ASSEMBLYAI_API_KEY");
  const auth = { authorization: key };

  const up = await fetch(`${ASSEMBLYAI}/upload`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/octet-stream" },
    body: audio as BodyInit,
  });
  if (!up.ok) throw new PipelineError(`Speech-to-text failed (AssemblyAI upload ${up.status})`);
  const { upload_url } = (await up.json()) as { upload_url: string };

  const create = (withContext: boolean) =>
    fetch(`${ASSEMBLYAI}/transcript`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        audio_url: upload_url,
        language_code: "en",
        domain: "medical-v1", // Medical Mode
        // Keyterms (AssemblyAI's current name for word boost); at most 6 words a phrase.
        keyterms_prompt: terms.filter((t) => t.split(/\s+/).length <= 6),
        // A short note about the dictation (supported by AssemblyAI's default model).
        ...(withContext && context ? { prompt: context } : {}),
      }),
    });
  let created = await create(true);
  // If the note isn't accepted together with keyterms, retry once without it.
  if (created.status === 400 && context) created = await create(false);
  if (!created.ok) throw new PipelineError(`Speech-to-text failed (AssemblyAI ${created.status})`);
  const { id } = (await created.json()) as { id: string };

  try {
    // Leaves time for the AI steps within the route's 300 s limit on Vercel.
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      const poll = await fetch(`${ASSEMBLYAI}/transcript/${id}`, { headers: auth });
      if (!poll.ok) throw new PipelineError(`Speech-to-text failed (AssemblyAI ${poll.status})`);
      const t = (await poll.json()) as {
        status: string;
        text?: string | null;
        audio_duration?: number | null;
        words?: { text?: string; confidence?: number }[] | null;
      };
      if (t.status === "completed") {
        return {
          transcript: t.text ?? "",
          usage: usageRow("assemblyai:medical-v1", t.audio_duration ?? null),
          lowConfidence: lowWords((t.words ?? []).map((w) => ({ word: w.text ?? "", confidence: w.confidence ?? 1 }))),
        };
      }
      if (t.status === "error") throw new PipelineError("Speech-to-text failed (AssemblyAI could not transcribe)");
    }
    throw new PipelineError("Speech-to-text timed out (AssemblyAI)", [], 504);
  } finally {
    // Delete the transcript and the uploaded audio from AssemblyAI straight away.
    await fetch(`${ASSEMBLYAI}/transcript/${id}`, { method: "DELETE", headers: auth }).catch(() => {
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

// Browser-side calls to the app's API routes. Same origin, so the login
// cookie goes along and every database rule applies.

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function handle<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? `Something went wrong (${res.status}). Please try again.`, res.status);
  return body as T;
}

export async function sendJson<T>(url: string, method: "POST" | "PATCH" | "DELETE", data: unknown): Promise<T> {
  return handle<T>(
    await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
  );
}

const extensionFor = (type: string) =>
  type.includes("webm") ? "webm" : type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "audio";

/** Uploads a recording (held in memory only) with form fields. */
export async function sendAudio<T>(url: string, fields: Record<string, string | null | undefined>, audio: Blob): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v) form.set(k, v);
  form.set("audio", audio, `dictation.${extensionFor(audio.type)}`);
  return handle<T>(await fetch(url, { method: "POST", body: form }));
}

export type ApiSection = {
  section_key: string;
  text: string;
  raw_transcript: string;
  /** Uncertain things for the doctor to check (they don't change the text until accepted). */
  suggestions: { id: string; kind: string; current_text: string; suggested_text: string; reason: string; target_section?: string | null }[];
  issues: { source: string; type: string; message: string; detail?: string[] }[];
  needs_review: boolean;
};

export type Unassigned = { text: string; reason: string };

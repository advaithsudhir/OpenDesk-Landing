// Removes a leading patient line (name / age / sex) from a dictation in code,
// BEFORE anything is sent to the AI or stored. Patient identity comes from the
// lab system (HODO), never from the dictation, and must never reach the report,
// the prompts or the logs.
//
// Deliberately conservative: it only removes the FIRST sentence/line, and only
// when that line clearly looks like patient details (an age and/or a sex, in a
// short lead). A real finding ("No blast cells seen.") has neither, so it is
// never removed.

const AGE =
  /\b\d{1,3}\s*[-\s]?\s*(?:year|years|yr|yrs|y|month|months|mo|week|weeks|day|days)s?(?:[-\s]?old)?\b/i;
const AGE_SLASH = /\b\d{1,3}\s*\/\s*[mf]\b/i; // "9/F", "45 / M"
const AGE_WORD = /\bage[d]?\b/i;
const SEX = /\b(male|female|boys?|girls?|man|woman|gentleman|lady|child|infant|neonate)\b/i;

export type StripResult = { text: string; removed: boolean };

/** Strips a leading patient line if present. Returns the rest and whether anything was removed. */
export function stripPatientLead(input: string): StripResult {
  const text = input.replace(/^\s+/, "");
  if (!text) return { text: input, removed: false };

  // The first line or sentence (up to the first newline or full stop).
  const m = text.match(/^[^\n.]*[.\n]?/);
  const lead = (m?.[0] ?? "").trim();
  const bare = lead.replace(/[.,;:]/g, " ");
  const words = bare.split(/\s+/).filter(Boolean);
  if (!lead || words.length > 14) return { text: input, removed: false };

  const hasAge = AGE.test(lead) || AGE_SLASH.test(lead) || AGE_WORD.test(lead);
  const hasSex = SEX.test(lead);
  // Need at least an age or a sex — a bare name is too risky to strip on its own.
  if (!hasAge && !hasSex) return { text: input, removed: false };

  const rest = text.slice(m![0].length).replace(/^\s+/, "");
  return { text: rest, removed: true };
}

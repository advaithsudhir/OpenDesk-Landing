// Removes a patient line (name / age / sex) from a dictation in code, BEFORE
// anything is sent to the AI or stored. Patient identity comes from the lab
// system (HODO), never from the dictation, and must never reach the report,
// the prompts or the logs.
//
// It handles the line wherever it sits: on its own, after the sample number
// ("PBF 361/26. Anaka, 9-year-old female child. …"), after a "patient" /
// "patient name is" lead, or part-way through the dictation. It is deliberately
// conservative so a real finding is never removed:
//   - a sentence that names BOTH an age and a sex ("Anaka, 9-year-old female
//     child", "9/F") is patient details wherever it appears;
//   - a "patient" / "patient name is" / "name:" lead is patient details;
//   - a finding with a duration ("for 2 years") has an age but no sex, and
//     "female predominance" has a sex but no age, so neither is removed;
//   - a bare name on its own is NOT removed (too risky to guess).

const AGE =
  /\b\d{1,3}\s*[-\s]?\s*(?:year|years|yr|yrs|y|month|months|mo|week|weeks|day|days)s?(?:[-\s]?old)?\b/i;
const AGE_SLASH = /\b\d{1,3}\s*\/\s*[mf]\b/i; // "9/F", "45 / M" — encodes age AND sex
const AGE_WORD = /\bage[d]?\b/i;
const SEX = /\b(male|female|males|females|boys?|girls?|man|woman|gentleman|lady|child|children|infant|neonate)\b/i;
// An explicit patient lead: "Patient name …", "Patient name is …",
// "Patient: …", "Name: …".
const PATIENT_LEAD = /^(?:patient(?:['’]s)?\s+name\b|(?:patient(?:['’]s)?|name)\s*(?:is\b|[:\-,]))/i;

export type StripResult = { text: string; removed: boolean };

/** Splits into sentences, each keeping its trailing "." or newline. */
function sentences(text: string): string[] {
  const out: string[] = [];
  const re = /[^.\n]*(?:[.\n]|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === "") break;
    out.push(m[0]);
    if (re.lastIndex >= text.length) break;
  }
  return out;
}

const wordCount = (s: string) => s.replace(/[.,;:/]/g, " ").split(/\s+/).filter(Boolean).length;
const hasAge = (s: string) => AGE.test(s) || AGE_SLASH.test(s) || AGE_WORD.test(s);
const hasSex = (s: string) => SEX.test(s) || AGE_SLASH.test(s);

/** Is this sentence a patient line? */
function isPatientLine(body: string): boolean {
  if (!body) return false;
  if (PATIENT_LEAD.test(body)) return true;
  // A name with an age and a sex: distinctive, and never how a finding reads.
  return wordCount(body) <= 16 && hasAge(body) && hasSex(body);
}

/**
 * Strips any patient line from a dictation. Returns the remaining text and
 * whether anything was removed.
 */
export function stripPatientLead(input: string): StripResult {
  const text = input.replace(/^\s+/, "");
  if (!text) return { text: input, removed: false };

  const parts = sentences(text);
  const keep: string[] = [];
  let removed = false;
  for (const raw of parts) {
    if (isPatientLine(raw.trim())) removed = true;
    else keep.push(raw);
  }

  if (!removed) return { text: input, removed: false };
  return { text: keep.join("").replace(/^\s+/, ""), removed: true };
}

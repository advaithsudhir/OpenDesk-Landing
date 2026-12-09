// De-identification for private evaluation exports (Part 1 of the quality
// review). Pattern-based, applied to every text in an export the same way
// (drafts, final text, transcripts), so comparisons between them stay
// valid. Replaces: biopsy numbers (typed and spoken), ages, dates, names
// after a title or "name is", phone numbers, emails, hospital IDs and long
// digit runs. It is a safety net, not a guarantee: the export also lists
// anything that still looks like an identifier for a person to check.

const NUM_WORDS =
  "zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|double|triple";
const NUM = `(?:\\d+|${NUM_WORDS})`;
const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

type Rule = [RegExp, string];

function rules(biopsyNumbers: string[]): Rule[] {
  const known = biopsyNumbers
    .map((b) => b.replace(/\s+/g, ""))
    .filter(Boolean)
    .map((b) => b.split("").map(escape).join("\\s*"));
  return [
    // The lab's own biopsy numbers, in any spacing.
    ...known.map((p): Rule => [new RegExp(p, "gi"), "[BIOPSY]"]),
    // Typed biopsy-like numbers: B997/26, HP-2026-0012 (letters first), 997/26 (a 2-digit year after "/").
    [/\b[A-Z]{1,4}[\s-]?\d{1,6}\s?[/-]\s?\d{2,4}\b/gi, "[BIOPSY]"],
    [/\b\d{2,6}\s?\/\s?\d{2}\b(?!\s?(?:cm|mm|g|ml|cores?|bits?|pieces?)\b)/gi, "[BIOPSY]"],
    // Spoken: "b nine nine seven slash twenty six", "997 slash 26".
    [new RegExp(`(?:\\b[a-z]\\b[\\s.-]*)?(?:${NUM}[\\s-]*)+slash[\\s-]*(?:${NUM}[\\s-]*)+`, "gi"), "[BIOPSY] "],
    // "biopsy number …" up to the end of the phrase.
    [/\b(biopsy|lab|accession|specimen)\s+(?:number|no\.?|num)\s*[:#]?\s*[^\s,.;]+/gi, "$1 number [BIOPSY]"],
    // Hospital and patient IDs.
    [/\b(UHID|MRD|MRN|IP|OP|CR|reg(?:istration)?)\s*(?:no\.?|number|#)?\s*[:#-]?\s*[A-Z0-9/-]*\d[A-Z0-9/-]*/gi, "$1 [ID]"],
    // Emails and phone numbers.
    [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[EMAIL]"],
    [/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, "[PHONE]"],
    // Dates: 12/03/2026, 12-3-26, 12.03.2026, 12th March 2026, March 12 2026, March 2026.
    [/\b\d{1,2}\s?[/.-]\s?\d{1,2}\s?[/.-]\s?\d{2,4}\b/g, "[DATE]"],
    [new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\.?,?\\s+\\d{2,4}\\b`, "gi"), "[DATE]"],
    [new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}\\b`, "gi"), "[DATE]"],
    [new RegExp(`\\b(?:${MONTHS})\\.?,?\\s+(?:19|20)\\d{2}\\b`, "gi"), "[DATE]"],
    // Ages: 45 years old, 45-year-old, 45 yrs/M, 45yo, aged 45, age: 45, 45/M, 45 Y/F, "forty five year old".
    // (Durations such as "swelling for 2 years" are kept: they don't identify anyone.)
    [new RegExp(`\\b${NUM}(?:[\\s-]+${NUM})*[\\s-]*(?:years?|yrs?|y)[\\s-]*old\\b`, "gi"), "[AGE]"],
    [new RegExp(`\\b${NUM}(?:[\\s-]+${NUM})*[\\s-]*(?:years?|yrs?|y)\\s*\\/\\s*(?:[MF]|male|female)\\b`, "gi"), "[AGE]/[SEX]"],
    [/\b\d{1,3}\s*yo\b/gi, "[AGE]"],
    [/\b(aged?|age\s*:)\s*\d{1,3}\b/gi, "$1 [AGE]"],
    [/\b\d{1,3}\s*\/\s*(?:[MF]|male|female)\b/gi, "[AGE]/[SEX]"],
    [/\b\d{1,3}\s*Y\s*\/\s*[MF]\b/gi, "[AGE]/[SEX]"],
    // Names after a title, or after "name (is)".
    [/\b(?:Mr|Mrs|Ms|Miss|Master|Dr|Smt|Shri|Sri|Kumari|Baby|Prof)\.?\s+(?:[A-Z][a-zA-Z'.-]*\s*){1,3}/g, "[NAME] "],
    [/\b(?:mr|mrs|ms|miss|master|dr|doctor|smt|shri|sri|kumari|baby|prof)\.?\s+(?:[a-z][a-z'.-]*\s*){1,2}(?=[,.]|\s(?:is|was|has|had|with|from|aged?|age)\b)/g, "[NAME] "],
    [/\b(patient(?:'s)?\s+name|name\s+of\s+(?:the\s+)?patient|name)\s*(?:is|:|-)\s*(?:[A-Za-z][a-zA-Z'.-]*\s*){1,3}/gi, "$1 [NAME] "],
    // Any long digit run left (IDs, accession numbers).
    [/\b\d{5,}\b/g, "[ID]"],
  ];
}

/** De-identifies one text. `biopsyNumbers`: the exported cases' own numbers (removed in any spacing). */
export function deidentifyText(text: string | null | undefined, biopsyNumbers: string[] = []): string {
  if (!text) return text ?? "";
  let out = text;
  for (const [re, by] of rules(biopsyNumbers)) out = out.replace(re, by);
  return out.replace(/[ \t]{2,}/g, " ").replace(/ +([.,;:])/g, "$1");
}

/** Deeply de-identifies every string in a JSON-like value. */
export function deidentifyDeep<T>(value: T, biopsyNumbers: string[] = []): T {
  if (typeof value === "string") return deidentifyText(value, biopsyNumbers) as T;
  if (Array.isArray(value)) return value.map((v) => deidentifyDeep(v, biopsyNumbers)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, deidentifyDeep(v, biopsyNumbers)])) as T;
  }
  return value;
}

/**
 * Anything that still looks like it could identify someone, for a person
 * to check before sharing: capitalised words after a title, digit runs,
 * and the known biopsy numbers.
 */
export function leftoverIdentifiers(text: string, biopsyNumbers: string[] = []): string[] {
  const hits: string[] = [];
  const compact = text.replace(/\s+/g, "").toUpperCase();
  for (const b of biopsyNumbers) if (b && compact.includes(b.replace(/\s+/g, "").toUpperCase())) hits.push("a biopsy number");
  for (const m of text.matchAll(/\b(?:Mr|Mrs|Ms|Dr|Smt|Shri)\.?\s+[A-Z][a-z]+/g)) hits.push(m[0]);
  for (const m of text.matchAll(/\b\d{5,}\b/g)) hits.push(m[0]);
  return hits;
}

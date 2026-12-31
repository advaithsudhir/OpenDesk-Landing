/**
 * reportChecks.ts
 *
 * Plain-code safety checks that run after the AI Cleaner.
 * They compare the raw transcript (what was heard) with the cleaned text
 * (what will go in the report) and catch the most dangerous kinds of error:
 *   - a number or measurement that changed or disappeared
 *   - a negative ("no", "not", "without"...) that was lost or added
 *   - left/right (and similar) that changed
 *   - critical terms like benign/malignant that changed
 *
 * These checks do not need AI, so they can't "hallucinate". They are
 * deliberately strict: a false alarm is fine, a missed error is not.
 *
 * Usage:
 *   const result = runReportChecks(rawTranscript, cleanedText);
 *   if (!result.ok) markSectionNeedsReview(result.issues);
 */

export type CheckIssue = {
  type: "NUMBER" | "NEGATION" | "LATERALITY" | "CRITICAL_TERM" | "SCRIPT";
  message: string;
  detail: string[];
};

// Non-Latin scripts speech-to-text can slip into (Arabic, the Indic scripts,
// Thai, CJK). Any of these in a report is a mistake to flag, never silently keep.
const NON_LATIN = /[؀-ۿऀ-ൿ฀-๿぀-ヿ一-鿿]+/gu;

/** Runs of non-English-script text in `text` (empty if it's all Latin). */
export function findNonLatin(text: string): string[] {
  return [...new Set(text.match(NON_LATIN) ?? [])];
}

export type CheckResult = {
  ok: boolean;
  issues: CheckIssue[];
};

/* ------------------------------------------------------------------ */
/* Spoken numbers -> digits                                             */
/* ------------------------------------------------------------------ */

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  seventh: 7, eighth: 8, ninth: 9, tenth: 10,
};

/**
 * Turns spoken numbers in text into digits so they can be compared.
 * "two point five by two" -> "2.5 by 2"
 * "twenty three" -> "23", "one hundred and five" -> "105", "third" -> "3"
 */
export function spokenNumbersToDigits(input: string): string {
  const words = input.toLowerCase().replace(/-/g, " ").split(/\s+/);
  const out: string[] = [];
  let i = 0;

  const readInteger = (start: number): { value: number; next: number } | null => {
    let j = start;
    let total = 0;
    let current = 0;
    let found = false;
    while (j < words.length) {
      const w = words[j].replace(/[^a-z]/g, "");
      if (w in UNITS) { current += UNITS[w]; found = true; j++; continue; }
      if (w in TENS) { current += TENS[w]; found = true; j++; continue; }
      if (w === "hundred" && found) { current *= 100; j++; continue; }
      if (w === "thousand" && found) { total += current * 1000; current = 0; j++; continue; }
      if (w === "and" && found && j + 1 < words.length) {
        const nxt = words[j + 1].replace(/[^a-z]/g, "");
        if (nxt in UNITS || nxt in TENS) { j++; continue; }
      }
      break;
    }
    return found ? { value: total + current, next: j } : null;
  };

  while (i < words.length) {
    const clean = words[i].replace(/[^a-z]/g, "");

    if (clean in ORDINALS) {
      out.push(String(ORDINALS[clean]));
      i++;
      continue;
    }

    const whole = readInteger(i);
    if (whole) {
      let text = String(whole.value);
      let j = whole.next;
      // decimals: "point five", "point two five"
      if (j < words.length && words[j].replace(/[^a-z]/g, "") === "point") {
        let decimals = "";
        let k = j + 1;
        while (k < words.length) {
          const d = words[k].replace(/[^a-z]/g, "");
          if (d in UNITS && UNITS[d] < 10) { decimals += String(UNITS[d]); k++; } else break;
        }
        if (decimals) { text += "." + decimals; j = k; }
      }
      out.push(text);
      i = j;
      continue;
    }

    out.push(words[i]);
    i++;
  }
  return out.join(" ");
}

/**
 * Indian dictation: "into", "by" and "x" between numbers all mean ×.
 * "1.5 into 1 into 1" -> "1.5 × 1 × 1". Only between numbers, so
 * "infiltrating into the dermis" is untouched.
 */
export function normaliseDimensions(text: string): string {
  return text.replace(/(\d)\s*(?:into|by|x|×)\s*(?=\d)/gi, "$1 × ");
}

/**
 * Normalises TNM staging to the standard written form: lowercase prefix
 * (p/c/y/r), uppercase T/N/M, lowercase sub-letters, and a space between the
 * T, N and M groups. "PT3N1B" / "pT3n1b" → "pT3 N1b"; "ypT2aN0MX" → "ypT2a N0 Mx".
 */
export function normaliseTnmStaging(text: string): string {
  const component = /[pcyr]{0,2}[tnm](?:is|mi|x|\d{1,2})[a-d]*/gi;
  // A run of one or more components, possibly run together or space-separated.
  const cluster = /\b(?:[pcyr]{0,2}[tnm](?:is|mi|x|\d{1,2})[a-d]*\s*){1,4}\b/gi;
  const fix = (p: string): string => {
    const m = p.match(/^([pcyr]*)([tnm])(is|mi|x|\d{1,2})([a-d]*)$/i);
    if (!m) return p;
    return m[1].toLowerCase() + m[2].toUpperCase() + m[3].toLowerCase() + m[4].toLowerCase();
  };
  return text.replace(cluster, (run) => {
    const parts = run.trim().match(component);
    if (!parts || parts.length < 1) return run;
    // Only touch it when it really is staging: a T component, or 2+ components.
    const hasT = parts.some((p) => /^[pcyr]{0,2}t/i.test(p));
    if (!hasT && parts.length < 2) return run;
    const trail = /\s$/.test(run) ? " " : "";
    return parts.map(fix).join(" ") + trail;
  });
}

const CATEGORY_WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};

function toRomanNumeral(n: number): string {
  const map: [number, string][] = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of map) while (n >= v) { out += s; n -= v; }
  return out;
}

function categoryNumberValue(tok: string): number {
  const t = tok.toLowerCase();
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  if (t in CATEGORY_WORD_NUM) return CATEGORY_WORD_NUM[t];
  // Speech-to-text writes roman "II"/"III" as lowercase "ll"/"lll"; treat a
  // lowercase L as an I, then read the numeral.
  const roman = t.replace(/l/g, "i");
  if (!/^[ivx]{1,6}$/.test(roman)) return 0;
  const vals: Record<string, number> = { i: 1, v: 5, x: 10 };
  let total = 0;
  for (let k = 0; k < roman.length; k++) {
    const cur = vals[roman[k]];
    const next = vals[roman[k + 1]] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total < 20 ? total : 0;
}

/**
 * Display-only reformat of a dictated cytology category line: the category
 * number is written in Roman numerals with a capitalised "Category", keeping
 * the category system name exactly as said. "TBSRTC category two" → "TBSRTC
 * Category II"; "Bethesda category 3" → "Bethesda Category III". The value is
 * never changed and only a line that names a known system is touched, so it is
 * safe to run on any cytology section and is idempotent.
 */
export function formatCytologyCategory(text: string): string {
  const systems = "TBSRTC|Bethesda|Milan|Yokohama|IAC";
  const re = new RegExp(
    `\\b(${systems})\\b[ ,:\\u2013\\u2014-]*category\\s+(\\d+|one|two|three|four|five|six|seven|eight|nine|[ivxl]{1,6})\\b`,
    "gi",
  );
  return text.replace(re, (whole, sys: string, num: string) => {
    const n = categoryNumberValue(num);
    return n ? `${sys} Category ${toRomanNumeral(n)}` : whole;
  });
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A trailing sentence in a section that names a diagnosis (one of `nouns`) and
 * follows other content — e.g. "Red blood cells are microcytic. Iron deficiency
 * anaemia." Returns the trailing clause's span so the pipeline can OFFER a move
 * to Diagnosis. It never decides to move anything: a bare diagnosis word is only
 * ever a suggestion the doctor taps. Returns null when there is no preceding
 * content, the last sentence names no diagnosis, or it is too long to be a bare
 * impression (so a descriptive "...normocytic normochromic anaemia" is left be).
 */
export function trailingDiagnosisClause(
  text: string,
  nouns: string[],
): { start: number; end: number; text: string } | null {
  if (!text.trim() || !nouns.length) return null;
  const nounRe = new RegExp(`\\b(?:${nouns.map(escapeRegExp).join("|")})\\b`, "i");
  const parts: { start: number; end: number }[] = [];
  const re = /[^.;\n]+[.;]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (text.slice(m.index, m.index + m[0].length).trim()) {
      parts.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  if (parts.length < 2) return null; // needs other content before it
  const lastP = parts[parts.length - 1];
  const raw = text.slice(lastP.start, lastP.end);
  const clause = raw.trim();
  if (!nounRe.test(clause)) return null;
  const words = clause.replace(/[.;]+$/, "").split(/\s+/).filter(Boolean);
  if (words.length > 12) return null; // a long sentence is description, not a bare impression
  const lead = raw.length - raw.trimStart().length;
  const tail = raw.length - raw.trimEnd().length;
  return { start: lastP.start + lead, end: lastP.end - tail, text: clause };
}

/**
 * True when a Checker OMITTED flag is only a standard impression lead-in
 * ("peripheral smear showing", "impression:") that is deliberately not written.
 * The whole omitted text must equal a lead-in: a lead-in glued to real content
 * ("peripheral smear showing anaemia") is NOT suppressed, so a real omission is
 * always kept.
 */
export function isImpressionLeadInOmission(leadIns: string[], transcriptText: string | undefined): boolean {
  const omitted = (transcriptText ?? "").toLowerCase().replace(/[\s:.,]+$/, "").trim();
  if (!omitted) return false;
  return leadIns.some((p) => omitted === p.toLowerCase().replace(/[\s:.,]+$/, "").trim());
}

/**
 * True when a Checker TERM flag's cleaned result is a compound term the pack
 * deliberately joins ("ulceroproliferative"). Those merges are intended, so the
 * flag is dropped; any other term change is kept.
 */
export function isCompoundTermFlag(terms: string[], cleanedText: string | undefined): boolean {
  const cleaned = (cleanedText ?? "").toLowerCase();
  if (!cleaned) return false;
  return terms.some((c) => new RegExp(`\\b${escapeRegExp(c.toLowerCase())}\\b`).test(cleaned));
}

/**
 * All numbers in a text, normalised (2.0 -> 2, 02 -> 2), sorted.
 * Numbers are compared by value on purpose: "2" written as "2.0" to match
 * another dimension (labs.match_decimals) is NOT a number change. Whether
 * that padding is wanted is a style question for the Cleaner and Checker.
 */
function extractNumbers(text: string): string[] {
  // Ordered-list markers ("1.", "2." at the start of a line) are formatting
  // (e.g. a numbered diagnosis), not measurements — drop them before counting.
  const withoutListMarkers = text.replace(/(^|\n)[ \t]*\d+\.(?=\s)/g, "$1");
  const withDigits = normaliseDimensions(spokenNumbersToDigits(withoutListMarkers));
  const matches = withDigits.match(/\d+(?:\.\d+)?/g) ?? [];
  return matches.map((n) => String(parseFloat(n))).sort();
}

/** Items in a that are missing from b (counting duplicates). */
function missingFrom(a: string[], b: string[]): string[] {
  const pool = [...b];
  const missing: string[] = [];
  for (const item of a) {
    const idx = pool.indexOf(item);
    if (idx === -1) missing.push(item);
    else pool.splice(idx, 1);
  }
  return missing;
}

/* ------------------------------------------------------------------ */
/* Word-group checks                                                    */
/* ------------------------------------------------------------------ */

const NEGATIONS = [
  "no evidence of", "negative for", "free of", "absence of",
  "no", "not", "without", "absent", "nil", "none", "neither", "nor",
];

const LATERALITY = [
  "left", "right", "bilateral", "upper", "lower", "proximal", "distal",
  "medial", "lateral", "anterior", "posterior", "superior", "inferior",
];

/** Count words: like numbers, they must not be lost or invented. */
const COUNT_WORDS = ["single", "multiple", "several", "both", "pair", "few", "many", "numerous", "double", "triple"];

const CRITICAL_TERMS = [
  "benign", "malignant", "malignancy", "carcinoma", "sarcoma", "lymphoma",
  "metastatic", "metastasis", "invasive", "in situ", "dysplasia",
  "hyperplasia", "atypia", "atypical", "neoplasm", "neoplastic",
  "positive", "negative", "involved", "uninvolved", "free",
  "high grade", "low grade", "well differentiated",
  "moderately differentiated", "poorly differentiated",
];

function countPhrase(text: string, phrase: string): number {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const re = new RegExp(`\\b${escaped}\\b`, "gi");
  return (text.match(re) ?? []).length;
}

/**
 * Compares how often each phrase appears. Longer phrases are counted first
 * and removed, so "no evidence of" is not also counted as "no".
 */
function compareGroup(raw: string, cleaned: string, phrases: string[]): string[] {
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  let r = raw.toLowerCase();
  let c = cleaned.toLowerCase();
  const diffs: string[] = [];
  for (const p of sorted) {
    const rc = countPhrase(r, p);
    const cc = countPhrase(c, p);
    if (rc !== cc) diffs.push(`"${p}": heard ${rc}, in report ${cc}`);
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    const re = new RegExp(`\\b${escaped}\\b`, "gi");
    r = r.replace(re, " ");
    c = c.replace(re, " ");
  }
  return diffs;
}

/** Removes spoken commands so they don't trigger false alarms. */
function stripSpokenCommands(text: string): string {
  return text
    .replace(/\b(full stop|period|comma|new line|next line|new paragraph|open bracket|close bracket)\b/gi, " ")
    .replace(/\b(um+|uh+|er+|ah+)\b/gi, " ");
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                     */
/* ------------------------------------------------------------------ */

/**
 * @param rawTranscript  exactly what speech-to-text returned
 * @param cleanedText    the Cleaner's output text
 * @param existingText   when MODE was "append", the text that was there before
 */
export function runReportChecks(
  rawTranscript: string,
  cleanedText: string,
  existingText = "",
  /** Extra words this report type must not drop, add or change (e.g. haematology qualifiers). */
  extraCriticalTerms: string[] = []
): CheckResult {
  const raw = stripSpokenCommands(`${existingText} ${rawTranscript}`);
  const cleaned = cleanedText;
  const issues: CheckIssue[] = [];

  // 1. Numbers
  const rawNums = extractNumbers(raw);
  const cleanNums = extractNumbers(cleaned);
  const lostNums = missingFrom(rawNums, cleanNums);
  const addedNums = missingFrom(cleanNums, rawNums);
  if (lostNums.length || addedNums.length) {
    issues.push({
      type: "NUMBER",
      message: "Numbers or measurements differ between what was said and the report.",
      detail: [
        ...lostNums.map((n) => `Said but missing: ${n}`),
        ...addedNums.map((n) => `In report but not said: ${n}`),
      ],
    });
  }

  // 2. Negatives
  const negDiffs = compareGroup(raw, cleaned, NEGATIONS);
  if (negDiffs.length) {
    issues.push({
      type: "NEGATION",
      message: "A negative word (no / not / without...) may have been lost or added.",
      detail: negDiffs,
    });
  }

  // 3. Left/right and position words
  const latDiffs = compareGroup(raw, cleaned, LATERALITY);
  if (latDiffs.length) {
    issues.push({
      type: "LATERALITY",
      message: "A side or position word (left / right...) differs.",
      detail: latDiffs,
    });
  }

  // 3b. Count words ("a single bit", "multiple cores")
  const countDiffs = compareGroup(raw, cleaned, COUNT_WORDS);
  if (countDiffs.length) {
    issues.push({
      type: "NUMBER",
      message: "A count word (single / multiple / both...) differs between what was said and the report.",
      detail: countDiffs,
    });
  }

  // 4. Critical diagnostic words (plus any extra terms this report type guards)
  const termDiffs = compareGroup(raw, cleaned, [...CRITICAL_TERMS, ...extraCriticalTerms]);
  if (termDiffs.length) {
    issues.push({
      type: "CRITICAL_TERM",
      message: "A critical diagnostic word differs.",
      detail: termDiffs,
    });
  }

  // 5. Non-English script (speech-to-text switched language)
  const foreign = findNonLatin(cleaned);
  if (foreign.length) {
    issues.push({
      type: "SCRIPT",
      message: "Part of this section is in a non-English script, which speech-to-text can produce by mistake. Please check and retype it.",
      detail: foreign,
    });
  }

  return { ok: issues.length === 0, issues };
}

/* ------------------------------------------------------------------ */
/* Voice commands and shared word helpers                               */
/* ------------------------------------------------------------------ */

// (Section headings live in the report type config: config/report-types/.
// The v1 Splitter guard is gone: pipeline v2 makes segments in code, so the
// AI can't lose or invent words.)

/** Keep in sync with "Voice commands" in histo-ai-prompts.md. */
export const PAUSE_RESUME_PHRASES = [
  "pause recording", "pause dictation", "pause the recording", "stop recording for now",
  "resume recording", "resume dictation", "continue recording", "start recording again",
];

const normWord = (w: string) => w.toLowerCase().replace(/[^a-z0-9.]/g, "").replace(/^\.+|\.+$/g, "");
const words = (text: string) => text.split(/\s+/).filter((w) => normWord(w) !== "");

/* ------------------------------------------------------------------ */
/* Filler: never worth a "Not placed" item                             */
/* ------------------------------------------------------------------ */

/**
 * Small words that carry no report content on their own. Deliberately
 * excludes negatives ("no", "not", "without") and sides ("left", "right"):
 * those always matter.
 */
const FILLER_WORDS = new Set([
  "with", "and", "the", "a", "an", "of", "um", "umm", "uh", "er", "erm", "ah", "hmm",
  "is", "are", "was", "to", "in", "on", "at", "so", "then", "also", "okay", "ok", "yes", "now", "but", "or",
]);

/** True if the text is only filler words and punctuation (e.g. "with", "and the", "um,"). */
export function isFillerOnly(text: string): boolean {
  const ws = words(text).map(normWord);
  return ws.every((w) => FILLER_WORDS.has(w));
}

/* ------------------------------------------------------------------ */
/* Section templates                                                    */
/* ------------------------------------------------------------------ */

const BLANK_RE = /\[([^\[\]]+)\]/g;
const normBlank = (b: string) => b.trim().toLowerCase().replace(/\s+/g, " ");

/** The blank names in a template body, in order, e.g. ["length", "width"]. */
export function templateBlanks(body: string): string[] {
  return [...new Set([...body.matchAll(BLANK_RE)].map((m) => m[1].trim()))];
}

export type TemplateFill = {
  text: string;
  /** Blanks with no spoken value; they stay in the text as "[name]". */
  unfilled: string[];
  /** Values given for blanks the template doesn't have. Never dropped: show them as "Not placed". */
  unknownValues: { blank: string; value: string }[];
};

/** Puts spoken values into a template's blanks. Unfilled blanks stay visible as [name]. */
export function fillTemplate(body: string, values: { blank: string; value: string }[]): TemplateFill {
  const byBlank = new Map<string, string>();
  const known = new Set(templateBlanks(body).map(normBlank));
  const unknownValues: { blank: string; value: string }[] = [];
  for (const v of values) {
    const key = normBlank(v.blank);
    if (!v.value.trim()) continue;
    if (known.has(key)) byBlank.set(key, v.value.trim());
    else unknownValues.push(v);
  }
  const unfilled: string[] = [];
  const text = body.replace(BLANK_RE, (whole, name: string) => {
    const value = byBlank.get(normBlank(name));
    if (value !== undefined) return value;
    if (!unfilled.includes(name.trim())) unfilled.push(name.trim());
    return `[${name.trim()}]`;
  });
  return { text, unfilled, unknownValues };
}

/** Small words a doctor says between a blank's name and its value. */
const TEMPLATE_CONNECTORS = new Set([
  "and", "is", "are", "the", "of", "a", "by", "in", "cm", "mm", "centimetre", "centimetres",
  "centimeter", "centimeters", "millimetre", "millimetres", "comma", "full", "stop", "period",
  "measuring", "measures", "x",
]);

/**
 * Checks what the Splitter said about one template use against what was
 * actually spoken during it:
 *  - `invented`: words in a value that weren't in the spoken text;
 *  - `leftover`: spoken words that are not the trigger, a blank's name,
 *    a value or a connecting word. They were said but not used, so they
 *    go to "Not placed".
 */
export function checkTemplateUse(
  spoken: string,
  triggerPhrases: string[],
  blanks: string[],
  values: { blank: string; value: string }[]
): { invented: string[]; leftover: string | null } {
  const said = new Map<string, number>();
  for (const w of words(spoken)) said.set(normWord(w), (said.get(normWord(w)) ?? 0) + 1);
  const take = (w: string) => {
    const n = said.get(normWord(w)) ?? 0;
    if (n === 0) return false;
    said.set(normWord(w), n - 1);
    return true;
  };

  const invented: string[] = [];
  for (const v of values) for (const w of words(v.value)) if (!take(w)) invented.push(w);
  const allowed = new Set(
    [...triggerPhrases, ...blanks].flatMap((p) => words(p).map(normWord)).concat([...TEMPLATE_CONNECTORS])
  );
  for (const k of [...said.keys()]) if (allowed.has(k)) said.set(k, 0);

  // Rebuild the leftover words in spoken order.
  const left: string[] = [];
  for (const w of words(spoken)) {
    const k = normWord(w);
    const n = said.get(k) ?? 0;
    if (n > 0) { left.push(w); said.set(k, n - 1); }
  }
  return { invented, leftover: left.length ? left.join(" ") : null };
}

/* ------------------------------------------------------------------ */
/* Quick self-test: run with `npx tsx reportChecks.ts`                  */
/* ------------------------------------------------------------------ */

if (typeof require !== "undefined" && require.main === module) {
  const heard =
    "ray amputation specimen third toe measures two point five by two centimetres " +
    "skin appears grey black and eroded full stop no evidence of granuloma or neoplasm";

  const good =
    "Ray amputation specimen, 3rd toe, measures 2.5 × 2.0 cm. Skin appears grey-black " +
    "and eroded. No evidence of granuloma or neoplasm.";

  const bad =
    "Ray amputation specimen, 3rd toe, measures 2.5 × 3.0 cm. Skin appears grey-black " +
    "and eroded. Evidence of granuloma.";

  console.log("GOOD:", JSON.stringify(runReportChecks(heard, good), null, 2));
  console.log("BAD:", JSON.stringify(runReportChecks(heard, bad), null, 2));
  // Padding to match decimals must pass: expect true.
  console.log("MATCH DECIMALS:", runReportChecks("two point five by two centimetres", "2.5 × 2.0 cm").ok);
  // The full self-tests are in scripts/test-checks.mjs (npm run test:checks).
}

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
  type: "NUMBER" | "NEGATION" | "LATERALITY" | "CRITICAL_TERM";
  message: string;
  detail: string[];
};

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
 * All numbers in a text, normalised (2.0 -> 2, 02 -> 2), sorted.
 * Numbers are compared by value on purpose: "2" written as "2.0" to match
 * another dimension (labs.match_decimals) is NOT a number change. Whether
 * that padding is wanted is a style question for the Cleaner and Checker.
 */
function extractNumbers(text: string): string[] {
  const withDigits = normaliseDimensions(spokenNumbersToDigits(text));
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
  existingText = ""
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

  // 4. Critical diagnostic words
  const termDiffs = compareGroup(raw, cleaned, CRITICAL_TERMS);
  if (termDiffs.length) {
    issues.push({
      type: "CRITICAL_TERM",
      message: "A critical diagnostic word differs.",
      detail: termDiffs,
    });
  }

  return { ok: issues.length === 0, issues };
}

/* ------------------------------------------------------------------ */
/* Splitter guard: never drop dictated text                             */
/* ------------------------------------------------------------------ */

export type SectionKey =
  | "clinical_details"
  | "nature_of_specimen"
  | "macroscopy"
  | "microscopy"
  | "diagnosis";

/** Keep in sync with "Voice commands the AI must ignore" in histo-ai-prompts.md. */
export const PAUSE_RESUME_PHRASES = [
  "pause recording", "pause dictation", "pause the recording", "stop recording for now",
  "resume recording", "resume dictation", "continue recording", "start recording again",
];

/**
 * Label headings: said on their own as a label; the Splitter may remove them.
 * Keep in sync with "Voice commands the AI must ignore" in histo-ai-prompts.md.
 */
export const SECTION_HEADINGS: Record<SectionKey, string[]> = {
  clinical_details: ["clinical details", "clinical history", "history", "clinical", "complaint"],
  nature_of_specimen: ["nature of specimen", "specimen", "specimen type", "sample", "received"],
  macroscopy: ["macroscopy", "macroscopic", "macroscopic examination", "gross", "gross description", "gross examination"],
  microscopy: ["microscopy", "microscopic", "microscopic examination", "micro", "histology"],
  diagnosis: ["diagnosis", "final diagnosis", "impression", "opinion", "conclusion"],
};

/**
 * Sentence-start headings: they show the section but stay in the report
 * text, so the Splitter may NOT remove them.
 */
export const SENTENCE_HEADINGS: Record<SectionKey, string[]> = {
  clinical_details: ["clinically"],
  nature_of_specimen: [],
  macroscopy: ["grossly"],
  microscopy: ["sections show", "sections studied"],
  diagnosis: [],
};

export type UnassignedItem = {
  text: string;
  /** Plain words for the doctor, e.g. "no section name said". */
  reason: string;
  /** Pre-selected in the "Move to…" menu, when there's a good guess. */
  likely_section?: SectionKey | null;
};

export type SplitResult = {
  sections: Partial<Record<SectionKey, string>>;
  unassigned: UnassignedItem[];
  commands_removed: string[];
};

export type SplitGuardResult = SplitResult & {
  /** Words the Splitter put in a section that were never said. Mark those sections Needs review. */
  inventedWords: Partial<Record<SectionKey, string[]>>;
};

const normWord = (w: string) => w.toLowerCase().replace(/[^a-z0-9.]/g, "").replace(/^\.+|\.+$/g, "");
const words = (text: string) => text.split(/\s+/).filter((w) => normWord(w) !== "");
const normPhrase = (text: string) => words(text).map(normWord).join(" ");

const HEADING_LEADS = new Set(["next", "section", "go", "to", "now", "the"]);
const ALL_HEADINGS = new Set(Object.values(SECTION_HEADINGS).flat());
const ALL_PAUSE_RESUME = new Set(PAUSE_RESUME_PHRASES);

/** Is this a command the Splitter is allowed to remove? `extraHeadings`: the lab's own heading words. */
function isAllowedCommand(phrase: string, extraHeadings: string[] = []): boolean {
  const p = normPhrase(phrase);
  if (ALL_PAUSE_RESUME.has(p)) return true;
  const parts = p.split(" ");
  while (parts.length > 1 && HEADING_LEADS.has(parts[0])) parts.shift();
  const h = parts.join(" ");
  return ALL_HEADINGS.has(h) || extraHeadings.some((e) => normPhrase(e) === h);
}

/** Does `text` contain these (normalised) words, in a row? */
function containsWords(text: string, seq: string[]): boolean {
  const t = words(text).map(normWord);
  for (let i = 0; i + seq.length <= t.length; i++) if (seq.every((w, j) => t[i + j] === w)) return true;
  return false;
}

/**
 * The section a stray piece of text most likely belongs to: the section
 * holding the words said just before it (or, failing that, just after it).
 */
export function likelySectionFor(
  transcript: string,
  text: string,
  sections: Partial<Record<SectionKey, string>>
): SectionKey | null {
  const t = words(transcript).map(normWord);
  const seq = words(text).map(normWord);
  if (!seq.length) return null;
  let at = -1;
  for (let i = 0; i + seq.length <= t.length && at < 0; i++) if (seq.every((w, j) => t[i + j] === w)) at = i;
  if (at < 0) return null;
  const entries = Object.entries(sections).filter(([, v]) => v) as [SectionKey, string][];
  for (const n of [4, 3, 2]) {
    const before = t.slice(Math.max(0, at - n), at);
    const after = t.slice(at + seq.length, at + seq.length + n);
    for (const probe of [before, after]) {
      if (probe.length < Math.min(n, 2)) continue;
      const hit = entries.filter(([, v]) => containsWords(v, probe));
      if (hit.length === 1) return hit[0][0];
    }
  }
  return null;
}

/**
 * Checks the Splitter's output against the transcript so no dictated text
 * is ever lost:
 *  - any transcript word the Splitter didn't place anywhere is added to
 *    `unassigned` (reason "left out when splitting"), keeping runs of
 *    consecutive missed words together, in the order they were said;
 *    except a run already inside a "Not placed" item, or an immediate
 *    repeat of the words beside it (a false start): nothing is lost from
 *    view there. A phrase said twice far apart is still recovered;
 *  - a `commands_removed` entry that isn't a real command is moved to
 *    `unassigned` (reason "heard as a section name, but not one we know");
 *  - words placed in a section that were never said are listed in
 *    `inventedWords`.
 *
 * Word matching ignores order, case and punctuation, so it can't tell
 * which of two identical words was placed. That's fine for its purpose:
 * making sure every word is accounted for.
 */
export function recoverUnplacedText(
  transcript: string,
  split: SplitResult,
  /** Other text the Splitter used up, e.g. the spoken biopsy number and template dictation. */
  alsoPlaced: string[] = [],
  /** The lab's own heading words (labs.heading_words), also allowed as commands. */
  extraHeadings: string[] = []
): SplitGuardResult {
  const unassigned: UnassignedItem[] = [...(split.unassigned ?? [])];
  const commands: string[] = [];
  for (const c of split.commands_removed ?? []) {
    if (isAllowedCommand(c, extraHeadings)) commands.push(c);
    else unassigned.push({ text: c, reason: "heard as a section name, but not one we know" });
  }
  const existingItems = [...unassigned];

  // Count every word that was said.
  const said = new Map<string, number>();
  for (const w of words(transcript)) said.set(normWord(w), (said.get(normWord(w)) ?? 0) + 1);

  // Take away what the Splitter placed; anything not in `said` was invented.
  const inventedWords: Partial<Record<SectionKey, string[]>> = {};
  const take = (w: string): boolean => {
    const n = said.get(normWord(w)) ?? 0;
    if (n === 0) return false;
    said.set(normWord(w), n - 1);
    return true;
  };
  for (const [key, text] of Object.entries(split.sections ?? {}) as [SectionKey, string][]) {
    for (const w of words(text ?? "")) {
      if (!take(w)) (inventedWords[key] ??= []).push(w);
    }
  }
  for (const item of unassigned) for (const w of words(item.text)) take(w);
  for (const c of commands) for (const w of words(c)) take(w);
  for (const t of alsoPlaced) for (const w of words(t)) take(w);

  // What's left in `said` was dropped. Rebuild it in spoken order, keeping
  // the last occurrences of repeated words (the earlier ones were placed).
  const tokens = words(transcript);
  const missed = new Array<boolean>(tokens.length).fill(false);
  for (let i = tokens.length - 1; i >= 0; i--) {
    const k = normWord(tokens[i]);
    const n = said.get(k) ?? 0;
    if (n > 0) { missed[i] = true; said.set(k, n - 1); }
  }
  const norm = tokens.map(normWord);
  const same = (a: number, b: number, len: number) =>
    a >= 0 && b >= 0 && a + len <= norm.length && b + len <= norm.length && norm.slice(a, a + len).every((w, j) => w === norm[b + j]);
  let start = -1;
  const flush = (end: number) => {
    if (start < 0) return;
    const len = end - start;
    const seq = norm.slice(start, end);
    const alreadyShown = existingItems.some((item) => containsWords(item.text, seq));
    const falseStart = same(start - len, start, len) || same(end, start, len);
    if (!alreadyShown && !falseStart) {
      unassigned.push({ text: tokens.slice(start, end).join(" "), reason: "left out when splitting" });
    }
    start = -1;
  };
  tokens.forEach((_, i) => {
    if (missed[i]) {
      if (start < 0) start = i;
    } else flush(i);
  });
  flush(tokens.length);

  return { sections: split.sections ?? {}, unassigned, commands_removed: commands, inventedWords };
}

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

  const dictation =
    "macroscopy gall bladder measuring seven centimetres pause recording resume recording " +
    "microscopy no evidence of malignancy please call the clinician";
  console.log("SPLIT:", JSON.stringify(recoverUnplacedText(dictation, {
    sections: {
      macroscopy: "gall bladder measuring seven centimetres",
      microscopy: "no evidence of dysplasia",
    },
    unassigned: [],
    commands_removed: ["macroscopy", "pause recording", "resume recording", "microscopy", "please call"],
  }), null, 2));
}

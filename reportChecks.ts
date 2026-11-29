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

/** All numbers in a text, normalised (2.0 -> 2, 02 -> 2), sorted. */
function extractNumbers(text: string): string[] {
  const withDigits = spokenNumbersToDigits(text);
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
}

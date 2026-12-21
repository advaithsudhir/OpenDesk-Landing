/** Does a biopsy number match the lab's pattern? null when either is missing or the pattern is invalid. */
export function matchesPattern(biopsyNo: string | null, pattern: string | null): boolean | null {
  if (!biopsyNo || !pattern) return null;
  try {
    return new RegExp(pattern).test(biopsyNo);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Finding a biopsy number anywhere in a transcript                     */
/* ------------------------------------------------------------------ */

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, nought: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SLASH_WORDS = new Set(["slash", "stroke", "/"]);

/** Words that often come just before a biopsy number, including mishearings seen ("C number"). */
const BIOPSY_LEAD_WORDS = new Set(["biopsy", "number", "no", "num", "case", "c", "see", "sea"]);

const clean = (w: string) => w.toLowerCase().replace(/[^a-z0-9/]/g, "");

/**
 * True for leftover text that is only the words before a biopsy number,
 * e.g. "C number" (misheard "biopsy number"). It must contain "biopsy",
 * "number" or "num", so a lone "no" (a negative!) never counts.
 */
export function isBiopsyLeadOnly(text: string): boolean {
  const ws = text.split(/\s+/).map(clean).filter(Boolean);
  return (
    ws.length > 0 &&
    ws.every((w) => BIOPSY_LEAD_WORDS.has(w)) &&
    ws.some((w) => w === "biopsy" || w === "number" || w === "num")
  );
}

/**
 * Turns spoken words into a compact ID, reading numbers as they are said
 * in IDs: "twenty-seven sixteen" is 2716 (not 27 + 16 = 43).
 * ["b", "twenty", "seven", "sixteen", "slash", "twenty", "six"] -> "B2716/26"
 */
export function spokenToId(words: string[]): string {
  let out = "";
  for (let i = 0; i < words.length; i++) {
    const w = clean(words[i]);
    if (!w) continue;
    const next = clean(words[i + 1] ?? "");
    if (SLASH_WORDS.has(w)) out += "/";
    else if (w in TENS && next in UNITS && UNITS[next] > 0 && UNITS[next] < 10) {
      out += String(TENS[w] + UNITS[next]);
      i++;
    } else if (w in TENS) out += String(TENS[w]);
    else if (w in UNITS) out += String(UNITS[w]);
    else out += w;
  }
  return out.toUpperCase();
}

export type BiopsyGuess = {
  /** e.g. "B2716/26" */
  number: string;
  /** The words as heard, including lead words like "biopsy number", e.g. "C number b 2716 slash 26." */
  heard: string;
  /** Just the number words, e.g. "b 2716 slash 26." */
  core: string;
};

/**
 * Searches a transcript for words that, once spoken forms are converted,
 * match the lab's biopsy pattern (the whole candidate must match). Returns
 * the first match, or null. Only ever a suggestion: the doctor confirms it.
 */
export function findBiopsyNumber(transcript: string, pattern: string | null): BiopsyGuess | null {
  if (!pattern || !transcript.trim()) return null;
  let re: RegExp;
  try {
    re = new RegExp(`^(?:${pattern.replace(/^\^/, "").replace(/\$$/, "")})$`);
  } catch {
    return null;
  }

  const tokens = transcript.split(/\s+/).filter(Boolean);
  // Each token split on hyphens ("twenty-seven" -> "twenty", "seven").
  const parts = tokens.map((t) => t.split("-").filter(Boolean));

  for (let start = 0; start < tokens.length; start++) {
    if (!clean(tokens[start])) continue;
    for (let len = 1; len <= 10 && start + len <= tokens.length; len++) {
      const candidate = spokenToId(parts.slice(start, start + len).flat());
      if (!re.test(candidate)) continue;
      // Include lead words like "biopsy number" (or its mishearing) just before it.
      let from = start;
      while (from > 0 && start - from < 3 && BIOPSY_LEAD_WORDS.has(clean(tokens[from - 1]))) from--;
      return {
        number: candidate,
        heard: tokens.slice(from, start + len).join(" "),
        core: tokens.slice(start, start + len).join(" "),
      };
    }
  }
  return null;
}

/**
 * Formats a peripheral-smear sample number ("P Smear No.") like "PBF 361/26".
 * Accepts the spoken form ("PBF 361 slash 26") and both year lengths; the
 * lab's year setting (2 or 4 digits) decides how the year is written. A space
 * separates the letter prefix from the running number, as labs write it.
 */
export function formatSmearNumber(raw: string | null, yearDigits: 2 | 4 = 2): string | null {
  if (!raw || !raw.trim()) return null;
  const compact = spokenToId(raw.split(/\s+/)); // "PBF 361 slash 26" -> "PBF361/26"
  const m = compact.match(/^([A-Z]*)(\d+)\/(\d+)$/);
  if (!m) return compact.replace(/\s+/g, " ").trim().toUpperCase();
  const prefix = m[1];
  const main = m[2].replace(/^0+(?=\d)/, "");
  let year = m[3].replace(/^0+(?=\d)/, "");
  if (yearDigits === 2 && year.length > 2) year = year.slice(-2);
  else if (yearDigits === 4 && year.length === 2) year = `20${year}`;
  year = year.padStart(yearDigits, "0");
  return `${prefix ? `${prefix} ` : ""}${main}/${year}`;
}

/**
 * Removes the first occurrence of a sequence of words from a text,
 * ignoring case and punctuation. Returns null if the words aren't there.
 */
export function removeWordSequence(text: string, sequence: string): string | null {
  const seq = sequence.split(/\s+/).map(clean).filter(Boolean);
  if (!seq.length) return null;
  const tokens = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i + seq.length <= tokens.length; i++) {
    if (seq.every((w, j) => clean(tokens[i + j]) === w)) {
      return [...tokens.slice(0, i), ...tokens.slice(i + seq.length)]
        .join(" ")
        .replace(/^[\s.,;:]+/, "")
        .trim();
    }
  }
  return null;
}

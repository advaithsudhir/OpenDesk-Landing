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

/** Levenshtein edit distance between two short strings. */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  return d[m][n];
}

/** Is `heard` a subsequence of `canon` (letters in order, gaps allowed)? */
function isSubsequence(heard: string, canon: string): boolean {
  let i = 0;
  for (const c of canon) if (heard[i] === c) i++;
  return i === heard.length;
}

/**
 * A heard letter prefix is a "close variant" of the lab's configured one when
 * it is a short mishearing: a subsequence either way ("PB", "PF", "BF" for
 * "PBF"), or within one edit ("PBS" → "PBF"). "P B F" already compacts to
 * "PBF", and punctuation ("PBF-") is dropped before comparison.
 */
export function isClosePrefix(heard: string, canon: string): boolean {
  if (!heard || !canon) return false;
  if (heard === canon) return true;
  if (Math.abs(heard.length - canon.length) > 2) return false;
  if (isSubsequence(heard, canon) || isSubsequence(canon, heard)) return true;
  return editDistance(heard, canon) <= 1;
}

export type SmearNumber = { number: string | null; prefixNormalized: boolean };

/**
 * Formats a peripheral-smear sample number ("P Smear No.") like "PBF 361/26".
 * Accepts the spoken form ("PBF 361 slash 26") and both year lengths; the
 * lab's year setting (2 or 4 digits) decides how the year is written. A space
 * separates the letter prefix from the running number, as labs write it.
 *
 * When `prefix` is given (the lab's configured smear prefix) and the heard
 * prefix is a close mishearing of it (PB, PF, PBS, "P B F"...), it is
 * normalised to the configured prefix and `prefixNormalized` is set, so the
 * caller can show "Heard: …" and ask the doctor to confirm.
 */
export function formatSmearNumber(
  raw: string | null,
  opts: { yearDigits?: 2 | 4; prefix?: string } = {}
): SmearNumber {
  if (!raw || !raw.trim()) return { number: null, prefixNormalized: false };
  const yearDigits = opts.yearDigits === 4 ? 4 : 2;
  const canon = (opts.prefix ?? "").replace(/[^A-Za-z]/g, "").toUpperCase();
  const compact = spokenToId(raw.split(/\s+/)); // "PBF 361 slash 26" -> "PBF361/26"
  // Allow extra internal slashes: speech-to-text (and the Segmenter) sometimes
  // break the running number up like a date — "nine zero five slash twenty six"
  // heard as "PBF9/05/26". The LAST group is the year; everything before it is
  // the running number, rejoined. So "PBF9/05/26" and "PBF905/26" both give 905.
  const m = compact.match(/^([A-Z]*)([\d]+(?:\/[\d]+)+)$/);
  if (!m) return { number: compact.replace(/\s+/g, " ").trim().toUpperCase(), prefixNormalized: false };
  let prefix = m[1];
  let prefixNormalized = false;
  if (canon && prefix && prefix !== canon && isClosePrefix(prefix, canon)) {
    prefix = canon;
    prefixNormalized = true;
  }
  const groups = m[2].split("/").filter(Boolean);
  const main = groups.slice(0, -1).join("").replace(/^0+(?=\d)/, "");
  let year = groups[groups.length - 1].replace(/^0+(?=\d)/, "");
  if (yearDigits === 2 && year.length > 2) year = year.slice(-2);
  else if (yearDigits === 4 && year.length === 2) year = `20${year}`;
  year = year.padStart(yearDigits, "0");
  return { number: `${prefix ? `${prefix} ` : ""}${main}/${year}`, prefixNormalized };
}

/**
 * Formats a cytology number like "C26-582": a letter prefix, the two-digit
 * year, a hyphen, then the running number. Accepts the spoken / typed forms
 * "C 582" (the current year is filled in), "C 26 582", "C26-582" and
 * "C 26-582", and always writes "C26-582". A missing prefix, a close
 * mishearing of it, or a filled-in year sets `prefixNormalized` so the caller
 * can show "Heard: …" and ask the doctor to confirm.
 */
export function formatCytologyNumber(
  raw: string | null,
  opts: { prefix?: string; year?: number } = {}
): SmearNumber {
  if (!raw || !raw.trim()) return { number: null, prefixNormalized: false };
  const canon = ((opts.prefix ?? "C").replace(/[^A-Za-z]/g, "").toUpperCase()) || "C";
  const fullYear = opts.year ?? new Date().getFullYear();
  const yy = String(((fullYear % 100) + 100) % 100).padStart(2, "0");
  const compact = spokenToId(raw.split(/\s+/)); // "C 26 582" / "C26-582" -> "C26582"
  const m = compact.match(/^([A-Z]*)(\d+)$/);
  if (!m) return { number: compact.replace(/\s+/g, " ").trim().toUpperCase(), prefixNormalized: false };
  let prefix = m[1];
  let inferred = false;
  if (!prefix) {
    prefix = canon;
    inferred = true;
  } else if (prefix !== canon && isClosePrefix(prefix, canon)) {
    prefix = canon;
    inferred = true;
  }
  const digits = m[2];
  let year = yy;
  let main = digits;
  if (digits.length > 3) {
    // A two-digit year is present up front ("26582" -> year 26, number 582).
    year = digits.slice(0, 2);
    main = digits.slice(2);
  } else {
    inferred = true; // only the running number was given -> current year filled
  }
  main = main.replace(/^0+(?=\d)/, "");
  return { number: `${prefix}${year}-${main}`, prefixNormalized: inferred };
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

// Likely replacements for a word or phrase the doctor tapped, from the
// lab's glossary, the knowledge pack's vocabulary, and the lab's own past
// corrections. Pure; the data is gathered on the server and passed in.

export type CorrectionData = {
  /** Lab glossary + knowledge-pack words/phrases (lower-case, de-duplicated). */
  vocabulary: string[];
  /** Directed fixes the lab accepted before: wrong wording → what they chose. */
  pastCorrections: { from: string; to: string }[];
};

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

const clean = (s: string) => s.trim().toLowerCase();
const matchCase = (sample: string, word: string) => (/^[A-Z]/.test(sample) ? word.charAt(0).toUpperCase() + word.slice(1) : word);

/**
 * Up to `max` likely replacements for `selected`, best first: the lab's past
 * fixes for this wording, then close vocabulary words. The original word's
 * capitalisation is copied onto each suggestion; the selected text itself is
 * never suggested back.
 */
export function wordAlternatives(selected: string, data: CorrectionData, max = 6): string[] {
  const word = clean(selected);
  if (!word) return [];
  const scored = new Map<string, number>(); // lower-case candidate → score (lower is better)
  const consider = (candidate: string, score: number) => {
    const c = candidate.trim();
    if (!c || clean(c) === word) return;
    const prev = scored.get(clean(c));
    if (prev === undefined || score < prev) scored.set(clean(c), score);
  };

  // 1. The lab's own past fixes for (close to) this wording come first.
  for (const p of data.pastCorrections) {
    const from = clean(p.from);
    if (from === word) consider(p.to, 0);
    else if ((word.length >= 4 || from.length >= 4) && levenshtein(from, word) <= 1) consider(p.to, 1);
  }

  // 2. Vocabulary words that sound or look close to the tapped word.
  const limit = word.length <= 4 ? 1 : 2;
  for (const v of data.vocabulary) {
    const cand = clean(v);
    if (cand === word) continue;
    if (cand.includes(" ") !== word.includes(" ")) {
      // Single word vs phrase: only match when one clearly contains the other.
      if (cand.includes(word) || word.includes(cand)) consider(v, 3);
      continue;
    }
    const d = levenshtein(cand, word);
    if (d <= limit) consider(v, 2 + d / 10);
  }

  return [...scored.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], "en"))
    .slice(0, max)
    .map(([c]) => matchCase(selected, c));
}

// Auto-numbering for back-to-back ("rapid-fire") recording.
//
// Pathologists usually don't say the case number while dictating. With
// auto-numbering, the doctor sets a starting number once (or pastes a range or
// list); each recording in the run then takes the NEXT number in order. This
// file is pure logic only — no React, no network, no database — so it can be
// tested on its own and can never store a number or touch a case.
//
// Safety: nothing here ever decides a number is final. It only proposes the
// label to show ("Now recording: FN 906") and the number to pass to the rapid
// create endpoint, which still applies the usual duplicate handling (flag it,
// never overwrite) and marks the case "Auto-numbered – check" until the doctor
// confirms it. A number the doctor speaks in the dictation always wins over the
// auto number — that override happens in the create endpoint, not here.

export type NumberParts = {
  /** Everything before the running number, e.g. "FN ", "C26-", "A", "PBF ". */
  prefix: string;
  /** The running number itself, e.g. 905. */
  seq: number;
  /** How many digits the running number was written with (for zero-padding). */
  width: number;
  /** Everything after the running number, e.g. "/26" (the year) or "". */
  suffix: string;
};

/**
 * Splits a number into its running part and the rest, for every format the labs
 * use: "FN 905/26", "PBF 361/26", "A100/26" (year after a slash), "C26-582"
 * (year in the prefix, running number last) and a bare "906". Returns null when
 * there is no number to build on.
 *
 * Rule: if there is a "/<year>" tail, the running number is the digits right
 * before the slash; otherwise it is the LAST run of digits (so "C26-582" gives
 * 582, not 26).
 */
export function parseNumberParts(raw: string): NumberParts | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  // A "/<year>" tail: running number is the digits immediately before it.
  let m = s.match(/^(.*?)(\d+)(\s*\/\s*\d+\s*)$/);
  if (!m) m = s.match(/^(.*?)(\d+)(\D*)$/); // otherwise the last run of digits
  if (!m) return null;
  const digits = m[2];
  const seq = parseInt(digits, 10);
  if (!Number.isFinite(seq)) return null;
  return { prefix: m[1], seq, width: digits.length, suffix: m[3] };
}

/** Reassembles a number from its parts, zero-padding to the original width. */
export function formatNumberParts(p: NumberParts): string {
  const digits = String(p.seq).padStart(p.width, "0");
  return `${p.prefix}${digits}${p.suffix}`;
}

/** The number one after `raw`, keeping its prefix, width and year. null if none. */
export function nextNumber(raw: string): string | null {
  const p = parseNumberParts(raw);
  if (!p) return null;
  return formatNumberParts({ ...p, seq: p.seq + 1 });
}

/** Prefix compared ignoring spaces and case, so "FN " matches "fn". */
const normPrefix = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** At most this many numbers are expanded from a single range (a slip-guard). */
const MAX_RANGE = 200;

/**
 * Turns what the doctor typed or pasted into an ordered list of numbers:
 *   - a single number:  "FN 905/26"      -> ["FN 905/26"]
 *   - a range:          "FN 905–912"      -> FN 905 … FN 912 (inclusive)
 *                       "FN 905 to 912", "FN 905 - 912" also work
 *   - a list:           "905, 907, 910"   -> those three
 * A range or list endpoint that is bare digits inherits the prefix, width and
 * year of `template` (e.g. the lab's last number for this type), so
 * "905, 907, 910" with template "FN 198/26" becomes FN 905/26, FN 907/26,
 * FN 910/26. A prefixed endpoint with no year ("FN 905") also picks up the
 * template's year when the prefixes match. Returns [] when nothing parses.
 */
export function expandStartingNumbers(input: string, template?: string | null): string[] {
  const s = (input ?? "").trim();
  if (!s) return [];
  const tmpl = template ? parseNumberParts(template) : null;

  const fromToken = (token: string): NumberParts | null => {
    const t = token.trim();
    if (!t) return null;
    if (/^\d+$/.test(t)) {
      // Bare digits: take the prefix/width/year from the template.
      const seq = parseInt(t, 10);
      if (!Number.isFinite(seq)) return null;
      return tmpl
        ? { prefix: tmpl.prefix, seq, width: Math.max(tmpl.width, t.length), suffix: tmpl.suffix }
        : { prefix: "", seq, width: t.length, suffix: "" };
    }
    const p = parseNumberParts(t);
    if (!p) return null;
    // A prefixed endpoint with no year fills it in from a matching template.
    if (!p.suffix.trim() && tmpl?.suffix.trim() && normPrefix(p.prefix) === normPrefix(tmpl.prefix)) {
      return { ...p, suffix: tmpl.suffix };
    }
    return p;
  };

  // A range: two endpoints around an en/em dash, the word "to", or a spaced
  // hyphen. A bare hyphen with no spaces is left alone, so "C26-582" (one
  // number) is never mistaken for a range.
  let ends = s.split(/\s*(?:–|—|\bto\b)\s*/i);
  if (ends.length !== 2) ends = s.split(/\s+-\s+/);
  if (ends.length === 2) {
    const start = fromToken(ends[0]);
    const endTok = ends[1].trim();
    const endSeq = /^\d+$/.test(endTok) ? parseInt(endTok, 10) : parseNumberParts(endTok)?.seq ?? null;
    if (start && endSeq != null && endSeq >= start.seq && endSeq - start.seq < MAX_RANGE) {
      const out: string[] = [];
      for (let n = start.seq; n <= endSeq; n++) out.push(formatNumberParts({ ...start, seq: n }));
      return out;
    }
  }

  // A list: comma-separated numbers.
  if (s.includes(",")) {
    return s
      .split(",")
      .map(fromToken)
      .filter((p): p is NumberParts => p != null)
      .map(formatNumberParts);
  }

  // A single number.
  const one = fromToken(s);
  return one ? [formatNumberParts(one)] : [];
}

/**
 * Which number a recording should try to store, and whether it is an auto number
 * the doctor must still check. A number SPOKEN in the dictation always wins over
 * the auto number (and needs no check); the auto number is used only when none
 * was spoken; with neither, the case is created un-numbered.
 */
export function chooseNumber(
  heard: string | null | undefined,
  autoNo: string | null | undefined
): { number: string | null; autoNumbered: boolean } {
  const h = (heard ?? "").trim();
  const a = (autoNo ?? "").trim();
  if (h) return { number: h, autoNumbered: false };
  if (a) return { number: a, autoNumbered: true };
  return { number: null, autoNumbered: false };
}

/**
 * The auto number for the recording at 0-based position `index` in the run.
 * Within the expanded list it is that entry; past the end the sequence simply
 * keeps counting up from the last entry, so the run never runs out of numbers.
 * Returns null when there is no list (auto-numbering off) or nothing to count.
 */
export function numberAt(list: string[], index: number): string | null {
  if (!list.length || index < 0) return null;
  if (index < list.length) return list[index];
  let n: string | null = list[list.length - 1];
  for (let i = list.length - 1; i < index; i++) {
    n = nextNumber(n!);
    if (n == null) return null;
  }
  return n;
}

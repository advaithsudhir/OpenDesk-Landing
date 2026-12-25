// Learned preferences: edits a lab makes again and again, which a doctor can
// approve as automatic rules. SAFETY: a rule may only change spelling,
// formatting, wording style or placement. Anything touching a number
// (digits, spelled numbers or Roman numerals), a negation, a side/laterality,
// a critical word or a diagnosis is only ever offered as a suggestion, never
// applied automatically. Pure (used on the server and in the browser).

import { hasCriticalTerm } from "./criticalTerms";

export type PrefKind = "format" | "spelling" | "wording" | "placement";

export type LabPreference = {
  id?: string;
  from_text: string;
  to_text: string;
  kind: PrefKind;
  /** May be applied automatically (true) or only ever offered as a suggestion (false). */
  auto: boolean;
  occurrences?: number;
  status?: "suggested" | "approved" | "off" | "declined";
  /** A built-in common convention offered to every lab (not learned from this lab's edits). */
  starter?: boolean;
};

/**
 * Common histopathology conventions offered to every lab as suggestion-only
 * candidates. Each touches a number, so isSafePreference is false and they can
 * never be auto-applied — only offered as a one-tap suggestion once a doctor
 * approves them. Each `from_text` is context-qualified (e.g. "4 bits", never a
 * bare "4") so it only matches a count, not a measurement.
 */
export const STARTER_PREFERENCES: { from_text: string; to_text: string }[] = [
  // Small counts written as words ("4 bits" -> "Four bits").
  ...(["bit", "core", "fragment", "piece", "polyp", "nodule"]).flatMap((noun) =>
    (
      [
        ["2", "Two"],
        ["3", "Three"],
        ["4", "Four"],
        ["5", "Five"],
      ] as const
    ).map(([d, w]) => ({ from_text: `${d} ${noun}s`, to_text: `${w} ${noun}s` }))
  ),
  // Node / tumour levels as proper Roman numerals ("level 2" -> "Level II"),
  // and never lowercase "ll"/"lll" that speech-to-text produces for II/III.
  { from_text: "level 2", to_text: "Level II" },
  { from_text: "level 3", to_text: "Level III" },
  { from_text: "level 4", to_text: "Level IV" },
  { from_text: "level ll", to_text: "Level II" },
  { from_text: "level lll", to_text: "Level III" },
];

const NUMBER_WORDS = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half|point)\b/i;
const ROMAN = /\b[ivxl]{1,5}\)?\b/i; // node levels etc. (count as numbers)
const NEGATION = /\b(no|not|without|nil|absent|negative|none|neither|nor|free of)\b/i;
const LATERALITY = /\b(left|right|bilateral|unilateral|lt|rt)\b/i;
const DIAGNOSIS = /\b(\w*oma|malignan\w*|dysplas\w*|metastat\w*|invasi\w*)\b/i;

const hasNumber = (s: string) => /\d/.test(s) || NUMBER_WORDS.test(s) || ROMAN.test(s);

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);

/** A word with any regular plural ending removed ("cysts"→"cyst", "boxes"→"box", "lobules"→"lobule"). */
const singular = (w: string) => w.replace(/ies$/, "y").replace(/(s|x|z|ch|sh)es$/, "$1").replace(/s$/, "");

/**
 * True when from→to differs only by making a word singular or plural
 * ("cyst"→"cysts", "lobules"→"lobule"). Singular vs plural is a count — one
 * finding or many — so it's never a safe, meaning-preserving edit.
 */
export function isPluralChange(fromText: string, toText: string): boolean {
  const a = words(fromText);
  const b = words(toText);
  if (!a.length || a.length !== b.length) return false;
  let changed = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (singular(a[i]) !== singular(b[i])) return false; // a non-plural difference
    changed++;
  }
  return changed > 0;
}

/** May this edit ever be applied automatically? (Only safe, meaning-preserving edits.) */
export function isSafePreference(fromText: string, toText: string): boolean {
  const both = `${fromText} ${toText}`;
  if (hasNumber(both) || NEGATION.test(both) || LATERALITY.test(both)) return false;
  if (hasCriticalTerm(both) || DIAGNOSIS.test(both)) return false;
  // Singular vs plural of a finding ("cyst" ↔ "cysts") is a count change: flag only, never automatic.
  if (isPluralChange(fromText, toText)) return false;
  return true;
}

/** What kind of edit this is (for the label the doctor sees). */
export function classifyPreference(fromText: string, toText: string): PrefKind {
  if (fromText.trim() !== toText.trim() && words(fromText).join(" ") === words(toText).join(" ")) return "format";
  const a = words(fromText).join("");
  const b = words(toText).join("");
  if (a && b && a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a) || levenshtein(a, b) <= 2)) return "spelling";
  return "wording";
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Candidate preferences the lab hasn't decided on, from edits its doctors
 * made at least `minCount` times (see aggregateEditRules). Each carries its
 * kind and whether it could ever be applied automatically; edits the lab
 * has already approved, turned off or declined are left out.
 */
export function candidatePreferences(
  rules: { from: string; to: string; count: number }[],
  decided: { from_text: string; to_text: string }[] = []
): LabPreference[] {
  const seen = new Set(decided.map((d) => `${d.from_text.toLowerCase()}→${d.to_text.toLowerCase()}`));
  const out: LabPreference[] = [];
  for (const r of rules) {
    const from = r.from.trim();
    const to = r.to.trim();
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) continue;
    if (seen.has(`${from.toLowerCase()}→${to.toLowerCase()}`)) continue;
    out.push({
      from_text: from,
      to_text: to,
      kind: classifyPreference(from, to),
      auto: isSafePreference(from, to),
      occurrences: r.count,
      status: "suggested",
    });
  }
  return out;
}

/**
 * The built-in starter conventions as candidates the lab hasn't decided on
 * yet, deduped against what it has already approved/turned off/declined and
 * against `alsoDecided` (e.g. candidates already learned from its own edits).
 * All are suggestion-only; `occurrences` is left out because they aren't
 * counted from this lab's history.
 */
export function starterCandidates(
  decided: { from_text: string; to_text: string }[] = [],
  alsoDecided: { from_text: string; to_text: string }[] = []
): LabPreference[] {
  return candidatePreferences(
    STARTER_PREFERENCES.map((p) => ({ from: p.from_text, to: p.to_text, count: 0 })),
    [...decided, ...alsoDecided]
  ).map(({ occurrences: _ignored, ...c }) => ({ ...c, starter: true }));
}

export type AppliedPreference = { from: string; to: string };

export type PreferenceMatch = { start: number; end: number; current_text: string; suggested_text: string; reason: string };

/**
 * Where a lab's suggestion-only preferences (approved but not safe to apply
 * automatically) match the text from `from` on. Each becomes a suggestion
 * the doctor confirms, never an automatic change. Auto rules are left to
 * applyLabPreferences.
 */
export function suggestPreferences(text: string, preferences: LabPreference[], from = 0): PreferenceMatch[] {
  const out: PreferenceMatch[] = [];
  for (const p of preferences) {
    if (p.auto || !p.from_text.trim() || isSafePreference(p.from_text, p.to_text)) continue;
    const boundary = /^[a-z0-9]/i.test(p.from_text) ? "\\b" : "";
    const tail = /[a-z0-9]$/i.test(p.from_text) ? "\\b" : "";
    const re = new RegExp(`${boundary}${escapeRe(p.from_text)}${tail}`, "gi");
    for (const m of text.slice(from).matchAll(re)) {
      const start = from + m.index!;
      const end = start + m[0].length;
      if (out.some((o) => start < o.end && end > o.start)) continue;
      out.push({ start, end, current_text: m[0], suggested_text: p.to_text, reason: "Your lab usually writes it this way." });
    }
  }
  return out;
}

/**
 * FLAG, NEVER FIX. The lab's own repeated corrections (edits its doctors made
 * ≥ 2× — see aggregateEditRules), surfaced as "check this wording" notes when
 * the old form reappears in a draft, BEFORE anyone has formally approved them
 * as a rule. It never changes the text: the matched phrase is offered with the
 * wording the lab usually prefers, and the doctor decides. High precision by
 * design — only this lab's own, repeated edits fire it.
 *
 * Left out: pure reorderings (not a mishearing); edits the lab has already
 * decided on (`decided`, e.g. its approved preferences — those flow through
 * suggestPreferences); and, unless this is a diagnosis/impression line
 * (`extraCare`), edits whose old form is too short to be distinctive (avoids
 * noise). Diagnosis and impression lines get the extra look the spec asks for.
 */
export function learnedWordingFlags(
  rules: { from: string; to: string; count: number }[],
  text: string,
  from = 0,
  opts: { decided?: { from_text: string; to_text: string }[]; extraCare?: boolean } = {}
): PreferenceMatch[] {
  const decided = new Set((opts.decided ?? []).map((d) => `${d.from_text.toLowerCase()}→${d.to_text.toLowerCase()}`));
  const out: PreferenceMatch[] = [];
  for (const r of rules) {
    const fromText = r.from.trim();
    const toText = r.to.trim();
    if (!fromText || !toText || fromText.toLowerCase() === toText.toLowerCase()) continue;
    if (decided.has(`${fromText.toLowerCase()}→${toText.toLowerCase()}`)) continue;
    if (classifyPreference(fromText, toText) === "format") continue;
    const distinctive = fromText.split(/\s+/).filter(Boolean).length > 1 || /[a-z]{4,}/i.test(fromText);
    if (!distinctive && !opts.extraCare) continue;
    const boundary = /^[a-z0-9]/i.test(fromText) ? "\\b" : "";
    const tail = /[a-z0-9]$/i.test(fromText) ? "\\b" : "";
    const re = new RegExp(`${boundary}${escapeRe(fromText)}${tail}`, "gi");
    for (const m of text.slice(from).matchAll(re)) {
      const start = from + m.index!;
      const end = start + m[0].length;
      if (out.some((o) => start < o.end && end > o.start)) continue;
      out.push({
        start,
        end,
        current_text: m[0],
        suggested_text: toText,
        reason: `Check this wording — your lab has changed “${fromText}” to “${toText}” before.`,
      });
    }
  }
  return out;
}

/**
 * Applies a lab's approved, auto-applicable preferences to one section's
 * text (each whole-phrase occurrence), returning the new text and what was
 * changed. Case-insensitive match; the replacement is written as approved.
 */
export function applyLabPreferences(text: string, preferences: LabPreference[]): { text: string; applied: AppliedPreference[] } {
  let out = text;
  const applied: AppliedPreference[] = [];
  for (const p of preferences) {
    if (!p.auto || !p.from_text.trim()) continue;
    // Not safe to auto-apply, whatever the stored flag says: never touch it.
    if (!isSafePreference(p.from_text, p.to_text)) continue;
    const boundary = /^[a-z0-9]/i.test(p.from_text) ? "\\b" : "";
    const re = new RegExp(`${boundary}${escapeRe(p.from_text)}${/[a-z0-9]$/i.test(p.from_text) ? "\\b" : ""}`, "gi");
    if (re.test(out)) {
      out = out.replace(re, p.to_text);
      applied.push({ from: p.from_text, to: p.to_text });
    }
  }
  return { text: out, applied };
}

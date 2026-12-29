// Learning from a lab's own approved cases, inside the app only:
//  - de-identified copies of approved reports become style examples;
//  - what doctors changed between the AI's draft and the approved text
//    becomes "this lab's usual edits".
// Pure functions: easy to test, no database.

import { sectionKeys, sectionLabel, type ReportType } from "../../config/report-types";
import type { Mishearing } from "../../config/report-types/types";
import type { Template } from "./types";

export type LabExample = {
  case_id: string;
  specimen_type: string | null;
  site: string | null;
  /** De-identified approved text per section key. */
  sections: Record<string, string>;
  created_at: string;
};

export type EditPair = { from: string; to: string };
export type EditRule = EditPair & { count: number };

/** How many approved examples before templates stop standing in for them. */
export const ENOUGH_EXAMPLES = 3;

/**
 * Removes the case's biopsy number from report text, in any spacing
 * ("B999/26", "B 999 / 26"). Reports hold no patient details, so with the
 * number gone the copy can't be linked back to a patient.
 */
export function deidentify(text: string, biopsyNo: string | null | undefined): string {
  const compact = (biopsyNo ?? "").replace(/\s+/g, "");
  if (!compact) return text;
  const pattern = compact
    .split("")
    .map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join("\\s*");
  return text
    // The number, a "biopsy number" before it, and a full stop or colon right after it.
    .replace(new RegExp(`(?:biopsy\\s+(?:number|no\\.?)\\s*:?\\s*)?${pattern}(?:\\s*[.:;,](?=\\s|$))?`, "gi"), "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9.×/-]/g, "");

/**
 * What changed between the AI's draft and the approved text, as short
 * "from → to" pairs (word-level, ignoring case and punctuation-only changes).
 */
export function diffEdits(draft: string, final: string, maxWords = 8): EditPair[] {
  const a = words(draft);
  const b = words(final);
  const A = a.map(norm);
  const B = b.map(norm);
  // Longest common subsequence table.
  const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const pairs: EditPair[] = [];
  let i = 0;
  let j = 0;
  let from: string[] = [];
  let to: string[] = [];
  const flush = () => {
    const f = from.join(" ").replace(/[.,;:]+$/, "");
    const t = to.join(" ").replace(/[.,;:]+$/, "");
    if ((f || t) && norm(f) !== norm(t) && from.length <= maxWords && to.length <= maxWords) pairs.push({ from: f, to: t });
    from = [];
    to = [];
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && A[i] === B[j]) {
      flush();
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || L[i][j + 1] >= L[i + 1][j])) to.push(b[j++]);
    else from.push(a[i++]);
  }
  flush();
  return pairs;
}

/** Edits made at least `minCount` times across approved cases, most frequent first. */
export function aggregateEditRules(edits: EditPair[], minCount = 2, max = 15): EditRule[] {
  const counts = new Map<string, EditRule>();
  for (const e of edits) {
    if (!e.from && !e.to) continue;
    const key = `${e.from.toLowerCase()}→${e.to.toLowerCase()}`;
    const r = counts.get(key) ?? { from: e.from, to: e.to, count: 0 };
    r.count++;
    counts.set(key, r);
  }
  return [...counts.values()]
    .filter((r) => r.count >= minCount)
    .sort((x, y) => y.count - x.count || x.from.localeCompare(y.from, "en"))
    .slice(0, max);
}

/**
 * Clinical terms a lab's doctors have typed in when correcting drafts — the
 * "to" side of its repeated edits (see aggregateEditRules, already filtered to
 * edits seen ≥ 2×). Speech-to-text listens for these so it hears them right
 * next time ("rete ridges", "non-keratinised", "odontogenic"). Most-corrected
 * first. Only short, word-like phrases (1–3 words, a real 4+-letter word in
 * them, not starting with a digit) — never numbers, negations or long spans.
 */
export function correctedTerms(rules: EditRule[], max = 20): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rules) {
    const to = r.to.trim();
    if (!to) continue;
    const ws = to.split(/\s+/).filter(Boolean);
    if (ws.length < 1 || ws.length > 3) continue;
    if (!/[a-z]{4,}/i.test(to) || /^\d/.test(to)) continue;
    const key = to.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(to);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The n approved examples most like this case: same specimen type and site
 * first, then same specimen type, then same site, then the newest. One per
 * case (the latest approval).
 */
export function pickExamples(
  examples: LabExample[],
  target: { specimen_type: string | null; site: string | null },
  n = 3
): LabExample[] {
  const latest = new Map<string, LabExample>();
  for (const e of examples) {
    const prev = latest.get(e.case_id);
    if (!prev || prev.created_at < e.created_at) latest.set(e.case_id, e);
  }
  const score = (e: LabExample) =>
    (target.specimen_type && e.specimen_type === target.specimen_type ? 2 : 0) + (target.site && e.site === target.site ? 1 : 0);
  return [...latest.values()]
    .sort((x, y) => score(y) - score(x) || (x.created_at < y.created_at ? 1 : -1) || x.case_id.localeCompare(y.case_id))
    .slice(0, n);
}

/**
 * The style-examples prompt block (cached as its own block). Approved
 * examples first; while there are fewer than ENOUGH_EXAMPLES, the lab's
 * templates stand in.
 */
export function formatExamples(rt: ReportType, examples: LabExample[], templates: Template[]): string {
  if (!examples.length && !templates.length) return "";
  const lines = [
    "STYLE EXAMPLES (approved reports from this lab, de-identified). Use them ONLY for wording, spelling, layout and which section things go in. Never copy a finding, number or word from them into this report.",
  ];
  examples.forEach((e, n) => {
    lines.push(`=== Example ${n + 1}${e.specimen_type || e.site ? ` (${[e.specimen_type, e.site].filter(Boolean).join(", ")})` : ""} ===`);
    for (const key of sectionKeys(rt)) if (e.sections[key]?.trim()) lines.push(`${sectionLabel(rt, key)}: ${e.sections[key].trim()}`);
  });
  if (examples.length < ENOUGH_EXAMPLES && templates.length) {
    lines.push("=== The lab's templates (style, until there are enough approved reports) ===");
    for (const t of [...templates].sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      lines.push(`${sectionLabel(rt, t.section_key)} — ${t.name}: ${t.body}`);
    }
  }
  return lines.join("\n");
}

const STOP = new Set([
  "measuring", "measures", "section", "sections", "within", "showing", "received", "submitted", "entire", "tissue",
  "multiple", "single", "largest", "between", "without", "evidence", "approximately", "surface", "appears", "together",
]);

/** Distinctive words from some texts (e.g. a case's earlier sections), for speech-to-text keyterms. */
export function textKeyterms(texts: (string | null | undefined)[], max = 24): string[] {
  const counts = new Map<string, number>();
  for (const t of texts) {
    for (const w of (t ?? "").toLowerCase().match(/[a-z][a-z-]{4,}/g) ?? []) {
      if (STOP.has(w)) continue;
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en")).slice(0, max).map(([w]) => w);
}

/** Distinctive words from approved examples and templates, for speech-to-text keyterms (most frequent first). */
export function exampleWords(examples: LabExample[], templates: Template[], max = 30): string[] {
  const counts = new Map<string, number>();
  const texts = [...examples.flatMap((e) => Object.values(e.sections)), ...templates.map((t) => t.body)];
  for (const t of texts) {
    for (const w of t.toLowerCase().match(/[a-z][a-z-]{5,}/g) ?? []) {
      if (STOP.has(w)) continue;
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"))
    .slice(0, max)
    .map(([w]) => w);
}

export type MishearingMatch = { start: number; end: number; current_text: string; suggested_text: string; reason: string };

/**
 * Known sound-alike mistakes ("foam area" → "firm area") found in text from
 * `from` on. Each becomes a suggestion, never an automatic change. Matches
 * that overlap an earlier one are skipped.
 */
export function findMishearings(rules: Mishearing[], text: string, from = 0): MishearingMatch[] {
  const out: MishearingMatch[] = [];
  for (const rule of rules) {
    for (const m of text.slice(from).matchAll(new RegExp(rule.pattern, "gi"))) {
      const start = from + m.index!;
      const end = start + m[0].length;
      if (out.some((o) => start < o.end && end > o.start)) continue;
      let suggested = m[0].replace(new RegExp(rule.pattern, "i"), rule.suggestion);
      if (/^[A-Z]/.test(m[0])) suggested = suggested[0].toUpperCase() + suggested.slice(1);
      if (suggested === m[0]) continue;
      out.push({ start, end, current_text: m[0], suggested_text: suggested, reason: rule.reason });
    }
  }
  return out;
}

export type InvertedFindingMatch = { start: number; end: number; current_text: string; suggested_text: string; reason: string };

/** A lone negative starts with one of these. Longer phrases are listed first. */
const NEG_START = /^(no evidence of|negative for|free of|without|absent|not|no)\b/i;

/**
 * A short negative finding dictated on its own ("No polyps."). Speech-to-text
 * sometimes turns a finding into its opposite or drops a word, so a lone
 * negative is worth a second look. Fires only when the whole new text (from
 * `from`) is a single short negative sentence — not a negative inside a longer
 * description. A known case (e.g. polyps → pseudopolyps) is offered as a
 * concrete alternative; any other lone negative is flagged confirm-only. Never
 * changes the text automatically.
 */
export function invertedFindingSuggestions(
  rules: { trigger: string; suggestion: string; reason: string }[],
  text: string,
  from = 0,
  /** Standard negatives that are known-good and never worth a generic flag (regex sources). */
  knownGood: string[] = []
): InvertedFindingMatch[] {
  const tail = text.slice(from);
  const trimmed = tail.trim();
  if (!trimmed) return [];
  // One sentence only (a single trailing full stop is fine).
  const sentences = trimmed.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length !== 1) return [];
  const sentence = sentences[0];
  const body = sentence.replace(/[.!?]+$/, "").trim();
  const wordCount = body.split(/\s+/).filter(Boolean).length;
  if (!NEG_START.test(body) || wordCount < 1 || wordCount > 5) return [];
  const at = tail.indexOf(sentence);
  if (at < 0) return [];
  const start = from + at;
  const end = start + sentence.length;
  const hasStop = /[.!?]$/.test(sentence);
  for (const rule of rules) {
    if (new RegExp(rule.trigger, "i").test(body)) {
      const suggested = hasStop ? `${rule.suggestion}.` : rule.suggestion;
      if (suggested === sentence) continue;
      return [{ start, end, current_text: sentence, suggested_text: suggested, reason: rule.reason }];
    }
  }
  // A standard, expected negative ("No atypia.", "No evidence of malignancy.")
  // is known-good — don't flag it, or every normal report would light up.
  if (knownGood.some((p) => new RegExp(p, "i").test(sentence))) return [];
  return [
    {
      start,
      end,
      current_text: sentence,
      suggested_text: sentence,
      reason:
        "Speech-to-text can turn a finding into its opposite or drop a word. This whole recording is one short negative — please confirm it's right, or re-record.",
    },
  ];
}

/** A lab_examples / lab_edits row, with its case's test / archived flags when the database has them. */
type LearningCase = { is_test?: boolean; archived?: boolean };
export type LearningRow = { lab_id?: string; cases?: LearningCase | LearningCase[] | null; [k: string]: unknown };

/** Keeps only this lab's rows from real cases (not test, not archived). */
export function onlyThisLabsRealCases(rows: LearningRow[], labId: string): LearningRow[] {
  return rows.filter((r) => {
    if (r.lab_id !== labId) return false;
    const c = Array.isArray(r.cases) ? r.cases[0] : r.cases;
    return !c?.is_test && !c?.archived;
  });
}

export type EditSummaryRow = { section_key: string; changes?: EditPair[] | null; created_at: string };

/**
 * A lab's own edit activity over a window, as INTERNAL STATS only — which
 * sections its doctors change most, and the corrections they make again and
 * again. Works on lab_edits rows (de-identified "from → to" word swaps, never
 * full report text). Pure: give it the rows and a `since` date (e.g. the last
 * seven days). Report wording stays private; this only counts.
 */
export function editSummary(
  rows: EditSummaryRow[],
  opts: { since?: Date } = {}
): { sections: { section_key: string; edits: number }[]; topCorrections: EditRule[]; sectionsEdited: number; totalEdits: number } {
  const since = opts.since ? opts.since.getTime() : null;
  const bySection = new Map<string, number>();
  const pairs: EditPair[] = [];
  let sectionsEdited = 0;
  for (const r of rows) {
    if (since !== null && new Date(r.created_at).getTime() < since) continue;
    const changes = (r.changes ?? []).filter((c) => c && (c.from || c.to));
    if (!changes.length) continue;
    bySection.set(r.section_key, (bySection.get(r.section_key) ?? 0) + changes.length);
    sectionsEdited++;
    pairs.push(...changes);
  }
  const sections = [...bySection]
    .map(([section_key, edits]) => ({ section_key, edits }))
    .sort((a, b) => b.edits - a.edits || a.section_key.localeCompare(b.section_key, "en"));
  return { sections, topCorrections: aggregateEditRules(pairs, 2, 15), sectionsEdited, totalEdits: pairs.length };
}

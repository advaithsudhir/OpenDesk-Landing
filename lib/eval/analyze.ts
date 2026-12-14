// Quality review of approved cases: the AI's draft vs the doctor's final
// text, per section, with every edit classified and traced to a stage.
// Pure functions over a de-identified export (scripts/eval-export.mjs).

export type HistoryEntry = {
  seq: number;
  source: string; // dictation | manual_edit | suggestion | move | undo | restore
  raw_transcript: string | null;
  text_before: string | null;
  text_after: string | null;
  suggestions_before: { kind?: string; current_text?: string; suggested_text?: string }[] | null;
  undone: boolean;
};
export type ExportSection = {
  section_key: string;
  text: string;
  raw_transcript: string | null;
  check_issues: { source?: string; type?: string }[] | null;
  suggestions: { kind?: string }[] | null;
  history: HistoryEntry[];
};
export type ExportCase = {
  id: string;
  approved: boolean;
  sections: ExportSection[];
  unplaced: { text: string; resolution: string | null; moved_to: string | null; likely_section: string | null }[];
};
export type ExportFeedback = { kind: string; heard_text: string; suggested_text: string; final_text: string | null; accepted: boolean };
export type LabExport = { lab: string; cases: ExportCase[]; feedback: ExportFeedback[] };

export type Category =
  | "mishearing"
  | "wrong section"
  | "missing text"
  | "extra/invented text"
  | "number/unit change"
  | "negation/laterality change"
  | "punctuation/format"
  | "template wording"
  | "doctor added"
  | "wording/style"
  | "other";
export type Stage = "speech-to-text" | "Segmenter" | "Cleaner" | "doctor (style)" | "unclear";

export type Edit = {
  caseId: string;
  section: string;
  category: Category;
  stage: Stage;
  serious: boolean;
  from: string;
  to: string;
  note?: string;
};

/* ---------- Words ---------- */

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NEGATION = /\b(no|not|nil|without|absent|negative|none|neither|nor|free of)\b/gi;
const LATERALITY = /\b(left|right|bilateral|unilateral|lt|rt)\b/gi;
const UNITS = /^(cm|mm|g|gm|gms|grams?|ml|cms|mms|×|x)$/i;

/** Word tokens (hyphens split, punctuation kept on the raw token). */
export const tokens = (s: string) => s.split(/[\s\-–—]+/).filter(Boolean);
/** Comparison form of a token: lower case, letters and digits only. */
export const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9.×]/g, "").replace(/\.$/, "");
const words = (s: string) => tokens(s).map(norm).filter(Boolean);

function numbersIn(s: string): number[] {
  const out: number[] = [];
  for (const w of words(s)) {
    if (/^\d+(\.\d+)?$/.test(w)) out.push(Number(w));
    else if (w in NUMBER_WORDS) out.push(NUMBER_WORDS[w]);
  }
  return out;
}
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const lateralities = (s: string) => (s.match(LATERALITY) ?? []).map((w) => w.toLowerCase().replace(/^lt$/, "left").replace(/^rt$/, "right")).sort().join(",");

/** Share of `part`'s words that also occur in `whole`. */
function coverage(part: string, whole: Set<string>): number {
  const w = words(part);
  if (!w.length) return 1;
  return w.filter((x) => whole.has(x)).length / w.length;
}

/** Edit distance between two strings (letters). */
function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Roughly sounds alike (for mishearings): close spelling, or the same consonant skeleton. */
export function soundsAlike(a: string, b: string): boolean {
  const x = words(a).join("");
  const y = words(b).join("");
  if (!x || !y) return false;
  if (levenshtein(x, y) / Math.max(x.length, y.length) <= 0.5) return true;
  const skeleton = (s: string) => s.replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
  return skeleton(x).length > 1 && skeleton(x) === skeleton(y);
}

/* ---------- Diff ---------- */

export type Hunk = { from: string; to: string };

/** Word-level changes between two texts (ignoring case and punctuation). */
export function diffWords(a: string, b: string): Hunk[] {
  const A = tokens(a);
  const B = tokens(b);
  const NA = A.map(norm);
  const NB = B.map(norm);
  const L = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--)
    for (let j = B.length - 1; j >= 0; j--) L[i][j] = NA[i] === NB[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  let from: string[] = [];
  let to: string[] = [];
  const flush = () => {
    if (from.length || to.length) out.push({ from: from.join(" "), to: to.join(" ") });
    from = [];
    to = [];
  };
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && NA[i] === NB[j]) {
      flush();
      i++;
      j++;
    } else if (j < B.length && (i >= A.length || L[i][j + 1] >= L[i + 1][j])) to.push(B[j++]);
    else from.push(A[i++]);
  }
  flush();
  return out.filter((h) => words(h.from).join(" ") !== words(h.to).join(" "));
}

/** Words changed between two texts (deleted + inserted). */
export const wordsChanged = (a: string, b: string) => diffWords(a, b).reduce((n, h) => n + words(h.from).length + words(h.to).length, 0);

/** Only punctuation, capitals or spacing differ. */
export const formatOnly = (a: string, b: string) => a.trim() !== b.trim() && words(a).join(" ") === words(b).join(" ");

/* ---------- Per section ---------- */

export type SectionResult = {
  caseId: string;
  section: string;
  status: "typed" | "unchanged" | "format only" | "edited";
  draft: string;
  final: string;
  heard: string;
  wordsChanged: number;
};

/** The AI's draft for a section: the text right after its last (not undone) dictation. */
export function draftOf(s: ExportSection): { draft: string; heard: string; dictated: boolean } {
  const dictations = s.history.filter((h) => h.source === "dictation" && !h.undone);
  if (!dictations.length) return { draft: "", heard: "", dictated: false };
  const last = dictations[dictations.length - 1];
  return {
    draft: last.text_after ?? "",
    heard: dictations.map((d) => d.raw_transcript ?? "").filter(Boolean).join(" "),
    dictated: true,
  };
}

function classifyHunk(h: Hunk, ctx: { caseId: string; section: string; heard: Set<string>; draft: string }): Edit {
  const base = { caseId: ctx.caseId, section: ctx.section, from: h.from, to: h.to };
  const fromSaid = coverage(h.from, ctx.heard);
  const toSaid = coverage(h.to, ctx.heard);
  // Who caused it:
  //  - the AI wrote words that weren't heard, or left out words that were → the Cleaner;
  //  - the AI's words were what was heard and the doctor's weren't → speech-to-text heard it that way
  //    (or the doctor misspoke);
  //  - otherwise unclear.
  const aiChanged = (!!h.from && fromSaid < 0.5) || (!h.from && !!h.to && toSaid >= 0.5);
  const stageOf = (): Stage => (aiChanged ? "Cleaner" : h.from && fromSaid >= 0.5 && toSaid < 0.5 ? "speech-to-text" : "unclear");

  if (count(h.from, NEGATION) !== count(h.to, NEGATION) || lateralities(h.from) !== lateralities(h.to)) {
    return { ...base, category: "negation/laterality change", serious: true, stage: stageOf() };
  }
  const nf = numbersIn(h.from);
  const nt = numbersIn(h.to);
  // Digits written as Roman numerals (node levels: "2 and 3" -> "II and III",
  // sometimes typed with the letter l) is a formatting choice, not a value change.
  const romanish = (s: string) => /^[ivxl]{1,4}\)?$/i.test(s);
  if ((nf.length && !nt.length && words(h.to).some(romanish)) || (nt.length && !nf.length && words(h.from).some(romanish))) {
    return { ...base, category: "punctuation/format", serious: false, stage: "doctor (style)", note: "numbers written as Roman numerals" };
  }
  // Only a measurement (a digit, or a value next to a unit) counts as a
  // number change. Spelled-out counts in prose ("one block", "single") don't.
  const measureLike = (s: string) => /\d/.test(s) || words(s).some((w) => UNITS.test(w));
  if (measureLike(h.from) || measureLike(h.to)) {
    const df = (h.from.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const dt = (h.to.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const sameValues = df.length === dt.length && df.every((v, i) => Math.abs(v - dt[i]) < 1e-9);
    if (sameValues) return { ...base, category: "punctuation/format", serious: false, stage: "doctor (style)", note: "number or unit written differently" };
    return { ...base, category: "number/unit change", serious: true, stage: stageOf() };
  }
  if (/\[|\]/.test(h.from) || /\[[^\]]+\]/.test(ctx.draft)) {
    return { ...base, category: "template wording", serious: false, stage: "doctor (style)" };
  }
  // A large rewrite (the doctor retyped a whole phrase) is wording/style,
  // not a number change just because a digit happened to move inside it.
  if (words(h.from).length > 6 && words(h.to).length > 6) {
    return { ...base, category: "wording/style", serious: false, stage: "doctor (style)", note: "retyped phrase" };
  }
  if (!h.from) {
    // The doctor added words: were they dictated (and lost), or new?
    if (toSaid >= 0.6) return { ...base, category: "missing text", serious: words(h.to).length >= 3, stage: "Cleaner" };
    return { ...base, category: "doctor added", serious: false, stage: "doctor (style)" };
  }
  if (!h.to) {
    // The doctor removed words: did the AI make them up?
    if (fromSaid < 0.4 && words(h.from).length >= 2) return { ...base, category: "extra/invented text", serious: true, stage: "Cleaner" };
    return { ...base, category: "wording/style", serious: false, stage: "doctor (style)", note: "removed dictated words" };
  }
  if (words(h.from).length <= 4 && words(h.to).length <= 4 && soundsAlike(h.from, h.to)) {
    if (fromSaid >= 0.5) return { ...base, category: "mishearing", serious: false, stage: "speech-to-text" };
    return { ...base, category: "wording/style", serious: false, stage: "Cleaner", note: "AI spelling or word choice" };
  }
  if (aiChanged && toSaid >= 0.6) return { ...base, category: "extra/invented text", serious: true, stage: "Cleaner", note: "AI replaced what was said" };
  return { ...base, category: "wording/style", serious: false, stage: "doctor (style)" };
}

/** Classifies a case: per-section results and every edit. Text moved between sections is "wrong section". */
export function analyseCase(c: ExportCase): { sections: SectionResult[]; edits: Edit[] } {
  const sections: SectionResult[] = [];
  const pending: { section: string; hunk: Hunk; heard: Set<string>; draft: string }[] = [];
  for (const s of c.sections) {
    const { draft, heard, dictated } = draftOf(s);
    const final = s.text ?? "";
    // An empty section the doctor never touched is not "typed by hand".
    if (!dictated && !final.trim() && !s.history.length) continue;
    if (!dictated) {
      sections.push({ caseId: c.id, section: s.section_key, status: "typed", draft, final, heard, wordsChanged: 0 });
      continue;
    }
    const status = draft.trim() === final.trim() ? "unchanged" : formatOnly(draft, final) ? "format only" : "edited";
    sections.push({ caseId: c.id, section: s.section_key, status, draft, final, heard, wordsChanged: wordsChanged(draft, final) });
    const heardSet = new Set(words(heard));
    for (const hunk of diffWords(draft, final)) pending.push({ section: s.section_key, hunk, heard: heardSet, draft });
  }

  const edits: Edit[] = [];
  const used = new Set<number>();
  // Moved between sections: removed here, added (about the same words) there.
  pending.forEach((p, i) => {
    if (used.has(i) || p.hunk.to || words(p.hunk.from).length < 2) return;
    const fromWords = new Set(words(p.hunk.from));
    const j = pending.findIndex(
      (q, k) => k !== i && !used.has(k) && q.section !== p.section && !q.hunk.from && coverage(q.hunk.to, fromWords) >= 0.8 && Math.abs(words(q.hunk.to).length - fromWords.size) <= 3
    );
    if (j >= 0) {
      used.add(i).add(j);
      edits.push({
        caseId: c.id,
        section: `${p.section} → ${pending[j].section}`,
        category: "wrong section",
        stage: "Segmenter",
        serious: false,
        from: p.hunk.from,
        to: pending[j].hunk.to,
      });
    }
  });
  // Added text that had been left in "Not placed": the Segmenter didn't place it.
  pending.forEach((p, i) => {
    if (used.has(i) || p.hunk.from) return;
    const fromUnplaced = c.unplaced.some((u) => coverage(p.hunk.to, new Set(words(u.text))) >= 0.8);
    if (fromUnplaced) {
      used.add(i);
      edits.push({ caseId: c.id, section: p.section, category: "wrong section", stage: "Segmenter", serious: false, from: "", to: p.hunk.to, note: "left in Not placed" });
    }
  });
  // Changes made by accepting OpenDesk's own suggestions (not typed by the doctor).
  const viaSuggestion = new Map<string, Set<string>>();
  for (const s of c.sections) {
    const set = new Set<string>();
    for (const h of s.history)
      if ((h.source === "suggestion" || h.source === "move") && !h.undone)
        for (const d of diffWords(h.text_before ?? "", h.text_after ?? "")) set.add(`${words(d.from).join(" ")}→${words(d.to).join(" ")}`);
    viaSuggestion.set(s.section_key, set);
  }
  pending.forEach((p, i) => {
    if (used.has(i)) return;
    const e = classifyHunk(p.hunk, { caseId: c.id, section: p.section, heard: p.heard, draft: p.draft });
    if (viaSuggestion.get(p.section)?.has(`${words(p.hunk.from).join(" ")}→${words(p.hunk.to).join(" ")}`)) {
      e.note = e.note ? `${e.note}; fixed with an OpenDesk suggestion` : "fixed with an OpenDesk suggestion";
    }
    edits.push(e);
  });
  // Format-only sections are one "punctuation/format" edit.
  for (const s of sections) if (s.status === "format only") edits.push({ caseId: c.id, section: s.section, category: "punctuation/format", stage: "doctor (style)", serious: false, from: s.draft.slice(0, 60), to: s.final.slice(0, 60), note: "punctuation, capitals or spacing only" });
  return { sections, edits };
}

/* ---------- Suggestions shown, accepted, kept ---------- */

export function suggestionStats(c: ExportCase) {
  let shown = 0;
  let accepted = 0;
  let moved = 0;
  for (const s of c.sections) {
    const h = s.history;
    const lastDictation = [...h].reverse().find((x) => x.source === "dictation" && !x.undone);
    if (!lastDictation) continue;
    const after = h.filter((x) => x.seq > lastDictation.seq);
    // Suggestions on screen right after the dictation: the "before" of the next change, or what's still there.
    const showing = after[0]?.suggestions_before ?? s.suggestions ?? [];
    shown += showing.length;
    accepted += after.filter((x) => x.source === "suggestion" && !x.undone).length;
    moved += after.filter((x) => x.source === "move" && !x.undone).length;
  }
  return { shown, accepted, moved };
}

/* ---------- The whole lab ---------- */

export const STYLE: Category[] = ["punctuation/format", "template wording", "doctor added", "wording/style"];

/** `includeUnapproved`: also count dictated cases that aren't approved yet (their "final" text may still change). */
export function analyseLab(x: LabExport, { includeUnapproved = false } = {}) {
  const cases = x.cases.filter((c) => c.approved || includeUnapproved);
  const results = cases.map(analyseCase);
  const sections = results.flatMap((r) => r.sections);
  const edits = results.flatMap((r) => r.edits);
  const dictated = sections.filter((s) => s.status !== "typed");
  const unchanged = dictated.filter((s) => s.status === "unchanged").length;
  const formatOnlyN = dictated.filter((s) => s.status === "format only").length;
  const wordsPerCase = cases.length ? sections.reduce((n, s) => n + s.wordsChanged, 0) / cases.length : 0;

  const bySection: Record<string, { dictated: number; unchanged: number }> = {};
  for (const s of dictated) {
    const b = (bySection[s.section] ??= { dictated: 0, unchanged: 0 });
    b.dictated++;
    if (s.status === "unchanged") b.unchanged++;
  }
  const byCategory: Record<string, number> = {};
  const byStage: Record<string, number> = {};
  for (const e of edits) {
    byCategory[e.category] = (byCategory[e.category] ?? 0) + 1;
    byStage[e.stage] = (byStage[e.stage] ?? 0) + 1;
  }

  // Recurring problems: the same change (category + words) across cases.
  const groups = new Map<string, { key: string; category: Category; stage: Stage; serious: boolean; cases: Set<string>; count: number; examples: Edit[] }>();
  for (const e of edits) {
    const short = words(e.from).length <= 5 && words(e.to).length <= 5;
    const key = short ? `${e.category}|${words(e.from).join(" ")}→${words(e.to).join(" ")}` : `${e.category}|${e.section}|${e.note ?? ""}`;
    const g = groups.get(key) ?? { key, category: e.category, stage: e.stage, serious: false, cases: new Set<string>(), count: 0, examples: [] };
    g.count++;
    g.cases.add(e.caseId);
    g.serious ||= e.serious;
    if (g.examples.length < 3) g.examples.push(e);
    groups.set(key, g);
  }
  const recurring = [...groups.values()].sort((a, b) => b.cases.size - a.cases.size || b.count - a.count);

  const sugg = cases.map(suggestionStats).reduce((t, s) => ({ shown: t.shown + s.shown, accepted: t.accepted + s.accepted, moved: t.moved + s.moved }), { shown: 0, accepted: 0, moved: 0 });
  const feedbackByKind: Record<string, { accepted: number; kept: number }> = {};
  for (const f of x.feedback) {
    const k = (feedbackByKind[f.kind] ??= { accepted: 0, kept: 0 });
    if (f.accepted) k.accepted++;
    else k.kept++;
  }
  const checkTypes: Record<string, number> = {};
  for (const c of cases) for (const s of c.sections) for (const i of s.check_issues ?? []) checkTypes[i.type ?? "?"] = (checkTypes[i.type ?? "?"] ?? 0) + 1;
  const unplaced = cases.flatMap((c) => c.unplaced);

  return {
    cases: cases.length,
    approvedCases: cases.filter((c) => c.approved).length,
    sectionsDictated: dictated.length,
    sectionsTyped: sections.length - dictated.length,
    unchanged,
    unchangedPct: dictated.length ? (100 * unchanged) / dictated.length : 0,
    formatOnly: formatOnlyN,
    wordsPerCase,
    bySection,
    byCategory,
    byStage,
    serious: edits.filter((e) => e.serious),
    recurring,
    edits,
    suggestions: sugg,
    feedbackByKind,
    checkTypesAtApproval: checkTypes,
    unplaced: { total: unplaced.length, moved: unplaced.filter((u) => u.resolution === "moved").length, dismissed: unplaced.filter((u) => u.resolution === "dismissed").length },
  };
}

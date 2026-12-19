// Scores a fresh pipeline run against the doctor's final text, per section.
// Used by scripts/eval-lab.mjs. Pure; reuses the diff from analyze.ts.
//
// "Serious" means a meaning change between what the pipeline produced and
// what the doctor settled on: a lost/added negation or side, a changed
// number/measurement, or text the pipeline invented (words in its output
// that weren't heard and the doctor removed).

import { diffWords, formatOnly, norm, tokens, wordsChanged } from "./analyze";

const NEGATION = /\b(no|not|nil|without|absent|negative|none|neither|nor|free of)\b/gi;
const LATERALITY = /\b(left|right|bilateral|unilateral|lt|rt)\b/gi;

const words = (s: string) => tokens(s).map(norm).filter(Boolean);
const countOf = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const sides = (s: string) =>
  (s.match(LATERALITY) ?? []).map((w) => w.toLowerCase().replace(/^lt$/, "left").replace(/^rt$/, "right")).sort().join(",");
const numbersIn = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

export type SeriousKind = "negation" | "laterality" | "number" | "invented";
export type SeriousError = { kind: SeriousKind; from: string; to: string };

export type ReRunSection = {
  section: string;
  status: "unchanged" | "format only" | "edited";
  wordsChanged: number;
  serious: SeriousError[];
};

/** Scores one section: the pipeline's fresh output vs the doctor's final text. */
export function scoreSection(section: string, heard: string, fresh: string, final: string): ReRunSection {
  const status = fresh.trim() === final.trim() ? "unchanged" : formatOnly(fresh, final) ? "format only" : "edited";
  const serious: SeriousError[] = [];
  const heardSet = new Set(words(heard));
  for (const h of diffWords(fresh, final)) {
    if (countOf(h.from, NEGATION) !== countOf(h.to, NEGATION)) {
      serious.push({ kind: "negation", from: h.from, to: h.to });
      continue;
    }
    if (sides(h.from) !== sides(h.to)) {
      serious.push({ kind: "laterality", from: h.from, to: h.to });
      continue;
    }
    const nf = numbersIn(h.from);
    const nt = numbersIn(h.to);
    const sameValues = nf.length === nt.length && nf.every((v, i) => Math.abs(v - nt[i]) < 1e-9);
    if ((nf.length || nt.length) && !sameValues) {
      serious.push({ kind: "number", from: h.from, to: h.to });
      continue;
    }
    // Invented: the pipeline wrote words (removed by the doctor) that weren't heard.
    const fromWords = words(h.from);
    if (!h.to.trim() && fromWords.length >= 2 && fromWords.filter((w) => !heardSet.has(w)).length / fromWords.length > 0.6) {
      serious.push({ kind: "invented", from: h.from, to: h.to });
    }
  }
  return { section, status, wordsChanged: wordsChanged(fresh, final), serious };
}

export type ReRunCase = { caseId: string; sections: ReRunSection[] };

/** Aggregates the per-section scores across the lab. */
export function scoreLab(cases: ReRunCase[]) {
  const sections = cases.flatMap((c) => c.sections);
  const unchanged = sections.filter((s) => s.status === "unchanged").length;
  const formatOnlyN = sections.filter((s) => s.status === "format only").length;
  const totalWords = sections.reduce((n, s) => n + s.wordsChanged, 0);
  const serious = cases.flatMap((c) => c.sections.flatMap((s) => s.serious.map((e) => ({ caseId: c.caseId, section: s.section, ...e }))));
  const byKind: Record<string, number> = {};
  for (const e of serious) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
  return {
    cases: cases.length,
    sections: sections.length,
    unchanged,
    unchangedPct: sections.length ? (100 * unchanged) / sections.length : 0,
    formatOnly: formatOnlyN,
    wordsChanged: totalWords,
    wordsPerCase: cases.length ? totalWords / cases.length : 0,
    serious,
    seriousByKind: byKind,
  };
}

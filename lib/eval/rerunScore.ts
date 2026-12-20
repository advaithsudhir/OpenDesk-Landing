// Scores a fresh pipeline run, per section. Used by scripts/eval-lab.mjs.
// Pure; reuses the diff from analyze.ts and the app's own code checks.
//
// Two different things are measured, and kept apart:
//
//  - status / wordsChanged: the fresh output vs the doctor's FINAL text —
//    how much the doctor (and the pipeline together) ended up differing.
//    This includes the doctor's own style edits, so it is NOT a pipeline
//    error rate.
//
//  - serious: PIPELINE faults only — what the pipeline changed from what was
//    HEARD. Computed with runReportChecks(heard, fresh), the same safety net
//    the app runs (so spelled numbers, Roman numerals and number formatting
//    are already handled and don't count), plus "invented": a run of words in
//    the output that weren't heard at all. A lost/added negation or side, a
//    changed measurement, a non-English slip, or invented text each count.

import { runReportChecks } from "../../reportChecks";
import { formatOnly, norm, tokens, wordsChanged } from "./analyze";

export type SeriousKind = "number" | "negation" | "laterality" | "critical" | "script" | "invented";
export type SeriousError = { kind: SeriousKind; detail: string };

export type ReRunSection = {
  section: string;
  status: "unchanged" | "format only" | "edited";
  wordsChanged: number;
  serious: SeriousError[];
};

const CHECK_KIND: Record<string, SeriousKind> = {
  NUMBER: "number",
  NEGATION: "negation",
  LATERALITY: "laterality",
  CRITICAL_TERM: "critical",
  SCRIPT: "script",
};

const words = (s: string) => tokens(s || "").map(norm).filter(Boolean);

/** A run of >= `min` output words in a row that weren't heard at all → invented. */
function inventedRuns(heard: string, fresh: string, min = 4): string[] {
  const heardSet = new Set(words(heard));
  const fw = tokens(fresh || "");
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length >= min) out.push(run.join(" "));
    run = [];
  };
  for (const w of fw) {
    const n = norm(w);
    if (n && !heardSet.has(n)) run.push(w);
    else flush();
  }
  flush();
  return out;
}

/** Scores one section. `heard` is the transcript; `fresh` the re-run output; `final` the doctor's text. */
export function scoreSection(section: string, heard: string, fresh: string, final: string): ReRunSection {
  const status = fresh.trim() === final.trim() ? "unchanged" : formatOnly(fresh, final) ? "format only" : "edited";
  const serious: SeriousError[] = [];
  // Pipeline faults: what the output changed from the transcript (app's own checks).
  for (const issue of runReportChecks(heard, fresh).issues) {
    const kind = CHECK_KIND[issue.type];
    if (kind) serious.push({ kind, detail: (issue.detail ?? []).join("; ") || issue.message });
  }
  for (const run of inventedRuns(heard, fresh)) serious.push({ kind: "invented", detail: run });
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

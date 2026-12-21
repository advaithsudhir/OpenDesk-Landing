// Builds system block 2 (report type + lab context, cached) and the user
// message (this recording, not cached) for each step, following
// histo-ai-prompts.md, and the JSON schemas the replies must follow.
//
// Block 2 must be byte-for-byte the same on every call for a lab and
// report type, or the cache misses: everything here is sorted, and
// nothing per-call goes in.

import * as z from "zod/v4";
import { sectionKeys, type ReportType } from "../../config/report-types";
import { templateBlanks } from "../../reportChecks";
import { BIOPSY, NOT_PLACED } from "./assign";
import type { Segment } from "./segment";
import type { LabContext } from "./types";

const enumOf = (values: string[]) => z.enum(values as [string, ...string[]]);
const quoteList = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");
const sorted = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en"));
const numberStyle = (lab: LabContext) => `NUMBER STYLE: ${lab.matchDecimals ? "match decimals" : "as dictated"}`;
const glossaryBlock = (lab: LabContext) => `GLOSSARY:\n${sorted(lab.glossary).join("\n") || "none"}`;
const sortedTemplates = (lab: LabContext) => [...lab.templates].sort((a, b) => a.name.localeCompare(b.name, "en"));

/* ------------------------------------------------------------------ */
/* Segmenter                                                            */
/* ------------------------------------------------------------------ */

export function segmenterLabContext(rt: ReportType, lab: LabContext): string {
  const keys = sectionKeys(rt);
  const sections = keys.map((k) => `- ${k}: ${rt.sections.find((s) => s.key === k)!.label}`);
  const headings = keys.map((k) => {
    const h = rt.headings[k] ?? { strong: [], startOnly: [], sentence: [] };
    const own = sorted((lab.headingWords[k] ?? []).map((w) => w.toLowerCase()));
    const parts = [
      h.strong.length ? `labels ${quoteList(h.strong)}` : "",
      h.startOnly.length ? `at the start of a sentence ${quoteList(h.startOnly)}` : "",
      h.sentence.length ? `sentence starts ${quoteList(h.sentence)}` : "",
      own.length ? `this lab's own ${quoteList(own)}` : "",
    ].filter(Boolean);
    return `- ${k}: ${parts.join("; ") || "none"}`;
  });
  const clues = keys.map((k) => `- ${k}: ${(rt.meaningClues[k] ?? []).join("; ") || "none"}`);
  const templates = sortedTemplates(lab);
  const templateBlock = templates.length
    ? [
        "TEMPLATES:",
        ...templates.map((t) =>
          [
            `- name: ${t.name}`,
            `  section: ${t.section_key}`,
            `  phrases: ${quoteList(t.trigger_phrases)}`,
            `  blanks: ${templateBlanks(t.body).join(", ") || "none"}`,
          ].join("\n")
        ),
      ].join("\n")
    : "TEMPLATES: none";
  return [
    `REPORT TYPE: ${rt.name}`,
    "SECTIONS (use exactly these keys):",
    ...sections,
    "HEADING WORDS:",
    ...headings,
    "MEANING CLUES:",
    ...clues,
    templateBlock,
    "REFERENCE (shared knowledge pack; for recognising text only):",
    ...referenceLines(rt.segmenterReference),
  ].join("\n");
}

/** Reference-vocabulary lines "- title: words", skipping empty groups. */
function referenceLines(groups: { title: string; words: string[] }[] | undefined): string[] {
  return (groups ?? []).filter((g) => g.words.length).map((g) => `- ${g.title}: ${g.words.join(", ")}`);
}

/** The lab's and the type's canonical wordings, for the Cleaner's standard-wording rule. */
function standardWordingBlock(rt: ReportType, lab: LabContext): string[] {
  const phrases = [...(rt.standardPhrases ?? []), ...(lab.standardPhrases ?? [])];
  if (!phrases.length) return [];
  const bySection = new Map<string, string[]>();
  for (const p of phrases) {
    const key = p.section ?? "any section";
    bySection.set(key, [...(bySection.get(key) ?? []), p.text]);
  }
  return [
    "",
    'STANDARD WORDING (use the lab\'s exact phrase when a dictated sentence means EXACTLY the same — same findings, same qualifiers, same negations. Record each such swap as a change with type "standard_wording". If anything differs, or you are unsure, keep the doctor\'s words and raise a \'term\' suggestion instead. Never drop, add or change a qualifier or finding):',
    ...[...bySection.entries()].flatMap(([section, texts]) => [`=== ${section} ===`, ...texts.map((t) => `- "${t}"`)]),
  ];
}

/** What the Segmenter must know about the case it is dictating into. */
export type CaseStage = { filled: string[]; offLimits: string[] };

export function segmenterUserMessage(currentSection: string | null, segments: Segment[], stage?: CaseStage): string {
  const lines = segments.map((s) => {
    const notes = [
      s.heading ? `heading: ${s.heading}` : "",
      !s.heading && s.hint ? `hint: ${s.hint}` : "",
      !s.heading && s.under ? `under: ${s.under}` : "",
    ].filter(Boolean);
    return `[${s.id}]${notes.length ? ` (${notes.join(", ")})` : ""} ${s.text}`;
  });
  const stageLines = stage?.filled.length
    ? [
        "CASE STAGE: adding to an existing case",
        `ALREADY FILLED: ${stage.filled.join(", ")}`,
        `OFF-LIMITS unless the pathologist says that section's heading: ${stage.offLimits.join(", ") || "none"}`,
      ]
    : ["CASE STAGE: new case"];
  return [`CURRENT_SECTION: ${currentSection ?? "none"}`, ...stageLines, "", "SEGMENTS:", ...lines].join("\n");
}

export function segmenterSchema(keys: string[]) {
  const section = enumOf([...keys, BIOPSY, NOT_PLACED]);
  return z.object({
    biopsy: z.object({ segment_id: z.string().nullable(), spoken: z.string().nullable(), number: z.string().nullable() }),
    templates_used: z.array(
      z.object({
        template_name: z.string(),
        segment_ids: z.array(z.string()),
        values: z.array(z.object({ blank: z.string(), value: z.string() })),
      })
    ),
    assignments: z.array(
      z.object({
        segment_id: z.string(),
        section,
        confidence: z.enum(["high", "medium", "low"]),
        how: z.enum(["heading", "meaning"]),
        second_choice: enumOf(keys).nullable(),
        reason: z.string(),
      })
    ),
  });
}
export type SegmenterOutput = z.infer<ReturnType<typeof segmenterSchema>>;

/* ------------------------------------------------------------------ */
/* Cleaner                                                              */
/* ------------------------------------------------------------------ */

export function cleanerLabContext(rt: ReportType, lab: LabContext): string {
  const templates = sortedTemplates(lab);
  const perSection = sectionKeys(rt).flatMap((key) => {
    const own = templates.filter((t) => t.section_key === key);
    return own.length ? [`=== ${key} ===`, ...own.map((t) => `Template "${t.name}":\n${t.body}`)] : [];
  });
  const corrections = [...lab.pastCorrections]
    .sort((a, b) => a.heard.localeCompare(b.heard, "en") || a.final.localeCompare(b.final, "en"))
    .map((c) => `- "${c.heard}" → "${c.final}"`);
  return [
    "REPORT TYPE RULES:",
    ...rt.formattingRules.map((r) => `- ${r}`),
    "",
    numberStyle(lab),
    "",
    glossaryBlock(lab),
    "",
    "TEMPLATES:",
    ...(perSection.length ? perSection : ["none"]),
    "",
    "PAST CORRECTIONS (accepted by this lab's doctors):",
    ...(corrections.length ? corrections : ["none"]),
    "",
    "THIS LAB'S USUAL EDITS (changes its doctors made to the AI draft more than once; suggest the same change when the same words appear):",
    ...(lab.editRules?.length ? lab.editRules.map((r) => `- "${r.from}" → "${r.to}" (${r.count}×)`) : ["none"]),
    ...standardWordingBlock(rt, lab),
    "",
    "REFERENCE VOCABULARY (shared knowledge pack; for recognising and spelling words only — never add a word or finding from it):",
    ...referenceLines(rt.cleanerReference),
  ].join("\n");
}

export type CleanerSectionInput = { key: string; lowConfidence: string[]; segments: { id: string; text: string }[] };

export function cleanerUserMessage(biopsyNo: string | null, sections: CleanerSectionInput[]): string {
  const blocks = sections.map((s) =>
    [
      `SECTION: ${s.key}`,
      `LOW_CONFIDENCE_WORDS: ${s.lowConfidence.length ? quoteList(s.lowConfidence) : "none"}`,
      "SEGMENTS:",
      ...s.segments.map((g) => `[${g.id}] ${g.text}`),
    ].join("\n")
  );
  return [`BIOPSY: ${biopsyNo ?? "not given"}`, ...blocks].join("\n\n");
}

export function cleanerSchema(keys: string[]) {
  return z.object({
    sections: z.array(
      z.object({
        section_key: enumOf(keys),
        segments: z.array(z.object({ segment_id: z.string(), text: z.string() })),
        changes: z.array(z.object({ segment_id: z.string(), from: z.string(), to: z.string(), type: z.string() })),
        // Talk at the bench ("pass me the next cassette"), exactly as heard: moved to Not placed.
        chatter: z.array(z.object({ segment_id: z.string(), text: z.string() })),
        suggestions: z.array(
          z.object({
            segment_id: z.string(),
            current_text: z.string(),
            suggested_text: z.string(),
            kind: z.enum(["possible_mishearing", "term"]),
            reason: z.string(),
            confidence: z.enum(["high", "medium", "low"]),
          })
        ),
      })
    ),
  });
}
export type CleanerOutput = z.infer<ReturnType<typeof cleanerSchema>>;

/* ------------------------------------------------------------------ */
/* Checker                                                              */
/* ------------------------------------------------------------------ */

export function checkerLabContext(lab: LabContext): string {
  return [numberStyle(lab), "", glossaryBlock(lab)].join("\n");
}

export type CheckerInput = { key: string; rawText: string; cleanedText: string; removed?: string[] };

export function checkerUserMessage(sections: CheckerInput[]): string {
  return sections
    .map((s) =>
      [
        `SECTION: ${s.key}`,
        "TRANSCRIPT:",
        s.rawText,
        "CLEANED:",
        s.cleanedText,
        "MOVED OUT AS NOT REPORT TEXT (not omitted):",
        s.removed?.length ? s.removed.join("\n") : "none",
      ].join("\n")
    )
    .join("\n\n");
}

export function checkerSchema(keys: string[]) {
  return z.object({
    sections: z.array(
      z.object({
        section_key: enumOf(keys),
        ok: z.boolean(),
        issues: z.array(
          z.object({
            type: z.enum(["ADDED", "OMITTED", "NEGATION", "NUMBER", "LATERALITY", "TERM"]),
            transcript_text: z.string(),
            cleaned_text: z.string(),
            explanation: z.string(),
          })
        ),
      })
    ),
  });
}

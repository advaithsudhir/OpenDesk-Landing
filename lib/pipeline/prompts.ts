// Builds system block 2 (the lab's context, cached) and the user message
// (this recording, not cached) for each step, following the templates in
// histo-ai-prompts.md, and the JSON schemas the replies must follow.
//
// Block 2 must be byte-for-byte the same on every call for a lab, or the
// cache misses: everything here is sorted, and nothing per-call goes in.

import * as z from "zod/v4";
import { templateBlanks } from "../../reportChecks";
import { SECTION_KEYS, type LabContext, type Mode, type SectionKey } from "./types";

const sortedGlossary = (lab: LabContext) =>
  [...new Set(lab.glossary.map((t) => t.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en"));

const numberStyle = (lab: LabContext) =>
  `NUMBER STYLE: ${lab.matchDecimals ? "match decimals" : "as dictated"}`;

const sortedTemplates = (lab: LabContext) =>
  [...lab.templates].sort((a, b) => a.name.localeCompare(b.name, "en"));

/* ------------------------------------------------------------------ */
/* Splitter                                                             */
/* ------------------------------------------------------------------ */

export function splitterLabContext(lab: LabContext): string {
  const templates = sortedTemplates(lab);
  const templateBlock = templates.length
    ? [
        "TEMPLATES:",
        ...templates.map((t) =>
          [
            `- name: ${t.name}`,
            `  section: ${t.section_key}`,
            `  phrases: ${t.trigger_phrases.map((p) => `"${p}"`).join(", ")}`,
            `  blanks: ${templateBlanks(t.body).join(", ") || "none"}`,
          ].join("\n")
        ),
      ].join("\n")
    : "TEMPLATES: none";

  const headingLines = SECTION_KEYS.flatMap((key) => {
    const ws = [...new Set((lab.headingWords[key] ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean))].sort();
    return ws.length ? [`- ${key}: ${ws.map((w) => `"${w}"`).join(", ")}`] : [];
  });
  const headingBlock = headingLines.length ? ["LAB HEADING WORDS:", ...headingLines].join("\n") : "LAB HEADING WORDS: none";

  return `${templateBlock}\n\n${headingBlock}`;
}

export function splitterUserMessage(currentSection: SectionKey | null, transcript: string): string {
  return `CURRENT_SECTION: ${currentSection ?? "none"}\n\nTRANSCRIPT:\n${transcript}`;
}

export const SplitterSchema = z.object({
  biopsy: z.object({ spoken: z.string().nullable(), number: z.string().nullable() }),
  templates_used: z.array(
    z.object({
      template_name: z.string(),
      spoken: z.string(),
      values: z.array(z.object({ blank: z.string(), value: z.string() })),
    })
  ),
  sections: z.array(
    z.object({
      section_key: z.enum(SECTION_KEYS),
      text: z.string(),
      placed_by: z.enum(["heading", "current_section", "meaning"]),
    })
  ),
  unassigned: z.array(
    z.object({
      text: z.string(),
      reason: z.enum(["could_be_several", "no_section_named"]),
      candidates: z.array(z.enum(SECTION_KEYS)),
    })
  ),
  commands_removed: z.array(z.string()),
});
export type SplitterOutput = z.infer<typeof SplitterSchema>;

/* ------------------------------------------------------------------ */
/* Cleaner                                                              */
/* ------------------------------------------------------------------ */

export function cleanerLabContext(lab: LabContext): string {
  const glossary = sortedGlossary(lab);
  const templates = sortedTemplates(lab);
  const perSection = SECTION_KEYS.map((key) => {
    const own = templates.filter((t) => t.section_key === key);
    const body = own.length ? own.map((t) => `Template "${t.name}":\n${t.body}`).join("\n\n") : "none";
    return `=== ${key} ===\n${body}`;
  });
  return [
    numberStyle(lab),
    "",
    "GLOSSARY:",
    glossary.length ? glossary.join("\n") : "none",
    "",
    "TEMPLATES AND EXAMPLES:",
    ...perSection,
  ].join("\n");
}

export type CleanerInput = { key: SectionKey; mode: Mode; existingText: string; rawText: string };

export function cleanerUserMessage(biopsyNo: string | null, sections: CleanerInput[]): string {
  const blocks = sections.map((s) =>
    [
      `SECTION: ${s.key}`,
      `MODE: ${s.mode}`,
      "EXISTING_TEXT:",
      s.mode === "append" ? s.existingText : "",
      "TRANSCRIPT:",
      s.rawText,
    ].join("\n")
  );
  return [`BIOPSY: ${biopsyNo ?? "not given"}`, ...blocks].join("\n\n");
}

export const CleanerSchema = z.object({
  sections: z.array(
    z.object({
      section_key: z.enum(SECTION_KEYS),
      text: z.string(),
      // Transcription doubts only; never medical content.
      flags: z.array(
        z.object({
          text: z.string(),
          reason: z.enum(["unclear", "possible mishearing", "not in glossary", "incomplete sentence"]),
        })
      ),
      changes: z.array(z.object({ from: z.string(), to: z.string(), type: z.string() })),
      misplaced: z.array(z.object({ text: z.string(), likely_section: z.string() })),
    })
  ),
});
export type CleanerOutput = z.infer<typeof CleanerSchema>;

/* ------------------------------------------------------------------ */
/* Checker                                                              */
/* ------------------------------------------------------------------ */

export function checkerLabContext(lab: LabContext): string {
  const glossary = sortedGlossary(lab);
  return [numberStyle(lab), "", "GLOSSARY:", glossary.length ? glossary.join("\n") : "none"].join("\n");
}

export type CheckerInput = { key: SectionKey; rawText: string; cleanedText: string; misplaced: string[] };

export function checkerUserMessage(sections: CheckerInput[]): string {
  return sections
    .map((s) =>
      [
        `SECTION: ${s.key}`,
        "TRANSCRIPT:",
        s.rawText,
        "CLEANED:",
        s.cleanedText,
        "MISPLACED:",
        s.misplaced.length ? s.misplaced.join("\n") : "none",
      ].join("\n")
    )
    .join("\n\n");
}

export const CheckerSchema = z.object({
  sections: z.array(
    z.object({
      section_key: z.enum(SECTION_KEYS),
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
export type CheckerOutput = z.infer<typeof CheckerSchema>;

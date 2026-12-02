import type { SectionKey, UnassignedItem } from "../../reportChecks";

export type { SectionKey, UnassignedItem };

export const SECTION_KEYS = [
  "clinical_details",
  "nature_of_specimen",
  "macroscopy",
  "microscopy",
  "diagnosis",
] as const satisfies readonly SectionKey[];

export type Mode = "replace" | "append";

export type Template = {
  id: string;
  name: string;
  trigger_phrases: string[];
  section_key: SectionKey;
  body: string;
};

/** What the pipeline needs to know about the lab. Nothing about patients. */
export type LabContext = {
  labId: string;
  glossary: string[];
  templates: Template[];
  biopsyPattern: string | null;
  /** labs.match_decimals: "2.5 × 2.0 cm" (true) or "2.5 × 2 cm" (false). */
  matchDecimals: boolean;
  /** labs.heading_words: the lab's own heading words, added to the built-in ones. */
  headingWords: Partial<Record<SectionKey, string[]>>;
};

export type UsageStep = "transcription" | "splitter" | "cleaner" | "checker";

/** One ai_usage row, before it's saved. Numbers and names only, never text. */
export type UsageRecord = {
  step: UsageStep;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  audio_seconds: number | null;
};

/** One problem shown above a section. `source` says which check found it. */
export type SectionIssue = {
  source: "checker" | "code" | "splitter" | "template" | "pipeline";
  type: string;
  message: string;
  detail?: string[];
  transcript_text?: string;
  cleaned_text?: string;
};

export type CleanerFlag = { text: string; reason: string };

export type SectionResult = {
  section_key: SectionKey;
  mode: Mode;
  /** The section's text when the dictation started (to detect edits made meanwhile). */
  expected_text: string;
  /** What went to the Cleaner as TRANSCRIPT: dictated words, or a filled template. */
  raw_transcript: string;
  /** The text to save. */
  text: string;
  ai_flags: CleanerFlag[];
  check_issues: SectionIssue[];
  needs_review: boolean;
};

export type PipelineResult = {
  /** Biopsy number as the Splitter wrote it, or null. */
  /** suggested: found by searching the transcript, not by the Splitter; the doctor must confirm it. */
  biopsy: { spoken: string | null; number: string | null; suggested: boolean };
  sections: SectionResult[];
  /** For the "Not placed" box. Never dropped. */
  unassigned: UnassignedItem[];
  usage: UsageRecord[];
  /** For the test script only; routes don't send it anywhere. */
  debug: { splitter: unknown; cleaner: unknown; checker: unknown };
};

/** A pipeline failure. Carries the usage already spent, so it can still be recorded. */
export class PipelineError extends Error {
  constructor(message: string, public usage: UsageRecord[] = [], public status = 502) {
    super(message);
    this.name = "PipelineError";
  }
}

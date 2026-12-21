import type { ReportType } from "../../config/report-types";
import type { EditRule, LabExample } from "./labLearning";
import type { LabPreference } from "./preferences";
import type { Suggestion } from "./suggestions";

/** A section key of the case's report type, e.g. "macroscopy". */
export type SectionKey = string;

export type Mode = "replace" | "append";

export type Template = {
  id: string;
  name: string;
  trigger_phrases: string[];
  section_key: SectionKey;
  body: string;
  report_type?: string;
};

/** A correction the lab's doctors accepted before; given to the Cleaner as an example. */
export type PastCorrection = { heard: string; final: string };

/** What the pipeline needs to know about the lab. Nothing about patients. */
export type LabContext = {
  labId: string;
  glossary: string[];
  /** Only this report type's templates. */
  templates: Template[];
  biopsyPattern: string | null;
  /** labs.match_decimals: "2.5 × 2.0 cm" (true) or "2.5 × 2 cm" (false). */
  matchDecimals: boolean;
  /** labs.heading_words: the lab's own heading words, added to the report type's. */
  headingWords: Record<string, string[]>;
  /** Recently accepted corrections (from suggestion_feedback). */
  pastCorrections: PastCorrection[];
  /** De-identified approved reports of this report type (lab_examples), newest first. */
  examples: LabExample[];
  /** Edits this lab's doctors made to the AI's draft more than once (lab_edits). */
  editRules: EditRule[];
  /** Approved rules the pipeline applies automatically (learned_preferences, status approved + auto). */
  preferences: LabPreference[];
  /** The lab's canonical wordings (lab_standard_phrases) for this report type. */
  standardPhrases?: { text: string; section?: string | null }[];
  /** Per-lab label overrides (labs.section_labels), keyed "<report_type>.<section_key>". */
  sectionLabels?: Record<string, string>;
  /** Per-type lab settings (labs.type_settings), keyed by report type. */
  typeSettings?: Record<string, Record<string, unknown>>;
  /** labs.status: a paused lab can't dictate or send (set by OpenDesk). */
  paused?: boolean;
};

export type { ReportType };

/** Not placed text: only what truly can't be assigned to a section. */
export type UnassignedItem = {
  text: string;
  /** Plain words for the doctor. */
  reason: string;
  /** Pre-selected in the "Move to…" menu, when there's a good guess. */
  likely_section?: SectionKey | null;
};

/** A word speech-to-text was unsure of. */
export type LowConfidenceWord = { word: string; confidence: number };

export type UsageStep = "transcription" | "segmenter" | "cleaner" | "checker";

/** One ai_usage row, before it's saved. Numbers and names only, never text. */
export type UsageRecord = {
  step: UsageStep;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  audio_seconds: number | null;
  /** Transcription only: how many low-confidence words were passed on (a count, never the words). */
  low_confidence_words?: number | null;
};

/** One problem shown above a section. `source` says which check found it. */
export type SectionIssue = {
  source: "checker" | "code" | "template" | "pipeline";
  type: string;
  message: string;
  detail?: string[];
  transcript_text?: string;
  cleaned_text?: string;
};

/** An automatic fix the Cleaner made (shown for transparency). */
export type AutoChange = { from: string; to: string; type: string };

export type SectionResult = {
  section_key: SectionKey;
  mode: Mode;
  /** The section's text when the dictation started (to detect edits made meanwhile). */
  expected_text: string;
  /** What was heard for this section (saved as raw_transcript). */
  raw_transcript: string;
  /** The text to save: existing text (append mode) + the cleaned new segments. Suggestions not applied. */
  text: string;
  /** What the code checks compare the text with (see suggestions.ts). */
  check_source: string;
  /** Pending suggestions, with spans in `text`. */
  suggestions: Suggestion[];
  auto_changes: AutoChange[];
  /** Kept for older cases; v2 uses suggestions. */
  ai_flags: { text: string; reason: string }[];
  check_issues: SectionIssue[];
  needs_review: boolean;
};

export type PipelineResult = {
  /** suggested: found by searching the transcript, not by the Segmenter; the doctor must confirm it. */
  biopsy: { spoken: string | null; number: string | null; suggested: boolean };
  /** True when a leading patient line (name / age / sex) was removed before the AI and storage. */
  patientRemoved?: boolean;
  sections: SectionResult[];
  /** For the "Not placed" box: only segments that truly can't be assigned. */
  unassigned: UnassignedItem[];
  usage: UsageRecord[];
  /** For the test script only; routes don't send it anywhere. */
  debug: { segments: unknown; segmenter: unknown; assignments: unknown; cleaner: unknown; checker: unknown; examples?: unknown };
};

/** A pipeline failure. Carries the usage already spent, so it can still be recorded. */
export class PipelineError extends Error {
  constructor(message: string, public usage: UsageRecord[] = [], public status = 502) {
    super(message);
    this.name = "PipelineError";
  }
}

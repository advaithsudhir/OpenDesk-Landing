// A report type: its sections and how dictation for it is understood.
// The database has a copy of each type's sections (report_type_sections,
// seeded by a migration) so it can check section keys; `npm run
// test:checks` fails if the two differ.

export type SectionDef = {
  /** Stored key, e.g. "macroscopy". Never change it once cases use it. */
  key: string;
  /** Shown to doctors, e.g. "Macroscopy". */
  label: string;
  /** Order in the report (1 = first). */
  order: number;
  /** Shown in bold in the report (e.g. the diagnosis). */
  bold?: boolean;
};

export type SectionHeadings = {
  /** Unambiguous labels. Code splits the dictation at them, even mid-sentence, and removes them. */
  strong: string[];
  /** Labels only at the start of a sentence, and ambiguous ("specimen measures…"). The AI decides; the Cleaner removes them when used as a label. */
  startOnly: string[];
  /** Start of a report sentence ("Sections show…"). Shows the section; the words stay in the text. */
  sentence: string[];
  /** Mid-sentence starts of this section's text when speech-to-text gave no full stop ("swelling received in formalin"): code starts a new segment there and keeps the words. */
  splitBefore?: string[];
  /** A start-only label ("specimen") counts as the heading even mid-sentence or at the end of a sentence, when the next word starts a description ("… two months specimen core biopsy …"). */
  labelIfFollowedBy?: { words: string[]; followers: string[] };
};

/** A sound-alike mistake speech-to-text often makes in this kind of report; becomes a suggestion, never an automatic change. */
export type Mishearing = {
  /** Regular expression (case-insensitive) matched against the cleaned text. */
  pattern: string;
  /** The suggested text; $1, $2… refer to groups in the pattern. */
  suggestion: string;
  reason: string;
};

/**
 * A short negative finding that, said on its own, may be a speech-to-text
 * inversion or drop. `trigger` (a case-insensitive regex) spots a known case
 * with a concrete alternative to offer; other lone negatives are flagged as a
 * confirm-only suggestion. Never changes the text automatically.
 */
export type InvertibleFinding = { trigger: string; suggestion: string; reason: string };

/**
 * A lab's (or the type's built-in) canonical wording. The Cleaner may replace a
 * dictated sentence with `text` ONLY when it means exactly the same — never
 * dropping, adding or changing a qualifier or finding. `section` limits where
 * it applies (null = any section of the type).
 */
export type StandardPhrase = { text: string; section?: string | null };

export type ReportType = {
  id: string;
  name: string;
  /** Short label for the case list (e.g. "Histo", "Smear"). Defaults to name. */
  shortName?: string;
  /** One-line subtitle under the name on the type-picker card (e.g. "Cervical cytology"). */
  pickerSubtitle?: string;
  /**
   * Opt-in: hidden from every lab's picker, case-list filter and settings
   * unless the lab has switched it on (labs.type_settings "<id>": { enabled:
   * true }) or already has cases of it. Used to ship a new type to a test lab
   * without exposing it to every lab. A normal type (no flag) is shown to all.
   */
  optIn?: boolean;
  /** e.g. "histopathology report", used in the AI instructions. */
  reportNoun: string;
  sections: SectionDef[];
  /** How the case page groups sections. */
  groups: { title: string; keys: string[] }[];
  headings: Record<string, SectionHeadings>;
  /** Strong clues for placing text that has no heading, per section. */
  meaningClues: Record<string, string[]>;
  /** Formatting rules for the Cleaner that belong to this report type. */
  formattingRules: string[];
  /** A short note for speech-to-text providers that take one (AssemblyAI). */
  sttContext: string;
  /** A short note per section, used when the doctor dictates into one section. */
  sttSectionContext?: Record<string, string>;
  /** Known sound-alike mistakes, turned into suggestions by code. */
  commonMishearings: Mishearing[];
  /** Lone short negatives speech-to-text may have inverted or dropped. */
  invertibleFindings?: InvertibleFinding[];

  /** Label for the case number ("Biopsy number" / "P Smear No."). Default "Biopsy number". */
  numberLabel?: string;
  /** How the case number is formatted; "smear" writes "PBF 361/26" with a lab
   *  year setting, "cytology" writes "C26-582" (prefix, two-digit year, number). */
  numberFormat?: "smear" | "cytology";
  /** Default letter prefix for a "smear" number (e.g. "PBF"); a lab can override it. A close mishearing (PB, PF, PBS, "P B F") is normalised to it. */
  numberPrefix?: string;
  /** Placeholder / example shown under the case-number field. */
  numberHint?: string;
  /** Report layout for copy and email. Default "stacked" (histopathology). */
  reportLayout?: "stacked" | "two_column";
  /** Appended to the email subject after the number, e.g. " – Peripheral smear". */
  subjectSuffix?: string;
  /** Speech-to-text keyterms for this type. Falls back to the histopathology pack. */
  sttKeyterms?: string[];
  /** Reference vocabulary groups shown to the Segmenter (recognition only). */
  segmenterReference?: { title: string; words: string[] }[];
  /** Reference vocabulary groups shown to the Cleaner (spelling / recognition only). */
  cleanerReference?: { title: string; words: string[] }[];
  /** Detects specimen type / site for choosing similar examples (histopathology only). */
  detectContext?: (text: string) => { specimen_type: string | null; site: string | null };
  /** Extra words that must not be dropped, added or changed (checked like critical terms). */
  safetyTerms?: string[];
  /** Built-in canonical wordings the Cleaner may use when a sentence means exactly the same. */
  standardPhrases?: StandardPhrase[];
  /** One-tap fill: section_key → the standard normal text for that section. */
  normalFill?: Record<string, string>;
  /** An optional section (e.g. "note") offered as a toggle, never filled by the pipeline. */
  optionalSections?: string[];
  /**
   * Sections that MUST be dictated (e.g. the impression / interpretation). When
   * one of these receives no dictation, the pipeline emits it empty and flagged
   * ("Not dictated") so the doctor sees it and can't approve the case blind. The
   * tool never fills it in.
   */
  requireDictated?: string[];
  /**
   * Short negative findings ("No atypia.", "No evidence of malignancy.")
   * belong in `section` unless said under the `unlessUnder` heading.
   */
  negativeFindings?: { patterns: string[]; section: string; unlessUnder: string };

  /**
   * A misheard "Impression" (e.g. heard as "in") can glue a diagnosis clause
   * onto the end of the previous section's sentence. When a `cues` word is seen
   * mid-sentence, the word right after it is not in `stopAfter`, and the rest of
   * the sentence contains one of `signals`, the clause after the cue is split
   * off into `section` (the cue word is dropped as the misheard heading).
   */
  impressionReattach?: { cues: string[]; signals: string[]; stopAfter: string[]; section: string };

  /**
   * Bare diagnosis nouns (anaemia, malaria, leukocytosis…). When one ends a
   * non-`section` section after other content, the pipeline OFFERS a one-tap
   * "Move to Diagnosis?" placement suggestion — it never moves text itself.
   */
  moveToDiagnosis?: { nouns: string[]; section: string };
  /**
   * Standard impression lead-ins ("peripheral smear showing", "impression:").
   * A Checker OMITTED flag that is only one of these is dropped (the lead-in is
   * deliberately not written); every other omission is kept.
   */
  impressionLeadIns?: string[];
  /**
   * Compound terms the knowledge pack deliberately joins ("ulceroproliferative").
   * A Checker TERM flag whose cleaned word is one of these is dropped; every
   * other term change is kept.
   */
  checkerCompoundTerms?: string[];

  /**
   * A sentence that is itself report content (kept in the text) AND marks the
   * start of a section, where the same sentence maps to a DIFFERENT section by
   * how many times it has been said. The nth occurrence (1-based) begins
   * `sections[n-1]`; past the last entry it keeps using the last section.
   * Cytology "Satisfactory for evaluation.": on FNAC the first (and only) one
   * begins Microscopy; on Pap the first begins Microscopy and the second begins
   * Diagnosis (so everything after it falls under Diagnosis).
   */
  orderedSentenceHeadings?: { phrase: string; sections: string[] }[];

  /**
   * A fixed boilerplate line always written at the end of a section once it has
   * dictated content (e.g. the Pap "(The Bethesda system 2014)" footer). It is
   * added for display and treated as "said" by every check, so it never trips a
   * "not dictated", added-text or number-mismatch flag. Skipped when the section
   * is empty.
   */
  autoAppend?: { section: string; line: string }[];

  /**
   * The section whose first sentence becomes the case's short specimen label in
   * the case list. Default "nature_of_specimen"; FNAC uses "specimen".
   */
  labelSection?: string;

  /**
   * Write a dictated cytology category number in Roman numerals with a
   * capitalised "Category" — a display-only reformat of what the doctor said
   * ("TBSRTC category two" → "TBSRTC Category II"). Never changes the category
   * system name or the value; only FNAC/Pap-style category lines are touched.
   */
  categoryRomanNumerals?: boolean;
};

export const sectionKeys = (rt: ReportType) => [...rt.sections].sort((a, b) => a.order - b.order).map((s) => s.key);

export const sectionLabel = (rt: ReportType, key: string) => rt.sections.find((s) => s.key === key)?.label ?? key;

export const isBold = (rt: ReportType, key: string) => !!rt.sections.find((s) => s.key === key)?.bold;

/** The speech-to-text note for a recording: the section's note when dictating into one, else the report note. */
export const sttContextFor = (rt: ReportType, sectionKey: string | null): string => {
  const perSection = sectionKey ? rt.sttSectionContext?.[sectionKey] : undefined;
  return perSection ?? rt.sttContext;
};

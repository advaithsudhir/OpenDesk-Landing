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
};

export type ReportType = {
  id: string;
  name: string;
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
};

export const sectionKeys = (rt: ReportType) => [...rt.sections].sort((a, b) => a.order - b.order).map((s) => s.key);

export const sectionLabel = (rt: ReportType, key: string) => rt.sections.find((s) => s.key === key)?.label ?? key;

export const isBold = (rt: ReportType, key: string) => !!rt.sections.find((s) => s.key === key)?.bold;

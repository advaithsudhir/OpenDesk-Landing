"use client";

// Screenshot-only previews of the smear flow with MADE-UP data (no login, no
// database, no network). Rendered only when OPENDESK_PREVIEW=1 (never on
// Vercel). Used to capture phone/desktop screenshots of the report-type switch,
// the confirm screen (chips + Fill normal smear) and a smear case.

import NewCaseFlow, { ConfirmSheet, type Draft } from "../app/components/NewCaseFlow";
import CaseView, { type CaseSection } from "../app/components/CaseView";
import WeeklyEditSummary from "../app/components/WeeklyEditSummary";

const TYPES = [
  { id: "histopathology", name: "Histopathology" },
  { id: "peripheral_smear", name: "Peripheral smear" },
];

// The report-type switch at the top of the recording sheet (replaces the old
// "What sample is this?" screen). Needs a fake microphone to reach the recorder.
export function NewCasePreview() {
  return <NewCaseFlow labId="lab-test" biopsyPattern={null} reportTypes={TYPES} defaultType="peripheral_smear" onClose={() => {}} />;
}

const smearDraft: Draft = {
  draft_id: "d1",
  draft_token: "preview",
  report_type: "peripheral_smear",
  patient_removed: true,
  biopsy: { number: "PBF 361/26", spoken: "PBF 361 slash 26", suggested: false, matches_pattern: null, already_exists: false },
  sections: [
    {
      section_key: "rbcs",
      text: "Red blood cells are microcytic and hypochromic. Iron deficiency anaemia.",
      raw_transcript: "",
      needs_review: false,
      issues: [],
      suggestions: [
        { id: "g1", kind: "placement", current_text: "Iron deficiency anaemia.", suggested_text: "Iron deficiency anaemia.", reason: "Reads like a diagnosis", target_section: "diagnosis" },
      ],
    },
    {
      section_key: "wbcs",
      text: "White blood cells are adequate in number with mild neutrophilia.",
      raw_transcript: "",
      needs_review: false,
      issues: [],
      suggestions: [],
    },
    {
      section_key: "platelets",
      text: "Platelets are adequate on smear.",
      raw_transcript: "",
      needs_review: false,
      issues: [],
      suggestions: [],
    },
    {
      section_key: "diagnosis",
      text: "",
      raw_transcript: "",
      needs_review: false,
      issues: [],
      suggestions: [],
    },
  ],
  unassigned: [],
};

export function ConfirmPreview() {
  return (
    <ConfirmSheet
      draft={smearDraft}
      labId="lab-test"
      biopsyPattern={null}
      types={TYPES}
      currentType="peripheral_smear"
      onSwitchType={() => {}}
      onClose={() => {}}
    />
  );
}

const now = new Date().toISOString();
const sec = (id: string, key: string, text: string, extra: Partial<CaseSection> = {}): CaseSection => ({
  id,
  section_key: key,
  text,
  flags: [],
  suggestions: [],
  issues: [],
  needs_review: false,
  auto_changes: [],
  last_edited_by: "u-test",
  last_edited_at: now,
  ...extra,
});

export function SmearCasePreview() {
  const sections: CaseSection[] = [
    sec("s1", "rbcs", "Red blood cells are microcytic and hypochromic with anisopoikilocytosis.", {
      suggestions: [
        { id: "g1", section_key: "rbcs", start: 72, end: 95, current_text: "anisopoikilocytosis", suggested_text: "anisopoikilocytosis", kind: "placement", reason: "Reads like a diagnosis — move to diagnosis?", confidence: "medium", target_section: "diagnosis" },
      ],
    }),
    sec("s2", "wbcs", "White blood cells are adequate in number with mild neutrophilia."),
    sec("s3", "platelets", "Platelets are adequate on smear."),
    sec("s4", "diagnosis", "Microcytic hypochromic anaemia, suggestive of iron deficiency."),
    sec("s5", "note", ""),
  ];
  const queue = [
    { id: "c-test", biopsy_no: "PBF 361/26", heard_biopsy_no: null, specimen_label: "Peripheral smear", report_type: "peripheral_smear", status: "to_review", created_at: now, filled: 4, total: 4, sent_at: null, approved_at: null, is_test: true, archived: false, toReview: 1 },
    { id: "c-2", biopsy_no: "B996/26", heard_biopsy_no: null, specimen_label: "Gall bladder", report_type: "histopathology", status: "sent", created_at: now, filled: 5, total: 5, sent_at: now, approved_at: now, is_test: false, archived: false, toReview: 0 },
  ];
  return (
    <CaseView
      caseInfo={{ id: "c-test", biopsy_no: "PBF 361/26", specimen_label: "Peripheral smear", status: "to_review", edited_after_sending: false, report_type: "peripheral_smear", is_test: true }}
      sections={sections}
      unplaced={[]}
      memberNames={{ "u-test": "Dr Test" }}
      canReview
      currentUserId="u-test"
      queue={queue}
      labName="Made-up Test Lab"
      blankOptions={{}}
      correctionData={{ vocabulary: ["anaemia", "neutrophilia"], pastCorrections: [] }}
    />
  );
}

// The internal "Weekly edit summary" panel with MADE-UP counts (no report text).
export function WeeklyEditSummaryPreview() {
  const iso = (daysAgo: number) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    const dow = (d.getDay() + 6) % 7; // Monday = 0
    d.setDate(d.getDate() - dow);
    return d.toISOString().slice(0, 10);
  };
  return (
    <WeeklyEditSummary
      sinceDays={7}
      topSections={[
        { section_key: "microscopy", edits: 9 },
        { section_key: "diagnosis", edits: 5 },
        { section_key: "macroscopy", edits: 3 },
      ]}
      topCorrections={[
        { from: "cyst", to: "cysts", count: 4 },
        { from: "benign", to: "benign-appearing", count: 3 },
        { from: "6mm", to: "6 mm", count: 2 },
      ]}
      weeks={[
        { week: iso(21), cases: 11, sections_dictated: 48, sections_unchanged: 39 },
        { week: iso(14), cases: 14, sections_dictated: 60, sections_unchanged: 52 },
        { week: iso(7), cases: 9, sections_dictated: 40, sections_unchanged: 36 },
        { week: iso(0), cases: 6, sections_dictated: 26, sections_unchanged: 23 },
      ]}
    />
  );
}

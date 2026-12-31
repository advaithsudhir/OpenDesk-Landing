import { PAP_MISHEARINGS, papKeyterms, papReference, papSafetyTerms } from "../knowledge/cytology";
import type { ReportType, StandardPhrase } from "./types";

// Pap smear (cervical cytology, Bethesda 2014), matched to the lab's real
// reports: four sections — Clinical details, Nature of specimen, Microscopy,
// Diagnosis — the number written "C26-582", and a one-tap normal fill (with
// Undo) for the common satisfactory / NILM result. The tool never chooses a
// Bethesda category. The Diagnosis always ends with "(The Bethesda system
// 2014)".

const BETHESDA_FOOTER = "(The Bethesda system 2014)";

const NORMAL = {
  specimen: "Cervical smear.",
  microscopy:
    "Satisfactory for evaluation. Smear shows predominantly sheets as well as scattered superficial and intermediate squamous cells. Negative for intra epithelial lesion or malignancy.",
  diagnosis: [
    "Satisfactory for evaluation.",
    "Transformation zone component is present.",
    "Negative for Intraepithelial lesion or Malignancy.",
    BETHESDA_FOOTER,
  ].join("\n"),
};

const STANDARD_PHRASES: StandardPhrase[] = [
  { text: NORMAL.specimen, section: "nature_of_specimen" },
  { text: NORMAL.microscopy, section: "microscopy" },
  // Standard extra Diagnosis lines — offered as suggestions only, never added
  // on their own. "(The Bethesda system 2014)" is kept as the last line.
  { text: "Reactive cellular changes associated with inflammation present.", section: "diagnosis" },
  { text: "Atrophic smear pattern.", section: "diagnosis" },
  { text: "Transformation zone component is absent.", section: "diagnosis" },
];

export const papSmear: ReportType = {
  id: "pap_smear",
  name: "Pap smear",
  shortName: "Pap",
  pickerSubtitle: "Cervical cytology",

  reportNoun: "cervical (Pap) smear report",

  sections: [
    { key: "clinical_details", label: "Clinical details", order: 1 },
    { key: "nature_of_specimen", label: "Nature of specimen", order: 2 },
    { key: "microscopy", label: "Microscopy", order: 3 },
    { key: "diagnosis", label: "Diagnosis", order: 4, bold: true },
  ],

  groups: [{ title: "Pap smear", keys: ["clinical_details", "nature_of_specimen", "microscopy", "diagnosis"] }],

  headings: {
    clinical_details: {
      strong: ["clinical details", "clinical history", "clinical"],
      startOnly: ["history"],
      sentence: [],
    },
    nature_of_specimen: {
      // "cervical smear" is the specimen content, not just a label, so it is a
      // sentence heading (kept in the text) — it must never be dropped.
      strong: ["nature of specimen", "specimen"],
      startOnly: ["conventional", "liquid-based", "liquid based"],
      sentence: ["cervical smear"],
    },
    microscopy: {
      // "smears show" / "smear shows" are NOT headings (removing them would
      // strip the subject). The Microscopy boundary is the FIRST "Satisfactory
      // for evaluation." (orderedSentenceHeadings); the second begins Diagnosis.
      strong: ["microscopy", "cytology"],
      startOnly: [],
      sentence: [],
    },
    diagnosis: {
      strong: ["diagnosis", "interpretation", "impression", "result"],
      startOnly: ["opinion", "conclusion", "category"],
      sentence: [],
    },
  },

  meaningClues: {
    clinical_details: ["known case of", "presenting with", "clinical history", "parity", "menstrual"],
    nature_of_specimen: ["cervical smear", "conventional smear", "liquid-based", "pap smear received"],
    microscopy: ["squamous cells", "superficial and intermediate squamous cells", "parabasal cells", "koilocytes", "metaplastic cells", "endocervical cells", "reactive cellular changes", "reactive changes", "mild nucleomegaly", "dense cytoplasmic eosinophilia", "vacuolations", "neutrophilic infiltrate", "admixed with blood", "atrophy", "smear shows"],
    diagnosis: ["satisfactory for evaluation", "transformation zone component", "negative for intraepithelial lesion", "reactive cellular changes associated with inflammation", "atrophic smear pattern", "NILM", "ASC-US", "ASC-H", "LSIL", "HSIL", "AGC", "AIS", "the bethesda system"],
  },

  formattingRules: [
    "NEVER choose, add or change a Bethesda category (NILM, ASC-US, ASC-H, LSIL, HSIL, AGC, AIS) or the verdict words benign, atypical, suspicious or malignant. Place only what the doctor said. If a finding sounds like a different category, leave it as said and let it be flagged.",
    "Never turn one category into another (LSIL ↔ HSIL, ASC-US ↔ ASC-H, negative ↔ positive). Keep the exact letters and grade dictated.",
    "Diagnosis: \"(The Bethesda system 2014)\" is added automatically as the last line — do not write it yourself and never place any line after it. Drop a lead-in like \"Diagnosis\" / \"Interpretation\". If nothing was dictated for the diagnosis, leave it empty — do not infer one.",
    "Keep each diagnosis statement as its own sentence; never merge one into the previous sentence. Lines such as \"Negative for intraepithelial lesion or malignancy.\", \"Transformation zone component is present.\" / \"… is absent.\", \"Reactive cellular changes associated with inflammation present.\" and \"Atrophic smear pattern.\" each stand alone.",
    "Keep the subject at the start of a microscopy sentence: \"Smear shows …\", \"Smears show …\". Never shorten it to a fragment.",
    "Keep medical phrasing exactly as dictated — including \"per vaginum\" — and use UK/Indian spelling (haemorrhage, oesophagus). Never reword these.",
    "Keep every organism and qualifier exactly as dictated; do not add an organism or finding that was not said.",
  ],

  sttContext: "Cervical (Pap) smear report dictation, Bethesda 2014, gynaecological cytology, Indian English.",
  sttSectionContext: {
    clinical_details: "Pap smear clinical details and history, Indian English.",
    nature_of_specimen: "Pap smear nature of specimen (cervical smear, conventional or liquid-based), Indian English.",
    microscopy: "Pap smear microscopy: superficial, intermediate and parabasal squamous cells, endocervical cells, reactive changes, koilocytes, Indian English.",
    diagnosis: "Pap smear diagnosis, Bethesda 2014 category (NILM, ASC-US, ASC-H, LSIL, HSIL, AGC, AIS) kept as dictated, Indian English.",
  },

  commonMishearings: PAP_MISHEARINGS,

  numberLabel: "Cytology No.",
  numberFormat: "cytology",
  numberPrefix: "C",
  numberHint: "e.g. C26-582",
  subjectSuffix: " – Pap smear",
  sttKeyterms: papKeyterms(),
  segmenterReference: papReference(),
  cleanerReference: papReference(),
  safetyTerms: papSafetyTerms(),
  standardPhrases: STANDARD_PHRASES,
  normalFill: { nature_of_specimen: NORMAL.specimen, microscopy: NORMAL.microscopy, diagnosis: NORMAL.diagnosis },
  requireDictated: ["diagnosis"],

  // The FIRST "Satisfactory for evaluation." begins Microscopy; the SECOND
  // begins Diagnosis, so everything after it falls under Diagnosis.
  orderedSentenceHeadings: [{ phrase: "satisfactory for evaluation", sections: ["microscopy", "diagnosis"] }],
  // Every Pap diagnosis ends with the Bethesda 2014 footer, added automatically
  // (treated as "said", so it never trips a not-dictated / added / number flag).
  autoAppend: [{ section: "diagnosis", line: BETHESDA_FOOTER }],
  categoryRomanNumerals: true,
};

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
  pickerSubtitle: "Cervical cytology (Bethesda)",
  optIn: true, // preview: shown only to labs that switch it on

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
      strong: ["nature of specimen", "specimen"],
      startOnly: ["conventional", "liquid-based", "liquid based", "cervical smear"],
      sentence: [],
    },
    microscopy: {
      strong: ["microscopy", "cytology", "smears show", "smear shows"],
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
    diagnosis: ["satisfactory for evaluation", "transformation zone component", "negative for intraepithelial lesion", "NILM", "ASC-US", "ASC-H", "LSIL", "HSIL", "AGC", "AIS", "the bethesda system"],
  },

  formattingRules: [
    "NEVER choose, add or change a Bethesda category (NILM, ASC-US, ASC-H, LSIL, HSIL, AGC, AIS) or the verdict words benign, atypical, suspicious or malignant. Place only what the doctor said. If a finding sounds like a different category, leave it as said and let it be flagged.",
    "Never turn one category into another (LSIL ↔ HSIL, ASC-US ↔ ASC-H, negative ↔ positive). Keep the exact letters and grade dictated.",
    "Diagnosis: keep \"(The Bethesda system 2014)\" as the last line of the diagnosis; never remove it and never place any line after it. Drop a lead-in like \"Diagnosis\" / \"Interpretation\". If nothing was dictated for the diagnosis, leave it empty — do not infer one.",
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
};

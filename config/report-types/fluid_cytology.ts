import { FLUID_MISHEARINGS, fluidKeyterms, fluidReference, fluidSafetyTerms } from "../knowledge/cytology";
import type { ReportType, StandardPhrase } from "./types";

// Fluid cytology (pleural, ascitic, pericardial, CSF, urine, BAL). PLACEHOLDER
// wording; real samples will refine it. A one-tap "Negative for malignancy"
// normal fill (with Undo) covers the common benign effusion.

const NORMAL = {
  microscopy:
    "Smears are moderately cellular and show reactive mesothelial cells, lymphocytes and macrophages against a proteinaceous background. No atypical or malignant cells are seen.",
  impression: "Negative for malignancy.",
};

const STANDARD_PHRASES: StandardPhrase[] = [
  { text: NORMAL.microscopy, section: "microscopy" },
  { text: "No atypical or malignant cells are seen.", section: "microscopy" },
  { text: NORMAL.impression, section: "impression" },
];

export const fluidCytology: ReportType = {
  id: "fluid_cytology",
  name: "Fluid cytology",
  shortName: "Fluid",
  pickerSubtitle: "Pleural, ascitic, CSF, urine…",
  optIn: true, // preview: shown only to labs that switch it on

  reportNoun: "body fluid cytology report",

  sections: [
    { key: "clinical_details", label: "Clinical details", order: 1 },
    { key: "specimen", label: "Specimen", order: 2 },
    { key: "microscopy", label: "Microscopy", order: 3 },
    { key: "impression", label: "Impression", order: 4, bold: true },
  ],

  groups: [{ title: "Fluid cytology", keys: ["clinical_details", "specimen", "microscopy", "impression"] }],

  headings: {
    clinical_details: {
      strong: ["clinical details", "clinical history", "clinical"],
      startOnly: ["history"],
      sentence: [],
    },
    specimen: {
      strong: ["specimen", "nature of specimen", "sample"],
      startOnly: ["type", "volume", "colour", "color", "appearance"],
      sentence: [],
    },
    microscopy: {
      strong: ["microscopy", "cytology", "smears show", "smear shows"],
      startOnly: [],
      sentence: [],
    },
    impression: {
      strong: ["impression", "diagnosis", "final impression", "opinion"],
      startOnly: ["conclusion"],
      sentence: [],
    },
  },

  meaningClues: {
    clinical_details: ["known case of", "presenting with", "effusion", "clinical history"],
    specimen: ["pleural fluid", "ascitic fluid", "pericardial fluid", "cerebrospinal fluid", "urine", "bronchoalveolar lavage", "volume", "colour", "received"],
    microscopy: ["cellularity", "mesothelial cells", "reactive mesothelial cells", "lymphocytes", "neutrophils", "macrophages", "atypical cells", "malignant cells", "proteinaceous background", "smears show"],
    impression: ["negative for malignancy", "suggestive of", "consistent with", "positive for malignant cells", "features of"],
  },

  formattingRules: [
    "NEVER choose, add or change a verdict (negative for malignancy, atypical, suspicious, malignant) or a reporting category. Place only what the doctor said. If a finding sounds like it changes the verdict, leave it as said and let it be flagged.",
    "Keep every qualifier and finding exactly as dictated (reactive, atypical, haemorrhagic, mild/moderate/marked, and every negation). Never turn one verdict into another (negative ↔ positive, benign ↔ atypical).",
    "Impression: drop a lead-in like \"Impression\". If nothing was dictated for the impression, leave it empty — do not infer one.",
    "\"slash\" between two words becomes \"/\" with no spaces, keeping both words.",
  ],

  sttContext: "Body fluid cytology report dictation (pleural, ascitic, pericardial, CSF, urine, BAL), pathology, Indian English.",
  sttSectionContext: {
    clinical_details: "Fluid cytology clinical details and history, Indian English.",
    specimen: "Fluid specimen type, volume, colour and appearance, Indian English.",
    microscopy: "Fluid cytology microscopy: cellularity, mesothelial cells, lymphocytes, macrophages, atypical or malignant cells, Indian English.",
    impression: "Fluid cytology impression, Indian English.",
  },

  commonMishearings: FLUID_MISHEARINGS,

  numberLabel: "Fluid No.",
  numberFormat: "smear",
  numberPrefix: "FC",
  numberHint: "e.g. FC 123/26",
  subjectSuffix: " – Fluid cytology",
  sttKeyterms: fluidKeyterms(),
  segmenterReference: fluidReference(),
  cleanerReference: fluidReference(),
  safetyTerms: fluidSafetyTerms(),
  standardPhrases: STANDARD_PHRASES,
  normalFill: { microscopy: NORMAL.microscopy, impression: NORMAL.impression },
  requireDictated: ["impression"],
};

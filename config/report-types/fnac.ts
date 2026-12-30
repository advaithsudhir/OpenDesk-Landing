import { FNAC_MISHEARINGS, fnacKeyterms, fnacReference, fnacSafetyTerms } from "../knowledge/cytology";
import type { ReportType, StandardPhrase } from "./types";

// Fine needle aspiration cytology (FNAC). PLACEHOLDER wording; real samples
// will refine it. FNAC has no single "normal", so there is NO one-tap fill —
// the Cleaner offers these canonical sentences when a dictated sentence means
// exactly the same, and the doctor dictates the impression and category.

const STANDARD_PHRASES: StandardPhrase[] = [
  { text: "Smears are adequately cellular.", section: "microscopy" },
  { text: "Smears show benign follicular cells arranged in monolayered sheets admixed with colloid and lymphocytes.", section: "microscopy" },
  { text: "No atypical or malignant cells are seen.", section: "microscopy" },
  { text: "Negative for malignancy.", section: "impression" },
];

export const fnac: ReportType = {
  id: "fnac",
  name: "FNAC",
  shortName: "FNAC",
  pickerSubtitle: "Fine needle aspiration",
  optIn: true, // preview: shown only to labs that switch it on

  reportNoun: "fine needle aspiration cytology report",

  sections: [
    { key: "clinical_details", label: "Clinical details", order: 1 },
    { key: "site_specimen", label: "Site / nature of specimen", order: 2 },
    { key: "microscopy", label: "Microscopy", order: 3 },
    { key: "impression", label: "Impression / diagnosis", order: 4, bold: true },
  ],

  groups: [{ title: "FNAC", keys: ["clinical_details", "site_specimen", "microscopy", "impression"] }],

  headings: {
    clinical_details: {
      strong: ["clinical details", "clinical history", "clinical"],
      startOnly: ["history"],
      sentence: [],
    },
    site_specimen: {
      strong: ["site and nature of specimen", "nature of specimen", "site of lesion"],
      startOnly: ["site", "specimen", "aspirate", "procedure", "number of passes"],
      sentence: [],
    },
    microscopy: {
      strong: ["microscopy", "cytology", "smears show", "smear shows"],
      startOnly: ["aspirate shows"],
      sentence: [],
    },
    impression: {
      strong: ["impression", "diagnosis", "final impression", "final diagnosis"],
      startOnly: ["opinion", "conclusion", "category"],
      sentence: [],
    },
  },

  meaningClues: {
    clinical_details: ["known case of", "presenting with", "swelling", "duration", "clinical history"],
    site_specimen: ["aspirated from", "fnac from", "number of passes", "aspirate was", "gauge needle"],
    microscopy: ["cellularity", "follicular cells", "colloid", "lymphocytes", "Hürthle cells", "epithelioid cells", "ductal cells", "myoepithelial cells", "smears show"],
    impression: ["suggestive of", "consistent with", "category", "Bethesda", "Milan", "Yokohama", "features of"],
  },

  formattingRules: [
    "NEVER choose, add or change a diagnostic category (Bethesda, Milan, Yokohama) or the verdict words benign, atypical, suspicious or malignant. Place only what the doctor said. If something sounds like a different category, leave it as said and let it be flagged.",
    "Keep every qualifier and finding exactly as dictated (cellular, scant, adequate, atypical, suspicious, reactive, and every negation). Never turn one category or verdict into another.",
    "Impression / diagnosis: drop a lead-in like \"Impression\" / \"Final diagnosis\". If nothing was dictated for the impression, leave it empty — do not infer one.",
    "\"slash\" between two words becomes \"/\" with no spaces, keeping both words.",
  ],

  sttContext: "Fine needle aspiration cytology (FNAC) report dictation, pathology, Indian English.",
  sttSectionContext: {
    clinical_details: "FNAC clinical details and history, Indian English.",
    site_specimen: "FNAC site, procedure, number of passes and aspirate appearance, Indian English.",
    microscopy: "FNAC microscopy: cellularity, follicular cells, colloid, lymphocytes, epithelioid cells, atypical cells, Indian English.",
    impression: "FNAC impression / diagnosis and category (Bethesda, Milan, Yokohama), Indian English.",
  },

  commonMishearings: FNAC_MISHEARINGS,

  numberLabel: "FNAC No.",
  numberFormat: "smear",
  numberPrefix: "FNAC",
  numberHint: "e.g. FNAC 123/26",
  subjectSuffix: " – FNAC",
  sttKeyterms: fnacKeyterms(),
  segmenterReference: fnacReference(),
  cleanerReference: fnacReference(),
  safetyTerms: fnacSafetyTerms(),
  standardPhrases: STANDARD_PHRASES,
  // No normalFill: FNAC has no single normal report.
  requireDictated: ["impression"],
};

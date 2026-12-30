import { PAP_MISHEARINGS, papKeyterms, papReference, papSafetyTerms } from "../knowledge/cytology";
import type { ReportType, StandardPhrase } from "./types";

// Pap smear (cervical cytology, Bethesda 2014). PLACEHOLDER wording; real
// samples will refine it. A one-tap normal fill (with Undo) sets the common
// satisfactory / NILM result. The tool never chooses a Bethesda category.

const NORMAL = {
  adequacy: "Satisfactory for evaluation. Transformation zone component present.",
  interpretation: "Negative for intraepithelial lesion or malignancy (NILM).",
};

const STANDARD_PHRASES: StandardPhrase[] = [
  { text: NORMAL.adequacy, section: "adequacy" },
  { text: "Unsatisfactory for evaluation.", section: "adequacy" },
  { text: NORMAL.interpretation, section: "interpretation" },
  { text: "No organisms identified.", section: "organisms" },
];

export const papSmear: ReportType = {
  id: "pap_smear",
  name: "Pap smear",
  shortName: "Pap",
  pickerSubtitle: "Cervical cytology (Bethesda)",
  optIn: true, // preview: shown only to labs that switch it on

  reportNoun: "cervical (Pap) smear report",

  sections: [
    { key: "specimen_type", label: "Specimen type", order: 1 },
    { key: "adequacy", label: "Specimen adequacy", order: 2 },
    { key: "microscopy", label: "Microscopy", order: 3 },
    { key: "interpretation", label: "Interpretation", order: 4, bold: true },
    { key: "organisms", label: "Organisms / other findings", order: 5 },
    { key: "recommendation", label: "Recommendation", order: 6 },
  ],

  groups: [{ title: "Pap smear", keys: ["specimen_type", "adequacy", "microscopy", "interpretation", "organisms", "recommendation"] }],

  headings: {
    specimen_type: {
      strong: ["specimen type", "specimen"],
      startOnly: ["conventional", "liquid-based", "liquid based"],
      sentence: [],
    },
    adequacy: {
      strong: ["specimen adequacy", "adequacy"],
      startOnly: ["satisfactory", "unsatisfactory", "transformation zone"],
      sentence: [],
    },
    microscopy: {
      strong: ["microscopy", "cytology", "smears show", "smear shows"],
      startOnly: [],
      sentence: [],
    },
    interpretation: {
      strong: ["interpretation", "impression", "diagnosis", "result"],
      startOnly: ["opinion", "conclusion", "category"],
      sentence: [],
    },
    organisms: {
      strong: ["organisms", "other findings", "organisms and other findings"],
      startOnly: ["infection"],
      sentence: [],
    },
    recommendation: {
      strong: ["recommendation", "advice", "note", "comment"],
      startOnly: [],
      sentence: [],
    },
  },

  meaningClues: {
    specimen_type: ["conventional smear", "liquid-based", "pap smear received"],
    adequacy: ["satisfactory for evaluation", "unsatisfactory", "transformation zone", "endocervical cells", "obscuring", "air drying"],
    microscopy: ["squamous cells", "koilocytes", "metaplastic cells", "endocervical cells", "reactive cellular changes", "atrophy", "smears show"],
    interpretation: ["NILM", "negative for intraepithelial lesion", "ASC-US", "ASC-H", "LSIL", "HSIL", "AGC", "AIS", "suggestive of"],
    organisms: ["Trichomonas", "Candida", "bacterial vaginosis", "clue cells", "Actinomyces", "herpes simplex virus"],
    recommendation: ["repeat", "follow up", "colposcopy", "clinical correlation", "HPV testing"],
  },

  formattingRules: [
    "NEVER choose, add or change a Bethesda category (NILM, ASC-US, ASC-H, LSIL, HSIL, AGC, AIS) or the verdict words benign, atypical, suspicious or malignant. Place only what the doctor said. If a finding sounds like a different category, leave it as said and let it be flagged.",
    "Never turn one category into another (LSIL ↔ HSIL, ASC-US ↔ ASC-H, negative ↔ positive). Keep the exact letters and grade dictated.",
    "Interpretation: drop a lead-in like \"Interpretation\" / \"Result\". If nothing was dictated for the interpretation, leave it empty — do not infer one.",
    "Keep every organism and qualifier exactly as dictated; do not add an organism that was not said.",
  ],

  sttContext: "Cervical (Pap) smear report dictation, Bethesda 2014, gynaecological cytology, Indian English.",
  sttSectionContext: {
    specimen_type: "Pap smear specimen type (conventional or liquid-based), Indian English.",
    adequacy: "Pap smear specimen adequacy, transformation zone, obscuring factors, Indian English.",
    microscopy: "Pap smear microscopy: squamous and glandular cells, koilocytes, metaplastic cells, reactive changes, Indian English.",
    interpretation: "Pap smear interpretation, Bethesda 2014 category (NILM, ASC-US, ASC-H, LSIL, HSIL, AGC, AIS), Indian English.",
    organisms: "Pap smear organisms and other findings (Trichomonas, Candida, bacterial vaginosis, Actinomyces, herpes), Indian English.",
    recommendation: "A short recommendation on a Pap smear report, Indian English.",
  },

  commonMishearings: PAP_MISHEARINGS,

  numberLabel: "Pap No.",
  numberFormat: "smear",
  numberPrefix: "PAP",
  numberHint: "e.g. PAP 123/26",
  subjectSuffix: " – Pap smear",
  sttKeyterms: papKeyterms(),
  segmenterReference: papReference(),
  cleanerReference: papReference(),
  safetyTerms: papSafetyTerms(),
  standardPhrases: STANDARD_PHRASES,
  normalFill: { adequacy: NORMAL.adequacy, interpretation: NORMAL.interpretation },
  optionalSections: ["recommendation"],
  requireDictated: ["interpretation"],
};

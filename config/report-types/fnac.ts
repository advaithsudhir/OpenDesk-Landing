import { FNAC_MISHEARINGS, fnacKeyterms, fnacReference, fnacSafetyTerms } from "../knowledge/cytology";
import type { ReportType, StandardPhrase } from "./types";

// Fine needle aspiration cytology (FNAC), matched to the lab's real reports:
// three sections — Specimen, Microscopy, Diagnosis — the number written
// "FN 198/26", and a Diagnosis that usually starts "Suggestive of …". FNAC has
// no single "normal", so there is NO one-tap fill — the Cleaner offers these
// canonical sentences when a dictated sentence means exactly the same, and the
// doctor dictates the diagnosis and (where used) the category.

const STANDARD_PHRASES: StandardPhrase[] = [
  { text: "Smears are adequately cellular.", section: "microscopy" },
  { text: "Smears show benign follicular cells arranged in monolayered sheets admixed with colloid and lymphocytes.", section: "microscopy" },
  { text: "No atypical or malignant cells are seen.", section: "microscopy" },
];

export const fnac: ReportType = {
  id: "fnac",
  name: "FNAC",
  shortName: "FNAC",
  pickerSubtitle: "Fine needle aspiration",

  reportNoun: "fine needle aspiration cytology report",

  sections: [
    { key: "specimen", label: "Specimen", order: 1 },
    { key: "microscopy", label: "Microscopy", order: 2 },
    { key: "diagnosis", label: "Diagnosis", order: 3, bold: true },
  ],

  groups: [{ title: "FNAC", keys: ["specimen", "microscopy", "diagnosis"] }],

  headings: {
    specimen: {
      // "fnac" is specimen content ("FNAC thyroid nodule right lobe"), not just
      // a label — a sentence heading so the whole line is kept, never dropped.
      strong: ["specimen", "site and nature of specimen", "nature of specimen", "site of lesion"],
      startOnly: ["site", "aspirate", "procedure", "number of passes"],
      sentence: ["fnac"],
    },
    microscopy: {
      // "smears show" / "smear shows" are NOT headings: removing them would
      // strip the subject ("Moderately cellular smears show …" → a fragment).
      // The Microscopy boundary is the first "Satisfactory for evaluation."
      // (orderedSentenceHeadings) and the meaning clues below.
      strong: ["microscopy", "cytology"],
      startOnly: ["aspirate shows"],
      sentence: [],
    },
    diagnosis: {
      strong: ["diagnosis", "impression", "final diagnosis", "final impression"],
      startOnly: ["opinion", "conclusion", "category", "suggestive of"],
      sentence: [],
    },
  },

  meaningClues: {
    specimen: ["fnac from", "aspirated from", "number of passes", "aspirate was", "gauge needle", "left lobe", "right lobe", "lymph node"],
    microscopy: ["cellularity", "follicular cells", "thyroid follicular epithelial cells", "colloid", "thin colloid", "lymphocytes", "mature lymphocytes", "plasma cells", "histiocytes", "tingible body macrophages", "Hürthle cells", "epithelioid cells", "nuclear crowding and overlapping", "smears show"],
    diagnosis: ["suggestive of", "consistent with", "category", "TBSRTC", "Bethesda", "FLUS", "Milan", "Yokohama", "features of"],
  },

  formattingRules: [
    "NEVER choose, add or change a diagnostic category (TBSRTC / Bethesda, Milan, Yokohama) or the verdict words benign, atypical, suspicious or malignant. Place only what the doctor said. If something sounds like a different category, leave it as said and let it be flagged.",
    "Keep the doctor's own terminology exactly as dictated — including older or lab-specific terms such as FLUS and a category line like \"TBSRTC Category III\". Never modernise, expand or rephrase a category or its abbreviation.",
    "The ONLY change allowed to a category line is its display: write the category number in Roman numerals with a capitalised \"Category\" — \"TBSRTC category two\" → \"TBSRTC Category II\", \"Bethesda category 3\" → \"Bethesda Category III\". Never change the system name or the number's value.",
    "Keep every qualifier and finding exactly as dictated (cellular, scant, adequate, atypical, suspicious, reactive, and every negation). Never turn one category or verdict into another.",
    "Keep the subject at the start of a microscopy sentence: \"Smear shows …\", \"Smears show …\", \"Moderately cellular smears show …\". Never shorten it to a fragment (never \"Shows …\" or \"Sheets and clusters …\").",
    "Keep medical phrasing exactly as said and use UK/Indian spelling: \"colloid\" stays singular as dictated, \"goitre\" (not goiter), haemorrhage, oesophagus. Never reword these.",
    "Diagnosis: a dictated diagnosis usually starts \"Suggestive of …\"; keep it, and keep it as its own sentence (never merge it into the previous finding). Drop a lead-in like \"Diagnosis\" / \"Impression\". If nothing was dictated for the diagnosis, leave it empty — do not infer one.",
    "\"slash\" between two words becomes \"/\" with no spaces, keeping both words.",
  ],

  sttContext: "Fine needle aspiration cytology (FNAC) report dictation, pathology, Indian English.",
  sttSectionContext: {
    specimen: "FNAC specimen: site aspirated, number of passes and aspirate appearance (e.g. FNAC thyroid nodule left lobe, FNAC lymph node), Indian English.",
    microscopy: "FNAC microscopy: cellularity, follicular cells, colloid, lymphoid cells, epithelioid cells, atypical cells, Indian English.",
    diagnosis: "FNAC diagnosis starting \"Suggestive of …\" and a category (TBSRTC, FLUS, Milan, Yokohama) kept as dictated, Indian English.",
  },

  commonMishearings: FNAC_MISHEARINGS,

  numberLabel: "FNAC No.",
  numberFormat: "smear",
  numberPrefix: "FN",
  numberHint: "e.g. FN 198/26",
  subjectSuffix: " – FNAC",
  sttKeyterms: fnacKeyterms(),
  segmenterReference: fnacReference(),
  cleanerReference: fnacReference(),
  safetyTerms: fnacSafetyTerms(),
  standardPhrases: STANDARD_PHRASES,
  // No normalFill: FNAC has no single normal report.
  requireDictated: ["diagnosis"],

  // "Satisfactory for evaluation." begins Microscopy (FNAC has one occurrence).
  orderedSentenceHeadings: [{ phrase: "satisfactory for evaluation", sections: ["microscopy"] }],
  // Category numbers shown in Roman numerals ("TBSRTC category two" → "… Category II").
  categoryRomanNumerals: true,
  // The case label comes from the Specimen line ("FNAC thyroid nodule right lobe").
  labelSection: "specimen",
};

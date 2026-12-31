import { COMPOUND_TERMS, detectSpecimen, MISHEARINGS, packKeyterms, referenceVocabulary } from "../knowledge/histopathology";
import type { ReportType } from "./types";

const ref = referenceVocabulary();

/** Words that start a specimen description ("core biopsy", "excision of …"). */
const SPECIMEN_STARTS = [
  "core", "cores", "biopsy", "excision", "excisional", "incision", "incisional", "punch", "trucut", "needle", "wide",
  "resection", "radical", "total", "partial", "mastectomy", "lumpectomy", "appendix", "appendicectomy",
  "cholecystectomy", "gall", "ray", "amputation", "skin", "endometrial", "cervical", "polyp", "lymph", "uterus",
  "hysterectomy", "curettings", "fragments",
];

export const histopathology: ReportType = {
  id: "histopathology",
  name: "Histopathology",
  shortName: "Histo",
  pickerSubtitle: "Biopsy / tissue",
  reportNoun: "histopathology report",

  sections: [
    { key: "clinical_details", label: "Clinical details", order: 1 },
    { key: "nature_of_specimen", label: "Nature of specimen", order: 2 },
    { key: "macroscopy", label: "Macroscopy", order: 3 },
    { key: "microscopy", label: "Microscopy", order: 4 },
    { key: "diagnosis", label: "Diagnosis", order: 5, bold: true },
  ],

  // The first group is the grossing stage: on a later dictation into an
  // existing case it is off-limits unless the doctor says its heading.
  groups: [
    { title: "Grossing", keys: ["clinical_details", "nature_of_specimen", "macroscopy"] },
    { title: "Microscopy", keys: ["microscopy", "diagnosis"] },
  ],

  headings: {
    clinical_details: {
      strong: ["clinical details", "clinical history"],
      startOnly: ["history", "clinical", "complaint"],
      sentence: ["clinically"],
    },
    nature_of_specimen: {
      strong: ["nature of specimen", "specimen type"],
      startOnly: ["specimen", "sample", "received"],
      sentence: [],
      labelIfFollowedBy: { words: ["specimen"], followers: SPECIMEN_STARTS },
    },
    macroscopy: {
      // "macroscope": a common speech-to-text mishearing of "macroscopy".
      strong: ["macroscopy", "macroscope", "macroscopic examination", "gross description", "gross examination"],
      startOnly: ["macroscopic", "gross"],
      sentence: ["grossly"],
      splitBefore: [
        "received in formalin", "received in saline", "received fresh", "received multiple", "received a single",
        "received a", "received one", "received two", "received three", "received four", "received five",
      ],
    },
    microscopy: {
      strong: ["microscopy", "microscope", "microscopic examination"],
      startOnly: ["microscopic", "micro", "histology"],
      sentence: ["sections show", "section shows", "sections shows", "section show", "sections studied"],
    },
    diagnosis: {
      strong: ["final diagnosis", "impression"],
      startOnly: ["diagnosis", "opinion", "conclusion"],
      sentence: [],
    },
  },

  meaningClues: {
    clinical_details: [
      "symptoms", "history", "duration of complaints", "known case of", "k/c/o", "c/o", "complaints of",
      "a clinical diagnosis given as the reason for the biopsy", "a single disease name said first, before the specimen",
    ],
    nature_of_specimen: [
      "just the name of what was sent, e.g. \"skin biopsy\", \"core biopsy, left breast\", \"excision biopsy of right third toe swelling\"",
    ],
    macroscopy: [
      "measurements of the specimen", "\"received in formalin …\"", "\"cut section\", \"c/s\"", "serosa", "capsule",
      "mucosa as seen by eye", "colour and consistency", "bits", "tissue measuring", "cassettes", "blocks", "embedded",
    ],
    microscopy: [
      "\"sections show\", \"sections studied\"", "descriptions of cells and tissue layers", "infiltrate", "stroma",
      "epithelium", "glands", "dermis", "epidermis", "lymphocytes",
      "short negative findings such as \"No atypia.\" or \"No evidence of malignancy.\" (unless said after the diagnosis heading)",
    ],
    diagnosis: [
      "the final short statement naming a condition and its site, e.g. \"Epidermal inclusion cyst, right third toe.\"",
      "usually the last sentence of the microscopy dictation",
    ],
  },

  formattingRules: [
    "Compound colours are one word joined with a hyphen, never separated by a comma: \"grey black\" → \"grey-black\". Likewise grey-brown, grey-white, grey-tan, yellow-white, red-brown. \"gray\" → \"grey\".",
    "\"c/s\", \"C S\", \"c s\" (as an abbreviation) → \"cut section\". \"C/S grey white\" → \"Cut section grey-white.\"",
    "Ordinals stay as words: \"third toe\", \"second finger\", \"first metatarsal\" — never \"3rd toe\".",
    "Keep the subject when a lead word is a heading: never reduce \"Sections show a cyst…\" to \"Shows a cyst…\" or \"Received a specimen…\" to \"A specimen…\". If removing a label would leave a sentence starting with a bare verb, keep the subject (\"Sections show…\", \"The specimen shows…\").",
    "Keep compound medical terms as one word: \"ulceroproliferative\" (not \"ulcerative proliferative\" or \"ulcero proliferative\"), \"polypoidal\", \"fibrocollagenous\", \"fibrofatty\", \"fibromuscular\", \"haemorrhagic\". Do not split or hyphenate them.",
    "diagnosis section: one diagnosis per line. If the lab style in TEMPLATES uses \"- \" before additional lines, follow it.",
    "TNM staging is written \"pT3 N1b\": lowercase prefix (p/c/y/r), uppercase T/N/M, a space between the T, N and M groups, lowercase sub-letters — never \"PT3N1B\".",
  ],

  sttContext: "Histopathology grossing and microscopy dictation, Indian English.",
  sttSectionContext: {
    clinical_details: "Clinical details of a histopathology case, Indian English.",
    nature_of_specimen: "The nature of a histopathology specimen (e.g. excision biopsy, hysterectomy), Indian English.",
    macroscopy: "Gross description of a histopathology specimen: fragments, measurements, cut section, Indian English.",
    microscopy: "Microscopy findings of a histopathology case, Indian English.",
    diagnosis: "Histopathology diagnosis, Indian English.",
  },

  // From the shared knowledge pack (config/knowledge/histopathology).
  commonMishearings: MISHEARINGS,

  invertibleFindings: [
    {
      trigger: "\\bpolyp",
      suggestion: "Pseudopolyps",
      reason:
        'A lone "No polyps" is easy to mishear — "pseudopolyps" sounds almost the same. Please confirm which was dictated.',
    },
  ],

  numberLabel: "Biopsy number",
  numberHint: "e.g. B997/26",
  reportLayout: "stacked",
  sttKeyterms: packKeyterms(),
  detectContext: detectSpecimen,
  segmenterReference: [
    { title: "specimen types (nature_of_specimen)", words: ref.specimenTypes },
    { title: "grossing phrases (macroscopy)", words: ref.grossing },
    { title: "microscopy phrases", words: ref.microscopy },
  ],
  cleanerReference: [
    { title: "sites and position words", words: ref.sites },
    { title: "grossing phrases", words: ref.grossing },
    { title: "microscopy phrases", words: ref.microscopy },
    { title: "diagnosis names", words: ref.diagnoses },
  ],

  negativeFindings: {
    patterns: [
      "^no atypia\\.?$",
      "^no (?:evidence of )?(?:malignancy|granulomas?|dysplasia|neoplasm|atypia)\\.?$",
      "^negative for malignancy\\.?$",
    ],
    section: "microscopy",
    unlessUnder: "diagnosis",
  },

  // Compound terms the pack deliberately joins (ulceroproliferative, …): the
  // Checker must not flag the merge as a changed word.
  checkerCompoundTerms: COMPOUND_TERMS,
};

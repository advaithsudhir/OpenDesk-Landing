import {
  MISHEARINGS,
  SMEAR_SAFETY_TERMS,
  smearKeyterms,
  smearReference,
} from "../knowledge/haematology";
import type { ReportType, StandardPhrase } from "./types";

// The normal-smear wording, section by section. Used by the one-tap "Normal
// smear" fill and offered to the Cleaner as canonical phrases.
const NORMAL = {
  rbcs: "Red blood cells are normocytic and normochromic. Nucleated red blood cells and haemoparasites are not seen.",
  wbcs: "Total leukocyte count and differential count are within normal limits. Normal maturation of cells is noted. No abnormal or immature cells are seen.",
  platelets: "Adequate in number on smear examination.",
  diagnosis: "Peripheral smear appears to be within normal limits.",
};

const STANDARD_PHRASES: StandardPhrase[] = [
  { text: NORMAL.rbcs, section: "rbcs" },
  { text: "Nucleated red blood cells and haemoparasites are not seen.", section: "rbcs" },
  { text: "Haemoparasites are not seen.", section: "rbcs" },
  { text: NORMAL.wbcs, section: "wbcs" },
  { text: "No abnormal or immature cells are seen.", section: "wbcs" },
  { text: "No blast cells are identified.", section: "wbcs" },
  { text: NORMAL.platelets, section: "platelets" },
  { text: NORMAL.diagnosis, section: "diagnosis" },
];

export const peripheralSmear: ReportType = {
  id: "peripheral_smear",
  name: "Peripheral smear",
  shortName: "Smear",
  pickerSubtitle: "Blood smear (PBF)",
  reportNoun: "peripheral blood smear report",

  sections: [
    { key: "rbcs", label: "RBCs", order: 1 },
    { key: "wbcs", label: "WBCs", order: 2 },
    { key: "platelets", label: "Platelets", order: 3 },
    { key: "diagnosis", label: "Diagnosis", order: 4, bold: true },
    { key: "note", label: "Note", order: 5 },
  ],

  groups: [{ title: "Smear", keys: ["rbcs", "wbcs", "platelets", "diagnosis", "note"] }],

  headings: {
    // Only the bare abbreviations are "strong" (split even mid-sentence): the
    // spelled-out names appear inside findings ("nucleated red cells", "giant
    // platelets", "total leukocyte count within limits"), so they are
    // start-only — the AI decides, and the Cleaner removes them only when they
    // were used as a label. This stops a finding being cut in half.
    rbcs: {
      strong: ["rbcs", "rbc"],
      startOnly: ["red blood cells", "red cells", "red blood cell", "red cell", "erythrocytes"],
      sentence: [],
    },
    wbcs: {
      // "differential count" and "total leukocyte count" are findings, not
      // labels ("Differential count shows normal distribution.") — keep them in
      // the text, never strip them and restore a "White blood cells" subject.
      // They still place text in WBCs through the meaning clues below.
      strong: ["wbcs", "wbc"],
      startOnly: ["white blood cells", "white cells", "white blood cell", "white cell", "leukocytes", "leucocytes"],
      sentence: [],
    },
    platelets: {
      strong: [],
      startOnly: ["platelets", "platelet", "thrombocytes"],
      sentence: [],
    },
    diagnosis: {
      strong: ["impression", "final impression", "diagnosis", "final diagnosis"],
      startOnly: ["opinion", "conclusion"],
      sentence: [],
    },
    note: {
      strong: ["note", "comment", "advice", "remark"],
      startOnly: [],
      sentence: [],
    },
  },

  meaningClues: {
    rbcs: ["normocytic", "normochromic", "microcytic", "hypochromic", "macrocytic", "anisocytosis", "poikilocytosis", "nucleated red cells", "haemoparasites", "target cells", "schistocytes"],
    wbcs: ["total leukocyte count", "differential count", "leukocytosis", "leukopenia", "neutrophilia", "lymphocytosis", "eosinophilia", "reactive or atypical lymphocytes", "blast cells", "left shift", "maturation of cells"],
    platelets: ["adequate in number", "thrombocytopenia", "thrombocytosis", "giant platelets", "platelet clumps", "adequate on smear"],
    diagnosis: ["\"peripheral smear showing …\"", "the final impression naming the picture, e.g. anaemia type, leukocytosis, lymphocytosis", "within normal limits"],
    note: ["\"clinical correlation is advised\"", "advice to the clinician", "a comment that is not a finding"],
  },

  formattingRules: [
    "Keep every qualifier and finding exactly as dictated: atypical, reactive, immature, blast, left shift, relative/absolute, mild/moderate/severe/marked, many/numerous/few, toxic, and every negation. Never reduce \"reactive or atypical\" to just \"reactive\".",
    "Never leave a sentence starting with a bare verb (\"Are adequate…\", \"Shows mild leukocytosis\") or a bare \"Cells…\": the section name was said as a heading and its subject was dropped. Restore the subject so the sentence reads naturally — RBCs: \"Red blood cells are…\" or \"Nucleated red blood cells…\"; WBCs: \"White blood cells show…\" / \"The total leukocyte count…\"; Platelets: \"Platelets are…\". This is the one time you add words; keep every finding and qualifier unchanged. Once the subject is restored, apply the lab's standard wording if the sentence then means exactly the same.",
    "\"slash\" between two words becomes \"/\" with no spaces: \"reactive slash atypical\" → \"reactive/atypical\". Keep both words.",
    "Diagnosis (impression) section: drop a lead-in like \"Peripheral smear showing\" / \"Peripheral smear shows\" / \"Impression\". If the impression then names more than one finding (findings joined by \"and\", a comma or a semicolon), write them as a numbered list \"1. … 2. …\", one finding per line, keeping each finding's own qualifiers attached to it — e.g. \"mild leukocytosis and relative lymphocytosis with reactive/atypical lymphocytes\" becomes \"1. Mild leukocytosis.\" and \"2. Relative lymphocytosis with reactive/atypical lymphocytes.\" (the \"with reactive/atypical lymphocytes\" stays part of the second finding, not a third). A single finding is not numbered. Capitalise each finding and end it with a full stop. Never drop, add or merge a finding or a qualifier.",
    "Do NOT split a finding at a comma when what follows is a qualifier of the SAME finding — one that starts with \"likely\", \"suggestive of\", \"probably\", \"possibly\", \"most likely\", \"favouring\", \"in favour of\", \"consistent with\", \"query\" or \"?\". Keep it as one item: \"Microcytic hypochromic anaemia, likely iron deficiency.\" stays a single diagnosis (never \"1. Microcytic hypochromic anaemia. 2. Likely iron deficiency.\").",
    "Expand \"RBC\"/\"WBC\" to \"Red blood cells\"/\"White blood cells\" only at the start of a sentence, and only when using the lab's standard wording; otherwise keep what was said.",
  ],

  sttContext: "Peripheral blood smear report dictation, haematology, Indian English.",
  sttSectionContext: {
    rbcs: "Peripheral blood smear: red blood cell morphology (normocytic, normochromic, anisocytosis), Indian English.",
    wbcs: "Peripheral blood smear: white blood cell counts and morphology (leukocytosis, lymphocytosis, reactive or atypical lymphocytes, blasts), Indian English.",
    platelets: "Peripheral blood smear: platelet adequacy and morphology, Indian English.",
    diagnosis: "Peripheral blood smear impression / diagnosis, haematology, Indian English.",
    note: "A short note or advice on a peripheral smear report, Indian English.",
  },

  commonMishearings: MISHEARINGS,

  numberLabel: "P Smear No.",
  numberFormat: "smear",
  numberPrefix: "PBF",
  numberHint: "e.g. PBF 361/26",
  reportLayout: "two_column",
  subjectSuffix: " – Peripheral smear",
  sttKeyterms: smearKeyterms(),
  segmenterReference: smearReference(),
  cleanerReference: smearReference(),
  safetyTerms: SMEAR_SAFETY_TERMS,
  standardPhrases: STANDARD_PHRASES,
  normalFill: { rbcs: NORMAL.rbcs, wbcs: NORMAL.wbcs, platelets: NORMAL.platelets, diagnosis: NORMAL.diagnosis },
  optionalSections: ["note"],

  // "Impression" is often misheard as "in", gluing the impression onto the end
  // of the Platelets (or other) sentence. Split it back to Diagnosis only when
  // the clause clearly reads as an impression ("suggestive of" / "consistent
  // with"); "adequate in number", "reduced in size" etc. are left alone.
  impressionReattach: {
    cues: ["in"],
    signals: ["suggestive of", "suggestive off", "consistent with", "features of", "picture of"],
    stopAfter: ["number", "numbers", "count", "counts", "smear", "amount", "view", "nature", "cells", "morphology", "size", "range", "the", "a", "an", "both", "all", "keeping", "line", "lines", "favour", "favor"],
    section: "diagnosis",
  },

  // A bare diagnosis noun trailing RBCs / WBCs / Platelets after other content
  // ("… are adequate. Iron deficiency anaemia.") is offered as a one-tap move to
  // Diagnosis — never moved on its own.
  moveToDiagnosis: {
    nouns: [
      "anaemia", "anemia", "malaria", "leukocytosis", "leucocytosis", "leukopenia", "leucopenia",
      "thrombocytopenia", "thrombocytosis", "leukaemia", "leukemia", "lymphoma", "myeloma",
      "pancytopenia", "neutropenia", "neutrophilia", "eosinophilia", "lymphocytosis", "monocytosis",
      "deficiency",
    ],
    section: "diagnosis",
  },

  // Lead-ins the doctor dictates but we don't print at the start of the
  // impression; the Checker must not flag them as dropped words.
  impressionLeadIns: [
    "peripheral smear showing", "peripheral smear shows", "peripheral smear revealing", "peripheral smear reveals",
    "peripheral blood smear showing", "peripheral blood smear shows",
    "smear showing", "smear shows", "impression", "final impression",
  ],
};

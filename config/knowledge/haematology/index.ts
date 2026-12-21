// Haematology knowledge pack for peripheral blood smear reports, shared by all
// labs. Written from general medical knowledge, in our own words. Used ONLY to
// recognise and spell words (reference vocabulary for the Cleaner) and as
// speech-to-text keyterms. It must never add a finding the doctor didn't say.

export type Mishearing = { pattern: string; suggestion: string; reason: string };

/** RBC morphology and related terms. */
export const RBC_TERMS = [
  "normocytic", "normochromic", "microcytic", "hypochromic", "macrocytic",
  "anisocytosis", "poikilocytosis", "anisopoikilocytosis", "target cells",
  "schistocytes", "spherocytes", "elliptocytes", "tear drop cells", "pencil cells",
  "nucleated red blood cells", "nucleated red cells", "basophilic stippling",
  "rouleaux", "polychromasia", "haemoparasites", "malarial parasites", "ring forms",
];

/** WBC morphology and counts. */
export const WBC_TERMS = [
  "total leukocyte count", "differential count", "leukocytosis", "leukopenia",
  "neutrophilia", "neutropenia", "lymphocytosis", "lymphopenia", "eosinophilia",
  "monocytosis", "basophilia", "reactive lymphocytes", "atypical lymphocytes",
  "blasts", "blast cells", "left shift", "toxic granules", "toxic granulation",
  "Dohle bodies", "band forms", "immature cells", "promyelocytes", "myelocytes",
  "metamyelocytes", "normal maturation",
];

/** Platelet morphology and counts. */
export const PLATELET_TERMS = [
  "thrombocytopenia", "thrombocytosis", "giant platelets", "platelet clumps",
  "adequate", "adequate in number", "reduced", "increased on smear",
];

/** Short haematology impressions / diagnoses. */
export const SMEAR_DIAGNOSES = [
  "normocytic normochromic anaemia", "microcytic hypochromic anaemia",
  "macrocytic anaemia", "dimorphic anaemia", "iron deficiency anaemia",
  "leucoerythroblastic picture", "reactive leukocytosis", "leukaemoid reaction",
  "relative lymphocytosis", "viral infection", "acute leukaemia", "chronic leukaemia",
  "pancytopenia", "bicytopenia", "within normal limits",
];

/** Qualifiers and findings that must never be dropped, added or changed. */
export const SMEAR_SAFETY_TERMS = [
  "atypical", "reactive", "immature", "blast", "blasts", "left shift",
  "relative", "absolute", "mild", "moderate", "severe", "marked", "slight",
  "many", "numerous", "few", "occasional", "toxic",
];

/**
 * Sound-alike mistakes speech-to-text makes dictating smears (Indian English).
 * Each becomes a SUGGESTION in code, never an automatic change.
 */
export const MISHEARINGS: Mishearing[] = [
  { pattern: "\\bnormo chromic\\b", suggestion: "normochromic", reason: "spelling: \"normochromic\"" },
  { pattern: "\\bnormo cytic\\b", suggestion: "normocytic", reason: "spelling: \"normocytic\"" },
  { pattern: "\\bhypo chromic\\b", suggestion: "hypochromic", reason: "spelling: \"hypochromic\"" },
  { pattern: "\\bmicro cytic\\b", suggestion: "microcytic", reason: "spelling: \"microcytic\"" },
  { pattern: "\\bmacro cytic\\b", suggestion: "macrocytic", reason: "spelling: \"macrocytic\"" },
  { pattern: "\\baniso cytosis\\b", suggestion: "anisocytosis", reason: "spelling: \"anisocytosis\"" },
  { pattern: "\\bleuco cytosis\\b", suggestion: "leukocytosis", reason: "spelling: \"leukocytosis\"" },
  { pattern: "\\bthrombo cytopenia\\b", suggestion: "thrombocytopenia", reason: "spelling: \"thrombocytopenia\"" },
  { pattern: "\\bblasts? cells\\b", suggestion: "blast cells", reason: "spelling: \"blast cells\"" },
];

/** All haematology keyterms for speech-to-text, most useful first. */
export function smearKeyterms(): string[] {
  return [
    ...RBC_TERMS,
    ...WBC_TERMS,
    ...PLATELET_TERMS,
    ...SMEAR_DIAGNOSES,
  ];
}

/** Reference vocabulary groups for the Cleaner (spelling / recognition only). */
export function smearReference(): { title: string; words: string[] }[] {
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))].sort((a, b) => a.localeCompare(b, "en"));
  return [
    { title: "red cell morphology (RBCs)", words: uniq(RBC_TERMS) },
    { title: "white cell morphology and counts (WBCs)", words: uniq(WBC_TERMS) },
    { title: "platelet morphology (platelets)", words: uniq(PLATELET_TERMS) },
    { title: "impression / diagnosis names", words: uniq(SMEAR_DIAGNOSES) },
  ];
}

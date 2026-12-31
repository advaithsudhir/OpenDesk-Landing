// Cytology knowledge pack, shared by all labs, for the three cytology report
// types (FNAC, fluid cytology, Pap smear). Written from general medical
// knowledge, in our own words. Used ONLY to recognise and spell words
// (reference vocabulary for the Cleaner) and as speech-to-text keyterms. It
// must never add a finding, grade or category the doctor didn't say.
//
// PLACEHOLDER CONTENT: the wording here is a starting structure. Real sample
// reports will refine the terms and the normal templates; everything is kept
// in config so it is easy to change.

export type Mishearing = { pattern: string; suggestion: string; reason: string };

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))].sort((a, b) => a.localeCompare(b, "en"));

// ---------------------------------------------------------------------------
// Words that name a category, grade or verdict. The pipeline NEVER chooses,
// adds or changes one of these — it only places what the doctor dictated. They
// go into each type's safetyTerms so any change between what was heard and the
// report is flagged for the doctor (never applied automatically).
// ---------------------------------------------------------------------------

/** Verdict words common to all cytology, guarded everywhere. */
export const CYTOLOGY_VERDICTS = [
  "benign", "atypical", "atypia", "suspicious", "malignant", "malignancy",
  "negative", "positive", "reactive", "neoplastic",
];

/** Thyroid (Bethesda / TBSRTC), breast (IAC Yokohama) and salivary (Milan) FNAC
 *  categories. The doctor's own terminology is kept exactly as dictated (e.g.
 *  "FLUS", "TBSRTC Category III") and never modernised; these are guarded as
 *  safety terms so any change is flagged, never applied. */
export const FNAC_CATEGORIES = [
  "Bethesda", "TBSRTC", "FLUS", "nondiagnostic", "non-diagnostic", "Yokohama", "Milan",
  "follicular neoplasm", "suspicious for malignancy", "suspicious for follicular neoplasm",
  "atypia of undetermined significance", "follicular lesion of undetermined significance",
];

/** Fluid cytology reporting systems. */
export const FLUID_CATEGORIES = [
  "nondiagnostic", "non-diagnostic", "negative for malignancy",
  "atypia of undetermined significance", "suspicious for malignancy", "malignant",
];

/** Pap smear, Bethesda 2014 interpretive categories. */
export const PAP_CATEGORIES = [
  "NILM", "ASC-US", "ASC-H", "LSIL", "HSIL", "AGC", "AIS",
  "atypical squamous cells", "atypical glandular cells",
  "low-grade squamous intraepithelial lesion", "high-grade squamous intraepithelial lesion",
];

// ---------------------------------------------------------------------------
// Recognition vocabulary per type (spelling / keyterms only).
// ---------------------------------------------------------------------------

export const FNAC_TERMS = [
  "cellularity", "colloid", "thin colloid", "thick colloid", "goitre", "colloid goitre", "thyroid nodule",
  "follicular cells", "thyroid follicular epithelial cells",
  "Hürthle cells", "lymphocytes", "mature lymphocytes", "plasma cells", "centrocytes", "histiocytes",
  "immunoblasts", "tingible body macrophages", "polymorphous population of lymphoid cells",
  "reactive lymphoid hyperplasia", "reactive hyperplasia", "nuclear crowding and overlapping",
  "granulomas", "caseous necrosis", "epithelioid cells",
  "ductal cells", "myoepithelial cells", "fibroadenoma", "atypical cells",
  "suspicious for malignancy", "metastatic deposits", "aspirate", "number of passes",
];

export const FLUID_TERMS = [
  "mesothelial cells", "reactive mesothelial cells", "lymphocytes", "neutrophils",
  "macrophages", "haemorrhagic", "proteinaceous background", "atypical cells",
  "malignant cells", "adenocarcinoma", "pleural fluid", "ascitic fluid",
  "pericardial fluid", "cerebrospinal fluid", "bronchoalveolar lavage",
];

export const PAP_TERMS = [
  "koilocytes", "endocervical cells", "metaplastic cells", "transformation zone",
  "transformation zone component", "squamous cells", "superficial squamous cells",
  "intermediate squamous cells", "parabasal cells", "glandular cells",
  "reactive cellular changes", "reactive changes", "mild nucleomegaly",
  "dense cytoplasmic eosinophilia", "vacuolations", "neutrophilic infiltrate",
  "admixed with blood", "atrophy", "inflammation", "liquid-based", "conventional smear",
  "cervical smear", "satisfactory for evaluation", "unsatisfactory for evaluation",
];

/** Organisms and other findings reported on a Pap smear. */
export const PAP_ORGANISMS = [
  "Trichomonas", "Candida", "shift in flora suggestive of bacterial vaginosis",
  "clue cells", "Actinomyces", "herpes simplex virus",
];

// ---------------------------------------------------------------------------
// Sound-alike fixes (Indian English). Each becomes a SUGGESTION in code, never
// an automatic change — especially the category codes, which the doctor must
// confirm.
// ---------------------------------------------------------------------------

/** Shared cytology spelling fixes. */
const COMMON_MISHEARINGS: Mishearing[] = [
  { pattern: "\\bmeso thelial\\b", suggestion: "mesothelial", reason: "spelling: \"mesothelial\"" },
  { pattern: "\\bkoilo cytes\\b", suggestion: "koilocytes", reason: "spelling: \"koilocytes\"" },
  { pattern: "\\bendo cervical\\b", suggestion: "endocervical", reason: "spelling: \"endocervical\"" },
  { pattern: "\\bproteinaceous back ground\\b", suggestion: "proteinaceous background", reason: "spelling: \"proteinaceous background\"" },
];

export const FNAC_MISHEARINGS: Mishearing[] = [
  ...COMMON_MISHEARINGS,
  { pattern: "\\bhurtle cells\\b", suggestion: "Hürthle cells", reason: "spelling: \"Hürthle cells\"" },
  { pattern: "\\bbethesda\\b", suggestion: "Bethesda", reason: "category system: \"Bethesda\" — confirm the category" },
  // "TBSRTC" mangled by speech-to-text: spaced out, or the leading T heard as G.
  { pattern: "\\bt\\s*b\\s*s\\s*r\\s*t\\s*c\\b", suggestion: "TBSRTC", reason: "category system: \"TBSRTC\" — confirm the category" },
  { pattern: "\\bg\\s*b\\s*s\\s*r\\s*t\\s*c\\b", suggestion: "TBSRTC", reason: "category system: \"TBSRTC\" — confirm the category" },
  // "thyroid nodal" is almost always "thyroid nodule".
  { pattern: "\\bthyroid nodal\\b", suggestion: "thyroid nodule", reason: "likely \"thyroid nodule\"" },
];

export const FLUID_MISHEARINGS: Mishearing[] = [...COMMON_MISHEARINGS];

export const PAP_MISHEARINGS: Mishearing[] = [
  ...COMMON_MISHEARINGS,
  { pattern: "\\bn\\s*i\\s*l\\s*m\\b", suggestion: "NILM", reason: "category: NILM — confirm it" },
  { pattern: "\\bascus\\b", suggestion: "ASC-US", reason: "category: ASC-US — confirm it" },
  { pattern: "\\basc\\s*h\\b", suggestion: "ASC-H", reason: "category: ASC-H — confirm it" },
  { pattern: "\\bl[\\s-]?sil\\b", suggestion: "LSIL", reason: "category: LSIL — confirm it" },
  { pattern: "\\bh[\\s-]?sil\\b", suggestion: "HSIL", reason: "category: HSIL — confirm it" },
  { pattern: "\\bkoilo\\s*sites\\b", suggestion: "koilocytes", reason: "spelling: \"koilocytes\"" },
];

// ---------------------------------------------------------------------------
// Builders used by each report type's config.
// ---------------------------------------------------------------------------

export function fnacSafetyTerms(): string[] {
  return uniq([...CYTOLOGY_VERDICTS, ...FNAC_CATEGORIES, "granulomas", "caseous necrosis", "metastatic deposits"]);
}
export function fluidSafetyTerms(): string[] {
  return uniq([...CYTOLOGY_VERDICTS, ...FLUID_CATEGORIES, "malignant cells", "adenocarcinoma"]);
}
export function papSafetyTerms(): string[] {
  return uniq([...CYTOLOGY_VERDICTS, ...PAP_CATEGORIES, ...PAP_ORGANISMS]);
}

export function fnacKeyterms(): string[] {
  return [...FNAC_TERMS, ...FNAC_CATEGORIES, ...CYTOLOGY_VERDICTS];
}
export function fluidKeyterms(): string[] {
  return [...FLUID_TERMS, ...FLUID_CATEGORIES, ...CYTOLOGY_VERDICTS];
}
export function papKeyterms(): string[] {
  return [...PAP_TERMS, ...PAP_ORGANISMS, ...PAP_CATEGORIES, ...CYTOLOGY_VERDICTS];
}

export function fnacReference(): { title: string; words: string[] }[] {
  return [
    { title: "FNAC findings", words: uniq(FNAC_TERMS) },
    { title: "categories — dictated only, never chosen by the tool", words: uniq(FNAC_CATEGORIES) },
    { title: "verdict words — never changed", words: uniq(CYTOLOGY_VERDICTS) },
  ];
}
export function fluidReference(): { title: string; words: string[] }[] {
  return [
    { title: "fluid cytology findings", words: uniq(FLUID_TERMS) },
    { title: "categories — dictated only, never chosen by the tool", words: uniq(FLUID_CATEGORIES) },
    { title: "verdict words — never changed", words: uniq(CYTOLOGY_VERDICTS) },
  ];
}
export function papReference(): { title: string; words: string[] }[] {
  return [
    { title: "Pap smear findings", words: uniq(PAP_TERMS) },
    { title: "Bethesda 2014 categories — dictated only, never chosen by the tool", words: uniq(PAP_CATEGORIES) },
    { title: "organisms / other findings", words: uniq(PAP_ORGANISMS) },
    { title: "verdict words — never changed", words: uniq(CYTOLOGY_VERDICTS) },
  ];
}

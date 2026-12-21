// Words that change the meaning of a report: a suggestion that touches one
// of these is "critical". The doctor must look at each critical suggestion
// individually — "Keep all as said" never clears them, and they must be
// resolved before approving. Pure (used on the server and in the browser).

export const CRITICAL_TERMS = [
  "carcinoma",
  "malignant",
  "malignancy",
  "metastasis",
  "metastatic",
  "metastases",
  "invasion",
  "invasive",
  "benign",
  "negative",
  "positive",
  "dysplasia",
  "dysplastic",
  "atypia",
  "atypical",
  "granuloma",
  "granulomatous",
  "tuberculosis",
  "tubercular",
  "lymphoma",
  "sarcoma",
  "melanoma",
  "neoplasm",
  "neoplastic",
  "in situ",
  "margin",
  "margins",
] as const;

const RE = new RegExp(`\\b(${CRITICAL_TERMS.join("|")})\\b`, "i");

/** Whether a piece of text mentions a critical word. */
export const hasCriticalTerm = (text: string | null | undefined): boolean => !!text && RE.test(text);

/** A suggestion is critical if the words it would change, or change to, mention a critical term. */
export function isCriticalSuggestion(s: { current_text?: string | null; suggested_text?: string | null; reason?: string | null }): boolean {
  return hasCriticalTerm(s.current_text) || hasCriticalTerm(s.suggested_text);
}

// Words that name a finding: a suggestion that brings one of these in where it
// wasn't said would change the medicine (e.g. "firm" → "foamy"), so it is never
// offered. Includes the critical terms plus macroscopy/microscopy descriptors.
// Plain colours and dimensions are left out — those are genuine recognition fixes.
const FINDING_WORDS = [
  ...CRITICAL_TERMS,
  "firm", "foamy", "foam", "soft", "hard", "rubbery", "gritty", "friable", "cystic", "solid",
  "necrotic", "necrosis", "haemorrhagic", "hemorrhagic", "haemorrhage", "hemorrhage", "mucoid", "myxoid",
  "fleshy", "nodular", "nodule", "polypoid", "papillary", "ulcerated", "ulcerative", "fibrous", "fibrotic",
  "fatty", "calcified", "calcification", "keratin", "keratinous", "cheesy", "caseous", "mucinous", "serous",
  "cellular", "hyalinised", "hyalinized", "congested", "oedematous", "edematous", "inflamed", "infarcted",
] as const;

const FINDING_RE = (w: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
const findingWordsIn = (text: string | null | undefined): Set<string> => {
  const found = new Set<string>();
  if (!text) return found;
  for (const w of FINDING_WORDS) if (FINDING_RE(w).test(text)) found.add(w.toLowerCase());
  return found;
};

/**
 * True when `suggested` would bring in a finding word that `current` didn't
 * have — i.e. the suggestion introduces a different finding. Such a suggestion
 * must never be offered: it could turn the doctor's words into a different
 * diagnosis or description (the real word stays; a stray word is removed, never
 * replaced with a finding).
 */
export function introducesFinding(current: string, suggested: string): boolean {
  const before = findingWordsIn(current);
  for (const w of findingWordsIn(suggested)) if (!before.has(w)) return true;
  return false;
}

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

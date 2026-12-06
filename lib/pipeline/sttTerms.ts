// Words speech-to-text should listen out for, most important first.
// Order: biopsy words, the lab's template phrases, the lab's glossary,
// then the built-in grossing and anatomy words below; cut to the
// provider's limits.

/** Said at the start of most dictations. */
export const BIOPSY_TERMS = ["biopsy number", "biopsy"];

/** Common grossing words speech-to-text tends to mishear ("bit" → "but", "firm" → "foam"). */
export const GROSSING_TERMS = [
  "bit", "bits", "firm", "cassette", "cassettes", "formalin", "cores", "linear", "cystic", "excision",
];

/**
 * Common anatomy and specimen words, for every lab. Added after the lab's
 * own words, so they're the first to be cut if the list is too long.
 */
export const ANATOMY_TERMS = [
  "toe", "great toe", "finger", "digit", "thumb", "ray amputation", "below knee amputation",
  "above knee amputation", "foot", "hand", "gall bladder", "appendix", "uterus", "cervix", "ovary",
  "fallopian tube", "breast", "nipple", "axilla", "lymph node", "skin", "soft tissue", "colon",
  "rectum", "small intestine", "stomach", "oesophagus", "duodenum", "prostate", "thyroid", "kidney",
  "urinary bladder", "testis", "tonsil", "tongue", "lip", "liver", "lung", "bone", "scalp",
];

/** Deepgram allows 500 tokens of keyterms in all; stay well under it. */
export const MAX_TERMS = 100;
export const MAX_TERM_TOKENS = 450;

/** A cautious token estimate for one term (real tokenizers usually use fewer). */
export const estimateTokens = (term: string) => Math.ceil(term.length / 3) + 1;

export function buildSttTerms(lab: { templates: { trigger_phrases: string[] }[]; glossary: string[] }): string[] {
  const all = [...BIOPSY_TERMS, ...lab.templates.flatMap((t) => t.trigger_phrases), ...lab.glossary, ...GROSSING_TERMS, ...ANATOMY_TERMS];
  const seen = new Set<string>();
  const out: string[] = [];
  let tokens = 0;
  for (const raw of all) {
    const term = raw.trim().replace(/\s+/g, " ");
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    const cost = estimateTokens(term);
    if (out.length >= MAX_TERMS || tokens + cost > MAX_TERM_TOKENS) break;
    seen.add(key);
    out.push(term);
    tokens += cost;
  }
  return out;
}

// Words speech-to-text should listen out for, most important first:
//   1. "biopsy number", "biopsy" (said at the start of most dictations)
//   2. the lab's glossary
//   3. terms its doctors have typed in when correcting drafts (learned)
//   4. the lab's template phrases, then words from its approved examples
//      and templates
//   5. the shared knowledge pack (config/knowledge/histopathology)
// cut to the provider's limits (the pack is cut first).

import { packKeyterms } from "../../config/knowledge/histopathology";
import { exampleWords, type LabExample } from "./labLearning";

/** Said at the start of most dictations. */
export const BIOPSY_TERMS = ["biopsy number", "biopsy"];

/** Deepgram allows 500 tokens of keyterms in all; stay well under it. */
export const MAX_TERMS = 100;
export const MAX_TERM_TOKENS = 450;

/** A cautious token estimate for one term (real tokenizers usually use fewer). */
export const estimateTokens = (term: string) => Math.ceil(term.length / 3) + 1;

export function buildSttTerms(
  lab: {
    templates: { trigger_phrases: string[]; body?: string; name?: string; section_key?: string; id?: string }[];
    glossary: string[];
    examples?: LabExample[];
    /** Terms this lab's doctors have typed in when correcting drafts (see correctedTerms). */
    learnedTerms?: string[];
  },
  /** Words from this case's earlier sections, listened for ahead of the shared pack. */
  priorWords: string[] = [],
  /** The report type's keyterms (haematology for smears); defaults to the histopathology pack. */
  packTerms: string[] = packKeyterms()
): string[] {
  const templateWords = exampleWords(
    lab.examples ?? [],
    lab.templates
      .filter((t) => t.body)
      .map((t) => ({ id: t.id ?? "", name: t.name ?? "", trigger_phrases: t.trigger_phrases, section_key: t.section_key ?? "", body: t.body! }))
  );
  const all = [
    ...BIOPSY_TERMS,
    ...lab.glossary,
    ...(lab.learnedTerms ?? []),
    ...lab.templates.flatMap((t) => t.trigger_phrases),
    ...priorWords,
    ...templateWords,
    ...packTerms,
  ];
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

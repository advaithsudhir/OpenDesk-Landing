import { rebase } from "./suggestions";
import type { SectionResult } from "./types";

/**
 * The p_sections argument of the apply_dictation database function.
 * `corrections`: the doctor's edits on the confirm screen. A corrected
 * section's suggestions are re-pointed at the corrected text (those whose
 * words are gone are dropped).
 */
export function toSectionPayload(sections: SectionResult[], corrections: Record<string, string> = {}) {
  return sections.map((s) => {
    const edited = typeof corrections[s.section_key] === "string" ? corrections[s.section_key] : null;
    return {
      section_key: s.section_key,
      expected_text: s.expected_text,
      text: s.text,
      raw_transcript: s.raw_transcript,
      check_source: s.check_source,
      suggestions: edited !== null && edited !== s.text ? rebase(edited, s.suggestions) : s.suggestions,
      auto_changes: s.auto_changes,
      ai_flags: s.ai_flags,
      check_issues: s.check_issues,
      needs_review: s.needs_review,
      ...(edited !== null ? { edited_text: edited } : {}),
    };
  });
}

/** What the app gets back for each section. */
export function publicSection(s: SectionResult) {
  return {
    section_key: s.section_key,
    text: s.text,
    raw_transcript: s.raw_transcript,
    suggestions: s.suggestions,
    auto_changes: s.auto_changes,
    issues: s.check_issues,
    needs_review: s.needs_review,
  };
}

// Suggestions: one-click fixes for uncertain things. They never change the
// text until the doctor accepts them. Each one points at an exact span of
// the saved section text (start/end), which is re-checked on accept.

import { normaliseDimensions, runReportChecks, spokenNumbersToDigits } from "../../reportChecks";
import type { Confidence } from "./assign";
import type { SectionIssue } from "./types";

export type SuggestionKind = "possible_mishearing" | "term" | "placement" | "template_blank";

export type Suggestion = {
  id: string;
  section_key: string;
  /** Span in the section's text: text.slice(start, end) === current_text. */
  start: number;
  end: number;
  current_text: string;
  /** For template_blank: "" (the doctor types the value). For placement: same as current_text. */
  suggested_text: string;
  kind: SuggestionKind;
  reason: string;
  confidence: Confidence;
  /** placement: the section to move to. */
  target_section?: string | null;
  /** placement: the segment as heard, moved with it in the check source. */
  raw_text?: string | null;
};

/** One section, as far as suggestions are concerned. */
export type SectionState = {
  section_key: string;
  text: string;
  suggestions: Suggestion[];
  /** What the code checks compare the text with: the dictation, updated by accepted suggestions and typed edits. */
  check_source: string;
};

export class StaleSuggestionError extends Error {
  constructor() {
    super("The text has changed since this suggestion was made. Edit the section instead.");
  }
}

export const newSuggestionId = () => Math.random().toString(36).slice(2, 10);

/** Where the suggestion's text is now: its recorded span, else its only occurrence. null if gone or ambiguous. */
export function locate(text: string, s: Pick<Suggestion, "start" | "end" | "current_text">): number | null {
  if (text.slice(s.start, s.end) === s.current_text) return s.start;
  const first = text.indexOf(s.current_text);
  if (first < 0 || text.indexOf(s.current_text, first + 1) >= 0) return null;
  return first;
}

/** Re-points suggestions at an edited text; drops those whose words are gone. */
export function rebase(text: string, suggestions: Suggestion[]): Suggestion[] {
  return suggestions.flatMap((s) => {
    const at = locate(text, s);
    return at === null ? [] : [{ ...s, start: at, end: at + s.current_text.length }];
  });
}

/** Replaces text[start, end) and shifts or drops the other suggestions. */
function splice(state: SectionState, start: number, end: number, insert: string, skipId: string): SectionState {
  const delta = insert.length - (end - start);
  return {
    ...state,
    text: state.text.slice(0, start) + insert + state.text.slice(end),
    suggestions: state.suggestions.flatMap((o) => {
      if (o.id === skipId) return [];
      if (o.end <= start) return [o];
      if (o.start >= end) return [{ ...o, start: o.start + delta, end: o.end + delta }];
      return []; // overlapped the changed text: no longer applies
    }),
  };
}

/** The numbers in a text, spoken or written, by value ("two one" → "1,2"). */
export const numbersIn = (text: string) =>
  (normaliseDimensions(spokenNumbersToDigits(text)).match(/\d+(?:\.\d+)?/g) ?? [])
    .map((n) => String(parseFloat(n)))
    .sort()
    .join(",");

const tidy = (s: string) => s.replace(/[ \t]{2,}/g, " ").replace(/^\s+|\s+$/g, "");

function replaceOnce(haystack: string, from: string, to: string): string {
  const at = haystack.toLowerCase().indexOf(from.toLowerCase());
  return at < 0 ? haystack : haystack.slice(0, at) + to + haystack.slice(at + from.length);
}

export type SuggestionOutcome = {
  /** Sections that changed (one, or two for a placement move). */
  changed: SectionState[];
  suggestion: Suggestion;
  accepted: boolean;
  /** What went into the text (accept only). */
  finalText: string | null;
};

export function applySuggestion(
  sections: SectionState[],
  suggestionId: string,
  action: "accept" | "reject",
  editedText?: string | null
): SuggestionOutcome {
  const source = sections.find((s) => s.suggestions.some((x) => x.id === suggestionId));
  if (!source) throw new Error("Suggestion not found.");
  const suggestion = source.suggestions.find((x) => x.id === suggestionId)!;

  if (action === "reject") {
    return {
      changed: [{ ...source, suggestions: source.suggestions.filter((x) => x.id !== suggestionId) }],
      suggestion,
      accepted: false,
      finalText: null,
    };
  }

  const at = locate(source.text, suggestion);
  if (at === null) throw new StaleSuggestionError();
  const start = at;
  const end = at + suggestion.current_text.length;

  if (suggestion.kind === "placement") {
    const targetKey = suggestion.target_section;
    const target = sections.find((s) => s.section_key === targetKey);
    if (!target || !targetKey) throw new Error("The section to move to wasn't found.");
    const moved = suggestion.current_text;
    // Suggestions inside the moved text move with it.
    const inside = source.suggestions.filter((o) => o.id !== suggestion.id && o.start >= start && o.end <= end);
    let src = splice(source, start, end, "", suggestion.id);
    const lead = src.text.slice(0, start).replace(/\s+$/, "");
    const trail = src.text.slice(start).replace(/^\s+/, "");
    const joined = tidy(lead && trail ? `${lead} ${trail}` : lead + trail);
    src = { ...src, text: joined, suggestions: rebase(joined, src.suggestions) };
    src.check_source = suggestion.raw_text ? tidy(replaceOnce(src.check_source, suggestion.raw_text, "")) : src.check_source;

    const sep = target.text.trim() ? " " : "";
    const offset = target.text.trimEnd().length + sep.length;
    const tgtText = target.text.trimEnd() + sep + moved;
    const tgt: SectionState = {
      ...target,
      text: tgtText,
      suggestions: [
        ...target.suggestions,
        ...inside.map((o) => ({ ...o, section_key: targetKey, start: o.start - start + offset, end: o.end - start + offset })),
      ],
      check_source: tidy(`${target.check_source} ${suggestion.raw_text ?? moved}`),
    };
    return { changed: [src, tgt], suggestion, accepted: true, finalText: moved };
  }

  const finalText = (editedText ?? suggestion.suggested_text).trim();
  if (!finalText) throw new Error(suggestion.kind === "template_blank" ? "Type the value first." : "The new text is empty.");
  const updated = splice(source, start, end, finalText, suggestion.id);
  // Accepted words count as what was said, so the code checks don't flag
  // them; except numbers: if accepting drops or adds a number ("two one
  // specimen" → "one specimen"), the check source keeps what was said, so
  // the code checks flag it and the section needs review.
  if (numbersIn(suggestion.current_text) !== numbersIn(finalText)) {
    return { changed: [updated], suggestion, accepted: true, finalText };
  }
  updated.check_source = source.check_source.toLowerCase().includes(suggestion.current_text.toLowerCase())
    ? replaceOnce(source.check_source, suggestion.current_text, finalText)
    : tidy(`${source.check_source} ${finalText}`);
  return { changed: [updated], suggestion, accepted: true, finalText };
}

/**
 * Re-runs the code checks for a section after a suggestion was accepted
 * (no AI). Code issues and unfilled-blank issues are recalculated; issues
 * from the Checker are kept.
 */
export function recheck(
  state: SectionState,
  issues: SectionIssue[],
  wasNeedsReview: boolean
): { check_issues: SectionIssue[]; needs_review: boolean } {
  const others = issues.filter((i) => i.source !== "code" && !(i.source === "template" && i.type === "BLANKS_NOT_FILLED"));
  const code: SectionIssue[] = runReportChecks(state.check_source, state.text).issues.map((i) => ({
    source: "code",
    type: i.type,
    message: i.message,
    detail: i.detail,
  }));
  const blanks = [...new Set([...state.text.matchAll(/\[([^\[\]]+)\]/g)].map((m) => m[1].trim()))];
  const blankIssue: SectionIssue[] = blanks.length
    ? [{ source: "template", type: "BLANKS_NOT_FILLED", message: `Blanks not filled: ${blanks.join(", ")}`, detail: blanks }]
    : [];
  const check_issues = [...others, ...code, ...blankIssue];
  const needs_review = code.length > 0 || blankIssue.length > 0 || (wasNeedsReview && others.length > 0);
  return { check_issues, needs_review };
}

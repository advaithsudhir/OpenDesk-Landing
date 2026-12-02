// Checks the Segmenter's answer: every segment id gets exactly one
// section. Missing ids are placed with the text around them (low
// confidence); duplicates and unknown ids are ignored. Never drops one.

import type { Segment } from "./segment";

export type Confidence = "high" | "medium" | "low";

export const BIOPSY = "biopsy_number";
export const NOT_PLACED = "not_placed";

export type Assignment = {
  segment_id: string;
  /** A section key, "biopsy_number" or "not_placed". */
  section: string;
  confidence: Confidence;
  how: "heading" | "meaning";
  second_choice: string | null;
  reason: string;
};

export const MISSING_REASON = "The AI didn't place this, so it was put with the text around it.";

export function resolveAssignments(
  segments: Segment[],
  fromAi: Assignment[],
  sectionKeys: string[],
  fallbackSection: string
): Assignment[] {
  const valid = new Set([...sectionKeys, BIOPSY, NOT_PLACED]);
  const byId = new Map<string, Assignment>();
  for (const a of fromAi) {
    if (byId.has(a.segment_id) || !valid.has(a.section)) continue;
    const second = a.second_choice && sectionKeys.includes(a.second_choice) && a.second_choice !== a.section ? a.second_choice : null;
    byId.set(a.segment_id, { ...a, second_choice: second });
  }

  const realSection = (s: string | undefined) => (s && sectionKeys.includes(s) ? s : null);
  const resolved: (Assignment | null)[] = segments.map((s) => byId.get(s.id) ?? null);

  return segments.map((seg, i) => {
    const got = resolved[i];
    if (got) return got;
    const prev = resolved.slice(0, i).reverse().find((a) => a && realSection(a.section));
    const next = resolved.slice(i + 1).find((a) => a && realSection(a.section));
    const section =
      realSection(seg.heading ?? undefined) ??
      realSection(seg.under ?? undefined) ??
      realSection(prev?.section) ??
      realSection(next?.section) ??
      realSection(seg.hint ?? undefined) ??
      fallbackSection;
    return { segment_id: seg.id, section, confidence: "low", how: "meaning", second_choice: null, reason: MISSING_REASON };
  });
}

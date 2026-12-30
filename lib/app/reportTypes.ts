import { REPORT_TYPES } from "@/config/report-types";

export type VisibleType = { id: string; name: string; short: string; subtitle?: string };

/**
 * The lab's report types for the sample picker and case-list filter: hidden
 * ones removed, ordered by how many cases the lab has of each (most first),
 * ties keeping the built-in order. Always returns at least one type.
 */
export function visibleReportTypes(
  hidden: string[] | undefined,
  caseTypes: string[],
): VisibleType[] {
  const hiddenSet = new Set(hidden ?? []);
  const counts = new Map<string, number>();
  for (const t of caseTypes) counts.set(t, (counts.get(t) ?? 0) + 1);
  const all = Object.values(REPORT_TYPES);
  const shown = all
    .filter((rt) => !hiddenSet.has(rt.id))
    .map((rt, i) => ({ id: rt.id, name: rt.name, short: rt.shortName ?? rt.name, subtitle: rt.pickerSubtitle, order: i, count: counts.get(rt.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.order - b.order);
  const list = shown.map(({ id, name, short, subtitle }) => ({ id, name, short, subtitle }));
  return list.length ? list : [{ id: "histopathology", name: "Histopathology", short: "Histo" }];
}

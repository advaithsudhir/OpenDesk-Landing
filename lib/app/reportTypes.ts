import { REPORT_TYPES } from "@/config/report-types";

export type VisibleType = { id: string; name: string; short: string; subtitle?: string };

/** Report-type ids a lab has switched on, read from labs.type_settings (`{ "<id>": { enabled: true } }`). */
export function enabledReportTypes(typeSettings: Record<string, Record<string, unknown>> | undefined): Set<string> {
  const out = new Set<string>();
  for (const [id, s] of Object.entries(typeSettings ?? {})) if (s && (s as { enabled?: unknown }).enabled === true) out.add(id);
  return out;
}

/**
 * The lab's report types for the sample picker and case-list filter: hidden
 * ones removed, ordered by how many cases the lab has of each (most first),
 * ties keeping the built-in order. Always returns at least one type.
 *
 * Opt-in types (rt.optIn, e.g. fluid cytology while awaiting real samples) are
 * shown ONLY to a lab that has switched them on (type_settings) or already has
 * cases of them — so a new type is invisible to every other lab until enabled.
 */
export function visibleReportTypes(
  hidden: string[] | undefined,
  caseTypes: string[],
  typeSettings?: Record<string, Record<string, unknown>>,
): VisibleType[] {
  const hiddenSet = new Set(hidden ?? []);
  const enabled = enabledReportTypes(typeSettings);
  const counts = new Map<string, number>();
  for (const t of caseTypes) counts.set(t, (counts.get(t) ?? 0) + 1);
  const all = Object.values(REPORT_TYPES);
  const shown = all
    .filter((rt) => !hiddenSet.has(rt.id))
    // An opt-in type stays hidden unless the lab enabled it or already uses it.
    .filter((rt) => !rt.optIn || enabled.has(rt.id) || (counts.get(rt.id) ?? 0) > 0)
    .map((rt, i) => ({ id: rt.id, name: rt.name, short: rt.shortName ?? rt.name, subtitle: rt.pickerSubtitle, order: i, count: counts.get(rt.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.order - b.order);
  const list = shown.map(({ id, name, short, subtitle }) => ({ id, name, short, subtitle }));
  return list.length ? list : [{ id: "histopathology", name: "Histopathology", short: "Histo" }];
}

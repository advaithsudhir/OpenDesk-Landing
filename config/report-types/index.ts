import { histopathology } from "./histopathology";
import type { ReportType } from "./types";

export { isBold, sectionKeys, sectionLabel, sttContextFor } from "./types";
export type { Mishearing, ReportType, SectionDef, SectionHeadings } from "./types";
export { histopathology };

/** All report types. Peripheral smear (rbc, wbc, platelets, others, impression) comes later. */
export const REPORT_TYPES: Record<string, ReportType> = {
  [histopathology.id]: histopathology,
};

export const DEFAULT_REPORT_TYPE = histopathology.id;

export function getReportType(id: string | null | undefined): ReportType {
  return REPORT_TYPES[id ?? DEFAULT_REPORT_TYPE] ?? histopathology;
}

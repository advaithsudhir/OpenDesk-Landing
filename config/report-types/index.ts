import { histopathology } from "./histopathology";
import { peripheralSmear } from "./peripheral_smear";
import { fnac } from "./fnac";
import { fluidCytology } from "./fluid_cytology";
import { papSmear } from "./pap_smear";
import type { ReportType } from "./types";

export { isBold, sectionKeys, sectionLabel, sttContextFor } from "./types";
export type { InvertibleFinding, Mishearing, ReportType, SectionDef, SectionHeadings, StandardPhrase } from "./types";
export { histopathology, peripheralSmear, fnac, fluidCytology, papSmear };

/** All report types, in the order the sample picker offers them before a lab reorders by use. */
export const REPORT_TYPES: Record<string, ReportType> = {
  [histopathology.id]: histopathology,
  [peripheralSmear.id]: peripheralSmear,
  [fnac.id]: fnac,
  [fluidCytology.id]: fluidCytology,
  [papSmear.id]: papSmear,
};

export const DEFAULT_REPORT_TYPE = histopathology.id;

export function getReportType(id: string | null | undefined): ReportType {
  return REPORT_TYPES[id ?? DEFAULT_REPORT_TYPE] ?? histopathology;
}

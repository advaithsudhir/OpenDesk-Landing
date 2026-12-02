// Dates and times for the /app screens. Always in the lab's time zone, so
// the server render and the phone show the same thing.

import { histopathology, sectionKeys } from "@/config/report-types";

export const LAB_TIME_ZONE = "Asia/Kolkata";

// Histopathology section labels and order, from the report type config
// (config/report-types/). Screens that know the case's report type use
// getReportType() instead.
export type SectionKey = string;

export const SECTION_LABELS: Record<string, string> = Object.fromEntries(
  histopathology.sections.map((s) => [s.key, s.label])
);

export const SECTION_ORDER: string[] = sectionKeys(histopathology);

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: LAB_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: LAB_TIME_ZONE, hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: LAB_TIME_ZONE, weekday: "short", day: "numeric", month: "short" });

/** "2026-12-01" in the lab's time zone. */
export const dayKey = (iso: string | Date) => dayKeyFmt.format(new Date(iso));

/** "16:12" */
export const formatTime = (iso: string | Date) => timeFmt.format(new Date(iso));

/** "Today", "Yesterday" or "Mon 30 Nov". */
export function dayLabel(iso: string | Date, now: Date = new Date()): string {
  const key = dayKey(iso);
  if (key === dayKey(now)) return "Today";
  if (key === dayKey(new Date(now.getTime() - 86_400_000))) return "Yesterday";
  return dayFmt.format(new Date(iso));
}

/** "Today 16:12", "Yesterday 09:05", "Mon 30 Nov 11:40" */
export const formatWhen = (iso: string | Date) => `${dayLabel(iso)} ${formatTime(iso)}`;

export const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  pending_micro: "Pending microscopy",
  to_review: "To review",
  sent: "Sent",
};

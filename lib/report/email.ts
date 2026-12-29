// The report as it is emailed and copied (Copy report). Pure functions,
// used on the server (email) and in the browser (copy): no Node APIs here.
// No patient details exist in a case; the report is the biopsy number and
// the sections, in report order, with the bold sections (Diagnosis) bold.

import { histopathology, sectionKeys, sectionLabel, isBold, type ReportType } from "../../config/report-types";
import { emailLogoImg } from "../brand";

export type ReportSection = { key: string; label: string; text: string; bold: boolean };

/**
 * The case's sections in report order, without empty ones. A lab's own label
 * override (labs.section_labels, keyed "<report_type>.<section_key>") wins.
 */
export function reportSections(rt: ReportType, texts: Record<string, string>, labels?: Record<string, string>): ReportSection[] {
  return sectionKeys(rt)
    .map((key) => ({
      key,
      label: labels?.[`${rt.id}.${key}`]?.trim() || sectionLabel(rt, key),
      text: (texts[key] ?? "").trim(),
      bold: isBold(rt, key),
    }))
    .filter((s) => s.text);
}

/** "B997/26"; "[TEST] B997/26"; "PBF 361/26 – Peripheral smear"; "… (Corrected)". */
export function reportSubject(biopsyNo: string | null, opts: { isTest?: boolean; corrected?: boolean; suffix?: string } = {}): string {
  return `${opts.isTest ? "[TEST] " : ""}${(biopsyNo ?? "").trim()}${opts.suffix ?? ""}${opts.corrected ? " (Corrected)" : ""}`;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Report text as HTML: escaped, line breaks kept. */
const textHtml = (s: string) => escapeHtml(s).replace(/\r?\n/g, "<br>");

const FONT = "font-family: Arial, Helvetica, sans-serif;";

/**
 * The sections as simple HTML (headings bold, bold sections bold), for
 * pasting into another editor (Copy report) and inside the email.
 */
export function reportSectionsHtml(sections: ReportSection[]): string {
  return sections
    .map((s) => {
      const body = s.bold ? `<strong>${textHtml(s.text)}</strong>` : textHtml(s.text);
      return (
        `<p style="${FONT} font-size: 14px; line-height: 1.5; margin: 0 0 14px;">` +
        `<strong>${escapeHtml(s.label)}</strong><br>${body}</p>`
      );
    })
    .join("\n");
}

/**
 * The sections as a two-column HTML table (label : text), one row per section,
 * for a smear report that pastes into the lab system as two columns.
 */
export function reportSectionsHtmlTwoColumn(sections: ReportSection[]): string {
  const rows = sections
    .map((s) => {
      const body = s.bold ? `<strong>${textHtml(s.text)}</strong>` : textHtml(s.text);
      return (
        `<tr>` +
        `<td style="${FONT} font-size: 14px; line-height: 1.5; vertical-align: top; padding: 0 16px 10px 0; white-space: nowrap;"><strong>${escapeHtml(s.label)}</strong></td>` +
        `<td style="${FONT} font-size: 14px; line-height: 1.5; vertical-align: top; padding: 0 0 10px;">${body}</td>` +
        `</tr>`
      );
    })
    .join("\n");
  return `<table cellspacing="0" cellpadding="0" style="border-collapse: collapse;">\n${rows}\n</table>`;
}

/** The sections as plain text (Copy report's plain-text fallback, and the email's text part). */
export function reportSectionsText(sections: ReportSection[], layout: "stacked" | "two_column" = "stacked"): string {
  return layout === "two_column"
    ? sections.map((s) => `${s.label}: ${s.text}`).join("\n")
    : sections.map((s) => `${s.label}\n${s.text}`).join("\n\n");
}

export type ReportEmail = { subject: string; html: string; text: string };

/** The whole email: subject, HTML and plain text. Defaults to histopathology. */
export function buildReportEmail(input: {
  labName: string;
  biopsyNo: string | null;
  sections: ReportSection[];
  rt?: ReportType;
  isTest?: boolean;
  corrected?: boolean;
}): ReportEmail {
  const { labName, biopsyNo, sections } = input;
  const rt = input.rt ?? histopathology;
  const reportTitle = `${rt.name} Report`;
  const numberLabel = rt.numberLabel ?? "Biopsy number";
  const twoColumn = rt.reportLayout === "two_column";
  const subject = reportSubject(biopsyNo, { ...input, suffix: rt.subjectSuffix });
  const notes = [
    input.isTest ? "TEST REPORT — not for clinical use." : null,
    input.corrected ? `Corrected report: this replaces the report sent earlier for this ${numberLabel.toLowerCase()}.` : null,
  ].filter((n): n is string => !!n);

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin: 0; padding: 24px; background: #ffffff; color: #111111;">
<div style="max-width: 640px; margin: 0 auto;">
<p style="${FONT} font-size: 18px; font-weight: bold; margin: 0 0 2px;">${escapeHtml(labName)}</p>
<p style="${FONT} font-size: 14px; color: #444444; margin: 0 0 16px;">${escapeHtml(reportTitle)}</p>
<p style="${FONT} font-size: 14px; margin: 0 0 18px; padding-bottom: 12px; border-bottom: 1px solid #cccccc;"><strong>${escapeHtml(numberLabel)}:</strong> ${escapeHtml((biopsyNo ?? "").trim())}</p>
${notes.map((n) => `<p style="${FONT} font-size: 14px; font-weight: bold; color: #9a3412; margin: 0 0 14px;">${escapeHtml(n)}</p>`).join("\n")}
${twoColumn ? reportSectionsHtmlTwoColumn(sections) : reportSectionsHtml(sections)}
<div style="margin: 32px 0 0; padding-top: 16px; border-top: 1px solid #e5e5e5;">${emailLogoImg()}</div>
</div>
</body>
</html>`;

  const text = [
    labName,
    reportTitle,
    `${numberLabel}: ${(biopsyNo ?? "").trim()}`,
    ...notes,
    "",
    reportSectionsText(sections, twoColumn ? "two_column" : "stacked"),
    "",
  ].join("\n");

  return { subject, html, text };
}

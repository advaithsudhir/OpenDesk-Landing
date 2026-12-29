import type { SupabaseClient } from "@supabase/supabase-js";

export type CaseRow = {
  id: string;
  /** null for a back-to-back case recorded before its number was known. */
  biopsy_no: string | null;
  /** The number heard when it couldn't be stored (a duplicate). */
  heard_biopsy_no: string | null;
  specimen_label: string | null;
  report_type: string;
  status: string;
  created_at: string;
  /** Sections with text. */
  filled: number;
  /** All sections of the case's report type. */
  total: number;
  sent_at: string | null;
  /** Set once the report is approved — emailed, or marked done after copying elsewhere. */
  approved_at: string | null;
  /** A test case (never used for learning). */
  is_test: boolean;
  /** Archived: hidden from the list, not counted, not sendable. */
  archived: boolean;
  /** Pending suggestions across the case's sections (0 = nothing to review). */
  toReview: number;
};

/** The lab's cases, newest first (the Cases screen and the computer's case queue). */
export async function loadCaseRows(
  supabase: SupabaseClient,
  labId: string
): Promise<{ cases: CaseRow[]; failed: boolean }> {
  const { data, error } = await supabase
    .from("cases")
    // "*": works before and after the test-cases migration (is_test).
    .select("*, case_sections ( text, suggestions ), email_log ( sent_at )")
    .eq("lab_id", labId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) console.error("Cases: reading cases failed", { code: error.code });

  const cases = (data ?? []).map((c) => {
    const sections = (c.case_sections ?? []) as { text: string | null; suggestions?: unknown[] }[];
    const sends = ((c.email_log ?? []) as { sent_at: string }[]).map((e) => e.sent_at).sort();
    return {
      id: c.id,
      biopsy_no: c.biopsy_no ?? null,
      heard_biopsy_no: (c.heard_biopsy_no as string | null) ?? null,
      specimen_label: c.specimen_label,
      report_type: (c.report_type as string | null) ?? "histopathology",
      status: c.status,
      created_at: c.created_at,
      filled: sections.filter((s) => (s.text ?? "").trim()).length,
      total: sections.length || 5,
      sent_at: sends.at(-1) ?? null,
      approved_at: (c.approved_at as string | null) ?? null,
      is_test: !!c.is_test,
      archived: !!c.archived,
      toReview: sections.reduce((n, s) => n + (Array.isArray(s.suggestions) ? s.suggestions.length : 0), 0),
    };
  });
  return { cases, failed: !!error };
}

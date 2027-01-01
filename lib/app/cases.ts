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
  /** Took an auto number the doctor hasn't confirmed yet ("Auto-numbered – check"). */
  autoNumbered?: boolean;
  /** Pending suggestions across the case's sections (0 = nothing to review). */
  toReview: number;
};

/**
 * The lab's cases, newest first (the Cases screen and the computer's case
 * queue). Uses the list_cases function, which returns per-case counts computed
 * in the database — never the section text — so the list stays small however
 * long the reports are. Falls back to the old embed query if the function
 * isn't there yet (before migration 20270102000000_list_cases.sql).
 */
export async function loadCaseRows(
  supabase: SupabaseClient,
  labId: string
): Promise<{ cases: CaseRow[]; failed: boolean }> {
  const { data, error } = await supabase.rpc("list_cases", { p_lab_id: labId });

  // The function is missing (migration not applied): use the old query so the
  // list still loads. PGRST202 = no such function; 404 on older PostgREST.
  if (error && (error.code === "PGRST202" || error.code === "404")) {
    return loadCaseRowsEmbed(supabase, labId);
  }
  if (error) console.error("Cases: reading cases failed", { code: error.code });

  const cases = ((data ?? []) as RpcRow[]).map((c) => ({
    id: c.id,
    biopsy_no: c.biopsy_no ?? null,
    heard_biopsy_no: c.heard_biopsy_no ?? null,
    specimen_label: c.specimen_label,
    report_type: c.report_type ?? "histopathology",
    status: c.status,
    created_at: c.created_at,
    filled: c.filled ?? 0,
    total: c.total || 5,
    sent_at: c.sent_at ?? null,
    approved_at: c.approved_at ?? null,
    is_test: !!c.is_test,
    archived: !!c.archived,
    autoNumbered: !!c.auto_numbered,
    toReview: c.to_review ?? 0,
  }));
  return { cases, failed: !!error };
}

type RpcRow = {
  id: string;
  biopsy_no: string | null;
  heard_biopsy_no: string | null;
  specimen_label: string | null;
  report_type: string | null;
  status: string;
  created_at: string;
  approved_at: string | null;
  is_test: boolean | null;
  archived: boolean | null;
  auto_numbered: boolean | null;
  filled: number | null;
  total: number | null;
  to_review: number | null;
  sent_at: string | null;
};

/** Pre-migration fallback: the original embed query (transfers section text). */
async function loadCaseRowsEmbed(
  supabase: SupabaseClient,
  labId: string
): Promise<{ cases: CaseRow[]; failed: boolean }> {
  const { data, error } = await supabase
    .from("cases")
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
      autoNumbered: !!(c.auto_numbered as boolean | null),
      toReview: sections.reduce((n, s) => n + (Array.isArray(s.suggestions) ? s.suggestions.length : 0), 0),
    };
  });
  return { cases, failed: !!error };
}

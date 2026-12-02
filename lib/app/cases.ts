import type { SupabaseClient } from "@supabase/supabase-js";

export type CaseRow = {
  id: string;
  biopsy_no: string;
  specimen_label: string | null;
  status: string;
  created_at: string;
  /** Sections with text. */
  filled: number;
  /** All sections of the case's report type. */
  total: number;
  sent_at: string | null;
};

/** The lab's cases, newest first (the Cases screen and the computer's case queue). */
export async function loadCaseRows(
  supabase: SupabaseClient,
  labId: string
): Promise<{ cases: CaseRow[]; failed: boolean }> {
  const { data, error } = await supabase
    .from("cases")
    .select("id, biopsy_no, specimen_label, status, created_at, case_sections ( text ), email_log ( sent_at )")
    .eq("lab_id", labId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) console.error("Cases: reading cases failed", { code: error.code });

  const cases = (data ?? []).map((c) => {
    const sections = (c.case_sections ?? []) as { text: string | null }[];
    const sends = ((c.email_log ?? []) as { sent_at: string }[]).map((e) => e.sent_at).sort();
    return {
      id: c.id,
      biopsy_no: c.biopsy_no,
      specimen_label: c.specimen_label,
      status: c.status,
      created_at: c.created_at,
      filled: sections.filter((s) => (s.text ?? "").trim()).length,
      total: sections.length || 5,
      sent_at: sends.at(-1) ?? null,
    };
  });
  return { cases, failed: !!error };
}

import { getAppContext } from "@/lib/app/context";
import CasesScreen, { type CaseRow } from "./components/CasesScreen";
import NoLab from "./components/NoLab";
import TabBar from "./components/TabBar";

export const metadata = { title: "Cases — OpenDesk" };

export default async function CasesPage() {
  const { supabase, lab } = await getAppContext();
  if (!lab) return <NoLab />;

  const { data, error } = await supabase
    .from("cases")
    .select("id, biopsy_no, specimen_label, status, created_at, updated_at, case_sections ( text ), email_log ( sent_at )")
    .eq("lab_id", lab.id)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) console.error("Cases: reading cases failed", { code: error.code });

  const cases: CaseRow[] = (data ?? []).map((c) => {
    const sections = (c.case_sections ?? []) as { text: string | null }[];
    const sends = ((c.email_log ?? []) as { sent_at: string }[]).map((e) => e.sent_at).sort();
    return {
      id: c.id,
      biopsy_no: c.biopsy_no,
      specimen_label: c.specimen_label,
      status: c.status,
      created_at: c.created_at,
      filled: sections.filter((s) => (s.text ?? "").trim()).length,
      sent_at: sends.at(-1) ?? null,
    };
  });

  return (
    <>
      <CasesScreen cases={cases} labId={lab.id} labName={lab.name} biopsyPattern={lab.biopsy_pattern} loadFailed={!!error} />
      <TabBar active="cases" />
    </>
  );
}

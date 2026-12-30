import { loadCaseRows } from "@/lib/app/cases";
import { redirect } from "next/navigation";
import { getAppContext, needsWelcome } from "@/lib/app/context";
import { visibleReportTypes } from "@/lib/app/reportTypes";
import CasesScreen from "./components/CasesScreen";
import NoLab from "./components/NoLab";

export const metadata = { title: "Cases — OpenDesk" };

export default async function CasesPage({ searchParams }: { searchParams: Promise<{ filter?: string; q?: string }> }) {
  const { filter, q } = await searchParams;
  const { supabase, lab } = await getAppContext();
  if (!lab) return <NoLab />;
  // The first-time welcome, once per person.
  if (await needsWelcome()) redirect("/app/welcome");
  const { cases, failed } = await loadCaseRows(supabase, lab.id);
  const reportTypes = visibleReportTypes(lab.hidden_report_types, cases.map((c) => c.report_type), lab.type_settings);

  return (
    <>
      <CasesScreen
        cases={cases}
        labId={lab.id}
        labName={lab.name}
        biopsyPattern={lab.biopsy_pattern}
        reportTypes={reportTypes}
        sectionLabels={lab.section_labels}
        loadFailed={failed}
        initialFilter={filter ?? "all"}
        initialQuery={q ?? ""}
      />
    </>
  );
}

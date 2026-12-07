import Link from "next/link";
import { getReportType, sectionKeys, sectionLabel } from "@/config/report-types";
import { requireStaff } from "@/lib/internal/staff";
import styles from "../../internal.module.css";
import { when } from "../../ui";

type View = { id: string; lab_id: string; biopsy_no: string; status: string; is_test: boolean; created_at: string; sections: { section_key: string; text: string }[] };

// One case's report, only while support access is allowed. The database
// checks the grant and logs this view (support_view_case). Read-only.
export default async function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireStaff(`/internal/cases/${id}`);
  const { data, error } = await supabase.rpc("support_view_case", { p_case_id: id });
  if (error || !data) {
    return (
      <>
        <h1 className={styles.h1}>Case not available</h1>
        <p className={styles.bad}>This lab hasn&apos;t allowed support access, or it has ended.</p>
      </>
    );
  }
  const v = data as View;
  const rt = getReportType("histopathology");
  const byKey = new Map(v.sections.map((s) => [s.section_key, s.text]));
  return (
    <>
      <p className={styles.small}>
        <Link href={`/internal/labs/${v.lab_id}/cases`}>← Cases</Link>
      </p>
      <h1 className={styles.h1}>
        {v.biopsy_no} {v.is_test && <span className={styles.badge}>test</span>}
      </h1>
      <p className={styles.sub}>
        {v.status} · created {when(v.created_at)} · this view is logged
      </p>
      <div className={styles.panel}>
        {sectionKeys(rt).map((k) => (
          <section key={k} style={{ marginBottom: 16 }}>
            <h2 className={styles.h2} style={{ margin: "0 0 4px", fontSize: 15 }}>
              {sectionLabel(rt, k)}
            </h2>
            <p className={styles.reportText}>{byKey.get(k)?.trim() || "—"}</p>
          </section>
        ))}
      </div>
    </>
  );
}

import Link from "next/link";
import { requireStaff } from "@/lib/internal/staff";
import styles from "../../../internal.module.css";
import { when } from "../../../ui";

type CaseRow = { id: string; biopsy_no: string; status: string; is_test: boolean; created_at: string; updated_at: string };

// A lab's cases, only while its admin has allowed support access. The
// database checks the grant and logs this view (support_lab_cases).
export default async function SupportCasesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireStaff(`/internal/labs/${id}/cases`);
  const { data, error } = await supabase.rpc("support_lab_cases", { p_lab_id: id });
  return (
    <>
      <p className={styles.small}>
        <Link href={`/internal/labs/${id}`}>← Lab</Link>
      </p>
      <h1 className={styles.h1}>Cases (support access)</h1>
      <p className={styles.sub}>Opening a case is logged and shown to the lab&apos;s admin.</p>
      {error ? (
        <p className={styles.bad}>This lab hasn&apos;t allowed support access, or it has ended.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Biopsy number</th>
                <th>Status</th>
                <th>Created</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {((data ?? []) as CaseRow[]).map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/internal/cases/${c.id}`}>{c.biopsy_no}</Link>
                    {c.is_test && <span className={styles.badge} style={{ marginLeft: 6 }}>test</span>}
                  </td>
                  <td>{c.status}</td>
                  <td>{when(c.created_at)}</td>
                  <td>{when(c.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

import { requireStaff } from "@/lib/internal/staff";
import styles from "../internal.module.css";
import { when } from "../ui";

type Action = { created_at: string; action: string; details: Record<string, unknown>; lab: string | null; staff: string | null };
type View = { viewed_at: string; action: string; lab: string | null; biopsy_no: string | null; staff: string | null };

// Every internal action, and every support view of a lab's cases.
// Neither list can be edited or deleted, by anyone.
export default async function AuditPage() {
  const { supabase } = await requireStaff("/internal/audit");
  const { data, error } = await supabase.rpc("internal_audit", { p_limit: 300 });
  const d = (data ?? { actions: [], support_views: [] }) as { actions: Action[]; support_views: View[] };
  return (
    <>
      <h1 className={styles.h1}>Audit log</h1>
      <p className={styles.sub}>Newest first. These records can&apos;t be changed or deleted.</p>
      {error && <p className={styles.bad}>The log couldn&apos;t be loaded.</p>}
      <h2 className={styles.h2}>Internal actions</h2>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Lab</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {d.actions.map((a, i) => (
              <tr key={i}>
                <td>{when(a.created_at)}</td>
                <td>{a.staff ?? "—"}</td>
                <td>{a.action}</td>
                <td>{a.lab ?? "—"}</td>
                <td className={styles.wrap}>
                  <code style={{ fontSize: 12 }}>{JSON.stringify(a.details)}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className={styles.h2}>Support views of lab cases</h2>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Lab</th>
              <th>What</th>
            </tr>
          </thead>
          <tbody>
            {d.support_views.map((v, i) => (
              <tr key={i}>
                <td>{when(v.viewed_at)}</td>
                <td>{v.staff ?? "—"}</td>
                <td>{v.lab ?? "—"}</td>
                <td>{v.action === "view_case" ? `Opened ${v.biopsy_no ?? "a case"}` : v.action === "view_case_history" ? `Opened the history of ${v.biopsy_no ?? "a case"}` : v.action === "view_feedback" ? "Viewed suggestion outcomes" : "Listed cases"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

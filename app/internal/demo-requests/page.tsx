import { requireStaff } from "@/lib/internal/staff";
import styles from "../internal.module.css";
import { when } from "../ui";
import DemoRow from "./DemoRow";

export type DemoRequest = {
  id: string;
  name: string;
  lab_name: string;
  city: string;
  phone: string;
  email: string;
  cases_per_month: string | null;
  status: string;
  lab_id: string | null;
  created_at: string;
};

export default async function DemoRequestsPage() {
  const { supabase } = await requireStaff("/internal/demo-requests");
  const { data, error } = await supabase.rpc("internal_demo_requests");
  const rows = (data ?? []) as DemoRequest[];
  return (
    <>
      <h1 className={styles.h1}>Demo requests</h1>
      <p className={styles.sub}>From the website&apos;s Book a demo form (each is also emailed).</p>
      {error && <p className={styles.bad}>The requests couldn&apos;t be loaded.</p>}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Received</th>
              <th>Name</th>
              <th>Lab</th>
              <th>Contact</th>
              <th>Cases / month</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <DemoRow key={r.id} r={r} received={when(r.created_at)} />
            ))}
            {!rows.length && !error && (
              <tr>
                <td colSpan={7} className={styles.small}>
                  No requests yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

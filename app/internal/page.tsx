import Link from "next/link";
import { costPerCase, costsByLab, inr, type UsageRow } from "@/lib/internal/costs";
import { requireStaff } from "@/lib/internal/staff";
import styles from "./internal.module.css";
import { StatusBadge, when } from "./ui";

type LabRow = {
  id: string;
  name: string;
  city: string | null;
  status: "trial" | "active" | "paused";
  plan: string | null;
  case_limit: number | null;
  trial_ends_at: string | null;
  members: number;
  cases_this_month: number;
  test_cases_this_month: number;
  last_activity: string | null;
};

// Labs list: counts, dates and costs only (never report text).
export default async function InternalLabsPage() {
  const { supabase } = await requireStaff();
  const [{ data: labs, error }, { data: usage }] = await Promise.all([
    supabase.rpc("internal_labs"),
    supabase.rpc("internal_usage_this_month"),
  ]);
  const costs = costsByLab((usage ?? []) as UsageRow[]);
  const rows = (labs ?? []) as LabRow[];

  return (
    <>
      <h1 className={styles.h1}>Labs</h1>
      <p className={styles.sub}>
        This month (India time). Costs are estimates: Claude at list price, speech-to-text at the rates in lib/internal/costs.ts.
      </p>
      {error && <p className={styles.bad}>The labs couldn&apos;t be loaded.</p>}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Lab</th>
              <th>City</th>
              <th>Status</th>
              <th>Plan</th>
              <th className={styles.num}>Cases / limit</th>
              <th>Last activity</th>
              <th className={styles.num}>AI</th>
              <th className={styles.num}>Speech</th>
              <th className={styles.num}>Total</th>
              <th className={styles.num}>Per case</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const c = costs.get(l.id);
              const over = l.case_limit !== null && l.cases_this_month > l.case_limit;
              return (
                <tr key={l.id}>
                  <td>
                    <Link href={`/internal/labs/${l.id}`} style={{ fontWeight: 600 }}>
                      {l.name}
                    </Link>
                    <div className={styles.small}>{l.members} member{l.members === 1 ? "" : "s"}</div>
                  </td>
                  <td>{l.city ?? "—"}</td>
                  <td>
                    <StatusBadge status={l.status} />
                    {l.status === "trial" && l.trial_ends_at && <div className={styles.small}>until {l.trial_ends_at}</div>}
                  </td>
                  <td>{l.plan ?? "—"}</td>
                  <td className={`${styles.num} ${over ? styles.bad : ""}`}>
                    {l.cases_this_month}
                    {l.case_limit !== null ? ` / ${l.case_limit}` : ""}
                    {l.test_cases_this_month > 0 && <div className={styles.small}>+{l.test_cases_this_month} test</div>}
                  </td>
                  <td>{when(l.last_activity)}</td>
                  <td className={styles.num}>{inr(c?.aiInr ?? 0)}</td>
                  <td className={styles.num}>{inr(c?.speechInr ?? 0)}</td>
                  <td className={styles.num}>
                    {inr(c?.totalInr ?? 0)}
                    {c?.unpriced && <div className={styles.small}>some usage unpriced</div>}
                  </td>
                  <td className={styles.num}>{inr(costPerCase(c?.totalInr ?? 0, l.cases_this_month))}</td>
                </tr>
              );
            })}
            {!rows.length && !error && (
              <tr>
                <td colSpan={10} className={styles.small}>
                  No labs yet. <Link href="/internal/labs/new">Create the first one</Link>.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

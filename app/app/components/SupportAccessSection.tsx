"use client";

import { useTransition, useState } from "react";
import { formatWhen } from "@/lib/app/format";
import { grantSupportAccess, revokeSupportAccess } from "../settings/actions";
import styles from "../ui.module.css";

/** Lab admins: let OpenDesk support see the lab's cases for 24 hours. */
export default function SupportAccessSection({ until, views }: { until: string | null; views: { viewed_at: string; action: string }[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ error: string | null }>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.error) setError(r.error);
    });

  return (
    <>
      <h2 className={styles.groupLabel}>OpenDesk support access</h2>
      <div className={styles.group} style={{ padding: "12px 16px" }}>
        {until ? (
          <>
            <p style={{ margin: "0 0 10px" }}>
              On until <strong>{formatWhen(until)}</strong>. OpenDesk support can open this lab&apos;s cases until then; every case they open is
              listed below.
            </p>
            <button type="button" className={`${styles.button} ${styles.buttonBlock}`} disabled={pending} onClick={() => run(revokeSupportAccess)}>
              {pending ? "Ending…" : "End support access now"}
            </button>
          </>
        ) : (
          <>
            <p style={{ margin: "0 0 10px" }}>
              Off. OpenDesk staff can&apos;t see your reports. If you need help with a case, allow access for 24 hours; it ends by itself.
            </p>
            <button type="button" className={`${styles.button} ${styles.buttonBlock}`} disabled={pending} onClick={() => run(grantSupportAccess)}>
              {pending ? "Allowing…" : "Allow access for 24 hours"}
            </button>
          </>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
      {views.length > 0 && (
        <div className={styles.group} style={{ marginTop: 8 }}>
          {views.slice(0, 10).map((v, i) => (
            <div key={i} className={styles.row}>
              <span className={styles.rowMain}>{v.action === "view_case" ? "Opened a case" : v.action === "view_case_history" ? "Opened a case’s history" : v.action === "view_feedback" ? "Viewed suggestion outcomes" : "Listed your cases"}</span>
              <span className={styles.rowTime}>{formatWhen(v.viewed_at)}</span>
            </div>
          ))}
        </div>
      )}
      <p className={styles.groupFooter}>Only lab admins see this. Every view by OpenDesk support is recorded and can&apos;t be deleted.</p>
    </>
  );
}

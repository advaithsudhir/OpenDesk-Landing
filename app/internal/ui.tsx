import styles from "./internal.module.css";

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—";

export function StatusBadge({ status }: { status: string }) {
  const cls = status === "paused" ? styles.badgeOff : status === "trial" ? styles.badgeWarn : "";
  return <span className={`${styles.badge} ${cls}`}>{status}</span>;
}

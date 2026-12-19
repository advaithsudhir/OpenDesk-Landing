// Accuracy over time: a per-week table of dictation quality (counts only,
// no report text). Used in Settings and the internal console. No client
// hooks, so it renders on the server or inside a client component.

import styles from "../ui.module.css";

export type WeekStat = {
  week: string; // ISO date (Monday)
  cases: number;
  sections_dictated: number;
  sections_unchanged: number;
  manual_edits: number;
  re_recordings: number;
  sugg_accepted: number;
  sugg_kept: number;
  sugg_ignored: number;
};

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((100 * n) / d)}%` : "—");
const per = (n: number, d: number) => (d > 0 ? (n / d).toFixed(1) : "—");
const weekLabel = (iso: string) => {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

export default function AccuracyOverTime({ rows }: { rows: WeekStat[] }) {
  // Only weeks with activity, newest first.
  const active = rows.filter((r) => r.cases > 0 || r.sugg_accepted + r.sugg_kept + r.sugg_ignored > 0).slice().reverse();
  if (!active.length) {
    return (
      <p className={styles.row} style={{ color: "var(--secondary)" }}>
        No approved cases yet. Numbers appear here once reports are approved.
      </p>
    );
  }
  return (
    <div className={styles.statsScroll}>
      <table className={styles.statsTable}>
        <thead>
          <tr>
            <th scope="col">Week of</th>
            <th scope="col">Cases</th>
            <th scope="col">Unchanged</th>
            <th scope="col">Edits/case</th>
            <th scope="col">Re-records/case</th>
            <th scope="col">Suggestions ✓/kept/ignored</th>
          </tr>
        </thead>
        <tbody>
          {active.map((r) => (
            <tr key={r.week}>
              <th scope="row">{weekLabel(r.week)}</th>
              <td>{r.cases}</td>
              <td>{pct(r.sections_unchanged, r.sections_dictated)}</td>
              <td>{per(r.manual_edits, r.cases)}</td>
              <td>{per(r.re_recordings, r.cases)}</td>
              <td>
                {r.sugg_accepted}/{r.sugg_kept}/{r.sugg_ignored}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

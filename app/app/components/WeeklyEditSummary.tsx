// Weekly edit summary for the internal console: which sections a lab's
// doctors edit most, the corrections they repeat, how many cases were
// finished this week, and the share of sections approved with no edits,
// week by week. INTERNAL STATS ONLY — counts and de-identified "from → to"
// word swaps, never report text. Server-renderable (no client hooks).

import { REPORT_TYPES } from "../../../config/report-types";
import styles from "../ui.module.css";

export type EditSummarySection = { section_key: string; edits: number };
export type EditSummaryCorrection = { from: string; to: string; count: number };
export type WeekRow = { week: string; cases: number; sections_dictated: number; sections_unchanged: number };

// A section_key may appear in more than one report type; use the first label
// we find, falling back to a humanised key. (Keys like "diagnosis" are shared.)
function labelForKey(key: string): string {
  for (const rt of Object.values(REPORT_TYPES)) {
    const s = rt.sections.find((x) => x.key === key);
    if (s) return s.label;
  }
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((100 * n) / d)}%` : "—");
const weekLabel = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });

export default function WeeklyEditSummary({
  sinceDays,
  topSections,
  topCorrections,
  weeks,
}: {
  sinceDays: number;
  topSections: EditSummarySection[];
  topCorrections: EditSummaryCorrection[];
  weeks: WeekRow[];
}) {
  const windowLabel = sinceDays === 7 ? "last 7 days" : `last ${sinceDays} days`;
  // Only weeks with approved cases, newest first.
  const activeWeeks = weeks.filter((w) => w.cases > 0).slice().reverse();
  const thisWeek = activeWeeks[0] ?? null;

  return (
    <>
      <p className={styles.row} style={{ marginTop: 0, color: "var(--secondary)" }}>
        {thisWeek ? (
          <>
            This week: <strong>{thisWeek.cases}</strong> {thisWeek.cases === 1 ? "case" : "cases"} finished ·{" "}
            <strong>{pct(thisWeek.sections_unchanged, thisWeek.sections_dictated)}</strong> of sections approved with no edits.
          </>
        ) : (
          <>No cases finished yet this week.</>
        )}
      </p>

      <div className={styles.statsScroll} style={{ display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
        <div>
          <h3 className={styles.small} style={{ margin: "0 0 6px", fontWeight: 600 }}>
            Most-edited sections · {windowLabel}
          </h3>
          {topSections.length === 0 ? (
            <p className={styles.small} style={{ margin: 0, color: "var(--secondary)" }}>No edits in the {windowLabel}.</p>
          ) : (
            <table className={styles.statsTable}>
              <tbody>
                {topSections.map((s) => (
                  <tr key={s.section_key}>
                    <th scope="row">{labelForKey(s.section_key)}</th>
                    <td>{s.edits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div>
          <h3 className={styles.small} style={{ margin: "0 0 6px", fontWeight: 600 }}>
            Repeated corrections · {windowLabel} <span style={{ color: "var(--secondary)", fontWeight: 400 }}>(seen ≥2×)</span>
          </h3>
          {topCorrections.length === 0 ? (
            <p className={styles.small} style={{ margin: 0, color: "var(--secondary)" }}>No corrections repeated yet.</p>
          ) : (
            <table className={styles.statsTable}>
              <tbody>
                {topCorrections.map((c) => (
                  <tr key={`${c.from}→${c.to}`}>
                    <th scope="row" style={{ fontWeight: 400, whiteSpace: "normal" }}>
                      <span style={{ color: "var(--secondary)" }}>{c.from || "—"}</span> → <strong>{c.to || "—"}</strong>
                    </th>
                    <td>×{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className={styles.statsScroll} style={{ marginTop: 16 }}>
        <h3 className={styles.small} style={{ margin: "0 0 6px", fontWeight: 600 }}>
          By week
        </h3>
        {activeWeeks.length === 0 ? (
          <p className={styles.small} style={{ margin: 0, color: "var(--secondary)" }}>No approved cases yet.</p>
        ) : (
          <table className={styles.statsTable}>
            <thead>
              <tr>
                <th scope="col">Week of</th>
                <th scope="col">Cases done</th>
                <th scope="col">Approved without edits</th>
              </tr>
            </thead>
            <tbody>
              {activeWeeks.map((w) => (
                <tr key={w.week}>
                  <th scope="row">{weekLabel(w.week)}</th>
                  <td>{w.cases}</td>
                  <td>{pct(w.sections_unchanged, w.sections_dictated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

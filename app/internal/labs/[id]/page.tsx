import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/internal/staff";
import styles from "../../internal.module.css";
import { StatusBadge, when } from "../../ui";
import AccuracyOverTime, { type WeekStat } from "../../../app/components/AccuracyOverTime";
import WeeklyEditSummary from "../../../app/components/WeeklyEditSummary";
import { editSummary, type EditSummaryRow } from "@/lib/pipeline/labLearning";
import LabControls from "./LabControls";
import MemberControls from "./MemberControls";

type Member = {
  user_id: string;
  full_name: string | null;
  role: string;
  email: string | null;
  invited_at: string | null;
  accepted_at: string | null;
  first_login_at: string | null;
  last_sign_in_at: string | null;
  deactivated_at: string | null;
};
type Detail = {
  lab: {
    id: string;
    name: string;
    city: string | null;
    status: string;
    plan: string | null;
    case_limit: number | null;
    trial_ends_at: string | null;
    report_header: string | null;
    report_email: string;
    biopsy_pattern: string | null;
    test_biopsy_numbers: string[];
    created_at: string;
    glossary_terms: number;
    templates: number;
  };
  members: Member[];
  checklist: Record<"invited" | "first_login" | "first_dictation" | "first_approved" | "first_email", string | null>;
  cases_this_month_by_type: { report_type: string; name: string | null; cases: number }[];
  support_access_until: string | null;
};

const STEPS: [keyof Detail["checklist"], string][] = [
  ["invited", "Invited"],
  ["first_login", "First login"],
  ["first_dictation", "First dictation"],
  ["first_approved", "First approved report"],
  ["first_email", "First report emailed"],
];

// One lab: settings, onboarding checklist, members, support actions.
// Counts, dates and settings only — never report text.
export default async function InternalLabPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireStaff(`/internal/labs/${id}`);
  const { data, error } = await supabase.rpc("internal_lab_detail", { p_lab_id: id });
  if (error || !data) notFound();
  const d = data as Detail;
  const l = d.lab;
  // Accuracy over time (counts only; staff are allowed by lab_weekly_stats).
  const { data: weekly } = await supabase.rpc("lab_weekly_stats", { p_lab_id: id, p_weeks: 12 });

  // Weekly edit summary: which sections are edited most and which corrections
  // repeat (last 7 days). The RPC returns only section_key / changes / time —
  // never report text — and aggregation to counts happens here.
  const EDIT_WINDOW_DAYS = 7;
  const { data: editRows } = await supabase.rpc("lab_edit_activity", { p_lab_id: id, p_days: EDIT_WINDOW_DAYS });
  const edits = editSummary((editRows ?? []) as EditSummaryRow[]);

  return (
    <>
      <p className={styles.small}>
        <Link href="/internal">← Labs</Link>
      </p>
      <h1 className={styles.h1}>
        {l.name} <StatusBadge status={l.status} />
      </h1>
      <p className={styles.sub}>
        {l.city ?? "No city"} · created {when(l.created_at)}
      </p>

      <div className={styles.grid2}>
        <section className={styles.panel} aria-labelledby="checklist">
          <h2 id="checklist" className={styles.h2} style={{ marginTop: 0 }}>
            Onboarding
          </h2>
          <ol className={styles.check}>
            {STEPS.map(([k, label]) => (
              <li key={k}>
                <span className={d.checklist[k] ? styles.done : styles.todo}>
                  {d.checklist[k] ? "✓ " : "○ "}
                  {label}
                </span>
                <span className={styles.small}>{when(d.checklist[k])}</span>
              </li>
            ))}
          </ol>
          <p className={styles.small}>“Emailed” means Resend accepted the email; delivery to the inbox isn&apos;t tracked yet.</p>
        </section>

        <section className={styles.panel} aria-labelledby="plan">
          <h2 id="plan" className={styles.h2} style={{ marginTop: 0 }}>
            Plan and status
          </h2>
          <LabControls labId={l.id} status={l.status} plan={l.plan ?? ""} caseLimit={l.case_limit === null ? "" : String(l.case_limit)} trialEndsAt={l.trial_ends_at ?? ""} />
        </section>
      </div>

      <h2 className={styles.h2}>Members</h2>
      <MemberControls labId={l.id} labName={l.name} members={d.members} />

      <div className={styles.grid2} style={{ marginTop: 16 }}>
        <section className={styles.panel} aria-labelledby="settings">
          <h2 id="settings" className={styles.h2} style={{ marginTop: 0 }}>
            Settings
          </h2>
          <table className={styles.table}>
            <tbody>
              <tr>
                <th>Report email</th>
                <td className={styles.wrap}>{l.report_email}</td>
              </tr>
              <tr>
                <th>Report header</th>
                <td className={styles.wrap}>{l.report_header ?? "(lab name)"}</td>
              </tr>
              <tr>
                <th>Biopsy pattern</th>
                <td>
                  <code>{l.biopsy_pattern ?? "—"}</code>
                </td>
              </tr>
              <tr>
                <th>Test numbers</th>
                <td className={styles.wrap}>{l.test_biopsy_numbers?.join(", ") || "—"}</td>
              </tr>
              <tr>
                <th>Glossary / templates</th>
                <td>
                  {l.glossary_terms} words / {l.templates} templates
                </td>
              </tr>
              <tr>
                <th>Cases this month</th>
                <td>
                  {d.cases_this_month_by_type.length === 0
                    ? "—"
                    : d.cases_this_month_by_type
                        .map((t) => `${t.name ?? t.report_type}: ${t.cases}`)
                        .join(" · ")}
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className={styles.panel} aria-labelledby="support">
          <h2 id="support" className={styles.h2} style={{ marginTop: 0 }}>
            Support access
          </h2>
          {d.support_access_until ? (
            <>
              <p style={{ marginTop: 0 }}>
                The lab&apos;s admin allowed access until <strong>{when(d.support_access_until)}</strong>. Every case you open is logged and
                visible to the lab&apos;s admin.
              </p>
              <Link href={`/internal/labs/${l.id}/cases`}>View the lab&apos;s cases</Link>
            </>
          ) : (
            <p style={{ marginTop: 0 }} className={styles.small}>
              Not granted. Report text is visible only when a lab admin allows support access for 24 hours (Settings → OpenDesk support access).
            </p>
          )}
        </section>
      </div>

      <section className={styles.panel} aria-labelledby="edits" style={{ marginTop: 16 }}>
        <h2 id="edits" className={styles.h2} style={{ marginTop: 0 }}>
          Weekly edit summary
        </h2>
        <p className={styles.small} style={{ marginTop: 0 }}>
          Internal stats only — section and correction counts, never report text. Most-edited sections and repeated
          corrections over the last 7 days; cases finished and the share of sections approved unchanged, week by week.
        </p>
        <WeeklyEditSummary
          sinceDays={EDIT_WINDOW_DAYS}
          topSections={edits.sections}
          topCorrections={edits.topCorrections}
          weeks={(weekly ?? []) as WeekStat[]}
        />
      </section>

      <section className={styles.panel} aria-labelledby="accuracy" style={{ marginTop: 16 }}>
        <h2 id="accuracy" className={styles.h2} style={{ marginTop: 0 }}>
          Accuracy over time
        </h2>
        <p className={styles.small} style={{ marginTop: 0 }}>
          Counts only — no report text. By week: approved cases, how often the report was approved exactly as dictated,
          typed edits and re-recordings per case, and suggestions accepted / kept / ignored.
        </p>
        <AccuracyOverTime rows={(weekly ?? []) as WeekStat[]} />
      </section>
    </>
  );
}

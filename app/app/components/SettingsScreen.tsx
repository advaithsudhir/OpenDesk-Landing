"use client";

import { useState, useTransition } from "react";
import { logout } from "../actions";
import {
  addGlossaryTerm,
  removeGlossaryTerm,
  setMatchDecimals,
  updateReportEmail,
  type ActionResult,
} from "../settings/actions";
import styles from "../ui.module.css";

const ROLE_LABELS: Record<string, string> = { admin: "Admin", doctor: "Doctor", staff: "Staff" };

export default function SettingsScreen({
  lab,
  members,
  isAdmin,
  canEditGlossary,
  email,
}: {
  lab: { name: string; report_email: string; match_decimals: boolean; glossary: string[] };
  members: { id: string; name: string; role: string; isYou: boolean }[];
  isAdmin: boolean;
  canEditGlossary: boolean;
  email: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [reportEmail, setReportEmail] = useState(lab.report_email);
  const [newTerm, setNewTerm] = useState("");

  const run = (action: () => Promise<ActionResult>, done?: string, after?: () => void) =>
    startTransition(async () => {
      setError(null);
      setSaved(null);
      const res = await action();
      if (res.error) setError(res.error);
      else {
        if (done) setSaved(done);
        after?.();
      }
    });

  return (
    <main className={styles.page}>
      <div className={styles.topBar}>
        <span className={styles.labName}>{lab.name}</span>
      </div>
      <h1 className={styles.largeTitle}>Settings</h1>

      <div aria-live="polite">
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {saved && <p className={styles.notice}>{saved}</p>}
      </div>

      <h2 className={styles.groupLabel}>Lab</h2>
      <div className={styles.group}>
        <div className={styles.fieldRow}>
          <span className={styles.fieldLabel}>Name</span>
          <span className={styles.fieldInput} style={{ color: "var(--secondary)" }}>
            {lab.name}
          </span>
        </div>
        <form
          className={styles.fieldRow}
          onSubmit={(e) => {
            e.preventDefault();
            run(() => updateReportEmail(reportEmail), "Report email saved.");
          }}
        >
          <label htmlFor="report-email" className={styles.fieldLabel}>
            Report email
          </label>
          <input
            id="report-email"
            type="email"
            className={styles.fieldInput}
            value={reportEmail}
            onChange={(e) => setReportEmail(e.target.value)}
            disabled={!isAdmin || pending}
            autoCapitalize="off"
            autoCorrect="off"
          />
          {isAdmin && reportEmail.trim() !== lab.report_email && (
            <button type="submit" className={`${styles.textButton} ${styles.textButtonStrong}`} disabled={pending}>
              Save
            </button>
          )}
        </form>
        <div className={styles.switchRow}>
          <span id="match-decimals-label">
            Match decimals
            <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
              “two point five by two” → {lab.match_decimals ? "2.5 × 2.0 cm" : "2.5 × 2 cm"}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            className={styles.toggle}
            aria-checked={lab.match_decimals}
            aria-labelledby="match-decimals-label"
            disabled={!isAdmin || pending}
            onClick={() => run(() => setMatchDecimals(!lab.match_decimals), "Number style saved.")}
          />
        </div>
      </div>
      {!isAdmin && <p className={styles.groupFooter}>Only a lab admin can change the report email and number style.</p>}

      <h2 className={styles.groupLabel}>
        <span>Glossary</span>
        <span className={styles.groupLabelNote}>{lab.glossary.length} words</span>
      </h2>
      <div className={styles.group}>
        {canEditGlossary && (
          <form
            className={styles.inlineForm}
            onSubmit={(e) => {
              e.preventDefault();
              run(() => addGlossaryTerm(newTerm), undefined, () => setNewTerm(""));
            }}
          >
            <label htmlFor="new-term" className={styles.srOnly}>
              New glossary word
            </label>
            <input
              id="new-term"
              className={styles.fieldBlockInput}
              value={newTerm}
              onChange={(e) => setNewTerm(e.target.value)}
              placeholder="Add a word or phrase"
              autoCapitalize="off"
              disabled={pending}
            />
            <button type="submit" className={`${styles.button} ${styles.buttonSmall}`} disabled={pending || !newTerm.trim()}>
              Add
            </button>
          </form>
        )}
        {lab.glossary.length === 0 ? (
          <p className={styles.row} style={{ color: "var(--secondary)" }}>
            No words yet.
          </p>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {lab.glossary.map((term, i) => (
              <li key={term} className={`${styles.row} ${i === 0 && canEditGlossary ? styles.rowDivided : ""}`} style={{ paddingTop: 0, paddingBottom: 0 }}>
                <span className={styles.rowMain}>{term}</span>
                {canEditGlossary && (
                  <button
                    type="button"
                    className={`${styles.textButton} ${styles.destructive}`}
                    style={{ fontSize: 15 }}
                    disabled={pending}
                    onClick={() => run(() => removeGlossaryTerm(term))}
                    aria-label={`Remove ${term}`}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className={styles.groupFooter}>
        Words the speech-to-text listens for and the spellings the report uses.
        {!canEditGlossary && " Only doctors and admins can change it."}
      </p>

      <h2 className={styles.groupLabel}>Members</h2>
      <div className={styles.group}>
        {members.map((m) => (
          <div key={m.id} className={styles.row}>
            <span className={styles.rowMain}>
              {m.name}
              {m.isYou && <span className={styles.muted}> (you)</span>}
            </span>
            <span className={styles.rowTime}>{ROLE_LABELS[m.role] ?? m.role}</span>
          </div>
        ))}
      </div>

      <div className={styles.group} style={{ marginTop: 32 }}>
        <form action={logout}>
          <button type="submit" className={`${styles.row} ${styles.destructive}`} style={{ justifyContent: "center" }}>
            Log out
          </button>
        </form>
      </div>
      {email && <p className={styles.groupFooter} style={{ textAlign: "center" }}>Logged in as {email}</p>}
    </main>
  );
}

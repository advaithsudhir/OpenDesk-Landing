"use client";

import { useState, useTransition } from "react";
import { logout } from "../actions";
import {
  addGlossaryTerm,
  deleteLearnedPref,
  removeGlossaryTerm,
  setHeadingWords,
  setLearnedPref,
  setMatchDecimals,
  setTestBiopsyNumbers,
  updateReportEmail,
  type ActionResult,
} from "../settings/actions";
import type { PrefKind } from "@/lib/pipeline/preferences";
import AccuracyOverTime, { type WeekStat } from "./AccuracyOverTime";
import { histopathology } from "@/config/report-types";
import { formatWhen, SECTION_LABELS, SECTION_ORDER } from "@/lib/app/format";
import HoldKeySetting from "./HoldKeySetting";
import MembersSection, { type MemberRow } from "./MembersSection";
import ReportTypesSection, { type RTInfo, type StandardPhraseRow } from "./ReportTypesSection";
import SupportAccessSection from "./SupportAccessSection";
import styles from "../ui.module.css";


type PrefCandidate = { id: string | null; from: string; to: string; kind: PrefKind; auto: boolean; occurrences: number; starter?: boolean };
type PrefRule = { id: string; from: string; to: string; kind: PrefKind; auto: boolean; status: "approved" | "off" };

export default function SettingsScreen({
  lab,
  members,
  support,
  isAdmin,
  canEditGlossary,
  email,
  learned,
  preferences,
  weeklyStats,
  reportTypes,
}: {
  lab: {
    name: string;
    report_email: string;
    match_decimals: boolean;
    glossary: string[];
    heading_words: Record<string, string[]>;
    test_biopsy_numbers: string[];
    hidden_report_types: string[];
    section_labels: Record<string, string>;
    smear_year_digits: 2 | 4;
    smear_prefix: string;
    note_on_abnormal: boolean;
  };
  members: MemberRow[];
  /** Lab admins only: OpenDesk support access. */
  support: { until: string | null; views: { viewed_at: string; action: string }[] } | null;
  isAdmin: boolean;
  canEditGlossary: boolean;
  /** Glossary words added automatically: lower-case word → date added. */
  learned: Record<string, string>;
  /** Learned preferences: candidates to decide on, and the rules already set. */
  preferences: { candidates: PrefCandidate[]; rules: PrefRule[] };
  /** Per-week dictation quality (counts only). */
  weeklyStats: WeekStat[];
  email: string | null;
  /** The lab's report types (for the picker/labels) and its standard phrases. */
  reportTypes: { types: RTInfo[]; phrases: StandardPhraseRow[] };
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [reportEmail, setReportEmail] = useState(lab.report_email);
  const [newTerm, setNewTerm] = useState("");
  const initialHeadings = Object.fromEntries(SECTION_ORDER.map((k) => [k, (lab.heading_words[k] ?? []).join(", ")]));
  const [headings, setHeadings] = useState<Record<string, string>>(initialHeadings);
  const initialTestNumbers = lab.test_biopsy_numbers.join(", ");
  const [testNumbers, setTestNumbers] = useState(initialTestNumbers);
  // Candidates the doctor chose "Not now" on: hidden until the page reloads.
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const prefKey = (from: string, to: string) => `${from.toLowerCase()}→${to.toLowerCase()}`;
  const candidates = preferences.candidates.filter((c) => !dismissed.has(prefKey(c.from, c.to)));
  const headingsChanged = SECTION_ORDER.some((k) => headings[k] !== initialHeadings[k]);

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
                <span className={styles.rowMain}>
                  {term}
                  {learned[term.toLowerCase()] && (
                    <span className={styles.rowSub} style={{ display: "block" }}>
                      Added automatically · {formatWhen(learned[term.toLowerCase()])}
                    </span>
                  )}
                </span>
                {canEditGlossary && (
                  <button
                    type="button"
                    className={`${styles.textButton} ${styles.destructive}`}
                    style={{ fontSize: 15 }}
                    disabled={pending}
                    onClick={() => {
                      if (learned[term.toLowerCase()] && !window.confirm(`Remove "${term}"? It was added automatically and won't be added again.`)) return;
                      run(() => removeGlossaryTerm(term));
                    }}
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

      {(canEditGlossary || preferences.rules.length > 0) && (
        <>
          <h2 className={styles.groupLabel}>Learned preferences</h2>
          <div className={styles.group}>
            {canEditGlossary && candidates.length === 0 && preferences.rules.length === 0 && (
              <p className={styles.row} style={{ color: "var(--secondary)" }}>
                Nothing yet. When your lab makes the same change a few times, it shows up here for you to approve.
              </p>
            )}

            {canEditGlossary &&
              candidates.map((c) => (
                <div key={prefKey(c.from, c.to)} className={styles.prefCard}>
                  <p className={styles.prefText}>
                    {c.starter ? "A common convention: write " : "You often write "}
                    “<b>{c.from}</b>” as “<b>{c.to}</b>”.
                  </p>
                  <p className={styles.rowSub} style={{ whiteSpace: "normal" }}>
                    {c.auto
                      ? "Do this automatically from now on?"
                      : "This touches a number, a side or an important word, so it can only ever be a suggestion — never automatic. Offer it each time?"}
                  </p>
                  <div className={styles.prefActions}>
                    <button
                      type="button"
                      className={`${styles.button} ${styles.buttonSmall}`}
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => setLearnedPref({ from: c.from, to: c.to, kind: c.kind, status: "approved" }),
                          c.auto ? "Rule added." : "Suggestion added."
                        )
                      }
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      className={`${styles.button} ${styles.buttonSmall} ${styles.buttonQuiet}`}
                      disabled={pending}
                      onClick={() => run(() => setLearnedPref({ from: c.from, to: c.to, kind: c.kind, status: "declined" }), "Won't suggest that.")}
                    >
                      No
                    </button>
                    <button
                      type="button"
                      className={styles.textButton}
                      disabled={pending}
                      onClick={() => setDismissed((d) => new Set(d).add(prefKey(c.from, c.to)))}
                    >
                      Not now
                    </button>
                  </div>
                </div>
              ))}

            {preferences.rules.length > 0 && (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {preferences.rules.map((r, i) => (
                  <li
                    key={r.id}
                    className={`${styles.row} ${i === 0 && canEditGlossary && candidates.length > 0 ? styles.rowDivided : ""}`}
                    style={{ paddingTop: 0, paddingBottom: 0 }}
                  >
                    <span className={styles.rowMain}>
                      “{r.from}” → “{r.to}”
                      <span className={styles.rowSub} style={{ display: "block" }}>
                        {r.status === "off" ? "Off" : r.auto ? "Applied automatically" : "Offered as a suggestion"}
                      </span>
                    </span>
                    {canEditGlossary && (
                      <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <button
                          type="button"
                          role="switch"
                          className={styles.toggle}
                          aria-checked={r.status === "approved"}
                          aria-label={`Turn this rule ${r.status === "approved" ? "off" : "on"}`}
                          disabled={pending}
                          onClick={() =>
                            run(() =>
                              setLearnedPref({ from: r.from, to: r.to, kind: r.kind, status: r.status === "approved" ? "off" : "approved" })
                            )
                          }
                        />
                        <button
                          type="button"
                          className={`${styles.textButton} ${styles.destructive}`}
                          style={{ fontSize: 15 }}
                          disabled={pending}
                          onClick={() => {
                            if (window.confirm("Remove this rule? The app will stop using it.")) run(() => deleteLearnedPref(r.id));
                          }}
                          aria-label="Remove rule"
                        >
                          Remove
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className={styles.groupFooter}>
            The app applies the safe rules automatically and shows “Lab preference applied” on each change, with one-tap undo. Anything that touches a number, a side or
            an important word is only ever suggested, never changed on its own.
            {!canEditGlossary && " Only doctors and admins can change these."}
          </p>
        </>
      )}

      {reportTypes.types.length > 0 && (
        <ReportTypesSection
          reportTypes={reportTypes.types}
          hidden={lab.hidden_report_types}
          sectionLabels={lab.section_labels}
          smearYearDigits={lab.smear_year_digits}
          smearPrefix={lab.smear_prefix}
          noteOnAbnormal={lab.note_on_abnormal}
          phrases={reportTypes.phrases}
          isAdmin={isAdmin}
          canEdit={canEditGlossary}
          onError={(m) => {
            setError(m);
            setSaved(null);
          }}
          onSaved={(m) => {
            setSaved(m);
            setError(null);
          }}
        />
      )}

      <h2 className={styles.groupLabel}>Accuracy over time</h2>
      <div className={styles.group} style={{ padding: "8px 12px" }}>
        <AccuracyOverTime rows={weeklyStats} />
      </div>
      <p className={styles.groupFooter}>
        By week: how often the report was approved exactly as dictated, typed edits and re-recordings per case, and how
        suggestions were handled. Counts only — no report text leaves the lab.
      </p>

      <h2 className={styles.groupLabel}>Section heading words</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => setHeadingWords(headings), "Heading words saved.");
        }}
      >
        <div className={styles.group}>
          {SECTION_ORDER.map((key) => {
            const h = histopathology.headings[key];
            const builtIn = h ? [...h.strong, ...h.startOnly, ...h.sentence] : [];
            return (
              <div key={key} className={styles.fieldBlock}>
                <label htmlFor={`headings-${key}`} className={styles.fieldBlockLabel}>
                  {SECTION_LABELS[key]}
                </label>
                <input
                  id={`headings-${key}`}
                  className={styles.fieldBlockInput}
                  value={headings[key]}
                  onChange={(e) => setHeadings((h) => ({ ...h, [key]: e.target.value }))}
                  placeholder={isAdmin ? "Your lab's own words, comma-separated" : "None added"}
                  disabled={!isAdmin || pending}
                  autoCapitalize="off"
                  aria-describedby={`headings-${key}-builtin`}
                />
                <p id={`headings-${key}-builtin`} className={styles.hint}>
                  Always understood: {builtIn.map((w) => `“${w}”`).join(", ")}
                </p>
              </div>
            );
          })}
        </div>
        {isAdmin && headingsChanged && (
          <button type="submit" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 12 }} disabled={pending}>
            Save heading words
          </button>
        )}
      </form>
      <p className={styles.groupFooter}>
        Words the doctor says to start a section, added to the ones always understood.
        {!isAdmin && " Only a lab admin can change them."}
      </p>

      <h2 className={styles.groupLabel}>Test cases</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => setTestBiopsyNumbers(testNumbers), "Test biopsy numbers saved.");
        }}
      >
        <div className={styles.group}>
          <div className={styles.fieldBlock}>
            <label htmlFor="test-biopsy-numbers" className={styles.fieldBlockLabel}>
              Test biopsy numbers
            </label>
            <input
              id="test-biopsy-numbers"
              className={styles.fieldBlockInput}
              value={testNumbers}
              onChange={(e) => setTestNumbers(e.target.value)}
              placeholder={canEditGlossary ? "e.g. B998/26, B999/26" : "None"}
              disabled={!canEditGlossary || pending}
              autoCapitalize="characters"
            />
          </div>
        </div>
        {canEditGlossary && testNumbers !== initialTestNumbers && (
          <button type="submit" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 12 }} disabled={pending}>
            Save test biopsy numbers
          </button>
        )}
      </form>
      <p className={styles.groupFooter}>
        Cases with these numbers are marked “Test”. Approving a test case never teaches the AI. Each case also has its own switch.
        {!canEditGlossary && " Only doctors and admins can change this."}
      </p>

      <HoldKeySetting />

      <MembersSection members={members} isAdmin={isAdmin} />

      {support && <SupportAccessSection until={support.until} views={support.views} />}

      {canEditGlossary && (
        <>
          <h2 className={styles.groupLabel}>Your account</h2>
          <div className={styles.group}>
            <a href="/account/security?next=/app/settings" className={styles.row}>
              <span className={styles.rowMain}>
                Two-step login
                <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
                  Optional: a code from an authenticator app after your password.
                </span>
              </span>
              <span className={styles.chevron} aria-hidden="true">
                ›
              </span>
            </a>
          </div>
        </>
      )}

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

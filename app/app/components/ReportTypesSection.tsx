"use client";

import { useState, useTransition } from "react";
import {
  addStandardPhrase,
  removeStandardPhrase,
  setHiddenReportTypes,
  setNoteOnAbnormal,
  setSectionLabel,
  setSmearPrefix,
  setSmearYearDigits,
  type ActionResult,
} from "../settings/actions";
import styles from "../ui.module.css";

export type RTSection = { key: string; label: string };
export type RTInfo = {
  id: string;
  name: string;
  isSmear: boolean;
  /** Review sections (the ones a label override makes sense for). */
  sections: RTSection[];
};
export type StandardPhraseRow = { id: string; report_type: string; section_key: string | null; text: string };

export default function ReportTypesSection({
  reportTypes,
  hidden,
  sectionLabels,
  smearYearDigits,
  smearPrefix,
  noteOnAbnormal,
  phrases,
  isAdmin,
  canEdit,
  onError,
  onSaved,
}: {
  reportTypes: RTInfo[];
  hidden: string[];
  sectionLabels: Record<string, string>;
  smearYearDigits: 2 | 4;
  smearPrefix: string;
  noteOnAbnormal: boolean;
  phrases: StandardPhraseRow[];
  isAdmin: boolean;
  canEdit: boolean;
  onError: (msg: string) => void;
  onSaved: (msg: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  // Local edit buffers for the section-label inputs, keyed "<rt>.<section>".
  const [labelEdits, setLabelEdits] = useState<Record<string, string>>({});
  // New-phrase text per report type.
  const [newPhrase, setNewPhrase] = useState<Record<string, string>>({});
  const [prefix, setPrefix] = useState(smearPrefix);

  const run = (action: () => Promise<ActionResult>, done?: string) =>
    startTransition(async () => {
      const res = await action();
      if (res.error) onError(res.error);
      else if (done) onSaved(done);
    });

  const labelKey = (rt: string, section: string) => `${rt}.${section}`;
  const labelValue = (rt: string, section: string, fallback: string) => {
    const key = labelKey(rt, section);
    return labelEdits[key] ?? sectionLabels[key] ?? fallback;
  };

  const hiddenSet = new Set(hidden);
  // A lab must keep at least one type visible.
  const visibleCount = reportTypes.filter((rt) => !hiddenSet.has(rt.id)).length;

  return (
    <>
      <h2 className={styles.groupLabel}>Report types</h2>
      <div className={styles.group}>
        {reportTypes.map((rt, i) => {
          const isHidden = hiddenSet.has(rt.id);
          return (
            <div key={rt.id} className={`${styles.switchRow} ${i > 0 ? styles.rowDivided : ""}`}>
              <span>
                {rt.name}
                <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
                  {isHidden ? "Hidden from the sample picker" : "Shown in the sample picker"}
                </span>
              </span>
              <button
                type="button"
                role="switch"
                className={styles.toggle}
                aria-checked={!isHidden}
                aria-label={`${isHidden ? "Show" : "Hide"} ${rt.name}`}
                disabled={!isAdmin || pending || (!isHidden && visibleCount <= 1)}
                onClick={() => {
                  const next = isHidden ? hidden.filter((h) => h !== rt.id) : [...hidden, rt.id];
                  run(() => setHiddenReportTypes(next), "Report types saved.");
                }}
              />
            </div>
          );
        })}
      </div>
      <p className={styles.groupFooter}>
        Which samples the “+” picker offers. With one type, the picker is skipped.
        {!isAdmin && " Only a lab admin can change this."}
      </p>

      {/* Per-type section labels, the smear number format and note default, and standard phrases. */}
      {reportTypes.map((rt) => {
        const rtPhrases = phrases.filter((p) => p.report_type === rt.id);
        return (
          <div key={`cfg-${rt.id}`}>
            <h2 className={styles.groupLabel}>{rt.name}</h2>
            <div className={styles.group}>
              {/* Section labels */}
              {rt.sections.map((s, i) => {
                const key = labelKey(rt.id, s.key);
                const current = sectionLabels[key] ?? s.label;
                const edited = labelValue(rt.id, s.key, s.label);
                return (
                  <form
                    key={key}
                    className={`${styles.fieldRow} ${i > 0 ? styles.rowDivided : ""}`}
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => setSectionLabel(rt.id, s.key, edited.trim() === s.label ? "" : edited), "Label saved.");
                    }}
                  >
                    <span className={styles.fieldLabel}>{s.label}</span>
                    <input
                      className={styles.fieldInput}
                      value={edited}
                      onChange={(e) => setLabelEdits((m) => ({ ...m, [key]: e.target.value }))}
                      placeholder={s.label}
                      disabled={!canEdit || pending}
                      autoCapitalize="words"
                    />
                    {canEdit && edited.trim() && edited.trim() !== current && (
                      <button type="submit" className={`${styles.textButton} ${styles.textButtonStrong}`} disabled={pending}>
                        Save
                      </button>
                    )}
                  </form>
                );
              })}

              {/* Smear-only: sample-number prefix, year format and note default (admin). */}
              {rt.isSmear && (
                <>
                  <form
                    className={`${styles.fieldRow} ${styles.rowDivided}`}
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => setSmearPrefix(prefix), "Sample-number prefix saved.");
                    }}
                  >
                    <label htmlFor="smear-prefix" className={styles.fieldLabel}>
                      Sample-number prefix
                    </label>
                    <input
                      id="smear-prefix"
                      className={styles.fieldInput}
                      value={prefix}
                      onChange={(e) => setPrefix(e.target.value.toUpperCase())}
                      placeholder="PBF"
                      disabled={!isAdmin || pending}
                      autoCapitalize="characters"
                      autoCorrect="off"
                      maxLength={6}
                    />
                    {isAdmin && prefix.trim().toUpperCase() !== smearPrefix && (
                      <button type="submit" className={`${styles.textButton} ${styles.textButtonStrong}`} disabled={pending}>
                        Save
                      </button>
                    )}
                  </form>
                  <div className={`${styles.switchRow} ${styles.rowDivided}`}>
                    <span>
                      Four-digit year
                      <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
                        Sample number as {smearYearDigits === 4 ? "“PBF 361/2026”" : "“PBF 361/26”"}
                      </span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className={styles.toggle}
                      aria-checked={smearYearDigits === 4}
                      aria-label="Use a four-digit year in the sample number"
                      disabled={!isAdmin || pending}
                      onClick={() => run(() => setSmearYearDigits(smearYearDigits === 4 ? 2 : 4), "Year format saved.")}
                    />
                  </div>
                  <div className={`${styles.switchRow} ${styles.rowDivided}`}>
                    <span>
                      Offer a note on abnormal smears
                      <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
                        Offers “Clinical correlation is advised.” — never added on its own to a normal smear.
                      </span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className={styles.toggle}
                      aria-checked={noteOnAbnormal}
                      aria-label="Offer the note on abnormal smears"
                      disabled={!isAdmin || pending}
                      onClick={() => run(() => setNoteOnAbnormal(!noteOnAbnormal), "Note setting saved.")}
                    />
                  </div>
                </>
              )}
            </div>
            <p className={styles.groupFooter}>
              Rename a section for this lab’s reports (e.g. Diagnosis → Impression).
              {!canEdit && " Only doctors and admins can change this."}
            </p>

            {/* Standard phrases for this report type. */}
            <h2 className={styles.groupLabel}>
              <span>{rt.name} standard phrases</span>
              <span className={styles.groupLabelNote}>{rtPhrases.length}</span>
            </h2>
            <div className={styles.group}>
              {canEdit && (
                <form
                  className={styles.inlineForm}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = (newPhrase[rt.id] ?? "").trim();
                    if (!text) return;
                    run(() => addStandardPhrase(rt.id, null, text), "Standard phrase added.");
                    setNewPhrase((m) => ({ ...m, [rt.id]: "" }));
                  }}
                >
                  <label htmlFor={`phrase-${rt.id}`} className={styles.srOnly}>
                    New standard phrase for {rt.name}
                  </label>
                  <input
                    id={`phrase-${rt.id}`}
                    className={styles.fieldBlockInput}
                    value={newPhrase[rt.id] ?? ""}
                    onChange={(e) => setNewPhrase((m) => ({ ...m, [rt.id]: e.target.value }))}
                    placeholder="A sentence the lab always writes the same way"
                    disabled={pending}
                  />
                  <button
                    type="submit"
                    className={`${styles.button} ${styles.buttonSmall}`}
                    disabled={pending || !(newPhrase[rt.id] ?? "").trim()}
                  >
                    Add
                  </button>
                </form>
              )}
              {rtPhrases.length === 0 ? (
                <p className={styles.row} style={{ color: "var(--secondary)" }}>
                  No standard phrases yet.
                </p>
              ) : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {rtPhrases.map((p, i) => (
                    <li
                      key={p.id}
                      className={`${styles.row} ${i === 0 && canEdit ? styles.rowDivided : ""}`}
                      style={{ paddingTop: 0, paddingBottom: 0 }}
                    >
                      <span className={styles.rowMain} style={{ whiteSpace: "normal" }}>
                        {p.text}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          className={`${styles.textButton} ${styles.destructive}`}
                          style={{ fontSize: 15 }}
                          disabled={pending}
                          onClick={() => run(() => removeStandardPhrase(p.id))}
                          aria-label="Remove standard phrase"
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
              When a dictated sentence means exactly the same, the report uses the lab’s wording and shows “Standard wording
              applied”, with one-tap undo. A qualifier or finding is never dropped, added or changed; if unsure, the doctor’s
              words are kept and the phrase is only suggested.
            </p>
          </div>
        );
      })}
    </>
  );
}

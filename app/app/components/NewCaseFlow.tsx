"use client";

// "+" on Cases: record → process (dictate-new, saves nothing) → confirm
// (confirm-new creates the case). Cancel at any point discards the draft.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ApiError, sendAudio, sendJson, type ApiSection, type Unassigned } from "@/lib/app/api";
import { getReportType, isBold, sectionLabel } from "@/config/report-types";
import { cleanSpecimenLabel, SPECIMEN_LABEL_MAX, specimenLabelFrom } from "@/lib/pipeline/specimen";
import styles from "../ui.module.css";
import ProcessingSheet from "./ProcessingSheet";
import RecordingSheet from "./RecordingSheet";
import Sheet from "./Sheet";

type Draft = {
  draft_id: string;
  draft_token: string;
  report_type?: string;
  patient_removed?: boolean;
  biopsy: {
    number: string | null;
    spoken: string | null;
    /** Found by searching the transcript: must be confirmed. */
    suggested: boolean;
    matches_pattern: boolean | null;
    already_exists: boolean | null;
  };
  sections: ApiSection[];
  unassigned: Unassigned[];
};

export type PickerType = { id: string; name: string };

export default function NewCaseFlow({
  labId,
  biopsyPattern,
  reportTypes,
  sectionLabels,
  onClose,
  holdKeyName,
  stopSignal,
  onTooShort,
}: {
  labId: string;
  biopsyPattern: string | null;
  /** The lab's visible report types, most-used first. One type → the picker is skipped. */
  reportTypes?: PickerType[];
  /** Per-lab label overrides, keyed "<report_type>.<section_key>". */
  sectionLabels?: Record<string, string>;
  onClose: () => void;
  /** Hold-to-talk on computers (see RecordingSheet). */
  holdKeyName?: string | null;
  stopSignal?: number;
  onTooShort?: () => void;
}) {
  const types = reportTypes && reportTypes.length ? reportTypes : [{ id: "histopathology", name: "Histopathology" }];
  const [stage, setStage] = useState<"picker" | "recording" | "processing" | "confirm">(types.length > 1 ? "picker" : "recording");
  const [chosenType, setChosenType] = useState<string>(types[0].id);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const process = async (audio: Blob) => {
    setStage("processing");
    setError(null);
    try {
      setDraft(await sendAudio<Draft>("/api/cases/dictate-new", { report_type: chosenType }, audio));
      setStage("confirm");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
      setStage("recording");
    }
    // The recording is dropped here: nothing else holds a reference to it.
  };

  if (stage === "picker") {
    return (
      <Sheet title="New case" onEscape={onClose} left={<button type="button" className={styles.textButton} onClick={onClose}>Cancel</button>}>
        <p className={styles.groupLabel} style={{ marginTop: 8 }}>What sample is this?</p>
        <div className={styles.group} style={{ display: "grid", gap: 10, padding: 4 }}>
          {types.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`${styles.button} ${styles.buttonBlock}`}
              style={{ padding: "18px 16px", fontSize: 18 }}
              onClick={() => {
                setChosenType(t.id);
                setStage("recording");
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
      </Sheet>
    );
  }
  if (stage === "processing") return <ProcessingSheet title="New case" />;
  if (stage === "confirm" && draft) {
    return <ConfirmSheet draft={draft} labId={labId} biopsyPattern={biopsyPattern} sectionLabels={sectionLabels} onClose={onClose} />;
  }
  return (
    <>
      <RecordingSheet
        title="New case"
        onCancel={onClose}
        onDone={(audio) => process(audio)}
        holdKeyName={holdKeyName}
        stopSignal={stopSignal}
        onTooShort={onTooShort}
      />
      {error && (
        <div className={styles.backdrop} style={{ alignItems: "center", padding: 16 }} role="alertdialog" aria-label="Error">
          <div className={styles.sheet} style={{ borderRadius: 12, padding: 16 }}>
            <p className={styles.error} style={{ marginTop: 0 }}>
              {error}
            </p>
            <button type="button" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 12 }} onClick={() => setError(null)}>
              Dictate again
            </button>
            <button type="button" className={`${styles.textButton} ${styles.buttonBlock}`} style={{ width: "100%", marginTop: 4 }} onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function ConfirmSheet({
  draft,
  labId,
  biopsyPattern,
  sectionLabels,
  onClose,
}: {
  draft: Draft;
  labId: string;
  biopsyPattern: string | null;
  sectionLabels?: Record<string, string>;
  onClose: () => void;
}) {
  const router = useRouter();
  const rt = getReportType(draft.report_type);
  const numberLabel = rt.numberLabel ?? "Biopsy number";
  const labelFor = (key: string) => sectionLabels?.[`${rt.id}.${key}`]?.trim() || sectionLabel(rt, key);
  const [biopsyNo, setBiopsyNo] = useState(draft.biopsy.number ?? "");
  const [exists, setExists] = useState<boolean | null>(draft.biopsy.already_exists);
  const [texts, setTexts] = useState<Record<string, string>>(
    Object.fromEntries(draft.sections.map((s) => [s.section_key, s.text]))
  );
  // One-tap Normal smear: fill every section with the standard normal wording.
  const fillNormal = () => rt.normalFill && setTexts((t) => ({ ...t, ...rt.normalFill }));
  // A suggested number (found by searching the transcript) must be
  // confirmed, or corrected, before saving.
  const [biopsyConfirmed, setBiopsyConfirmed] = useState(!draft.biopsy.suggested);
  // The label follows Nature of specimen until the doctor types their own.
  const [specimen, setSpecimen] = useState(specimenLabelFrom(texts.nature_of_specimen ?? ""));
  const [specimenTyped, setSpecimenTyped] = useState(false);
  useEffect(() => {
    if (!specimenTyped) setSpecimen(specimenLabelFrom(texts.nature_of_specimen ?? ""));
  }, [texts.nature_of_specimen, specimenTyped]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = biopsyNo.trim();
  const matches = useMemo(() => {
    // Smear numbers have their own format, not the lab's biopsy pattern.
    if (rt.numberFormat === "smear" || !trimmed || !biopsyPattern) return null;
    try {
      return new RegExp(biopsyPattern).test(trimmed);
    } catch {
      return null;
    }
  }, [trimmed, biopsyPattern, rt.numberFormat]);

  // Re-check "already exists" when the doctor edits the number.
  useEffect(() => {
    if (!trimmed) return setExists(null);
    if (trimmed === draft.biopsy.number) return setExists(draft.biopsy.already_exists);
    const t = window.setTimeout(async () => {
      const { count, error } = await createClient()
        .from("cases")
        .select("id", { count: "exact", head: true })
        .eq("lab_id", labId)
        .eq("report_type", rt.id)
        .eq("biopsy_no", trimmed);
      setExists(error ? null : (count ?? 0) > 0);
    }, 400);
    return () => window.clearTimeout(t);
  }, [trimmed, labId, draft.biopsy.number, draft.biopsy.already_exists]);

  const cancel = useCallback(() => {
    if (window.confirm("Discard this dictation? Nothing has been saved.")) onClose();
  }, [onClose]);

  const save = async () => {
    setSaving(true);
    setError(null);
    const corrections = Object.fromEntries(
      draft.sections.filter((s) => texts[s.section_key] !== s.text).map((s) => [s.section_key, texts[s.section_key]])
    );
    try {
      const res = await sendJson<{ case_id: string }>("/api/cases/confirm-new", "POST", {
        draft_token: draft.draft_token,
        biopsy_no: trimmed,
        specimen_label: cleanSpecimenLabel(specimen) || null,
        corrections,
      });
      router.push(`/app/cases/${res.case_id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
      setSaving(false);
    }
  };

  const canSave = !!trimmed && exists !== true && biopsyConfirmed && !saving;

  return (
    <Sheet
      title="Confirm new case"
      full
      onEscape={cancel}
      left={
        <button type="button" className={styles.textButton} onClick={cancel}>
          Cancel
        </button>
      }
      right={
        <button type="button" className={`${styles.textButton} ${styles.textButtonStrong}`} onClick={save} disabled={!canSave}>
          {saving ? "Saving…" : "Save"}
        </button>
      }
    >
      {draft.patient_removed && (
        <p className={`${styles.notice} ${styles.noticeAmber}`} style={{ marginTop: 4 }}>
          Patient details removed (they come from HODO).
        </p>
      )}
      <label htmlFor="biopsy-no" className={styles.groupLabel} style={{ marginTop: 4 }}>
        {numberLabel}
      </label>
      <input
        id="biopsy-no"
        className={styles.biopsyInput}
        value={biopsyNo}
        onChange={(e) => {
          setBiopsyNo(e.target.value.toUpperCase());
          setBiopsyConfirmed(true); // typing it is confirming it
        }}
        placeholder={rt.numberHint ? `Not heard — type it (${rt.numberHint})` : "Not heard — type it"}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby="biopsy-warnings"
      />
      <div id="biopsy-warnings" aria-live="polite">
        {draft.biopsy.suggested && !biopsyConfirmed && (
          <div className={`${styles.notice} ${styles.noticeAmber}`}>
            <p style={{ margin: 0 }}>
              Please confirm — heard as: “{draft.biopsy.spoken}”
            </p>
            <button type="button" className={styles.checkedButton} onClick={() => setBiopsyConfirmed(true)}>
              {draft.biopsy.number} is correct
            </button>
          </div>
        )}
        {!trimmed &&<p className={`${styles.notice} ${styles.noticeAmber}`}>The biopsy number wasn&apos;t clear. Type it to save.</p>}
        {matches === false && (
          <p className={`${styles.notice} ${styles.noticeAmber}`}>This doesn&apos;t match the lab&apos;s biopsy number format. Check it before saving.</p>
        )}
        {exists === true && (
          <p className={`${styles.notice} ${styles.noticeAmber}`}>A case with this biopsy number already exists. Change the number to save.</p>
        )}
      </div>
      {draft.biopsy.spoken && !draft.biopsy.suggested && (
        <p className={styles.hint} style={{ margin: "6px 4px 0" }}>
          Heard: “{draft.biopsy.spoken}”
        </p>
      )}

      <div className={styles.group} style={{ marginTop: 20 }}>
        <div className={styles.fieldRow}>
          <label htmlFor="specimen" className={styles.fieldLabel}>
            Specimen
          </label>
          <input
            id="specimen"
            className={styles.fieldInput}
            value={specimen}
            onChange={(e) => {
              setSpecimen(e.target.value);
              setSpecimenTyped(e.target.value.trim() !== "");
            }}
            maxLength={SPECIMEN_LABEL_MAX}
            placeholder="Short label for the list"
          />
        </div>
      </div>

      {draft.unassigned.length > 0 && (
        <>
          <h3 className={styles.groupLabel}>Not placed</h3>
          <div className={styles.group}>
            {draft.unassigned.map((u, i) => (
              <div key={i} className={styles.row} style={{ display: "block" }}>
                <div>“{u.text}”</div>
                <div className={styles.rowSub} style={{ whiteSpace: "normal" }}>{u.reason}</div>
              </div>
            ))}
          </div>
          <p className={styles.groupFooter}>Saved with the case. Move each into a section, or dismiss it, on the case page.</p>
        </>
      )}

      {draft.sections.length === 0 && (
        <p className={`${styles.notice} ${styles.noticeAmber}`}>No report text was heard. You can still save the case and dictate the sections later.</p>
      )}

      {rt.normalFill && (
        <button type="button" className={`${styles.button} ${styles.buttonSmall}`} style={{ marginTop: 8 }} onClick={fillNormal}>
          Normal smear
        </button>
      )}

      {draft.sections.map((s) => {
        const key = s.section_key;
        const label = labelFor(key);
        return (
          <div key={key}>
            <label htmlFor={`sec-${key}`} className={styles.groupLabel}>
              {label}
            </label>
            {s.needs_review && s.issues.length > 0 && (
              <div className={styles.issues}>
                <div className={styles.issuesTitle}>Needs review</div>
                <ul>
                  {s.issues.map((i, n) => (
                    <li key={n}>{i.message}</li>
                  ))}
                </ul>
              </div>
            )}
            <textarea
              id={`sec-${key}`}
              className={styles.textarea}
              style={isBold(rt, key) ? { fontWeight: 700 } : undefined}
              value={texts[key] ?? ""}
              onChange={(e) => setTexts((t) => ({ ...t, [key]: e.target.value }))}
              rows={Math.max(3, Math.ceil((texts[key] ?? "").length / 38))}
            />
            {s.suggestions.length > 0 && (
              <p className={styles.hint} style={{ margin: "6px 4px 0" }}>
                To check after saving:{" "}
                {s.suggestions
                  .map((g) =>
                    g.kind === "placement"
                      ? `“${g.current_text}” could belong in ${sectionLabel(rt, g.target_section ?? "").toLowerCase()}`
                      : g.kind === "template_blank"
                        ? `${g.current_text} to fill in`
                        : `“${g.current_text}” → “${g.suggested_text}”?`
                  )
                  .join("; ")}
              </p>
            )}
          </div>
        );
      })}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <button
        type="button"
        className={`${styles.button} ${styles.buttonBlock}`}
        style={{ marginTop: 24 }}
        onClick={save}
        disabled={!canSave}
      >
        {saving ? "Saving…" : "Save case"}
      </button>
    </Sheet>
  );
}

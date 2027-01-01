"use client";

// "+" on Cases: record → process (dictate-new, saves nothing) → confirm
// (confirm-new creates the case). Cancel at any point discards the draft.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { expandStartingNumbers, nextNumber, numberAt } from "@/lib/app/autoNumber";
import { ApiError, sendAudio, sendJson, type ApiSection, type Unassigned } from "@/lib/app/api";
import { getReportType, isBold, sectionLabel } from "@/config/report-types";
import { cleanSpecimenLabel, SPECIMEN_LABEL_MAX, specimenLabelFrom } from "@/lib/pipeline/specimen";
import { useUnsavedChangesGuard } from "@/lib/app/navState";
import {
  RapidQueue,
  rapidOutcome,
  rapidSummary,
  RAPID_CONCURRENCY,
  RAPID_MAX_ATTEMPTS,
  RAPID_MAX_CASES,
  type RapidCreateResult,
  type RapidJob,
} from "@/lib/app/rapidFire";
import styles from "../ui.module.css";
import ProcessingSheet from "./ProcessingSheet";
import RecordingSheet from "./RecordingSheet";
import Sheet from "./Sheet";

export type Draft = {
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

export type PickerType = { id: string; name: string; subtitle?: string };

function TypeIcon({ id, size = 16 }: { id: string; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, style: { flex: "none" } };
  if (id === "peripheral_smear") {
    // Blood drop.
    return (
      <svg {...p}>
        <path d="M12 3c3.5 4.2 5.5 7 5.5 9.8A5.5 5.5 0 0 1 6.5 12.8C6.5 10 8.5 7.2 12 3Z" />
      </svg>
    );
  }
  if (id === "histopathology") {
    // Microscope.
    return (
      <svg {...p}>
        <path d="M6 18h8" />
        <path d="M3 21h18" />
        <path d="M14 21a7 7 0 1 0 0-14h-1" />
        <path d="M9 14h2" />
        <path d="M9 12a2 2 0 0 1-2-2V6h4v4a2 2 0 0 1-2 2Z" />
        <path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3" />
      </svg>
    );
  }
  if (id === "fnac") {
    // Syringe / fine needle.
    return (
      <svg {...p}>
        <path d="M4 20l4-4M8.5 15.5l-1.5 1.5a1 1 0 0 1-1.4 0l-.1-.1a1 1 0 0 1 0-1.4L7 14M13 7l4 4M19.5 4.5l-7 7M15 3l6 6" />
      </svg>
    );
  }
  if (id === "fluid_cytology") {
    // Test tube with fluid.
    return (
      <svg {...p}>
        <path d="M9 3v13a3 3 0 0 0 6 0V3M8 3h8M9.5 11h5" />
      </svg>
    );
  }
  if (id === "pap_smear") {
    // Microscope slide.
    return (
      <svg {...p}>
        <rect x="6" y="3.5" width="8" height="17" rx="1.5" transform="rotate(12 10 12)" />
        <circle cx="11.2" cy="8" r="1.6" />
      </svg>
    );
  }
  return null;
}

/** Grid of report-type cards; one tap chooses the type and starts recording. */
export function TypePicker({
  types,
  onPick,
  onClose,
  lastUsed,
}: {
  types: PickerType[];
  onPick: (id: string) => void;
  onClose: () => void;
  /** The lab's last-used type, tagged "Last used" on its card. */
  lastUsed?: string | null;
}) {
  return (
    <Sheet
      title="New case"
      onEscape={onClose}
      left={
        <button type="button" className={styles.textButton} onClick={onClose}>
          Cancel
        </button>
      }
    >
      <p className={styles.typeQuestion}>What are you reporting?</p>
      <div className={styles.typeGrid}>
        {types.map((t) => (
          <button key={t.id} type="button" className={styles.typeCard} onClick={() => onPick(t.id)}>
            {lastUsed === t.id && <span className={styles.typeCardTag}>Last used</span>}
            <span className={styles.typeCardIcon}>
              <TypeIcon id={t.id} size={32} />
            </span>
            <span className={styles.typeCardTitle}>{t.name}</span>
            {t.subtitle && <span className={styles.typeCardSub}>{t.subtitle}</span>}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

export function TypeSwitch({ types, value, onChange }: { types: PickerType[]; value: string; onChange: (id: string) => void }) {
  if (types.length < 2) return null;
  return (
    <div className={styles.segmented} role="group" aria-label="Report type">
      {types.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`${styles.segment} ${value === t.id ? styles.segmentActive : ""}`}
          aria-pressed={value === t.id}
          onClick={() => onChange(t.id)}
          style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
        >
          <TypeIcon id={t.id} />
          {t.name}
        </button>
      ))}
    </div>
  );
}

export default function NewCaseFlow({
  labId,
  biopsyPattern,
  reportTypes,
  defaultType,
  sectionLabels,
  onClose,
  holdKeyName,
  stopSignal,
  onTooShort,
  pickFirst,
}: {
  labId: string;
  biopsyPattern: string | null;
  /** The lab's visible report types, most-used first. One type → no switch is shown. */
  reportTypes?: PickerType[];
  /** The lab's last-used report type; the switch opens on it. */
  defaultType?: string | null;
  /** Per-lab label overrides, keyed "<report_type>.<section_key>". */
  sectionLabels?: Record<string, string>;
  onClose: () => void;
  /** Hold-to-talk on computers (see RecordingSheet). */
  holdKeyName?: string | null;
  stopSignal?: number;
  onTooShort?: () => void;
  /** Show the type-picker cards first (tap one to start). Skipped for hold-to-talk and single-type labs. */
  pickFirst?: boolean;
}) {
  const router = useRouter();
  const types = reportTypes && reportTypes.length ? reportTypes : [{ id: "histopathology", name: "Histopathology" }];
  // Hold-to-talk is a single quick dictation — no type picker, no auto-numbering.
  // Tapping + goes through the picker (multi-type) or straight to the optional
  // "Starting number" setup (single-type).
  const [stage, setStage] = useState<"pick" | "setup" | "recording" | "processing" | "confirm">(
    !pickFirst ? "recording" : types.length >= 2 ? "pick" : "setup"
  );
  const [chosenType, setChosenType] = useState<string>(
    defaultType && types.some((t) => t.id === defaultType) ? defaultType : types[0].id
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  // --- Back-to-back ("rapid-fire") run ------------------------------------
  // A run begins the first time the doctor taps "Next case". Each recording is
  // uploaded and turned into its own case in the background; the doctor keeps
  // recording. One failure never affects the others, and no audio or text is
  // shared between cases.
  const [rapid, setRapid] = useState(false);
  const [jobs, setJobs] = useState<RapidJob[]>([]);
  const [runEnded, setRunEnded] = useState(false);
  const jobSeq = useRef(0);
  const typeName = useCallback((id: string) => types.find((t) => t.id === id)?.name ?? id, [types]);

  // --- Auto-numbering -----------------------------------------------------
  // The doctor can set a starting number (or a range / list) on the setup
  // screen. `autoList` is the ordered numbers; `autoUsed` is how many recordings
  // have taken one. The number shown for the next recording is numberAt(list,
  // used); it is passed to rapid-new, where a spoken number still overrides it.
  // An empty list means auto-numbering is off — the flow behaves exactly as
  // before (a single case goes to the confirm screen).
  const [autoList, setAutoList] = useState<string[]>([]);
  const [autoUsed, setAutoUsed] = useState(0);
  const autoActive = autoList.length > 0;
  const currentAutoNumber = autoActive ? numberAt(autoList, autoUsed) : null;

  const queueRef = useRef<RapidQueue<{ blob: Blob; reportType: string; autoNo: string | null }, RapidCreateResult> | null>(null);
  const getQueue = () => {
    if (!queueRef.current) {
      queueRef.current = new RapidQueue<{ blob: Blob; reportType: string; autoNo: string | null }, RapidCreateResult>(
        async (id, { blob, reportType, autoNo }) => {
          // Each job uses only its own audio: a fresh draft, then its own case.
          const d = await sendAudio<Draft>("/api/cases/dictate-new", { report_type: reportType }, blob);
          setJobs((js) => js.map((j) => (j.id === id ? { ...j, heardNumber: d.biopsy.number ?? j.heardNumber } : j)));
          // The auto number goes along; a spoken number in the dictation wins.
          return await sendJson<RapidCreateResult>("/api/cases/rapid-new", "POST", { draft_token: d.draft_token, auto_no: autoNo });
          // The recording is dropped here: nothing else holds a reference to it.
        },
        {
          concurrency: RAPID_CONCURRENCY,
          maxAttempts: RAPID_MAX_ATTEMPTS,
          // Retry only network / server / rate-limit failures (a bad upload),
          // not a 4xx we'd just repeat.
          retryable: (err) => !(err instanceof ApiError) || err.status === 0 || err.status === 429 || err.status >= 500,
          onStart: (id) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, status: "processing" } : j))),
          onDone: (id, result) =>
            setJobs((js) =>
              js.map((j) => {
                if (j.id !== id) return j;
                const o = rapidOutcome(result);
                return {
                  ...j,
                  status: o.status,
                  note: o.note,
                  caseId: result.case_id,
                  heardNumber: o.heardNumber ?? j.heardNumber,
                  autoNumbered: o.autoNumbered,
                  specimenLabel: result.specimen_label ?? j.specimenLabel,
                };
              })
            ),
          onError: (id, err) =>
            setJobs((js) =>
              js.map((j) =>
                j.id === id
                  ? { ...j, status: "failed", error: err instanceof ApiError ? err.message : "Upload failed. Check your connection." }
                  : j
              )
            ),
        }
      );
    }
    return queueRef.current;
  };

  const enqueue = (blob: Blob, reportType: string, autoNo: string | null) => {
    const index = (jobSeq.current += 1);
    const id = `job-${index}-${Date.now()}`;
    setJobs((js) => [
      ...js,
      { id, index, reportType, caseId: null, heardNumber: null, autoNumber: autoNo, autoNumbered: false, specimenLabel: null, status: "pending", note: null, error: null },
    ]);
    getQueue().add(id, { blob, reportType, autoNo });
  };

  // Take the next auto number for this recording (null when auto-numbering is
  // off) and advance the counter so the following recording gets the one after.
  const takeAutoNumber = (): string | null => {
    if (!autoActive) return null;
    const n = numberAt(autoList, autoUsed);
    setAutoUsed((u) => u + 1);
    return n;
  };

  // "Next case": hand this recording over and keep recording (the sheet
  // restarts on its own). The report type is captured now, so changing it
  // afterwards only affects the next case, never one already recorded.
  const onNext = (audio: Blob) => {
    setRapid(true);
    enqueue(audio, chosenType, takeAutoNumber());
  };

  // Stop. In a run (or auto-numbering a single case): send the last recording
  // and show the session list. Otherwise: process → confirm, exactly as before.
  const onStop = (audio: Blob) => {
    if (rapid || autoActive) {
      enqueue(audio, chosenType, takeAutoNumber());
      setRunEnded(true);
    } else {
      void process(audio);
    }
  };

  const summary = rapidSummary(jobs);
  // While recordings are still uploading, keep the page open.
  useUnsavedChangesGuard(summary.inFlight > 0);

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

  // Switching type on the confirm screen re-runs the pipeline on the same
  // words for the new type (no re-recording). Patient-detail stripping runs
  // again inside the pipeline. Asks first, and keeps the current draft on error.
  const switchTypeFromConfirm = async (id: string) => {
    if (id === chosenType || !draft) return;
    const name = types.find((t) => t.id === id)?.name ?? "the other type";
    if (!window.confirm(`Switch to ${name}? We'll re-sort what you said.`)) return;
    setStage("processing");
    try {
      const next = await sendJson<Draft>("/api/cases/redraft", "POST", { draft_token: draft.draft_token, report_type: id });
      setDraft(next);
      setChosenType(id);
      setStage("confirm");
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : "Couldn't re-sort for the new type. Keeping the current one.");
      setStage("confirm");
    }
  };

  // The run is over (Stop or Cancel during a run): show the session list.
  if (runEnded) {
    return (
      <RapidSessionList
        jobs={jobs}
        summary={summary}
        typeName={typeName}
        onOpen={(caseId) => {
          router.push(`/app/cases/${caseId}`);
          router.refresh();
        }}
        onClose={() => {
          if (summary.inFlight > 0 && !window.confirm(`Still sending ${summary.inFlight} recording${summary.inFlight === 1 ? "" : "s"}. Leave anyway? They won't finish.`)) return;
          onClose();
        }}
      />
    );
  }
  if (stage === "pick") {
    return (
      <TypePicker
        types={types}
        lastUsed={defaultType}
        onPick={(id) => {
          setChosenType(id);
          setStage("setup");
        }}
        onClose={onClose}
      />
    );
  }
  if (stage === "setup") {
    return (
      <StartingNumberSheet
        labId={labId}
        reportType={chosenType}
        reportTypeName={typeName(chosenType)}
        onStart={(value) => {
          const list = expandStartingNumbers(value, null);
          setAutoList(list);
          setAutoUsed(0);
          if (list.length) setRapid(true); // auto-numbering runs as a back-to-back session
          setStage("recording");
        }}
        onBack={types.length >= 2 ? () => setStage("pick") : undefined}
        onClose={onClose}
      />
    );
  }
  if (stage === "processing") return <ProcessingSheet title="New case" />;
  if (stage === "confirm" && draft) {
    return (
      <ConfirmSheet
        draft={draft}
        labId={labId}
        biopsyPattern={biopsyPattern}
        sectionLabels={sectionLabels}
        types={types}
        currentType={chosenType}
        onSwitchType={switchTypeFromConfirm}
        onClose={onClose}
      />
    );
  }
  const atCap = jobs.length >= RAPID_MAX_CASES - 1; // this recording is the last the run can hold
  return (
    <>
      <RecordingSheet
        title={rapid || autoActive ? "Back-to-back cases" : "New case"}
        topSlot={
          rapid || autoActive ? (
            <RapidRunHeader
              caseNumber={jobs.length + 1}
              types={types}
              chosenType={chosenType}
              onChangeType={setChosenType}
              typeName={typeName}
              jobs={jobs}
              summary={summary}
              atCap={atCap}
              autoNumber={currentAutoNumber}
              onSkip={() => setAutoUsed((u) => u + 1)}
              onSetStart={(value) => {
                setAutoList(expandStartingNumbers(value, null));
                setAutoUsed(0);
              }}
            />
          ) : (
            <TypeSwitch types={types} value={chosenType} onChange={setChosenType} />
          )
        }
        onCancel={rapid || autoActive ? () => (jobs.length === 0 ? onClose() : setRunEnded(true)) : onClose}
        onDone={(audio) => onStop(audio)}
        onNext={(audio) => onNext(audio)}
        nextDisabled={atCap}
        keepAwake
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

type ConfirmSuggestion = Draft["sections"][number]["suggestions"][number];

export function ConfirmSheet({
  draft,
  labId,
  biopsyPattern,
  sectionLabels,
  types,
  currentType,
  onSwitchType,
  onClose,
}: {
  draft: Draft;
  labId: string;
  biopsyPattern: string | null;
  sectionLabels?: Record<string, string>;
  types: PickerType[];
  currentType: string;
  onSwitchType: (id: string) => void;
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
  // Suggestions the doctor applied here (via a chip); hidden once applied, and
  // dropped on save because their words are gone (toSectionPayload rebases).
  const [appliedSuggestions, setAppliedSuggestions] = useState<Set<string>>(new Set());
  // "Fill normal smear" can be undone until the doctor changes anything else.
  const [normalUndo, setNormalUndo] = useState<Record<string, string> | null>(null);

  // One-tap fill: every section gets the lab's standard normal wording. If any
  // section already has text, ask first — never overwrite dictation silently.
  const fillNormal = () => {
    if (!rt.normalFill) return;
    const fill = rt.normalFill;
    const hasText = Object.keys(fill).some((k) => (texts[k] ?? "").trim());
    if (hasText && !window.confirm("Replace what's already there with the normal report?")) return;
    setNormalUndo(Object.fromEntries(Object.keys(fill).map((k) => [k, texts[k] ?? ""])));
    setTexts((t) => ({ ...t, ...fill }));
  };
  const undoNormal = () => {
    if (!normalUndo) return;
    setTexts((t) => ({ ...t, ...normalUndo }));
    setNormalUndo(null);
  };

  // Tap a suggestion chip to apply it now. Placement moves the clause to its
  // section; a word suggestion replaces the heard words with the suggested ones.
  const applySuggestion = (sourceKey: string, g: ConfirmSuggestion) => {
    setNormalUndo(null);
    setTexts((prev) => {
      const next = { ...prev };
      const src = next[sourceKey] ?? "";
      const at = src.indexOf(g.current_text);
      if (at < 0) return prev;
      if (g.kind === "placement" && g.target_section) {
        const without = (src.slice(0, at) + src.slice(at + g.current_text.length))
          .replace(/\s{2,}/g, " ")
          .replace(/\s+([.;,])/g, "$1")
          .trim();
        next[sourceKey] = without;
        const dst = (next[g.target_section] ?? "").trim();
        const clause = g.current_text.trim();
        next[g.target_section] = dst ? `${dst} ${clause}` : clause;
      } else if (g.suggested_text) {
        next[sourceKey] = src.slice(0, at) + g.suggested_text + src.slice(at + g.current_text.length);
      } else {
        return prev;
      }
      return next;
    });
    setAppliedSuggestions((s) => new Set(s).add(g.id));
  };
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
    // Smear / cytology numbers have their own format, not the lab's biopsy pattern.
    if (rt.numberFormat || !trimmed || !biopsyPattern) return null;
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

  // No number at all is allowed: the case is saved un-numbered and flagged
  // "Number missing", to add on the case page before review — the dictation is
  // never lost, and the doctor is never stuck on this screen. A number that IS
  // typed must be confirmed and not a duplicate.
  const numberProblem = !!trimmed && (exists === true || !biopsyConfirmed);
  const canSave = !saving && !numberProblem;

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
          {saving ? "Saving…" : trimmed ? "Save" : "Save without number"}
        </button>
      }
    >
      <TypeSwitch types={types} value={currentType} onChange={onSwitchType} />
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
        {!trimmed && (
          <p className={`${styles.notice} ${styles.noticeAmber}`}>
            The {(numberLabel ?? "number").toLowerCase()} wasn&apos;t heard. Type it above, or tap “Save without number” — the case is saved and flagged so you can add it on the case page before review.
          </p>
        )}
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
        <div style={{ marginTop: 12 }}>
          <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={fillNormal}>
            Fill normal smear
          </button>
          <p className={styles.hint} style={{ margin: "6px 4px 0" }}>
            Fills {rt.sections.filter((x) => rt.normalFill?.[x.key]).map((x) => labelFor(x.key)).join(", ")} with your lab&apos;s normal wording.
          </p>
          {normalUndo && (
            <div className={styles.notice} style={{ marginTop: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span>Normal wording filled.</span>
              <button type="button" className={styles.textButton} onClick={undoNormal}>
                Undo
              </button>
            </div>
          )}
        </div>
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
              onChange={(e) => {
                setNormalUndo(null);
                setTexts((t) => ({ ...t, [key]: e.target.value }));
              }}
              rows={Math.max(3, Math.ceil((texts[key] ?? "").length / 38))}
            />
            {(() => {
              const chips = s.suggestions.filter((g) => !appliedSuggestions.has(g.id) && (texts[key] ?? "").includes(g.current_text));
              if (!chips.length) return null;
              return (
                <div className={styles.chips}>
                  {chips.map((g) => {
                    const canApply = g.kind !== "template_blank" && (g.kind !== "placement" || !!g.target_section);
                    const chipLabel =
                      g.kind === "placement"
                        ? `Move to ${sectionLabel(rt, g.target_section ?? "").toLowerCase()}?`
                        : g.kind === "template_blank"
                          ? `${g.current_text} to fill in`
                          : `${g.current_text} → ${g.suggested_text}?`;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        className={styles.chip}
                        title={g.reason}
                        disabled={!canApply}
                        onClick={() => canApply && applySuggestion(key, g)}
                      >
                        {chipLabel}
                      </button>
                    );
                  })}
                </div>
              );
            })()}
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

/** Status shown for a case in the run: [label, colour class]. */
const RAPID_STATUS: Record<RapidJob["status"], [string, string]> = {
  pending: ["Processing", styles.amber],
  processing: ["Processing", styles.amber],
  ready: ["Ready to review", styles.green],
  attention: ["Needs attention", styles.amber],
  failed: ["Upload failed", styles.amber],
};

function RapidJobRow({
  job,
  typeName,
  onOpen,
}: {
  job: RapidJob;
  typeName: (id: string) => string;
  onOpen?: (caseId: string) => void;
}) {
  const [label, cls] = RAPID_STATUS[job.status];
  const inFlight = job.status === "pending" || job.status === "processing";
  // Prefer the stored/heard number, then the auto number shown while it uploads.
  const num = job.heardNumber ?? job.autoNumber ?? (inFlight ? "listening…" : "number not heard");
  const title = job.specimenLabel ? `${num} – ${job.specimenLabel}` : num;
  const sub = [typeName(job.reportType), job.note, job.error].filter(Boolean).join(" · ");
  const body = (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <span style={{ fontWeight: 600 }}>
          Case {job.index} · {title}
        </span>
        <span className={cls} style={{ fontSize: 13, whiteSpace: "nowrap" }}>
          {label}
        </span>
      </div>
      {sub && (
        <div className={styles.rowSub} style={{ whiteSpace: "normal" }}>
          {sub}
        </div>
      )}
    </>
  );
  if (onOpen && job.caseId) {
    return (
      <button type="button" className={styles.row} style={{ display: "block", width: "100%", textAlign: "left" }} onClick={() => onOpen(job.caseId!)}>
        {body}
      </button>
    );
  }
  return (
    <div className={styles.row} style={{ display: "block" }}>
      {body}
    </div>
  );
}

type RapidSummary = ReturnType<typeof rapidSummary>;

/**
 * The big "Now recording: FN 906" banner shown while auto-numbering is on, with
 * Skip (move to the next number) and Edit (change the number from here on). A
 * number spoken in the dictation still overrides this.
 */
function NowRecording({ number, onSkip, onSetStart }: { number: string; onSkip: () => void; onSetStart: (value: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(number);
  if (editing) {
    return (
      <div className={styles.nowRecording}>
        <label htmlFor="auto-edit" className={styles.hint} style={{ margin: 0 }}>
          Number from here on
        </label>
        <input
          id="auto-edit"
          className={styles.biopsyInput}
          value={value}
          onChange={(e) => setValue(e.target.value.toUpperCase())}
          inputMode="text"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
        />
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonSmall}`}
            onClick={() => {
              onSetStart(value.trim());
              setEditing(false);
            }}
          >
            Save
          </button>
          <button type="button" className={`${styles.textButton}`} onClick={() => { setValue(number); setEditing(false); }}>
            Cancel
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.nowRecording}>
      <div className={styles.nowRecordingLabel}>Now recording</div>
      <div className={styles.nowRecordingNumber}>{number}</div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={onSkip}>
          Skip
        </button>
        <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={() => { setValue(number); setEditing(true); }}>
          Edit
        </button>
      </div>
    </div>
  );
}

/**
 * The optional "Starting number" screen, shown after the type is picked. It is
 * pre-filled with the number after this type's last case in the lab, so it is
 * usually one tap to start. The doctor can also paste a range ("FN 905–912") or
 * a list ("905, 907, 910"). Leaving it empty records without numbering, exactly
 * as before — the numbers are added later.
 */
function StartingNumberSheet({
  labId,
  reportType,
  reportTypeName,
  onStart,
  onBack,
  onClose,
}: {
  labId: string;
  reportType: string;
  reportTypeName: string;
  onStart: (value: string) => void;
  onBack?: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(true);
  // Prefill with the number after the lab's last case of this type.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await createClient()
          .from("cases")
          .select("biopsy_no")
          .eq("lab_id", labId)
          .eq("report_type", reportType)
          .not("biopsy_no", "is", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const last = (data?.biopsy_no as string | null) ?? null;
        const next = last ? nextNumber(last) : null;
        if (!cancelled && next) setValue(next);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [labId, reportType]);

  const preview = useMemo(() => expandStartingNumbers(value, null), [value]);

  return (
    <Sheet
      title="New case"
      onEscape={onClose}
      left={
        <button type="button" className={styles.textButton} onClick={onBack ?? onClose}>
          {onBack ? "Back" : "Cancel"}
        </button>
      }
    >
      <p className={styles.typeQuestion} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <TypeIcon id={reportType} /> {reportTypeName}
      </p>
      <label htmlFor="start-no" className={styles.groupLabel} style={{ marginTop: 4 }}>
        Starting number <span className={styles.hint}>(optional)</span>
      </label>
      <input
        id="start-no"
        className={styles.biopsyInput}
        value={value}
        onChange={(e) => setValue(e.target.value.toUpperCase())}
        placeholder={loading ? "Loading…" : "Leave empty to add numbers later"}
        inputMode="text"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
      />
      <p className={styles.hint} style={{ margin: "6px 4px 0" }}>
        Each recording takes the next number. Paste a range (FN 905–912) or a list (905, 907, 910). A number you
        say in the dictation always wins.
      </p>
      {preview.length > 0 && (
        <p className={styles.hint} style={{ margin: "8px 4px 0" }}>
          Starts at <strong>{preview[0]}</strong>
          {preview.length > 1 ? `, then ${preview.slice(1, 4).join(", ")}${preview.length > 4 ? "…" : ""}` : ", then counts up"}
        </p>
      )}
      <button
        type="button"
        className={`${styles.button} ${styles.buttonBlock}`}
        style={{ marginTop: 20 }}
        onClick={() => onStart(value.trim())}
      >
        {preview.length > 0 ? "Start recording" : "Record without numbering"}
      </button>
    </Sheet>
  );
}

/** Shown above the recorder during a run: where the doctor is, and progress. */
function RapidRunHeader({
  caseNumber,
  types,
  chosenType,
  onChangeType,
  typeName,
  jobs,
  summary,
  atCap,
  autoNumber,
  onSkip,
  onSetStart,
}: {
  caseNumber: number;
  types: PickerType[];
  chosenType: string;
  onChangeType: (id: string) => void;
  typeName: (id: string) => string;
  jobs: RapidJob[];
  summary: RapidSummary;
  atCap: boolean;
  /** The auto number for the recording in progress, or null when off. */
  autoNumber: string | null;
  /** Move past this number to the next without recording it. */
  onSkip: () => void;
  /** Change the number for this (and following) recordings. */
  onSetStart: (value: string) => void;
}) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 6 }}>
        <TypeIcon id={chosenType} /> Case {caseNumber} · {typeName(chosenType)}
      </div>
      {autoNumber && <NowRecording number={autoNumber} onSkip={onSkip} onSetStart={onSetStart} />}
      {/* Change the type for THIS (next) case only — cases already recorded keep theirs. */}
      <TypeSwitch types={types} value={chosenType} onChange={onChangeType} />
      {atCap && <p className={styles.hint} style={{ margin: 0 }}>20-case limit reached — tap Stop to finish this run.</p>}
      {jobs.length > 0 && (
        <>
          <p className={`${styles.hint} ${summary.inFlight > 0 ? styles.noticeAmber : ""}`} style={{ margin: 0 }} aria-live="polite">
            {summary.inFlight > 0
              ? `Still sending ${summary.inFlight} recording${summary.inFlight === 1 ? "" : "s"} – keep this page open.`
              : `${jobs.length} case${jobs.length === 1 ? "" : "s"} sent.`}
          </p>
          <div style={{ maxHeight: 132, overflowY: "auto", display: "grid", gap: 4 }}>
            {[...jobs].reverse().map((j) => (
              <RapidJobRow key={j.id} job={j} typeName={typeName} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The run's cases with their status, during and after the run. Tap one to review it. */
function RapidSessionList({
  jobs,
  summary,
  typeName,
  onOpen,
  onClose,
}: {
  jobs: RapidJob[];
  summary: RapidSummary;
  typeName: (id: string) => string;
  onOpen: (caseId: string) => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      title="Back-to-back cases"
      full
      onEscape={onClose}
      left={
        <button type="button" className={styles.textButton} onClick={onClose}>
          Done
        </button>
      }
    >
      <p className={`${styles.notice} ${summary.inFlight > 0 ? styles.noticeAmber : ""}`} aria-live="polite" style={{ marginTop: 4 }}>
        {summary.inFlight > 0
          ? `Still sending ${summary.inFlight} recording${summary.inFlight === 1 ? "" : "s"} – keep this page open.`
          : `${summary.total} case${summary.total === 1 ? "" : "s"} in this run.`}
      </p>
      <p className={styles.hint} style={{ margin: "6px 4px 12px" }}>
        {summary.ready} ready to review · {summary.attention} need attention
        {summary.failed ? ` · ${summary.failed} didn’t send` : ""}
      </p>
      <div className={styles.group}>
        {jobs.map((j) => (
          <RapidJobRow key={j.id} job={j} typeName={typeName} onOpen={onOpen} />
        ))}
      </div>
      <button type="button" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 20 }} onClick={onClose}>
        Done
      </button>
    </Sheet>
  );
}

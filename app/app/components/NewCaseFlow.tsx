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

export type PickerType = { id: string; name: string };

const NAVY = "#13294B";
const BLUE = "#1F4E8C";

/** Short subtitle shown on a picker card. */
const TYPE_SUBTITLE: Record<string, string> = {
  histopathology: "Biopsy / tissue",
  peripheral_smear: "PBF / blood smear",
};

function TypeIcon({ id, size = 16 }: { id: string; size?: number }) {
  const sw = size >= 32 ? 1.6 : 1.8;
  const p = { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true, fill: "none", stroke: "currentColor", strokeWidth: sw, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, style: { flex: "none" } };
  if (id === "peripheral_smear") {
    // Blood drop (outline).
    return (
      <svg {...p}>
        <path d="M12 3c3.5 4.2 5.5 7 5.5 9.8A5.5 5.5 0 0 1 6.5 12.8C6.5 10 8.5 7.2 12 3Z" />
      </svg>
    );
  }
  if (id === "histopathology") {
    // Tissue cassette (outline).
    return (
      <svg {...p}>
        <rect x="3.5" y="6.5" width="17" height="11" rx="1.5" />
        <path d="M3.5 10.5h17M8 10.5v7M12 10.5v7M16 10.5v7" />
      </svg>
    );
  }
  return null;
}

/** The report type on the recording screen: a fixed label, never a control. */
function TypeLabel({ type }: { type: PickerType }) {
  return (
    <div
      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, margin: "8px 0 4px", color: NAVY, fontWeight: 600, fontSize: 15 }}
      aria-label={`Reporting a ${type.name}`}
    >
      <TypeIcon id={type.id} size={18} />
      {type.name}
    </div>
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

/** "What are you reporting?": one large card per type. A tap starts recording
 *  for that type — there is no auto-start. The last-used card is gently
 *  highlighted, but the doctor still taps one. */
export function TypePicker({ types, lastUsed, onPick, onCancel }: { types: PickerType[]; lastUsed: string | null; onPick: (id: string) => void; onCancel: () => void }) {
  return (
    <Sheet title="New case" onEscape={onCancel} left={<button type="button" className={styles.textButton} onClick={onCancel}>Cancel</button>}>
      <h2 style={{ textAlign: "center", color: NAVY, fontSize: 20, fontWeight: 700, margin: "12px 0 18px" }}>What are you reporting?</h2>
      <div style={{ display: "grid", gap: 12 }}>
        {types.map((t) => {
          const isLast = t.id === lastUsed;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onPick(t.id)}
              aria-label={`${t.name}${TYPE_SUBTITLE[t.id] ? ` — ${TYPE_SUBTITLE[t.id]}` : ""}${isLast ? " (last used)" : ""}`}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
                padding: "26px 16px",
                minHeight: 136,
                width: "100%",
                borderRadius: 16,
                cursor: "pointer",
                textAlign: "center",
                background: "#fff",
                color: NAVY,
                border: isLast ? `2px solid ${BLUE}` : "1px solid var(--divider)",
                boxShadow: isLast ? "0 0 0 3px rgba(31,78,140,0.12)" : "0 1px 3px rgba(0,0,0,0.06)",
              }}
            >
              <span style={{ color: BLUE }}>
                <TypeIcon id={t.id} size={40} />
              </span>
              <span style={{ fontSize: 18, fontWeight: 700 }}>{t.name}</span>
              {TYPE_SUBTITLE[t.id] && <span style={{ fontSize: 14, color: "var(--secondary)", fontWeight: 400 }}>{TYPE_SUBTITLE[t.id]}</span>}
              {isLast && <span style={{ fontSize: 12, color: BLUE, fontWeight: 600 }}>Last used</span>}
            </button>
          );
        })}
      </div>
    </Sheet>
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
}) {
  const types = reportTypes && reportTypes.length ? reportTypes : [{ id: "histopathology", name: "Histopathology" }];
  // The last-used type is only a gentle highlight on the picker — never auto-start.
  const lastUsed = defaultType && types.some((t) => t.id === defaultType) ? defaultType : null;
  // More than one type: ask "What are you reporting?" first. One type: straight to recording.
  const [stage, setStage] = useState<"picker" | "recording" | "processing" | "confirm">(types.length > 1 ? "picker" : "recording");
  const [chosenType, setChosenType] = useState<string>(lastUsed ?? types[0].id);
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

  if (stage === "picker") {
    return (
      <TypePicker
        types={types}
        lastUsed={lastUsed}
        onCancel={onClose}
        onPick={(id) => {
          setChosenType(id);
          setStage("recording"); // recording starts straight away for that type
        }}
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
  return (
    <>
      <RecordingSheet
        title="New case"
        topSlot={<TypeLabel type={types.find((t) => t.id === chosenType) ?? types[0]} />}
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

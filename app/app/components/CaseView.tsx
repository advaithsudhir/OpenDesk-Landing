"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { ApiError, sendAudio, sendJson, type Unassigned } from "@/lib/app/api";
import { formatWhen, SECTION_LABELS, SECTION_ORDER, STATUS_LABELS, type SectionKey } from "@/lib/app/format";
import styles from "../ui.module.css";
import { ChevronLeft, MicIcon } from "./Icons";
import ProcessingSheet from "./ProcessingSheet";
import RecordingSheet, { type Mode } from "./RecordingSheet";

export type CaseSection = {
  id: string;
  section_key: SectionKey;
  text: string;
  flags: { text: string; reason: string }[];
  issues: { source: string; type: string; message: string; detail?: string[] }[];
  needs_review: boolean;
  last_edited_by: string | null;
  last_edited_at: string | null;
};

export type UnplacedItem = {
  id: string;
  text: string;
  reason: string;
  created_at: string;
  /** Pre-selected in "Move to…". */
  likely_section?: SectionKey | null;
};

type CaseInfo = {
  id: string;
  biopsy_no: string;
  specimen_label: string | null;
  status: string;
  edited_after_sending: boolean;
};

const GROUPS: { title: string; keys: SectionKey[] }[] = [
  { title: "Grossing", keys: ["clinical_details", "nature_of_specimen", "macroscopy"] },
  { title: "Microscopy", keys: ["microscopy", "diagnosis"] },
];

const STATUS_CLASS: Record<string, string> = {
  pending_micro: styles.amber,
  draft: styles.amber,
  to_review: styles.blue,
  sent: styles.green,
};

type Target = { kind: "section"; key: SectionKey } | { kind: "case" };

export default function CaseView({
  caseInfo,
  sections,
  unplaced,
  memberNames,
  canReview,
}: {
  caseInfo: CaseInfo;
  sections: CaseSection[];
  unplaced: UnplacedItem[];
  memberNames: Record<string, string>;
  canReview: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const [recording, setRecording] = useState<Target | null>(null);
  const [processing, setProcessing] = useState<{ title: string; splitting: boolean } | null>(null);
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [editText, setEditText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openFlag, setOpenFlag] = useState<{ key: SectionKey; index: number } | null>(null);
  const [moveTo, setMoveTo] = useState<Record<string, SectionKey>>({});
  // The likely section is pre-selected, so moving is one tap.
  const moveTarget = (item: UnplacedItem): SectionKey | null => moveTo[item.id] ?? item.likely_section ?? null;

  const byKey = new Map(sections.map((s) => [s.section_key, s]));
  const filled = sections.filter((s) => s.text.trim()).length;
  const reviewCount = sections.filter((s) => s.needs_review).length;
  const anyText = filled > 0;

  const fail = (err: unknown) =>
    setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection and try again.");

  /* ---------- Dictation ---------- */

  const onRecorded = async (audio: Blob, mode: Mode) => {
    const target = recording!;
    setRecording(null);
    const title = target.kind === "case" ? "Dictate case" : SECTION_LABELS[target.key];
    setProcessing({ title, splitting: target.kind === "case" });
    setError(null);
    setNotice(null);
    try {
      const res = await sendAudio<{
        sections: { section_key: SectionKey }[];
        unassigned: Unassigned[];
        biopsy_heard: string | null;
        biopsy_matches_case: boolean | null;
      }>(
        "/api/dictate",
        { case_id: caseInfo.id, mode, section_key: target.kind === "section" ? target.key : null },
        audio
      );
      const parts: string[] = [];
      parts.push(
        res.sections.length
          ? `Updated ${res.sections.map((s) => SECTION_LABELS[s.section_key]).join(", ")}.`
          : "No report text was heard."
      );
      if (res.unassigned.length) parts.push(`${res.unassigned.length} not placed — see below.`);
      if (res.biopsy_matches_case === false) {
        parts.push(`You said biopsy ${res.biopsy_heard}, but this case is ${caseInfo.biopsy_no}. Check you're on the right case.`);
      }
      setNotice(parts.join(" "));
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setProcessing(null);
    }
  };

  /* ---------- Section edits ---------- */

  const startEdit = (s: CaseSection) => {
    setEditing(s.section_key);
    setEditText(s.text);
    setOpenFlag(null);
  };

  const saveEdit = async (s: CaseSection) => {
    setBusy(`edit-${s.id}`);
    setError(null);
    try {
      await sendJson(`/api/sections/${s.id}`, "PATCH", { text: editText });
      setEditing(null);
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const markChecked = async (s: CaseSection) => {
    setBusy(`review-${s.id}`);
    setError(null);
    try {
      await sendJson(`/api/sections/${s.id}`, "PATCH", { reviewed: true });
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  /* ---------- Not placed ---------- */

  const moveItem = async (item: UnplacedItem) => {
    const key = moveTarget(item);
    if (!key) return;
    setProcessing({ title: SECTION_LABELS[key], splitting: false });
    setError(null);
    try {
      await sendJson(`/api/unplaced/${item.id}`, "PATCH", { action: "move", section_key: key, mode: "append" });
      setNotice(`Added to ${SECTION_LABELS[key]}.`);
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setProcessing(null);
    }
  };

  const dismissItem = async (item: UnplacedItem) => {
    if (!window.confirm("Dismiss this text? It won't go in the report. (A record that it was dismissed is kept.)")) return;
    setBusy(`dismiss-${item.id}`);
    setError(null);
    try {
      await sendJson(`/api/unplaced/${item.id}`, "PATCH", { action: "dismiss" });
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  /* ---------- Approve ---------- */

  const approveBlocked =
    filled < 5
      ? `${5 - filled} section${5 - filled === 1 ? "" : "s"} still empty.`
      : reviewCount > 0
        ? `${reviewCount} section${reviewCount === 1 ? " needs" : "s need"} review.`
        : unplaced.length > 0
          ? "Clear the Not placed box first."
          : !canReview
            ? "Only a doctor can approve."
            : null;

  /* ---------- Render ---------- */

  const lastEdit = (keys: SectionKey[]) => {
    const latest = keys
      .map((k) => byKey.get(k))
      .filter((s): s is CaseSection => !!s?.last_edited_at && !!s.text.trim())
      .sort((a, b) => (a.last_edited_at! < b.last_edited_at! ? 1 : -1))[0];
    if (!latest) return null;
    const who = latest.last_edited_by ? memberNames[latest.last_edited_by] ?? "A lab member" : "A lab member";
    return `${who} · ${formatWhen(latest.last_edited_at!)}`;
  };

  return (
    <>
      <main className={`${styles.page} ${styles.pageWithSticky}`}>
        <div className={styles.navBar}>
          <Link href="/app" className={styles.backLink}>
            <ChevronLeft />
            Cases
          </Link>
          <h1 className={styles.navTitle}>{caseInfo.biopsy_no}</h1>
          <span />
        </div>

        <div className={styles.progressWrap}>
          <div className={styles.progressText}>
            <span id="progress-label">{filled} of 5 complete</span>
            <span className={STATUS_CLASS[caseInfo.status] ?? ""}>{STATUS_LABELS[caseInfo.status] ?? caseInfo.status}</span>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-labelledby="progress-label"
            aria-valuemin={0}
            aria-valuemax={5}
            aria-valuenow={filled}
          >
            <div className={styles.progressFill} style={{ width: `${(filled / 5) * 100}%` }} />
          </div>
          {caseInfo.specimen_label && <p className={styles.hint}>{caseInfo.specimen_label}</p>}
        </div>

        {caseInfo.edited_after_sending && (
          <p className={`${styles.notice} ${styles.noticeAmber}`}>
            Edited after sending. The emailed report no longer matches this case.
          </p>
        )}

        <button
          type="button"
          className={`${styles.button} ${styles.buttonBlock}`}
          style={{ marginTop: 16 }}
          onClick={() => setRecording({ kind: "case" })}
        >
          <MicIcon />
          Dictate
        </button>
        <p className={styles.hint} style={{ textAlign: "center" }}>
          Say the section names, e.g. “Microscopy … Diagnosis …”
        </p>

        <div aria-live="polite">
          {notice && <p className={styles.notice}>{notice}</p>}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </div>

        {unplaced.length > 0 && (
          <section aria-labelledby="unplaced-title">
            <h2 id="unplaced-title" className={styles.groupLabel}>
              Not placed
            </h2>
            <div className={styles.group}>
              {unplaced.map((item) => (
                <div key={item.id} className={`${styles.section}`}>
                  <p style={{ margin: 0 }}>“{item.text}”</p>
                  <p className={styles.hint} style={{ marginTop: 2 }}>
                    {item.reason}
                  </p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 8 }}>
                    <label htmlFor={`move-${item.id}`} className={styles.srOnly}>
                      Section to move this text into
                    </label>
                    <select
                      id={`move-${item.id}`}
                      className={styles.select}
                      value={moveTarget(item) ?? ""}
                      onChange={(e) => setMoveTo((m) => ({ ...m, [item.id]: e.target.value as SectionKey }))}
                    >
                      <option value="" disabled>
                        Move to…
                      </option>
                      {SECTION_ORDER.map((k) => (
                        <option key={k} value={k}>
                          {SECTION_LABELS[k]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={`${styles.button} ${styles.buttonSmall}`}
                      disabled={!moveTarget(item) || !!processing}
                      onClick={() => moveItem(item)}
                    >
                      Move
                    </button>
                    {canReview && (
                      <button
                        type="button"
                        className={`${styles.textButton} ${styles.destructive}`}
                        disabled={busy === `dismiss-${item.id}`}
                        onClick={() => dismissItem(item)}
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className={styles.groupFooter}>Moved text goes through the same cleaning and checks as dictation.</p>
          </section>
        )}

        {GROUPS.map((group) => {
          const last = lastEdit(group.keys);
          return (
            <section key={group.title} aria-labelledby={`group-${group.title}`}>
              <h2 id={`group-${group.title}`} className={styles.groupLabel}>
                <span>{group.title}</span>
                {last && <span className={styles.groupLabelNote}>{last}</span>}
              </h2>
              <div className={styles.group}>
                {group.keys.map((key) => {
                  const s = byKey.get(key);
                  if (!s) return null;
                  const label = SECTION_LABELS[key];
                  const isEditing = editing === key;
                  return (
                    <div key={key} className={styles.section}>
                      <div className={styles.sectionHead}>
                        <span className={styles.sectionLabel} id={`label-${key}`}>
                          {label}
                        </span>
                        <span className={styles.sectionActions}>
                          {!isEditing && (
                            <button type="button" className={styles.textButton} style={{ fontSize: 15 }} onClick={() => startEdit(s)} aria-label={`Edit ${label}`}>
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            className={styles.textButton}
                            onClick={() => setRecording({ kind: "section", key })}
                            aria-label={`Dictate ${label}`}
                          >
                            <MicIcon size={20} />
                          </button>
                        </span>
                      </div>

                      {s.needs_review && (
                        <div className={styles.issues} role="note">
                          <div className={styles.issuesTitle}>Needs review</div>
                          {s.issues.length > 0 ? (
                            <ul>
                              {s.issues.map((i, n) => (
                                <li key={n}>
                                  {i.message}
                                  {i.detail?.length ? ` (${i.detail.join(", ")})` : ""}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p style={{ margin: "4px 0 0" }}>Please check this section.</p>
                          )}
                          {canReview ? (
                            <button
                              type="button"
                              className={styles.checkedButton}
                              disabled={busy === `review-${s.id}`}
                              onClick={() => markChecked(s)}
                            >
                              I&apos;ve checked this
                            </button>
                          ) : (
                            <p style={{ margin: "6px 0 0" }}>A doctor needs to check this.</p>
                          )}
                        </div>
                      )}

                      {isEditing ? (
                        <div>
                          <label htmlFor={`edit-${key}`} className={styles.srOnly}>
                            {label} text
                          </label>
                          <textarea
                            id={`edit-${key}`}
                            className={styles.textarea}
                            style={key === "diagnosis" ? { fontWeight: 700 } : undefined}
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            autoFocus
                          />
                          <div className={styles.editActions}>
                            <button type="button" className={styles.textButton} onClick={() => setEditing(null)}>
                              Cancel
                            </button>
                            <button
                              type="button"
                              className={`${styles.button} ${styles.buttonSmall}`}
                              disabled={busy === `edit-${s.id}` || editText === s.text}
                              onClick={() => saveEdit(s)}
                            >
                              {busy === `edit-${s.id}` ? "Saving…" : "Save"}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <SectionText
                          section={s}
                          openFlag={openFlag?.key === key ? openFlag.index : null}
                          onFlag={(index) =>
                            setOpenFlag(openFlag?.key === key && openFlag.index === index ? null : { key, index })
                          }
                          onEdit={() => startEdit(s)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </main>

      <div className={styles.stickyBottom}>
        <div className={styles.stickyInner}>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonBlock}`}
            disabled={!!approveBlocked}
            aria-describedby="approve-reason"
            onClick={() => setNotice("Email sending comes in Phase 5.")}
          >
            Approve and email
          </button>
          <p id="approve-reason" className={styles.stickyReason}>
            {approveBlocked ?? "Email sending comes in Phase 5."}
          </p>
        </div>
      </div>

      {recording && (
        <RecordingSheet
          title={recording.kind === "case" ? "Dictate case" : SECTION_LABELS[recording.key]}
          biopsyNo={caseInfo.biopsy_no}
          showModeSwitch={recording.kind === "case" ? anyText : !!byKey.get(recording.key)?.text.trim()}
          defaultMode={recording.kind === "case" ? "append" : "replace"}
          onCancel={() => setRecording(null)}
          onDone={onRecorded}
        />
      )}
      {processing && <ProcessingSheet title={processing.title} subtitle={caseInfo.biopsy_no} splitting={processing.splitting} />}
    </>
  );
}

/** Section text with flagged words underlined; tap a flagged word to see why. */
function SectionText({
  section,
  openFlag,
  onFlag,
  onEdit,
}: {
  section: CaseSection;
  openFlag: number | null;
  onFlag: (index: number) => void;
  onEdit: () => void;
}) {
  const { text, flags, section_key } = section;
  const className = `${styles.sectionText} ${section_key === "diagnosis" ? styles.diagnosisText : ""}`;

  if (!text.trim()) {
    return (
      <p className={`${className} ${styles.sectionEmpty}`} onClick={onEdit}>
        Not dictated yet
      </p>
    );
  }

  // Find each flag's words in the text (first non-overlapping match).
  const ranges: { start: number; end: number; index: number }[] = [];
  const unmatched: number[] = [];
  flags.forEach((f, index) => {
    if (!f.text) return;
    let start = text.indexOf(f.text);
    if (start < 0) start = text.toLowerCase().indexOf(f.text.toLowerCase());
    const end = start + f.text.length;
    if (start < 0 || ranges.some((r) => start < r.end && end > r.start)) unmatched.push(index);
    else ranges.push({ start, end, index });
  });
  ranges.sort((a, b) => a.start - b.start);

  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const r of ranges) {
    if (r.start > pos) parts.push(<Fragment key={`t${pos}`}>{text.slice(pos, r.start)}</Fragment>);
    parts.push(
      <button
        key={`f${r.index}`}
        type="button"
        className={styles.flagged}
        aria-expanded={openFlag === r.index}
        aria-controls={`flag-${section_key}`}
        onClick={(e) => {
          e.stopPropagation();
          onFlag(r.index);
        }}
      >
        {text.slice(r.start, r.end)}
      </button>
    );
    pos = r.end;
  }
  if (pos < text.length) parts.push(<Fragment key={`t${pos}`}>{text.slice(pos)}</Fragment>);

  const open = openFlag !== null ? flags[openFlag] : null;

  return (
    <>
      {/* Tapping the text opens the editor; the Edit button does the same for keyboards. */}
      <p className={className} onClick={onEdit}>
        {parts}
      </p>
      <div id={`flag-${section_key}`} aria-live="polite">
        {open && (
          <p className={styles.flagNote}>
            “{open.text}”: {open.reason}
          </p>
        )}
      </div>
      {unmatched.length > 0 && (
        <p className={styles.flagNote}>
          Check: {unmatched.map((i) => `“${flags[i].text}” (${flags[i].reason})`).join(", ")}
        </p>
      )}
    </>
  );
}

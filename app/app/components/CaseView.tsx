"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { ApiError, sendAudio, sendJson, type Unassigned } from "@/lib/app/api";
import { getReportType, isBold, sectionKeys, sectionLabel, type ReportType } from "@/config/report-types";
import { formatWhen, STATUS_LABELS } from "@/lib/app/format";
import { locate, type Suggestion } from "@/lib/pipeline/suggestions";
import styles from "../ui.module.css";
import { ChevronLeft, MicIcon } from "./Icons";
import ProcessingSheet from "./ProcessingSheet";
import RecordingSheet, { type Mode } from "./RecordingSheet";

type SectionKey = string;

export type CaseSection = {
  id: string;
  section_key: SectionKey;
  text: string;
  /** Older cases only. */
  flags: { text: string; reason: string }[];
  suggestions: Suggestion[];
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
  report_type?: string | null;
};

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
  const rt = getReportType(caseInfo.report_type);
  const label = (k: SectionKey) => sectionLabel(rt, k);
  const total = rt.sections.length;
  const [recording, setRecording] = useState<Target | null>(null);
  const [processing, setProcessing] = useState<{ title: string; splitting: boolean } | null>(null);
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [editText, setEditText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openMark, setOpenMark] = useState<string | null>(null);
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
    const title = target.kind === "case" ? "Dictate case" : label(target.key);
    setProcessing({ title, splitting: target.kind === "case" });
    setError(null);
    setNotice(null);
    try {
      const res = await sendAudio<{
        sections: { section_key: SectionKey; suggestions?: unknown[] }[];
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
          ? `Updated ${res.sections.map((s) => label(s.section_key)).join(", ")}.`
          : "No report text was heard."
      );
      const toCheck = res.sections.reduce((n, s) => n + (s.suggestions?.length ?? 0), 0);
      if (toCheck) parts.push(`${toCheck} suggestion${toCheck === 1 ? "" : "s"} to check (underlined).`);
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
    setOpenMark(null);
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

  /* ---------- Suggestions ---------- */

  const respond = async (section: CaseSection, s: Suggestion, action: "accept" | "reject", text?: string) => {
    setBusy(s.id);
    setError(null);
    try {
      const res = await sendJson<{ glossary_added: string | null }>(`/api/sections/${section.id}/suggestions`, "POST", {
        suggestion_id: s.id,
        action,
        text: text ?? null,
      });
      setOpenMark(null);
      if (action === "accept" && s.kind === "placement") setNotice(`Moved to ${label(s.target_section ?? "")}.`);
      if (res.glossary_added) setNotice(`"${res.glossary_added}" was added to the lab's glossary.`);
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
    setProcessing({ title: label(key), splitting: false });
    setError(null);
    try {
      await sendJson(`/api/unplaced/${item.id}`, "PATCH", { action: "move", section_key: key, mode: "append" });
      setNotice(`Added to ${label(key)}.`);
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
    filled < total
      ? `${total - filled} section${total - filled === 1 ? "" : "s"} still empty.`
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
            <span id="progress-label">{filled} of {total} complete</span>
            <span className={STATUS_CLASS[caseInfo.status] ?? ""}>{STATUS_LABELS[caseInfo.status] ?? caseInfo.status}</span>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-labelledby="progress-label"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={filled}
          >
            <div className={styles.progressFill} style={{ width: `${(filled / total) * 100}%` }} />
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
                      {sectionKeys(rt).map((k) => (
                        <option key={k} value={k}>
                          {label(k)}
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

        {rt.groups.map((group) => {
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
                  const isEditing = editing === key;
                  return (
                    <div key={key} className={styles.section}>
                      <div className={styles.sectionHead}>
                        <span className={styles.sectionLabel} id={`label-${key}`}>
                          {label(key)}
                        </span>
                        <span className={styles.sectionActions}>
                          {s.suggestions.length > 0 && !isEditing && (
                            <span className={styles.amber} style={{ fontSize: 13, marginRight: 4 }}>
                              {s.suggestions.length} to check
                            </span>
                          )}
                          {!isEditing && (
                            <button type="button" className={styles.textButton} style={{ fontSize: 15 }} onClick={() => startEdit(s)} aria-label={`Edit ${label(key)}`}>
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            className={styles.textButton}
                            onClick={() => setRecording({ kind: "section", key })}
                            aria-label={`Dictate ${label(key)}`}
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
                            {label(key)} text
                          </label>
                          <textarea
                            id={`edit-${key}`}
                            className={styles.textarea}
                            style={isBold(rt, key) ? { fontWeight: 700 } : undefined}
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
                          reportType={rt}
                          openId={openMark}
                          onOpen={setOpenMark}
                          onEdit={() => startEdit(s)}
                          onRespond={(sugg, action, text) => respond(s, sugg, action, text)}
                          busyId={busy}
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
          title={recording.kind === "case" ? "Dictate case" : label(recording.key)}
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

const KIND_TITLE: Record<Suggestion["kind"], string> = {
  possible_mishearing: "Possibly misheard",
  term: "Term",
  placement: "Placement",
  template_blank: "Blank to fill",
};

/**
 * Section text with suggestions underlined (and older-style flags). Tap an
 * underlined part to see the suggestion and accept, edit or reject it.
 * Suggestions never change the text until accepted.
 */
function SectionText({
  section,
  reportType,
  openId,
  onOpen,
  onEdit,
  onRespond,
  busyId,
}: {
  section: CaseSection;
  reportType: ReportType;
  openId: string | null;
  onOpen: (id: string | null) => void;
  onEdit: () => void;
  onRespond: (s: Suggestion, action: "accept" | "reject", text?: string) => void;
  busyId: string | null;
}) {
  const { text, flags, section_key } = section;
  const className = `${styles.sectionText} ${isBold(reportType, section_key) ? styles.diagnosisText : ""}`;

  if (!text.trim()) {
    return (
      <p className={`${className} ${styles.sectionEmpty}`} onClick={onEdit}>
        Not dictated yet
      </p>
    );
  }

  // Where each suggestion is now; those whose words were edited away are listed separately.
  type Mark = { start: number; end: number; id: string; suggestion?: Suggestion; flag?: { text: string; reason: string } };
  const marks: Mark[] = [];
  const stale: Suggestion[] = [];
  for (const s of section.suggestions) {
    const at = locate(text, s);
    const end = at === null ? -1 : at + s.current_text.length;
    if (at === null || marks.some((m) => at < m.end && end > m.start)) stale.push(s);
    else marks.push({ start: at, end, id: s.id, suggestion: s });
  }
  flags.forEach((f, i) => {
    if (!f.text) return;
    const at = text.indexOf(f.text);
    const end = at + f.text.length;
    if (at >= 0 && !marks.some((m) => at < m.end && end > m.start)) marks.push({ start: at, end, id: `flag-${i}`, flag: f });
  });
  marks.sort((a, b) => a.start - b.start);

  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) parts.push(<Fragment key={`t${pos}`}>{text.slice(pos, m.start)}</Fragment>);
    parts.push(
      <button
        key={m.id}
        type="button"
        className={styles.flagged}
        aria-expanded={openId === m.id}
        aria-controls={`sugg-${section_key}`}
        aria-label={`${text.slice(m.start, m.end)} — ${m.suggestion ? KIND_TITLE[m.suggestion.kind].toLowerCase() : "flagged"}, tap for details`}
        onClick={(e) => {
          e.stopPropagation();
          onOpen(openId === m.id ? null : m.id);
        }}
      >
        {text.slice(m.start, m.end)}
      </button>
    );
    pos = m.end;
  }
  if (pos < text.length) parts.push(<Fragment key={`t${pos}`}>{text.slice(pos)}</Fragment>);

  const open = marks.find((m) => m.id === openId);

  return (
    <>
      {/* Tapping the text opens the editor; the Edit button does the same for keyboards. */}
      <p className={className} onClick={onEdit}>
        {parts}
      </p>
      <div id={`sugg-${section_key}`} aria-live="polite">
        {open?.suggestion && (
          <SuggestionCard
            key={open.suggestion.id}
            suggestion={open.suggestion}
            reportType={reportType}
            busy={busyId === open.suggestion.id}
            onRespond={onRespond}
          />
        )}
        {open?.flag && (
          <p className={styles.flagNote}>
            “{open.flag.text}”: {open.flag.reason}
          </p>
        )}
      </div>
      {stale.map((s) => (
        <div key={s.id} className={styles.flagNote}>
          “{s.current_text}” → “{s.suggested_text || "…"}”: the text was edited since, so this can&apos;t be applied.{" "}
          <button type="button" className={styles.textButton} disabled={busyId === s.id} onClick={() => onRespond(s, "reject")}>
            Dismiss
          </button>
        </div>
      ))}
    </>
  );
}

function SuggestionCard({
  suggestion: s,
  reportType,
  busy,
  onRespond,
}: {
  suggestion: Suggestion;
  reportType: ReportType;
  busy: boolean;
  onRespond: (s: Suggestion, action: "accept" | "reject", text?: string) => void;
}) {
  const [editing, setEditing] = useState(s.kind === "template_blank");
  const [value, setValue] = useState(s.suggested_text);
  const inputId = `sugg-input-${s.id}`;

  return (
    <div className={styles.flagNote} role="group" aria-label={KIND_TITLE[s.kind]}>
      <div style={{ fontWeight: 600 }}>{KIND_TITLE[s.kind]}</div>
      {s.kind === "placement" ? (
        <p style={{ margin: "4px 0 0" }}>{s.reason}</p>
      ) : s.kind === "template_blank" ? (
        <p style={{ margin: "4px 0 0" }}>{s.reason}.</p>
      ) : (
        <p style={{ margin: "4px 0 0" }}>
          “{s.current_text}” → <strong>“{s.suggested_text}”</strong>. {s.reason}
        </p>
      )}

      {editing && (
        <div style={{ marginTop: 8 }}>
          <label htmlFor={inputId} className={styles.srOnly}>
            {s.kind === "template_blank" ? s.reason : "Replace with"}
          </label>
          <input
            id={inputId}
            className={styles.fieldBlockInput}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={s.kind === "template_blank" ? s.reason : undefined}
            autoFocus
          />
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        {s.kind === "placement" ? (
          <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={busy} onClick={() => onRespond(s, "accept")}>
            Move to {sectionLabel(reportType, s.target_section ?? "")}
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.button} ${styles.buttonSmall}`}
            disabled={busy || (editing && !value.trim())}
            onClick={() => onRespond(s, "accept", editing ? value.trim() : undefined)}
          >
            {s.kind === "template_blank" ? "Fill in" : editing ? "Use this" : "Accept"}
          </button>
        )}
        {(s.kind === "possible_mishearing" || s.kind === "term") && !editing && (
          <button type="button" className={styles.textButton} disabled={busy} onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
        <button type="button" className={styles.textButton} disabled={busy} onClick={() => onRespond(s, "reject")}>
          {s.kind === "placement" ? "Keep here" : s.kind === "template_blank" ? "Not now" : "Keep as heard"}
        </button>
      </div>
    </div>
  );
}

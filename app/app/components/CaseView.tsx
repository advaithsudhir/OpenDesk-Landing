"use client";

// The case page. Phone: one column, as before. Computer (1100px+): three
// columns — case queue | the report, editable inline | suggestions and
// issues — with keyboard shortcuts and hold-to-talk dictation.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getReportType, isBold, sectionKeys, sectionLabel, type ReportType } from "@/config/report-types";
import { ApiError, sendAudio, sendJson, type Unassigned } from "@/lib/app/api";
import type { CaseRow } from "@/lib/app/cases";
import { formatWhen, STATUS_LABELS } from "@/lib/app/format";
import { isTyping, keyLabel, useHoldToTalk } from "@/lib/app/holdToTalk";
import { locate, type Suggestion } from "@/lib/pipeline/suggestions";
import { wordAlternatives, type CorrectionData } from "@/lib/app/wordAlternatives";
import styles from "../ui.module.css";
import CaseQueue, { QUEUE_SEARCH_ID } from "./CaseQueue";
import { ChevronLeft, MicIcon } from "./Icons";
import ProcessingSheet from "./ProcessingSheet";
import RecordingSheet, { type Mode } from "./RecordingSheet";
import { unlockAudio } from "@/lib/app/micLevel";
import { isCriticalSuggestion } from "@/lib/pipeline/criticalTerms";
import { useListUrl, useUnsavedChangesGuard } from "@/lib/app/navState";
import { copyReport } from "@/lib/app/copyReport";
import { reportSections, reportSectionsHtml, reportSectionsHtmlTwoColumn, reportSectionsText } from "@/lib/report/email";
import ShortcutHelp from "./ShortcutHelp";
import VersionsSheet from "./VersionsSheet";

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
  /** Automatic changes made on dictation, e.g. an applied lab preference. */
  auto_changes: { from: string; to: string; type: string }[];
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
  /** null for a back-to-back case recorded before its number was known/unique. */
  biopsy_no: string | null;
  /** The number heard when it couldn't be stored (a duplicate), shown as a hint (after migration 20261229). */
  heard_biopsy_no?: string | null;
  specimen_label: string | null;
  status: string;
  edited_after_sending: boolean;
  report_type?: string | null;
  /** Set once a doctor approves (after migration 20261209). */
  approved_at?: string | null;
  /** A test case: approving it saves nothing for learning (after migration 20261210). */
  is_test?: boolean;
  /** Archived: hidden from the list, not counted, not sendable (after migration 20261222). */
  archived?: boolean;
  /** Took an auto number the doctor hasn't confirmed yet (after migration 20270104). */
  auto_numbered?: boolean;
};

const STATUS_CLASS: Record<string, string> = {
  pending_micro: styles.amber,
  draft: styles.amber,
  to_review: styles.blue,
  sent: styles.green,
};

type Target = { kind: "section"; key: SectionKey } | { kind: "case" };

/** Everything that wants the doctor's attention, in report order (J/K moves through it). */
type ReviewItem =
  | { kind: "suggestion"; id: string; section: CaseSection; suggestion: Suggestion }
  | { kind: "issue"; id: string; section: CaseSection }
  | { kind: "unplaced"; id: string; item: UnplacedItem };

/** Accept-all only takes these: confident word fixes in sections no check has flagged. */
const isSafe = (s: Suggestion, section: CaseSection) =>
  (s.kind === "possible_mishearing" || s.kind === "term") &&
  s.confidence === "high" &&
  !section.needs_review &&
  section.issues.length === 0;

export default function CaseView({
  caseInfo,
  sections,
  unplaced,
  memberNames,
  canReview,
  queue,
  labName,
  blankOptions,
  correctionData,
  backupRecordings = 0,
  lastSend = null,
  sectionLabels = {},
}: {
  caseInfo: CaseInfo;
  sections: CaseSection[];
  unplaced: UnplacedItem[];
  memberNames: Record<string, string>;
  canReview: boolean;
  currentUserId: string;
  /** Per-lab section-label overrides, keyed "<report_type>.<section_key>". */
  sectionLabels?: Record<string, string>;
  /** The lab's cases, for the computer's left column. */
  queue: CaseRow[];
  labName: string;
  /** Values this lab typed before for each template blank, e.g. { "[serosa]": ["smooth", "congested"] }. */
  blankOptions: Record<string, string[]>;
  /** For tap-to-correct: likely replacements for any tapped word. */
  correctionData: CorrectionData;
  /** Recordings on this case transcribed by the backup speech-to-text. */
  backupRecordings?: number;
  /** The latest email of this report (email_log), if it was sent. */
  lastSend?: { sent_at: string; sent_by: string | null; sent_to: string; corrected: boolean } | null;
}) {
  const router = useRouter();
  const rt = getReportType(caseInfo.report_type);
  const label = useCallback((k: SectionKey) => sectionLabels[`${rt.id}.${k}`]?.trim() || sectionLabel(rt, k), [rt, sectionLabels]);
  const total = rt.sections.length;

  const [recording, setRecording] = useState<Target | null>(null);
  const [processing, setProcessing] = useState<{ title: string; splitting: boolean } | null>(null);
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [editText, setEditText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState<Record<string, SectionKey>>({});
  const [versionsFor, setVersionsFor] = useState<CaseSection | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [approveAsk, setApproveAsk] = useState(false);
  const [correctedAsk, setCorrectedAsk] = useState(false);
  const [doneAsk, setDoneAsk] = useState(false);
  // Tap-to-correct: the word/phrase the doctor tapped or selected, and where.
  const [correcting, setCorrecting] = useState<{ sectionId: string; sectionKey: SectionKey; start: number; end: number; text: string } | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  // One-time tip the first time suggestions appear (this device).
  const [tipSeen, setTipSeen] = useState(true);
  useEffect(() => setTipSeen(localStorage.getItem("od.suggTipSeen") === "1"), []);
  const dismissTip = () => {
    localStorage.setItem("od.suggTipSeen", "1");
    setTipSeen(true);
  };
  // The sentence a suggestion is about, with the word marked.
  const highlightSentence = (text: string, word: string) => {
    const idx = word ? text.indexOf(word) : -1;
    if (idx < 0) return <>{text.slice(0, 200)}</>;
    const end = idx + word.length;
    let start = text.lastIndexOf(".", idx);
    start = start < 0 ? 0 : start + 1;
    let stop = text.indexOf(".", end);
    stop = stop < 0 ? text.length : stop + 1;
    return (
      <>
        {text.slice(start, idx).trimStart()}
        <mark className={styles.reviewMark}>{text.slice(idx, end)}</mark>
        {text.slice(end, stop)}
      </>
    );
  };
  // Guided review: open the one-at-a-time sheet; remember how many there were.
  const [reviewing, setReviewing] = useState(false);
  const reviewTotal = useRef(0);
  const startReview = () => {
    reviewTotal.current = items.filter((i) => i.kind === "suggestion").length;
    dismissTip();
    setReviewing(true);
  };
  const pendingFlash = useRef<string[] | null>(null);
  const lastChanged = useRef<SectionKey | null>(null);
  // Hold-to-talk.
  const [holding, setHolding] = useState(false);
  const [stopSignal, setStopSignal] = useState(0);

  const moveTarget = (item: UnplacedItem): SectionKey | null => moveTo[item.id] ?? item.likely_section ?? null;
  const byKey = useMemo(() => new Map(sections.map((s) => [s.section_key, s])), [sections]);
  // "← Cases" returns to the list with its filter, search and scroll.
  const listUrl = useListUrl();
  // Typing in a section that isn't saved yet: ask before leaving the page.
  useUnsavedChangesGuard(editing !== null && editText !== (byKey.get(editing)?.text ?? ""));
  const filled = sections.filter((s) => s.text.trim()).length;
  const reviewCount = sections.filter((s) => s.needs_review).length;
  const anyText = filled > 0;

  const items: ReviewItem[] = useMemo(() => {
    const out: ReviewItem[] = unplaced.map((u) => ({ kind: "unplaced" as const, id: `unplaced-${u.id}`, item: u }));
    for (const key of sectionKeys(rt)) {
      const s = byKey.get(key);
      if (!s) continue;
      if (s.needs_review) out.push({ kind: "issue", id: `issue-${s.id}`, section: s });
      for (const g of [...s.suggestions].sort((a, b) => a.start - b.start)) {
        out.push({ kind: "suggestion", id: g.id, section: s, suggestion: g });
      }
    }
    return out;
  }, [unplaced, byKey, rt]);
  const suggestionCount = items.filter((i) => i.kind === "suggestion").length;
  const criticalCount = items.filter((i) => i.kind === "suggestion" && isCriticalSuggestion(i.suggestion)).length;
  const safe = items.filter((i): i is Extract<ReviewItem, { kind: "suggestion" }> => i.kind === "suggestion" && isSafe(i.suggestion, i.section));
  const current = items.find((i) => i.id === currentId) ?? null;
  // Guided review: suggestions one at a time, critical words first.
  const reviewList = useMemo(
    () =>
      items
        .filter((i): i is Extract<ReviewItem, { kind: "suggestion" }> => i.kind === "suggestion")
        .sort((a, b) => Number(isCriticalSuggestion(b.suggestion)) - Number(isCriticalSuggestion(a.suggestion))),
    [items]
  );
  const sheetOpen = !!(recording || processing || versionsFor || helpOpen || approveAsk || correctedAsk || doneAsk || reviewing || correcting);

  const fail = (err: unknown) =>
    setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection and try again.");

  // After a dictation, light up the sections that got text once the page has the new text.
  useEffect(() => {
    const keys = pendingFlash.current;
    if (!keys) return;
    pendingFlash.current = null;
    setFlash(new Set(keys));
    const first = sections.find((s) => keys.includes(s.section_key));
    if (first) document.getElementById(`section-${first.section_key}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = window.setTimeout(() => setFlash(new Set()), 2600);
    return () => window.clearTimeout(t);
  }, [sections]);

  const goTo = useCallback((item: ReviewItem | null) => {
    setCurrentId(item?.id ?? null);
    if (!item) return;
    const el =
      item.kind === "suggestion"
        ? document.getElementById(`mark-${item.id}`)
        : item.kind === "issue"
          ? document.getElementById(`section-${item.section.section_key}`)
          : document.getElementById(item.id);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  /* ---------- Dictation ---------- */

  const onRecorded = async (audio: Blob, mode: Mode) => {
    const target = recording!;
    setRecording(null);
    setHolding(false);
    setProcessing({ title: target.kind === "case" ? "Dictate case" : label(target.key), splitting: target.kind === "case" });
    setError(null);
    setNotice(null);
    try {
      const res = await sendAudio<{
        sections: { section_key: SectionKey; suggestions?: unknown[] }[];
        unassigned: Unassigned[];
        biopsy_heard: string | null;
        biopsy_matches_case: boolean | null;
        stt_backup?: boolean;
        patient_removed?: boolean;
      }>("/api/dictate", { case_id: caseInfo.id, mode, section_key: target.kind === "section" ? target.key : null }, audio);
      const parts = [
        res.sections.length ? `Updated ${res.sections.map((s) => label(s.section_key)).join(", ")}.` : "No report text was heard.",
      ];
      if (res.patient_removed) parts.push("Patient details removed (they come from HODO).");
      const toCheck = res.sections.reduce((n, s) => n + (s.suggestions?.length ?? 0), 0);
      if (toCheck) parts.push(`${toCheck} suggestion${toCheck === 1 ? "" : "s"} to check (underlined).`);
      if (res.unassigned.length) parts.push(`${res.unassigned.length} not placed — see above.`);
      if (res.biopsy_matches_case === false) {
        parts.push(`You said biopsy ${res.biopsy_heard}, but this case is ${caseInfo.biopsy_no ?? "not numbered yet"}. Check you're on the right case.`);
      }
      if (res.stt_backup) parts.push("(Transcribed by the backup speech-to-text.)");
      setNotice(parts.join(" "));
      pendingFlash.current = res.sections.map((s) => s.section_key);
      if (res.sections[0]) lastChanged.current = res.sections[0].section_key;
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setProcessing(null);
    }
  };

  const holdKey = useHoldToTalk(
    !sheetOpen || holding,
    () => {
      setError(null);
      setHolding(true);
      setRecording({ kind: "case" });
    },
    () => setStopSignal((n) => n + 1)
  );

  /* ---------- Section edits, undo, review ---------- */

  const startEdit = (s: CaseSection) => {
    setEditing(s.section_key);
    setEditText(s.text);
    setCurrentId(null);
  };

  // Tap-to-correct: open the little box for a word/phrase (never while the
  // report is sent, or while the section is open in the full editor).
  const openCorrect = (s: CaseSection, start: number, end: number, word: string) => {
    if (caseInfo.status === "sent" || editing === s.section_key) return;
    setCurrentId(null);
    setCorrecting({ sectionId: s.id, sectionKey: s.section_key, start, end, text: word });
  };

  // Save a correction: replace the tapped span, record it as learning, and
  // re-run the code checks (the API does both).
  const saveCorrection = async (replacement: string) => {
    const c = correcting;
    if (!c) return;
    const s = byKey.get(c.sectionKey);
    const to = replacement.trim();
    if (!s || !to || to === c.text || s.text.slice(c.start, c.end) !== c.text) {
      setCorrecting(null);
      return;
    }
    const newText = s.text.slice(0, c.start) + to + s.text.slice(c.end);
    setBusy(`correct-${c.sectionId}`);
    setError(null);
    try {
      await sendJson(`/api/sections/${c.sectionId}`, "PATCH", { text: newText, correction: { from: c.text, to } });
      setCorrecting(null);
      lastChanged.current = c.sectionKey;
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  // One-tap "Fill normal smear": fill every section with the standard normal
  // wording. Never overwrites dictated text without asking, and can be undone.
  const NORMAL_FILLED_NOTICE = "Normal wording filled.";
  const [normalUndo, setNormalUndo] = useState<{ id: string; text: string }[] | null>(null);
  const fillNormalSmear = async () => {
    if (!rt.normalFill) return;
    const targets = Object.entries(rt.normalFill)
      .map(([k, text]) => ({ s: byKey.get(k as SectionKey), text }))
      .filter((x): x is { s: CaseSection; text: string } => !!x.s);
    if (targets.some(({ s }) => (s.text ?? "").trim()) && !window.confirm("Replace what's already there with the normal report?")) return;
    setBusy("normal");
    setError(null);
    try {
      const undo = targets.map(({ s }) => ({ id: s.id, text: s.text ?? "" }));
      for (const { s, text } of targets) await sendJson(`/api/sections/${s.id}`, "PATCH", { text });
      setNormalUndo(undo);
      setNotice(NORMAL_FILLED_NOTICE);
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };
  const undoNormalSmear = async () => {
    if (!normalUndo) return;
    setBusy("normal");
    setError(null);
    try {
      for (const { id, text } of normalUndo) await sendJson(`/api/sections/${id}`, "PATCH", { text });
      setNormalUndo(null);
      setNotice("Normal wording undone.");
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  // The optional Note: a one-tap "Clinical correlation is advised." toggle.
  const NOTE_TEXT = "Clinical correlation is advised.";
  const noteSection = byKey.get("note" as SectionKey);
  const noteOn = !!(noteSection?.text ?? "").trim();
  const toggleNote = async () => {
    if (!noteSection) return;
    setBusy("note");
    setError(null);
    try {
      await sendJson(`/api/sections/${noteSection.id}`, "PATCH", { text: noteOn ? "" : NOTE_TEXT });
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async (s: CaseSection) => {
    setBusy(`edit-${s.id}`);
    setError(null);
    try {
      await sendJson(`/api/sections/${s.id}`, "PATCH", { text: editText });
      setEditing(null);
      lastChanged.current = s.section_key;
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  // One-tap undo of an applied lab preference: put the original wording back
  // (the note then disappears, because the preferred wording is gone).
  const undoPref = async (s: CaseSection, change: { from: string; to: string }) => {
    const at = s.text.toLowerCase().indexOf(change.to.toLowerCase());
    if (at < 0) return;
    const reverted = s.text.slice(0, at) + change.from + s.text.slice(at + change.to.length);
    setBusy(`pref-${s.id}`);
    setError(null);
    try {
      await sendJson(`/api/sections/${s.id}`, "PATCH", { text: reverted });
      lastChanged.current = s.section_key;
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const undo = async (s: CaseSection) => {
    setBusy(`undo-${s.id}`);
    setError(null);
    try {
      await sendJson(`/api/sections/${s.id}/undo`, "POST", {});
      setEditing(null);
      setNotice(`Undone in ${label(s.section_key)}. (It's kept in Earlier versions.)`);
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
      lastChanged.current = s.kind === "placement" && action === "accept" ? (s.target_section ?? section.section_key) : section.section_key;
      // Nothing is selected after an accept: pressing Tab again must not accept
      // the next suggestion by accident (J moves to the next one).
      setCurrentId(null);
      if (action === "accept" && s.kind === "placement") setNotice(`Moved to ${label(s.target_section ?? "")}.`);
      if (res.glossary_added) setNotice(`"${res.glossary_added}" was added to the lab's glossary.`);
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const acceptAllSafe = async () => {
    setBusy("accept-all");
    setError(null);
    let done = 0;
    try {
      for (const it of safe) {
        await sendJson(`/api/sections/${it.section.id}/suggestions`, "POST", { suggestion_id: it.id, action: "accept" });
        done++;
      }
      setNotice(`Accepted ${done} suggestion${done === 1 ? "" : "s"}.`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
      router.refresh();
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
      pendingFlash.current = [key];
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
    !(caseInfo.biopsy_no ?? "").trim()
      ? "Add the biopsy number first."
      : filled < total
      ? `${total - filled} section${total - filled === 1 ? "" : "s"} still empty.`
      : reviewCount > 0
        ? `${reviewCount} section${reviewCount === 1 ? " needs" : "s need"} review.`
        : unplaced.length > 0
          ? "Clear the Not placed box first."
          : !canReview
            ? "Only a doctor can approve."
            : null;

  const setTestCase = async (on: boolean) => {
    setBusy("test");
    setError(null);
    try {
      await sendJson(`/api/cases/${caseInfo.id}/test`, "POST", { is_test: on });
      setNotice(on ? "Marked as a test case. Approving it won't teach the AI anything." : "Marked as a real case.");
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const archiveCase = async (on: boolean) => {
    if (on && !window.confirm("Archive this case? It will be hidden from the list and can't be sent. You can unarchive it from Show archived.")) return;
    setBusy("archive");
    setError(null);
    try {
      await sendJson(`/api/cases/${caseInfo.id}/archive`, "POST", { archived: on });
      setNotice(on ? "Case archived. Find it under Show archived on the Cases list." : "Case unarchived.");
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const isSent = caseInfo.status === "sent";
  const isDone = !!caseInfo.approved_at || isSent;
  const needsCorrection = isSent && caseInfo.edited_after_sending;
  /** The last send failed: its message, shown with a Retry button. */
  const [sendFailed, setSendFailed] = useState<string | null>(null);

  /** Approve and email (the server checks everything again). */
  const doSend = async (confirmCorrected: boolean) => {
    setBusy("send");
    setError(null);
    setSendFailed(null);
    try {
      const res = await sendJson<{ sent_to: string; is_test: boolean; corrected: boolean; already_sent: boolean }>(
        `/api/cases/${caseInfo.id}/send`,
        "POST",
        { confirm_corrected: confirmCorrected }
      );
      setNotice(
        res.already_sent
          ? "This report had already been sent; nothing was sent again."
          : [
              `${res.corrected ? "Corrected report sent" : "Approved and sent"} to ${res.sent_to}.`,
              res.is_test
                ? "Test case: nothing was saved for the lab to learn from."
                : "A copy without the biopsy number is saved as a style example for this lab.",
            ].join(" ")
      );
      router.refresh();
    } catch (err) {
      setSendFailed(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(null);
    }
  };

  /** After the readiness checks and pending suggestions: send, or ask first for a corrected report. */
  const sendOrAsk = () => (needsCorrection ? setCorrectedAsk(true) : doSend(false));

  const approve = async () => {
    if (approveBlocked || busy || (isSent && !needsCorrection)) return;
    // Never send with suggestions silently pending.
    if (suggestionCount > 0) return setApproveAsk(true);
    await sendOrAsk();
  };

  /** Mark done without emailing (the doctor copied it into the lab's own software). */
  const markDone = async () => {
    setBusy("done");
    setError(null);
    try {
      const res = await sendJson<{ already_done: boolean; is_test: boolean }>(`/api/cases/${caseInfo.id}/done`, "POST", {});
      setDoneAsk(false);
      setNotice(
        res.already_done
          ? "This report was already marked as done."
          : res.is_test
            ? "Marked as done. Test case: nothing was saved for the lab to learn from."
            : "Marked as done. A copy without the biopsy number is saved as a style example, and your edits help the AI learn."
      );
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy((b) => (b === "done" ? null : b));
    }
  };

  // Add or correct the biopsy number (back-to-back cases can start without one).
  const [numberInput, setNumberInput] = useState("");
  const [savingNumber, setSavingNumber] = useState(false);
  const saveNumber = async () => {
    const n = numberInput.trim();
    if (!n) return;
    setSavingNumber(true);
    setError(null);
    try {
      await sendJson(`/api/cases/${caseInfo.id}/number`, "POST", { biopsy_no: n });
      setNotice("Biopsy number added.");
      setNumberInput("");
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setSavingNumber(false);
    }
  };

  // Confirm an auto-assigned number without changing it (clears the "check" mark).
  const [confirmingNumber, setConfirmingNumber] = useState(false);
  const [showNumberEdit, setShowNumberEdit] = useState(false);
  const confirmAutoNumber = async () => {
    setConfirmingNumber(true);
    setError(null);
    try {
      await sendJson(`/api/cases/${caseInfo.id}/confirm-number`, "POST", {});
      setNotice("Number confirmed.");
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setConfirmingNumber(false);
    }
  };

  const keepAllAndApprove = async () => {
    setBusy("keep-all");
    setError(null);
    try {
      const res = await sendJson<{ critical: number }>(`/api/cases/${caseInfo.id}/keep-all`, "POST", {});
      setApproveAsk(false);
      setBusy(null);
      // Critical-word suggestions are never waved through: they stay and must be checked one at a time.
      if (res.critical > 0) {
        setNotice(
          `${res.critical} suggestion${res.critical === 1 ? " is" : "s are"} about an important word (like carcinoma or a margin). Please check ${res.critical === 1 ? "it" : "each one"} before approving.`
        );
        router.refresh();
        setTimeout(startReview, 150);
        return;
      }
      await sendOrAsk();
    } catch (err) {
      fail(err);
    } finally {
      setBusy((b) => (b === "keep-all" ? null : b));
    }
  };

  /* ---------- Copy report ---------- */

  const [copied, setCopied] = useState(false);
  const copyReportText = async () => {
    if (!(caseInfo.biopsy_no ?? "").trim()) {
      return setNotice(`Add the ${(rt.numberLabel ?? "biopsy number").toLowerCase()} before copying the report.`);
    }
    const parts = reportSections(rt, Object.fromEntries(sections.map((x) => [x.section_key, x.text])), sectionLabels);
    if (!parts.length) return setNotice("There's no report text to copy yet.");
    const twoColumn = rt.reportLayout === "two_column";
    try {
      const how = await copyReport(
        twoColumn ? reportSectionsHtmlTwoColumn(parts) : reportSectionsHtml(parts),
        reportSectionsText(parts, twoColumn ? "two_column" : "stacked")
      );
      setCopied(true);
      setNotice(how === "rich" ? "Copied. Paste it wherever you need the report." : "Copied as plain text (this browser can't copy formatting).");
      window.setTimeout(() => setCopied(false), 2500);
      // Gently nudge the doctor to mark it done, if it's ready and not already done.
      if (!isDone && !approveBlocked && canReview) window.setTimeout(() => setDoneAsk(true), 400);
    } catch {
      setError("Couldn't copy. Allow clipboard access for this site, or select the text and copy it.");
    }
  };

  /* ---------- Keyboard shortcuts ---------- */

  const handlers = useRef({ goTo, respond, undo, approve, items, current, byKey, editing, editText, openCorrect });
  handlers.current = { goTo, respond, undo, approve, items, current, byKey, editing, editText, openCorrect };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheetOpen) return; // sheets handle their own keys (Esc closes them)
      const h = handlers.current;
      const mod = e.ctrlKey || e.metaKey;

      if (isTyping(e.target)) {
        // In a section's text box: Ctrl+Z with no unsaved typing undoes that section; Ctrl+Enter saves.
        const editingSection = h.editing ? h.byKey.get(h.editing) : null;
        if (editingSection && mod && e.key.toLowerCase() === "z" && !e.shiftKey && h.editText === editingSection.text) {
          e.preventDefault();
          void h.undo(editingSection);
        }
        return;
      }

      if (mod && e.key === "Enter") {
        e.preventDefault();
        h.approve();
      } else if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const key = (h.current && "section" in h.current ? h.current.section.section_key : null) ?? lastChanged.current;
        const s = key ? h.byKey.get(key) : null;
        if (s) {
          e.preventDefault();
          void h.undo(s);
        }
      } else if (mod || e.altKey) {
        return;
      } else if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
      } else if (e.key === "/") {
        const search = document.getElementById(QUEUE_SEARCH_ID);
        if (search && search.offsetParent) {
          e.preventDefault();
          search.focus();
        }
      } else if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const idx = h.items.findIndex((i) => i.id === h.current?.id);
        const next = e.key === "j" ? h.items[idx + 1] ?? h.items[0] : h.items[idx - 1] ?? h.items[h.items.length - 1];
        h.goTo(next ?? null);
      } else if (e.key === "Tab" && h.current?.kind === "suggestion" && !e.shiftKey) {
        // Tab accepts only while a suggestion is selected (J/K or a tap); otherwise Tab moves focus as usual.
        e.preventDefault();
        if (h.current.suggestion.kind === "template_blank") document.getElementById(`blank-input-${h.current.id}`)?.focus();
        else void h.respond(h.current.section, h.current.suggestion, "accept");
      } else if (e.key === "Escape" && h.current?.kind === "suggestion") {
        e.preventDefault();
        void h.respond(h.current.section, h.current.suggestion, "reject");
      } else if (e.key === "e" || e.key === "E") {
        // Select a word or phrase in a section, press E to correct it.
        const sel = window.getSelection();
        const selText = sel?.toString().trim();
        if (!selText || selText.length > 200) return;
        const node = sel!.anchorNode;
        const el = (node?.nodeType === 1 ? (node as Element) : node?.parentElement)?.closest('[id^="section-"]');
        const key = el?.id.replace(/^section-/, "");
        const s = key ? h.byKey.get(key) : null;
        if (!s) return;
        const at = s.text.indexOf(selText);
        if (at < 0 || s.text.indexOf(selText, at + 1) >= 0) return; // not found, or not unique
        e.preventDefault();
        h.openCorrect(s, at, at + selText.length, selText);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheetOpen]);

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

  const suggestionCard = (it: Extract<ReviewItem, { kind: "suggestion" }>) => (
    <SuggestionCard
      key={it.id}
      suggestion={it.suggestion}
      reportType={rt}
      busy={busy === it.id}
      options={blankOptions[it.suggestion.current_text] ?? []}
      onRespond={(s, action, text) => respond(it.section, s, action, text)}
    />
  );

  return (
    <>
      <div className={styles.workspace}>
        <aside className={styles.queueCol}>
          <CaseQueue cases={queue} currentId={caseInfo.id} labName={labName} />
        </aside>

        <main className={`${styles.page} ${styles.pageWithSticky} ${styles.reportCol}`}>
          <div className={styles.navBar}>
            {/* On phones "← Cases" is in the top bar; here on computers. */}
            <Link href={listUrl} className={`${styles.backLink} ${styles.desktopOnly}`}>
              <ChevronLeft />
              Cases
            </Link>
            <span className={styles.phoneOnly} />
            <h1 className={styles.navTitle}>
              {caseInfo.biopsy_no ?? "No number"}
              {caseInfo.is_test && <span className={styles.testBadge}>Test</span>}
            </h1>
            <span style={{ justifySelf: "end" }}>
              <button
                type="button"
                className={`${styles.textButton} ${styles.desktopOnly}`}
                onClick={() => setHelpOpen(true)}
                aria-label="Keyboard shortcuts"
              >
                ?
              </button>
            </span>
          </div>

          <div className={styles.progressWrap}>
            <div className={styles.progressText}>
              <span id="progress-label">
                {filled} of {total} complete
              </span>
              <span className={STATUS_CLASS[caseInfo.status] ?? ""}>{STATUS_LABELS[caseInfo.status] ?? caseInfo.status}</span>
            </div>
            <div className={styles.progressTrack} role="progressbar" aria-labelledby="progress-label" aria-valuemin={0} aria-valuemax={total} aria-valuenow={filled}>
              <div className={styles.progressFill} style={{ width: `${(filled / total) * 100}%` }} />
            </div>
          </div>

          {suggestionCount > 0 && (
            <div className={styles.reviewBanner}>
              <div className={styles.reviewBannerText}>
                <strong>
                  {suggestionCount} suggestion{suggestionCount === 1 ? "" : "s"} to review
                </strong>
                {criticalCount > 0 && (
                  <span className={styles.amber} style={{ display: "block", fontSize: 13 }}>
                    {criticalCount} {criticalCount === 1 ? "is" : "are"} about an important word — please check {criticalCount === 1 ? "it" : "each"} individually.
                  </span>
                )}
              </div>
              <div className={styles.reviewBannerActions}>
                <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={startReview}>
                  Start review
                </button>
                {safe.length > 0 && (
                  <button type="button" className={styles.textButton} disabled={!!busy} onClick={acceptAllSafe} title="Accepts only confident word fixes in sections that no check has flagged">
                    {busy === "accept-all" ? "Accepting…" : `Accept all safe (${safe.length})`}
                  </button>
                )}
              </div>
              {!tipSeen && (
                <p className={styles.suggestTip} role="note">
                  Tap <strong>Accept</strong> to fix a word in one tap. OpenDesk learns from every choice.
                  <button type="button" className={styles.textButton} style={{ marginLeft: 8 }} onClick={dismissTip}>
                    Got it
                  </button>
                </p>
              )}
            </div>
          )}

          {lastSend && (
            <p className={styles.muted} style={{ fontSize: 14, margin: "8px 0 0" }}>
              {lastSend.corrected ? "Corrected report sent" : "Sent"} {new Date(lastSend.sent_at).toLocaleString()}
              {lastSend.sent_by ? ` by ${memberNames[lastSend.sent_by] ?? "a lab member"}` : ""} to {lastSend.sent_to}.
            </p>
          )}

          {canReview && (
            <div className={styles.switchRow} style={{ marginTop: 12 }}>
              <span id="test-case-label">
                Test case
                <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
                  Never used as a style example or for the lab's usual edits.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                className={styles.toggle}
                aria-checked={!!caseInfo.is_test}
                aria-labelledby="test-case-label"
                disabled={busy === "test"}
                onClick={() => setTestCase(!caseInfo.is_test)}
              />
            </div>
          )}

          {canReview && (
            <div className={styles.switchRow}>
              <span id="archive-label">
                {caseInfo.archived ? "Archived" : "Archive case"}
                <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }}>
                  Hidden from the list, left out of stats and learning, and can&apos;t be sent.
                </span>
              </span>
              <button
                type="button"
                className={styles.textButton}
                aria-labelledby="archive-label"
                disabled={busy === "archive"}
                onClick={() => archiveCase(!caseInfo.archived)}
              >
                {caseInfo.archived ? "Unarchive" : "Archive"}
              </button>
            </div>
          )}

          {backupRecordings > 0 && (
            <p className={styles.muted} style={{ fontSize: 13, margin: "8px 0 0" }}>
              {backupRecordings === 1 ? "1 recording" : `${backupRecordings} recordings`} on this case used the backup speech-to-text
              (the main one was unavailable). Check the wording a little more carefully.
            </p>
          )}

          {caseInfo.edited_after_sending && (
            <p className={`${styles.notice} ${styles.noticeAmber}`}>Edited after sending. The emailed report no longer matches this case.</p>
          )}

          <button type="button" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 16 }} onClick={() => {
              unlockAudio();
              setRecording({ kind: "case" });
            }}>
            <MicIcon />
            Dictate
          </button>
          <p className={styles.hint} style={{ textAlign: "center" }}>
            Say the section names, e.g. “Microscopy … Diagnosis …”
            <span className={styles.desktopOnly}> · or hold the {keyLabel(holdKey)} to talk</span>
          </p>

          <div aria-live="polite">
            {notice && (
              <p className={styles.notice} style={normalUndo && notice === NORMAL_FILLED_NOTICE ? { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 } : undefined}>
                <span>{notice}</span>
                {normalUndo && notice === NORMAL_FILLED_NOTICE && (
                  <button type="button" className={styles.textButton} disabled={busy === "normal"} onClick={undoNormalSmear}>
                    Undo
                  </button>
                )}
              </p>
            )}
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
                  <div key={item.id} id={`unplaced-${item.id}`} className={`${styles.section} ${currentId === `unplaced-${item.id}` ? styles.currentMark : ""}`}>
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
                        onChange={(e) => setMoveTo((m) => ({ ...m, [item.id]: e.target.value }))}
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
                      <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={!moveTarget(item) || !!processing} onClick={() => moveItem(item)}>
                        Move
                      </button>
                      {canReview && (
                        <button type="button" className={`${styles.textButton} ${styles.destructive}`} disabled={busy === `dismiss-${item.id}`} onClick={() => dismissItem(item)}>
                          Dismiss
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className={styles.reportPaper}>
            <header className={styles.reportHeader}>
              <div className={styles.versionMeta}>{labName}</div>
              <div style={{ fontSize: 13, fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", marginTop: 4 }}>
                {rt.name} report
              </div>
              <div className={styles.muted} style={{ marginTop: 6 }}>{rt.numberLabel ?? "Biopsy number"}</div>
              {caseInfo.biopsy_no ? (
                <>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{caseInfo.biopsy_no}</div>
                  {caseInfo.auto_numbered && !isDone && (
                    <div className={`${styles.notice} ${styles.noticeAmber}`} style={{ marginTop: 6, textAlign: "left" }}>
                      <p style={{ margin: "0 0 2px", fontWeight: 600 }}>Auto-numbered – check this number.</p>
                      <p style={{ margin: "0 0 8px", fontSize: 13 }}>
                        This number was assigned in order while you dictated. Check it against your slide, then confirm — or change it if it&apos;s wrong. Approving or marking it done also confirms it.
                      </p>
                      {canReview && !showNumberEdit && (
                        <div style={{ display: "flex", gap: 8 }}>
                          <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={confirmingNumber} onClick={confirmAutoNumber}>
                            {confirmingNumber ? "Confirming…" : `Confirm ${caseInfo.biopsy_no}`}
                          </button>
                          <button
                            type="button"
                            className={`${styles.button} ${styles.buttonSmall} ${styles.buttonQuiet}`}
                            onClick={() => { setNumberInput(caseInfo.biopsy_no ?? ""); setShowNumberEdit(true); }}
                          >
                            Change number
                          </button>
                        </div>
                      )}
                      {canReview && showNumberEdit && (
                        <div style={{ display: "flex", gap: 8 }}>
                          <input
                            className={styles.biopsyInput}
                            style={{ margin: 0 }}
                            value={numberInput}
                            onChange={(e) => setNumberInput(e.target.value.toUpperCase())}
                            placeholder={rt.numberHint ? `Type it (${rt.numberHint})` : "Type it"}
                            autoCapitalize="characters"
                            autoCorrect="off"
                            spellCheck={false}
                            aria-label={rt.numberLabel ?? "Biopsy number"}
                          />
                          <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={savingNumber || !numberInput.trim()} onClick={saveNumber}>
                            {savingNumber ? "Saving…" : "Save"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className={`${styles.notice} ${styles.noticeAmber}`} style={{ marginTop: 4, textAlign: "left" }}>
                  <p style={{ margin: "0 0 2px", fontWeight: 600 }}>
                    {caseInfo.heard_biopsy_no
                      ? `Heard ${caseInfo.heard_biopsy_no} – already used by another case.`
                      : "Number missing – add it before review."}
                  </p>
                  <p style={{ margin: "0 0 8px", fontSize: 13 }}>This case can&apos;t be approved or sent until it has a {(rt.numberLabel ?? "biopsy number").toLowerCase()}.</p>
                  {canReview && (
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        className={styles.biopsyInput}
                        style={{ margin: 0 }}
                        value={numberInput}
                        onChange={(e) => setNumberInput(e.target.value.toUpperCase())}
                        placeholder={rt.numberHint ? `Type it (${rt.numberHint})` : "Type it"}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-label={rt.numberLabel ?? "Biopsy number"}
                      />
                      <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={savingNumber || !numberInput.trim()} onClick={saveNumber}>
                        {savingNumber ? "Saving…" : "Save"}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {caseInfo.specimen_label && <div className={styles.muted}>{caseInfo.specimen_label}</div>}
            </header>

            {rt.normalFill && !isSent && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 12px" }}>
                <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={busy === "normal"} onClick={fillNormalSmear}>
                  Fill normal smear
                </button>
                {noteSection && (
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonSmall} ${styles.buttonQuiet}`}
                    disabled={busy === "note"}
                    onClick={toggleNote}
                  >
                    {noteOn ? "Remove note" : "Add note: Clinical correlation is advised."}
                  </button>
                )}
                <p className={styles.hint} style={{ flexBasis: "100%", margin: "2px 4px 0" }}>
                  Fill normal smear fills {rt.sections.filter((x) => rt.normalFill?.[x.key]).map((x) => label(x.key)).join(", ")} with your lab&apos;s normal wording.
                </p>
              </div>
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
                        <div
                          key={key}
                          id={`section-${key}`}
                          className={`${styles.section} ${flash.has(key) ? styles.flashSection : ""} ${currentId === `issue-${s.id}` ? styles.currentMark : ""}`}
                        >
                          <div className={styles.sectionHead}>
                            <span className={styles.sectionLabel}>{label(key)}</span>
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
                                style={{ fontSize: 15 }}
                                disabled={busy === `undo-${s.id}`}
                                onClick={() => undo(s)}
                                aria-label={`Undo the last change in ${label(key)}`}
                              >
                                Undo
                              </button>
                              <button
                                type="button"
                                className={styles.textButton}
                                style={{ fontSize: 15 }}
                                onClick={() => setVersionsFor(s)}
                                aria-label={`Earlier versions of ${label(key)}`}
                              >
                                Versions
                              </button>
                              <button type="button" className={styles.textButton} onClick={() => {
                                unlockAudio();
                                setRecording({ kind: "section", key });
                              }} aria-label={`Dictate ${label(key)}`}>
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
                                <button type="button" className={styles.checkedButton} disabled={busy === `review-${s.id}`} onClick={() => markChecked(s)}>
                                  I&apos;ve checked this
                                </button>
                              ) : (
                                <p style={{ margin: "6px 0 0" }}>A doctor needs to check this.</p>
                              )}
                            </div>
                          )}

                          {!isSent &&
                            !isEditing &&
                            s.auto_changes
                              .filter((c) => (c.type === "lab_preference" || c.type === "standard_wording") && s.text.toLowerCase().includes(c.to.toLowerCase()))
                              .map((c, n) => (
                                <div key={`pref-${n}`} className={styles.prefApplied} role="note">
                                  <span>
                                    {c.type === "standard_wording" ? "Standard wording applied" : "Lab preference applied"}: “{c.from}” → “{c.to}”.
                                  </span>
                                  <button
                                    type="button"
                                    className={styles.textButton}
                                    style={{ fontSize: 14, minHeight: 32 }}
                                    disabled={busy === `pref-${s.id}`}
                                    onClick={() => undoPref(s, c)}
                                  >
                                    Undo
                                  </button>
                                </div>
                              ))}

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
                                onKeyDown={(e) => {
                                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    if (editText !== s.text) void saveEdit(s);
                                  }
                                }}
                                autoFocus
                              />
                              <div className={styles.editActions}>
                                <button type="button" className={styles.textButton} onClick={() => setEditing(null)}>
                                  Cancel
                                </button>
                                <button type="button" className={`${styles.button} ${styles.buttonSmall}`} disabled={busy === `edit-${s.id}` || editText === s.text} onClick={() => saveEdit(s)}>
                                  {busy === `edit-${s.id}` ? "Saving…" : "Save"}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <SectionText
                              section={s}
                              reportType={rt}
                              currentId={currentId}
                              onSelect={(id) => setCurrentId(currentId === id ? null : id)}
                              onEdit={() => startEdit(s)}
                              onCorrect={(start, end, word) => openCorrect(s, start, end, word)}
                              renderCard={(g) => suggestionCard({ kind: "suggestion", id: g.id, section: s, suggestion: g })}
                              onDismissStale={(g) => respond(s, g, "reject")}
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
          </div>
        </main>

        <aside className={styles.reviewCol} aria-label="Suggestions and issues">
          <div className={styles.topBar}>
            <span className={styles.labName}>Review</span>
            <button type="button" className={styles.textButton} onClick={() => setHelpOpen(true)}>
              Shortcuts <kbd className={styles.kbd}>?</kbd>
            </button>
          </div>
          <h2 className={styles.largeTitle} style={{ fontSize: 28 }}>
            {items.length ? `${items.length} to check` : "All clear"}
          </h2>
          <p className={styles.hint} style={{ margin: "0 4px 12px" }}>
            <kbd className={styles.kbd}>J</kbd> / <kbd className={styles.kbd}>K</kbd> next / previous ·{" "}
            <kbd className={styles.kbd}>Tab</kbd> accept · <kbd className={styles.kbd}>Esc</kbd> keep as said
          </p>
          {items.length === 0 && <p className={styles.empty}>No suggestions, issues or Not placed text.</p>}
          {items.map((it) => {
            const isCurrent = it.id === currentId;
            const title =
              it.kind === "unplaced"
                ? `Not placed: “${it.item.text.slice(0, 60)}${it.item.text.length > 60 ? "…" : ""}”`
                : it.kind === "issue"
                  ? `${label(it.section.section_key)} needs review`
                  : it.suggestion.kind === "placement"
                    ? `Move to ${label(it.suggestion.target_section ?? "")}? “${it.suggestion.current_text.slice(0, 40)}${it.suggestion.current_text.length > 40 ? "…" : ""}”`
                    : it.suggestion.kind === "template_blank"
                      ? `${label(it.section.section_key)}: fill in ${it.suggestion.current_text}`
                      : `“${it.suggestion.current_text}” → “${it.suggestion.suggested_text}”?`;
            return (
              <div key={it.id}>
                <button
                  type="button"
                  className={`${styles.reviewItem} ${isCurrent ? styles.reviewItemCurrent : ""}`}
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={() => goTo(it)}
                >
                  {title}
                  {it.kind === "suggestion" && <div className={styles.versionMeta}>{label(it.section.section_key)}</div>}
                </button>
                {isCurrent && it.kind === "suggestion" && <div style={{ margin: "4px 0 8px" }}>{suggestionCard(it)}</div>}
                {isCurrent && it.kind === "issue" && (
                  <div className={styles.issues} style={{ margin: "4px 0 8px" }}>
                    <ul style={{ marginTop: 0 }}>
                      {it.section.issues.map((i, n) => (
                        <li key={n}>{i.message}</li>
                      ))}
                    </ul>
                    {canReview && (
                      <button type="button" className={styles.checkedButton} onClick={() => markChecked(it.section)}>
                        I&apos;ve checked this
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </aside>
      </div>

      <div className={styles.stickyBottom}>
        <div className={styles.stickyInner}>
          {sendFailed && (
            <div className={`${styles.notice} ${styles.noticeAmber}`} role="alert" style={{ marginBottom: 8 }}>
              {sendFailed}{" "}
              <button
                type="button"
                className={`${styles.textButton} ${styles.textButtonStrong}`}
                disabled={busy === "send"}
                onClick={() => doSend(needsCorrection)}
              >
                Retry
              </button>
            </div>
          )}
          <button
            type="button"
            className={`${styles.button} ${styles.buttonBlock}`}
            disabled={!!approveBlocked || !!busy || (isSent && !needsCorrection)}
            aria-describedby="approve-reason"
            onClick={approve}
          >
            {busy === "send" ? "Sending…" : needsCorrection ? "Send corrected report" : isSent ? "Sent" : "Approve and email"}
          </button>
          <p id="approve-reason" className={styles.stickyReason}>
            {approveBlocked ??
              (suggestionCount > 0
                ? `${suggestionCount} suggestion${suggestionCount === 1 ? "" : "s"} not reviewed.`
                : needsCorrection
                  ? "Edited after sending. Send the corrected report to the lab."
                  : isSent
                    ? `Sent${lastSend ? ` ${new Date(lastSend.sent_at).toLocaleString()}` : ""}.`
                    : "Emails the report to the lab's report email.")}
          </p>
          <button
            type="button"
            className={`${styles.textButton} ${styles.buttonBlock}`}
            style={{ width: "100%" }}
            onClick={copyReportText}
            disabled={!(caseInfo.biopsy_no ?? "").trim()}
            title={!(caseInfo.biopsy_no ?? "").trim() ? `Add the ${(rt.numberLabel ?? "biopsy number").toLowerCase()} first.` : undefined}
          >
            {copied ? "Copied ✓" : "Copy report"}
          </button>
          <button
            type="button"
            className={`${styles.textButton} ${styles.textButtonStrong} ${styles.buttonBlock}`}
            style={{ width: "100%", border: "1px solid var(--border, #d7dbe0)", borderRadius: 10, marginTop: 6 }}
            disabled={isDone || !!approveBlocked || !!busy}
            onClick={() => setDoneAsk(true)}
          >
            {busy === "done" ? "Marking…" : isDone ? "Done ✓" : "Done — copied to lab software"}
          </button>
        </div>
      </div>

      {correcting && (
        <CorrectionBox
          word={correcting.text}
          alternatives={wordAlternatives(correcting.text, correctionData)}
          busy={busy === `correct-${correcting.sectionId}`}
          onSave={saveCorrection}
          onClose={() => setCorrecting(null)}
        />
      )}

      {reviewing && (
        <div className={styles.reviewBackdrop} role="dialog" aria-modal="true" aria-label="Review suggestions">
          <div className={styles.reviewSheet}>
            {reviewList[0] ? (
              <>
                <div className={styles.reviewHead}>
                  <span>
                    {Math.max(1, reviewTotal.current - reviewList.length + 1)} of {Math.max(reviewTotal.current, reviewList.length)}
                    {isCriticalSuggestion(reviewList[0].suggestion) ? " · important word" : ""}
                  </span>
                  <button type="button" className={styles.textButton} onClick={() => setReviewing(false)}>
                    Close
                  </button>
                </div>
                <div className={styles.sectionLabel}>{label(reviewList[0].section.section_key)}</div>
                <p className={styles.reviewSentence}>
                  {highlightSentence(byKey.get(reviewList[0].section.section_key)?.text ?? "", reviewList[0].suggestion.current_text)}
                </p>
                <SuggestionCard
                  key={reviewList[0].suggestion.id}
                  suggestion={reviewList[0].suggestion}
                  reportType={rt}
                  busy={busy === reviewList[0].suggestion.id}
                  options={blankOptions[reviewList[0].suggestion.current_text] ?? []}
                  onRespond={(s, action, text) => respond(reviewList[0].section, s, action, text)}
                />
              </>
            ) : (
              <div style={{ textAlign: "center", padding: "12px 0" }}>
                <p style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>All done ✓</p>
                <p className={styles.muted} style={{ margin: "4px 0 16px" }}>Every suggestion reviewed.</p>
                <button type="button" className={`${styles.button} ${styles.buttonBlock}`} onClick={() => setReviewing(false)}>
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {doneAsk && (
        <div className={styles.backdrop} style={{ alignItems: "center" }}>
          <div className={styles.dialogCard} role="alertdialog" aria-modal="true" aria-labelledby="done-ask-title">
            <h2 id="done-ask-title" className={styles.sheetTitle} style={{ textAlign: "left", marginBottom: 6 }}>
              Mark this report as done?
            </h2>
            <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 15 }}>
              This approves the report and saves what the lab can learn from — the same as approving, but no email is sent.
            </p>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonBlock}`}
              autoFocus
              disabled={busy === "done"}
              onClick={markDone}
            >
              {busy === "done" ? "Marking…" : "Mark as done"}
            </button>
            <button type="button" className={`${styles.textButton} ${styles.buttonBlock}`} style={{ width: "100%", marginTop: 6 }} onClick={() => setDoneAsk(false)}>
              Not yet
            </button>
          </div>
        </div>
      )}

      {correctedAsk && (
        <div className={styles.backdrop} style={{ alignItems: "center" }}>
          <div className={styles.dialogCard} role="alertdialog" aria-modal="true" aria-labelledby="corrected-ask-title">
            <h2 id="corrected-ask-title" className={styles.sheetTitle} style={{ textAlign: "left", marginBottom: 6 }}>
              Send corrected report?
            </h2>
            <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 15 }}>
              The report is emailed again to the lab, with “(Corrected)” in the subject. It replaces the one sent earlier.
            </p>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonBlock}`}
              autoFocus
              disabled={busy === "send"}
              onClick={() => {
                setCorrectedAsk(false);
                void doSend(true);
              }}
            >
              Send corrected report
            </button>
            <button type="button" className={`${styles.textButton} ${styles.buttonBlock}`} style={{ width: "100%", marginTop: 6 }} onClick={() => setCorrectedAsk(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {approveAsk && (
        <div className={styles.backdrop} style={{ alignItems: "center" }}>
          <div className={styles.dialogCard} role="alertdialog" aria-modal="true" aria-labelledby="approve-ask-title">
            <h2 id="approve-ask-title" className={styles.sheetTitle} style={{ textAlign: "left", marginBottom: 6 }}>
              {suggestionCount} suggestion{suggestionCount === 1 ? "" : "s"} not reviewed
            </h2>
            <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 15 }}>
              Review them, or keep everything exactly as it was said and continue.
            </p>
            {criticalCount > 0 && (
              <p className={`${styles.notice} ${styles.noticeAmber}`} style={{ margin: "0 0 12px", fontSize: 14 }}>
                {criticalCount} {criticalCount === 1 ? "is" : "are"} about an important word (like carcinoma or a margin) and must be checked one at a time; “Keep all as said” won’t clear {criticalCount === 1 ? "it" : "them"}.
              </p>
            )}
            <button
              type="button"
              className={`${styles.button} ${styles.buttonBlock}`}
              autoFocus
              onClick={() => {
                setApproveAsk(false);
                startReview();
              }}
            >
              Review{suggestionCount > 1 ? ` (1 of ${suggestionCount})` : ""}
            </button>
            <button type="button" className={`${styles.textButton} ${styles.buttonBlock}`} style={{ width: "100%", marginTop: 6 }} disabled={busy === "keep-all"} onClick={keepAllAndApprove}>
              {busy === "keep-all" ? "Keeping…" : criticalCount > 0 ? "Keep the rest as said" : "Keep all as said"}
            </button>
            <button type="button" className={`${styles.textButton} ${styles.buttonBlock}`} style={{ width: "100%" }} onClick={() => setApproveAsk(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {recording && (
        <RecordingSheet
          title={recording.kind === "case" ? "Dictate case" : label(recording.key)}
          biopsyNo={caseInfo.biopsy_no}
          showModeSwitch={recording.kind === "case" ? anyText : !!byKey.get(recording.key)?.text.trim()}
          defaultMode={recording.kind === "case" ? "append" : "replace"}
          onCancel={() => {
            setRecording(null);
            setHolding(false);
          }}
          onDone={onRecorded}
          holdKeyName={holding ? keyLabel(holdKey) : null}
          stopSignal={holding ? stopSignal : undefined}
          onTooShort={() => {
            setRecording(null);
            setHolding(false);
            setNotice(`Hold the ${keyLabel(holdKey)} down while you speak, then let go.`);
          }}
        />
      )}
      {processing && <ProcessingSheet title={processing.title} subtitle={caseInfo.biopsy_no} splitting={processing.splitting} />}
      {versionsFor && (
        <VersionsSheet
          sectionId={versionsFor.id}
          sectionLabel={label(versionsFor.section_key)}
          currentText={versionsFor.text}
          memberNames={memberNames}
          onClose={() => setVersionsFor(null)}
          onRestored={() => {
            setNotice(`Earlier version restored in ${label(versionsFor.section_key)}.`);
            router.refresh();
          }}
        />
      )}
      {helpOpen && <ShortcutHelp holdKeyName={keyLabel(holdKey)} onClose={() => setHelpOpen(false)} />}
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
 * Section text with suggestions highlighted. Tap (or J/K to) a highlight to
 * see it and accept or keep it as said. Suggestions never change the text
 * until accepted.
 */
function SectionText({
  section,
  reportType,
  currentId,
  onSelect,
  onEdit,
  onCorrect,
  renderCard,
  onDismissStale,
  busyId,
}: {
  section: CaseSection;
  reportType: ReportType;
  currentId: string | null;
  onSelect: (id: string) => void;
  onEdit: () => void;
  /** Tap-to-correct: the span (in the section text) the doctor tapped or selected. */
  onCorrect: (start: number, end: number, text: string) => void;
  renderCard: (s: Suggestion) => React.ReactNode;
  onDismissStale: (s: Suggestion) => void;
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
    if (at >= 0 && !marks.some((m) => at < m.end && end > m.start)) marks.push({ start: at, end, id: `flag-${section.id}-${i}`, flag: f });
  });
  marks.sort((a, b) => a.start - b.start);

  // Plain text (between suggestions) becomes individually tappable words, so
  // the doctor can correct any word, not only underlined ones.
  const renderPlain = (from: number, to: number): React.ReactNode[] => {
    const slice = text.slice(from, to);
    const nodes: React.ReactNode[] = [];
    const wordRe = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
    let last = 0;
    for (const m of slice.matchAll(wordRe)) {
      const at = m.index!;
      if (at > last) nodes.push(<Fragment key={`g${from + last}`}>{slice.slice(last, at)}</Fragment>);
      const wStart = from + at;
      const wEnd = wStart + m[0].length;
      nodes.push(
        <button
          key={`w${wStart}`}
          type="button"
          className={styles.word}
          aria-label={`Correct “${m[0]}”`}
          onClick={(e) => {
            e.stopPropagation();
            onCorrect(wStart, wEnd, m[0]);
          }}
        >
          {m[0]}
        </button>
      );
      last = at + m[0].length;
    }
    if (last < slice.length) nodes.push(<Fragment key={`g${from + last}`}>{slice.slice(last)}</Fragment>);
    return nodes;
  };

  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) parts.push(...renderPlain(pos, m.start));
    parts.push(
      <button
        key={m.id}
        id={`mark-${m.id}`}
        type="button"
        className={`${styles.flagged} ${currentId === m.id ? styles.currentMark : ""}`}
        aria-expanded={currentId === m.id}
        aria-controls={`sugg-${section_key}`}
        aria-label={`${text.slice(m.start, m.end)}: ${m.suggestion ? KIND_TITLE[m.suggestion.kind].toLowerCase() : "flagged"}, tap for details`}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(m.id);
        }}
      >
        {text.slice(m.start, m.end)}
      </button>
    );
    pos = m.end;
  }
  if (pos < text.length) parts.push(...renderPlain(pos, text.length));

  const open = marks.find((m) => m.id === currentId);

  return (
    <>
      {/* Tap a word to correct it; the Edit button opens the whole section. */}
      <p className={className}>{parts}</p>
      <div id={`sugg-${section_key}`} aria-live="polite">
        {open?.suggestion && renderCard(open.suggestion)}
        {open?.flag && (
          <p className={styles.flagNote}>
            “{open.flag.text}”: {open.flag.reason}
          </p>
        )}
      </div>
      {stale.map((s) => (
        <div key={s.id} className={styles.flagNote}>
          “{s.current_text}” → “{s.suggested_text || "…"}”: the text was edited since, so this can&apos;t be applied.{" "}
          <button type="button" className={styles.textButton} disabled={busyId === s.id} onClick={() => onDismissStale(s)}>
            Dismiss
          </button>
        </div>
      ))}
    </>
  );
}

/** The little box for correcting a tapped word: likely options and a type box. */
function CorrectionBox({
  word,
  alternatives,
  busy,
  onSave,
  onClose,
}: {
  word: string;
  alternatives: string[];
  busy: boolean;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(word);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className={styles.reviewBackdrop} role="dialog" aria-modal="true" aria-label={`Correct ${word}`} onClick={onClose}>
      <div className={styles.reviewSheet} onClick={(e) => e.stopPropagation()}>
        <div className={styles.reviewHead}>
          <span>
            Correct “<b>{word}</b>”
          </span>
          <button type="button" className={styles.textButton} onClick={onClose}>
            Close
          </button>
        </div>
        {alternatives.length > 0 && (
          <div className={styles.correctOptions}>
            {alternatives.map((a) => (
              <button key={a} type="button" className={`${styles.button} ${styles.buttonSmall} ${styles.buttonQuiet}`} disabled={busy} onClick={() => onSave(a)}>
                {a}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave(value);
          }}
        >
          <label htmlFor="correct-input" className={styles.srOnly}>
            Corrected word or phrase
          </label>
          <input
            id="correct-input"
            className={styles.fieldBlockInput}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            onFocus={(e) => e.target.select()}
            autoCapitalize="off"
            autoCorrect="off"
            disabled={busy}
          />
          <div className={styles.editActions} style={{ marginTop: 12 }}>
            <button type="button" className={styles.textButton} onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className={`${styles.button} ${styles.buttonSmall}`} disabled={busy || !value.trim() || value.trim() === word}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function SuggestionCard({
  suggestion: s,
  reportType,
  busy,
  options,
  onRespond,
}: {
  suggestion: Suggestion;
  reportType: ReportType;
  busy: boolean;
  /** For a template blank: values this lab used before. */
  options: string[];
  onRespond: (s: Suggestion, action: "accept" | "reject", text?: string) => void;
}) {
  const isWord = s.kind === "possible_mishearing" || s.kind === "term";
  const [editing, setEditing] = useState(s.kind === "template_blank");
  const [value, setValue] = useState(s.suggested_text);
  const inputId = s.kind === "template_blank" ? `blank-input-${s.id}` : `sugg-input-${s.id}`;

  return (
    <div className={styles.flagNote} role="group" aria-label={KIND_TITLE[s.kind]}>
      <div style={{ fontSize: 16, fontWeight: 600 }}>
        {s.kind === "placement" ? (
          <>Move to {sectionLabel(reportType, s.target_section ?? "")}?</>
        ) : s.kind === "template_blank" ? (
          <>Fill in {s.current_text}</>
        ) : (
          <>
            {s.current_text} → {s.suggested_text}?
          </>
        )}
      </div>
      <p style={{ margin: "2px 0 0", fontSize: 14 }}>{s.reason}</p>

      {s.kind === "template_blank" && options.length > 0 && (
        <div className={styles.chips} role="group" aria-label="Values used before">
          {options.map((o) => (
            <button key={o} type="button" className={styles.chip} disabled={busy} onClick={() => onRespond(s, "accept", o)}>
              {o}
            </button>
          ))}
        </div>
      )}

      {editing && (
        <form
          style={{ marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) onRespond(s, "accept", value.trim());
          }}
        >
          <label htmlFor={inputId} className={styles.srOnly}>
            {s.kind === "template_blank" ? `Value for ${s.current_text}` : "Replace with"}
          </label>
          <input
            id={inputId}
            className={styles.fieldBlockInput}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={s.kind === "template_blank" ? "Type the value" : undefined}
            autoFocus={s.kind !== "template_blank"}
          />
        </form>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8, alignItems: "center" }}>
        <button
          type="button"
          className={`${styles.button} ${styles.buttonSmall}`}
          disabled={busy || (editing && !value.trim())}
          onClick={() => onRespond(s, "accept", editing ? value.trim() : undefined)}
        >
          {s.kind === "template_blank" ? "Fill in" : "Accept"}
          <kbd className={`${styles.kbd} ${styles.desktopOnly}`} style={{ marginLeft: 6, color: "var(--label)" }}>
            Tab
          </kbd>
        </button>
        <button type="button" className={styles.textButton} disabled={busy} onClick={() => onRespond(s, "reject")}>
          {s.kind === "placement" ? "Keep" : s.kind === "template_blank" ? "Not now" : "Keep as said"}
          <kbd className={`${styles.kbd} ${styles.desktopOnly}`} style={{ marginLeft: 6 }}>
            Esc
          </kbd>
        </button>
        {isWord && !editing && (
          <button type="button" className={styles.textButton} disabled={busy} onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </div>
    </div>
  );
}

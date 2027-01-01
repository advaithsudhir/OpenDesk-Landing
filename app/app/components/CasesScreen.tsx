"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { CaseRow } from "@/lib/app/cases";
import { dayKey, dayLabel, formatTime } from "@/lib/app/format";
import { keyLabel, useHoldToTalk } from "@/lib/app/holdToTalk";
import styles from "../ui.module.css";
import { listUrlFor, rememberList, useListScroll } from "@/lib/app/navState";
import { ChevronRight, PlusIcon } from "./Icons";
import NewCaseFlow from "./NewCaseFlow";
import { unlockAudio } from "@/lib/app/micLevel";

export type { CaseRow };

const FILTERS = [
  { key: "all", label: "All" },
  { key: "pending_micro", label: "Pending" },
  { key: "to_review", label: "To review" },
  { key: "sent", label: "Sent" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

function statusLine(c: CaseRow): { text: string; className: string } {
  // Approved without emailing (copied into the lab's own software).
  if (c.approved_at && c.status !== "sent") {
    return { text: `Done ${formatTime(c.approved_at)}`, className: styles.green };
  }
  // No number yet: it can't be reviewed or sent until the doctor adds one.
  // (A case with no number is never sent/done, so this takes priority.)
  if (!(c.biopsy_no ?? "").trim()) {
    return {
      text: c.heard_biopsy_no
        ? `Heard ${c.heard_biopsy_no} – already used; add a number`
        : "Number missing – add it before review",
      className: styles.amber,
    };
  }
  // Took an auto number the doctor hasn't confirmed yet: prompt a check. It is
  // still ready to review — opening and confirming (or approving) clears this.
  if (c.autoNumbered) {
    return { text: "Auto-numbered – check", className: styles.amber };
  }
  switch (c.status) {
    case "sent":
      return { text: c.sent_at ? `Sent ${formatTime(c.sent_at)}` : "Sent", className: styles.green };
    case "to_review":
      return { text: `To review · ${c.filled} of ${c.total}`, className: styles.blue };
    case "pending_micro":
      return { text: `Pending microscopy · ${c.filled} of ${c.total}`, className: styles.amber };
    default:
      return { text: `Draft · ${c.filled} of ${c.total}`, className: styles.amber };
  }
}

export type PickerType = { id: string; name: string; short: string; subtitle?: string };

export default function CasesScreen({
  cases,
  labId,
  labName,
  biopsyPattern,
  reportTypes = [],
  sectionLabels,
  loadFailed,
  initialFilter = "all",
  initialQuery = "",
}: {
  cases: CaseRow[];
  labId: string;
  labName: string;
  biopsyPattern: string | null;
  /** The lab's visible report types, most-used first. */
  reportTypes?: PickerType[];
  /** Per-lab label overrides, keyed "<report_type>.<section_key>". */
  sectionLabels?: Record<string, string>;
  loadFailed: boolean;
  /** From the address (?filter=…&q=…), so Back and refresh keep the list as it was. */
  initialFilter?: string;
  initialQuery?: string;
}) {
  const shortName = (id: string) => reportTypes.find((t) => t.id === id)?.short ?? (id === "peripheral_smear" ? "Smear" : "Histo");
  const multiType = reportTypes.length > 1;
  const [query, setQuery] = useState(initialQuery);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = useMemo(() => cases.filter((c) => c.archived).length, [cases]);
  const [filter, setFilter] = useState<FilterKey>(FILTERS.some((f) => f.key === initialFilter) ? (initialFilter as FilterKey) : "all");
  // Keep the address in step with the filter and search, and remember it for "← Cases".
  useEffect(() => rememberList(listUrlFor(filter, query)), [filter, query]);
  useListScroll(true);
  const [newCase, setNewCase] = useState(false);
  // Hold-to-talk (computers): hold the key to dictate a new case, release to process.
  const [holding, setHolding] = useState(false);
  const [stopSignal, setStopSignal] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const holdKey = useHoldToTalk(
    !newCase || holding,
    () => {
      setHint(null);
      setHolding(true);
      setNewCase(true);
    },
    () => setStopSignal((n) => n + 1)
  );

  const groups = useMemo(() => {
    const q = query.trim().toUpperCase().replace(/\s+/g, "");
    const shown = cases.filter(
      (c) =>
        (showArchived || !c.archived) &&
        (filter === "all" || c.status === filter) &&
        (typeFilter === "all" || c.report_type === typeFilter) &&
        (!q || (c.biopsy_no ?? c.heard_biopsy_no ?? "").toUpperCase().replace(/\s+/g, "").includes(q))
    );
    const byDay = new Map<string, CaseRow[]>();
    for (const c of shown) {
      const k = dayKey(c.created_at);
      byDay.set(k, [...(byDay.get(k) ?? []), c]);
    }
    return [...byDay.values()];
  }, [cases, query, filter, typeFilter, showArchived]);

  return (
    <main className={styles.page}>
      <div className={styles.titleRow}>
        <h1 className={styles.largeTitle}>Cases</h1>
        <button type="button" className={styles.iconButton} onClick={() => {
            unlockAudio();
            setNewCase(true);
          }}
          aria-label="New case">
          <PlusIcon />
        </button>
      </div>

      <label htmlFor="case-search" className={styles.srOnly}>
        Search by biopsy number
      </label>
      <input
        id="case-search"
        type="search"
        className={styles.search}
        placeholder="Search biopsy number"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
      />

      <div className={styles.segmented} role="group" aria-label="Filter cases by status">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`${styles.segment} ${filter === f.key ? styles.segmentActive : ""}`}
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {multiType && (
        <div className={styles.segmented} role="group" aria-label="Filter cases by sample type">
          <button type="button" className={`${styles.segment} ${typeFilter === "all" ? styles.segmentActive : ""}`} aria-pressed={typeFilter === "all"} onClick={() => setTypeFilter("all")}>
            All types
          </button>
          {reportTypes.map((t) => (
            <button key={t.id} type="button" className={`${styles.segment} ${typeFilter === t.id ? styles.segmentActive : ""}`} aria-pressed={typeFilter === t.id} onClick={() => setTypeFilter(t.id)}>
              {t.short}
            </button>
          ))}
        </div>
      )}

      {archivedCount > 0 && (
        <button
          type="button"
          className={styles.textButton}
          style={{ alignSelf: "flex-start", margin: "6px 4px 0", fontSize: 14 }}
          aria-pressed={showArchived}
          onClick={() => setShowArchived((v) => !v)}
        >
          {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
        </button>
      )}

      {loadFailed && <p className={styles.error}>The cases couldn&apos;t be loaded. Reload the page to try again.</p>}

      {groups.length === 0 ? (
        <p className={styles.empty}>
          {cases.length === 0 ? "No cases yet. Tap + to dictate the first one." : "No cases match."}
        </p>
      ) : (
        groups.map((rows) => (
          <section key={dayKey(rows[0].created_at)} aria-label={dayLabel(rows[0].created_at)}>
            <h2 className={styles.groupLabel}>{dayLabel(rows[0].created_at)}</h2>
            <div className={styles.group}>
              {rows.map((c) => {
                const status = statusLine(c);
                return (
                  <Link key={c.id} href={`/app/cases/${c.id}`} className={styles.row}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitle}>
                  {c.biopsy_no ?? "No number"}
                  {multiType && <span className={styles.typeBadge}>{shortName(c.report_type)}</span>}
                  {c.is_test && <span className={styles.testBadge}>Test</span>}
                  {c.archived && <span className={styles.testBadge}>Archived</span>}
                </div>
                      {c.specimen_label && <div className={styles.rowSub}>{c.specimen_label}</div>}
                      <div className={`${styles.rowStatus} ${status.className}`}>
                        {status.text}
                        {c.toReview > 0 && c.status !== "sent" && <span className={styles.reviewPill}>{c.toReview} to review</span>}
                      </div>
                    </div>
                    <span className={styles.rowTime}>{formatTime(c.created_at)}</span>
                    <span className={styles.chevron}>
                      <ChevronRight />
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        ))
      )}

      {hint && <p className={`${styles.notice} ${styles.noticeAmber}`}>{hint}</p>}
      <p className={`${styles.hint} ${styles.desktopOnly}`} style={{ display: undefined, margin: "16px 4px 0" }}>
        Tip: hold the {keyLabel(holdKey)} to dictate a new case; release it to process.
      </p>
      {newCase && (
        <NewCaseFlow
          labId={labId}
          biopsyPattern={biopsyPattern}
          reportTypes={reportTypes.map((t) => ({ id: t.id, name: t.name, subtitle: t.subtitle }))}
          defaultType={cases[0]?.report_type ?? reportTypes[0]?.id ?? null}
          sectionLabels={sectionLabels}
          pickFirst={!holding}
          holdKeyName={holding ? keyLabel(holdKey) : null}
          stopSignal={holding ? stopSignal : undefined}
          onTooShort={() => {
            setHolding(false);
            setNewCase(false);
            setHint(`Hold the ${keyLabel(holdKey)} down while you speak, then let go.`);
          }}
          onClose={() => {
            setHolding(false);
            setNewCase(false);
          }}
        />
      )}
    </main>
  );
}

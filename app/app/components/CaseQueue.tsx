"use client";

// Left column on computers: the lab's cases with search and filters.
// "/" focuses the search box (see CaseView's shortcuts).

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { CaseRow } from "@/lib/app/cases";
import { dayLabel, formatTime } from "@/lib/app/format";
import styles from "../ui.module.css";
import { PlusIcon } from "./Icons";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "pending_micro", label: "Pending" },
  { key: "to_review", label: "Review" },
  { key: "sent", label: "Sent" },
] as const;

const STATUS: Record<string, [string, string]> = {
  pending_micro: ["Pending microscopy", styles.amber],
  to_review: ["To review", styles.blue],
  sent: ["Sent", styles.green],
  draft: ["Draft", styles.amber],
};

export const QUEUE_SEARCH_ID = "queue-search";

export default function CaseQueue({ cases, currentId, labName }: { cases: CaseRow[]; currentId: string; labName: string }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  // Keep the filter and search while moving between cases (this tab only).
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("od.queue") ?? "{}") as { q?: string; f?: string };
      if (saved.q) setQuery(saved.q);
      if (FILTERS.some((x) => x.key === saved.f)) setFilter(saved.f as (typeof FILTERS)[number]["key"]);
    } catch {
      // ignore
    }
  }, []);
  useEffect(() => sessionStorage.setItem("od.queue", JSON.stringify({ q: query, f: filter })), [query, filter]);

  const shown = useMemo(() => {
    const q = query.trim().toUpperCase().replace(/\s+/g, "");
    return cases.filter(
      (c) => (filter === "all" || c.status === filter) && (!q || (c.biopsy_no ?? c.heard_biopsy_no ?? "").toUpperCase().replace(/\s+/g, "").includes(q))
    );
  }, [cases, query, filter]);

  return (
    <nav aria-label="Cases">
      <div className={styles.titleRow}>
        <h2 className={styles.largeTitle} style={{ fontSize: 28 }}>
          Cases
        </h2>
        <Link href="/app" className={styles.iconButton} aria-label="All cases and new case">
          <PlusIcon size={22} />
        </Link>
      </div>
      <label htmlFor={QUEUE_SEARCH_ID} className={styles.srOnly}>
        Search by biopsy number
      </label>
      <input
        id={QUEUE_SEARCH_ID}
        type="search"
        className={styles.search}
        placeholder="Search biopsy number  ( / )"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoCapitalize="characters"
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
            style={{ fontSize: 13 }}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className={styles.group} style={{ marginTop: 12 }}>
        {shown.length === 0 && <p className={styles.empty}>No cases match.</p>}
        {shown.map((c) => {
          const done = c.approved_at && c.status !== "sent";
          const [label, cls] = done ? ["Done", styles.green] : STATUS[c.status] ?? [c.status, ""];
          return (
            <Link
              key={c.id}
              href={`/app/cases/${c.id}`}
              className={`${styles.row} ${c.id === currentId ? styles.queueRowCurrent : ""}`}
              aria-current={c.id === currentId ? "page" : undefined}
            >
              <div className={styles.rowMain}>
                <div className={styles.rowTitle}>
                  {c.biopsy_no ?? "No number"}
                  {c.is_test && <span className={styles.testBadge}>Test</span>}
                </div>
                {c.specimen_label && <div className={styles.rowSub}>{c.specimen_label}</div>}
                <div className={`${styles.rowStatus} ${cls}`} style={{ fontSize: 13 }}>
                  {c.status === "sent" || done ? label : `${label} · ${c.filled} of ${c.total}`}
                  {c.toReview > 0 && c.status !== "sent" && !done && <span className={styles.reviewPill}>{c.toReview} to review</span>}
                </div>
              </div>
              <span className={styles.rowTime} style={{ fontSize: 13, textAlign: "right" }}>
                {dayLabel(c.created_at)}
                <br />
                {formatTime(c.created_at)}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

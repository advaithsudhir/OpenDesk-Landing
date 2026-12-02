"use client";

// "Earlier versions" of one section: every change, newest first, with what
// changed. Restoring one is a new change (history is never deleted).

import { useCallback, useEffect, useState } from "react";
import { ApiError, sendJson } from "@/lib/app/api";
import { formatWhen } from "@/lib/app/format";
import styles from "../ui.module.css";
import Sheet from "./Sheet";

type Version = {
  id: string;
  source: string;
  text_before: string | null;
  text_after: string | null;
  edited_by: string | null;
  created_at: string;
  undone: boolean;
};

const SOURCE_LABELS: Record<string, string> = {
  dictation: "Dictation",
  manual_edit: "Typed edit",
  suggestion: "Suggestion accepted",
  move: "Text moved",
  undo: "Undo",
  restore: "Earlier version restored",
};

export default function VersionsSheet({
  sectionId,
  sectionLabel,
  currentText,
  memberNames,
  onClose,
  onRestored,
}: {
  sectionId: string;
  sectionLabel: string;
  currentText: string;
  memberNames: Record<string, string>;
  onClose: () => void;
  onRestored: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => onClose(), [onClose]);

  useEffect(() => {
    fetch(`/api/sections/${sectionId}/versions`)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new ApiError(body?.error ?? "Couldn't load the versions.", r.status);
        setVersions(body.versions);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load the versions."));
  }, [sectionId]);

  const restore = async (v: Version) => {
    setBusy(v.id);
    setError(null);
    try {
      await sendJson(`/api/sections/${sectionId}/versions`, "POST", { history_id: v.id });
      onRestored();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't restore that version.");
      setBusy(null);
    }
  };

  return (
    <Sheet
      title="Earlier versions"
      subtitle={sectionLabel}
      full
      onEscape={close}
      left={
        <button type="button" className={styles.textButton} onClick={close}>
          Close
        </button>
      }
    >
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {versions === null && !error && <p className={styles.empty}>Loading…</p>}
      {versions?.length === 0 && <p className={styles.empty}>No changes yet.</p>}
      {versions && versions.length > 0 && (
        <ol className={styles.group} style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {versions.map((v) => {
            const isCurrent = (v.text_after ?? "") === currentText;
            const expanded = open === v.id;
            return (
              <li key={v.id} className={styles.versionRow}>
                <div className={styles.versionMeta}>
                  {SOURCE_LABELS[v.source] ?? v.source} · {formatWhen(v.created_at)}
                  {v.edited_by ? ` · ${memberNames[v.edited_by] ?? "A lab member"}` : ""}
                  {v.undone ? " · undone" : ""}
                  {isCurrent ? " · current text" : ""}
                </div>
                <p className={styles.versionText}>{v.text_after || <span className={styles.muted}>(empty)</span>}</p>
                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    className={styles.textButton}
                    style={{ fontSize: 15, paddingLeft: 0 }}
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : v.id)}
                  >
                    {expanded ? "Hide before" : "Compare with before"}
                  </button>
                  {!isCurrent && (
                    <button
                      type="button"
                      className={`${styles.textButton} ${styles.textButtonStrong}`}
                      style={{ fontSize: 15 }}
                      disabled={!!busy}
                      onClick={() => restore(v)}
                    >
                      {busy === v.id ? "Restoring…" : "Restore this"}
                    </button>
                  )}
                </div>
                {expanded && (
                  <p className={`${styles.versionText} ${styles.versionBefore}`} aria-label="Text before this change">
                    {v.text_before || "(empty)"}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Sheet>
  );
}

"use client";

import { useEffect, useId, useRef } from "react";
import styles from "../ui.module.css";

/** A bottom sheet with an iOS-style header: [left] title/subtitle [right]. */
export default function Sheet({
  title,
  subtitle,
  left,
  right,
  full,
  onEscape,
  children,
}: {
  title: string;
  subtitle?: string | null;
  left?: React.ReactNode;
  right?: React.ReactNode;
  full?: boolean;
  onEscape?: () => void;
  children: React.ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onEscape) onEscape();
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [onEscape]);

  return (
    <div className={styles.backdrop}>
      <div
        ref={ref}
        className={`${styles.sheet} ${full ? styles.sheetFull : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={styles.sheetHeader}>
          <div>{left}</div>
          <h2 id={titleId} className={styles.sheetTitle}>
            {title}
            {subtitle ? <span className={styles.sheetSubtitle}>{subtitle}</span> : null}
          </h2>
          <div className={styles.sheetHeaderRight}>{right}</div>
        </div>
        <div className={styles.sheetBody}>{children}</div>
      </div>
    </div>
  );
}

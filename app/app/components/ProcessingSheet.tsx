"use client";

// Shown while a recording is processed. The server does all steps in one
// request, so the current step is estimated from the time taken so far.

import { useEffect, useState } from "react";
import styles from "../ui.module.css";
import Sheet from "./Sheet";

const STEPS = [
  { label: "Transcribing", until: 6 },
  { label: "Splitting", until: 13 },
  { label: "Checking", until: Infinity },
];

export default function ProcessingSheet({
  title,
  subtitle,
  splitting = true,
}: {
  title: string;
  subtitle?: string | null;
  /** False when dictating one section (no Splitter). */
  splitting?: boolean;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(() => setSeconds((Date.now() - started) / 1000), 500);
    return () => window.clearInterval(id);
  }, []);

  const steps = splitting ? STEPS : STEPS.filter((s) => s.label !== "Splitting");
  const current = steps.findIndex((s, i) => seconds < (splitting ? s.until : i === 0 ? 6 : Infinity));

  return (
    <Sheet title={title} subtitle={subtitle}>
      <p role="status" style={{ margin: "4px 0 16px", fontSize: 17, fontWeight: 600 }}>
        Processing…
      </p>
      <ol className={`${styles.group} ${styles.steps}`}>
        {steps.map((s, i) => (
          <li
            key={s.label}
            className={`${styles.step} ${i === current ? styles.stepActive : i < current ? styles.stepDone : ""}`}
          >
            {i === current ? <span className={styles.spinner} aria-hidden="true" /> : <span style={{ width: 18 }} />}
            {s.label}
          </li>
        ))}
      </ol>
      <p className={styles.hint} style={{ margin: "12px 4px 0" }}>
        This usually takes 10–30 seconds. Keep this screen open.
      </p>
    </Sheet>
  );
}

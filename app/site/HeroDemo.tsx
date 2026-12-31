"use client";

// A small looping animation of the real flow, built in code (no video): dictated
// lines appear on the left, the report fills section by section on the right,
// then "Approve" lights up, then it loops. MADE-UP content only. Honours
// prefers-reduced-motion by showing the finished state, still.

import { useEffect, useState } from "react";
import styles from "./site.module.css";

const LINES = [
  { say: "Swelling over right third toe, two months.", label: "Clinical details", text: "Swelling over right third toe, 2 months." },
  { say: "Excision biopsy, right third toe.", label: "Nature of specimen", text: "Excision biopsy, right third toe." },
  { say: "Grey-white nodule, 1.2 centimetres, cyst with cheesy material.", label: "Macroscopy", text: "Grey-white nodule, 1.2 cm. Cyst with cheesy material." },
  { say: "Lined by squamous epithelium with laminated keratin, no atypia.", label: "Microscopy", text: "Cyst lined by squamous epithelium with laminated keratin. No atypia." },
  { say: "Epidermal inclusion cyst.", label: "Diagnosis", text: "Epidermal inclusion cyst, right third toe.", bold: true },
];

const N = LINES.length;
const CYCLE = N + 3; // 0 = empty, 1..N = fill, N+1 = approve, N+2 = hold

export default function HeroDemo() {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduce) {
      setStep(N + 1); // finished state, no motion
      return;
    }
    const id = setInterval(() => setStep((s) => (s + 1) % CYCLE), 1150);
    return () => clearInterval(id);
  }, []);

  const shown = Math.min(step, N);
  const approved = step >= N + 1;

  return (
    <div className={styles.demo} aria-hidden="true">
      {/* Left: dictation */}
      <div className={styles.demoDictate}>
        <div className={styles.demoPanelHead}>
          <span className={`${styles.demoMic} ${shown < N ? styles.demoMicLive : ""}`} />
          {shown < N ? "Listening…" : "Dictation"}
        </div>
        <div className={styles.demoBubbles}>
          {LINES.slice(0, shown).map((l, i) => (
            <p key={i} className={styles.demoBubble}>
              {l.say}
            </p>
          ))}
        </div>
      </div>

      {/* Right: the report filling in */}
      <div className={styles.demoReport}>
        <div className={styles.demoReportHead}>
          <span className={styles.demoCaseNo}>B204/26</span>
          <span className={approved ? styles.demoReady : styles.demoProgress}>
            {approved ? "To review" : `${shown} of ${N}`}
          </span>
        </div>
        <div className={styles.demoSections}>
          {LINES.map((l, i) => (
            <div key={i} className={`${styles.demoSection} ${i < shown ? styles.demoSectionIn : ""}`}>
              <span className={styles.demoSectionLabel}>{l.label}</span>
              <span className={`${styles.demoSectionText} ${l.bold ? styles.demoSectionBold : ""}`}>{l.text}</span>
            </div>
          ))}
        </div>
        <div className={`${styles.demoApprove} ${approved ? styles.demoApproveOn : ""}`}>
          {approved ? "✓ Approved" : "Approve and send"}
        </div>
      </div>
    </div>
  );
}

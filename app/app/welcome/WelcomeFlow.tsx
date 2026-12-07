"use client";

// First-time welcome: 1. microphone check (the same level bar as when
// recording), 2. one practice dictation on the person's own test case,
// 3. the three most useful tips. Skippable at any point; finishing or
// skipping marks it done so it isn't shown again.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError, sendAudio, sendJson } from "@/lib/app/api";
import { createMeter, HEARD_LEVEL, unlockAudio, type Meter } from "@/lib/app/micLevel";
import RecordingSheet from "../components/RecordingSheet";
import styles from "../ui.module.css";

type Practice = { case_id: string; biopsy_no: string };
type Result = { sections: { section_key: string; text: string }[] };

const LABELS: Record<string, string> = {
  clinical_details: "Clinical details",
  nature_of_specimen: "Nature of specimen",
  macroscopy: "Macroscopy",
  microscopy: "Microscopy",
  diagnosis: "Diagnosis",
};

export default function WelcomeFlow({ labName, firstName, paused }: { labName: string; firstName: string | null; paused: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [finishing, setFinishing] = useState(false);

  const finish = async (to: string) => {
    setFinishing(true);
    try {
      await sendJson("/api/welcome/complete", "POST", {});
    } catch {
      // Not fatal: at worst the welcome shows once more.
    }
    router.replace(to);
    router.refresh();
  };

  return (
    <main className={styles.page} style={{ paddingTop: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span className={styles.labName}>{labName}</span>
        <button type="button" className={styles.textButton} onClick={() => finish("/app")} disabled={finishing}>
          Skip
        </button>
      </div>
      <h1 className={styles.largeTitle}>{firstName ? `Welcome, ${firstName}` : "Welcome to OpenDesk"}</h1>
      <p className={styles.muted} style={{ margin: "4px 0 16px" }}>
        Three quick steps, about two minutes. Step {step} of 3.
      </p>
      <div className={styles.progressTrack} aria-hidden="true">
        <div className={styles.progressFill} style={{ width: `${(step / 3) * 100}%` }} />
      </div>

      {step === 1 && <MicCheck onNext={() => setStep(2)} />}
      {step === 2 && <PracticeDictation paused={paused} onNext={() => setStep(3)} />}
      {step === 3 && <Tips onDone={() => finish("/app")} busy={finishing} />}
    </main>
  );
}

/* ---------- 1. Microphone ---------- */

function MicCheck({ onNext }: { onNext: () => void }) {
  const [state, setState] = useState<"idle" | "listening" | "error">("idle");
  const [heard, setHeard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => () => stopRef.current(), []);

  const start = async () => {
    unlockAudio(); // in the tap, so the level bar runs on iPhone too
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const meter: Meter | null = createMeter(stream);
      let raf = 0;
      let shown = 0;
      const frame = () => {
        const level = meter?.read() ?? 0;
        shown = Math.max(level, shown * 0.88);
        if (fillRef.current) fillRef.current.style.width = `${Math.round(shown * 100)}%`;
        if (level >= HEARD_LEVEL) setHeard(true);
        raf = requestAnimationFrame(frame);
      };
      frame();
      stopRef.current = () => {
        cancelAnimationFrame(raf);
        meter?.stop();
        stream.getTracks().forEach((t) => t.stop());
      };
      setState("listening");
    } catch {
      setState("error");
      setError("The microphone couldn't be started. Allow microphone access for this site in your browser settings, then try again.");
    }
  };

  return (
    <section aria-labelledby="mic-title" style={{ marginTop: 24 }}>
      <h2 id="mic-title" className={styles.groupLabel} style={{ margin: "0 0 8px" }}>
        1 · Microphone check
      </h2>
      <div className={styles.group} style={{ padding: 16 }}>
        <p style={{ margin: "0 0 12px" }}>Tap Start and say a few words, like “Specimen received in formalin”.</p>
        <div className={styles.levelTrack} aria-hidden="true" style={{ maxWidth: "none" }}>
          <div ref={fillRef} className={styles.levelFill} style={{ width: "0%" }} />
        </div>
        <p role="status" style={{ margin: "10px 0 0" }} className={heard ? styles.green : styles.muted}>
          {heard ? "Heard you. The microphone works." : state === "listening" ? "Listening… the bar should move when you speak." : " "}
        </p>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {state !== "listening" ? (
          <button type="button" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 12 }} onClick={start}>
            Start
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.button} ${styles.buttonBlock}`}
            style={{ marginTop: 12 }}
            onClick={() => {
              stopRef.current();
              onNext();
            }}
          >
            {heard ? "Next" : "Next (skip the check)"}
          </button>
        )}
      </div>
    </section>
  );
}

/* ---------- 2. Practice dictation ---------- */

function PracticeDictation({ paused, onNext }: { paused: boolean; onNext: () => void }) {
  const [practice, setPractice] = useState<Practice | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const begin = async () => {
    unlockAudio();
    setError(null);
    setBusy("Getting your practice case ready…");
    try {
      const p = practice ?? (await sendJson<Practice>("/api/welcome/practice-case", "POST", {}));
      setPractice(p);
      setRecording(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(null);
    }
  };

  const done = async (audio: Blob) => {
    setRecording(false);
    if (!practice) return;
    setBusy("Turning your dictation into a report…");
    setError(null);
    try {
      setResult(await sendAudio<Result>("/api/dictate", { case_id: practice.case_id, mode: "replace" }, audio));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="practice-title" style={{ marginTop: 24 }}>
      <h2 id="practice-title" className={styles.groupLabel} style={{ margin: "0 0 8px" }}>
        2 · Practice dictation
      </h2>
      <div className={styles.group} style={{ padding: 16 }}>
        <p style={{ margin: "0 0 10px" }}>
          This goes on your own practice case (marked “Test”), never a real report. Try something like:
        </p>
        <p className={styles.muted} style={{ margin: "0 0 12px", fontStyle: "italic" }}>
          “Swelling right third toe, two months. Excision biopsy, right third toe. Received a grey-white nodule measuring one point two by
          one centimetre. Epidermal inclusion cyst.”
        </p>
        {paused && <p className={`${styles.notice} ${styles.noticeAmber}`}>Your lab is paused, so dictation is off for now. You can skip this step.</p>}
        {busy && (
          <p className={styles.notice} role="status">
            {busy}
          </p>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {result && (
          <div style={{ margin: "4px 0 12px" }}>
            <p className={styles.green} style={{ margin: "0 0 8px" }}>
              Done. OpenDesk placed your words into sections without you saying the headings:
            </p>
            {result.sections.map((s) => (
              <p key={s.section_key} style={{ margin: "0 0 8px" }}>
                <span className={styles.sectionLabel}>{LABELS[s.section_key] ?? s.section_key}</span>
                <br />
                {s.text}
              </p>
            ))}
            {result.sections.length === 0 && <p className={styles.muted}>No report text was heard. Try again a little louder.</p>}
          </div>
        )}
        <button type="button" className={`${styles.button} ${styles.buttonBlock}`} onClick={begin} disabled={!!busy || paused}>
          {result ? "Try again" : "Start practice dictation"}
        </button>
        <button type="button" className={`${styles.textButton} ${styles.buttonBlock}`} style={{ width: "100%", marginTop: 6 }} onClick={onNext} disabled={!!busy}>
          {result ? "Next" : "Skip this step"}
        </button>
      </div>
      {recording && practice && (
        <RecordingSheet title="Practice dictation" biopsyNo={practice.biopsy_no} onCancel={() => setRecording(false)} onDone={(audio) => done(audio)} />
      )}
    </section>
  );
}

/* ---------- 3. Tips ---------- */

function Tips({ onDone, busy }: { onDone: () => void; busy: boolean }) {
  const tips = [
    ["Dictate without headings", "Just say the report the way you would to a typist. OpenDesk places each part in the right section; saying “Microscopy…” or “Diagnosis…” also works."],
    ["Tap the underlined words", "Underlined words are suggestions, never changed on their own. Tap to accept, or keep what you said. Every change can be undone."],
    ["Approve and email", "When every section is ready, a doctor taps Approve and email. The report goes to your lab's report email."],
  ];
  return (
    <section aria-labelledby="tips-title" style={{ marginTop: 24 }}>
      <h2 id="tips-title" className={styles.groupLabel} style={{ margin: "0 0 8px" }}>
        3 · Three things to know
      </h2>
      <div className={styles.group}>
        {tips.map(([title, text]) => (
          <div key={title} className={styles.section}>
            <p style={{ margin: 0, fontWeight: 600 }}>{title}</p>
            <p className={styles.muted} style={{ margin: "2px 0 0" }}>
              {text}
            </p>
          </div>
        ))}
      </div>
      <button type="button" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 16 }} onClick={onDone} disabled={busy}>
        {busy ? "Opening your cases…" : "Go to my cases"}
      </button>
    </section>
  );
}

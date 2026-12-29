"use client";

// Records one dictation. The audio is only ever held in this page's memory:
// it's handed to the caller as a Blob when the doctor taps Stop, uploaded,
// and then dropped. Nothing is written to disk or browser storage.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import styles from "../ui.module.css";
import Sheet from "./Sheet";
import { createMeter, NoSoundWatch, unlockAudio, type Meter } from "@/lib/app/micLevel";

export type Mode = "replace" | "append";

const MAX_SECONDS = 15 * 60;
/** Extra listening after Stop / key release, so the final word isn't clipped. */
const TAIL_MS = 450;
const WARN_SECONDS = 14 * 60;

// Opus where the browser can record it; Safari without Opus falls back to AAC.
const MIME_TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4"];

const pickMimeType = () =>
  typeof MediaRecorder !== "undefined" ? MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? "" : "";

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return (
      "Microphone access is blocked. Allow it for this site, then tap Try again. " +
      "iPhone: Settings › Safari › Microphone (or aA › Website Settings). " +
      "Android Chrome: tap the icon left of the address › Permissions › Microphone."
    );
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found on this device.";
  if (name === "NotReadableError") return "The microphone is being used by another app. Close it and tap Try again.";
  return "The microphone couldn't be started. Tap Try again.";
}

export default function RecordingSheet({
  title,
  biopsyNo,
  topSlot,
  showModeSwitch,
  defaultMode,
  onCancel,
  onDone,
  onNext,
  nextDisabled,
  keepAwake,
  holdKeyName,
  stopSignal,
  onTooShort,
}: {
  title: string;
  biopsyNo?: string | null;
  /** Rendered just under the header (e.g. the report-type switch on a new case). */
  topSlot?: ReactNode;
  /** Show Replace / Add to end (when the target already has text). */
  showModeSwitch?: boolean;
  defaultMode?: Mode;
  onCancel: () => void;
  onDone: (audio: Blob, mode: Mode) => void;
  /** Back-to-back: finish THIS recording, hand it over, and start the next at once. */
  onNext?: (audio: Blob) => void;
  /** Disable "Next case" (e.g. the 20-case cap is reached). */
  nextDisabled?: boolean;
  /** Hold a screen wake lock while recording so the phone doesn't lock mid-run. */
  keepAwake?: boolean;
  /** Hold-to-talk: the key being held (shown as "Release … to finish"). */
  holdKeyName?: string | null;
  /** Hold-to-talk: changes when the key is released → finish recording. */
  stopSignal?: number;
  /** Hold-to-talk: released before anything useful was recorded. */
  onTooShort?: () => void;
}) {
  const [phase, setPhase] = useState<"starting" | "recording" | "paused" | "error">("starting");
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // Level bar: drawn straight into the DOM each frame (no re-render).
  const fillRef = useRef<HTMLDivElement | null>(null);
  const meterRef = useRef<Meter | null>(null);
  const watchRef = useRef(new NoSoundWatch(4000));
  /** Nothing at all heard in the first 4 s of recording. */
  const [quiet, setQuiet] = useState(false);
  /** The level can't be read until a tap starts audio (some phones). */
  const [needsTap, setNeedsTap] = useState(false);
  const [mode, setMode] = useState<Mode>(defaultMode ?? "replace");
  const [attempt, setAttempt] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const clockRef = useRef({ startedAt: 0, banked: 0, running: false });
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onNextRef = useRef(onNext);
  onNextRef.current = onNext;
  const stopRef = useRef<() => void>(() => {});

  const seconds = () => {
    const c = clockRef.current;
    return c.banked + (c.running ? (performance.now() - c.startedAt) / 1000 : 0);
  };

  const cleanup = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (tickRef.current) window.clearInterval(tickRef.current);
    rafRef.current = tickRef.current = null;
    meterRef.current?.stop();
    meterRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  // Start recording when the sheet opens (and on "Try again").
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError(
          "The microphone only works over a secure connection. Open the app with an https:// address (see the setup notes)."
        );
        setPhase("error");
        return;
      }
      if (typeof MediaRecorder === "undefined") {
        setError("This browser can't record audio. Please update it, or use Safari or Chrome.");
        setPhase("error");
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (err) {
        if (!cancelled) {
          setError(micErrorMessage(err));
          setPhase("error");
        }
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 32_000,
      });
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recorderRef.current = recorder;
      recorder.start(1000);
      clockRef.current = { startedAt: performance.now(), banked: 0, running: true };
      setPhase("recording");

      // Live sound level of the stream being recorded, so the doctor can see
      // it's hearing them (warned only if it has heard nothing at all yet).
      const meter = createMeter(stream);
      meterRef.current = meter;
      watchRef.current = new NoSoundWatch(4000, performance.now());
      let shown = 0;
      let wasQuiet = false;
      let wasLocked = false;
      const frame = () => {
        try {
          const now = performance.now();
          const recording = clockRef.current.running;
          const level = meter ? meter.read() : null;
          const locked = !!meter && level === null;
          if (locked !== wasLocked) setNeedsTap((wasLocked = locked));
          let isQuiet = false;
          if (level === null || !recording) {
            shown = 0;
            watchRef.current.hold(now); // paused, or can't tell yet: doesn't count
          } else {
            // Rise at once, fall gently, so speech reads as a moving bar.
            shown = Math.max(level, shown * 0.88);
            isQuiet = watchRef.current.update(level, now);
          }
          if (isQuiet !== wasQuiet) setQuiet((wasQuiet = isQuiet));
          if (fillRef.current) fillRef.current.style.width = `${Math.round(shown * 100)}%`;
        } catch {
          // keep the loop alive
        }
        rafRef.current = requestAnimationFrame(frame);
      };
      frame();

      tickRef.current = window.setInterval(() => {
        const s = seconds();
        setElapsed(s);
        if (s >= MAX_SECONDS) stopRef.current();
      }, 250);
    })();

    return () => {
      cancelled = true;
      const r = recorderRef.current;
      if (r && r.state !== "inactive") {
        r.onstop = null;
        r.stop();
      }
      recorderRef.current = null;
      chunksRef.current = [];
      cleanup();
    };
  }, [attempt, cleanup]);

  // Finish the current recording. `next` true: hand the audio to onNext and
  // immediately start recording the next case (back-to-back). `next` false:
  // hand it to onDone and stop (end of the run / single case).
  const finish = useCallback(
    (next: boolean) => {
      const r = recorderRef.current;
      if (!r || r.state === "inactive") return;
      clockRef.current.running = false;
      r.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: r.mimeType || "audio/webm" });
        chunksRef.current = [];
        recorderRef.current = null;
        cleanup();
        if (next && onNextRef.current) {
          onNextRef.current(blob); // the parent enqueues it for background processing
          setElapsed(0);
          setQuiet(false);
          setPhase("starting");
          setAttempt((a) => a + 1); // start the next case's recording
        } else {
          onDoneRef.current(blob, modeRef.current);
        }
      };
      // Keep the microphone open a moment longer so the last word isn't clipped
      // (people often finish speaking just as they tap Stop or release the key).
      if (r.state === "recording") window.setTimeout(() => r.state !== "inactive" && r.stop(), TAIL_MS);
      else r.stop();
    },
    [cleanup]
  );
  const stop = useCallback(() => finish(false), [finish]);
  const nextCase = useCallback(() => finish(true), [finish]);
  stopRef.current = stop;

  // Hold-to-talk: releasing the key finishes the recording. Released before
  // the microphone was ready, or after less than 0.6 s: nothing to send.
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const firstSignal = useRef(stopSignal);
  useEffect(() => {
    if (stopSignal === undefined || stopSignal === firstSignal.current) return;
    if (phaseRef.current === "starting" || phaseRef.current === "error" || seconds() < 0.6) {
      (onTooShort ?? onCancel)();
      return;
    }
    stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopSignal]);

  // Keep the screen awake during a run so the phone doesn't lock mid-dictation.
  // Re-acquire when the tab comes back to the foreground (the lock is dropped then).
  useEffect(() => {
    const wl = (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!keepAwake || typeof navigator === "undefined" || !wl) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let released = false;
    const acquire = async () => {
      try {
        sentinel = await wl.request("screen");
      } catch {
        /* denied or not allowed right now: harmless */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && !released) void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release?.().catch(() => {});
    };
  }, [keepAwake]);

  const togglePause = () => {
    const r = recorderRef.current;
    if (!r) return;
    const c = clockRef.current;
    if (r.state === "recording") {
      r.pause();
      c.banked += (performance.now() - c.startedAt) / 1000;
      c.running = false;
      setPhase("paused");
    } else if (r.state === "paused") {
      r.resume();
      c.startedAt = performance.now();
      c.running = true;
      setPhase("recording");
    }
  };

  const cancel = useCallback(() => onCancel(), [onCancel]);

  const nearLimit = elapsed >= WARN_SECONDS;

  return (
    <Sheet
      title={title}
      subtitle={biopsyNo ?? null}
      onEscape={cancel}
      left={
        <button type="button" className={styles.textButton} onClick={cancel}>
          Cancel
        </button>
      }
    >
      {topSlot}

      {showModeSwitch && (
        <div className={styles.segmented} role="group" aria-label="What to do with the existing text">
          {(
            [
              ["replace", "Replace"],
              ["append", "Add to end"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`${styles.segment} ${mode === value ? styles.segmentActive : ""}`}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {phase === "error" ? (
        <div>
          <p className={styles.error} role="alert">
            {error}
          </p>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonBlock}`}
            style={{ marginTop: 16 }}
            onClick={() => {
              unlockAudio();
              setError(null);
              setPhase("starting");
              setAttempt((a) => a + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : (
        <div className={styles.recorder}>
          <div className={styles.timer} aria-live="off">
            {mmss(elapsed)}
          </div>
          <div className={styles.levelTrack} aria-hidden="true">
            <div ref={fillRef} className={styles.levelFill} style={{ width: "0%" }} />
          </div>
          {needsTap && phase === "recording" && (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => {
                unlockAudio();
                meterRef.current?.resume();
              }}
            >
              Tap to show the sound level
            </button>
          )}
          {quiet && phase === "recording" && !needsTap && (
            <p className={`${styles.notice} ${styles.noticeAmber}`} role="alert" style={{ margin: 0 }}>
              Can&apos;t hear you — check the microphone.
            </p>
          )}
          <p className={styles.srOnly} role="status">
            {phase === "starting" ? "Starting the microphone" : phase === "paused" ? "Paused" : "Recording"}
          </p>
          <p className={styles.muted} style={{ margin: 0, fontSize: 15 }} aria-hidden="true">
            {phase === "starting"
              ? "Starting microphone…"
              : phase === "paused"
                ? "Paused"
                : holdKeyName
                  ? `Listening — release the ${holdKeyName} to finish`
                  : "Listening"}
          </p>

          <div className={styles.recorderControls}>
            <button
              type="button"
              className={styles.textButton}
              style={{ justifySelf: "start" }}
              onClick={togglePause}
              disabled={phase === "starting"}
            >
              {phase === "paused" ? "Resume" : "Pause"}
            </button>
            <button
              type="button"
              className={styles.stopButton}
              onClick={stop}
              disabled={phase === "starting"}
              aria-label={onNext ? "Stop and end the run" : "Stop and process the recording"}
            >
              <span className={styles.stopSquare} />
            </button>
            {onNext ? (
              <button
                type="button"
                className={`${styles.textButton} ${styles.textButtonStrong}`}
                style={{ justifySelf: "end" }}
                onClick={nextCase}
                disabled={phase === "starting" || !!nextDisabled}
                aria-label="Save this case and start the next"
              >
                Next case
              </button>
            ) : (
              <span />
            )}
          </div>

          {nearLimit && (
            <p className={`${styles.notice} ${styles.noticeAmber}`} role="alert">
              Recordings stop at 15 minutes. {Math.max(0, Math.ceil(MAX_SECONDS - elapsed))} seconds left.
            </p>
          )}

          <p className={styles.privacyNote}>
            Audio is processed live and not stored. Don&apos;t say patient names — just the biopsy number.
          </p>
        </div>
      )}
    </Sheet>
  );
}

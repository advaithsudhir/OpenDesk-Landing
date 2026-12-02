"use client";

// Records one dictation. The audio is only ever held in this page's memory:
// it's handed to the caller as a Blob when the doctor taps Stop, uploaded,
// and then dropped. Nothing is written to disk or browser storage.

import { useCallback, useEffect, useRef, useState } from "react";
import styles from "../ui.module.css";
import Sheet from "./Sheet";

export type Mode = "replace" | "append";

const MAX_SECONDS = 15 * 60;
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
  showModeSwitch,
  defaultMode,
  onCancel,
  onDone,
  holdKeyName,
  stopSignal,
  onTooShort,
}: {
  title: string;
  biopsyNo?: string | null;
  /** Show Replace / Add to end (when the target already has text). */
  showModeSwitch?: boolean;
  defaultMode?: Mode;
  onCancel: () => void;
  onDone: (audio: Blob, mode: Mode) => void;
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
  const [level, setLevel] = useState(0);
  const [mode, setMode] = useState<Mode>(defaultMode ?? "replace");
  const [attempt, setAttempt] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const clockRef = useRef({ startedAt: 0, banked: 0, running: false });
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const stopRef = useRef<() => void>(() => {});

  const seconds = () => {
    const c = clockRef.current;
    return c.banked + (c.running ? (performance.now() - c.startedAt) / 1000 : 0);
  };

  const cleanup = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (tickRef.current) window.clearInterval(tickRef.current);
    rafRef.current = tickRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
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

      // Live sound level, so the doctor can see it's hearing them.
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        ctx.resume().catch(() => {});
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const draw = () => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += ((v - 128) / 128) ** 2;
          const rms = Math.sqrt(sum / buf.length);
          setLevel(clockRef.current.running ? Math.min(1, rms * 4) : 0);
          rafRef.current = requestAnimationFrame(draw);
        };
        draw();
      } catch {
        // The level bar is a nicety; recording works without it.
      }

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

  const stop = useCallback(() => {
    const r = recorderRef.current;
    if (!r || r.state === "inactive") return;
    clockRef.current.running = false;
    r.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: r.mimeType || "audio/webm" });
      chunksRef.current = [];
      recorderRef.current = null;
      cleanup();
      onDoneRef.current(blob, modeRef.current);
    };
    r.stop();
  }, [cleanup]);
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
            <div className={styles.levelFill} style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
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
              aria-label="Stop and process the recording"
            >
              <span className={styles.stopSquare} />
            </button>
            <span />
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

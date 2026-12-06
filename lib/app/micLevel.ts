// The live sound level on the recording sheet, read from the SAME
// MediaStream that MediaRecorder records.
//
// iPhone Safari (and Chrome on Android) only let an AudioContext run if it
// was started or resumed during a tap. The recording sheet asks for the
// microphone first (an await), which is no longer "during the tap", so a
// context made there starts "suspended" and the level stays flat. So the
// buttons that open the sheet call unlockAudio() in their tap handler, and
// the sheet reuses that one context.

let shared: AudioContext | null = null;

function newContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctx ? new Ctx() : null;
}

/** Call inside a tap or key press (before any await): creates/resumes the shared AudioContext. */
export function unlockAudio(): void {
  try {
    if (!shared || shared.state === "closed") shared = newContext();
    if (shared && shared.state !== "running") void shared.resume().catch(() => {});
  } catch {
    // The level bar is a nicety; recording works without it.
  }
}

/** The shared context (created now if no tap made one; it may then be suspended). */
export function audioContext(): AudioContext | null {
  if (!shared || shared.state === "closed") shared = newContext();
  return shared;
}

/** Silence → 0, normal speech → about 0.5–0.9, loud → 1. Uses decibels, so quiet voices still move the bar. */
export const FLOOR_DB = -60;
export const CEIL_DB = -12;
export function levelFromRms(rms: number): number {
  if (!(rms > 0)) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - FLOOR_DB) / (CEIL_DB - FLOOR_DB)));
}

/** At or above this level the microphone is hearing something (≈ −45 dB). */
export const HEARD_LEVEL = 0.3;

/**
 * "Can't hear you": true only when NO sound at all has been heard since
 * recording started, for `quietMs` of recording. Once anything has been
 * heard it never fires again, so pauses while dictating don't trigger it.
 */
export class NoSoundWatch {
  private since: number;
  private heard = false;
  constructor(private quietMs = 4000, now = 0) {
    this.since = now;
  }
  /** Call once per frame while recording. */
  update(level: number, now: number): boolean {
    if (level >= HEARD_LEVEL) this.heard = true;
    return !this.heard && now - this.since >= this.quietMs;
  }
  /**
   * While paused (or the level can't be read yet): the waiting time doesn't
   * count. Nothing changes once sound has been heard.
   */
  hold(now: number) {
    if (!this.heard) this.since = now;
  }
}

export type Meter = {
  /** Current level 0–1 (null if the audio context isn't running yet). */
  read(): number | null;
  /** Whether the context is running (false: needs a tap on iPhone). */
  running(): boolean;
  /** Try to start it (call inside a tap). */
  resume(): void;
  stop(): void;
};

/** Measures the level of `stream`, the stream being recorded. Null if the browser can't. */
export function createMeter(stream: MediaStream): Meter | null {
  const ctx = audioContext();
  if (!ctx) return null;
  try {
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0;
    // Safari only processes nodes that lead to the output: connect through
    // a muted gain so nothing is heard but the analyser keeps running.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(analyser);
    analyser.connect(mute);
    mute.connect(ctx.destination);

    const floats = typeof analyser.getFloatTimeDomainData === "function" ? new Float32Array(analyser.fftSize) : null;
    const bytes = new Uint8Array(analyser.fftSize);
    if (ctx.state !== "running") void ctx.resume().catch(() => {});

    return {
      read() {
        if (ctx.state !== "running") return null;
        let sum = 0;
        if (floats) {
          analyser.getFloatTimeDomainData(floats);
          for (let i = 0; i < floats.length; i++) sum += floats[i] * floats[i];
          return levelFromRms(Math.sqrt(sum / floats.length));
        }
        analyser.getByteTimeDomainData(bytes);
        for (let i = 0; i < bytes.length; i++) sum += ((bytes[i] - 128) / 128) ** 2;
        return levelFromRms(Math.sqrt(sum / bytes.length));
      },
      running: () => ctx.state === "running",
      resume() {
        if (ctx.state !== "running") void ctx.resume().catch(() => {});
      },
      stop() {
        for (const n of [source, analyser, mute]) {
          try {
            n.disconnect();
          } catch {
            // already disconnected
          }
        }
        // Let the phone release its audio session until the next recording.
        if (ctx.state === "running") void ctx.suspend().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

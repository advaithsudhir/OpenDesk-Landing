// Back-to-back ("rapid-fire") recording: the doctor reads several cases in a
// row without waiting for each to process. Each recording becomes its OWN case
// and goes through the normal pipeline independently — one failure never
// affects another, and no text is ever shared between cases. Pure logic here
// (no React, no network), so it can be tested on its own.

/** A run is capped so a slip of the finger can't start hundreds of cases. */
export const RAPID_MAX_CASES = 20;
/** At most this many recordings upload/process at once (gentle on the network). */
export const RAPID_CONCURRENCY = 3;
/** One try plus this-many-minus-one automatic retries when the upload fails. */
export const RAPID_MAX_ATTEMPTS = 3;

export type RapidStatus = "pending" | "processing" | "ready" | "attention" | "failed";

export type RapidJob = {
  /** Stable per-recording id; also the key the queue uses. Never reused. */
  id: string;
  /** 1-based position in the run, shown as "Case 3". */
  index: number;
  /** The report type chosen when THIS case was recorded (never changed after). */
  reportType: string;
  /** Filled once the case is created. */
  caseId: string | null;
  /** The biopsy number the pipeline heard (kept even when it couldn't be stored). */
  heardNumber: string | null;
  /** The auto number the run proposed for this recording (null = none / off). */
  autoNumber: string | null;
  /** True once the case was created with an un-spoken auto number to be checked. */
  autoNumbered: boolean;
  /** Short specimen label for the list ("thyroid nodule right lobe"). */
  specimenLabel: string | null;
  status: RapidStatus;
  /** A short line shown under the case in the session list. */
  note: string | null;
  /** The last upload error, if it ended failed. */
  error: string | null;
};

/** What the rapid create endpoint reports back for one case. */
export type RapidCreateResult = {
  case_id: string;
  /** null when no number could be stored (missing, or a duplicate kept out). */
  biopsy_no: string | null;
  /** The number the pipeline heard / the chosen number; set on a duplicate so the doctor sees which. */
  heard_number: string | null;
  flag: "missing" | "duplicate" | null;
  /** True when the stored number was an un-spoken auto number, to be checked. */
  auto_numbered?: boolean;
  /** Short specimen label for the list. */
  specimen_label?: string | null;
};

/**
 * Turns a create result into the status + note shown in the session list.
 * A missing or duplicate number needs the doctor's attention before review; an
 * auto-numbered case is ready to review but carries a "check" note until the
 * doctor confirms the number. The case always exists and is never merged.
 */
export function rapidOutcome(r: RapidCreateResult): {
  status: RapidStatus;
  note: string | null;
  heardNumber: string | null;
  autoNumbered: boolean;
} {
  if (r.flag === "missing") {
    return { status: "attention", note: "Number missing – add it before review", heardNumber: null, autoNumbered: false };
  }
  if (r.flag === "duplicate") {
    return {
      status: "attention",
      note: r.heard_number ? `Heard ${r.heard_number} – already used by another case` : "Duplicate number – check it before review",
      heardNumber: r.heard_number,
      autoNumbered: false,
    };
  }
  return {
    status: "ready",
    note: r.auto_numbered ? "Auto-numbered – check" : null,
    heardNumber: r.biopsy_no,
    autoNumbered: !!r.auto_numbered,
  };
}

/** How the session list summarises the whole run. */
export function rapidSummary(jobs: Pick<RapidJob, "status">[]): {
  total: number;
  processing: number;
  ready: number;
  attention: number;
  failed: number;
  /** Still uploading/processing (the page must stay open for these). */
  inFlight: number;
} {
  const count = (s: RapidStatus) => jobs.filter((j) => j.status === s).length;
  const processing = count("pending") + count("processing");
  return {
    total: jobs.length,
    processing,
    ready: count("ready"),
    attention: count("attention"),
    failed: count("failed"),
    inFlight: processing,
  };
}

type QueueItem<P> = { id: string; payload: P; attempts: number };

/**
 * A small background queue. Jobs are added as they are recorded and run a few
 * at a time, in the order they were added. `process` handles one job from its
 * OWN payload only; if it throws, the job is retried (to the back of the line,
 * so it never blocks the others) up to `maxAttempts`, then marked failed. One
 * job can never change another's result: callbacks are keyed by the job's id.
 */
export class RapidQueue<P, R> {
  private pending: QueueItem<P>[] = [];
  private active = 0;
  private idleWaiters: (() => void)[] = [];

  constructor(
    private readonly process: (id: string, payload: P) => Promise<R>,
    private readonly opts: {
      concurrency?: number;
      maxAttempts?: number;
      /** Decide whether a thrown error is worth retrying (default: always). */
      retryable?: (err: unknown) => boolean;
      onStart?: (id: string) => void;
      onDone?: (id: string, result: R) => void;
      onError?: (id: string, err: unknown) => void;
    } = {}
  ) {}

  add(id: string, payload: P): void {
    this.pending.push({ id, payload, attempts: 0 });
    this.pump();
  }

  /** Resolves once nothing is pending or in flight. */
  whenIdle(): Promise<void> {
    if (this.active === 0 && this.pending.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    const concurrency = this.opts.concurrency ?? RAPID_CONCURRENCY;
    while (this.active < concurrency && this.pending.length > 0) {
      const item = this.pending.shift()!;
      void this.run(item);
    }
    if (this.active === 0 && this.pending.length === 0) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  private async run(item: QueueItem<P>): Promise<void> {
    this.active++;
    this.opts.onStart?.(item.id);
    try {
      const result = await this.process(item.id, item.payload);
      this.opts.onDone?.(item.id, result);
    } catch (err) {
      const maxAttempts = this.opts.maxAttempts ?? RAPID_MAX_ATTEMPTS;
      const retryable = this.opts.retryable ?? (() => true);
      if (item.attempts + 1 < maxAttempts && retryable(err)) {
        // Back of the line: a stubborn upload never holds up the others.
        this.pending.push({ ...item, attempts: item.attempts + 1 });
      } else {
        this.opts.onError?.(item.id, err);
      }
    } finally {
      this.active--;
      this.pump();
    }
  }
}

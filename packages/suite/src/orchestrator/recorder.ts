/**
 * Append-only run record for a real in-game run.
 *
 * `current.txt` is the dataset the operator exports from the game; the
 * per-run summary is the small companion file. Both live on home under
 * `/data/runs/`, the only subdirectory the suite owns.
 *
 * C2: this module never deletes or truncates an existing game file. A new run
 * starts a fresh record with one overwrite (`mode "w"` on an empty string), and
 * retention is bounded before it is written by `logging.maxLines`. When the cap
 * is reached the recorder writes one marker line and stops for the rest of the
 * run; there is no rotation and no `rm`.
 *
 * Recording must never gate a decision: a failed write warns once, disables the
 * recorder, and returns normally.
 */
import type { Phase } from "./types.ts";

export const RUNS_DIR = "/data/runs";
export const CURRENT_RECORD_PATH = `${RUNS_DIR}/current.txt`;
export const RECORD_CAP_EVENT = "record_cap_reached";

export type ThresholdValue = string | number | boolean;

/** The narrow file surface the recorder needs. Both NS and the fake support it. */
export interface RecorderIo {
  write(path: string, data: string, mode?: "w" | "a"): void;
  /** Optional: when present, the recorder verifies the file was actually created. */
  fileExists?(path: string, host?: string): boolean;
  /** Optional in-game warning sink; tests may omit it. */
  tprint?(...args: unknown[]): void;
}

export interface RecorderOptions {
  readonly runId: string;
  /** Total lines `current.txt` may hold for this run, including the cap marker. */
  readonly maxLines: number;
  readonly now: () => number;
}

/** One recorded tick, phase change, or action outcome. `t` is added at write time. */
export interface RecorderEntry {
  readonly tick: number;
  readonly phase: Phase;
  readonly decision: string;
  readonly action: string;
  readonly outcome: string;
  readonly money: number;
  readonly hacking: number;
  readonly homeRam: number;
  readonly target?: string;
  readonly rule?: string;
  readonly threshold?: Readonly<Record<string, ThresholdValue>>;
  readonly error?: string;
  /** Present on orchestrator events (`phaseChanged`, `exception`, ...). */
  readonly event?: string;
  /** Present on `augmentationInstalled` events. */
  readonly names?: readonly string[];
}

export interface RunSummary {
  readonly runId: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly bitnode: string;
  readonly phaseReached: Phase;
  readonly augmentationsInstalled: readonly string[];
  readonly daedalusInvited: boolean;
  readonly peakIncomePerSec: number;
  readonly crashes: number;
  readonly ticks: number;
}

/** The caller supplies the facts; the recorder supplies the run id and path. */
export type RunSummaryInput = Omit<RunSummary, "runId">;

export interface Recorder {
  /** Append one entry. Never throws; after a failure it becomes a no-op. */
  record(entry: RecorderEntry): void;
  /** Overwrite (never delete) `/data/runs/<runId>.summary.json`. */
  writeSummary(summary: RunSummaryInput): boolean;
  /** True once the cap marker was written; recording is then permanently off. */
  readonly capped: boolean;
  readonly warnings: readonly string[];
}

export function summaryPath(runId: string): string {
  return `${RUNS_DIR}/${runId}.summary.json`;
}

export function createRecorder(ns: RecorderIo, options: RecorderOptions): Recorder {
  const warnings: string[] = [];
  let lines = 0;
  let capped = false;
  let disabled = false;

  const warnOnce = (message: string): void => {
    if (warnings.includes(message)) {
      return;
    }
    warnings.push(message);
    try {
      ns.tprint?.(`[recorder] ${message}`);
    } catch {
      // A failing warning sink must not turn a recording failure into a crash.
    }
  };

  const disable = (message: string): void => {
    warnOnce(message);
    disabled = true;
  };

  // A new run begins a fresh record with a single overwrite. This is an
  // overwrite, not a deletion: the previous bytes are replaced atomically by
  // the game's write, and no file is removed.
  try {
    ns.write(CURRENT_RECORD_PATH, "", "w");
    // The game only accepts .txt/.json/.css text files and may reject a write
    // without throwing; verify the file actually exists before trusting it.
    if (ns.fileExists !== undefined && !ns.fileExists(CURRENT_RECORD_PATH, "home")) {
      disable(
        `record: ${CURRENT_RECORD_PATH} was not created (text files must end .txt/.json/.css); recording disabled`,
      );
    }
  } catch {
    disable(`record: cannot start ${CURRENT_RECORD_PATH}; recording disabled`);
  }

  const stopAtCap = (): void => {
    try {
      ns.write(CURRENT_RECORD_PATH, `${JSON.stringify({ event: RECORD_CAP_EVENT })}\n`, "a");
    } catch {
      warnOnce(`record: write of ${RECORD_CAP_EVENT} failed; recording disabled`);
    } finally {
      capped = true;
      disabled = true;
    }
  };

  const record = (entry: RecorderEntry): void => {
    if (disabled) {
      return;
    }
    // Appending this entry would reach maxLines, so spend the final line on the
    // cap marker instead and stop permanently.
    if (lines + 1 >= options.maxLines) {
      stopAtCap();
      return;
    }
    try {
      ns.write(CURRENT_RECORD_PATH, `${JSON.stringify({ t: options.now(), ...entry })}\n`, "a");
      lines += 1;
    } catch {
      disable(`record: append to ${CURRENT_RECORD_PATH} failed; recording disabled`);
    }
  };

  const writeSummary = (summary: RunSummaryInput): boolean => {
    try {
      ns.write(
        summaryPath(options.runId),
        `${JSON.stringify({ runId: options.runId, ...summary })}\n`,
        "w",
      );
      return true;
    } catch {
      warnOnce(`record: cannot write summary for ${options.runId}`);
      return false;
    }
  };

  return {
    record,
    writeSummary,
    get capped() {
      return capped;
    },
    get warnings() {
      return warnings;
    },
  };
}

/**
 * Types for `tools/ingest-run.mjs`, which is plain JavaScript so it can run
 * without the workspace toolchain. Tests import the same pure functions.
 */

export interface IngestPhase {
  readonly phase: string;
  readonly tick: number;
}

export interface IngestMoneyCurve {
  readonly first: number | null;
  readonly last: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

export interface IngestDivergence {
  readonly tick: number;
  readonly real: { readonly phase: string; readonly money: number };
  readonly simulation: { readonly phase: string; readonly money: number };
  readonly previousTick: number | null;
  readonly previousDecision: string | null;
  readonly previousAction: string | null;
}

export interface IngestReport {
  readonly ticks: number;
  readonly phases: readonly IngestPhase[];
  readonly money: IngestMoneyCurve;
  readonly augmentationsInstalled: readonly string[];
  readonly crashes: number;
  readonly capReached: boolean;
  readonly simulationProvided: boolean;
  readonly divergence: IngestDivergence | null;
}

export class IngestError extends Error {}

export function ingestRun(input: {
  readonly ndjsonText: string;
  readonly simulation?: unknown;
}): IngestReport;

export function formatReport(report: IngestReport): string;

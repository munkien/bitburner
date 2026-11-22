/**
 * Pure auto-tuning for the stock entry policy (spec § 7.7).
 *
 * The module has no `ns`, no clock and no mutable state: it takes the durable
 * tuning map, a closed-trade sample and the validated config and returns the
 * next map plus at most one human-readable log line per adjusted symbol. The
 * caller owns persistence (`ledger.stocks.tuning`); `execute.ts`/`strategy.ts`
 * never write the market here.
 *
 * Pinned rules:
 *
 * - `realizedEdge` of one closed trade is the signed return on the entry price:
 *   `(exit - entry) / entry` for a long, `(entry - exit) / entry` for a short.
 * - `edge <- alpha * realizedEdge + (1 - alpha) * previousEdge`, starting at 0.
 * - One adjustment per symbol per stock cycle. If `|edge| >= threshold` the
 *   threshold moves down by 5% of its allowed range and `minFraction` moves up
 *   by 5% of its allowed range; otherwise both move the other way.
 * - Every value is clamped to the configured bounds. Tuning never touches a cap,
 *   the reserve or a loss limit: it only returns the tuning map.
 * - The map is pruned to the 200 most recently updated symbols.
 * - Every actual threshold/minFraction change logs exactly one before/after
 *   line; a sample that hits a clamp updates the edge/sample count without a
 *   spurious "change" line.
 */

import type { Config } from "../config/types.ts";
import type { StocksLedger, TuningState } from "./types.ts";

/** The durable per-symbol tuning map under `ledger.stocks.tuning`. */
export type TuningMap = StocksLedger["tuning"];

/** Maximum symbols retained in the durable tuning map (spec § 6). */
export const MAX_TUNING_SYMBOLS = 200;

/** One 5%-of-range step per adjustment (spec § 7.7). */
const STEP_FRACTION = 0.05;

/** One closed trade's realized edge, positive when the trade won. */
export interface TuningSample {
  readonly symbol: string;
  /** Signed return on the entry price: positive is a win. */
  readonly realizedEdge: number;
}

/** The result of applying zero or more closed-trade samples. */
export interface TuningUpdate {
  /** The next durable map; callers persist it under `ledger.stocks.tuning`. */
  readonly tuning: TuningMap;
  /** True when a sample was recorded (edge/samples/updatedAt moved). */
  readonly changed: boolean;
  /** True when a threshold or minFraction step actually moved. */
  readonly adjusted: boolean;
  /** One line per adjusted symbol, with the rule and before/after numbers. */
  readonly logs: readonly string[];
}

/** Nothing happened: used when tuning is disabled or every sample is invalid. */
const UNCHANGED: Omit<TuningUpdate, "tuning"> = {
  changed: false,
  adjusted: false,
  logs: [],
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** Keep log lines readable: no binary floating-point tails in the numbers. */
function roundedForLog(value: number): number {
  return Number.parseFloat(value.toFixed(6));
}

/**
 * The realized edge of one closed trade from its entry and exit prices
 * (spec § 7.7). Positive is a win for both sides. Invalid prices yield
 * `undefined` rather than a fabricated zero (Iron Law 7).
 */
export function realizedEdge(
  side: "long" | "short",
  entryPrice: number,
  exitPrice: number,
): number | undefined {
  if (!finitePositive(entryPrice) || !Number.isFinite(exitPrice)) {
    return undefined;
  }
  const edge =
    side === "long" ? (exitPrice - entryPrice) / entryPrice : (entryPrice - exitPrice) / entryPrice;
  return Number.isFinite(edge) ? edge : undefined;
}

/**
 * One EWMA step. A symbol with no history starts at 0; a non-finite previous
 * value is treated as 0 so a corrupt ledger cannot poison the average.
 */
export function ewmaEdge(previousEdge: number, sampleEdge: number, alpha: number): number {
  const previous = Number.isFinite(previousEdge) ? previousEdge : 0;
  if (!Number.isFinite(sampleEdge) || !Number.isFinite(alpha)) {
    return previous;
  }
  const weight = clamp(alpha, 0, 1);
  return weight * sampleEdge + (1 - weight) * previous;
}

export interface TuningStepSizes {
  readonly threshold: number;
  readonly minFraction: number;
}

/**
 * `5% of the allowed range`: the threshold range is
 * `maxThreshold - minThreshold`, the fraction range is
 * `minFractionCeiling - minFractionFloor` (spec § 7.7). Never negative.
 */
export function tuningStepSizes(config: Config): TuningStepSizes {
  const thresholdRange = config.stocks.tuning.maxThreshold - config.stocks.tuning.minThreshold;
  const fractionRange =
    config.stocks.tuning.minFractionCeiling - config.stocks.tuning.minFractionFloor;
  return {
    threshold: (Number.isFinite(thresholdRange) ? Math.max(0, thresholdRange) : 0) * STEP_FRACTION,
    minFraction: (Number.isFinite(fractionRange) ? Math.max(0, fractionRange) : 0) * STEP_FRACTION,
  };
}

/** Clamp a persisted threshold to the configured tuning bounds. */
function thresholdWithin(state: TuningState, config: Config): number {
  const fallback = config.stocks.entryThreshold;
  const value = finite(state.threshold) ? state.threshold : fallback;
  return clamp(value, config.stocks.tuning.minThreshold, config.stocks.tuning.maxThreshold);
}

/** Clamp a persisted minFraction to the configured tuning bounds. */
function fractionWithin(state: TuningState, config: Config): number {
  const fallback = config.stocks.minFraction;
  const value = finite(state.minFraction) ? state.minFraction : fallback;
  return clamp(
    value,
    config.stocks.tuning.minFractionFloor,
    config.stocks.tuning.minFractionCeiling,
  );
}

function normalised(existing: TuningState | undefined, config: Config, now: number): TuningState {
  const seed: TuningState = existing ?? {
    edge: 0,
    threshold: config.stocks.entryThreshold,
    minFraction: config.stocks.minFraction,
    samples: 0,
    updatedAt: now,
  };
  return {
    edge: finite(seed.edge) ? seed.edge : 0,
    threshold: thresholdWithin(seed, config),
    minFraction: fractionWithin(seed, config),
    samples: finite(seed.samples) && seed.samples >= 0 ? Math.floor(seed.samples) : 0,
    updatedAt: finite(seed.updatedAt) ? seed.updatedAt : now,
  };
}

/**
 * Prune the durable map to the `limit` most recently updated symbols. Ties are
 * broken by symbol so two runs over the same ledger produce identical output.
 * The retained map is rebuilt in symbol order for deterministic serialisation.
 */
export function pruneTuning(tuning: TuningMap, limit: number = MAX_TUNING_SYMBOLS): TuningMap {
  const entries = Object.entries(tuning);
  const keep = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MAX_TUNING_SYMBOLS;
  if (entries.length <= keep) {
    return tuning;
  }
  const sorted = [...entries].sort(
    ([leftSymbol, left], [rightSymbol, right]) =>
      left.updatedAt - right.updatedAt || leftSymbol.localeCompare(rightSymbol),
  );
  const retained = sorted.slice(sorted.length - keep);
  const result: Record<string, TuningState> = {};
  for (const [symbol, state] of retained.sort(([left], [right]) => left.localeCompare(right))) {
    result[symbol] = state;
  }
  return result;
}

interface SymbolAdjustment {
  readonly state: TuningState;
  readonly adjusted: boolean;
  readonly log?: string;
}

/**
 * Apply all of one symbol's samples for this stock cycle, then make at most one
 * threshold/minFraction adjustment from the resulting EWMA (spec § 7.7). The
 * pre-step values are used for the gate comparison, so the rule is stable
 * within a cycle.
 */
function adjustSymbol(
  symbol: string,
  existing: TuningState | undefined,
  realizedEdges: readonly number[],
  config: Config,
  now: number,
): SymbolAdjustment {
  const previous = normalised(existing, config, now);
  let edge = previous.edge;
  let recorded = 0;
  for (const sample of realizedEdges) {
    if (!Number.isFinite(sample)) {
      continue;
    }
    edge = ewmaEdge(edge, sample, config.stocks.tuning.ewmaAlpha);
    recorded += 1;
  }
  if (recorded === 0) {
    return { state: previous, adjusted: false };
  }

  const beforeThreshold = previous.threshold;
  const beforeFraction = previous.minFraction;
  const steps = tuningStepSizes(config);
  const improved = Math.abs(edge) >= beforeThreshold;
  const nextThreshold = improved
    ? clamp(
        beforeThreshold - steps.threshold,
        config.stocks.tuning.minThreshold,
        config.stocks.tuning.maxThreshold,
      )
    : clamp(
        beforeThreshold + steps.threshold,
        config.stocks.tuning.minThreshold,
        config.stocks.tuning.maxThreshold,
      );
  const nextFraction = improved
    ? clamp(
        beforeFraction + steps.minFraction,
        config.stocks.tuning.minFractionFloor,
        config.stocks.tuning.minFractionCeiling,
      )
    : clamp(
        beforeFraction - steps.minFraction,
        config.stocks.tuning.minFractionFloor,
        config.stocks.tuning.minFractionCeiling,
      );
  const adjusted =
    Math.abs(nextThreshold - beforeThreshold) > 0 || Math.abs(nextFraction - beforeFraction) > 0;
  const samples = previous.samples + recorded;
  const state: TuningState = {
    edge,
    threshold: nextThreshold,
    minFraction: nextFraction,
    samples,
    updatedAt: now,
  };
  const rule = improved ? "lower-gate" : "raise-gate";
  const log = adjusted
    ? `stocks: tuning symbol=${symbol} rule=${rule} edge=${roundedForLog(edge)} ` +
      `samples=${samples} threshold=${roundedForLog(beforeThreshold)}->` +
      `${roundedForLog(nextThreshold)} minFraction=${roundedForLog(beforeFraction)}->` +
      `${roundedForLog(nextFraction)}`
    : undefined;
  return { state, ...(log === undefined ? {} : { log }), adjusted };
}

/**
 * Apply closed-trade samples. Samples are grouped per symbol so a cycle that
 * closes both sides of one symbol still makes one adjustment for it; the log
 * line carries that symbol's name.
 *
 * The return value is the complete next map (already pruned). The input is
 * never mutated. When `stocks.tuning.enabled` is false the map is returned
 * unchanged: no learning and no log.
 */
export function applyTuningSamples(
  tuning: TuningMap,
  config: Config,
  samples: readonly TuningSample[],
  now: number,
): TuningUpdate {
  if (!config.stocks.tuning.enabled) {
    return { tuning, ...UNCHANGED };
  }
  const grouped = new Map<string, number[]>();
  for (const sample of samples) {
    if (typeof sample.symbol !== "string" || sample.symbol.length === 0) {
      continue;
    }
    if (!Number.isFinite(sample.realizedEdge)) {
      continue;
    }
    const edges = grouped.get(sample.symbol) ?? [];
    edges.push(sample.realizedEdge);
    grouped.set(sample.symbol, edges);
  }
  if (grouped.size === 0) {
    return { tuning, ...UNCHANGED };
  }

  const next: Record<string, TuningState> = { ...tuning };
  const logs: string[] = [];
  let changed = false;
  let adjusted = false;
  for (const symbol of [...grouped.keys()].sort((left, right) => left.localeCompare(right))) {
    const result = adjustSymbol(symbol, tuning[symbol], grouped.get(symbol) ?? [], config, now);
    if (result.state.samples === tuning[symbol]?.samples) {
      continue;
    }
    changed = true;
    adjusted = adjusted || result.adjusted;
    next[symbol] = result.state;
    if (result.log !== undefined) {
      logs.push(result.log);
    }
  }
  if (!changed) {
    return { tuning, ...UNCHANGED };
  }
  return {
    tuning: pruneTuning(next),
    changed,
    adjusted,
    logs,
  };
}

/** Convenience wrapper for exactly one closed trade. */
export function applyTuningSample(
  tuning: TuningMap,
  config: Config,
  sample: TuningSample,
  now: number,
): TuningUpdate {
  return applyTuningSamples(tuning, config, [sample], now);
}

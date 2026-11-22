/**
 * The pure stock strategy.
 *
 * Same observation, config and ledger always produce the same decision. There
 * is no `ns`, no clock and no module state here; `execute.ts` is the only trade
 * writer and `observe.ts` the only reader. `access.ts` only buys access tiers.
 *
 * Scope of this file is spec § 7.2 (viability), § 7.3 (allocation) and the
 * tuned-threshold lookup from § 7.7. Exit and halt *evaluation* land in S5;
 * this module only honours an already-persisted portfolio halt so a halted
 * portfolio can never open a new position.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve } from "../orchestrator/budget.ts";
import { normalizeStocksLedger } from "./types.ts";
import { realizedEdge } from "./tuning.ts";
import type {
  StockAction,
  StockDecision,
  StockDecisionNote,
  StockDecisionOptions,
  StockObservation,
  StockPortfolio,
  StockPosition,
  StockQuote,
  StocksLedger,
} from "./types.ts";

/** Forecast 0.5 is neutral; `edge = forecast - 0.5` (spec § 7.2). */
const FORECAST_NEUTRAL = 0.5;
/**
 * The gate is inclusive (`|edge| >= threshold`), but decimal forecasts such as
 * 0.60 are not exactly representable: `0.60 - 0.5` is a hair below 0.10. Absorb
 * only that representation error; it never admits a genuine below-threshold
 * signal.
 */
const EDGE_TOLERANCE = Number.EPSILON * 16;

interface ViableCandidate {
  readonly quote: StockQuote;
  readonly edge: number;
  readonly side: "long" | "short";
  readonly threshold: number;
  /** Shares still buyable: `maxShares - longShares - shortShares`. */
  readonly remainingCapacity: number;
}

interface PositionPair {
  readonly longShares: number;
  readonly shortShares: number;
  readonly longAvgPrice: number;
  readonly shortAvgPrice: number;
}

const ZERO_POSITION: PositionPair = {
  longShares: 0,
  shortShares: 0,
  longAvgPrice: 0,
  shortAvgPrice: 0,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function positionsBySymbol(observation: StockObservation): Map<string, PositionPair> {
  const positions = new Map<string, PositionPair>();
  for (const position of observation.positions) {
    positions.set(position.symbol, position);
  }
  return positions;
}

function positionFor(positions: ReadonlyMap<string, PositionPair>, symbol: string): PositionPair {
  return positions.get(symbol) ?? ZERO_POSITION;
}

/** Mark-to-market capital already committed to open long and short exposure. */
function committedPositionValue(
  observation: StockObservation,
  quotes: ReadonlyMap<string, StockQuote>,
): number {
  let committed = 0;
  for (const position of observation.positions) {
    const quote = quotes.get(position.symbol);
    const mark = quote?.price;
    const longMark =
      typeof mark === "number" && Number.isFinite(mark) && mark > 0
        ? mark
        : finiteOr(position.longAvgPrice, 0);
    const shortMark =
      typeof mark === "number" && Number.isFinite(mark) && mark > 0
        ? mark
        : finiteOr(position.shortAvgPrice, 0);
    committed += position.longShares * longMark + position.shortShares * shortMark;
  }
  // Guard against NaN leaking from a malformed observation.
  return Number.isFinite(committed) ? committed : 0;
}

/** The symbol's tuned threshold, or the configured default when absent. */
export function tunedThreshold(
  symbol: string,
  config: Pick<Config, "stocks">,
  ledger: StocksLedger,
): number {
  const tuned = ledger.tuning[symbol]?.threshold;
  if (typeof tuned === "number" && Number.isFinite(tuned) && tuned >= 0) {
    // A persisted value may predate a config change; clamp it to the current
    // tuning bounds so no ledger can widen the gate beyond configured policy.
    return Math.min(
      Math.max(tuned, config.stocks.tuning.minThreshold),
      config.stocks.tuning.maxThreshold,
    );
  }
  return config.stocks.entryThreshold;
}

/**
 * The symbol's tuned `minFraction`, or the configured default when absent.
 *
 * Auto-tuning may lower this toward `tuning.minFractionFloor` or raise it toward
 * `tuning.minFractionCeiling`; either way the hard per-symbol ceiling
 * (`stocks.maxFraction`) still binds, so learning can never widen a cap.
 */
export function tunedMinFraction(
  symbol: string,
  config: Pick<Config, "stocks">,
  ledger: StocksLedger,
): number {
  const tuned = ledger.tuning[symbol]?.minFraction;
  if (typeof tuned === "number" && Number.isFinite(tuned) && tuned >= 0) {
    // Clamp a persisted value to both the tuning bounds and the hard fraction
    // cap. Learning may raise the floor toward the ceiling, never past it, and
    // a stale out-of-bounds value cannot widen the per-symbol cap.
    const ceiling = Math.min(config.stocks.maxFraction, config.stocks.tuning.minFractionCeiling);
    return Math.min(Math.max(tuned, config.stocks.tuning.minFractionFloor), ceiling);
  }
  return config.stocks.minFraction;
}

function viableCandidates(
  observation: StockObservation,
  config: Pick<Config, "stocks">,
  ledger: StocksLedger,
  positions: ReadonlyMap<string, PositionPair>,
): ViableCandidate[] {
  const candidates: ViableCandidate[] = [];
  for (const quote of observation.quotes) {
    // Spec § 7.2: V is the *signal* filter only — a present forecast,
    // |edge| >= the tuned threshold, maxShares > 0, price > 0, side permitted.
    // The execution price (ask/bid) is deliberately NOT part of V: a signal-
    // viable quote whose book is momentarily zero still counts towards |V|, so
    // it cannot shrink |V| and silently widen every other symbol's capFraction.
    // Orderability (finite entry price, remaining capacity) is checked in the
    // entry pass, where each rejected symbol gets a note.
    if (quote.forecast === null || !Number.isFinite(quote.forecast)) {
      continue;
    }
    const edge = quote.forecast - FORECAST_NEUTRAL;
    if (!Number.isFinite(quote.price) || quote.price <= 0) {
      continue;
    }
    if (!Number.isFinite(quote.maxShares) || quote.maxShares <= 0) {
      continue;
    }
    const side: "long" | "short" = edge > 0 ? "long" : "short";
    if (side === "short" && observation.shortsDisabled) {
      continue;
    }
    const threshold = tunedThreshold(quote.symbol, config, ledger);
    if (Math.abs(edge) + EDGE_TOLERANCE < threshold) {
      continue;
    }
    const position = positionFor(positions, quote.symbol);
    // Remaining capacity is *not* part of V either (it decides orderability in
    // the entry pass), so a symbol already at its cap still counts towards |V|
    // and the capFraction split.
    const room = quote.maxShares - position.longShares - position.shortShares;
    const remainingCapacity = Number.isFinite(room) ? Math.max(0, Math.floor(room)) : 0;
    candidates.push({ quote, edge, side, threshold, remainingCapacity });
  }
  // Deterministic priority: strongest signal first, symbol breaks ties.
  return candidates.sort(
    (left, right) =>
      Math.abs(right.edge) - Math.abs(left.edge) ||
      left.quote.symbol.localeCompare(right.quote.symbol),
  );
}

function affordableShares(budget: number, commission: number, sizingPrice: number): number {
  if (
    !Number.isFinite(budget) ||
    budget <= 0 ||
    !Number.isFinite(sizingPrice) ||
    sizingPrice <= 0 ||
    !Number.isFinite(commission) ||
    commission < 0
  ) {
    return 0;
  }
  const budgetAfterCommission = budget - commission;
  if (budgetAfterCommission <= 0) {
    return 0;
  }
  return Math.max(0, Math.floor(budgetAfterCommission / sizingPrice));
}

/**
 * Convert a candidate into an integer share count that respects, in order:
 * the per-symbol budget, the remaining symbol capacity, the shared reserve,
 * and the commission. v3.0.1 refuses an oversized order, so this must never
 * emit one and then hope the game clips it.
 */
function targetShares(
  candidate: ViableCandidate,
  budget: number,
  commission: number,
  sizingPrice: number,
): number {
  const affordable = affordableShares(budget, commission, sizingPrice);
  return Math.max(0, Math.min(affordable, candidate.remainingCapacity));
}

/**
 * Limit entries are long-only and marketable (spec § 7.6).
 *
 * A long `Limit Buy Order` is placed at the current ask so it fills immediately
 * at the ask; the reservation (`shares × ask + commission`) is therefore exact.
 * No order may rest across ticks: a resting long could fill at an ask above its
 * limit reservation, and a short limit buy is an unbounded stop-buy that could
 * breach the reserve. Shorts always use the market `buyShort` path.
 */
function limitPriceFor(candidate: ViableCandidate, observation: StockObservation): number | null {
  if (observation.orderBookDisabled || candidate.side !== "long") {
    return null;
  }
  const price = candidate.quote.ask;
  return Number.isFinite(price) && price > 0 ? price : null;
}

type ExitAction = Extract<StockAction, { kind: "exitLong" | "exitShort" }>;

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** The live mark for a position, or undefined when the quote is unreadable. */
function liveMark(quote: StockQuote | undefined): number | undefined {
  return quote !== undefined && finitePositive(quote.price) ? quote.price : undefined;
}

/** Which sides of a symbol this cycle's exits close (full-position exits). */
interface ClosedSides {
  readonly long: boolean;
  readonly short: boolean;
}

/**
 * Signed unrealized P&L for one open position (spec § 7.4). A side that this
 * cycle's exit closes is excluded: its P&L has moved to realized, so counting
 * it again would double the loss and could trip the halt too early.
 */
function unrealizedPnl(
  position: StockPosition,
  quote: StockQuote | undefined,
  closed: ClosedSides,
): number {
  const mark = liveMark(quote);
  let pnl = 0;
  if (!closed.long && position.longShares > 0 && finitePositive(position.longAvgPrice)) {
    pnl += ((mark ?? position.longAvgPrice) - position.longAvgPrice) * position.longShares;
  }
  if (!closed.short && position.shortShares > 0 && finitePositive(position.shortAvgPrice)) {
    pnl += (position.shortAvgPrice - (mark ?? position.shortAvgPrice)) * position.shortShares;
  }
  return Number.isFinite(pnl) ? pnl : 0;
}

/** Long when the loss has reached the limit, never before it (inclusive). */
function lossReached(loss: number, entryValue: number, limit: number): boolean {
  if (!Number.isFinite(loss) || !finitePositive(entryValue)) {
    return false;
  }
  const threshold = limit * entryValue;
  // Absorb only floating-point representation error, never a genuine loss
  // below the configured limit.
  const tolerance = Math.abs(entryValue) * Number.EPSILON * 16;
  return loss + tolerance >= threshold;
}

/**
 * Forecast reversal and per-position loss exits (spec § 7.4). Exits are
 * evaluated before the halt and the allocation rules and are never blocked by
 * either: closing exposure is always allowed.
 */
function planExits(
  config: Config,
  ledger: StocksLedger,
  positions: ReadonlyMap<string, PositionPair>,
  quotes: ReadonlyMap<string, StockQuote>,
): ExitAction[] {
  const exits: ExitAction[] = [];
  const lossLimit = config.stocks.perPositionLossLimit;
  const symbols = [...positions.keys()].sort((left, right) => left.localeCompare(right));

  for (const symbol of symbols) {
    const position = positionFor(positions, symbol);
    const quote = quotes.get(symbol);
    const threshold = tunedThreshold(symbol, config, ledger);
    const price = quote?.price ?? Number.NaN;
    const forecast = quote?.forecast ?? null;
    const edge =
      forecast !== null && Number.isFinite(forecast) ? forecast - FORECAST_NEUTRAL : null;

    if (position.longShares > 0) {
      const entryValue = position.longShares * position.longAvgPrice;
      const loss = finitePositive(price)
        ? (position.longAvgPrice - price) * position.longShares
        : Number.NaN;
      const reversed = edge !== null && edge <= -threshold + EDGE_TOLERANCE;
      const stopped = lossReached(loss, entryValue, lossLimit);
      if ((reversed || stopped) && finitePositive(price)) {
        const reasons: string[] = [];
        if (reversed && edge !== null) {
          reasons.push(`forecast reversed (edge ${edge.toFixed(4)} <= -${threshold})`);
        }
        if (stopped) {
          reasons.push(
            `per-position loss ${loss} >= limit ${lossLimit * entryValue} ` +
              `(${((loss / entryValue) * 100).toFixed(2)}% of entry)`,
          );
        }
        exits.push({
          kind: "exitLong",
          symbol,
          shares: position.longShares,
          reason: reasons.join("; "),
          realizedPnl:
            Number.isFinite(position.longAvgPrice) && finitePositive(price)
              ? (price - position.longAvgPrice) * position.longShares
              : 0,
        });
      }
    }

    if (position.shortShares > 0) {
      const entryValue = position.shortShares * position.shortAvgPrice;
      const loss = finitePositive(price)
        ? (price - position.shortAvgPrice) * position.shortShares
        : Number.NaN;
      const reversed = edge !== null && edge >= threshold - EDGE_TOLERANCE;
      const stopped = lossReached(loss, entryValue, lossLimit);
      if ((reversed || stopped) && finitePositive(price)) {
        const reasons: string[] = [];
        if (reversed && edge !== null) {
          reasons.push(`forecast reversed (edge ${edge.toFixed(4)} >= ${threshold})`);
        }
        if (stopped) {
          reasons.push(
            `per-position loss ${loss} >= limit ${lossLimit * entryValue} ` +
              `(${((loss / entryValue) * 100).toFixed(2)}% of entry)`,
          );
        }
        exits.push({
          kind: "exitShort",
          symbol,
          shares: position.shortShares,
          reason: reasons.join("; "),
          realizedPnl:
            Number.isFinite(position.shortAvgPrice) && finitePositive(price)
              ? (position.shortAvgPrice - price) * position.shortShares
              : 0,
        });
      }
    }
  }

  return exits;
}

/** Cash + marked position value at the first evaluation with TIX access. */
function deriveStartValue(
  observation: StockObservation,
  positions: ReadonlyMap<string, PositionPair>,
  quotes: ReadonlyMap<string, StockQuote>,
): number | undefined {
  if (!Number.isFinite(observation.balance)) {
    return undefined;
  }
  let value = observation.balance;
  for (const [symbol, position] of positions) {
    const mark = liveMark(quotes.get(symbol));
    const longMark = mark ?? (finitePositive(position.longAvgPrice) ? position.longAvgPrice : 0);
    const shortMark = mark ?? (finitePositive(position.shortAvgPrice) ? position.shortAvgPrice : 0);
    value += position.longShares * longMark + position.shortShares * shortMark;
  }
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Evaluate (set or clear) the portfolio halt after this cycle's exits
 * (spec § 7.3/§ 7.4): realized P&L includes the exits just planned, unrealized
 * P&L marks the remaining book. A BitNode reset restarts the baseline.
 */
function evaluatePortfolio(
  observation: StockObservation,
  config: Config,
  ledger: StocksLedger,
  positions: ReadonlyMap<string, PositionPair>,
  quotes: ReadonlyMap<string, StockQuote>,
  exits: readonly ExitAction[],
  realizedDelta: number,
  options: StockDecisionOptions,
): StockPortfolio | undefined {
  const reset = options.bitnodeComplete === true;
  const previous = reset ? undefined : ledger.portfolio;
  const startValue =
    previous !== undefined && Number.isFinite(previous.startValue) && previous.startValue >= 0
      ? previous.startValue
      : deriveStartValue(observation, positions, quotes);
  if (startValue === undefined) {
    return previous;
  }

  const previousRealized =
    previous !== undefined && Number.isFinite(previous.realizedPnl) ? previous.realizedPnl : 0;
  const realizedPnl = previousRealized + realizedDelta;
  const closedLong = new Set(
    exits.filter((exit) => exit.kind === "exitLong").map((exit) => exit.symbol),
  );
  const closedShort = new Set(
    exits.filter((exit) => exit.kind === "exitShort").map((exit) => exit.symbol),
  );
  let unrealized = 0;
  for (const [symbol, position] of positions) {
    unrealized += unrealizedPnl(
      {
        symbol,
        longShares: position.longShares,
        longAvgPrice: position.longAvgPrice,
        shortShares: position.shortShares,
        shortAvgPrice: position.shortAvgPrice,
      },
      quotes.get(symbol),
      { long: closedLong.has(symbol), short: closedShort.has(symbol) },
    );
  }

  const totalPnl = realizedPnl + unrealized;
  const lossLimit = config.stocks.portfolioLossLimit;
  const lossThreshold = startValue * lossLimit;
  let haltedAt = previous?.haltedAt ?? null;
  if (finitePositive(lossThreshold) && totalPnl <= -lossThreshold) {
    haltedAt = haltedAt ?? observation.now;
  } else if (totalPnl >= 0) {
    haltedAt = null;
  }

  return { startValue, realizedPnl, haltedAt };
}

/**
 * A fresh portfolio baseline for a new BitNode: the current cash plus any
 * marked exposure, zero realized P&L and no halt. Emitted for every access
 * tier, so an old BitNode's baseline/halt can never leak into the new one
 * before the access ladder climbs back to TIX/4S.
 */
function resetPortfolio(
  observation: StockObservation,
  positions: ReadonlyMap<string, PositionPair>,
  quotes: ReadonlyMap<string, StockQuote>,
): StockPortfolio | undefined {
  const startValue = deriveStartValue(observation, positions, quotes);
  if (startValue === undefined) {
    return undefined;
  }
  return { startValue, realizedPnl: 0, haltedAt: null };
}

function halted(portfolio: StockPortfolio | undefined): boolean {
  return portfolio !== undefined && portfolio.haltedAt !== null;
}

/**
 * Decide one stock update.
 *
 * Deterministic cycle (spec § 7.3): exits (market) -> realized P&L -> halt
 * evaluation -> entries only when not halted. Exits are never gated by the
 * allocation rule, the shared reserve or the halt.
 */
export function decideStocks(
  observation: StockObservation,
  config: Config,
  ledgerInput: StocksLedger,
  options: StockDecisionOptions = {},
): StockDecision {
  // Spec §6 allows a partial durable ledger (any field optional). Normalise it
  // once here so every derived-default collection is safe to read; decision,
  // execution and the status summary all share this normaliser.
  const ledger = normalizeStocksLedger(ledgerInput);
  const reset = options.bitnodeComplete === true;
  const positions = positionsBySymbol(observation);
  const quotes = new Map(observation.quotes.map((quote) => [quote.symbol, quote]));
  // Expected edge per symbol at decision time, carried to the executor's C3
  // order lines. A null forecast is absent, not zero.
  const edges: Record<string, number> = {};
  for (const quote of observation.quotes) {
    if (quote.forecast !== null && Number.isFinite(quote.forecast)) {
      edges[quote.symbol] = quote.forecast - FORECAST_NEUTRAL;
    }
  }
  const hasEdges = Object.keys(edges).length > 0;
  // Realized edge per planned exit, keyed by kind+symbol. The executor feeds it
  // to auto-tuning only for exits that actually fill (spec § 7.7).
  const realizedEdges: Record<string, number> = {};
  const decisionOf = (
    actions: readonly StockAction[],
    halted: boolean,
    decisionLedger: StocksLedger,
    reason: string | undefined,
    notes: readonly StockDecisionNote[] = [],
    portfolio?: StockPortfolio,
  ): StockDecision => ({
    actions,
    halt: halted ? "portfolio" : "none",
    tuning: decisionLedger.tuning,
    ...(hasEdges ? { edges } : {}),
    ...(Object.keys(realizedEdges).length === 0 ? {} : { realizedEdges }),
    ...(reason === undefined ? {} : { reason }),
    ...(notes.length === 0 ? {} : { notes }),
    ...(portfolio === undefined ? {} : { portfolio }),
  });
  const resetSnapshot = (): StockPortfolio | undefined =>
    resetPortfolio(observation, positions, quotes);

  if (!config.stocks.enabled) {
    const portfolio = reset ? resetSnapshot() : ledger.portfolio;
    return decisionOf([], halted(portfolio), ledger, "stocks disabled", [], portfolio);
  }

  // A failed position read leaves exposure unknown. Never trade on an
  // incomplete view: no entries and no exits, with the observation's reason.
  if (!observation.positionsValid) {
    const portfolio = reset ? resetSnapshot() : ledger.portfolio;
    return decisionOf(
      [],
      halted(portfolio),
      ledger,
      observation.reason ?? "position data unavailable; refusing to trade on unknown exposure",
      [],
      portfolio,
    );
  }

  // A BitNode reset is detected before the access early-return: every tier,
  // including none/wse, must emit a fresh baseline so the previous BitNode's
  // startValue/realizedPnl/halt cannot survive.
  // Without TIX there is no market to read. Without forecasts there is no
  // signal. Never trade blind; still track the portfolio baseline once TIX
  // access exists so a later 4S purchase starts from the right value.
  if (observation.access !== "4s") {
    const portfolio =
      observation.access === "tix"
        ? evaluatePortfolio(observation, config, ledger, positions, quotes, [], 0, options)
        : reset
          ? resetSnapshot()
          : ledger.portfolio;
    return decisionOf(
      [],
      halted(portfolio),
      ledger,
      observation.reason ?? "no 4S TIX API access; no forecast available",
      [],
      portfolio,
    );
  }

  // Exits first: closing exposure must never wait for costs, capital or the
  // halt. The realized P&L of these exits feeds the halt in the same cycle.
  const exitActions = planExits(config, ledger, positions, quotes);
  for (const exit of exitActions) {
    const position = positionFor(positions, exit.symbol);
    const entryPrice = exit.kind === "exitLong" ? position.longAvgPrice : position.shortAvgPrice;
    const exitPrice = quotes.get(exit.symbol)?.price ?? Number.NaN;
    const edge = realizedEdge(exit.kind === "exitLong" ? "long" : "short", entryPrice, exitPrice);
    if (edge !== undefined) {
      realizedEdges[`${exit.kind}:${exit.symbol}`] = edge;
    }
  }
  const realizedDelta = exitActions.reduce((sum, exit) => sum + exit.realizedPnl, 0);
  const portfolio = evaluatePortfolio(
    observation,
    config,
    ledger,
    positions,
    quotes,
    exitActions,
    realizedDelta,
    options,
  );
  const isHalted = halted(portfolio);
  const exitSummary = `exits ${exitActions.length}`;

  // Unknown cost data means the *entry* size cannot be trusted; exits are
  // already safe (they are market orders for a full position).
  if (!observation.costsValid) {
    return decisionOf(
      exitActions,
      isHalted,
      ledger,
      observation.reason ?? "stock costs unavailable; refusing to size orders",
      [],
      portfolio,
    );
  }
  const commission = observation.costs.commission;
  if (!Number.isFinite(commission) || commission < 0) {
    return decisionOf(
      exitActions,
      isHalted,
      ledger,
      `invalid stock commission (${commission}); refusing to size orders`,
      [],
      portfolio,
    );
  }
  if (!Number.isFinite(observation.balance)) {
    return decisionOf(
      exitActions,
      isHalted,
      ledger,
      `player balance unavailable (${observation.balance}); refusing to size orders`,
      [],
      portfolio,
    );
  }

  // Halt only stops new entries; the exits above have already been planned.
  if (isHalted) {
    return decisionOf(
      exitActions,
      true,
      ledger,
      exitActions.length > 0
        ? `${exitSummary}; portfolio halt: no new entries`
        : "portfolio halt: no new entries",
      [],
      portfolio,
    );
  }

  const reserve = effectiveReserve(config);
  const committed = committedPositionValue(observation, quotes);
  const balance = observation.balance;
  const allocatable = Math.max(0, balance - reserve - committed);
  if (!Number.isFinite(allocatable) || allocatable <= 0) {
    return decisionOf(
      exitActions,
      false,
      ledger,
      `${exitSummary}; no allocatable capital (balance ${balance}, reserve ${reserve}, committed ${committed})`,
      [],
      portfolio,
    );
  }

  const candidates = viableCandidates(observation, config, ledger, positions);
  if (candidates.length === 0) {
    const signalReason = `no viable symbol (threshold ${config.stocks.entryThreshold})`;
    const reason =
      observation.reason === undefined ? signalReason : `${signalReason}; ${observation.reason}`;
    return decisionOf(
      exitActions,
      false,
      ledger,
      exitActions.length > 0 ? `${exitSummary}; ${reason}` : reason,
      [],
      portfolio,
    );
  }

  const maxFraction = config.stocks.maxFraction;
  // |V| is the signal-viable count, including symbols with no remaining
  // capacity, so the equal-weight split cannot be widened by a full book.
  const equalWeight = candidates.length === 1 ? 1 : 1 / candidates.length;
  const summaryCapFraction =
    candidates.length === 1 ? 1 : clamp(equalWeight, config.stocks.minFraction, maxFraction);

  const actions: StockAction[] = [...exitActions];
  const notes: StockDecisionNote[] = [];
  let remainingCapital = allocatable;

  for (const candidate of candidates) {
    const symbol = candidate.quote.symbol;
    // Auto-tuning adjusts each symbol's own `minFraction` (spec § 7.7); the
    // equal-weight target is clamped by that per-symbol floor. A single viable
    // symbol always targets all allocatable capital. The hard `maxFraction`
    // ceiling still binds, so tuning can never widen a cap.
    const capFraction =
      candidates.length === 1
        ? 1
        : clamp(equalWeight, tunedMinFraction(symbol, config, ledger), maxFraction);
    const perSymbolBudget = capFraction * allocatable;
    const marketPrice = candidate.side === "long" ? candidate.quote.ask : candidate.quote.bid;
    // Orderability, not viability: a signal-viable symbol with no usable
    // execution price stays in |V| but cannot produce an order.
    if (!Number.isFinite(marketPrice) || marketPrice <= 0) {
      notes.push({
        symbol,
        reason: `no usable ${candidate.side === "long" ? "ask" : "bid"} (${marketPrice}); not orderable`,
      });
      continue;
    }
    if (candidate.remainingCapacity <= 0) {
      notes.push({ symbol, reason: "at maxShares (remaining 0)" });
      continue;
    }
    const budget = Math.min(perSymbolBudget, remainingCapital);
    const limitPrice = limitPriceFor(candidate, observation);
    // Size against the worst of the market price and a maker limit so neither
    // the per-symbol cap nor the reserve can be breached by a fill.
    const sizingPrice = limitPrice === null ? marketPrice : Math.max(marketPrice, limitPrice);
    const affordable = affordableShares(budget, commission, sizingPrice);
    const shares = targetShares(candidate, budget, commission, sizingPrice);
    if (shares <= 0) {
      notes.push({
        symbol,
        reason: `target rounds to zero shares at ${sizingPrice} (budget ${budget})`,
      });
      continue;
    }
    // Name the capacity clamp even when the order still goes out: the S9
    // thin-liquidity acceptance observes this getMaxShares sizing line.
    if (affordable > candidate.remainingCapacity) {
      notes.push({
        symbol,
        reason:
          `sized to getMaxShares capacity ${candidate.remainingCapacity} shares ` +
          `(budget ${budget} allowed ${affordable})`,
      });
    }
    const estimatedCost = shares * sizingPrice + commission;
    remainingCapital = Math.max(0, remainingCapital - estimatedCost);
    actions.push({
      kind: candidate.side === "long" ? "enterLong" : "enterShort",
      symbol,
      shares,
      limitPrice,
      // The applied cap, not the configured ceiling: |V| === 1 yields 1.
      capFraction,
    });
  }

  const noteText = notes.map((note) => `${note.symbol}: ${note.reason}`);
  if (actions.length === 0) {
    return decisionOf(
      [],
      false,
      ledger,
      noteText.join("; ") || "no order survived sizing",
      notes,
      portfolio,
    );
  }

  const entryCount = actions.length - exitActions.length;
  const summary =
    exitActions.length === 0
      ? `entries ${entryCount}; capFraction ${summaryCapFraction}; reserve ${reserve}`
      : `${exitSummary}; entries ${entryCount}; capFraction ${summaryCapFraction}; reserve ${reserve}`;
  return decisionOf(
    actions,
    false,
    ledger,
    noteText.length === 0 ? summary : `${summary}; ${noteText.join("; ")}`,
    notes,
    portfolio,
  );
}

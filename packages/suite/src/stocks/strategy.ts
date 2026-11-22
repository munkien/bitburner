/**
 * The pure stock strategy.
 *
 * Same observation, config and ledger always produce the same decision. There
 * is no `ns`, no clock and no module state here; `execute.ts` is the only
 * writer and `observe.ts` the only reader.
 *
 * Scope of this file is spec § 7.2 (viability), § 7.3 (allocation) and the
 * tuned-threshold lookup from § 7.7. Exit and halt *evaluation* land in S5;
 * this module only honours an already-persisted portfolio halt so a halted
 * portfolio can never open a new position.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve } from "../orchestrator/budget.ts";
import type {
  StockAction,
  StockDecision,
  StockDecisionNote,
  StockObservation,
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
    return tuned;
  }
  return config.stocks.entryThreshold;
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
  const affordable = Math.floor(budgetAfterCommission / sizingPrice);
  return Math.max(0, Math.min(affordable, candidate.remainingCapacity));
}

function limitPriceFor(
  candidate: ViableCandidate,
  observation: StockObservation,
  offset: number,
): number | null {
  if (observation.orderBookDisabled) {
    return null;
  }
  const price =
    candidate.side === "long"
      ? candidate.quote.bid * (1 - offset)
      : candidate.quote.ask * (1 + offset);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function decisionOf(
  actions: readonly StockAction[],
  halted: boolean,
  ledger: StocksLedger,
  reason: string | undefined,
  notes: readonly StockDecisionNote[] = [],
): StockDecision {
  return {
    actions,
    halt: halted ? "portfolio" : "none",
    tuning: ledger.tuning,
    ...(reason === undefined ? {} : { reason }),
    ...(notes.length === 0 ? {} : { notes }),
  };
}

/**
 * Decide entries for one stock update.
 *
 * The cycle is intentionally simple here (entries only, after the halt check);
 * S5 inserts exits/halt evaluation before the entry pass while keeping this
 * function pure and this signature stable.
 */
export function decideStocks(
  observation: StockObservation,
  config: Config,
  ledger: StocksLedger,
): StockDecision {
  const haltPersisted = ledger.portfolio !== undefined && ledger.portfolio.haltedAt !== null;

  if (!config.stocks.enabled) {
    return decisionOf([], haltPersisted, ledger, "stocks disabled");
  }

  // A failed position read leaves exposure unknown. Never trade on an
  // incomplete view: no entries and no exits, with the observation's reason.
  if (!observation.positionsValid) {
    return decisionOf(
      [],
      haltPersisted,
      ledger,
      observation.reason ?? "position data unavailable; refusing to trade on unknown exposure",
    );
  }

  // Without forecasts there is no signal. Never trade blind.
  if (observation.access !== "4s") {
    return decisionOf(
      [],
      haltPersisted,
      ledger,
      observation.reason ?? "no 4S TIX API access; no forecast available",
    );
  }

  // Unknown capability data means we cannot size an order safely: refuse
  // rather than treat the missing costs/commission as zero (Iron Law 7).
  if (!observation.costsValid) {
    return decisionOf(
      [],
      haltPersisted,
      ledger,
      observation.reason ?? "stock costs unavailable; refusing to size orders",
    );
  }
  const commission = observation.costs.commission;
  if (!Number.isFinite(commission) || commission < 0) {
    return decisionOf(
      [],
      haltPersisted,
      ledger,
      `invalid stock commission (${commission}); refusing to size orders`,
    );
  }
  if (!Number.isFinite(observation.balance)) {
    return decisionOf(
      [],
      haltPersisted,
      ledger,
      `player balance unavailable (${observation.balance}); refusing to size orders`,
    );
  }

  if (haltPersisted) {
    return decisionOf([], true, ledger, "portfolio halt: no new entries");
  }

  const positions = positionsBySymbol(observation);
  const quotes = new Map(observation.quotes.map((quote) => [quote.symbol, quote]));
  const reserve = effectiveReserve(config);
  const committed = committedPositionValue(observation, quotes);
  const balance = observation.balance;
  const allocatable = Math.max(0, balance - reserve - committed);
  if (!Number.isFinite(allocatable) || allocatable <= 0) {
    return decisionOf(
      [],
      false,
      ledger,
      `no allocatable capital (balance ${balance}, reserve ${reserve}, committed ${committed})`,
    );
  }

  const candidates = viableCandidates(observation, config, ledger, positions);
  if (candidates.length === 0) {
    const signalReason = `no viable symbol (threshold ${config.stocks.entryThreshold})`;
    return decisionOf(
      [],
      false,
      ledger,
      observation.reason === undefined ? signalReason : `${signalReason}; ${observation.reason}`,
    );
  }

  const minFraction = config.stocks.minFraction;
  const maxFraction = config.stocks.maxFraction;
  // |V| is the signal-viable count, including symbols with no remaining
  // capacity, so the equal-weight split cannot be widened by a full book.
  const capFraction =
    candidates.length === 1 ? 1 : clamp(1 / candidates.length, minFraction, maxFraction);
  const perSymbolBudget = capFraction * allocatable;
  const offset = config.stocks.limitOffsetFraction;

  const actions: StockAction[] = [];
  const notes: StockDecisionNote[] = [];
  let remainingCapital = allocatable;

  for (const candidate of candidates) {
    const symbol = candidate.quote.symbol;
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
    const limitPrice = limitPriceFor(candidate, observation, offset);
    // Size against the worst of the market price and a maker limit so neither
    // the per-symbol cap nor the reserve can be breached by a fill.
    const sizingPrice = limitPrice === null ? marketPrice : Math.max(marketPrice, limitPrice);
    const shares = targetShares(candidate, budget, commission, sizingPrice);
    if (shares <= 0) {
      notes.push({
        symbol,
        reason: `target rounds to zero shares at ${sizingPrice} (budget ${budget})`,
      });
      continue;
    }
    const estimatedCost = shares * sizingPrice + commission;
    remainingCapital = Math.max(0, remainingCapital - estimatedCost);
    actions.push({
      kind: candidate.side === "long" ? "enterLong" : "enterShort",
      symbol,
      shares,
      limitPrice,
    });
  }

  const noteText = notes.map((note) => `${note.symbol}: ${note.reason}`);
  if (actions.length === 0) {
    return decisionOf([], false, ledger, noteText.join("; ") || "no order survived sizing", notes);
  }

  const summary = `entries ${actions.length}; capFraction ${capFraction}; reserve ${reserve}`;
  return decisionOf(
    actions,
    false,
    ledger,
    noteText.length === 0 ? summary : `${summary}; ${noteText.join("; ")}`,
    notes,
  );
}

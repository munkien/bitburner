/**
 * Stock-market types for the A9 module.
 *
 * These types are the contract between the observation layer, the pure
 * strategy, and the executor. Nothing here touches the game: the `StockPort`
 * interface is the only stock surface the orchestrator may use, and both the
 * real `ns.stock` namespace and the deterministic fake satisfy it.
 *
 * Field names mirror the v3.0.1 API (`source-verified` in
 * `.tenet/runs/2026-11-22-stocks/research/stock-api-v3.md`).
 */

/** Access ladder: WSE account -> TIX API -> 4S TIX API (forecasts). */
export type AccessTier = "none" | "wse" | "tix" | "4s";

/**
 * v3.0.1 script-visible `OrderType` values.
 *
 * These are the exact strings `ns.stock.placeOrder`/`cancelOrder` accept and
 * `getOrders()` reports (`src/StockMarket/Enums.ts`); the internal enum member
 * names (`LimitBuy`, ...) are not accepted by the game's enum helper.
 */
export type OrderType =
  "Limit Buy Order" | "Limit Sell Order" | "Stop Buy Order" | "Stop Sell Order";

/**
 * v3.0.1 script-visible `PositionType` values (`L` long, `S` short). The
 * internal enum member names are `Long`/`Short`, but the API only accepts the
 * one-character values.
 */
export type PositionType = "L" | "S";

/** The tick-local quote for one symbol. `forecast`/`volatility` need 4S TIX API. */
export interface StockQuote {
  readonly symbol: string;
  readonly price: number;
  readonly ask: number;
  readonly bid: number;
  readonly maxShares: number;
  /** null without 4S TIX API: the module must never trade blind. */
  readonly forecast: number | null;
  /** null without 4S TIX API. Recorded and logged; it does not gate entries. */
  readonly volatility: number | null;
}

/** `getPosition` unpacked; avg prices are the game's cost basis per share. */
export interface StockPosition {
  readonly symbol: string;
  readonly longShares: number;
  readonly longAvgPrice: number;
  readonly shortShares: number;
  readonly shortAvgPrice: number;
}

/** One of our order-book submissions, with the timestamp `getOrders` lacks. */
export interface OpenOrder {
  readonly symbol: string;
  readonly shares: number;
  readonly price: number;
  readonly type: "Limit Buy Order" | "Limit Sell Order";
  readonly position: PositionType;
  readonly submittedAt: number;
}

/** The exact shape v3.0.1 `getOrders()` reports (no id, no timestamp). */
export interface StockOrderRow {
  readonly shares: number;
  readonly price: number;
  readonly type: OrderType;
  readonly position: PositionType;
}

export type StockOrderBook = Readonly<Record<string, readonly StockOrderRow[]>>;

/** One stock update, as observed through `ns.stock.*` only. */
export interface StockObservation {
  readonly now: number;
  readonly access: AccessTier;
  /**
   * Cash available for stock sizing. Read from `getPlayer().money`; the
   * strategy must never size an order against a stale balance.
   */
  readonly balance: number;
  /**
   * Cumulative access costs (as the ladder charges them) plus the per-order
   * commission. Cumulative means `tix` includes WSE and `fourS` includes TIX,
   * matching spec § 7.1. The commission comes from `getConstants()`, never a
   * literal (C1).
   */
  readonly costs: {
    readonly wse: number;
    readonly tix: number;
    readonly fourS: number;
    readonly commission: number;
  };
  /**
   * `false` when `getConstants()` could not be read or returned non-finite or
   * negative values. The strategy refuses to size any order in that case
   * (Iron Law 7: unknown state is never silently treated as zero).
   */
  readonly costsValid: boolean;
  /**
   * The game's stock-update cadence from `getConstants().msPerStockUpdate`.
   * The orchestrator uses it to gate the module's action sets to one per market
   * update (`stocks.actEveryStockUpdates`). Optional only so a hand-built test
   * observation need not carry a clock constant; production always sets it.
   */
  readonly msPerStockUpdate?: number;
  /**
   * `false` when a position (or the symbol list) could not be read. Exposure is
   * then unknown: the strategy must return no actions rather than size against
   * an incomplete view (Iron Law 7). A failed *quote* read only makes its
   * symbol non-viable; any position it holds is still reported in `positions`.
   */
  readonly positionsValid: boolean;
  readonly quotes: readonly StockQuote[];
  readonly positions: readonly StockPosition[];
  /** Durable capability flag: shorts refused by this run's BitNode/SF8 level. */
  readonly shortsDisabled: boolean;
  /** Durable capability flag: the order book was refused by this run's gate. */
  readonly orderBookDisabled: boolean;
  /** Orders the game currently reports, reconciled against the ledger. */
  readonly openOrders: readonly OpenOrder[];
  /** e.g. `no TIX access (cost 5200000000, balance 1000)`. */
  readonly reason?: string;
}

/** A pure description of one stock action. */
export type StockAction =
  | {
      readonly kind: "enterLong" | "enterShort";
      readonly symbol: string;
      readonly shares: number;
      /**
       * Marketable limit price when the order book is available; null means
       * market. Long entries only: the limit is the current ask, so the order
       * fills immediately and the reservation is exact. A short `Limit Buy
       * Order` is a stop-buy whose fill price is unbounded above, so shorts are
       * always market orders (spec § 7.6).
       */
      readonly limitPrice: number | null;
      /**
       * The capFraction the strategy applied to size this entry (1 when the
       * symbol is the only viable one). Carried so the executor's C3 line logs
       * the applied cap, never the configured `maxFraction` ceiling.
       */
      readonly capFraction: number;
    }
  | {
      readonly kind: "exitLong" | "exitShort";
      readonly symbol: string;
      readonly shares: number;
      readonly reason: string;
      /**
       * Signed P&L this exit realizes when it succeeds, computed by the pure
       * strategy from the entry average and the mark price. The executor
       * accrues it per successful exit, so one refused exit cannot discard the
       * P&L of another that did fill.
       */
      readonly realizedPnl: number;
    }
  | {
      readonly kind: "placeLimit";
      readonly order: OpenOrder;
      /**
       * The capFraction the strategy applied when sizing the maker entry.
       * Carried so the C3 line logs the applied cap, never the configured
       * `maxFraction` ceiling.
       */
      readonly capFraction: number;
    }
  | { readonly kind: "cancelOrder"; readonly order: OpenOrder; readonly reason: string }
  | { readonly kind: "buyAccess"; readonly tier: Exclude<AccessTier, "none"> };

/** Persisted per-symbol auto-tune state. */
export interface TuningState {
  readonly edge: number;
  readonly threshold: number;
  readonly minFraction: number;
  readonly samples: number;
  readonly updatedAt: number;
}

/** Why a viable symbol did not produce an order (e.g. liquidity exhausted). */
export interface StockDecisionNote {
  readonly symbol: string;
  readonly reason: string;
}

/** Portfolio bookkeeping carried alongside a decision (spec § 6). */
export interface StockPortfolio {
  /** cash + position value at the first evaluation with TIX access. */
  readonly startValue: number;
  /** signed realized P&L since startValue was taken. */
  readonly realizedPnl: number;
  readonly haltedAt: number | null;
}

/** Optional, non-game inputs to the pure decision (e.g. a BitNode reset). */
export interface StockDecisionOptions {
  /**
   * True when the ledger's BitNode status flipped to `complete`: the
   * portfolio baseline and realized P&L restart for the new BitNode.
   */
  readonly bitnodeComplete?: boolean;
}

export interface StockDecision {
  readonly actions: readonly StockAction[];
  readonly halt: "none" | "portfolio";
  readonly reason?: string;
  /** One human-readable note per skipped symbol; logged by the executor. */
  readonly notes?: readonly StockDecisionNote[];
  /**
   * The expected `forecast - 0.5` edge per symbol at decision time. Carried so
   * the executor's C3 order lines can name the expected edge without a second
   * market read; `undefined` when the observation had no forecast.
   */
  readonly edges?: Readonly<Record<string, number>>;
  /**
   * The realized edge of each planned exit, keyed by `${kind}:${symbol}` (e.g.
   * `exitLong:ECP`). The executor feeds it into auto-tuning only when that exit
   * actually fills, so a refused close cannot train the policy on a trade that
   * never happened. The pure strategy computes it from the entry average and the
   * tick price (spec § 7.7).
   */
  readonly realizedEdges?: Readonly<Record<string, number>>;
  readonly tuning: Readonly<Record<string, TuningState>>;
  /**
   * The portfolio state after this cycle's exits and halt evaluation. The
   * executor persists it before any irreversible order. Omitted only when the
   * baseline cannot be derived (no TIX access and no persisted portfolio).
   */
  readonly portfolio?: StockPortfolio;
}

/** Durable stock state under `ledger.stocks` (spec § 6). */
export interface StocksLedger {
  readonly shortsDisabled?: { readonly reason: string; readonly at: number };
  readonly orderBookDisabled?: { readonly reason: string; readonly at: number };
  /**
   * When the first `buyShort` of this run succeeded. The first short entry is
   * always the market order probe; every later short entry is a market order
   * too (a short limit buy is an unbounded stop-buy, spec § 7.6). A refusal
   * sets `shortsDisabled` instead, so the capability is probed exactly once.
   */
  readonly shortsProbedAt?: number;
  readonly portfolio?: {
    /** cash + position value at the first evaluation with TIX access. */
    readonly startValue: number;
    /** signed realized P&L since startValue was taken. */
    readonly realizedPnl: number;
    readonly haltedAt: number | null;
  };
  /** Our submissions, with the timestamp the game does not report. */
  readonly openOrders?: readonly OpenOrder[];
  readonly lastTradeAt?: number;
  readonly tuning: Readonly<
    Record<
      string,
      {
        readonly edge: number;
        readonly threshold: number;
        readonly minFraction: number;
        readonly samples: number;
        readonly updatedAt: number;
      }
    >
  >;
}

/**
 * The forward-feed summary written into `/data/status.json` (spec § 7.9). It is
 * deliberately small: the milestone-3 UI reads it through the bridge and never
 * has to reverse-engineer stock state from log lines.
 */
export interface StocksStatus {
  readonly access: AccessTier;
  readonly openPositions: number;
  readonly totalPnl: number;
  readonly halted: boolean;
  readonly shortsDisabled: boolean;
  readonly orderBookDisabled: boolean;
  readonly tuning: Readonly<Record<string, { readonly edge: number; readonly threshold: number }>>;
  /**
   * Why the latest decision did (or did not) act, copied verbatim from
   * `StockDecision.reason`. Absent — never an empty string — when the latest
   * evaluation produced no reason (spec § 3.2).
   */
  readonly reason?: string;
}

/** An empty durable stock ledger: the module's state before it has ever run. */
export const EMPTY_STOCKS_LEDGER: StocksLedger = Object.freeze({
  tuning: Object.freeze({}),
});

/** The durable stock ledger, or the frozen empty one when none is recorded. */
export function stocksLedgerOrEmpty(ledger: StocksLedger | undefined): StocksLedger {
  return normalizeStocksLedger(ledger);
}

/**
 * Normalise any durable stock ledger, including a *partial* one left by an
 * older/other writer. Spec § 6 says every field is optional with derived
 * defaults, so a ledger that records only `shortsDisabled` must still present a
 * `tuning` map to every consumer. Without this a partial ledger makes
 * `decideStocks` dereference `ledger.tuning[symbol]` on `undefined`.
 *
 * The merge is shallow and preserves every recorded field; only absent defaulted
 * collections are filled in. The same normaliser is used by decision, execution
 * and the status summary, so all three see one shape.
 */
export function normalizeStocksLedger(ledger: StocksLedger | undefined): StocksLedger {
  if (ledger === undefined) {
    return EMPTY_STOCKS_LEDGER;
  }
  if (ledger.tuning !== undefined && ledger.tuning !== null) {
    return ledger;
  }
  return { ...ledger, tuning: Object.freeze({}) };
}

/** The v3.0.1 constants object exposed by `ns.stock.getConstants()`. */
export interface StockConstants {
  readonly msPerStockUpdate: number;
  readonly msPerStockUpdateMin: number;
  readonly TicksPerCycle: number;
  readonly WseAccountCost: number;
  readonly TixApiCost: number;
  readonly MarketData4SCost: number;
  readonly MarketDataTixApi4SCost: number;
  readonly StockMarketCommission: number;
}

/** `getPosition` return tuple: long shares/avg, short shares/avg. */
export type StockPositionTuple = readonly [
  longShares: number,
  longAvgPrice: number,
  shortShares: number,
  shortAvgPrice: number,
];

/**
 * The narrow stock API surface. Only `observe.ts` reads it and only
 * `execute.ts` writes trades; both reach it through `NsPort.stock`.
 *
 * Access gates are modelled exactly as the game enforces them:
 * - TIX API: quotes, positions, market orders.
 * - 4S TIX API: forecast and volatility.
 * - BitNode-8 or Source-File 8 L2: shorts.
 * - BitNode-8 or Source-File 8 L3: order book.
 */
export interface StockPort {
  // Access ladder.
  getConstants(): StockConstants;
  hasWseAccount(): boolean;
  hasTixApiAccess(): boolean;
  /** UI-only 4S Market Data; the suite never trades on it. */
  has4SData(): boolean;
  has4SDataTixApi(): boolean;
  purchaseWseAccount(): boolean;
  purchaseTixApi(): boolean;
  /** UI-only 4S Market Data; exposed so a test can prove it is never bought. */
  purchase4SMarketData(): boolean;
  purchase4SMarketDataTixApi(): boolean;

  // Quotes and positions (TIX).
  getSymbols(): string[];
  getPrice(symbol: string): number;
  getAskPrice(symbol: string): number;
  getBidPrice(symbol: string): number;
  getMaxShares(symbol: string): number;
  getPurchaseCost(symbol: string, shares: number, position: PositionType): number;
  getSaleGain(symbol: string, shares: number, position: PositionType): number;
  getPosition(symbol: string): StockPositionTuple;

  // Signals (4S TIX API).
  getForecast(symbol: string): number;
  getVolatility(symbol: string): number;

  // Market orders (TIX). The returned number is the execution price, or 0 on refusal.
  buyStock(symbol: string, shares: number): number;
  sellStock(symbol: string, shares: number): number;
  buyShort(symbol: string, shares: number): number;
  sellShort(symbol: string, shares: number): number;

  // Order book (TIX + BN8/SF8 L3).
  placeOrder(
    symbol: string,
    shares: number,
    price: number,
    type: OrderType,
    position: PositionType,
  ): boolean;
  cancelOrder(
    symbol: string,
    shares: number,
    price: number,
    type: OrderType,
    position: PositionType,
  ): boolean;
  getOrders(): StockOrderBook;
}

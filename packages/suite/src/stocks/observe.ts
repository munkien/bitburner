/**
 * The one stock reader.
 *
 * `observeStocks` turns `ns.stock.*` into an immutable, tick-local
 * `StockObservation`. It is deliberately defensive: a missing account, API or
 * capability is data (an access tier plus a human-readable reason), never an
 * exception that could wedge the orchestrator. Unknown game state is recorded
 * in `reason` instead of silently becoming zero.
 *
 * Writes never happen here. `execute.ts` is the only trade writer; `access.ts`
 * is the only access-ladder writer.
 */

import type { NsPort } from "../orchestrator/ns.ts";
import type {
  AccessTier,
  OpenOrder,
  StockConstants,
  StockObservation,
  StockPosition,
  StockQuote,
} from "./types.ts";

export interface ObserveStockOptions {
  /** Orchestrator clock; defaults to `Date.now()` only when standalone. */
  readonly now?: number;
  /** Durable fallback flag from `ledger.stocks.shortsDisabled`. */
  readonly shortsDisabled?: boolean;
  /** Durable fallback flag from `ledger.stocks.orderBookDisabled`. */
  readonly orderBookDisabled?: boolean;
  /**
   * Read `getOrders()` only when the ledger may have live submissions. This
   * keeps the order-book refusal a one-probe transition: before the first
   * entry there is nothing to reconcile, so the read is skipped.
   */
  readonly reconcileOrders?: boolean;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readOr<T>(read: () => T, fallback: T, failed: (message: string) => void): T {
  try {
    return read();
  } catch (error) {
    failed(messageOf(error));
    return fallback;
  }
}

/**
 * All stock reads for one update. `ns` only needs the stock port and the
 * player balance; the real `NS` and the fake both satisfy that.
 */
export function observeStocks(
  ns: Pick<NsPort, "stock" | "getPlayer">,
  options: ObserveStockOptions = {},
): StockObservation {
  const stock = ns.stock;
  const errors: string[] = [];

  const balance = readOr(
    () => ns.getPlayer().money,
    0,
    (message) => errors.push(`player balance unavailable (${message})`),
  );

  const constants = readOr<StockConstants | null>(
    () => stock.getConstants(),
    null,
    (message) => errors.push(`stock constants unavailable (${message})`),
  );
  const wseCost = constants?.WseAccountCost ?? Number.NaN;
  const tixCost = wseCost + (constants?.TixApiCost ?? Number.NaN);
  const fourSCost = tixCost + (constants?.MarketDataTixApi4SCost ?? Number.NaN);
  const commission = constants?.StockMarketCommission ?? Number.NaN;
  const costs = { wse: wseCost, tix: tixCost, fourS: fourSCost, commission };
  // Unknown capability data must never become a zero cost that lets the
  // strategy size an order: mark the observation non-tradable instead.
  const costsValid =
    constants !== null &&
    [wseCost, tixCost, fourSCost, commission].every(
      (value) => Number.isFinite(value) && value >= 0,
    );
  if (constants !== null && !costsValid) {
    errors.push(
      `stock constants invalid (WSE ${wseCost}, TIX ${tixCost}, 4S ${fourSCost}, commission ${commission})`,
    );
  }

  const hasWse = readOr(
    () => stock.hasWseAccount(),
    false,
    (message) => errors.push(`WSE account status unavailable (${message})`),
  );
  const hasTix = readOr(
    () => stock.hasTixApiAccess(),
    false,
    (message) => errors.push(`TIX access status unavailable (${message})`),
  );
  const has4S = readOr(
    () => stock.has4SDataTixApi(),
    false,
    (message) => errors.push(`4S TIX API status unavailable (${message})`),
  );
  const access: AccessTier = hasTix ? (has4S ? "4s" : "tix") : hasWse ? "wse" : "none";

  // Quotes and positions need TIX. Without it the module waits: no blind trades.
  //
  // Positions are read for EVERY symbol independently of the quote fields. A
  // failed quote/forecast makes the symbol non-viable for a new entry, but the
  // exposure it already holds is real: hiding it would overstate allocatable
  // capital and let the remaining symbols breach the committed-capital cap. A
  // failed *position* read is different: exposure is unknown, so the whole
  // observation is marked `positionsValid: false` and the strategy refuses to
  // trade (Iron Law 7).
  const quotes: StockQuote[] = [];
  const positions: StockPosition[] = [];
  let positionsValid = true;
  if (hasTix) {
    let symbols: string[] = [];
    try {
      symbols = stock.getSymbols();
    } catch (error) {
      // Without the symbol list we cannot know any position: exposure unknown.
      positionsValid = false;
      errors.push(`symbol list unavailable (${messageOf(error)})`);
    }

    for (const symbol of symbols) {
      // 1. Position first and unconditionally for this symbol.
      try {
        const [longShares, longAvgPrice, shortShares, shortAvgPrice] = stock.getPosition(symbol);
        const finite =
          Number.isFinite(longShares) &&
          Number.isFinite(longAvgPrice) &&
          Number.isFinite(shortShares) &&
          Number.isFinite(shortAvgPrice);
        if (!finite || longShares < 0 || shortShares < 0) {
          positionsValid = false;
          errors.push(
            `${symbol}: position is not finite/non-negative ` +
              `(${longShares}, ${longAvgPrice}, ${shortShares}, ${shortAvgPrice})`,
          );
        } else if (longShares > 0 || shortShares > 0) {
          positions.push({ symbol, longShares, longAvgPrice, shortShares, shortAvgPrice });
        }
      } catch (error) {
        positionsValid = false;
        errors.push(`${symbol}: position (${messageOf(error)})`);
      }

      // 2. Quote fields, each read independently. A failed field is recorded
      //    and left unreadable (NaN / 0 / null); the strategy then treats the
      //    symbol as non-viable or non-orderable without losing its position.
      const symbolErrors: string[] = [];
      const price = readOr(
        () => stock.getPrice(symbol),
        Number.NaN,
        (message) => symbolErrors.push(`price (${message})`),
      );
      const ask = readOr(
        () => stock.getAskPrice(symbol),
        Number.NaN,
        (message) => symbolErrors.push(`ask (${message})`),
      );
      const bid = readOr(
        () => stock.getBidPrice(symbol),
        Number.NaN,
        (message) => symbolErrors.push(`bid (${message})`),
      );
      const maxShares = readOr(
        () => stock.getMaxShares(symbol),
        0,
        (message) => symbolErrors.push(`maxShares (${message})`),
      );
      // Forecasts are the only signal. A missing 4S API leaves them null so the
      // strategy cannot trade blind.
      const forecast =
        access === "4s"
          ? readOr(
              () => stock.getForecast(symbol),
              null,
              (message) => symbolErrors.push(`forecast (${message})`),
            )
          : null;
      const volatility =
        access === "4s"
          ? readOr(
              () => stock.getVolatility(symbol),
              null,
              (message) => symbolErrors.push(`volatility (${message})`),
            )
          : null;

      if (symbolErrors.length > 0) {
        errors.push(`${symbol}: ${symbolErrors.join(", ")}`);
      }
      quotes.push({ symbol, price, ask, bid, maxShares, forecast, volatility });
    }
  }

  const openOrders: OpenOrder[] = [];
  if (hasTix && !options.orderBookDisabled && options.reconcileOrders === true) {
    try {
      const reported = stock.getOrders();
      for (const [symbol, rows] of Object.entries(reported)) {
        for (const row of rows) {
          if (row.type === "Limit Buy Order" || row.type === "Limit Sell Order") {
            // v3.0.1 reports no timestamp; the ledger owns `submittedAt`.
            openOrders.push({
              symbol,
              shares: row.shares,
              price: row.price,
              type: row.type,
              position: row.position,
              submittedAt: 0,
            });
          }
        }
      }
    } catch (error) {
      // A refusal is a durable one-probe transition in execute.ts, not a reason
      // to throw here. Keep the observation's order list empty.
      errors.push(`order book unavailable (${messageOf(error)})`);
    }
  }

  let reason: string | undefined;
  if (access === "none" || access === "wse") {
    reason = `no TIX access (cost ${costs.tix}, balance ${balance})`;
  } else if (access === "tix") {
    reason = `no 4S TIX API access (cost ${costs.fourS}, balance ${balance})`;
  } else if (errors.length > 0) {
    reason = errors.join("; ");
  }

  return Object.freeze({
    now: options.now ?? Date.now(),
    access,
    balance,
    costs,
    costsValid,
    ...(constants !== null && Number.isFinite(constants.msPerStockUpdate)
      ? { msPerStockUpdate: constants.msPerStockUpdate }
      : {}),
    positionsValid,
    quotes: Object.freeze(quotes),
    positions: Object.freeze(positions),
    shortsDisabled: options.shortsDisabled === true,
    orderBookDisabled: options.orderBookDisabled === true,
    openOrders: Object.freeze(openOrders),
    ...(reason === undefined ? {} : { reason }),
  });
}

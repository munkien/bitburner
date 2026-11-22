/**
 * The forward-compatible stock telemetry written into `/data/status.json`
 * (spec § 7.9).
 *
 * This is a pure projection of the observation, the durable stock ledger and
 * the actions the executor actually completed. It is deliberately read-only: it
 * never touches `ns`, the clock or module state, so the milestone-3 UI can read
 * the same shape the tests assert.
 */

import type { StockExecutedAction } from "./execute.ts";
import { normalizeStocksLedger } from "./types.ts";
import type { AccessTier, StocksStatus, StockObservation, StocksLedger } from "./types.ts";

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * Summarise one stock cycle. Successful exits remove that side from the
 * open-position count (and its unrealized P&L); successful entries add a
 * position. The P&L total is realized P&L from the ledger plus the marked value
 * of positions that remain open.
 *
 * `reason` is the latest decision's explanation (`StockDecision.reason`). It is
 * optional so the status feed stays absent-rather-than-empty before the first
 * evaluation and whenever a decision carried no reason.
 */
export function stockStatusSummary(
  observation: StockObservation,
  ledgerInput: StocksLedger | undefined,
  executed: readonly StockExecutedAction[] = [],
  access: AccessTier = observation.access,
  reason?: string,
): StocksStatus {
  // A partial durable ledger is legal (spec § 6); normalise before reading the
  // defaulted collections so a ledger holding only a fallback flag cannot make
  // the status feed throw.
  const ledger = normalizeStocksLedger(ledgerInput);
  const closedLong = new Set(
    executed.filter((action) => action.ok && action.action === "exitLong").map((a) => a.symbol),
  );
  const closedShort = new Set(
    executed.filter((action) => action.ok && action.action === "exitShort").map((a) => a.symbol),
  );
  const opened = new Set(
    executed
      .filter(
        (action) =>
          action.ok &&
          (action.action === "enterLong" ||
            action.action === "enterShort" ||
            action.action === "placeLimit"),
      )
      .map((action) => action.symbol),
  );

  const quotes = new Map(observation.quotes.map((quote) => [quote.symbol, quote]));
  const positions = new Map(observation.positions.map((position) => [position.symbol, position]));
  const symbols = new Set([...positions.keys(), ...opened.keys()]);

  let openPositions = 0;
  let unrealizedPnl = 0;
  for (const symbol of symbols) {
    const position = positions.get(symbol);
    const longShares = closedLong.has(symbol) ? 0 : (position?.longShares ?? 0);
    const shortShares = closedShort.has(symbol) ? 0 : (position?.shortShares ?? 0);
    if (longShares > 0 || shortShares > 0 || opened.has(symbol)) {
      openPositions += 1;
    }
    const mark = quotes.get(symbol)?.price;
    if (typeof mark !== "number" || !Number.isFinite(mark) || mark <= 0) {
      continue;
    }
    if (longShares > 0 && position !== undefined && Number.isFinite(position.longAvgPrice)) {
      unrealizedPnl += (mark - position.longAvgPrice) * longShares;
    }
    if (shortShares > 0 && position !== undefined && Number.isFinite(position.shortAvgPrice)) {
      unrealizedPnl += (position.shortAvgPrice - mark) * shortShares;
    }
  }

  const realizedPnl = finite(ledger.portfolio?.realizedPnl ?? 0);
  const tuning: Record<string, { edge: number; threshold: number }> = {};
  for (const symbol of Object.keys(ledger.tuning).sort((left, right) =>
    left.localeCompare(right),
  )) {
    const state = ledger.tuning[symbol];
    if (state === undefined) {
      continue;
    }
    tuning[symbol] = { edge: finite(state.edge), threshold: finite(state.threshold) };
  }

  return Object.freeze({
    access,
    openPositions,
    totalPnl: realizedPnl + finite(unrealizedPnl),
    halted: ledger.portfolio?.haltedAt !== null && ledger.portfolio?.haltedAt !== undefined,
    shortsDisabled: ledger.shortsDisabled !== undefined || observation.shortsDisabled,
    orderBookDisabled: ledger.orderBookDisabled !== undefined || observation.orderBookDisabled,
    tuning: Object.freeze(tuning),
    ...(reason === undefined ? {} : { reason }),
  });
}

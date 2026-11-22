/**
 * The stock executor: the only module that writes through `ns.stock.*`.
 *
 * S5 provides the core order path: exits are always market orders (closing must
 * not wait for a fill), entries are executed as market orders until S6 adds the
 * order-book probe and maker limits. Every order produces one human-readable
 * log line and, if it succeeded, moves the ledger's portfolio state forward.
 *
 * P&L is decided by the pure strategy from the observed market price, not from
 * the fill (the game fills at bid/ask while the oracle uses the tick price).
 * The executor therefore adopts `decision.portfolio` only when every planned
 * exit succeeded; a failed exit leaves the previous realised P&L untouched so
 * the next cycle retries instead of double-counting.
 */

import type { Config } from "../config/types.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import { effectiveReserve } from "../orchestrator/budget.ts";
import type { StockAction, StockDecision, StocksLedger } from "./types.ts";

export interface StockExecutedAction {
  readonly action: StockAction["kind"];
  readonly symbol: string;
  readonly shares: number;
  readonly ok: boolean;
  readonly detail: string;
}

export interface StockExecution {
  /** Ledger after this action set; callers persist it before the next order. */
  readonly ledger: StocksLedger;
  readonly executed: readonly StockExecutedAction[];
  readonly logs: readonly string[];
}

export interface StockExecutionOptions {
  /** Orchestrator clock for `lastTradeAt`; defaults to the wall clock. */
  readonly now?: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function finitePrice(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Execute one pure decision. Never throws: a refused game call becomes a
 * failed action and a log line, so a stock problem cannot wedge the tick.
 */
export function executeStocks(
  decision: StockDecision,
  ns: Pick<NsPort, "stock" | "getPlayer">,
  config: Config,
  ledger: StocksLedger,
  options: StockExecutionOptions = {},
): StockExecution {
  const executed: StockExecutedAction[] = [];
  const logs: string[] = [];
  const reserve = effectiveReserve(config);
  const now = options.now ?? Date.now();
  let cash = 0;
  try {
    cash = ns.getPlayer().money;
  } catch {
    // Logging only; an unreadable balance never blocks an exit.
  }

  let traded = false;
  let exitFailed = false;

  for (const action of decision.actions) {
    switch (action.kind) {
      case "exitLong":
      case "exitShort": {
        const exitLong = action.kind === "exitLong";
        let price = 0;
        let error: string | undefined;
        try {
          price = exitLong
            ? ns.stock.sellStock(action.symbol, action.shares)
            : ns.stock.sellShort(action.symbol, action.shares);
        } catch (thrown) {
          error = messageOf(thrown);
        }
        const ok = error === undefined && finitePrice(price);
        if (!ok) {
          exitFailed = true;
        } else {
          traded = true;
        }
        const detail = ok
          ? `sold ${action.shares} ${action.symbol} at ${price} (${action.reason})`
          : `exit refused: ${error ?? `price ${price}`}`;
        executed.push({
          action: action.kind,
          symbol: action.symbol,
          shares: action.shares,
          ok,
          detail,
        });
        logs.push(
          `stocks: ${action.kind} ${action.symbol} shares=${action.shares} ` +
            `price=${ok ? price : "unfilled"} reserve=${reserve} reason=${action.reason}`,
        );
        break;
      }

      case "enterLong":
      case "enterShort": {
        const long = action.kind === "enterLong";
        let price = 0;
        let error: string | undefined;
        try {
          // S6 replaces this with the order-book probe and maker limit entry.
          // Until then a market order is the safe fallback on every market.
          price = long
            ? ns.stock.buyStock(action.symbol, action.shares)
            : ns.stock.buyShort(action.symbol, action.shares);
        } catch (thrown) {
          error = messageOf(thrown);
        }
        const ok = error === undefined && finitePrice(price);
        if (ok) {
          traded = true;
        }
        const detail = ok
          ? `bought ${action.shares} ${action.symbol} at ${price}`
          : `entry refused: ${error ?? `price ${price}`}`;
        executed.push({
          action: action.kind,
          symbol: action.symbol,
          shares: action.shares,
          ok,
          detail,
        });
        logs.push(
          `stocks: ${action.kind} ${action.symbol} shares=${action.shares} ` +
            `price=${ok ? price : "unfilled"} cap=${config.stocks.maxFraction} ` +
            `reserve=${reserve} balance=${cash}`,
        );
        break;
      }

      case "placeLimit":
      case "cancelOrder":
      case "buyAccess": {
        // Order-book lifecycle and the access ladder are S3/S6; the executor
        // records the intent instead of guessing a partially wired call.
        executed.push({
          action: action.kind,
          symbol: action.kind === "buyAccess" ? action.tier : action.order.symbol,
          shares:
            action.kind === "placeLimit" || action.kind === "cancelOrder" ? action.order.shares : 0,
          ok: false,
          detail: `${action.kind} is not wired in this job`,
        });
        break;
      }
    }
  }

  const portfolio = exitFailed ? ledger.portfolio : (decision.portfolio ?? ledger.portfolio);
  const nextLedger: StocksLedger = {
    ...ledger,
    ...(portfolio === undefined ? {} : { portfolio }),
    ...(traded ? { lastTradeAt: now } : {}),
  };

  return { ledger: nextLedger, executed, logs };
}

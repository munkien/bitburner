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
 * Each exit action carries its own realized delta; the executor accrues it
 * only when that exit actually fills. A refused exit contributes nothing and
 * its position stays visible, so the next cycle re-plans it. The strategy's
 * tentative `decision.portfolio` (which assumes every planned exit succeeds) is
 * adopted only when they did; on a partial failure the ledger is rebuilt from
 * the persisted P&L plus the exits that succeeded, so a single refusal can
 * neither discard a real loss nor fabricate one.
 *
 * Halt safety: when any exit refused in this cycle, entries are deferred to the
 * next cycle. A profitable clearing exit may have been the only reason the
 * strategy thought the portfolio halt could be lifted; buying on the same tick
 * while the durable `haltedAt` still stands would breach the halt. Exits are
 * still attempted independently, so the refused close is retried next cycle.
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

/** Actions that open exposure; deferred when an exit in the same set failed. */
type PendingEntry = Extract<StockAction, { kind: "enterLong" | "enterShort" | "placeLimit" }>;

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
  let failedExits = 0;
  let realizedFromExits = 0;
  // Entry actions are collected and only run on a clean exit cycle.
  const pendingEntries: PendingEntry[] = [];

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
        const realizedPnl = Number.isFinite(action.realizedPnl) ? action.realizedPnl : 0;
        if (!ok) {
          failedExits += 1;
        } else {
          traded = true;
          realizedFromExits += realizedPnl;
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
        // C3: symbol, side, shares, price and the reason for every exit.
        logs.push(
          `stocks: exit symbol=${action.symbol} side=${action.kind} shares=${action.shares} ` +
            `price=${ok ? price : "unfilled"} cap=${config.stocks.maxFraction} ` +
            `reserve=${reserve} balance=${cash} reason=${action.reason}`,
        );
        break;
      }

      case "enterLong":
      case "enterShort":
      case "placeLimit": {
        // Entries (market or maker) wait until every planned exit has been
        // attempted; see the halt-safety rule below.
        pendingEntries.push(action);
        break;
      }

      case "cancelOrder":
      case "buyAccess": {
        // Order-book lifecycle and the access ladder are S3/S6; the executor
        // records the intent instead of guessing a partially wired call.
        executed.push({
          action: action.kind,
          symbol: action.kind === "buyAccess" ? action.tier : action.order.symbol,
          shares: action.kind === "buyAccess" ? 0 : action.order.shares,
          ok: false,
          detail: `${action.kind} is not wired in this job`,
        });
        break;
      }
    }
  }

  // Halt safety: a refused exit may have been the profitable close that would
  // clear a persisted portfolio halt. The durable `haltedAt` still stands, so
  // no entry may open on this tick. Deferring (rather than dropping) the
  // entries lets the next cycle re-observe the position, retry the close and
  // re-decide against the real ledger.
  if (failedExits > 0) {
    const reason =
      `${failedExits} exit${failedExits === 1 ? "" : "s"} refused this cycle; ` +
      "entries deferred to the next cycle";
    for (const action of pendingEntries) {
      const symbol = action.kind === "placeLimit" ? action.order.symbol : action.symbol;
      const shares = action.kind === "placeLimit" ? action.order.shares : action.shares;
      executed.push({
        action: action.kind,
        symbol,
        shares,
        ok: false,
        detail: `deferred: ${reason}`,
      });
      logs.push(`stocks: deferred ${action.kind} ${symbol} shares=${shares} reason=${reason}`);
    }
  } else {
    for (const action of pendingEntries) {
      if (action.kind === "placeLimit") {
        executed.push({
          action: action.kind,
          symbol: action.order.symbol,
          shares: action.order.shares,
          ok: false,
          detail: `${action.kind} is not wired in this job`,
        });
        continue;
      }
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
    }
  }

  // Per-exit accounting: with no refused exit the strategy's tentative state is
  // exact. With one or more refusals, keep the persisted baseline and add only
  // the deltas that actually filled; the unexecuted position remains in the
  // next observation and is retried, and the halt is re-evaluated from the
  // persisted realized P&L at the start of that next cycle.
  const previous = ledger.portfolio;
  let portfolio: StocksLedger["portfolio"];
  if (decision.portfolio === undefined) {
    portfolio = previous;
  } else if (failedExits === 0) {
    portfolio = decision.portfolio;
  } else {
    const baseRealized =
      previous !== undefined && Number.isFinite(previous.realizedPnl) ? previous.realizedPnl : 0;
    portfolio = {
      startValue: previous?.startValue ?? decision.portfolio.startValue,
      realizedPnl: baseRealized + realizedFromExits,
      haltedAt: previous?.haltedAt ?? null,
    };
  }

  const nextLedger: StocksLedger = {
    ...ledger,
    ...(portfolio === undefined ? {} : { portfolio }),
    ...(traded ? { lastTradeAt: now } : {}),
  };

  return { ledger: nextLedger, executed, logs };
}

/**
 * The stock executor: the only module that writes through `ns.stock.*`.
 *
 * Responsibilities:
 *
 * - Exits are always market orders (closing exposure must never wait for a
 *   fill), so a refused exit is reported and retried by the next decision.
 * - Long entries use the maker-style limit path when the order book is
 *   available and fall back to market orders otherwise. Short entries are
 *   always market `buyShort` orders: a short limit buy is an unbounded
 *   stop-buy and could breach the reserve between ticks (spec § 7.6).
 * - Two durable one-probe capabilities are handled here, because a refusal can
 *   only be discovered by calling the game:
 *     * shorts (`buyShort`) refused without BitNode-8 / Source-File 8 L2,
 *     * the order book (`placeOrder` / `getOrders`) refused without BN8 / SF8 L3.
 *   A refusal sets a ledger flag exactly once, logs once, and is never retried.
 *   The flag is durable, so a restart (which reloads the ledger) does not probe
 *   again. A refused probe never throws out of the tick.
 * - Our limit submissions carry `submittedAt` in `ledger.stocks.openOrders`
 *   because v3.0.1 `getOrders` reports no timestamp. They are reconciled against
 *   `getOrders` each cycle: orders absent from the book are dropped (filled or
 *   cancelled elsewhere) and orders two stock updates old are cancelled.
 * - The ledger is persisted *before* an irreversible order when the caller
 *   provides a `persist` hook. If that write fails the order is refused, so the
 *   durable state can never disagree with a live order.
 *
 * P&L is decided by the pure strategy from the observed market price, not from
 * the fill (the game fills at bid/ask while the oracle uses the tick price).
 * Each exit action carries its own realized delta; the executor accrues it only
 * when that exit actually fills. A refused exit contributes nothing and its
 * position stays visible, so the next cycle re-plans it. The strategy's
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
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import type {
  OpenOrder,
  PositionType,
  StockAction,
  StockDecision,
  StockPort,
  StocksLedger,
} from "./types.ts";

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
  /** Orchestrator clock for `lastTradeAt` and order age; defaults to the wall clock. */
  readonly now?: number;
  /**
   * Durable write hook, called with the projected stock ledger *before* an
   * irreversible order. Returning false (or throwing) refuses that order: the
   * suite never places an order the ledger cannot account for after a restart.
   * Omitted in standalone/unit use; the returned ledger is then persisted by the
   * caller, exactly as before.
   */
  readonly persist?: (ledger: StocksLedger) => boolean;
  /**
   * Market-update duration used for stale-order cancellation. Defaults to
   * `getConstants().msPerStockUpdate`; when that is unreadable no order is
   * cancelled (the age cannot be derived, and guessing would be unsafe).
   */
  readonly msPerStockUpdate?: number;
}

/** Actions that open exposure; deferred when an exit in the same set failed. */
type PendingEntry = Extract<StockAction, { kind: "enterLong" | "enterShort" | "placeLimit" }>;

/** The maker entry a limit action describes. Long-only (spec § 7.6). */
interface MakerEntry {
  readonly symbol: string;
  readonly shares: number;
  readonly price: number;
}

interface ProbeRecord {
  readonly reason: string;
  readonly at: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function finitePrice(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** Stable identity for a game order: v3.0.1 reports exactly these four fields. */
function orderKey(order: {
  readonly symbol: string;
  readonly shares: number;
  readonly price: number;
  readonly type: string;
  readonly position: string;
}): string {
  return `${order.symbol}|${order.shares}|${order.price}|${order.type}|${order.position}`;
}

function updateDuration(stock: StockPort, options: StockExecutionOptions): number | undefined {
  if (options.msPerStockUpdate !== undefined) {
    return finitePrice(options.msPerStockUpdate) ? options.msPerStockUpdate : undefined;
  }
  try {
    const value = stock.getConstants().msPerStockUpdate;
    return finitePrice(value) ? value : undefined;
  } catch {
    // Unknown cadence: defer cancellation rather than guess an age.
    return undefined;
  }
}

/**
 * Reconcile the ledger's submissions against the live order book.
 *
 * The game reports no timestamps, so the ledger owns `submittedAt`. An order
 * the game no longer reports has filled or been cancelled elsewhere and is
 * dropped; an order older than two stock updates is cancelled explicitly.
 * A `getOrders()`/`cancelOrder()` refusal is the order-book probe failing: the
 * durable flag is set and the tracked list is cleared so it is never retried.
 */
function reconcileOrders(
  stock: StockPort,
  tracked: readonly OpenOrder[],
  disabled: ProbeRecord | undefined,
  now: number,
  msPerStockUpdate: number | undefined,
): {
  readonly openOrders: OpenOrder[];
  readonly orderBookDisabled: ProbeRecord | undefined;
  readonly logs: string[];
} {
  if (tracked.length === 0) {
    return { openOrders: [], orderBookDisabled: disabled, logs: [] };
  }
  // Once the book is durably disabled no order can be managed: drop the list so
  // a refused capability is never retried.
  if (disabled !== undefined) {
    return {
      openOrders: [],
      orderBookDisabled: disabled,
      logs: [
        `stocks: order book disabled (${disabled.reason}); dropped ${tracked.length} tracked order(s)`,
      ],
    };
  }

  let reported: Readonly<
    Record<string, readonly { shares: number; price: number; type: string; position: string }[]>
  >;
  try {
    reported = stock.getOrders();
  } catch (error) {
    const reason = messageOf(error);
    return {
      openOrders: [],
      orderBookDisabled: { reason, at: now },
      logs: [`stocks: order book disabled: ${reason}; dropped ${tracked.length} tracked order(s)`],
    };
  }

  // Consume each reported row at most once so duplicate submissions reconcile
  // one-to-one rather than all against the same row.
  const remaining: string[] = [];
  for (const [symbol, rows] of Object.entries(reported)) {
    for (const row of rows) {
      remaining.push(orderKey({ symbol, ...row }));
    }
  }

  const live: OpenOrder[] = [];
  const logs: string[] = [];
  for (const order of tracked) {
    const index = remaining.indexOf(orderKey(order));
    if (index === -1) {
      // Absent from the book: filled or cancelled outside our control.
      continue;
    }
    remaining.splice(index, 1);
    live.push(order);
  }

  if (msPerStockUpdate === undefined) {
    return { openOrders: live, orderBookDisabled: disabled, logs };
  }

  const maxAge = msPerStockUpdate * 2;
  const kept: OpenOrder[] = [];
  for (const order of live) {
    const age = now - order.submittedAt;
    if (!(age >= maxAge)) {
      kept.push(order);
      continue;
    }
    let cancelled = false;
    let error: string | undefined;
    try {
      cancelled = stock.cancelOrder(
        order.symbol,
        order.shares,
        order.price,
        order.type,
        order.position,
      );
    } catch (thrown) {
      error = messageOf(thrown);
    }
    if (error !== undefined) {
      // The book itself is unusable (SF8 L3 refusal): disable durably.
      return {
        openOrders: [],
        orderBookDisabled: { reason: error, at: now },
        logs: [
          ...logs,
          `stocks: order book disabled: ${error}; dropped ${tracked.length} tracked order(s)`,
        ],
      };
    }
    // A false return means the order disappeared between `getOrders` and here:
    // treat it as filled/cancelled elsewhere and drop it either way.
    logs.push(
      `stocks: cancel symbol=${order.symbol} side=${order.type} shares=${order.shares} ` +
        `price=${order.price} reason=stale age=${age}ms (${maxAge}ms = 2 stock updates)` +
        (cancelled ? "" : "; already absent from the book"),
    );
  }

  return { openOrders: kept, orderBookDisabled: disabled, logs };
}

/**
 * Execute one pure decision. Never throws: a refused game call (including a
 * capability probe) becomes a failed action and a log line, so a stock problem
 * cannot wedge the tick.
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
  const stock = ns.stock;
  const msPerStockUpdate = updateDuration(stock, options);
  let cash = 0;
  try {
    cash = ns.getPlayer().money;
  } catch {
    // Logging only; an unreadable balance never blocks an exit.
  }
  let commission: number | undefined;
  try {
    const value = stock.getConstants().StockMarketCommission;
    if (Number.isFinite(value) && value >= 0) {
      commission = value;
    }
  } catch {
    // Unknown commission: only the fallback cost estimate is skipped, never the
    // spend gate itself (the game's own `getPurchaseCost` remains authoritative).
  }

  let traded = false;
  let failedExits = 0;
  let realizedFromExits = 0;
  let shortsDisabled: ProbeRecord | undefined = ledger.shortsDisabled;
  let orderBookDisabled: ProbeRecord | undefined = ledger.orderBookDisabled;
  let shortsProbedAt: number | undefined = ledger.shortsProbedAt;
  let openOrders: OpenOrder[] = [...(ledger.openOrders ?? [])];
  let portfolio: StocksLedger["portfolio"];
  // Entry actions are collected and only run on a clean exit cycle.
  const pendingEntries: PendingEntry[] = [];

  const snapshot = (orders: readonly OpenOrder[] = openOrders): StocksLedger => ({
    ...ledger,
    ...(portfolio === undefined ? {} : { portfolio }),
    ...(shortsDisabled === undefined ? {} : { shortsDisabled }),
    ...(orderBookDisabled === undefined ? {} : { orderBookDisabled }),
    ...(shortsProbedAt === undefined ? {} : { shortsProbedAt }),
    ...(orders.length === 0 && ledger.openOrders === undefined ? {} : { openOrders: orders }),
    ...(traded ? { lastTradeAt: now } : {}),
  });

  /**
   * The live balance at execution time. The strategy sized against the balance
   * it observed; another module may have spent between observe and act, so every
   * entry is re-gated against this value. An unreadable balance keeps the last
   * known one (never zero, which would fabricate capital).
   */
  const liveCash = (): number => {
    try {
      const value = ns.getPlayer().money;
      if (Number.isFinite(value)) {
        cash = value;
      }
    } catch {
      // Keep the last readable balance.
    }
    return cash;
  };

  /**
   * The cash an entry commits, from the game when available (it knows the
   * current ask/bid and commission). Falls back to `price × shares + commission`
   * only when the game's own estimate is unreadable and both inputs are known.
   * Undefined means the cost cannot be established, so the entry is refused.
   */
  const entryCost = (
    symbol: string,
    shares: number,
    position: PositionType,
    fallbackPrice: number,
  ): number | undefined => {
    try {
      const cost = stock.getPurchaseCost(symbol, shares, position);
      if (Number.isFinite(cost) && cost >= 0) {
        return cost;
      }
    } catch {
      // Fall through to the arithmetic estimate.
    }
    if (finitePrice(fallbackPrice) && commission !== undefined) {
      return fallbackPrice * shares + commission;
    }
    return undefined;
  };

  interface EntryGate {
    readonly allowed: boolean;
    readonly reason?: string;
    readonly cost: number;
    readonly balance: number;
  }

  /**
   * The single entry gate (spec § 7.1/§ 7.3, Iron Law 5): every entry — market
   * or maker, long or short — is evaluated against the live balance, the shared
   * reserve and any cash already committed to live limit submissions at the
   * moment it would hit the wire. Exits never pass through here.
   */
  const gateEntry = (
    label: string,
    symbol: string,
    shares: number,
    position: PositionType,
    fallbackPrice: number,
  ): EntryGate => {
    const balance = liveCash();
    const cost = entryCost(symbol, shares, position, fallbackPrice);
    if (cost === undefined) {
      return {
        allowed: false,
        reason: "entry cost unavailable; refusing to spend blind",
        cost: 0,
        balance,
      };
    }
    const spend = evaluateSpend({
      label,
      balance: balance - pendingNotional,
      cost,
      reserve,
    });
    return {
      allowed: spend.allowed,
      ...(spend.allowed ? {} : { reason: spend.reason }),
      cost,
      balance,
    };
  };

  /** Persist before an irreversible order; false refuses the order. */
  const persistBeforeOrder = (candidate: StocksLedger): boolean => {
    if (options.persist === undefined) {
      return true;
    }
    try {
      return options.persist(candidate);
    } catch {
      return false;
    }
  };

  const persistBestEffort = (candidate: StocksLedger): void => {
    persistBeforeOrder(candidate);
  };

  // Step 1 (spec § 7.3): reconcile tracked submissions before acting.
  const reconciled = reconcileOrders(stock, openOrders, orderBookDisabled, now, msPerStockUpdate);
  openOrders = reconciled.openOrders;
  orderBookDisabled = reconciled.orderBookDisabled;
  logs.push(...reconciled.logs);

  // Capacity/sizing notes from the pure strategy (e.g. a getMaxShares clamp).
  // Logging them keeps a clipped order observable to the acceptance fixture.
  for (const note of decision.notes ?? []) {
    logs.push(`stocks: note symbol=${note.symbol} reason=${note.reason}`);
  }

  // Step 2: exits are always market orders and are never blocked by capital,
  // the per-symbol cap, the shared reserve or the portfolio halt.
  for (const action of decision.actions) {
    switch (action.kind) {
      case "exitLong":
      case "exitShort": {
        const exitLong = action.kind === "exitLong";
        let price = 0;
        let error: string | undefined;
        try {
          price = exitLong
            ? stock.sellStock(action.symbol, action.shares)
            : stock.sellShort(action.symbol, action.shares);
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
        // C3: symbol, side, shares, price, expected edge and the reason for
        // every exit. `cap=exit` states that no allocation cap applies: closing
        // exposure is always allowed.
        logs.push(
          `stocks: exit symbol=${action.symbol} side=${action.kind} shares=${action.shares} ` +
            `price=${ok ? price : "unfilled"} edge=${edgeOf(decision, action.symbol)} ` +
            `cap=exit reserve=${reserve} balance=${liveCash()} ` +
            `reason=${action.reason}`,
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

      case "cancelOrder": {
        // A durably disabled book must never be called again: every game call
        // would re-trigger the same SF8 L3 refusal. Drop the tracked row and
        // report the skip instead of probing a capability we already know is
        // refused.
        if (orderBookDisabled !== undefined) {
          openOrders = openOrders.filter((order) => orderKey(order) !== orderKey(action.order));
          executed.push({
            action: action.kind,
            symbol: action.order.symbol,
            shares: action.order.shares,
            ok: false,
            detail: `skipped: order book disabled (${orderBookDisabled.reason})`,
          });
          logs.push(
            `stocks: cancel skipped symbol=${action.order.symbol} side=${action.order.type} ` +
              `shares=${action.order.shares} price=${action.order.price} ` +
              `reason=order book disabled (${orderBookDisabled.reason})`,
          );
          break;
        }
        let cancelled = false;
        let error: string | undefined;
        try {
          cancelled = stock.cancelOrder(
            action.order.symbol,
            action.order.shares,
            action.order.price,
            action.order.type,
            action.order.position,
          );
        } catch (thrown) {
          error = messageOf(thrown);
        }
        if (error !== undefined) {
          // A refused cancel is the same durable book refusal as any other call.
          orderBookDisabled = orderBookDisabled ?? { reason: error, at: now };
          if (openOrders.length > 0) {
            openOrders = [];
          }
          persistBestEffort(snapshot());
          logs.push(`stocks: order book disabled: ${error}; dropped tracked order(s)`);
        } else {
          openOrders = openOrders.filter((order) => orderKey(order) !== orderKey(action.order));
        }
        const ok = error === undefined;
        executed.push({
          action: action.kind,
          symbol: action.order.symbol,
          shares: action.order.shares,
          ok,
          detail: ok
            ? `cancelled ${action.order.symbol} ${action.order.type} ${action.order.shares} @ ${action.order.price} (${action.reason})` +
              (cancelled ? "" : "; already absent from the book")
            : `cancel refused: ${error}`,
        });
        logs.push(
          `stocks: cancel symbol=${action.order.symbol} side=${action.order.type} ` +
            `shares=${action.order.shares} price=${action.order.price} ` +
            `ok=${ok} found=${cancelled} reason=${action.reason}`,
        );
        break;
      }

      case "buyAccess": {
        // The access ladder is S3; the executor records the intent instead of
        // guessing a partially wired call.
        executed.push({
          action: action.kind,
          symbol: action.tier,
          shares: 0,
          ok: false,
          detail: `${action.kind} is not wired in this job`,
        });
        break;
      }
    }
  }

  // Exits are done: fix the portfolio state now, before any entry. Every
  // pre-order ledger write below then carries the realized P&L and halt that
  // the exits produced, not a stale baseline.
  const previous = ledger.portfolio;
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

  const submittedOrders: OpenOrder[] = [];

  // Cash already spoken for by live limit submissions: a pending buy will
  // consume cash when it fills. New entries must leave the reserve intact after
  // those fills, or several makers could collectively dip below it.
  let pendingNotional = 0;
  for (const order of openOrders) {
    pendingNotional += order.shares * order.price + (commission ?? 0);
  }

  /**
   * Attempt a long maker entry. Returns true when the submission was handled
   * (placed or refused with a final result); false means the caller should
   * fall back to a market order.
   *
   * Maker entries are long-only: a long `Limit Buy Order` fills at
   * `price <= limit`, so the reservation bounds its cost. A short limit buy is
   * an unbounded stop-buy and could breach the reserve between ticks, so every
   * short entry is executed as a market `buyShort` instead (spec § 7.6).
   */
  const tryMakerEntry = (action: PendingEntry, entry: MakerEntry, capFraction: number): boolean => {
    if (orderBookDisabled !== undefined) {
      return false;
    }
    const position: PositionType = "L";
    const side = "limit-long";
    const order: OpenOrder = {
      symbol: entry.symbol,
      shares: entry.shares,
      price: entry.price,
      type: "Limit Buy Order",
      position,
      submittedAt: now,
    };
    const notional = entry.shares * entry.price + (commission ?? 0);
    // Every entry is re-gated at execution time against the live balance and
    // the shared reserve. A limit submission also reserves its full notional
    // until it fills or is cancelled.
    const gate = gateEntry(action.kind, entry.symbol, entry.shares, position, entry.price);
    const orderCost = Math.max(gate.cost, notional);
    if (!gate.allowed || orderCost > gate.balance - reserve - pendingNotional) {
      const reason =
        gate.reason ??
        `cost ${orderCost} would breach reserve ${reserve} from balance ${gate.balance}`;
      executed.push({
        action: action.kind,
        symbol: entry.symbol,
        shares: entry.shares,
        ok: false,
        detail: `refused: ${reason}`,
      });
      logs.push(
        `stocks: ${action.kind} symbol=${entry.symbol} side=${side} shares=${entry.shares} ` +
          `price=${entry.price} edge=${edgeOf(decision, entry.symbol)} cap=${capFraction} ` +
          `reserve=${reserve} balance=${gate.balance} refused: ${reason}`,
      );
      return true;
    }
    const projected = snapshot([...openOrders, order]);
    // Ledger before order: a failed write refuses the submission.
    if (!persistBeforeOrder(projected)) {
      executed.push({
        action: action.kind,
        symbol: entry.symbol,
        shares: entry.shares,
        ok: false,
        detail: "refused: ledger write failed before placeOrder",
      });
      logs.push(
        `stocks: ${action.kind} symbol=${entry.symbol} side=${side} shares=${entry.shares} ` +
          `price=${entry.price} edge=${edgeOf(decision, entry.symbol)} cap=${capFraction} ` +
          `reserve=${reserve} refused: ledger write failed before the order`,
      );
      return true;
    }
    openOrders = [...openOrders, order];

    let placed = false;
    let error: string | undefined;
    try {
      placed = stock.placeOrder(
        order.symbol,
        order.shares,
        order.price,
        order.type,
        order.position,
      );
    } catch (thrown) {
      error = messageOf(thrown);
    }

    if (error !== undefined) {
      // Durable one-probe transition: drop the phantom submission, remember the
      // reason and execute this entry as a market order.
      openOrders = openOrders.slice(0, -1);
      orderBookDisabled = { reason: error, at: now };
      persistBestEffort(snapshot());
      logs.push(
        `stocks: order book disabled: ${error} (symbol=${entry.symbol}, at=${now}); ` +
          "falling back to market orders",
      );
      return false;
    }
    if (!placed) {
      // The call worked but rejected this order: not a capability refusal, so
      // no durable flag. Fall back to a market order for this entry.
      openOrders = openOrders.slice(0, -1);
      persistBestEffort(snapshot());
      logs.push(
        `stocks: limit entry not placed symbol=${entry.symbol} shares=${entry.shares} ` +
          `price=${entry.price}; falling back to a market order`,
      );
      return false;
    }

    submittedOrders.push(order);
    pendingNotional += orderCost;
    executed.push({
      action: action.kind,
      symbol: entry.symbol,
      shares: entry.shares,
      ok: true,
      detail: `limit buy ${entry.shares} ${entry.symbol} @ ${entry.price}`,
    });
    // C3: symbol, side, shares, price, expected edge, applied cap, reserve.
    logs.push(
      `stocks: ${action.kind} symbol=${entry.symbol} side=${side} ` +
        `shares=${entry.shares} price=${entry.price} edge=${edgeOf(decision, entry.symbol)} ` +
        `cap=${capFraction} reserve=${reserve} balance=${gate.balance}`,
    );
    return true;
  };

  /** A market entry, including the shorts capability probe. */
  const runMarketEntry = (
    action: Extract<PendingEntry, { kind: "enterLong" | "enterShort" }>,
  ): void => {
    const long = action.kind === "enterLong";
    const symbol = action.symbol;
    const side = long ? "buy" : "short";
    const position: PositionType = long ? "L" : "S";
    const capFraction = action.capFraction;
    if (!long && shortsDisabled !== undefined) {
      executed.push({
        action: action.kind,
        symbol,
        shares: action.shares,
        ok: false,
        detail: `shorts disabled: ${shortsDisabled.reason}`,
      });
      logs.push(
        `stocks: skip short symbol=${symbol} side=${side} shares=${action.shares} ` +
          `edge=${edgeOf(decision, symbol)} cap=${capFraction} reserve=${reserve} ` +
          `reason=shorts disabled (${shortsDisabled.reason})`,
      );
      return;
    }

    // The live entry price is read for the C3 line and as the last-resort cost
    // estimate; the game's `getPurchaseCost` stays authoritative.
    let marketPrice = 0;
    try {
      marketPrice = long ? stock.getAskPrice(symbol) : stock.getBidPrice(symbol);
    } catch {
      // Unknown price: `getPurchaseCost` may still answer, else the gate refuses.
    }

    // Re-gate at execution time (spec § 7.1/§ 7.3): the strategy sized against
    // the observe-time balance, but another module may have spent since.
    const gate = gateEntry(action.kind, symbol, action.shares, position, marketPrice);
    if (!gate.allowed) {
      executed.push({
        action: action.kind,
        symbol,
        shares: action.shares,
        ok: false,
        detail: `refused: ${gate.reason ?? "spend gate refused the entry"}`,
      });
      logs.push(
        `stocks: ${action.kind} symbol=${symbol} side=${side} shares=${action.shares} ` +
          `price=${finitePrice(marketPrice) ? marketPrice : "unknown"} ` +
          `edge=${edgeOf(decision, symbol)} cap=${capFraction} reserve=${reserve} ` +
          `balance=${gate.balance} refused: ${gate.reason ?? "spend gate refused"}`,
      );
      return;
    }

    let price = 0;
    let error: string | undefined;
    // Ledger before order: the durable state (realized P&L, halt, capability
    // flags) must exist before an irreversible market order. Exits are the one
    // exception: refusing to close exposure would be worse than a lost write.
    if (!persistBeforeOrder(snapshot())) {
      executed.push({
        action: action.kind,
        symbol,
        shares: action.shares,
        ok: false,
        detail: "refused: ledger write failed before the market order",
      });
      logs.push(
        `stocks: ${action.kind} symbol=${symbol} side=${side} shares=${action.shares} ` +
          `price=${finitePrice(marketPrice) ? marketPrice : "unknown"} ` +
          `edge=${edgeOf(decision, symbol)} cap=${capFraction} reserve=${reserve} ` +
          "refused: ledger write failed before the order",
      );
      return;
    }
    try {
      price = long ? stock.buyStock(symbol, action.shares) : stock.buyShort(symbol, action.shares);
    } catch (thrown) {
      error = messageOf(thrown);
    }

    const ok = error === undefined && finitePrice(price);
    if (ok) {
      traded = true;
      cash = liveCash();
      if (!long && shortsProbedAt === undefined) {
        // The first successful market short is the probe: only now may a short
        // entry use the maker limit path.
        shortsProbedAt = now;
        persistBestEffort(snapshot());
      }
    } else if (!long && shortsDisabled === undefined && error !== undefined) {
      // One probe, one durable transition. Longs keep trading in this same
      // cycle; the flag survives restarts and is never retried.
      shortsDisabled = { reason: error, at: now };
      persistBestEffort(snapshot());
      logs.push(
        `stocks: shorts disabled: ${error} (symbol=${symbol}, at=${now}); ` +
          "continuing long-only",
      );
    }
    const detail = ok
      ? `bought ${action.shares} ${symbol} at ${price}`
      : `entry refused: ${error ?? `price ${price}`}`;
    executed.push({
      action: action.kind,
      symbol,
      shares: action.shares,
      ok,
      detail,
    });
    // C3: symbol, side, shares, price, expected edge, applied cap, reserve.
    logs.push(
      `stocks: ${action.kind} symbol=${symbol} side=${side} shares=${action.shares} ` +
        `price=${ok ? price : "unfilled"} edge=${edgeOf(decision, symbol)} ` +
        `cap=${capFraction} reserve=${reserve} balance=${liveCash()}`,
    );
  };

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
        const order = action.order;
        if (orderBookDisabled !== undefined) {
          executed.push({
            action: action.kind,
            symbol: order.symbol,
            shares: order.shares,
            ok: false,
            detail: `order book disabled: ${orderBookDisabled.reason}`,
          });
          logs.push(
            `stocks: placeLimit ${order.symbol} shares=${order.shares} ` +
              `reason=order book disabled (${orderBookDisabled.reason})`,
          );
          continue;
        }
        // Maker entries are long-only (spec § 7.6). A short submission is
        // never valid: shorts are always market `buyShort` orders, so a
        // short resting order is refused rather than placed.
        if (order.position !== "L" || order.type !== "Limit Buy Order") {
          executed.push({
            action: action.kind,
            symbol: order.symbol,
            shares: order.shares,
            ok: false,
            detail: "refused: maker entries are long-only (shorts are market orders)",
          });
          logs.push(
            `stocks: placeLimit refused symbol=${order.symbol} side=limit-${order.position} ` +
              `shares=${order.shares} price=${order.price} ` +
              "reason=maker entries are long-only; shorts use buyShort",
          );
          continue;
        }
        const entry: MakerEntry = {
          symbol: order.symbol,
          shares: order.shares,
          price: order.price,
        };
        // Log the applied capFraction carried by the action, never the
        // configured `maxFraction` ceiling.
        if (!tryMakerEntry(action, entry, action.capFraction)) {
          executed.push({
            action: action.kind,
            symbol: order.symbol,
            shares: order.shares,
            ok: false,
            detail: "placeLimit could not be submitted",
          });
        }
        continue;
      }

      const long = action.kind === "enterLong";
      const limitPrice = action.limitPrice;
      // Maker entries are long-only (spec § 7.6): a long limit buy's cost is
      // bounded by its limit, so the reserve holds through the fill. Shorts
      // always take the market path below.
      const makerPossible =
        long && orderBookDisabled === undefined && limitPrice !== null && finitePrice(limitPrice);
      if (makerPossible && limitPrice !== null) {
        // One pending maker per symbol and side: the strategy re-emits the same
        // target every update, so submitting again would stack duplicate fills
        // past the per-symbol cap. The stale-cancel pass above frees the slot
        // after two updates, when a fresh order may be placed.
        const pending = openOrders.some(
          (order) =>
            order.symbol === action.symbol &&
            order.type === "Limit Buy Order" &&
            order.position === "L",
        );
        if (pending) {
          executed.push({
            action: action.kind,
            symbol: action.symbol,
            shares: action.shares,
            ok: false,
            detail: "skipped: a maker order for this symbol/side is already pending",
          });
          logs.push(
            `stocks: skip ${action.kind} symbol=${action.symbol} shares=${action.shares} ` +
              `reason=maker order already pending at ${limitPrice}`,
          );
          continue;
        }
        const handled = tryMakerEntry(
          action,
          {
            symbol: action.symbol,
            shares: action.shares,
            price: limitPrice,
          },
          action.capFraction,
        );
        if (handled) {
          continue;
        }
      }
      runMarketEntry(action);
    }
  }

  // Reconcile again after submissions: a marketable limit fills inside
  // `placeOrder`, so it is absent from `getOrders` immediately. Dropping it now
  // keeps the returned ledger truthful within the same tick.
  if (submittedOrders.length > 0 && orderBookDisabled === undefined) {
    const after = reconcileOrders(stock, openOrders, orderBookDisabled, now, msPerStockUpdate);
    openOrders = after.openOrders;
    orderBookDisabled = after.orderBookDisabled;
    logs.push(...after.logs);
    // Every submitted order that vanished filled inside placeOrder.
    const liveCounts = new Map<string, number>();
    for (const order of after.openOrders) {
      const key = orderKey(order);
      liveCounts.set(key, (liveCounts.get(key) ?? 0) + 1);
    }
    for (const order of submittedOrders) {
      const key = orderKey(order);
      const count = liveCounts.get(key) ?? 0;
      if (count > 0) {
        liveCounts.set(key, count - 1);
      } else {
        traded = true;
      }
    }
  }

  return {
    ledger: snapshot(),
    executed,
    logs,
  };
}

/** The decision's expected edge for a symbol, or `unknown` when not carried. */
function edgeOf(decision: StockDecision, symbol: string): number | string {
  const edge = decision.edges?.[symbol];
  return typeof edge === "number" && Number.isFinite(edge) ? edge : "unknown";
}

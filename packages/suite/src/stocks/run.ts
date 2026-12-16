/**
 * One stocks worker evaluation: observe → decide → access → execute → status.
 *
 * Mirrors the old orchestrator's stock tick, but runs inside `stocks/worker.ts`.
 * The worker polls every second (the old orchestrator tick) while the market
 * action set is still gated to `actEveryStockUpdates × msPerStockUpdate`, and
 * the status slice is produced every `statusEveryTicks` worker cycles.
 *
 * Spend guards stay at execution time: every access purchase re-checks the
 * live wallet (`getPlayer().money`), every entry re-reads live money inside
 * `executeStocks`, and both use the shared reserve. A concurrent phase purchase
 * therefore cannot make this worker breach the reserve or a configured cap.
 */
import type { Config } from "../config/types.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type { SavingFor } from "../orchestrator/types.ts";
import {
  nextAccessPurchase,
  purchaseAccess,
  type AccessPlan,
  type AccessPurchaseResult,
} from "./access.ts";
import { executeStocks, type StockExecution } from "./execute.ts";
import { observeStocks } from "./observe.ts";
import { stockStatusSummary } from "./status.ts";
import { decideStocks } from "./strategy.ts";
import { stocksLedgerOrEmpty } from "./types.ts";
import type { StockDecision, StockObservation, StocksLedger, StocksStatus } from "./types.ts";

export interface StocksCycleNs extends Pick<NsPort, "stock" | "getPlayer" | "print"> {}

export interface StocksCycleOptions {
  /** Durable stock state before this cycle. */
  readonly state: StocksLedger;
  /** 0-based worker evaluation count, used for `statusEveryTicks`. */
  readonly cycle: number;
  /** Loop-local timestamp of the last action set; absent means due now. */
  readonly lastActionAt?: number;
  /** Loop-local latest decision reason, threaded between cycles. */
  readonly reason?: string;
  /** Main signal: pause discretionary entries and access while set. */
  readonly savingFor?: SavingFor | null;
  /** Main signal: ledger marks the current BitNode complete. */
  readonly bitnodeComplete?: boolean;
  /** Persist a projected state before an irreversible order. */
  readonly persist?: (candidate: StocksLedger) => boolean;
}

export interface StocksCycleResult {
  readonly state: StocksLedger;
  readonly status?: StocksStatus;
  readonly observation: StockObservation;
  readonly decision?: StockDecision;
  readonly accessPlan?: AccessPlan | null;
  readonly access?: AccessPurchaseResult;
  readonly execution?: StockExecution;
  readonly actionAt?: number;
  readonly reason?: string;
  readonly lines: readonly string[];
}

/** The decision's reason for a failed evaluation, matching `withStocks`. */
function failedDecision(error: unknown, ledger: StocksLedger): StockDecision {
  const message = error instanceof Error ? error.message : String(error);
  return Object.freeze({
    actions: Object.freeze([]),
    halt: "none",
    reason: `evaluation failed: ${message}`,
    tuning: ledger.tuning,
  });
}

function savingReason(savingFor: SavingFor): string {
  return `paused: saving for ${savingFor.name} at ${savingFor.price}`;
}

/** Hold new exposure while main is saving, but keep exits and cancellations. */
function gateForSaving(decision: StockDecision, savingFor: SavingFor): StockDecision {
  const actions = decision.actions.filter(
    (action) =>
      action.kind === "exitLong" || action.kind === "exitShort" || action.kind === "cancelOrder",
  );
  const hold = savingReason(savingFor);
  return {
    ...decision,
    actions,
    reason: decision.reason === undefined ? hold : `${hold}; ${decision.reason}`,
  };
}

/**
 * Whether this cycle falls on a market update due under
 * `actEveryStockUpdates × msPerStockUpdate`.
 */
export function stocksActionDue(
  observation: StockObservation,
  config: Pick<Config, "stocks">,
  now: number,
  lastActionAt: number | undefined,
): boolean {
  if (lastActionAt === undefined) {
    return true;
  }
  const msPerStockUpdate = observation.msPerStockUpdate;
  if (
    msPerStockUpdate === undefined ||
    !Number.isFinite(msPerStockUpdate) ||
    msPerStockUpdate <= 0
  ) {
    // Unknown cadence: evaluate every cycle rather than wait forever.
    return true;
  }
  const every = Math.max(1, Math.floor(config.stocks.actEveryStockUpdates));
  return now - lastActionAt >= every * msPerStockUpdate;
}

function liveBalance(ns: Pick<NsPort, "getPlayer">, fallback: number): number {
  try {
    const money = ns.getPlayer().money;
    return Number.isFinite(money) ? money : fallback;
  } catch {
    return fallback;
  }
}

/** Run one stock evaluation at `now`. Never throws for a failed strategy evaluation. */
export function runStocksCycle(
  ns: StocksCycleNs,
  config: Config,
  now: number,
  options: StocksCycleOptions,
): StocksCycleResult {
  const state = stocksLedgerOrEmpty(options.state);
  const observation = observeStocks(ns, {
    now,
    shortsDisabled: state.shortsDisabled !== undefined,
    orderBookDisabled: state.orderBookDisabled !== undefined,
    reconcileOrders: (state.openOrders?.length ?? 0) > 0,
  });
  const due = stocksActionDue(observation, config, now, options.lastActionAt);
  const savingFor = options.savingFor ?? null;
  const lines: string[] = [];
  const print = (line: string): void => {
    lines.push(line);
    ns.print(line);
  };

  if (!due) {
    const status =
      options.cycle % Math.max(1, Math.floor(config.stocks.statusEveryTicks)) === 0
        ? stockStatusSummary(observation, state, [], observation.access, options.reason)
        : undefined;
    return {
      state,
      ...(status === undefined ? {} : { status }),
      observation,
      ...(options.reason === undefined ? {} : { reason: options.reason }),
      ...(options.lastActionAt === undefined ? {} : { actionAt: options.lastActionAt }),
      lines,
    };
  }

  let decision: StockDecision;
  try {
    decision = decideStocks(
      observation,
      config,
      state,
      options.bitnodeComplete === true ? { bitnodeComplete: true } : {},
    );
  } catch (error) {
    decision = failedDecision(error, state);
  }
  if (savingFor !== null) {
    decision = gateForSaving(decision, savingFor);
  }
  const reason = decision.reason;
  print(
    `stocks: decision access=${observation.access} actions=${decision.actions.length} reason=${reason ?? ""}`,
  );

  let accessPlan: AccessPlan | null = null;
  let access: AccessPurchaseResult | undefined;
  if (savingFor === null) {
    try {
      accessPlan = nextAccessPurchase(observation, config, state);
    } catch {
      accessPlan = null;
    }
    if (accessPlan !== null) {
      // Re-check against the live wallet at execution time: another script may
      // have spent since the observation was taken.
      access = purchaseAccess(accessPlan, ns.stock, {
        balance: liveBalance(ns, observation.balance),
      });
      for (const line of access.logs) {
        print(line);
      }
    }
  }

  let execution: StockExecution;
  try {
    execution = executeStocks(decision, ns, config, state, {
      now,
      ...(options.persist === undefined ? {} : { persist: options.persist }),
    });
  } catch (error) {
    // executeStocks is written not to throw; belt-and-braces so a module bug
    // is reported and the loop keeps running.
    const message = error instanceof Error ? error.message : String(error);
    print(`ERROR stocks: execution failed: ${message}`);
    execution = {
      ledger: state,
      executed: [],
      logs: [],
    };
  }
  for (const line of execution.logs) {
    print(line);
  }

  const accessTier =
    access?.purchased === true && access.tier !== null ? access.tier : observation.access;
  const cadence = Math.max(1, Math.floor(config.stocks.statusEveryTicks));
  const status =
    options.cycle % cadence === 0
      ? stockStatusSummary(observation, execution.ledger, execution.executed, accessTier, reason)
      : undefined;

  return {
    state: execution.ledger,
    ...(status === undefined ? {} : { status }),
    observation,
    decision,
    ...(accessPlan === null ? {} : { accessPlan }),
    ...(access === undefined ? {} : { access }),
    execution,
    actionAt: now,
    ...(reason === undefined ? {} : { reason }),
    lines,
  };
}

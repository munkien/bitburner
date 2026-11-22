/**
 * The stock access ladder (spec § 7.1).
 *
 * The game sells three script-capable tiers, in order, and a fourth UI-only
 * purchase the suite must never make:
 *
 * | Tier | Charge | Cumulative | Unlocks |
 * |------|--------|------------|---------|
 * | WSE  | $200m  | $200m      | account  |
 * | TIX  | $5b    | $5.2b      | quotes, positions, market orders |
 * | 4S   | $25b   | $30.2b     | forecasts and volatility |
 * | (UI) | $1b    | —          | the in-game 4S data panel only |
 *
 * All money comes from `getConstants()` through `StockObservation.costs`; this
 * module never carries a cost literal. `nextAccessPurchase` is pure: the same
 * observation, config and ledger always produce the same plan, and the plan is
 * the *only* thing the purchase shell needs.
 *
 * A purchase requires every gate at once:
 *
 * 1. the stocks module and the access ladder are enabled,
 * 2. the cumulative tier cost is within `stocks.access.spendCap`,
 * 3. the balance is at least `netWorthMultiple × cumulative cost`,
 * 4. `evaluateSpend` allows the *incremental* charge against the shared
 *    reserve (the earlier tiers were already paid for, so charging the
 *    cumulative amount again would double-count them).
 *
 * One tier per cycle: the plan names exactly one next tier. A blocked plan is
 * still returned with a human-readable reason; `null` means there is nothing
 * left to buy (the 4S TIX API is already held).
 *
 * `purchaseAccess` is the thin imperative shell. It is the only writer in this
 * file, catches game refusals so a purchase can never wedge a tick, verifies
 * the resulting access flag, and returns one C3-style log line per attempted
 * purchase (cost/balance/cap/reserve). It never touches the UI-only 4S data.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import type { AccessTier, StockObservation, StockPort, StocksLedger } from "./types.ts";

/** The three tiers the suite may buy, in ladder order. */
export type PurchasableTier = Exclude<AccessTier, "none">;

/**
 * One planned ladder step.
 *
 * `allowed` is false when a gate refused the purchase. The plan still carries
 * the blocked tier's cost and the observed balance so callers can log a useful
 * status line (`tier … cost … balance …`), which is what the no-access
 * observation reason promises.
 */
export interface AccessPlan {
  readonly tier: PurchasableTier;
  /** Cumulative cost of the tier (WSE, WSE+TIX, WSE+TIX+4S). */
  readonly cost: number;
  /** The amount this purchase charges now (tier cost minus paid tiers). */
  readonly incrementalCost: number;
  readonly balance: number;
  /** Balance expected after the incremental charge. */
  readonly balanceAfter: number;
  readonly netWorthMultiple: number;
  readonly spendCap: number;
  readonly reserve: number;
  readonly allowed: boolean;
  readonly reason: string;
}

/** Result of attempting one plan. */
export interface AccessPurchaseResult {
  readonly purchased: boolean;
  readonly tier: PurchasableTier | null;
  /** Cumulative cost of the tier, or 0 when there was no tier to buy. */
  readonly cost: number;
  readonly incrementalCost: number;
  readonly balanceBefore: number;
  readonly balanceAfter: number;
  readonly spendCap: number;
  readonly reserve: number;
  readonly reason: string;
  /** One human-readable line per attempted purchase; empty for a blocked plan. */
  readonly logs: readonly string[];
}

/** The config slice the ladder reads. Thresholds live in config, never here. */
export type AccessConfig = Pick<Config, "stocks" | "spending" | "augmentations">;

/** The exact stock surface the purchase shell calls. */
export type AccessStockPort = Pick<
  StockPort,
  | "hasWseAccount"
  | "hasTixApiAccess"
  | "has4SDataTixApi"
  | "purchaseWseAccount"
  | "purchaseTixApi"
  | "purchase4SMarketDataTixApi"
>;

/** The next tier after `access`, or null when the ladder is complete. */
const NEXT_TIER: Readonly<Record<AccessTier, PurchasableTier | null>> = {
  none: "wse",
  wse: "tix",
  tix: "4s",
  "4s": null,
};

function cumulativeCost(observation: StockObservation, tier: PurchasableTier): number {
  switch (tier) {
    case "wse":
      return observation.costs.wse;
    case "tix":
      return observation.costs.tix;
    case "4s":
      return observation.costs.fourS;
  }
}

function incrementalCost(
  observation: StockObservation,
  tier: PurchasableTier,
  cumulative: number,
): number {
  switch (tier) {
    case "wse":
      return cumulative;
    case "tix":
      return cumulative - observation.costs.wse;
    case "4s":
      return cumulative - observation.costs.tix;
  }
}

function blocked(plan: Omit<AccessPlan, "allowed" | "reason">, reason: string): AccessPlan {
  return { ...plan, allowed: false, reason };
}

/**
 * Plan the next ladder step, or `null` when the suite already holds the 4S TIX
 * API. Pure: no `ns`, no clock, no module state; the observation is the only
 * source of balances and costs.
 *
 * `ledger` is accepted because the ladder is part of the durable stock module's
 * surface (spec § 4); the ladder itself derives everything from the observed
 * access flags, so no ledger field can make it buy a tier twice.
 */
export function nextAccessPurchase(
  observation: StockObservation,
  config: AccessConfig,
  _ledger: StocksLedger,
): AccessPlan | null {
  const tier = NEXT_TIER[observation.access];
  if (tier === null) {
    return null;
  }

  const cumulative = cumulativeCost(observation, tier);
  const incremental = incrementalCost(observation, tier, cumulative);
  const balance = observation.balance;
  const netWorthMultiple = config.stocks.access.netWorthMultiple;
  const spendCap = config.stocks.access.spendCap;
  const reserve = effectiveReserve(config);
  const base = {
    tier,
    cost: cumulative,
    incrementalCost: incremental,
    balance,
    balanceAfter: balance - incremental,
    netWorthMultiple,
    spendCap,
    reserve,
  };

  if (!config.stocks.enabled) {
    return blocked(base, "stocks module disabled; no access purchase");
  }
  if (!config.stocks.access.enabled) {
    return blocked(base, "stock access purchases disabled (stocks.access.enabled = false)");
  }
  if (!observation.costsValid) {
    return blocked(
      base,
      `stock access costs unavailable; refusing to buy ${tier} (cost ${cumulative}, balance ${balance})`,
    );
  }
  if (!Number.isFinite(incremental) || incremental < 0) {
    return blocked(
      base,
      `stock access ${tier} has invalid incremental cost ${incremental} ` +
        `(cumulative ${cumulative}); refusing to buy (balance ${balance})`,
    );
  }
  if (!Number.isFinite(spendCap) || cumulative > spendCap) {
    return blocked(
      base,
      `stock access ${tier} cumulative cost ${cumulative} exceeds ` +
        `stocks.access.spendCap ${spendCap} (balance ${balance})`,
    );
  }
  if (
    !Number.isFinite(netWorthMultiple) ||
    netWorthMultiple < 0 ||
    !Number.isFinite(balance) ||
    balance < netWorthMultiple * cumulative
  ) {
    return blocked(
      base,
      `stock access ${tier} cost ${cumulative} requires balance ${netWorthMultiple * cumulative} ` +
        `(${netWorthMultiple} × ${cumulative}), balance ${balance}`,
    );
  }

  const spend = evaluateSpend({
    label: `stock access ${tier}`,
    balance,
    cost: incremental,
    reserve,
  });
  if (!spend.allowed) {
    return blocked(base, spend.reason);
  }

  return {
    ...base,
    allowed: true,
    reason:
      `buy stock access ${tier}: cumulative cost ${cumulative}, ` +
      `incremental ${incremental}, balance ${balance}, spendCap ${spendCap}, reserve ${reserve}`,
  };
}

function logLine(result: AccessPurchaseResult, tier: PurchasableTier): string {
  const outcome = result.purchased ? "ok=true" : `ok=false reason=${result.reason}`;
  return (
    `stocks: access tier=${tier} cost=${result.cost} charge=${result.incrementalCost} ` +
    `balance=${result.balanceBefore} spendCap=${result.spendCap} reserve=${result.reserve} ${outcome}`
  );
}

/**
 * Execute one allowed plan.
 *
 * The tier's own purchase call is the only write. A game refusal (a `false`
 * return or an exception) is reported, never thrown: one refused purchase must
 * not stop the orchestrator or the rest of the stock module. The post-call
 * access flag is checked so a port that reports success without granting access
 * is treated as refused rather than believed.
 *
 * The plan's gates are re-checked against the balance that is current at the
 * moment of the write (`options.balance`, when the caller can supply a fresh
 * read). A stale or hand-built plan therefore cannot bypass `evaluateSpend`,
 * the access spend cap or the net-worth multiple.
 *
 * `purchase4SMarketData` is deliberately absent from the surface: the UI-only
 * 4S data panel is never bought. The 4S tier uses `purchase4SMarketDataTixApi`.
 */
export function purchaseAccess(
  plan: AccessPlan | null,
  stock: AccessStockPort,
  options: { readonly balance?: number } = {},
): AccessPurchaseResult {
  if (plan === null) {
    return {
      purchased: false,
      tier: null,
      cost: 0,
      incrementalCost: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      spendCap: 0,
      reserve: 0,
      reason: "no stock access tier to purchase (4S TIX API already held)",
      logs: [],
    };
  }

  const balance = options.balance ?? plan.balance;
  const base = {
    tier: plan.tier,
    cost: plan.cost,
    incrementalCost: plan.incrementalCost,
    balanceBefore: balance,
    balanceAfter: balance - plan.incrementalCost,
    spendCap: plan.spendCap,
    reserve: plan.reserve,
  };

  if (!plan.allowed) {
    // Already refused by a config/budget gate. The observation/status line owns
    // the explanation; do not touch the game or emit a per-tick noise line.
    return { ...base, purchased: false, reason: plan.reason, logs: [] };
  }

  // Defense in depth: validate the plan's own gates before charging the
  // player. This catches a plan built by a caller that skipped the planner and
  // a balance that changed between observation and execution.
  const recheck = (): string | undefined => {
    if (!Number.isFinite(base.cost) || !Number.isFinite(base.incrementalCost)) {
      return `stock access ${plan.tier} has invalid cost ${base.cost}/${base.incrementalCost}`;
    }
    if (base.incrementalCost < 0) {
      return `stock access ${plan.tier} has negative incremental cost ${base.incrementalCost}`;
    }
    if (!Number.isFinite(base.spendCap)) {
      return `stock access ${plan.tier} has invalid spendCap ${base.spendCap}`;
    }
    if (base.cost > base.spendCap) {
      return (
        `stock access ${plan.tier} cumulative cost ${base.cost} exceeds ` +
        `spendCap ${base.spendCap} (balance ${balance})`
      );
    }
    if (!Number.isFinite(plan.netWorthMultiple) || plan.netWorthMultiple < 0) {
      return `stock access ${plan.tier} has invalid netWorthMultiple ${plan.netWorthMultiple}`;
    }
    if (!Number.isFinite(balance)) {
      return `stock access ${plan.tier} balance ${balance} is not finite; refusing to buy`;
    }
    if (balance < plan.netWorthMultiple * base.cost) {
      return (
        `stock access ${plan.tier} cost ${base.cost} requires balance ` +
        `${plan.netWorthMultiple * base.cost} (${plan.netWorthMultiple} × ${base.cost}), ` +
        `balance ${balance}`
      );
    }
    if (!Number.isFinite(base.reserve) || base.reserve < 0) {
      return `stock access ${plan.tier} has invalid reserve ${base.reserve}; refusing to buy`;
    }
    const spend = evaluateSpend({
      label: `stock access ${plan.tier}`,
      balance,
      cost: base.incrementalCost,
      reserve: base.reserve,
    });
    return spend.allowed ? undefined : spend.reason;
  };
  const unsafe = recheck();
  if (unsafe !== undefined) {
    return { ...base, purchased: false, reason: unsafe, logs: [] };
  }

  let alreadyOwned = false;
  try {
    alreadyOwned =
      plan.tier === "wse"
        ? stock.hasWseAccount()
        : plan.tier === "tix"
          ? stock.hasTixApiAccess()
          : stock.has4SDataTixApi();
  } catch {
    // An unreadable access flag is not a reason to charge the player: refuse.
    const result: AccessPurchaseResult = {
      ...base,
      purchased: false,
      reason: `could not read ${plan.tier} access status; refusing to buy`,
      logs: [],
    };
    return { ...result, logs: [logLine(result, plan.tier)] };
  }
  if (alreadyOwned) {
    const result: AccessPurchaseResult = {
      ...base,
      purchased: false,
      reason: `${plan.tier} access already held; nothing charged`,
      logs: [],
    };
    return { ...result, logs: [logLine(result, plan.tier)] };
  }

  let granted = false;
  let failure: string | undefined;
  try {
    switch (plan.tier) {
      case "wse":
        granted = stock.purchaseWseAccount();
        break;
      case "tix":
        granted = stock.purchaseTixApi();
        break;
      case "4s":
        granted = stock.purchase4SMarketDataTixApi();
        break;
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  if (!granted) {
    const result: AccessPurchaseResult = {
      ...base,
      purchased: false,
      reason:
        failure === undefined
          ? `game refused stock access ${plan.tier} (cost ${plan.cost}, balance ${balance})`
          : `game refused stock access ${plan.tier}: ${failure} (cost ${plan.cost}, balance ${balance})`,
      logs: [],
    };
    return { ...result, logs: [logLine(result, plan.tier)] };
  }

  // Verify the capability actually changed; a lying port must not be recorded
  // as a purchase (and must never let the ladder believe money was well spent).
  let verified = false;
  try {
    verified =
      plan.tier === "wse"
        ? stock.hasWseAccount()
        : plan.tier === "tix"
          ? stock.hasTixApiAccess()
          : stock.has4SDataTixApi();
  } catch {
    verified = false;
  }
  if (!verified) {
    const result: AccessPurchaseResult = {
      ...base,
      purchased: false,
      reason: `game reported ${plan.tier} access but the access flag is still false`,
      logs: [],
    };
    return { ...result, logs: [logLine(result, plan.tier)] };
  }

  const result: AccessPurchaseResult = {
    ...base,
    purchased: true,
    reason: `bought stock access ${plan.tier} for ${plan.incrementalCost}`,
    logs: [],
  };
  return { ...result, logs: [logLine(result, plan.tier)] };
}

/**
 * Capacity purchasing: home RAM upgrades and cloud servers.
 *
 * Every path goes through `evaluateSpend` (the single budget function) and the
 * configured caps. A purchase that would leave the balance below the reserve,
 * or that would exceed a configured step cap, is refused with the rule and
 * threshold in the reason. Nothing is clamped silently.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import type { NsPort } from "../orchestrator/ns.ts";

/** First cloud server size. Later servers double this. */
export const FIRST_CLOUD_SIZE = 8;

export type PurchaseKind = "homeRam" | "cloudServer";

export interface PurchasePlan {
  readonly kind: PurchaseKind;
  readonly label: string;
  readonly allowed: boolean;
  readonly cost: number;
  readonly balanceAfter: number;
  readonly reason: string;
  readonly targetRam?: number;
  readonly hostname?: string;
}

export interface HomeRamPurchaseInput {
  readonly balance: number;
  readonly upgradesPurchased: number;
  readonly cost: number;
  readonly config: Config;
}

export interface CloudServerPurchaseInput {
  readonly balance: number;
  readonly purchasedCount: number;
  readonly cost: number;
  readonly ram: number;
  readonly hostname?: string;
  /** Live `ns.cloud.getServerLimit()`; the effective cap is never above it. */
  readonly serverLimit?: number;
  readonly config: Config;
}

/** Cloud server size for the next purchase: 8, 16, 32, ... GB. */
export function nextCloudSize(purchasedCount: number): number {
  const index = Math.max(0, Math.floor(purchasedCount));
  return FIRST_CLOUD_SIZE * 2 ** index;
}

function refuse(
  kind: PurchaseKind,
  label: string,
  cost: number,
  balance: number,
  reason: string,
  extra: { targetRam?: number; hostname?: string } = {},
): PurchasePlan {
  return {
    kind,
    label,
    allowed: false,
    cost,
    balanceAfter: balance,
    reason,
    ...extra,
  };
}

/** Pure home-RAM plan. Checks the step cap first, then the reserve. */
export function planHomeRamPurchase(input: HomeRamPurchaseInput): PurchasePlan {
  const cap = input.config.spending.homeRam.cap;
  if (input.upgradesPurchased >= cap) {
    return refuse(
      "homeRam",
      "home RAM",
      input.cost,
      input.balance,
      `refuse home RAM upgrade: ${input.upgradesPurchased} upgrades already at cap ${cap}`,
    );
  }
  if (!Number.isFinite(input.cost) || input.cost < 0) {
    return refuse(
      "homeRam",
      "home RAM",
      input.cost,
      input.balance,
      `refuse home RAM upgrade: invalid cost ${String(input.cost)}`,
    );
  }
  const spend = evaluateSpend({
    label: "home RAM",
    balance: input.balance,
    cost: input.cost,
    reserve: effectiveReserve(input.config),
  });
  return {
    kind: "homeRam",
    label: "home RAM",
    allowed: spend.allowed,
    cost: input.cost,
    balanceAfter: spend.balanceAfter,
    reason: `${spend.reason}; cap ${input.upgradesPurchased}/${cap}`,
  };
}

/** Effective cloud-server count limit: configured cap bounded by the live game limit. */
export function effectiveCloudServerCap(config: Config, serverLimit?: number): number {
  const configured = config.spending.cloudServers.cap;
  if (serverLimit === undefined || !Number.isFinite(serverLimit)) {
    return configured;
  }
  return Math.min(configured, Math.max(0, Math.floor(serverLimit)));
}

/** Pure cloud-server plan. Checks the effective count cap first, then the reserve. */
export function planCloudServerPurchase(input: CloudServerPurchaseInput): PurchasePlan {
  const cap = effectiveCloudServerCap(input.config, input.serverLimit);
  const extra = {
    targetRam: input.ram,
    hostname: input.hostname ?? `pserv-${input.purchasedCount}`,
  };
  if (input.purchasedCount >= cap) {
    return refuse(
      "cloudServer",
      "cloud server",
      input.cost,
      input.balance,
      `refuse cloud server: ${input.purchasedCount} servers already at cap ${cap}`,
      extra,
    );
  }
  if (!Number.isFinite(input.ram) || input.ram <= 0) {
    return refuse(
      "cloudServer",
      "cloud server",
      input.cost,
      input.balance,
      `refuse cloud server: invalid RAM ${String(input.ram)}`,
      extra,
    );
  }
  if (!Number.isFinite(input.cost) || input.cost < 0) {
    return refuse(
      "cloudServer",
      "cloud server",
      input.cost,
      input.balance,
      `refuse cloud server: invalid cost ${String(input.cost)}`,
      extra,
    );
  }
  const spend = evaluateSpend({
    label: `cloud server ${extra.hostname}`,
    balance: input.balance,
    cost: input.cost,
    reserve: effectiveReserve(input.config),
  });
  return {
    kind: "cloudServer",
    label: "cloud server",
    allowed: spend.allowed,
    cost: input.cost,
    balanceAfter: spend.balanceAfter,
    reason: `${spend.reason}; cap ${input.purchasedCount}/${cap}`,
    ...extra,
  };
}

export interface PurchaseOutcome {
  readonly plan: PurchasePlan;
  readonly ok: boolean;
  readonly balance: number;
}

const HOME_HOST = "home";

/**
 * Re-derive how many RAM upgrades home has from the game. Home RAM doubles on
 * every upgrade, so the count is `log2(maxRam / baseRam)`; `baseRam` is the
 * configured fresh-save size (4 GB in the BN1 fixture). A caller-supplied
 * counter is never trusted because the module cache survives restarts and the
 * game is the only durable source of truth (A15).
 */
export function homeRamUpgradeCount(ns: Pick<NsPort, "getServerMaxRam">, config: Config): number {
  const current = ns.getServerMaxRam(HOME_HOST);
  const base = config.spending.homeRam.baseRam;
  if (!(base > 0) || !(current >= base)) {
    return 0;
  }
  return Math.max(0, Math.round(Math.log2(current / base)));
}

/**
 * Execute one home-RAM upgrade. The cost, balance and upgrade count are all
 * re-derived from the game before the purchase; a refusal prints the rule and
 * threshold and touches nothing.
 */
export function purchaseHomeRam(ns: NsPort, config: Config): PurchaseOutcome {
  const balance = ns.getPlayer().money;
  // v3.0.1 moved the cost/upgrade pair into ns.singularity, which is locked
  // without Source-File 4. On a fresh BN1 there is no legal way to upgrade home
  // RAM from a script, so say so instead of throwing every tick.
  let cost: number;
  try {
    cost = ns.singularity.getUpgradeHomeRamCost();
  } catch {
    ns.print(
      `[purchase] homeRam refused: singularity is locked (Source-File 4 required); cloud servers are the only legal RAM purchase`,
    );
    return {
      plan: {
        kind: "homeRam",
        label: "home RAM upgrade",
        allowed: false,
        cost: 0,
        balanceAfter: balance,
        reason: "home RAM upgrade requires Source-File 4 (singularity locked)",
      },
      ok: false,
      balance,
    };
  }
  const upgradesPurchased = homeRamUpgradeCount(ns, config);
  const plan = planHomeRamPurchase({ balance, upgradesPurchased, cost, config });
  ns.print(
    `[purchase] homeRam rule=cap+reserve cap=${config.spending.homeRam.cap} reserve=${effectiveReserve(config)} cost=${cost} balance=${balance} upgrades=${upgradesPurchased}`,
  );
  if (!plan.allowed) {
    return { plan, ok: false, balance };
  }
  const ok = ns.singularity.upgradeHomeRam();
  return { plan, ok, balance: ns.getPlayer().money };
}

/** First unused cloud-server hostname, so deleted/renamed servers do not stall buying. */
export function nextCloudHostname(existing: readonly string[]): string {
  const taken = new Set(existing);
  let index = 0;
  while (taken.has(`pserv-${index}`)) {
    index += 1;
  }
  return `pserv-${index}`;
}

/**
 * Buy the next cloud server. The current count is re-derived from the game
 * (`getServerNames`), never from a remembered counter.
 */
export function purchaseNextCloudServer(ns: NsPort, config: Config): PurchaseOutcome {
  const balance = ns.getPlayer().money;
  const purchased = ns.cloud.getServerNames();
  const serverLimit = ns.cloud.getServerLimit();
  const ram = nextCloudSize(purchased.length);
  const cost = ns.cloud.getServerCost(ram);
  const hostname = nextCloudHostname(purchased);
  const plan = planCloudServerPurchase({
    balance,
    purchasedCount: purchased.length,
    cost,
    ram,
    hostname,
    serverLimit,
    config,
  });
  ns.print(
    `[purchase] cloudServer rule=cap+reserve cap=${config.spending.cloudServers.cap} gameLimit=${serverLimit} reserve=${effectiveReserve(config)} cost=${cost} balance=${balance} ram=${ram}`,
  );
  if (!plan.allowed) {
    return { plan, ok: false, balance };
  }
  const bought = ns.cloud.purchaseServer(hostname, ram);
  if (bought === "") {
    ns.print(
      `[purchase] cloudServer failed hostname=${hostname} ram=${ram} cost=${cost} balance=${balance}`,
    );
  } else {
    const cap = effectiveCloudServerCap(config, serverLimit);
    ns.print(
      `[purchase] cloudServer bought hostname=${bought} ram=${ram} cost=${cost} count=${purchased.length + 1}/${cap}`,
    );
  }
  return { plan, ok: bought !== "", balance: ns.getPlayer().money };
}

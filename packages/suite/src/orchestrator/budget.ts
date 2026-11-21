/**
 * The single spending gate. Every purchase path must call `evaluateSpend`
 * before touching money; the caller refuses the action when `allowed` is false.
 * Caps are supplied by the caller from the validated config (C1, Iron Law 5).
 */

import type { Config } from "bitburner4-config-schema";

export interface SpendRequest {
  readonly label: string;
  readonly balance: number;
  readonly cost: number;
  readonly reserve: number;
}

export interface SpendDecision {
  readonly allowed: boolean;
  readonly balanceAfter: number;
  readonly reason: string;
}

/**
 * The reserve every purchase must respect. The augmentation-specific
 * `keepReserve` can raise the floor but never lower the general spending
 * reserve, so both are enforced on every purchase path.
 */
export function effectiveReserve(config: Pick<Config, "spending" | "augmentations">): number {
  return Math.max(config.spending.reserve, config.augmentations.keepReserve);
}

export function evaluateSpend(request: SpendRequest): SpendDecision {
  const balanceAfter = request.balance - request.cost;
  if (request.cost < 0 || !Number.isFinite(request.cost)) {
    return {
      allowed: false,
      balanceAfter: request.balance,
      reason: `refuse ${request.label}: invalid cost ${String(request.cost)}`,
    };
  }
  if (balanceAfter < request.reserve) {
    return {
      allowed: false,
      balanceAfter,
      reason: `refuse ${request.label}: balance after spend ${balanceAfter} would fall below reserve ${request.reserve}`,
    };
  }
  return {
    allowed: true,
    balanceAfter,
    reason: `allow ${request.label}: balance after spend ${balanceAfter} keeps reserve ${request.reserve}`,
  };
}

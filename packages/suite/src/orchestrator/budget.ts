/**
 * The single spending gate. Every purchase path must call `evaluateSpend`
 * before touching money; the caller refuses the action when `allowed` is false.
 * Caps are supplied by the caller from the validated config (C1, Iron Law 5).
 */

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
